import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Injectable, Module, OnModuleInit, Param, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import type { Pool, PoolClient } from 'pg';
import type Redis from 'ioredis';
import type { Response } from 'express';
import {
  bootstrapService, PG, REDIS, EVENTS, EventBus, Roles, CurrentUser, AuthUser, BusinessError, withTx, writeOutbox, camel,
  reqInt, reqUuid, metrics, CURRENT_PERIOD, envInt, envBool, notFound,
} from '@sga/common';

const NAME = 'enrollment';
const INSTANCE = process.env.INSTANCE_ID || 'enrollment-1';
const LOCK_TTL = envInt('ENROLLMENT_LOCK_TTL_SECONDS', 900);

class NoSeat extends Error {}

@Injectable()
class EnrollmentService implements OnModuleInit {
  constructor(
    @Inject(PG) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(EVENTS) private readonly bus: EventBus,
  ) {}

  /** Réplicas locales alimentadas por eventos: Matrícula no depende en línea de Académico, Notas ni Estudiantes. */
  async onModuleInit() {
    await this.bus.subscribe(['academic.section.upserted', 'student.updated', 'grade.recorded'], async (evt) => {
      const p = evt.payload;
      if (evt.type === 'academic.section.upserted') {
        await this.pool.query(
          `INSERT INTO sections (id, subject_id, period, parallel, schedule, capacity) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO UPDATE SET schedule = EXCLUDED.schedule, capacity = GREATEST(EXCLUDED.capacity, sections.taken)`,
          [p.id, p.subjectId, p.period, p.parallel, p.schedule, p.capacity],
        );
      } else if (evt.type === 'student.updated') {
        await this.pool.query('UPDATE students_ref SET semester = $2, status = $3, career_id = $4 WHERE id = $1', [p.id, p.semester, p.status, p.careerId]);
      } else if (evt.type === 'grade.recorded') {
        if (p.status === 'APROBADO') {
          await this.pool.query('INSERT INTO passed_subjects (student_id, subject_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [p.studentId, p.subjectId]);
        } else {
          await this.pool.query('DELETE FROM passed_subjects WHERE student_id = $1 AND subject_id = $2', [p.studentId, p.subjectId]);
        }
      }
    });
  }

  /**
   * Control de dispositivo único para matricular (escenario A, capa 1):
   * la primera sesión que reclama la matrícula la "posee" durante 15 minutos.
   * Es una capa de experiencia de usuario; la garantía real está en la base de datos.
   */
  async claimLock(u: AuthUser): Promise<{ ok: true; enforced: boolean; holder: string; expiresInSeconds: number; degraded?: boolean }> {
    if (!envBool('ENFORCE_SINGLE_DEVICE', true)) return { ok: true, enforced: false, holder: u.sid, expiresInSeconds: 0 };
    const key = `enroll-lock:${u.studentId}`;
    try {
      const set = await this.redis.set(key, u.sid, 'EX', LOCK_TTL, 'NX');
      if (set === 'OK') return { ok: true, enforced: true, holder: u.sid, expiresInSeconds: LOCK_TTL };
      const holder = await this.redis.get(key);
      if (holder === u.sid) {
        await this.redis.expire(key, LOCK_TTL);
        return { ok: true, enforced: true, holder, expiresInSeconds: LOCK_TTL };
      }
      // Si la sesión que tenía el candado ya se cerró, el candado se libera
      const alive = holder ? await this.redis.exists(`session:${holder}`) : 0;
      if (!alive) {
        await this.redis.set(key, u.sid, 'EX', LOCK_TTL);
        return { ok: true, enforced: true, holder: u.sid, expiresInSeconds: LOCK_TTL };
      }
      metrics.businessRejections.inc({ service: NAME, code: 'OTRO_DISPOSITIVO' });
      throw new BusinessError(409, 'MATRICULA_EN_OTRO_DISPOSITIVO',
        'Su matrícula está abierta en otro dispositivo. Ciérrela allí o espere 15 minutos.');
    } catch (e) {
      if (e instanceof BusinessError) throw e;
      return { ok: true, enforced: false, holder: u.sid, expiresInSeconds: 0, degraded: true }; // Redis caído
    }
  }

  async enroll(u: AuthUser, sectionId: number, key: string) {
    if (!u.studentId) throw new BusinessError(403, 'PROHIBIDO', 'Solo estudiantes');
    await this.claimLock(u);
    const period = CURRENT_PERIOD();
    try {
      return await withTx(this.pool, async (c) => {
        const st = (await c.query('SELECT * FROM students_ref WHERE id = $1', [u.studentId])).rows[0];
        if (!st) throw new BusinessError(422, 'ESTUDIANTE_NO_REGISTRADO', 'Estudiante no registrado en matrícula');
        if (st.status !== 'ACTIVO') throw new BusinessError(422, 'ESTUDIANTE_INACTIVO', 'El estudiante no está activo');
        const sec = (await c.query(
          `SELECT s.*, sub.name AS subject_name, sub.faculty_id, sub.semester FROM sections s JOIN subjects_ref sub ON sub.id = s.subject_id WHERE s.id = $1`,
          [sectionId],
        )).rows[0];
        if (!sec || sec.period !== period) throw new BusinessError(404, 'NO_ENCONTRADO', 'Paralelo no existe en el período');
        if (Number(sec.faculty_id) !== Number(st.faculty_id) || sec.semester > st.semester) {
          throw new BusinessError(422, 'NO_HABILITADA', 'La asignatura no corresponde a su malla o semestre');
        }
        const missing = (await c.query(
          `SELECT p.prerequisite_id FROM prerequisites_ref p WHERE p.subject_id = $1
           AND NOT EXISTS (SELECT 1 FROM passed_subjects ps WHERE ps.student_id = $2 AND ps.subject_id = p.prerequisite_id)`,
          [sec.subject_id, st.id],
        )).rows;
        if (missing.length) {
          throw new BusinessError(422, 'PRERREQUISITO_PENDIENTE', 'Tiene prerrequisitos sin aprobar', missing.map((m) => m.prerequisite_id));
        }
        // 1) Unicidad + idempotencia garantizadas por índices UNIQUE de PostgreSQL
        const ins = await c.query(
          `INSERT INTO enrollments (student_id, period, subject_id, section_id, idempotency_key)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *`,
          [st.id, period, sec.subject_id, sectionId, key],
        );
        if (!ins.rowCount) {
          const prev = (await c.query('SELECT * FROM enrollments WHERE idempotency_key = $1', [key])).rows[0];
          if (prev && Number(prev.student_id) === Number(st.id)) {
            metrics.businessEvents.inc({ service: NAME, event: 'idempotent_replay' });
            return { enrollment: camel(prev), replay: true };
          }
          if (prev) throw new BusinessError(409, 'CLAVE_REUTILIZADA', 'La clave de idempotencia pertenece a otra solicitud');
          metrics.businessRejections.inc({ service: NAME, code: 'DUPLICADO_RECHAZADO' });
          throw new BusinessError(409, 'YA_MATRICULADO', 'Ya está matriculado en esta asignatura');
        }
        // 2) Reserva atómica del cupo: condición y escritura en UNA sentencia (bloqueo de fila)
        const seat = await c.query('UPDATE sections SET taken = taken + 1 WHERE id = $1 AND taken < capacity RETURNING taken, capacity', [sectionId]);
        if (!seat.rowCount) throw new NoSeat();
        // 3) Evento en la misma transacción (outbox): se publica solo si hubo COMMIT
        const e = ins.rows[0];
        await writeOutbox(c, 'enrollment.confirmed', {
          enrollmentId: e.id, studentId: e.student_id, subjectId: e.subject_id, sectionId, period, subjectName: sec.subject_name, parallel: sec.parallel,
        });
        metrics.businessEvents.inc({ service: NAME, event: 'enrollment_confirmed' });
        return { enrollment: camel(e), replay: false, seats: { taken: seat.rows[0].taken, capacity: seat.rows[0].capacity }, instance: INSTANCE };
      });
    } catch (e) {
      if (e instanceof NoSeat) throw new BusinessError(409, 'SIN_CUPO', 'No hay cupos disponibles en este paralelo');
      throw e;
    }
  }

  async cancel(u: AuthUser, id: number) {
    return withTx(this.pool, async (c: PoolClient) => {
      const r = await c.query(
        `UPDATE enrollments SET status = 'CANCELADA', cancelled_at = now() WHERE id = $1 AND student_id = $2 AND status = 'CONFIRMADA' RETURNING *`,
        [id, u.studentId],
      );
      if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Matrícula no existe o ya fue cancelada');
      const e = r.rows[0];
      await c.query('UPDATE sections SET taken = taken - 1 WHERE id = $1', [e.section_id]);
      const sub = (await c.query('SELECT name FROM subjects_ref WHERE id = $1', [e.subject_id])).rows[0];
      await writeOutbox(c, 'enrollment.cancelled', {
        enrollmentId: e.id, studentId: e.student_id, subjectId: e.subject_id, sectionId: e.section_id, period: e.period, subjectName: sub?.name,
      });
      return { enrollment: camel(e) };
    });
  }
}

@ApiTags('Matrículas')
@ApiBearerAuth()
@Controller('enrollment')
class EnrollmentController {
  constructor(private readonly svc: EnrollmentService, @Inject(PG) private readonly pool: Pool) {}

  @Roles('student')
  @Get('offer')
  async offer(@CurrentUser() u: AuthUser) {
    const period = CURRENT_PERIOD();
    const st = (await this.pool.query('SELECT * FROM students_ref WHERE id = $1', [u.studentId])).rows[0];
    if (!st) throw notFound('Estudiante');
    const subjects = (await this.pool.query('SELECT * FROM subjects_ref WHERE faculty_id = $1 AND semester = $2 ORDER BY id', [st.faculty_id, st.semester])).rows;
    const ids = subjects.map((s) => s.id);
    const prereq = (await this.pool.query(
      `SELECT p.subject_id, p.prerequisite_id, s.code, s.name FROM prerequisites_ref p JOIN subjects_ref s ON s.id = p.prerequisite_id WHERE p.subject_id = ANY($1)`,
      [ids],
    )).rows;
    const passed = new Set((await this.pool.query('SELECT subject_id FROM passed_subjects WHERE student_id = $1', [st.id])).rows.map((r) => Number(r.subject_id)));
    const sections = (await this.pool.query('SELECT * FROM sections WHERE subject_id = ANY($1) AND period = $2 ORDER BY parallel', [ids, period])).rows;
    const mine = (await this.pool.query(`SELECT * FROM enrollments WHERE student_id = $1 AND period = $2 AND status = 'CONFIRMADA'`, [st.id, period])).rows;
    return {
      period,
      student: { id: st.id, semester: st.semester, facultyId: st.faculty_id },
      subjects: subjects.map((s) => {
        const pre = prereq.filter((p) => p.subject_id === s.id).map((p) => ({ id: p.prerequisite_id, code: p.code, name: p.name, passed: passed.has(p.prerequisite_id) }));
        const enrolled = mine.find((m) => m.subject_id === s.id);
        return {
          id: s.id, code: s.code, name: s.name, credits: s.credits, semester: s.semester, prerequisites: pre,
          canEnroll: pre.every((p) => p.passed) && !enrolled, enrolledSectionId: enrolled?.section_id ?? null, enrollmentId: enrolled?.id ?? null,
          sections: sections.filter((x) => x.subject_id === s.id).map((x) => ({
            id: x.id, parallel: x.parallel, schedule: x.schedule, capacity: x.capacity, taken: x.taken, available: x.capacity - x.taken,
          })),
        };
      }),
    };
  }

  @Roles('student')
  @Get('mine')
  async mine(@CurrentUser() u: AuthUser) {
    const period = CURRENT_PERIOD();
    const r = await this.pool.query(
      `SELECT e.*, s.code AS subject_code, s.name AS subject_name, sec.parallel, sec.schedule FROM enrollments e
       JOIN subjects_ref s ON s.id = e.subject_id JOIN sections sec ON sec.id = e.section_id WHERE e.student_id = $1 AND e.period = $2 ORDER BY e.id`,
      [u.studentId, period],
    );
    return { period, items: r.rows.map(camel) };
  }

  @Roles('student')
  @Post('lock')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reclama la matrícula para este dispositivo (una sesión a la vez)' })
  lock(@CurrentUser() u: AuthUser) {
    return this.svc.claimLock(u);
  }

  @Roles('student')
  @Post('enrollments')
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'UUID por intento; repetirlo devuelve la respuesta original' })
  @ApiOperation({ summary: 'Matricula en un paralelo (transacción atómica: unicidad, idempotencia y cupo)' })
  async enroll(@Body() body: any, @Headers('idempotency-key') key: string | undefined, @CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    const sectionId = reqInt(body?.sectionId, 'sectionId');
    const out = await this.svc.enroll(u, sectionId, key ? reqUuid(key, 'Idempotency-Key') : randomUUID());
    res.status(out.replay ? 200 : 201);
    return out;
  }

  @Roles('student')
  @Delete('enrollments/:id')
  cancel(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.cancel(u, reqInt(id, 'id'));
  }

  @Roles('academic_admin', 'infra_admin', 'teacher')
  @Get('sections/:id')
  async section(@Param('id') id: string) {
    const r = await this.pool.query('SELECT id, capacity, taken FROM sections WHERE id = $1', [reqInt(id, 'id')]);
    if (!r.rowCount) throw notFound('Paralelo');
    return camel(r.rows[0]);
  }

  @Roles('academic_admin', 'infra_admin')
  @Get('stats')
  async stats() {
    const period = CURRENT_PERIOD();
    const r = (await this.pool.query(
      `SELECT
        (SELECT count(*) FROM enrollments WHERE period=$1 AND status='CONFIRMADA')::int AS confirmed,
        (SELECT count(*) FROM enrollments WHERE period=$1 AND status='CANCELADA')::int AS cancelled,
        (SELECT COALESCE(sum(capacity),0) FROM sections WHERE period=$1)::int AS seats_total,
        (SELECT COALESCE(sum(taken),0) FROM sections WHERE period=$1)::int AS seats_taken,
        (SELECT count(*) FROM (SELECT 1 FROM enrollments WHERE period=$1 AND status='CONFIRMADA' GROUP BY student_id, subject_id HAVING count(*)>1) d)::int AS duplicate_enrollments,
        (SELECT count(*) FROM sections WHERE period=$1 AND taken > capacity)::int AS overbooked_sections,
        (SELECT count(*) FROM sections s WHERE period=$1 AND taken <> (SELECT count(*) FROM enrollments e WHERE e.section_id=s.id AND e.status='CONFIRMADA'))::int AS counter_mismatches`,
      [period],
    )).rows[0];
    return { architecture: 'new', period, ...camel(r), oversoldSeats: 0 };
  }

  @Get('capacity')
  capacity() {
    return { instance: INSTANCE, pid: process.pid };
  }
}

@Module({ controllers: [EnrollmentController], providers: [EnrollmentService] })
class EnrollmentModule {}

void bootstrapService(EnrollmentModule, {
  name: NAME,
  title: 'Matrículas',
  database: 'sga_enrollment',
  schemaFile: require.resolve('@sga/database/schemas/enrollment.sql'),
  port: 3004,
  limiter: {
    maxInflight: envInt('MAX_INFLIGHT', 64),
    maxQueue: envInt('MAX_QUEUE', 2000),
    queueTimeoutMs: envInt('QUEUE_TIMEOUT_MS', 15000),
  },
});
