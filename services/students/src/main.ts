import { Body, Controller, Get, Inject, Injectable, Module, Param, Patch, Query, Req, OnModuleInit } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import {
  bootstrapService, PG, EVENTS, EventBus, Roles, CurrentUser, AuthUser, BusinessError, withTx, writeOutbox, markProcessed,
  camel, page, reqInt, RemoteDomain, rawToken, forbidden, notFound,
} from '@sga/common';

const NAME = 'students';
const STAFF = ['academic_admin', 'welfare_staff', 'infra_admin'] as const;
const STATUSES = ['ACTIVO', 'INACTIVO', 'GRADUADO', 'RETIRADO'];

@Injectable()
class StudentsService implements OnModuleInit {
  private readonly academic = new RemoteDomain(NAME, 'academic');
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(EVENTS) private readonly bus: EventBus) {}

  async onModuleInit() {
    // Promoción pide el cambio de semestre por evento: Estudiantes es el único que escribe a sus estudiantes
    await this.bus.subscribe(['promotion.evaluated'], async (evt) => {
      if (evt.payload.status !== 'PROMOVIDO') return;
      await withTx(this.pool, async (c) => {
        const owner = (await c.query(`SELECT value FROM service_state WHERE key = 'owner'`)).rows[0]?.value;
        if (owner !== 'new') return;
        if (!(await markProcessed(c, evt.id))) return;
        const r = await c.query(
          'UPDATE students SET semester = GREATEST(semester, $2), updated_at = now() WHERE id = $1 RETURNING *',
          [evt.payload.studentId, evt.payload.toSemester],
        );
        if (r.rowCount) await this.emitUpdated(c, r.rows[0]);
      });
    });
  }

  async emitUpdated(c: any, s: any) {
    await writeOutbox(c, 'student.updated', {
      id: s.id, code: s.code, email: s.email, careerId: s.career_id, semester: s.semester, status: s.status,
    });
  }

  async careerNames(token: string): Promise<Map<number, { name: string; facultyId: number; facultyName?: string }>> {
    try {
      const [careers, faculties] = await Promise.all([
        this.academic.get<{ items: any[] }>('/academic/careers', token, 300_000),
        this.academic.get<{ items: any[] }>('/academic/faculties', token, 300_000),
      ]);
      const fac = new Map(faculties.items.map((f) => [Number(f.id), f.name]));
      return new Map(careers.items.map((c) => [Number(c.id), { name: c.name, facultyId: Number(c.facultyId), facultyName: fac.get(Number(c.facultyId)) }]));
    } catch {
      return new Map(); // degradación: el perfil se muestra sin nombres de carrera si Académico no responde
    }
  }
}

@ApiTags('Estudiantes')
@ApiBearerAuth()
@Controller('students')
class StudentsController {
  constructor(private readonly svc: StudentsService, @Inject(PG) private readonly pool: Pool) {}

  @Roles('student')
  @Get('me')
  async me(@CurrentUser() u: AuthUser, @Req() req: any) {
    const r = await this.pool.query('SELECT * FROM students WHERE id = $1', [u.studentId]);
    if (!r.rowCount) throw notFound('Estudiante');
    const s = r.rows[0];
    const names = await this.svc.careerNames(rawToken(req));
    const c = names.get(Number(s.career_id));
    return { ...camel(s), careerName: c?.name ?? null, facultyId: c?.facultyId ?? null, facultyName: c?.facultyName ?? null };
  }

  @Roles(...STAFF)
  @Get()
  async list(@Query() q: any) {
    const { limit, offset, page: p, size } = page(q);
    const term = q.q ? `%${String(q.q).toLowerCase()}%` : null;
    const r = await this.pool.query(
      `SELECT *, count(*) OVER() AS total FROM students
       WHERE ($1::text IS NULL OR lower(code || ' ' || first_name || ' ' || last_name) LIKE $1) ORDER BY id LIMIT $2 OFFSET $3`,
      [term, limit, offset],
    );
    return { items: r.rows.map(({ total, ...x }) => camel(x)), total: Number(r.rows[0]?.total ?? 0), page: p, size };
  }

  @Roles('academic_admin')
  @Get('by-code/:code')
  async byCode(@Param('code') code: string) {
    const people = (await this.pool.query(
      "SELECT id, concat_ws(' ', first_name, last_name) AS full_name FROM students WHERE upper(code) = upper($1) LIMIT 2",
      [code],
    )).rows;
    if (!people.length) throw notFound('Estudiante');
    if (people.length > 1) throw new BusinessError(409, 'CODIGO_AMBIGUO', 'El código académico identifica más de un registro.');
    const [person] = people;
    return { id: person.id, fullName: person.full_name };
  }

  @Get(':id')
  async get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const sid = reqInt(id, 'id');
    if (u.role === 'student' && u.studentId !== sid) throw forbidden('Solo puede ver su propio perfil');
    const r = await this.pool.query('SELECT * FROM students WHERE id = $1', [sid]);
    if (!r.rowCount) throw notFound('Estudiante');
    return camel(r.rows[0]);
  }

  @Roles('academic_admin')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: any) {
    const sid = reqInt(id, 'id');
    if (body?.status && !STATUSES.includes(body.status)) throw new BusinessError(400, 'DATO_INVALIDO', `status debe ser ${STATUSES.join(', ')}`);
    if (body?.semester !== undefined) reqInt(body.semester, 'semester', 1, 12);
    return withTx(this.pool, async (c) => {
      const r = await c.query(
        `UPDATE students SET email = COALESCE($2, email), status = COALESCE($3, status), semester = COALESCE($4, semester), updated_at = now()
         WHERE id = $1 RETURNING *`,
        [sid, body?.email ?? null, body?.status ?? null, body?.semester ?? null],
      );
      if (!r.rowCount) throw notFound('Estudiante');
      await this.svc.emitUpdated(c, r.rows[0]);
      return camel(r.rows[0]);
    });
  }
}

@Module({ controllers: [StudentsController], providers: [StudentsService] })
class StudentsModule {}

void bootstrapService(StudentsModule, {
  name: NAME,
  title: 'Estudiantes',
  database: 'sga_students',
  schemaFile: require.resolve('@sga/database/schemas/students.sql'),
  port: 3002,
});
