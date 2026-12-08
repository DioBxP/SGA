'use strict';
/** Módulos BIENESTAR (citas), BECAS, GIMNASIO y NOTIFICACIONES del monolito. */
const { pool, PERIOD, BusinessError, h, auth, camel, businessEvents, writable } = require('../core');
const { notify } = require('../events');

const local = (d) => new Date(d).toLocaleString('es-EC', {
  timeZone: 'America/Guayaquil', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

/** Ejecuta fn en una transacción con una conexión del pool compartido. */
async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

module.exports = function register(app) {
  // ----------------------------------------------------------------- BIENESTAR
  app.use('/welfare', writable('welfare'));

  app.get('/welfare/slots', auth(), h(async (req) => {
    const r = await pool.query(`SELECT s.*, (SELECT count(*) FROM appointments a WHERE a.slot_id = s.id AND a.status = 'AGENDADA')::int AS taken
      FROM welfare_slots s WHERE s.starts_at > now() AND ($1::text IS NULL OR s.kind = $1)
      AND ($2::date IS NULL OR (s.starts_at AT TIME ZONE 'America/Guayaquil')::date = $2) ORDER BY s.starts_at LIMIT 300`,
    [req.query.kind || null, req.query.date || null]);
    return { items: r.rows.map((x) => ({ ...camel(x), available: Math.max(x.capacity - x.taken, 0) })) };
  }));

  app.post('/welfare/appointments', auth('student'), h(async (req, res) => {
    const slotId = Number(req.body?.slotId);
    if (!slotId) throw new BusinessError(400, 'DATO_INVALIDO', 'slotId es obligatorio');
    const out = await tx(async (c) => {
      const slot = (await c.query('SELECT * FROM welfare_slots WHERE id = $1', [slotId])).rows[0];
      if (!slot || new Date(slot.starts_at) < new Date()) throw new BusinessError(404, 'NO_ENCONTRADO', 'Turno no disponible');
      const used = (await c.query("SELECT count(*)::int n FROM appointments WHERE slot_id = $1 AND status = 'AGENDADA'", [slotId])).rows[0].n;
      if (used >= slot.capacity) throw new BusinessError(409, 'SIN_CUPO', 'El turno ya fue tomado');
      const a = (await c.query(`INSERT INTO appointments (student_id, slot_id, kind, reason) VALUES ($1,$2,$3,$4) RETURNING *`,
        [req.user.studentId, slotId, slot.kind, req.body?.reason || null])).rows[0];
      await notify(c, req.user.studentId, 'BIENESTAR', 'Cita agendada', `${slot.kind === 'MEDICA' ? 'Cita médica' : 'Cita psicológica'} con ${slot.professional}, ${local(slot.starts_at)}`);
      return a;
    });
    businessEvents.inc({ service: 'legacy', event: 'appointment_booked' });
    res.status(201);
    return { appointment: camel(out), replay: false };
  }));

  app.get('/welfare/appointments/mine', auth('student'), h(async (req) => ({
    items: (await pool.query(`SELECT a.*, s.professional, s.starts_at, s.ends_at FROM appointments a JOIN welfare_slots s ON s.id = a.slot_id
      WHERE a.student_id = $1 ORDER BY s.starts_at DESC`, [req.user.studentId])).rows.map(camel),
  })));

  app.delete('/welfare/appointments/:id', auth('student'), h(async (req) => {
    const r = await pool.query(`UPDATE appointments SET status='CANCELADA', cancelled_at=now() WHERE id=$1 AND student_id=$2 AND status='AGENDADA' RETURNING *`,
      [req.params.id, req.user.studentId]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Cita no existe o ya fue cancelada');
    return { appointment: camel(r.rows[0]) };
  }));

  app.get('/welfare/appointments', auth('welfare_staff'), h(async (req) => ({
    items: (await pool.query(`SELECT a.*, s.professional, s.starts_at, st.code AS student_code, st.first_name || ' ' || st.last_name AS student_name
      FROM appointments a JOIN welfare_slots s ON s.id = a.slot_id JOIN students st ON st.id = a.student_id
      WHERE ($1::date IS NULL OR (s.starts_at AT TIME ZONE 'America/Guayaquil')::date = $1) ORDER BY s.starts_at LIMIT 200`, [req.query.date || null])).rows.map(camel),
  })));

  app.get('/welfare/appointments/:id/notes', auth('welfare_staff'), h(async (req) => ({
    items: (await pool.query('SELECT * FROM clinical_notes WHERE appointment_id = $1 ORDER BY id', [req.params.id])).rows.map(camel),
  })));

  app.post('/welfare/appointments/:id/notes', auth('welfare_staff'), h(async (req, res) => {
    if (!req.body?.note) throw new BusinessError(400, 'DATO_INVALIDO', 'La nota es obligatoria');
    const r = await pool.query('INSERT INTO clinical_notes (appointment_id, author_user_id, note) VALUES ($1,$2,$3) RETURNING *', [req.params.id, req.user.sub, req.body.note]);
    await pool.query("UPDATE appointments SET status='ATENDIDA' WHERE id=$1 AND status='AGENDADA'", [req.params.id]);
    res.status(201);
    return camel(r.rows[0]);
  }));

  // ----------------------------------------------------------------- BECAS
  app.use('/scholarships', writable('scholarships'));

  app.get('/scholarships/types', auth(), h(async () => ({ items: (await pool.query('SELECT * FROM scholarship_types ORDER BY id')).rows.map(camel) })));

  app.post('/scholarships/applications', auth('student'), h(async (req, res) => {
    const typeId = Number(req.body?.typeId);
    const type = (await pool.query('SELECT * FROM scholarship_types WHERE id = $1', [typeId])).rows[0];
    if (!type) throw new BusinessError(404, 'NO_ENCONTRADO', 'Tipo de beca no existe');
    const dup = await pool.query('SELECT 1 FROM scholarship_applications WHERE student_id=$1 AND type_id=$2 AND period=$3', [req.user.studentId, typeId, PERIOD]);
    if (dup.rowCount) throw new BusinessError(409, 'YA_SOLICITADA', 'Ya envió una solicitud de esta beca en el período');
    // En el monolito el promedio se calcula con un JOIN directo a la tabla de notas
    const avg = (await pool.query("SELECT round(avg(average), 2) AS a FROM grades WHERE student_id = $1 AND status <> 'EN_CURSO'", [req.user.studentId])).rows[0].a;
    if (avg !== null && Number(avg) < Number(type.min_average)) {
      throw new BusinessError(422, 'REQUISITO_NO_CUMPLIDO', `Promedio ${avg} menor al mínimo ${type.min_average}`);
    }
    const a = await tx(async (c) => {
      const r = (await c.query(`INSERT INTO scholarship_applications (student_id, type_id, period, average_snapshot, justification)
        VALUES ($1,$2,$3,$4,$5) RETURNING *`, [req.user.studentId, typeId, PERIOD, avg, req.body?.justification || null])).rows[0];
      await notify(c, req.user.studentId, 'BECAS', 'Solicitud de beca enviada', `${type.name}: en revisión`);
      return r;
    });
    res.status(201);
    return camel(a);
  }));

  app.get('/scholarships/applications/mine', auth('student'), h(async (req) => ({
    items: (await pool.query(`SELECT a.*, t.name AS type_name FROM scholarship_applications a JOIN scholarship_types t ON t.id = a.type_id
      WHERE a.student_id = $1 ORDER BY a.id DESC`, [req.user.studentId])).rows.map(camel),
  })));

  app.get('/scholarships/applications', auth('academic_admin', 'welfare_staff'), h(async (req) => ({
    items: (await pool.query(`SELECT a.*, t.name AS type_name FROM scholarship_applications a JOIN scholarship_types t ON t.id = a.type_id
      WHERE ($1::text IS NULL OR a.status = $1) ORDER BY a.id DESC LIMIT 200`, [req.query.status || null])).rows.map(camel),
  })));

  app.post('/scholarships/applications/:id/decision', auth('academic_admin', 'welfare_staff'), h(async (req) => {
    const decision = req.body?.decision;
    if (!['APROBADA', 'RECHAZADA'].includes(decision)) throw new BusinessError(400, 'DATO_INVALIDO', 'decision debe ser APROBADA o RECHAZADA');
    return tx(async (c) => {
      const r = (await c.query(`UPDATE scholarship_applications SET status=$2, decided_at=now(), decided_by=$3, decision_comment=$4
        WHERE id=$1 AND status NOT IN ('APROBADA','RECHAZADA') RETURNING *`, [req.params.id, decision, req.user.sub, req.body?.comment || null])).rows[0];
      if (!r) throw new BusinessError(409, 'YA_DECIDIDA', 'La solicitud no existe o ya fue decidida');
      await notify(c, r.student_id, 'BECAS', `Beca ${decision === 'APROBADA' ? 'aprobada' : 'rechazada'}`, req.body?.comment || '');
      return camel(r);
    });
  }));

  // ----------------------------------------------------------------- GIMNASIO
  app.use('/gym', writable('gym'));

  app.get('/gym/slots', auth(), h(async (req) => {
    const r = await pool.query(`SELECT s.*, (SELECT count(*) FROM gym_reservations r WHERE r.slot_id = s.id AND r.status = 'ACTIVA')::int AS taken
      FROM gym_slots s WHERE s.starts_at > now() AND ($1::date IS NULL OR (s.starts_at AT TIME ZONE 'America/Guayaquil')::date = $1)
      ORDER BY s.starts_at, s.area LIMIT 200`, [req.query.date || null]);
    return { items: r.rows.map((x) => ({ ...camel(x), available: Math.max(x.capacity - x.taken, 0) })) };
  }));

  app.post('/gym/reservations', auth('student'), h(async (req, res) => {
    const slotId = Number(req.body?.slotId);
    if (!slotId) throw new BusinessError(400, 'DATO_INVALIDO', 'slotId es obligatorio');
    const out = await tx(async (c) => {
      const slot = (await c.query('SELECT * FROM gym_slots WHERE id = $1', [slotId])).rows[0];
      if (!slot || new Date(slot.starts_at) < new Date()) throw new BusinessError(404, 'NO_ENCONTRADO', 'Turno no disponible');
      const dup = await c.query("SELECT 1 FROM gym_reservations WHERE student_id=$1 AND slot_id=$2 AND status='ACTIVA'", [req.user.studentId, slotId]);
      if (dup.rowCount) throw new BusinessError(409, 'YA_RESERVADO', 'Ya tiene reserva en este turno');
      const used = (await c.query("SELECT count(*)::int n FROM gym_reservations WHERE slot_id=$1 AND status='ACTIVA'", [slotId])).rows[0].n;
      if (used >= slot.capacity) throw new BusinessError(409, 'SIN_CUPO', 'El turno está lleno');
      const r = (await c.query('INSERT INTO gym_reservations (student_id, slot_id) VALUES ($1,$2) RETURNING *', [req.user.studentId, slotId])).rows[0];
      await notify(c, req.user.studentId, 'GIMNASIO', 'Reserva de gimnasio confirmada', `Turno ${slot.area} ${local(slot.starts_at)}`);
      return r;
    });
    businessEvents.inc({ service: 'legacy', event: 'gym_reserved' });
    res.status(201);
    return { reservation: camel(out), replay: false };
  }));

  app.get('/gym/reservations/mine', auth('student'), h(async (req) => ({
    items: (await pool.query(`SELECT r.*, s.area, s.starts_at, s.ends_at FROM gym_reservations r JOIN gym_slots s ON s.id = r.slot_id
      WHERE r.student_id = $1 ORDER BY s.starts_at DESC`, [req.user.studentId])).rows.map(camel),
  })));

  app.delete('/gym/reservations/:id', auth('student'), h(async (req) => {
    const r = await pool.query(`UPDATE gym_reservations SET status='CANCELADA', cancelled_at=now() WHERE id=$1 AND student_id=$2 AND status='ACTIVA' RETURNING *`,
      [req.params.id, req.user.studentId]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Reserva no existe o ya fue cancelada');
    return { reservation: camel(r.rows[0]) };
  }));

  // ----------------------------------------------------------------- NOTIFICACIONES
  app.use('/notifications', writable('notifications'));

  app.get('/notifications/mine', auth('student'), h(async (req) => ({
    items: (await pool.query('SELECT * FROM notifications WHERE student_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50', [req.user.studentId])).rows.map(camel),
  })));

  app.post('/notifications/:id/read', auth('student'), h(async (req) => {
    await pool.query('UPDATE notifications SET read_at = now() WHERE id = $1 AND student_id = $2', [req.params.id, req.user.studentId]);
    return { ok: true };
  }));
};
