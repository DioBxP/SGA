'use strict';
/**
 * Adaptador de eventos del monolito (capa anticorrupción, instalada en la Fase 1).
 * Fowler llama a esto "event interception": el monolito publica lo que hace y escucha lo que
 * hacen los servicios nuevos, para que los módulos que AÚN viven en él sigan viendo datos correctos.
 *
 *  - Publica (con outbox) cuando escribe en un dominio que ya es de un servicio nuevo.
 *  - Consume eventos de los servicios nuevos y actualiza su copia local SOLO de dominios migrados.
 */
const amqp = require('amqplib');
const { pool, isReadOnly } = require('./core');

const EXCHANGE = 'sga.events';
let channel = null;
let connected = false;

async function ensureOutbox() {
  await pool.query(`CREATE TABLE IF NOT EXISTS legacy_outbox (
    id bigserial PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz);
    CREATE TABLE IF NOT EXISTS legacy_processed_events (event_id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());`);
}

/** Inserta el evento en la misma transacción que el cambio (client = conexión de la transacción). */
async function emit(client, type, payload) {
  await client.query('INSERT INTO legacy_outbox (type, payload) VALUES ($1, $2)', [type, JSON.stringify(payload)]);
}

/** Notificar: si Notificaciones sigue en el monolito se escribe aquí; si migró, se publica el evento. */
async function notify(client, studentId, type, title, body) {
  if (await isReadOnly('notifications')) {
    await emit(client, 'legacy.notification', { studentId, type, title, body });
  } else {
    await client.query('INSERT INTO notifications (student_id, type, title, body) VALUES ($1,$2,$3,$4)', [studentId, type, title, body]);
  }
}

async function connect() {
  const url = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
  while (!connected) {
    try {
      const conn = await amqp.connect(url, { timeout: 3000 });
      conn.on('error', () => undefined);
      conn.on('close', () => {
        connected = false;
        channel = null;
        setTimeout(connect, 3000);
      });
      channel = await conn.createConfirmChannel();
      await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
      const sub = await conn.createChannel();
      await sub.assertQueue('legacy.events', { durable: true });
      for (const key of ['gym.*', 'welfare.*', 'scholarship.*', 'enrollment.*', 'grade.*', 'student.*', 'academic.*', 'promotion.*', 'auth.*']) {
        await sub.bindQueue('legacy.events', EXCHANGE, key);
      }
      await sub.prefetch(20);
      await sub.consume('legacy.events', async (msg) => {
        if (!msg) return;
        try {
          await handle(JSON.parse(msg.content.toString()));
          sub.ack(msg);
        } catch (e) {
          console.error('[legacy:eventos]', e.message);
          sub.nack(msg, false, !msg.fields.redelivered);
        }
      });
      connected = true;
      console.log('[legacy] adaptador de eventos conectado a RabbitMQ');
    } catch (e) {
      console.warn(`[legacy] RabbitMQ no disponible (${e.message}); reintento en 3 s`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

const NOTIFY = {
  'gym.reserved': (p) => ['GIMNASIO', 'Reserva de gimnasio confirmada', `Turno ${p.area} ${p.startsAtLocal}`],
  'gym.cancelled': (p) => ['GIMNASIO', 'Reserva de gimnasio cancelada', `Turno ${p.area} ${p.startsAtLocal}`],
  'welfare.booked': (p) => ['BIENESTAR', 'Cita agendada', `${p.kind === 'MEDICA' ? 'Cita médica' : 'Cita psicológica'} con ${p.professional}, ${p.startsAtLocal}`],
  'welfare.cancelled': (p) => ['BIENESTAR', 'Cita cancelada', `Su cita del ${p.startsAtLocal} fue cancelada`],
  'scholarship.submitted': (p) => ['BECAS', 'Solicitud de beca enviada', `${p.typeName}: en revisión`],
  'scholarship.decided': (p) => ['BECAS', `Beca ${p.status === 'APROBADA' ? 'aprobada' : 'rechazada'}`, `${p.typeName}. ${p.comment || ''}`],
  'enrollment.confirmed': (p) => ['MATRICULA', 'Matrícula confirmada', `${p.subjectName || 'Asignatura'} paralelo ${p.parallel || ''}`],
  'enrollment.cancelled': (p) => ['MATRICULA', 'Matrícula cancelada', `${p.subjectName || 'Asignatura'}`],
  'grade.recorded': (p) => ['NOTAS', 'Calificación registrada', `Promedio ${p.average ?? '-'} (${p.status})`],
  'promotion.evaluated': (p) => ['PROMOCION', p.status === 'PROMOVIDO' ? 'Promovido de semestre' : 'Resultado de promoción', p.reason || ''],
  'auth.suspicious_login': (p) => ['SEGURIDAD', 'Intento de acceso sospechoso', `Se bloquearon intentos fallidos desde ${p.ip}`],
};

async function handle(evt) {
  if (evt.source === 'legacy') return;
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const fresh = await c.query('INSERT INTO legacy_processed_events (event_id) VALUES ($1) ON CONFLICT DO NOTHING', [evt.id]);
    if (fresh.rowCount === 0) return void (await c.query('COMMIT'));
    const p = evt.payload;
    // 1) Notificaciones: el monolito las escribe mientras siga siendo dueño de ese dominio
    if (NOTIFY[evt.type] && p.studentId && !(await isReadOnly('notifications'))) {
      const [type, title, body] = NOTIFY[evt.type](p);
      await c.query('INSERT INTO notifications (student_id, type, title, body) VALUES ($1,$2,$3,$4)', [p.studentId, type, title, body]);
    }
    // 2) Copias locales de dominios ya migrados, para que los módulos que quedan en el monolito no lean datos viejos
    if (evt.type === 'grade.recorded' && (await isReadOnly('grades'))) {
      await c.query(`INSERT INTO grades (id, student_id, subject_id, section_id, period, partial1, partial2, final_exam, average, status, updated_by, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now()) ON CONFLICT (id) DO UPDATE SET partial1=EXCLUDED.partial1, partial2=EXCLUDED.partial2,
        final_exam=EXCLUDED.final_exam, average=EXCLUDED.average, status=EXCLUDED.status, updated_by=EXCLUDED.updated_by, updated_at=now()`,
      [p.gradeId, p.studentId, p.subjectId, p.sectionId, p.period, p.partial1, p.partial2, p.finalExam, p.average, p.status, p.updatedBy]);
    }
    if (evt.type === 'student.updated' && (await isReadOnly('students'))) {
      await c.query('UPDATE students SET semester=$2, status=$3, email=$4, updated_at=now() WHERE id=$1', [p.id, p.semester, p.status, p.email]);
    }
    if (evt.type === 'academic.section.upserted' && (await isReadOnly('academic'))) {
      await c.query(`INSERT INTO sections (id, subject_id, period, parallel, teacher_id, schedule, room, capacity) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (id) DO UPDATE SET capacity=EXCLUDED.capacity, schedule=EXCLUDED.schedule, room=EXCLUDED.room, teacher_id=EXCLUDED.teacher_id`,
      [p.id, p.subjectId, p.period, p.parallel, p.teacherId, p.schedule, p.room, p.capacity]);
    }
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

function startRelay() {
  let running = false;
  setInterval(async () => {
    if (running || !connected || !channel) return;
    running = true;
    const c = await pool.connect().catch(() => null);
    if (!c) return void (running = false);
    try {
      await c.query('BEGIN');
      const rows = (await c.query('SELECT id, type, payload, created_at FROM legacy_outbox WHERE published_at IS NULL ORDER BY id LIMIT 200 FOR UPDATE SKIP LOCKED')).rows;
      for (const r of rows) {
        const evt = { id: `legacy-${r.id}`, type: r.type, source: 'legacy', occurredAt: new Date(r.created_at).toISOString(), payload: r.payload };
        channel.publish(EXCHANGE, r.type, Buffer.from(JSON.stringify(evt)), { persistent: true, messageId: evt.id });
      }
      if (rows.length) {
        await channel.waitForConfirms();
        await c.query('UPDATE legacy_outbox SET published_at = now() WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
      }
      await c.query('COMMIT');
    } catch {
      await c.query('ROLLBACK').catch(() => undefined);
    } finally {
      c.release();
      running = false;
    }
  }, 500).unref();
}

module.exports = { ensureOutbox, emit, notify, connect, startRelay, isConnected: () => connected };
