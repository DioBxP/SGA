import { Body, Controller, Get, Inject, Injectable, Module, OnModuleInit, Param, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import {
  bootstrapService, PG, EVENTS, EventBus, Roles, CurrentUser, AuthUser, BusinessError, withTx, writeOutbox, markProcessed,
  camel, reqInt, CURRENT_PERIOD, RemoteDomain, rawToken, forbidden, notFound, metrics,
} from '@sga/common';

const NAME = 'grades';

@Injectable()
class GradesService implements OnModuleInit {
  readonly academic = new RemoteDomain(NAME, 'academic');
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(EVENTS) private readonly bus: EventBus) {}

  /** Al confirmarse una matrícula (desde el monolito o el servicio nuevo) se abre el registro EN_CURSO. */
  async onModuleInit() {
    await this.bus.subscribe(['enrollment.confirmed', 'enrollment.cancelled'], async (evt) => {
      const p = evt.payload;
      await withTx(this.pool, async (c) => {
        const owner = (await c.query(`SELECT value FROM service_state WHERE key = 'owner'`)).rows[0]?.value;
        if (owner !== 'new') return; // mientras el monolito sea dueño de Notas, él registra
        if (!(await markProcessed(c, evt.id))) return;
        if (evt.type === 'enrollment.confirmed') {
          await c.query(
            `INSERT INTO grades (student_id, subject_id, section_id, period) VALUES ($1,$2,$3,$4) ON CONFLICT (student_id, subject_id, period) DO NOTHING`,
            [p.studentId, p.subjectId, p.sectionId, p.period],
          );
        } else {
          await c.query(`DELETE FROM grades WHERE student_id=$1 AND subject_id=$2 AND period=$3 AND status='EN_CURSO'`, [p.studentId, p.subjectId, p.period]);
        }
      });
    });
  }

  async sectionTeacher(sectionId: number, token: string): Promise<number | null> {
    const r = await this.academic.get<{ items: any[] }>(`/academic/sections?period=${CURRENT_PERIOD()}`, token, 600_000);
    return r.items.find((s) => Number(s.id) === sectionId)?.teacherId ?? null;
  }
}

@ApiTags('Calificaciones')
@ApiBearerAuth()
@Controller('grades')
class GradesController {
  constructor(private readonly svc: GradesService, @Inject(PG) private readonly pool: Pool) {}

  @Roles('student')
  @Get('mine')
  async mine(@CurrentUser() u: AuthUser) {
    return { items: (await this.pool.query('SELECT * FROM grades WHERE student_id = $1 ORDER BY period DESC, subject_id', [u.studentId])).rows.map(camel) };
  }

  @Get('students/:id/summary')
  async summary(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const sid = reqInt(id, 'id');
    if (u.role === 'student' && u.studentId !== sid) throw forbidden('Solo su propio resumen');
    const rows = (await this.pool.query('SELECT subject_id, status, average FROM grades WHERE student_id = $1', [sid])).rows;
    const done = rows.filter((g) => g.status !== 'EN_CURSO');
    const avg = done.length ? done.reduce((a, g) => a + Number(g.average), 0) / done.length : null;
    return {
      studentId: sid,
      average: avg === null ? null : Math.round(avg * 100) / 100,
      passedSubjectIds: rows.filter((g) => g.status === 'APROBADO').map((g) => g.subject_id),
      failedSubjectIds: rows.filter((g) => g.status === 'REPROBADO').map((g) => g.subject_id),
      inProgressSubjectIds: rows.filter((g) => g.status === 'EN_CURSO').map((g) => g.subject_id),
    };
  }

  @Roles('teacher', 'academic_admin')
  @Get('students/:id')
  async byStudent(@Param('id') id: string) {
    return { items: (await this.pool.query('SELECT * FROM grades WHERE student_id = $1 ORDER BY period DESC', [reqInt(id, 'id')])).rows.map(camel) };
  }

  @Roles('teacher', 'academic_admin')
  @Get('sections/:sectionId')
  async bySection(@Param('sectionId') sectionId: string) {
    const r = await this.pool.query('SELECT * FROM grades WHERE section_id = $1 AND period = $2 ORDER BY student_id', [reqInt(sectionId, 'sectionId'), CURRENT_PERIOD()]);
    return { items: r.rows.map(camel) };
  }

  @Roles('teacher', 'academic_admin')
  @Get(':id/history')
  async history(@Param('id') id: string) {
    return { items: (await this.pool.query('SELECT * FROM grade_history WHERE grade_id = $1 ORDER BY id DESC', [reqInt(id, 'id')])).rows.map(camel) };
  }

  /** Actualización autorizada: solo el docente del paralelo (o Secretaría). Cada cambio queda en el historial. */
  @Roles('teacher', 'academic_admin')
  @Put(':id')
  async update(@Param('id') id: string, @Body() body: any, @CurrentUser() u: AuthUser, @Req() req: any) {
    const gid = reqInt(id, 'id');
    const current = (await this.pool.query('SELECT * FROM grades WHERE id = $1', [gid])).rows[0];
    if (!current) throw notFound('Calificación');
    if (u.role === 'teacher') {
      const teacher = current.section_id ? await this.svc.sectionTeacher(Number(current.section_id), rawToken(req)) : null;
      if (Number(teacher) !== Number(u.teacherId)) throw forbidden('No es docente de este paralelo');
    }
    const fields: Record<string, unknown> = { partial1: body?.partial1, partial2: body?.partial2, final_exam: body?.finalExam };
    return withTx(this.pool, async (c) => {
      const g = (await c.query('SELECT * FROM grades WHERE id = $1 FOR UPDATE', [gid])).rows[0];
      for (const [f, v] of Object.entries(fields)) {
        if (v === undefined) continue;
        if (typeof v !== 'number' || v < 0 || v > 10) throw new BusinessError(400, 'DATO_INVALIDO', `${f} debe estar entre 0 y 10`);
        await c.query('INSERT INTO grade_history (grade_id, field, old_value, new_value, changed_by) VALUES ($1,$2,$3,$4,$5)', [gid, f, g[f], v, u.sub]);
        g[f] = v;
      }
      const all = [g.partial1, g.partial2, g.final_exam].every((x) => x !== null && x !== undefined);
      const avg = all ? Math.round(((Number(g.partial1) + Number(g.partial2) + Number(g.final_exam)) / 3) * 100) / 100 : null;
      const status = all ? (avg! >= 7 ? 'APROBADO' : 'REPROBADO') : 'EN_CURSO';
      const r = (await c.query(
        `UPDATE grades SET partial1=$2, partial2=$3, final_exam=$4, average=$5, status=$6, updated_by=$7, updated_at=now() WHERE id=$1 RETURNING *`,
        [gid, g.partial1, g.partial2, g.final_exam, avg, status, u.sub],
      )).rows[0];
      await writeOutbox(c, 'grade.recorded', {
        gradeId: r.id, studentId: r.student_id, subjectId: r.subject_id, sectionId: r.section_id, period: r.period,
        partial1: r.partial1, partial2: r.partial2, finalExam: r.final_exam, average: r.average, status: r.status, updatedBy: u.sub,
      });
      metrics.businessEvents.inc({ service: NAME, event: 'grade_recorded' });
      return camel(r);
    });
  }
}

@Module({ controllers: [GradesController], providers: [GradesService] })
class GradesModule {}

void bootstrapService(GradesModule, {
  name: NAME,
  title: 'Calificaciones',
  database: 'sga_grades',
  schemaFile: require.resolve('@sga/database/schemas/grades.sql'),
  port: 3005,
});
