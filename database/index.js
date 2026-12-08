'use strict';
/**
 * Paquete @sga/database
 *  - Lista de bases de datos y esquemas.
 *  - Especificación de cada DOMINIO del Strangler Fig: fase, dependencias, tablas.
 *  - migrateDomain / verifyDomain / rollbackDomain: copiar datos del monolito al servicio
 *    nuevo con un solo escritor por dominio, verificar integridad y revertir de forma segura.
 */
const path = require('path');
const fs = require('fs');
const { Pool } = require('pg');

const DATABASES = {
  legacy: 'sga_legacy',
  auth: 'sga_auth',
  students: 'sga_students',
  academic: 'sga_academic',
  enrollment: 'sga_enrollment',
  grades: 'sga_grades',
  promotion: 'sga_promotion',
  welfare: 'sga_welfare',
  scholarships: 'sga_scholarships',
  gym: 'sga_gym',
  notifications: 'sga_notifications',
  gateway: 'sga_gateway',
  lab: 'sga_lab',
};

const schemaPath = (name) => path.join(__dirname, 'schemas', `${name}.sql`);

function pool(database, max = 5) {
  return new Pool({
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD,
    database,
    max,
    application_name: 'sga-migrator',
  }).on('error', () => undefined).on('connect', (c) => c.on('error', () => undefined));
}

async function ensureDatabases() {
  const admin = pool('postgres', 1);
  try {
    for (const db of Object.values(DATABASES)) {
      const r = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [db]);
      if (!r.rowCount) await admin.query(`CREATE DATABASE ${db}`);
    }
  } finally {
    await admin.end();
  }
}

async function applySchemas() {
  for (const [name, db] of Object.entries(DATABASES)) {
    const p = pool(db, 1);
    try {
      await p.query(fs.readFileSync(schemaPath(name), 'utf8'));
      if (['notifications', 'grades', 'enrollment', 'students'].includes(name)) {
        await p.query(SERVICE_STATE_SQL);
      }
    } finally {
      await p.end();
    }
  }
}

/** Indica a los consumidores de eventos del servicio nuevo si ya son el dueño del dominio. */
const SERVICE_STATE_SQL = `CREATE TABLE IF NOT EXISTS service_state (key text PRIMARY KEY, value text NOT NULL);
INSERT INTO service_state (key, value) VALUES ('owner', 'legacy') ON CONFLICT DO NOTHING;`;

// ---------------------------------------------------------------------------------------------
// Especificación de dominios. Orden y dependencias según la matriz de priorización de la propuesta.
// ---------------------------------------------------------------------------------------------
const T = (name, columns, opts = {}) => ({ name, columns, key: opts.key || ['id'], ...opts });

const DOMAINS = {
  gym: {
    phase: 2, label: 'Gimnasio', deps: [], db: 'gym',
    tables: [
      T('gym_slots', ['id', 'area', 'starts_at', 'ends_at', 'capacity']),
      T('gym_reservations', ['id', 'student_id', 'slot_id', 'status', 'created_at', 'cancelled_at']),
    ],
    after: async (target) => {
      await target.query(`UPDATE gym_slots s SET taken = COALESCE((SELECT count(*) FROM gym_reservations r
        WHERE r.slot_id = s.id AND r.status = 'ACTIVA'), 0)`);
    },
  },
  welfare: {
    phase: 2, label: 'Bienestar', deps: [], db: 'welfare',
    tables: [
      T('welfare_slots', ['id', 'kind', 'professional', 'starts_at', 'ends_at', 'capacity']),
      T('appointments', ['id', 'student_id', 'slot_id', 'kind', 'reason', 'status', 'created_at', 'cancelled_at']),
      T('clinical_notes', ['id', 'appointment_id', 'author_user_id', 'note', 'created_at']),
    ],
    after: async (target) => {
      await target.query(`UPDATE welfare_slots s SET taken = COALESCE((SELECT count(*) FROM appointments a
        WHERE a.slot_id = s.id AND a.status = 'AGENDADA'), 0)`);
    },
  },
  scholarships: {
    phase: 2, label: 'Becas', deps: [], db: 'scholarships',
    tables: [
      T('scholarship_types', ['id', 'code', 'name', 'description', 'min_average', 'quota']),
      T('scholarship_applications', ['id', 'student_id', 'type_id', 'period', 'status', 'average_snapshot',
        'justification', 'submitted_at', 'decided_at', 'decided_by', 'decision_comment']),
    ],
  },
  notifications: {
    phase: 3, label: 'Notificaciones', deps: [], db: 'notifications', stateful: true,
    tables: [T('notifications', ['id', 'student_id', 'type', 'title', 'body', 'created_at', 'read_at'])],
  },
  students: {
    phase: 3, label: 'Estudiantes', deps: [], db: 'students', stateful: true,
    tables: [T('students', ['id', 'code', 'first_name', 'last_name', 'email', 'career_id', 'semester', 'status',
      'enrolled_since', 'created_at', 'updated_at'])],
  },
  academic: {
    phase: 3, label: 'Gestión académica', deps: [], db: 'academic',
    tables: [
      T('faculties', ['id', 'code', 'name']),
      T('careers', ['id', 'faculty_id', 'code', 'name', 'semesters']),
      T('teachers', ['id', 'code', 'first_name', 'last_name', 'email', 'faculty_id']),
      T('subjects', ['id', 'code', 'name', 'credits', 'semester', 'faculty_id']),
      T('prerequisites', ['subject_id', 'prerequisite_id'], { key: ['subject_id', 'prerequisite_id'], noSequence: true }),
      T('sections', ['id', 'subject_id', 'period', 'parallel', 'teacher_id', 'schedule', 'room', 'capacity']),
    ],
  },
  grades: {
    phase: 4, label: 'Calificaciones', deps: ['students', 'academic'], db: 'grades', stateful: true,
    tables: [
      T('grades', ['id', 'student_id', 'subject_id', 'section_id', 'period', 'partial1', 'partial2', 'final_exam',
        'average', 'status', 'updated_by', 'updated_at']),
      T('grade_history', ['id', 'grade_id', 'field', 'old_value', 'new_value', 'changed_by', 'changed_at']),
    ],
  },
  promotion: {
    phase: 4, label: 'Promoción', deps: ['grades', 'students', 'academic'], db: 'promotion',
    tables: [T('promotions', ['id', 'student_id', 'period', 'from_semester', 'to_semester', 'status', 'reason', 'evaluated_at'])],
  },
  auth: {
    phase: 4, label: 'Autenticación', deps: [], db: 'auth',
    tables: [
      T('users', ['id', 'username', 'password_hash', 'full_name', 'role', 'student_id', 'teacher_id', 'active', 'created_at']),
      T('sessions', ['id', 'user_id', 'device_id', 'device_label', 'ip', 'user_agent', 'created_at', 'last_seen_at',
        'expires_at', 'revoked_at'], { noSequence: true }),
      T('login_attempts', ['id', 'username', 'ip', 'success', 'created_at']),
    ],
  },
  enrollment: {
    phase: 5, label: 'Matrículas', deps: ['students', 'academic', 'grades', 'auth', 'notifications'], db: 'enrollment', stateful: true,
    tables: [T('enrollments', ['id', 'student_id', 'period', 'subject_id', 'section_id', 'status', 'created_at', 'cancelled_at'])],
    // Las réplicas se cargan desde las bases NUEVAS de sus dueños (ya migrados por dependencia)
    before: async (target, ctx) => {
      const acad = pool(DATABASES.academic, 2);
      const stud = pool(DATABASES.students, 2);
      const grad = pool(DATABASES.grades, 2);
      try {
        const subjects = (await acad.query('SELECT id, code, name, credits, semester, faculty_id FROM subjects')).rows;
        const prereq = (await acad.query('SELECT subject_id, prerequisite_id FROM prerequisites')).rows;
        const sections = (await acad.query('SELECT id, subject_id, period, parallel, schedule, capacity FROM sections')).rows;
        const careers = (await acad.query('SELECT id, faculty_id FROM careers')).rows;
        const fac = new Map(careers.map((c) => [String(c.id), c.faculty_id]));
        const students = (await stud.query('SELECT id, career_id, semester, status FROM students')).rows
          .map((s) => ({ ...s, faculty_id: fac.get(String(s.career_id)) }));
        const passed = (await grad.query("SELECT DISTINCT student_id, subject_id FROM grades WHERE status = 'APROBADO'")).rows;
        await upsertRows(target, 'subjects_ref', ['id', 'code', 'name', 'credits', 'semester', 'faculty_id'], ['id'], subjects);
        await upsertRows(target, 'prerequisites_ref', ['subject_id', 'prerequisite_id'], ['subject_id', 'prerequisite_id'], prereq);
        await upsertRows(target, 'sections', ['id', 'subject_id', 'period', 'parallel', 'schedule', 'capacity'], ['id'], sections);
        await upsertRows(target, 'students_ref', ['id', 'career_id', 'faculty_id', 'semester', 'status'], ['id'], students);
        await upsertRows(target, 'passed_subjects', ['student_id', 'subject_id'], ['student_id', 'subject_id'], passed);
        ctx.report.replicas = { subjects: subjects.length, sections: sections.length, students: students.length, passed: passed.length };
      } finally {
        await Promise.all([acad.end(), stud.end(), grad.end()]);
      }
    },
    // Datos heredados inconsistentes (duplicados y sobrecupos que el monolito permitió)
    transform: (table, rows, ctx) => {
      if (table !== 'enrollments') return rows;
      const seen = new Set();
      let dup = 0;
      const sorted = [...rows].sort((a, b) => Number(a.id) - Number(b.id));
      for (const r of sorted) {
        if (r.status !== 'CONFIRMADA') continue;
        const k = `${r.student_id}|${r.period}|${r.subject_id}`;
        if (seen.has(k)) {
          r.status = 'CANCELADA';
          r.cancelled_at = r.cancelled_at || new Date();
          dup++;
        } else seen.add(k);
      }
      ctx.report.inheritedDuplicatesCancelled = dup;
      return sorted;
    },
    after: async (target, ctx) => {
      const over = await target.query(`WITH c AS (SELECT section_id, count(*)::int n FROM enrollments WHERE status='CONFIRMADA' GROUP BY section_id)
        SELECT s.id, s.capacity, c.n FROM sections s JOIN c ON c.section_id = s.id WHERE c.n > s.capacity`);
      for (const o of over.rows) await target.query('UPDATE sections SET capacity = $2 WHERE id = $1', [o.id, o.n]);
      ctx.report.inheritedOverbookedSections = over.rows.length;
      await target.query(`UPDATE sections s SET taken = COALESCE((SELECT count(*) FROM enrollments e
        WHERE e.section_id = s.id AND e.status = 'CONFIRMADA'), 0)`);
    },
  },
};

const ORDER = Object.entries(DOMAINS).sort((a, b) => a[1].phase - b[1].phase).map(([k]) => k);

// ---------------------------------------------------------------------------------------------
async function upsertRows(client, table, columns, key, rows, batch = 1000) {
  if (!rows.length) return 0;
  const update = columns.filter((c) => !key.includes(c));
  const set = update.length ? `DO UPDATE SET ${update.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}` : 'DO NOTHING';
  let n = 0;
  for (let i = 0; i < rows.length; i += batch) {
    const chunk = rows.slice(i, i + batch);
    const params = [];
    const values = chunk.map((r, ri) => `(${columns.map((c, ci) => {
      params.push(r[c] === undefined ? null : r[c]);
      return `$${ri * columns.length + ci + 1}`;
    }).join(',')})`);
    await client.query(`INSERT INTO ${table} (${columns.join(',')}) VALUES ${values.join(',')} ON CONFLICT (${key.join(',')}) ${set}`, params);
    n += chunk.length;
  }
  return n;
}

const asText = (cols) => cols.map((c) => `${c}::text AS ${c}`).join(', ');

async function fixSequence(client, table) {
  await client.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), GREATEST((SELECT COALESCE(max(id), 0) FROM ${table}), 1))`);
}

async function checksum(client, table, columns, key) {
  const r = await client.query(
    `SELECT count(*)::int AS n, md5(COALESCE(string_agg(t::text, '|' ORDER BY ${key.join(',')}), '')) AS h
     FROM (SELECT ${columns.join(',')} FROM ${table}) t`,
  );
  return r.rows[0];
}

async function setLegacyReadOnly(legacy, domain, value) {
  await legacy.query(`INSERT INTO domain_flags (domain, read_only, updated_at) VALUES ($1, $2, now())
    ON CONFLICT (domain) DO UPDATE SET read_only = EXCLUDED.read_only, updated_at = now()`, [domain, value]);
}

async function setOwner(target, value) {
  await target.query(SERVICE_STATE_SQL);
  await target.query(`UPDATE service_state SET value = $1 WHERE key = 'owner'`, [value]);
}

/** Copia del monolito al servicio nuevo. Precondición: el dominio ya está en solo lectura en el monolito. */
async function migrateDomain(domain, opts = {}) {
  const spec = DOMAINS[domain];
  if (!spec) throw new Error(`Dominio desconocido: ${domain}`);
  const legacy = pool(DATABASES.legacy);
  const target = pool(DATABASES[spec.db]);
  const ctx = { report: { domain, tables: {} } };
  try {
    if (opts.lockLegacy !== false) {
      await setLegacyReadOnly(legacy, domain, true);
      // Drenaje: el monolito refresca sus indicadores cada 2 s y puede tener transacciones en curso.
      // Se espera a que todas vean "solo lectura" ANTES de copiar, para no perder escrituras tardías.
      await new Promise((r) => setTimeout(r, Number(process.env.MIGRATION_DRAIN_MS || 3000)));
    }
    if (spec.before) await spec.before(target, ctx);
    for (const t of spec.tables) {
      // Se copia como texto para conservar la precisión exacta (microsegundos, numéricos) entre bases
      let rows = (await legacy.query(`SELECT ${asText(t.columns)} FROM ${t.name}`)).rows;
      if (spec.transform) rows = spec.transform(t.name, rows, ctx);
      const n = await upsertRows(target, t.name, t.columns, t.key, rows);
      if (!t.noSequence) await fixSequence(target, t.name);
      ctx.report.tables[t.name] = n;
    }
    if (spec.after) await spec.after(target, ctx);
    if (spec.stateful && opts.setOwner !== false) await setOwner(target, 'new');
    return ctx.report;
  } catch (e) {
    if (opts.lockLegacy !== false) await setLegacyReadOnly(legacy, domain, false).catch(() => undefined);
    throw e;
  } finally {
    await Promise.all([legacy.end(), target.end()]);
  }
}

/** Compara conteo y huella (md5) de cada tabla en ambos lados. */
async function verifyDomain(domain) {
  const spec = DOMAINS[domain];
  const legacy = pool(DATABASES.legacy);
  const target = pool(DATABASES[spec.db]);
  try {
    const tables = [];
    for (const t of spec.tables) {
      const a = await checksum(legacy, t.name, t.columns, t.key);
      const b = await checksum(target, t.name, t.columns, t.key);
      tables.push({ table: t.name, legacy: a.n, nuevo: b.n, countsMatch: a.n === b.n, checksumMatch: a.h === b.h });
    }
    const extra = {};
    if (['gym', 'welfare', 'enrollment'].includes(domain)) {
      const q = {
        gym: `SELECT count(*)::int n FROM gym_slots s WHERE taken <> (SELECT count(*) FROM gym_reservations r WHERE r.slot_id=s.id AND r.status='ACTIVA') OR taken > capacity`,
        welfare: `SELECT count(*)::int n FROM welfare_slots s WHERE taken <> (SELECT count(*) FROM appointments a WHERE a.slot_id=s.id AND a.status='AGENDADA') OR taken > capacity`,
        enrollment: `SELECT count(*)::int n FROM sections s WHERE taken <> (SELECT count(*) FROM enrollments e WHERE e.section_id=s.id AND e.status='CONFIRMADA') OR taken > capacity`,
      }[domain];
      extra.capacityInconsistencies = (await target.query(q)).rows[0].n;
    }
    // En matrícula el monolito puede traer duplicados heredados que se cancelan al migrar: la huella difiere a propósito
    const ok = tables.every((t) => t.countsMatch && (t.checksumMatch || domain === 'enrollment')) && !extra.capacityInconsistencies;
    return { domain, ok, tables, ...extra };
  } finally {
    await Promise.all([legacy.end(), target.end()]);
  }
}

/** Reversión segura: copia de vuelta al monolito lo escrito en el servicio nuevo y le devuelve la escritura. */
async function rollbackDomain(domain) {
  const spec = DOMAINS[domain];
  const legacy = pool(DATABASES.legacy);
  const target = pool(DATABASES[spec.db]);
  const report = { domain, tables: {} };
  try {
    if (spec.stateful) await setOwner(target, 'legacy');
    for (const t of spec.tables) {
      const rows = (await target.query(`SELECT ${asText(t.columns)} FROM ${t.name}`)).rows;
      report.tables[t.name] = await upsertRows(legacy, t.name, t.columns, t.key, rows);
      if (!t.noSequence) await fixSequence(legacy, t.name);
    }
    await setLegacyReadOnly(legacy, domain, false);
    return report;
  } finally {
    await Promise.all([legacy.end(), target.end()]);
  }
}

/** Solo para el Stress Lab (entorno aislado): deja el período sin matrículas en ambos lados. */
async function resetEnrollmentPeriod(period) {
  const legacy = pool(DATABASES.legacy);
  const enr = pool(DATABASES.enrollment);
  try {
    const a = await legacy.query('DELETE FROM enrollments WHERE period = $1', [period]);
    await legacy.query("DELETE FROM grades WHERE period = $1 AND status = 'EN_CURSO'", [period]);
    const b = await enr.query('DELETE FROM enrollments WHERE period = $1', [period]);
    await enr.query('UPDATE sections SET taken = 0 WHERE period = $1', [period]);
    const g = pool(DATABASES.grades);
    await g.query("DELETE FROM grades WHERE period = $1 AND status = 'EN_CURSO'", [period]).finally(() => g.end());
    return { legacyDeleted: a.rowCount, newDeleted: b.rowCount };
  } finally {
    await Promise.all([legacy.end(), enr.end()]);
  }
}

module.exports = {
  DATABASES, DOMAINS, ORDER, SERVICE_STATE_SQL, schemaPath, pool, ensureDatabases, applySchemas,
  migrateDomain, verifyDomain, rollbackDomain, setLegacyReadOnly, setOwner, upsertRows, resetEnrollmentPeriod,
};
