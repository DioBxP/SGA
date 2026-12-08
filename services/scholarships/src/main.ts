import { Body, Controller, Get, HttpCode, Inject, Module, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import {
  bootstrapService, PG, Roles, CurrentUser, AuthUser, BusinessError, withTx, writeOutbox, camel, reqInt, optStr, reqEnum,
  CURRENT_PERIOD, RemoteDomain, rawToken, metrics,
} from '@sga/common';

const NAME = 'scholarships';

@ApiTags('Becas')
@ApiBearerAuth()
@Controller('scholarships')
class ScholarshipsController {
  private readonly grades = new RemoteDomain(NAME, 'grades', 1500);
  constructor(@Inject(PG) private readonly pool: Pool) {}

  @Get('types')
  async types() {
    return { items: (await this.pool.query('SELECT * FROM scholarship_types ORDER BY id')).rows.map(camel) };
  }

  /**
   * El requisito de promedio se consulta a Calificaciones. Si Calificaciones no responde, la
   * solicitud NO se pierde: queda PENDIENTE_VERIFICACION (degradación controlada).
   */
  @Roles('student')
  @Post('applications')
  async apply(@Body() body: any, @CurrentUser() u: AuthUser, @Req() req: any) {
    const typeId = reqInt(body?.typeId, 'typeId');
    const justification = optStr(body?.justification, 'justification', 2000);
    const type = (await this.pool.query('SELECT * FROM scholarship_types WHERE id = $1', [typeId])).rows[0];
    if (!type) throw new BusinessError(404, 'NO_ENCONTRADO', 'Tipo de beca no existe');
    let average: number | null = null;
    let status = 'ENVIADA';
    try {
      const s = await this.grades.get<{ average: number | null }>(`/grades/students/${u.studentId}/summary`, rawToken(req));
      average = s.average;
      if (average !== null && average < Number(type.min_average)) {
        throw new BusinessError(422, 'REQUISITO_NO_CUMPLIDO', `Promedio ${average} menor al mínimo ${type.min_average}`);
      }
    } catch (e) {
      if (e instanceof BusinessError && e.status === 422) throw e;
      status = 'PENDIENTE_VERIFICACION';
    }
    return withTx(this.pool, async (c) => {
      const r = await c.query(
        `INSERT INTO scholarship_applications (student_id, type_id, period, status, average_snapshot, justification)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (student_id, type_id, period) DO NOTHING RETURNING *`,
        [u.studentId, typeId, CURRENT_PERIOD(), status, average, justification],
      );
      if (!r.rowCount) throw new BusinessError(409, 'YA_SOLICITADA', 'Ya envió una solicitud de esta beca en el período');
      await writeOutbox(c, 'scholarship.submitted', { applicationId: r.rows[0].id, studentId: u.studentId, typeName: type.name, status });
      metrics.businessEvents.inc({ service: NAME, event: 'scholarship_submitted' });
      return camel(r.rows[0]);
    });
  }

  @Roles('student')
  @Get('applications/mine')
  async mine(@CurrentUser() u: AuthUser) {
    const r = await this.pool.query(
      `SELECT a.*, t.name AS type_name FROM scholarship_applications a JOIN scholarship_types t ON t.id = a.type_id WHERE a.student_id = $1 ORDER BY a.id DESC`,
      [u.studentId],
    );
    return { items: r.rows.map(camel) };
  }

  @Roles('academic_admin', 'welfare_staff')
  @Get('applications')
  async list(@Query('status') status?: string) {
    const r = await this.pool.query(
      `SELECT a.*, t.name AS type_name FROM scholarship_applications a JOIN scholarship_types t ON t.id = a.type_id
       WHERE ($1::text IS NULL OR a.status = $1) ORDER BY a.id DESC LIMIT 200`,
      [status || null],
    );
    return { items: r.rows.map(camel) };
  }

  /** Aprobación respetando el cupo del tipo de beca; el candado por tipo evita aprobar de más en paralelo. */
  @Roles('academic_admin', 'welfare_staff')
  @Post('applications/:id/decision')
  @HttpCode(200)
  async decide(@Param('id') id: string, @Body() body: any, @CurrentUser() u: AuthUser) {
    const decision = reqEnum(body?.decision, 'decision', ['APROBADA', 'RECHAZADA'] as const);
    const comment = optStr(body?.comment, 'comment', 1000);
    return withTx(this.pool, async (c) => {
      const app = (await c.query('SELECT a.*, t.name AS type_name, t.quota FROM scholarship_applications a JOIN scholarship_types t ON t.id = a.type_id WHERE a.id = $1', [reqInt(id, 'id')])).rows[0];
      if (!app) throw new BusinessError(404, 'NO_ENCONTRADO', 'Solicitud no existe');
      if (['APROBADA', 'RECHAZADA'].includes(app.status)) throw new BusinessError(409, 'YA_DECIDIDA', 'La solicitud ya fue decidida');
      if (decision === 'APROBADA') {
        await c.query('SELECT pg_advisory_xact_lock(7000 + $1::int)', [app.type_id]);
        const used = (await c.query(`SELECT count(*)::int n FROM scholarship_applications WHERE type_id = $1 AND period = $2 AND status = 'APROBADA'`, [app.type_id, app.period])).rows[0].n;
        if (used >= app.quota) throw new BusinessError(409, 'CUPO_BECAS_AGOTADO', `Se alcanzó el cupo de ${app.quota} becas de este tipo`);
      }
      const r = (await c.query(
        `UPDATE scholarship_applications SET status = $2, decided_at = now(), decided_by = $3, decision_comment = $4 WHERE id = $1 RETURNING *`,
        [app.id, decision, u.sub, comment],
      )).rows[0];
      await writeOutbox(c, 'scholarship.decided', { applicationId: r.id, studentId: r.student_id, status: decision, typeName: app.type_name, comment });
      return camel(r);
    });
  }
}

@Module({ controllers: [ScholarshipsController] })
class ScholarshipsModule {}

void bootstrapService(ScholarshipsModule, {
  name: NAME,
  title: 'Becas',
  database: 'sga_scholarships',
  schemaFile: require.resolve('@sga/database/schemas/scholarships.sql'),
  port: 3008,
});
