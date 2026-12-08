import { Body, Controller, Get, Inject, Module, Param, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import {
  bootstrapService, PG, Roles, BusinessError, withTx, writeOutbox, camel, reqInt, optStr, RemoteDomain, rawToken, notFound,
} from '@sga/common';

const NAME = 'academic';

@ApiTags('Gestión académica')
@ApiBearerAuth()
@Controller('academic')
class AcademicController {
  private readonly enrollment = new RemoteDomain(NAME, 'enrollment');
  constructor(@Inject(PG) private readonly pool: Pool) {}

  @Get('faculties')
  async faculties() {
    return { items: (await this.pool.query('SELECT * FROM faculties ORDER BY id')).rows.map(camel) };
  }

  @Get('careers')
  async careers() {
    return { items: (await this.pool.query('SELECT * FROM careers ORDER BY id')).rows.map(camel) };
  }

  @Get('teachers')
  async teachers(@Query('facultyId') facultyId?: string) {
    const r = await this.pool.query('SELECT * FROM teachers WHERE ($1::bigint IS NULL OR faculty_id = $1) ORDER BY id', [facultyId || null]);
    return { items: r.rows.map(camel) };
  }

  @Roles('academic_admin')
  @Get('teachers/by-code/:code')
  async teacherByCode(@Param('code') code: string) {
    const people = (await this.pool.query(
      "SELECT id, concat_ws(' ', first_name, last_name) AS full_name FROM teachers WHERE upper(code) = upper($1) LIMIT 2",
      [code],
    )).rows;
    if (!people.length) throw notFound('Docente');
    if (people.length > 1) throw new BusinessError(409, 'CODIGO_AMBIGUO', 'El código académico identifica más de un registro.');
    const [person] = people;
    return { id: person.id, fullName: person.full_name };
  }

  @Get('subjects')
  async subjects(@Query('facultyId') facultyId?: string, @Query('semester') semester?: string) {
    const r = await this.pool.query(
      `SELECT s.*, COALESCE(array_agg(p.prerequisite_id) FILTER (WHERE p.prerequisite_id IS NOT NULL), '{}') AS prerequisite_ids
       FROM subjects s LEFT JOIN prerequisites p ON p.subject_id = s.id
       WHERE ($1::bigint IS NULL OR s.faculty_id = $1) AND ($2::int IS NULL OR s.semester = $2) GROUP BY s.id ORDER BY s.id`,
      [facultyId || null, semester || null],
    );
    return { items: r.rows.map((x) => ({ ...camel(x), prerequisiteIds: x.prerequisite_ids.map(Number) })) };
  }

  @Get('sections')
  async sections(@Query('period') period?: string, @Query('subjectId') subjectId?: string, @Query('teacherId') teacherId?: string) {
    const r = await this.pool.query(
      `SELECT sec.*, sub.code AS subject_code, sub.name AS subject_name, t.first_name || ' ' || t.last_name AS teacher_name
       FROM sections sec JOIN subjects sub ON sub.id = sec.subject_id LEFT JOIN teachers t ON t.id = sec.teacher_id
       WHERE ($1::text IS NULL OR sec.period = $1) AND ($2::bigint IS NULL OR sec.subject_id = $2) AND ($3::bigint IS NULL OR sec.teacher_id = $3)
       ORDER BY sec.subject_id, sec.parallel`,
      [period || null, subjectId || null, teacherId || null],
    );
    return { items: r.rows.map(camel) };
  }

  /**
   * Cambiar un paralelo. A diferencia del monolito, no se permite bajar el cupo por debajo de los
   * matriculados: se consulta a Matrículas (vía gateway, con circuit breaker). Si Matrículas no
   * responde, se rechaza el cambio por seguridad en lugar de arriesgar un sobrecupo.
   */
  @Roles('academic_admin')
  @Put('sections/:id')
  async update(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    const sid = reqInt(id, 'id');
    const capacity = body?.capacity === undefined ? null : reqInt(body.capacity, 'capacity', 1, 500);
    if (capacity !== null) {
      const seat = await this.enrollment.get<{ taken: number }>(`/enrollment/sections/${sid}`, rawToken(req));
      if (capacity < seat.taken) {
        throw new BusinessError(422, 'CUPO_MENOR_A_MATRICULADOS', `Hay ${seat.taken} matriculados; el cupo no puede ser ${capacity}`);
      }
    }
    return withTx(this.pool, async (c) => {
      const r = await c.query(
        `UPDATE sections SET capacity = COALESCE($2, capacity), schedule = COALESCE($3, schedule), room = COALESCE($4, room),
         teacher_id = COALESCE($5, teacher_id) WHERE id = $1 RETURNING *`,
        [sid, capacity, optStr(body?.schedule, 'schedule', 60), optStr(body?.room, 'room', 30), body?.teacherId ?? null],
      );
      if (!r.rowCount) throw notFound('Paralelo');
      const s = r.rows[0];
      await writeOutbox(c, 'academic.section.upserted', {
        id: s.id, subjectId: s.subject_id, period: s.period, parallel: s.parallel, teacherId: s.teacher_id, schedule: s.schedule, room: s.room, capacity: s.capacity,
      });
      return camel(s);
    });
  }
}

@Module({ controllers: [AcademicController] })
class AcademicModule {}

void bootstrapService(AcademicModule, {
  name: NAME,
  title: 'Gestión académica',
  database: 'sga_academic',
  schemaFile: require.resolve('@sga/database/schemas/academic.sql'),
  port: 3003,
});
