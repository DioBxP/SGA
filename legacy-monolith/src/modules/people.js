'use strict';
/** Módulos AUTENTICACIÓN, ESTUDIANTES y GESTIÓN ACADÉMICA del monolito. */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool, SECRET, BusinessError, h, auth, camel, businessEvents, writable } = require('../core');

const STAFF = ['academic_admin', 'welfare_staff', 'infra_admin'];

module.exports = function register(app) {
  // ----------------------------------------------------------------- AUTENTICACIÓN
  app.use('/auth', writable('auth'));

  app.post('/auth/login', h(async (req) => {
    const { username, password, deviceId, deviceLabel } = req.body || {};
    if (!username || !password) throw new BusinessError(400, 'DATO_INVALIDO', 'Usuario y contraseña son obligatorios');
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    const u = (await pool.query('SELECT * FROM users WHERE username = $1 AND active', [String(username).toLowerCase()])).rows[0];
    const ok = u && (await bcrypt.compare(String(password), u.password_hash));
    await pool.query('INSERT INTO login_attempts (username, ip, success) VALUES ($1,$2,$3)', [String(username).toLowerCase(), ip, Boolean(ok)]);
    if (!ok) throw new BusinessError(401, 'CREDENCIALES_INVALIDAS', 'Usuario o contraseña incorrectos');
    // El monolito NO limita sesiones ni dispositivos: un estudiante puede entrar desde 5 equipos a la vez
    const sid = crypto.randomUUID();
    await pool.query(`INSERT INTO sessions (id, user_id, device_id, device_label, ip, user_agent, expires_at)
      VALUES ($1,$2,$3,$4,$5,$6, now() + interval '4 hours')`, [sid, u.id, deviceId || null, deviceLabel || null, ip, req.headers['user-agent'] || null]);
    const payload = { sub: Number(u.id), username: u.username, role: u.role, studentId: u.student_id && Number(u.student_id),
      teacherId: u.teacher_id && Number(u.teacher_id), sid, did: deviceId };
    const token = jwt.sign(payload, SECRET, { expiresIn: 4 * 3600, issuer: 'sga-legacy' });
    businessEvents.inc({ service: 'legacy', event: 'login' });
    return { token, user: { id: Number(u.id), username: u.username, fullName: u.full_name, role: u.role,
      studentId: payload.studentId, teacherId: payload.teacherId }, session: { id: sid, deviceLabel: deviceLabel || null }, issuer: 'sga-legacy' };
  }));

  app.post('/auth/logout', auth(), h(async (req) => {
    await pool.query('UPDATE sessions SET revoked_at = now() WHERE id = $1', [req.user.sid]);
    return { ok: true, note: 'El monolito no puede invalidar el token antes de que expire' };
  }));

  app.get('/auth/me', auth(), h(async (req) => {
    const u = (await pool.query('SELECT id, username, full_name, role, student_id, teacher_id FROM users WHERE id = $1', [req.user.sub])).rows[0];
    return { ...camel(u), id: Number(u.id), sessionId: req.user.sid, issuer: 'sga-legacy' };
  }));

  app.get('/auth/sessions', auth(), h(async (req) => {
    const r = await pool.query(`SELECT id, device_id, device_label, ip, created_at, last_seen_at FROM sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`, [req.user.sub]);
    return { sessions: r.rows.map(camel), limit: null, enforced: false };
  }));

  app.delete('/auth/sessions/:id', auth(), h(async (req) => {
    await pool.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND (user_id = $2 OR $3)', [req.params.id, req.user.sub, req.user.role === 'infra_admin']);
    return { ok: true };
  }));

  app.get('/auth/admin/attempts', auth('infra_admin'), h(async () => {
    const r = await pool.query('SELECT username, ip, success, created_at FROM login_attempts ORDER BY id DESC LIMIT 100');
    return { attempts: r.rows.map(camel) };
  }));

  // ----------------------------------------------------------------- ESTUDIANTES
  app.use('/students', writable('students'));

  app.get('/students/me', auth('student'), h(async (req) => {
    const r = await pool.query(`SELECT s.*, c.name AS career_name, c.faculty_id, f.name AS faculty_name FROM students s
      JOIN careers c ON c.id = s.career_id JOIN faculties f ON f.id = c.faculty_id WHERE s.id = $1`, [req.user.studentId]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Estudiante no existe');
    return camel(r.rows[0]);
  }));

  app.get('/students', auth(...STAFF), h(async (req) => {
    const size = Math.min(Number(req.query.size) || 20, 100);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const q = req.query.q ? `%${String(req.query.q).toLowerCase()}%` : null;
    const r = await pool.query(`SELECT s.*, count(*) OVER() AS total FROM students s
      WHERE ($1::text IS NULL OR lower(s.code || ' ' || s.first_name || ' ' || s.last_name) LIKE $1)
      ORDER BY s.id LIMIT $2 OFFSET $3`, [q, size, (page - 1) * size]);
    return { items: r.rows.map((x) => { const { total, ...rest } = x; return camel(rest); }), total: Number(r.rows[0]?.total || 0), page, size };
  }));

  app.get('/students/:id', auth(), h(async (req) => {
    const id = Number(req.params.id);
    if (req.user.role === 'student' && req.user.studentId !== id) throw new BusinessError(403, 'PROHIBIDO', 'Solo puede ver su propio perfil');
    const r = await pool.query('SELECT * FROM students WHERE id = $1', [id]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Estudiante no existe');
    return camel(r.rows[0]);
  }));

  app.patch('/students/:id', auth('academic_admin'), h(async (req) => {
    const { email, status, semester } = req.body || {};
    const r = await pool.query(`UPDATE students SET email = COALESCE($2, email), status = COALESCE($3, status),
      semester = COALESCE($4, semester), updated_at = now() WHERE id = $1 RETURNING *`, [req.params.id, email || null, status || null, semester || null]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Estudiante no existe');
    return camel(r.rows[0]);
  }));

  // ----------------------------------------------------------------- GESTIÓN ACADÉMICA
  app.use('/academic', writable('academic'));

  app.get('/academic/faculties', auth(), h(async () => ({ items: (await pool.query('SELECT * FROM faculties ORDER BY id')).rows.map(camel) })));
  app.get('/academic/careers', auth(), h(async () => ({ items: (await pool.query('SELECT * FROM careers ORDER BY id')).rows.map(camel) })));
  app.get('/academic/teachers', auth(), h(async (req) => ({
    items: (await pool.query('SELECT * FROM teachers WHERE ($1::bigint IS NULL OR faculty_id = $1) ORDER BY id', [req.query.facultyId || null])).rows.map(camel),
  })));
  app.get('/academic/subjects', auth(), h(async (req) => {
    const r = await pool.query(`SELECT s.*, COALESCE(array_agg(p.prerequisite_id) FILTER (WHERE p.prerequisite_id IS NOT NULL), '{}') AS prerequisite_ids
      FROM subjects s LEFT JOIN prerequisites p ON p.subject_id = s.id
      WHERE ($1::bigint IS NULL OR s.faculty_id = $1) AND ($2::int IS NULL OR s.semester = $2)
      GROUP BY s.id ORDER BY s.id`, [req.query.facultyId || null, req.query.semester || null]);
    return { items: r.rows.map((x) => ({ ...camel(x), prerequisiteIds: x.prerequisite_ids.map(Number) })) };
  }));
  app.get('/academic/sections', auth(), h(async (req) => {
    const r = await pool.query(`SELECT sec.*, sub.code AS subject_code, sub.name AS subject_name,
      t.first_name || ' ' || t.last_name AS teacher_name FROM sections sec JOIN subjects sub ON sub.id = sec.subject_id
      LEFT JOIN teachers t ON t.id = sec.teacher_id
      WHERE ($1::text IS NULL OR sec.period = $1) AND ($2::bigint IS NULL OR sec.subject_id = $2) AND ($3::bigint IS NULL OR sec.teacher_id = $3)
      ORDER BY sec.subject_id, sec.parallel`, [req.query.period || null, req.query.subjectId || null, req.query.teacherId || null]);
    return { items: r.rows.map(camel) };
  }));
  app.put('/academic/sections/:id', auth('academic_admin'), h(async (req) => {
    const { capacity, schedule, room, teacherId } = req.body || {};
    // El monolito no impide bajar el cupo por debajo de los ya matriculados
    const r = await pool.query(`UPDATE sections SET capacity = COALESCE($2, capacity), schedule = COALESCE($3, schedule),
      room = COALESCE($4, room), teacher_id = COALESCE($5, teacher_id) WHERE id = $1 RETURNING *`,
    [req.params.id, capacity ?? null, schedule ?? null, room ?? null, teacherId ?? null]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Paralelo no existe');
    return camel(r.rows[0]);
  }));
};
