import { Body, Controller, Delete, Get, Headers, Inject, Module, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import type { Pool } from 'pg';
import type { Response } from 'express';
import {
  bootstrapService, PG, Roles, CurrentUser, AuthUser, BusinessError, withTx, writeOutbox, camel, reqInt, reqUuid, fmtLocal, metrics,
} from '@sga/common';

const NAME = 'gym';
class Full extends Error {}

/**
 * Gimnasio: el primer servicio migrado (fase 2). Tiene el mismo problema que matrícula en pequeño
 * (capacidad limitada por turno), así que sirve de ensayo del control de cupos atómico.
 */
@ApiTags('Gimnasio')
@ApiBearerAuth()
@Controller('gym')
class GymController {
  constructor(@Inject(PG) private readonly pool: Pool) {}

  @Get('slots')
  async slots(@Query('date') date?: string) {
    const r = await this.pool.query(
      `SELECT * FROM gym_slots WHERE starts_at > now() AND ($1::date IS NULL OR (starts_at AT TIME ZONE 'America/Guayaquil')::date = $1)
       ORDER BY starts_at, area LIMIT 200`,
      [date || null],
    );
    return { items: r.rows.map((x) => ({ ...camel(x), available: x.capacity - x.taken })) };
  }

  @Roles('student')
  @Post('reservations')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async reserve(@Body() body: any, @Headers('idempotency-key') key: string | undefined, @CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    const slotId = reqInt(body?.slotId, 'slotId');
    const idem = key ? reqUuid(key, 'Idempotency-Key') : randomUUID();
    try {
      const out = await withTx(this.pool, async (c) => {
        const slot = (await c.query('SELECT * FROM gym_slots WHERE id = $1', [slotId])).rows[0];
        if (!slot || new Date(slot.starts_at) < new Date()) throw new BusinessError(404, 'NO_ENCONTRADO', 'Turno no disponible');
        const ins = await c.query(
          `INSERT INTO gym_reservations (student_id, slot_id, idempotency_key) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *`,
          [u.studentId, slotId, idem],
        );
        if (!ins.rowCount) {
          const prev = (await c.query('SELECT * FROM gym_reservations WHERE idempotency_key = $1', [idem])).rows[0];
          if (prev && Number(prev.student_id) === Number(u.studentId)) return { reservation: camel(prev), replay: true };
          throw new BusinessError(409, 'YA_RESERVADO', 'Ya tiene reserva en este turno');
        }
        const seat = await c.query('UPDATE gym_slots SET taken = taken + 1 WHERE id = $1 AND taken < capacity RETURNING taken', [slotId]);
        if (!seat.rowCount) throw new Full();
        await writeOutbox(c, 'gym.reserved', { reservationId: ins.rows[0].id, studentId: u.studentId, slotId, area: slot.area, startsAtLocal: fmtLocal(slot.starts_at) });
        return { reservation: camel(ins.rows[0]), replay: false };
      });
      if (!out.replay) metrics.businessEvents.inc({ service: NAME, event: 'gym_reserved' });
      res.status(out.replay ? 200 : 201);
      return out;
    } catch (e) {
      if (e instanceof Full) throw new BusinessError(409, 'SIN_CUPO', 'El turno está lleno');
      throw e;
    }
  }

  @Roles('student')
  @Get('reservations/mine')
  async mine(@CurrentUser() u: AuthUser) {
    const r = await this.pool.query(
      `SELECT r.*, s.area, s.starts_at, s.ends_at FROM gym_reservations r JOIN gym_slots s ON s.id = r.slot_id WHERE r.student_id = $1 ORDER BY s.starts_at DESC`,
      [u.studentId],
    );
    return { items: r.rows.map(camel) };
  }

  @Roles('student')
  @Delete('reservations/:id')
  async cancel(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return withTx(this.pool, async (c) => {
      const r = await c.query(
        `UPDATE gym_reservations SET status='CANCELADA', cancelled_at=now() WHERE id=$1 AND student_id=$2 AND status='ACTIVA' RETURNING *`,
        [reqInt(id, 'id'), u.studentId],
      );
      if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Reserva no existe o ya fue cancelada');
      const s = (await c.query('UPDATE gym_slots SET taken = taken - 1 WHERE id = $1 RETURNING *', [r.rows[0].slot_id])).rows[0];
      await writeOutbox(c, 'gym.cancelled', { reservationId: r.rows[0].id, studentId: u.studentId, area: s.area, startsAtLocal: fmtLocal(s.starts_at) });
      return { reservation: camel(r.rows[0]) };
    });
  }

  @Roles('infra_admin', 'welfare_staff')
  @Get('occupancy')
  async occupancy() {
    const r = await this.pool.query(
      `SELECT (starts_at AT TIME ZONE 'America/Guayaquil')::date AS day, sum(capacity)::int AS capacity, sum(taken)::int AS taken
       FROM gym_slots WHERE starts_at > now() GROUP BY 1 ORDER BY 1`,
    );
    return { items: r.rows.map(camel) };
  }
}

@Module({ controllers: [GymController] })
class GymModule {}

void bootstrapService(GymModule, {
  name: NAME,
  title: 'Gimnasio',
  database: 'sga_gym',
  schemaFile: require.resolve('@sga/database/schemas/gym.sql'),
  port: 3009,
});
