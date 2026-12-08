import { Controller, Get, HttpCode, Inject, Injectable, Module, OnModuleInit, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Pool } from 'pg';
import {
  bootstrapService, PG, EVENTS, EventBus, Roles, CurrentUser, AuthUser, withTx, markProcessed, camel, reqInt, metrics, SgaEvent,
} from '@sga/common';

const NAME = 'notifications';

/** Plantillas de aviso por tipo de evento. */
const TEMPLATES: Record<string, (p: any) => [string, string, string] | null> = {
  'gym.reserved': (p) => ['GIMNASIO', 'Reserva de gimnasio confirmada', `Turno ${p.area} ${p.startsAtLocal}`],
  'gym.cancelled': (p) => ['GIMNASIO', 'Reserva de gimnasio cancelada', `Turno ${p.area} ${p.startsAtLocal}`],
  'welfare.booked': (p) => ['BIENESTAR', 'Cita agendada', `${p.kind === 'MEDICA' ? 'Cita médica' : 'Cita psicológica'} con ${p.professional}, ${p.startsAtLocal}`],
  'welfare.cancelled': (p) => ['BIENESTAR', 'Cita cancelada', `Su cita del ${p.startsAtLocal} fue cancelada`],
  'scholarship.submitted': (p) => ['BECAS', 'Solicitud de beca enviada', `${p.typeName}: ${p.status === 'PENDIENTE_VERIFICACION' ? 'pendiente de verificar promedio' : 'en revisión'}`],
  'scholarship.decided': (p) => ['BECAS', `Beca ${p.status === 'APROBADA' ? 'aprobada' : 'rechazada'}`, `${p.typeName}. ${p.comment || ''}`.trim()],
  'enrollment.confirmed': (p) => ['MATRICULA', 'Matrícula confirmada', `${p.subjectName ?? 'Asignatura'} paralelo ${p.parallel ?? ''}`.trim()],
  'enrollment.cancelled': (p) => ['MATRICULA', 'Matrícula cancelada', `${p.subjectName ?? 'Asignatura'}`],
  'grade.recorded': (p) => (p.status === 'EN_CURSO' ? null : ['NOTAS', 'Calificación registrada', `Promedio ${p.average} (${p.status})`]),
  'promotion.evaluated': (p) => ['PROMOCION', p.status === 'PROMOVIDO' ? 'Promovido de semestre' : 'Resultado de promoción', p.reason ?? ''],
  'auth.suspicious_login': (p) => ['SEGURIDAD', 'Intento de acceso sospechoso', `Se bloquearon ${p.attempts} intentos fallidos desde ${p.ip}`],
  'legacy.notification': (p) => [p.type, p.title, p.body],
};

@Injectable()
class NotificationsService implements OnModuleInit {
  constructor(@Inject(PG) private readonly pool: Pool, @Inject(EVENTS) private readonly bus: EventBus) {}

  async onModuleInit() {
    await this.bus.subscribe(['#'], (e) => this.handle(e));
  }

  async handle(evt: SgaEvent) {
    const tpl = TEMPLATES[evt.type];
    if (!tpl) return;
    // El monolito publica su propio aviso como legacy.notification; sus eventos de dominio no generan otro
    if (evt.source === 'legacy' && evt.type !== 'legacy.notification') return;
    const out = tpl(evt.payload);
    if (!out || !evt.payload.studentId) return;
    await withTx(this.pool, async (c) => {
      const owner = (await c.query(`SELECT value FROM service_state WHERE key = 'owner'`)).rows[0]?.value;
      if (owner !== 'new') return; // un solo escritor: mientras el monolito sea dueño, él escribe los avisos
      if (!(await markProcessed(c, evt.id))) return;
      await c.query('INSERT INTO notifications (student_id, type, title, body) VALUES ($1,$2,$3,$4)', [evt.payload.studentId, ...out]);
      metrics.businessEvents.inc({ service: NAME, event: 'notification_created' });
    });
  }
}

@ApiTags('Notificaciones')
@ApiBearerAuth()
@Controller('notifications')
class NotificationsController {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  @Roles('student')
  @Get('mine')
  async mine(@CurrentUser() u: AuthUser) {
    const r = await this.pool.query('SELECT * FROM notifications WHERE student_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50', [u.studentId]);
    return { items: r.rows.map(camel) };
  }

  @Roles('student')
  @Post(':id/read')
  @HttpCode(200)
  async read(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await this.pool.query('UPDATE notifications SET read_at = now() WHERE id = $1 AND student_id = $2', [reqInt(id, 'id'), u.studentId]);
    return { ok: true };
  }
}

@Module({ controllers: [NotificationsController], providers: [NotificationsService] })
class NotificationsModule {}

void bootstrapService(NotificationsModule, {
  name: NAME,
  title: 'Notificaciones',
  database: 'sga_notifications',
  schemaFile: require.resolve('@sga/database/schemas/notifications.sql'),
  port: 3010,
});
