/**
 * Utilidades de las pruebas de integración. Se ejecutan contra el sistema REAL en marcha
 * (docker compose o scripts/local-start.sh), por defecto en http://localhost:8080.
 */
import { createRequire } from 'module';
import { randomUUID } from 'crypto';
const require = createRequire(import.meta.url);
export const db = require('../../database/index.js');

export const BASE = process.env.SGA_URL || 'http://localhost:8080';
export const PASSWORD = process.env.SGA_PASSWORD || 'Uleam2027!';
export const LAB_KEY = process.env.LAB_BYPASS_KEY || 'clave-local-del-laboratorio';
export const PERIOD = process.env.ACADEMIC_PERIOD || '2027-1';

export async function http(method, path, { token, body, headers = {}, base = BASE } = {}) {
  const t0 = performance.now();
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-sga-lab-key': LAB_KEY, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    return { status: 0, json: null, ms: performance.now() - t0, error: e.message };
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json, ms: performance.now() - t0, target: res.headers.get('x-sga-target') };
}

export async function login(username, opts = {}) {
  const r = await http('POST', '/api/auth/login', { body: { username, password: PASSWORD, deviceId: opts.deviceId ?? `test-${username}`, deviceLabel: opts.label ?? 'prueba', forceLogoutOthers: opts.force ?? false } });
  return r;
}
export async function token(username, opts = {}) {
  const r = await login(username, { force: true, ...opts });
  if (r.status !== 200) throw new Error(`login ${username} falló: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json.token;
}

export async function preset(adminToken, name) {
  const r = await http('POST', `/api/admin/preset/${name}`, { token: adminToken });
  if (r.status !== 200 && !(name === 'restore' && r.status === 409)) throw new Error(`preset ${name}: ${r.status} ${JSON.stringify(r.json)}`);
  return r;
}

/** Fija la capacidad de un paralelo en AMBAS bases (monolito y réplica de matrícula). Solo entorno de prueba. */
export async function setCapacity(sectionId, capacity) {
  const L = db.pool(db.DATABASES.legacy, 1);
  const E = db.pool(db.DATABASES.enrollment, 1);
  const A = db.pool(db.DATABASES.academic, 1);
  try {
    const prev = (await L.query('SELECT capacity FROM sections WHERE id = $1', [sectionId])).rows[0].capacity;
    await L.query('UPDATE sections SET capacity = $2 WHERE id = $1', [sectionId, capacity]);
    await A.query('UPDATE sections SET capacity = $2 WHERE id = $1', [sectionId, capacity]);
    await E.query('UPDATE sections SET capacity = GREATEST($2, taken) WHERE id = $1', [sectionId, capacity]);
    return prev;
  } finally {
    await Promise.all([L.end(), E.end(), A.end()]);
  }
}

/** Estudiantes de 1.er semestre de una facultad (sin prerrequisitos) y un paralelo de su malla. */
export async function cohort(n, facultyId = 1) {
  const L = db.pool(db.DATABASES.legacy, 1);
  try {
    const st = (await L.query(`SELECT s.id, lower(s.code) AS username FROM students s JOIN careers c ON c.id = s.career_id
      WHERE c.faculty_id = $1 AND s.semester = 1 AND s.status = 'ACTIVO' ORDER BY s.id LIMIT $2`, [facultyId, n])).rows;
    const sec = (await L.query(`SELECT sec.id, sec.subject_id FROM sections sec JOIN subjects sub ON sub.id = sec.subject_id
      WHERE sub.faculty_id = $1 AND sub.semester = 1 AND sec.period = $2 ORDER BY sec.id`, [facultyId, PERIOD])).rows;
    return { students: st, sections: sec };
  } finally {
    await L.end();
  }
}

export async function countEnrollments(arch, studentIds, subjectId) {
  const p = arch === 'monolith' ? db.pool(db.DATABASES.legacy, 1) : db.pool(db.DATABASES.enrollment, 1);
  try {
    const r = await p.query(`SELECT count(*)::int n FROM enrollments WHERE student_id = ANY($1) AND subject_id = $2 AND period = $3 AND status = 'CONFIRMADA'`,
      [studentIds, subjectId, PERIOD]);
    return r.rows[0].n;
  } finally {
    await p.end();
  }
}

export async function sectionState(arch, sectionId) {
  const p = arch === 'monolith' ? db.pool(db.DATABASES.legacy, 1) : db.pool(db.DATABASES.enrollment, 1);
  try {
    const cap = (await p.query('SELECT capacity FROM sections WHERE id = $1', [sectionId])).rows[0].capacity;
    const n = (await p.query(`SELECT count(*)::int n FROM enrollments WHERE section_id = $1 AND status = 'CONFIRMADA'`, [sectionId])).rows[0].n;
    const taken = arch === 'monolith' ? n : (await p.query('SELECT taken FROM sections WHERE id = $1', [sectionId])).rows[0].taken;
    return { capacity: cap, confirmed: n, taken };
  } finally {
    await p.end();
  }
}

export const uuid = () => randomUUID();
export const tally = (arr) => arr.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});

const results = [];
export function check(name, ok, details) {
  results.push({ name, ok: Boolean(ok), details });
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${details !== undefined ? `  ${typeof details === 'string' ? details : JSON.stringify(details)}` : ''}`);
}
export function note(name, details) {
  results.push({ name, ok: true, note: true, details });
  console.log(`  • ${name}  ${typeof details === 'string' ? details : JSON.stringify(details)}`);
}
export function finish(suite) {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${suite}: ${results.filter((r) => !r.note).length - failed.length}/${results.filter((r) => !r.note).length} comprobaciones correctas`);
  if (process.env.REPORT_DIR) {
    const fs = require('fs');
    fs.mkdirSync(process.env.REPORT_DIR, { recursive: true });
    fs.writeFileSync(`${process.env.REPORT_DIR}/${suite}.json`, JSON.stringify({ suite, at: new Date().toISOString(), results }, null, 2));
  }
  process.exit(failed.length ? 1 : 0);
}
