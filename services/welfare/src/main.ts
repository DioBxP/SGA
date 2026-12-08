import { Body, Controller, Delete, Get, Headers, Inject, Module, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import type { Pool } from 'pg';
import type { Response } from 'express';
import {
  bootstrapService, PG, Roles, CurrentUser, AuthUser, BusinessError, withTx, writeOutbox, camel, reqInt, reqUuid, reqStr, optStr,
  reqEnum, fmtLocal, metrics,
} from '@sga/common';

const NAME = 'welfare';
class Taken extends Error {}

@ApiTags('Bienestar')
@ApiBearerAuth()
@Controller('welfare')
class WelfareController {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  @Get('slots')
  async slots(@Query('kind') kind?: string, @Query('date') date?: string) {
    const k = kind ? reqEnum(kind, 'kind', ['MEDICA', 'PSICOLOGICA'] as const) : null;
    const r = await this.pool.query(
      `SELECT * FROM welfare_slots WHERE starts_at > now() AND ($1::text IS NULL OR kind = $1)
       AND ($2::date IS NULL OR (starts_at AT TIME ZONE 'America/Guayaquil')::date = $2) ORDER BY starts_at LIMIT 300`,
      [k, date || null],
    );
    return { items: r.rows.map((x) => ({ ...camel(x), available: x.capacity - x.taken })) };
  }

  @Roles('student')
  @Post('appointments')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async book(@Body() body: any, @Headers('idempotency-key') key: string | undefined, @CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    const slotId = reqInt(body?.slotId, 'slotId');
    const reason = optStr(body?.reason, 'reason', 300);
    const idem = key ? reqUuid(key, 'Idempotency-Key') : randomUUID();
    try {
      const out = await withTx(this.pool, async (c) => {
        const slot = (await c.query('SELECT * FROM welfare_slots WHERE id = $1', [slotId])).rows[0];
        if (!slot || new Date(slot.starts_at) < new Date()) throw new BusinessError(404, 'NO_ENCONTRADO', 'Turno no disponible');
        const ins = await c.query(
          `INSERT INTO appointments (student_id, slot_id, kind, reason, idempotency_key) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *`,
          [u.studentId, slotId, slot.kind, reason, idem],
        );
        if (!ins.rowCount) {
          const prev = (await c.query('SELECT * FROM appointments WHERE idempotency_key = $1', [idem])).rows[0];
          if (prev && Number(prev.student_id) === Number(u.studentId)) return { appointment: camel(prev), replay: true };
          throw new BusinessError(409, 'YA_AGENDADA', 'Ya tiene esta cita');
        }
        const seat = await c.query('UPDATE welfare_slots SET taken = taken + 1 WHERE id = $1 AND taken < capacity RETURNING taken', [slotId]);
        if (!seat.rowCount) throw new Taken();
        await writeOutbox(c, 'welfare.booked', {
          appointmentId: ins.rows[0].id, studentId: u.studentId, kind: slot.kind, professional: slot.professional, startsAtLocal: fmtLocal(slot.starts_at),
        });
        return { appointment: camel(ins.rows[0]), replay: false };
      });
      if (!out.replay) metrics.businessEvents.inc({ service: NAME, event: 'appointment_booked' });
      res.status(out.replay ? 200 : 201);
      return out;
    } catch (e) {
      if (e instanceof Taken) throw new BusinessError(409, 'SIN_CUPO', 'El turno ya fue tomado');
      throw e;
    }
  }

  @Roles('student')
  @Get('appointments/mine')
  async mine(@CurrentUser() u: AuthUser) {
    const r = await this.pool.query(
      `SELECT a.*, s.professional, s.starts_at, s.ends_at FROM appointments a JOIN welfare_slots s ON s.id = a.slot_id WHERE a.student_id = $1 ORDER BY s.starts_at DESC`,
      [u.studentId],
    );
    return { items: r.rows.map(camel) };
  }

  @Roles('student')
  @Delete('appointments/:id')
  async cancel(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return withTx(this.pool, async (c) => {
      const r = await c.query(
        `UPDATE appointments SET status='CANCELADA', cancelled_at=now() WHERE id=$1 AND student_id=$2 AND status='AGENDADA' RETURNING *`,
        [reqInt(id, 'id'), u.studentId],
      );
      if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Cita no existe o ya fue cancelada');
      const s = (await c.query('UPDATE welfare_slots SET taken = taken - 1 WHERE id = $1 RETURNING *', [r.rows[0].slot_id])).rows[0];
      await writeOutbox(c, 'welfare.cancelled', { appointmentId: r.rows[0].id, studentId: u.studentId, startsAtLocal: fmtLocal(s.starts_at) });
      return { appointment: camel(r.rows[0]) };
    });
  }

  /** Agenda del personal de Bienestar. No incluye notas clínicas. */
  @Roles('welfare_staff')
  @Get('appointments')
  async agenda(@Query('date') date?: string) {
    const r = await this.pool.query(
      `SELECT a.*, s.professional, s.starts_at FROM appointments a JOIN welfare_slots s ON s.id = a.slot_id
       WHERE ($1::date IS NULL OR (s.starts_at AT TIME ZONE 'America/Guayaquil')::date = $1) ORDER BY s.starts_at LIMIT 200`,
      [date || null],
    );
    return { items: r.rows.map(camel) };
  }

  /** Historial restringido: solo el rol welfare_staff accede a notas clínicas. */
  @Roles('welfare_staff')
  @Get('appointments/:id/notes')
  async notes(@Param('id') id: string) {
    return { items: (await this.pool.query('SELECT * FROM clinical_notes WHERE appointment_id = $1 ORDER BY id', [reqInt(id, 'id')])).rows.map(camel) };
  }

  @Roles('welfare_staff')
  @Post('appointments/:id/notes')
  async addNote(@Param('id') id: string, @Body() body: any, @CurrentUser() u: AuthUser) {
    const aid = reqInt(id, 'id');
    const note = reqStr(body?.note, 'note', 4000);
    return withTx(this.pool, async (c) => {
      const a = await c.query(`UPDATE appointments SET status = 'ATENDIDA' WHERE id = $1 AND status IN ('AGENDADA','ATENDIDA') RETURNING id`, [aid]);
      if (!a.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Cita no existe o fue cancelada');
      const r = await c.query('INSERT INTO clinical_notes (appointment_id, author_user_id, note) VALUES ($1,$2,$3) RETURNING *', [aid, u.sub, note]);
      return camel(r.rows[0]);
    });
  }
}

@Module({ controllers: [WelfareController] })
class WelfareModule {}

void bootstrapService(WelfareModule, {
  name: NAME,
  title: 'Bienestar',
  database: 'sga_welfare',
  schemaFile: require.resolve('@sga/database/schemas/welfare.sql'),
  port: 3007,
});
