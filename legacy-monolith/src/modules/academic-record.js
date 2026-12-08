'use strict';
/** Módulos MATRÍCULAS, CALIFICACIONES y PROMOCIÓN del monolito. */
const { pool, PERIOD, BusinessError, h, auth, camel, businessEvents, writable, isReadOnly } = require('../core');
const { emit, notify } = require('../events');

const ADMIN = ['academic_admin', 'infra_admin'];

module.exports = function register(app) {
  // ----------------------------------------------------------------- MATRÍCULAS
  app.use('/enrollment', writable('enrollment'));

  async function studentOf(id) {
    const r = await pool.query('SELECT s.*, c.faculty_id FROM students s JOIN careers c ON c.id = s.career_id WHERE s.id = $1', [id]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Estudiante no existe');
    return r.rows[0];
  }

  app.get('/enrollment/offer', auth('student'), h(async (req) => {
    const st = await studentOf(req.user.studentId);
    const subjects = (await pool.query('SELECT * FROM subjects WHERE faculty_id = $1 AND semester = $2 ORDER BY id', [st.faculty_id, st.semester])).rows;
    const ids = subjects.map((s) => s.id);
    const prereq = (await pool.query(`SELECT p.subject_id, p.prerequisite_id, s.code, s.name FROM prerequisites p
      JOIN subjects s ON s.id = p.prerequisite_id WHERE p.subject_id = ANY($1)`, [ids])).rows;
    const passed = new Set((await pool.query("SELECT subject_id FROM grades WHERE student_id = $1 AND status = 'APROBADO'", [st.id])).rows.map((r) => String(r.subject_id)));
    const sections = (await pool.query(`SELECT sec.id, sec.subject_id, sec.parallel, sec.schedule, sec.capacity,
      (SELECT count(*) FROM enrollments e WHERE e.section_id = sec.id AND e.status = 'CONFIRMADA')::int AS taken
      FROM sections sec WHERE sec.subject_id = ANY($1) AND sec.period = $2 ORDER BY sec.parallel`, [ids, PERIOD])).rows;
    const mine = (await pool.query("SELECT * FROM enrollments WHERE student_id = $1 AND period = $2 AND status = 'CONFIRMADA'", [st.id, PERIOD])).rows;
    return {
      period: PERIOD, student: { id: Number(st.id), semester: st.semester, facultyId: Number(st.faculty_id) },
      subjects: subjects.map((s) => {
        const pre = prereq.filter((p) => String(p.subject_id) === String(s.id))
          .map((p) => ({ id: Number(p.prerequisite_id), code: p.code, name: p.name, passed: passed.has(String(p.prerequisite_id)) }));
        const enrolled = mine.find((m) => String(m.subject_id) === String(s.id));
        return {
          id: Number(s.id), code: s.code, name: s.name, credits: s.credits, semester: s.semester, prerequisites: pre,
          canEnroll: pre.every((p) => p.passed) && !enrolled, enrolledSectionId: enrolled ? Number(enrolled.section_id) : null,
          enrollmentId: enrolled ? Number(enrolled.id) : null,
          sections: sections.filter((x) => String(x.subject_id) === String(s.id)).map((x) => ({
            id: Number(x.id), parallel: x.parallel, schedule: x.schedule, capacity: x.capacity, taken: x.taken,
            available: Math.max(x.capacity - x.taken, 0),
          })),
        };
      }),
    };
  }));

  app.get('/enrollment/mine', auth('student'), h(async (req) => {
    const r = await pool.query(`SELECT e.*, s.code AS subject_code, s.name AS subject_name, sec.parallel, sec.schedule
      FROM enrollments e JOIN subjects s ON s.id = e.subject_id JOIN sections sec ON sec.id = e.section_id
      WHERE e.student_id = $1 AND e.period = $2 ORDER BY e.id`, [req.user.studentId, PERIOD]);
    return { period: PERIOD, items: r.rows.map(camel) };
  }));

  app.post('/enrollment/lock', auth('student'), h(async () => ({ ok: true, enforced: false, note: 'El monolito no controla dispositivos' })));

  /**
   * Matrícula al estilo monolito: valida con SELECT y luego inserta. Dentro de una transacción
   * READ COMMITTED, dos solicitudes simultáneas pueden pasar las mismas validaciones.
   */
  app.post('/enrollment/enrollments', auth('student'), h(async (req, res) => {
    const sectionId = Number(req.body?.sectionId);
    if (!Number.isInteger(sectionId) || sectionId < 1) throw new BusinessError(400, 'DATO_INVALIDO', 'sectionId es obligatorio');
    const st = await studentOf(req.user.studentId);
    if (st.status !== 'ACTIVO') throw new BusinessError(422, 'ESTUDIANTE_INACTIVO', 'El estudiante no está activo');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const sec = (await c.query(`SELECT sec.*, sub.name AS subject_name, sub.faculty_id, sub.semester FROM sections sec
        JOIN subjects sub ON sub.id = sec.subject_id WHERE sec.id = $1`, [sectionId])).rows[0];
      if (!sec || sec.period !== PERIOD) throw new BusinessError(404, 'NO_ENCONTRADO', 'Paralelo no existe en el período');
      if (String(sec.faculty_id) !== String(st.faculty_id) || sec.semester > st.semester) {
        throw new BusinessError(422, 'NO_HABILITADA', 'La asignatura no corresponde a su malla o semestre');
      }
      const missing = (await c.query(`SELECT p.prerequisite_id FROM prerequisites p WHERE p.subject_id = $1 AND NOT EXISTS
        (SELECT 1 FROM grades g WHERE g.student_id = $2 AND g.subject_id = p.prerequisite_id AND g.status = 'APROBADO')`, [sec.subject_id, st.id])).rows;
      if (missing.length) throw new BusinessError(422, 'PRERREQUISITO_PENDIENTE', 'Tiene prerrequisitos sin aprobar', missing.map((m) => Number(m.prerequisite_id)));
      const dup = await c.query("SELECT 1 FROM enrollments WHERE student_id = $1 AND period = $2 AND subject_id = $3 AND status = 'CONFIRMADA'", [st.id, PERIOD, sec.subject_id]);
      if (dup.rowCount) throw new BusinessError(409, 'YA_MATRICULADO', 'Ya está matriculado en esta asignatura');
      const used = (await c.query("SELECT count(*)::int n FROM enrollments WHERE section_id = $1 AND status = 'CONFIRMADA'", [sectionId])).rows[0].n;
      if (used >= sec.capacity) throw new BusinessError(409, 'SIN_CUPO', 'No hay cupos disponibles en este paralelo');
      const e = (await c.query(`INSERT INTO enrollments (student_id, period, subject_id, section_id) VALUES ($1,$2,$3,$4) RETURNING *`,
        [st.id, PERIOD, sec.subject_id, sectionId])).rows[0];
      const payload = { enrollmentId: Number(e.id), studentId: Number(st.id), subjectId: Number(sec.subject_id), sectionId, period: PERIOD,
        subjectName: sec.subject_name, parallel: sec.parallel };
      if (await isReadOnly('grades')) await emit(c, 'enrollment.confirmed', payload);
      else {
        await c.query(`INSERT INTO grades (student_id, subject_id, section_id, period) SELECT $1,$2,$3,$4
          WHERE NOT EXISTS (SELECT 1 FROM grades WHERE student_id=$1 AND subject_id=$2 AND period=$4)`, [st.id, sec.subject_id, sectionId, PERIOD]);
      }
      await notify(c, st.id, 'MATRICULA', 'Matrícula confirmada', `${sec.subject_name} paralelo ${sec.parallel}`);
      await c.query('COMMIT');
      businessEvents.inc({ service: 'legacy', event: 'enrollment_confirmed' });
      res.status(201);
      return { enrollment: camel(e), replay: false };
    } catch (err) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }));

  app.delete('/enrollment/enrollments/:id', auth('student'), h(async (req) => {
    const r = await pool.query(`UPDATE enrollments SET status = 'CANCELADA', cancelled_at = now()
      WHERE id = $1 AND student_id = $2 AND status = 'CONFIRMADA' RETURNING *`, [req.params.id, req.user.studentId]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Matrícula no existe o ya fue cancelada');
    const e = r.rows[0];
    if (await isReadOnly('grades')) {
      const c = await pool.connect();
      try { await emit(c, 'enrollment.cancelled', { enrollmentId: Number(e.id), studentId: Number(e.student_id), subjectId: Number(e.subject_id), period: e.period }); } finally { c.release(); }
    } else {
      await pool.query("DELETE FROM grades WHERE student_id=$1 AND subject_id=$2 AND period=$3 AND status='EN_CURSO'", [e.student_id, e.subject_id, e.period]);
    }
    return { enrollment: camel(e) };
  }));

  app.get('/enrollment/stats', auth(...ADMIN), h(async () => {
    const r = (await pool.query(`SELECT
      (SELECT count(*) FROM enrollments WHERE period=$1 AND status='CONFIRMADA')::int AS confirmed,
      (SELECT count(*) FROM enrollments WHERE period=$1 AND status='CANCELADA')::int AS cancelled,
      (SELECT COALESCE(sum(capacity),0) FROM sections WHERE period=$1)::int AS seats_total,
      (SELECT count(*) FROM (SELECT student_id, subject_id FROM enrollments WHERE period=$1 AND status='CONFIRMADA'
         GROUP BY student_id, subject_id HAVING count(*) > 1) d)::int AS duplicate_enrollments,
      (SELECT count(*) FROM (SELECT sec.id FROM sections sec JOIN enrollments e ON e.section_id=sec.id AND e.status='CONFIRMADA'
         WHERE sec.period=$1 GROUP BY sec.id, sec.capacity HAVING count(*) > sec.capacity) o)::int AS overbooked_sections,
      (SELECT COALESCE(sum(n - capacity),0) FROM (SELECT sec.capacity, count(*) n FROM sections sec JOIN enrollments e ON e.section_id=sec.id AND e.status='CONFIRMADA'
         WHERE sec.period=$1 GROUP BY sec.id, sec.capacity HAVING count(*) > sec.capacity) o)::int AS oversold_seats`, [PERIOD])).rows[0];
    return { architecture: 'legacy', period: PERIOD, ...camel(r), seatsTaken: r.confirmed };
  }));

  // ----------------------------------------------------------------- CALIFICACIONES
  app.use('/grades', writable('grades'));

  app.get('/grades/mine', auth('student'), h(async (req) => {
    const r = await pool.query('SELECT * FROM grades WHERE student_id = $1 ORDER BY period DESC, subject_id', [req.user.studentId]);
    return { items: r.rows.map(camel) };
  }));

  app.get('/grades/students/:id/summary', auth(), h(async (req) => {
    const id = Number(req.params.id);
    if (req.user.role === 'student' && req.user.studentId !== id) throw new BusinessError(403, 'PROHIBIDO', 'Solo su propio resumen');
    const r = await pool.query('SELECT subject_id, status, average FROM grades WHERE student_id = $1', [id]);
    const done = r.rows.filter((g) => g.status !== 'EN_CURSO');
    const avg = done.length ? done.reduce((a, g) => a + Number(g.average), 0) / done.length : null;
    return { studentId: id, average: avg === null ? null : Math.round(avg * 100) / 100,
      passedSubjectIds: r.rows.filter((g) => g.status === 'APROBADO').map((g) => Number(g.subject_id)),
      failedSubjectIds: r.rows.filter((g) => g.status === 'REPROBADO').map((g) => Number(g.subject_id)),
      inProgressSubjectIds: r.rows.filter((g) => g.status === 'EN_CURSO').map((g) => Number(g.subject_id)) };
  }));

  app.get('/grades/students/:id', auth('teacher', 'academic_admin'), h(async (req) => {
    const r = await pool.query('SELECT * FROM grades WHERE student_id = $1 ORDER BY period DESC', [req.params.id]);
    return { items: r.rows.map(camel) };
  }));

  app.get('/grades/sections/:sectionId', auth('teacher', 'academic_admin'), h(async (req) => {
    const r = await pool.query('SELECT * FROM grades WHERE section_id = $1 AND period = $2 ORDER BY student_id', [req.params.sectionId, PERIOD]);
    return { items: r.rows.map(camel) };
  }));

  app.get('/grades/:id/history', auth('teacher', 'academic_admin'), h(async (req) => ({
    items: (await pool.query('SELECT * FROM grade_history WHERE grade_id = $1 ORDER BY id DESC', [req.params.id])).rows.map(camel),
  })));

  app.put('/grades/:id', auth('teacher', 'academic_admin'), h(async (req) => {
    const g = (await pool.query('SELECT g.*, sec.teacher_id FROM grades g LEFT JOIN sections sec ON sec.id = g.section_id WHERE g.id = $1', [req.params.id])).rows[0];
    if (!g) throw new BusinessError(404, 'NO_ENCONTRADO', 'Calificación no existe');
    if (req.user.role === 'teacher' && String(g.teacher_id) !== String(req.user.teacherId)) throw new BusinessError(403, 'PROHIBIDO', 'No es docente de este paralelo');
    const vals = { partial1: req.body?.partial1, partial2: req.body?.partial2, final_exam: req.body?.finalExam };
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      for (const [f, v] of Object.entries(vals)) {
        if (v === undefined) continue;
        if (typeof v !== 'number' || v < 0 || v > 10) throw new BusinessError(400, 'DATO_INVALIDO', `${f} debe estar entre 0 y 10`);
        await c.query(`INSERT INTO grade_history (grade_id, field, old_value, new_value, changed_by) VALUES ($1,$2,$3,$4,$5)`, [g.id, f, g[f], v, req.user.sub]);
        g[f] = v;
      }
      const all = [g.partial1, g.partial2, g.final_exam].every((x) => x !== null && x !== undefined);
      const avg = all ? Math.round(((Number(g.partial1) + Number(g.partial2) + Number(g.final_exam)) / 3) * 100) / 100 : null;
      const status = all ? (avg >= 7 ? 'APROBADO' : 'REPROBADO') : 'EN_CURSO';
      const u = (await c.query(`UPDATE grades SET partial1=$2, partial2=$3, final_exam=$4, average=$5, status=$6, updated_by=$7, updated_at=now()
        WHERE id=$1 RETURNING *`, [g.id, g.partial1, g.partial2, g.final_exam, avg, status, req.user.sub])).rows[0];
      if (all) await notify(c, g.student_id, 'NOTAS', 'Calificación registrada', `Promedio ${avg} (${status})`);
      await c.query('COMMIT');
      return camel(u);
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }));

  // ----------------------------------------------------------------- PROMOCIÓN
  app.use('/promotion', writable('promotion'));

  async function evaluate(studentId) {
    const st = await studentOf(studentId);
    const subs = (await pool.query('SELECT id, name FROM subjects WHERE faculty_id = $1 AND semester = $2', [st.faculty_id, st.semester])).rows;
    const passed = new Set((await pool.query("SELECT subject_id FROM grades WHERE student_id=$1 AND status='APROBADO'", [studentId])).rows.map((r) => String(r.subject_id)));
    const pending = subs.filter((s) => !passed.has(String(s.id)));
    const promoted = pending.length === 0;
    const reason = promoted ? `Aprobó todas las asignaturas de ${st.semester}.º semestre` : `Pendientes: ${pending.map((p) => p.name).join(', ')}`;
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      const r = (await c.query(`INSERT INTO promotions (student_id, period, from_semester, to_semester, status, reason) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [studentId, PERIOD, st.semester, promoted ? st.semester + 1 : st.semester, promoted ? 'PROMOVIDO' : 'NO_PROMOVIDO', reason])).rows[0];
      if (promoted) {
        // Un solo escritor por dominio: si Estudiantes ya migró, se le pide el cambio por evento
        if (await isReadOnly('students')) {
          await emit(c, 'promotion.evaluated', { studentId: Number(studentId), status: 'PROMOVIDO', toSemester: st.semester + 1, reason });
        } else {
          await c.query('UPDATE students SET semester = semester + 1, updated_at = now() WHERE id = $1', [studentId]);
        }
      }
      await notify(c, studentId, 'PROMOCION', promoted ? 'Promovido de semestre' : 'Resultado de promoción', reason);
      await c.query('COMMIT');
      return camel(r);
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  app.get('/promotion/mine', auth('student'), h(async (req) => {
    const r = await pool.query('SELECT * FROM promotions WHERE student_id = $1 ORDER BY id DESC LIMIT 1', [req.user.studentId]);
    return { latest: r.rows[0] ? camel(r.rows[0]) : null };
  }));
  app.post('/promotion/evaluate/:studentId', auth(...ADMIN), h(async (req) => evaluate(Number(req.params.studentId))));
  app.post('/promotion/run', auth(...ADMIN), h(async (req) => {
    const limit = Math.min(Number(req.body?.limit) || 50, 500);
    const ids = (await pool.query("SELECT id FROM students WHERE status='ACTIVO' AND id NOT IN (SELECT student_id FROM promotions WHERE period=$1) ORDER BY id LIMIT $2", [PERIOD, limit])).rows;
    let promoted = 0;
    for (const { id } of ids) if ((await evaluate(Number(id))).status === 'PROMOVIDO') promoted++;
    return { evaluated: ids.length, promoted };
  }));
  app.get('/promotion/results', auth(...ADMIN), h(async () => ({
    items: (await pool.query('SELECT * FROM promotions ORDER BY id DESC LIMIT 100')).rows.map(camel),
  })));
};
