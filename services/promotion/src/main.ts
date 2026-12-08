import { Body, Controller, Get, HttpCode, Inject, Injectable, Module, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import {
  bootstrapService, PG, Roles, CurrentUser, AuthUser, withTx, writeOutbox, camel, reqInt, CURRENT_PERIOD, RemoteDomain, rawToken, metrics,
} from '@sga/common';

const NAME = 'promotion';
const ADMIN = ['academic_admin', 'infra_admin'] as const;

/**
 * Promoción no guarda notas ni estudiantes: los consulta a sus dueños (vía gateway) con
 * timeout, reintento limitado y circuit breaker. Si una fuente no responde, no inventa un
 * resultado: devuelve 503 y la evaluación se puede repetir después.
 */
@Injectable()
class PromotionService {
  private readonly students = new RemoteDomain(NAME, 'students');
  private readonly academic = new RemoteDomain(NAME, 'academic');
  private readonly grades = new RemoteDomain(NAME, 'grades');
  constructor(@Inject(PG) private readonly pool: Pool) {}

  async evaluate(studentId: number, token: string) {
    const period = CURRENT_PERIOD();
    const st = await this.students.get<any>(`/students/${studentId}`, token);
    const careers = await this.academic.get<{ items: any[] }>('/academic/careers', token, 300_000);
    const facultyId = careers.items.find((c) => Number(c.id) === Number(st.careerId))?.facultyId;
    const subjects = await this.academic.get<{ items: any[] }>(`/academic/subjects?facultyId=${facultyId}&semester=${st.semester}`, token, 300_000);
    const summary = await this.grades.get<{ passedSubjectIds: number[] }>(`/grades/students/${studentId}/summary`, token);
    const passed = new Set(summary.passedSubjectIds.map(Number));
    const pending = subjects.items.filter((s) => !passed.has(Number(s.id)));
    const promoted = pending.length === 0;
    const reason = promoted ? `Aprobó todas las asignaturas de ${st.semester}.º semestre` : `Pendientes: ${pending.map((p) => p.name).join(', ')}`;
    return withTx(this.pool, async (c) => {
      const r = (await c.query(
        `INSERT INTO promotions (student_id, period, from_semester, to_semester, status, reason) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (student_id, period) DO UPDATE SET from_semester = EXCLUDED.from_semester, to_semester = EXCLUDED.to_semester,
           status = EXCLUDED.status, reason = EXCLUDED.reason, evaluated_at = now() RETURNING *`,
        [studentId, period, st.semester, promoted ? st.semester + 1 : st.semester, promoted ? 'PROMOVIDO' : 'NO_PROMOVIDO', reason],
      )).rows[0];
      // Estudiantes aplicará el cambio de semestre al recibir el evento (un solo escritor por dominio)
      await writeOutbox(c, 'promotion.evaluated', { studentId, status: r.status, fromSemester: r.from_semester, toSemester: r.to_semester, reason });
      metrics.businessEvents.inc({ service: NAME, event: 'promotion_evaluated' });
      return camel(r);
    });
  }
}

@ApiTags('Promoción')
@ApiBearerAuth()
@Controller('promotion')
class PromotionController {
  constructor(private readonly svc: PromotionService, @Inject(PG) private readonly pool: Pool) {}

  @Roles('student')
  @Get('mine')
  async mine(@CurrentUser() u: AuthUser) {
    const r = await this.pool.query('SELECT * FROM promotions WHERE student_id = $1 ORDER BY evaluated_at DESC LIMIT 1', [u.studentId]);
    return { latest: r.rows[0] ? camel(r.rows[0]) : null };
  }

  @Roles(...ADMIN)
  @Post('evaluate/:studentId')
  @HttpCode(200)
  evaluate(@Param('studentId') id: string, @Req() req: any) {
    return this.svc.evaluate(reqInt(id, 'studentId'), rawToken(req));
  }

  @Roles(...ADMIN)
  @Post('run')
  @HttpCode(200)
  async run(@Body() body: any, @Req() req: any) {
    const limit = Math.min(Number(body?.limit) || 50, 500);
    const from = Number(body?.fromStudentId) || 1;
    let promoted = 0, failed = 0, evaluated = 0;
    for (let id = from; id < from + limit; id++) {
      try {
        const r = await this.svc.evaluate(id, rawToken(req));
        evaluated++;
        if (r.status === 'PROMOVIDO') promoted++;
      } catch {
        failed++;
      }
    }
    return { evaluated, promoted, failed };
  }

  @Roles(...ADMIN)
  @Get('results')
  async results() {
    return { items: (await this.pool.query('SELECT * FROM promotions ORDER BY evaluated_at DESC LIMIT 100')).rows.map(camel) };
  }
}

@Module({ controllers: [PromotionController], providers: [PromotionService] })
class PromotionModule {}

void bootstrapService(PromotionModule, {
  name: NAME,
  title: 'Promoción',
  database: 'sga_promotion',
  schemaFile: require.resolve('@sga/database/schemas/promotion.sql'),
  port: 3006,
});
