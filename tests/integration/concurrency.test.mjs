/**
 * Escenarios de concurrencia A–E contra el sistema real, en ambas arquitecturas.
 * Las garantías se EXIGEN al servicio nuevo; para el monolito se REPORTA lo que ocurre (hallazgo).
 * Requiere LAB_MODE=true (cambia rutas a "todo monolito" / "todo microservicios" y reinicia datos).
 *   node tests/integration/concurrency.test.mjs
 */
import { http, token, preset, setCapacity, cohort, countEnrollments, sectionState, uuid, tally, check, note, finish, db, PERIOD } from './_helpers.mjs';

const admin = await token('infra', { deviceId: 'test-infra' });
const TRIALS = Number(process.env.TRIALS || 20);

async function scenarioA(arch) {
  // 5 dispositivos del mismo estudiante intentan iniciar sesión
  const { students, sections } = await cohort(1, 2);
  const st = students[0];
  const logins = [];
  for (let i = 1; i <= 5; i++) logins.push(await http('POST', '/api/auth/login', { body: { username: st.username, password: 'Uleam2027!', deviceId: `A-${arch}-${i}-${uuid()}`, deviceLabel: `Dispositivo ${i}` } }));
  const ok = logins.filter((r) => r.status === 200);
  const codes = tally(logins.map((r) => r.json?.error ?? r.status));
  if (arch === 'microservices') check('A. Autenticación limita las sesiones activas (máx. 2)', ok.length <= 2, codes);
  else note('A. Monolito: sesiones aceptadas desde 5 dispositivos', codes);
  // Todos los tokens obtenidos intentan matricular la MISMA materia a la vez, varias veces cada uno
  const tokens = ok.map((r) => r.json.token);
  const reqs = [];
  for (const t of tokens) for (let k = 0; k < Math.ceil(5 / tokens.length); k++) {
    reqs.push(http('POST', '/api/enrollment/enrollments', { token: t, body: { sectionId: sections[0].id }, headers: { 'idempotency-key': uuid() } }));
  }
  const res = await Promise.all(reqs);
  const n = await countEnrollments(arch, [st.id], sections[0].subject_id);
  const outcome = tally(res.map((r) => r.json?.error ?? r.status));
  if (arch === 'microservices') check('A. Una única matrícula válida con 5 solicitudes simultáneas', n === 1, { matriculas: n, respuestas: outcome });
  else note('A. Monolito: matrículas resultantes del mismo estudiante', { matriculas: n, respuestas: outcome });
  return n;
}

async function scenarioB(arch) {
  // 5 estudiantes distintos compiten por el último cupo, repetido TRIALS veces
  const { students, sections } = await cohort(5 * TRIALS, 3);
  const tokens = await Promise.all(students.map((s) => token(s.username, { deviceId: `B-${s.username}` })));
  let over = 0, winnersTotal = 0;
  for (let t = 0; t < TRIALS; t++) {
    await db.resetEnrollmentPeriod(PERIOD);
    const sec = sections[t % sections.length];
    const original = await setCapacity(sec.id, 1);
    const group = tokens.slice(t * 5, t * 5 + 5);
    const res = await Promise.all(group.map((tk) => http('POST', '/api/enrollment/enrollments', { token: tk, body: { sectionId: sec.id }, headers: { 'idempotency-key': uuid() } })));
    const winners = res.filter((r) => r.status === 201).length;
    const state = await sectionState(arch, sec.id);
    winnersTotal += winners;
    if (state.confirmed > 1) over++;
    await setCapacity(sec.id, original);
  }
  if (arch === 'microservices') check(`B. Último cupo: nunca más de un ganador en ${TRIALS} intentos`, over === 0, { intentosConSobrecupo: over, ganadores: winnersTotal });
  else note(`B. Monolito: intentos con sobrecupo en ${TRIALS} intentos`, { intentosConSobrecupo: over, ganadores: winnersTotal });
  return over;
}

async function scenarioC(arch) {
  // Doble clic: la misma solicitud (misma clave) llega 10 veces
  await db.resetEnrollmentPeriod(PERIOD);
  const { students, sections } = await cohort(1, 4);
  const tk = await token(students[0].username, { deviceId: `C-${students[0].username}` });
  const key = uuid();
  const res = await Promise.all(Array.from({ length: 10 }, () => http('POST', '/api/enrollment/enrollments', { token: tk, body: { sectionId: sections[0].id }, headers: { 'idempotency-key': key } })));
  const n = await countEnrollments(arch, [students[0].id], sections[0].subject_id);
  const outcome = tally(res.map((r) => (r.status === 200 && r.json?.replay ? 'REPETICION' : r.json?.error ?? r.status)));
  if (arch === 'microservices') {
    check('C. Doble clic: un solo registro', n === 1, outcome);
    check('C. Las repeticiones reciben la respuesta original (sin error)', res.every((r) => r.status === 200 || r.status === 201), outcome);
  } else note('C. Monolito: doble clic', { matriculas: n, respuestas: outcome });
}

async function scenarioD() {
  // Fallo a mitad: se cortan las conexiones de la base de Matrículas mientras llegan 40 solicitudes
  await db.resetEnrollmentPeriod(PERIOD);
  const { students, sections } = await cohort(40, 5);
  const tokens = await Promise.all(students.map((s) => token(s.username, { deviceId: `D-${s.username}` })));
  const admin = db.pool('postgres', 1);
  const reqs = tokens.map((tk, i) => http('POST', '/api/enrollment/enrollments', { token: tk, body: { sectionId: sections[i % sections.length].id }, headers: { 'idempotency-key': uuid() } }));
  await new Promise((r) => setTimeout(r, 30));
  const killed = (await admin.query(`SELECT count(pg_terminate_backend(pid))::int n FROM pg_stat_activity WHERE datname = 'sga_enrollment' AND pid <> pg_backend_pid()`)).rows[0].n;
  const res = await Promise.all(reqs);
  await admin.end();
  const E = db.pool(db.DATABASES.enrollment, 1);
  const mismatch = (await E.query(`SELECT count(*)::int n FROM sections s WHERE taken <> (SELECT count(*) FROM enrollments e WHERE e.section_id = s.id AND e.status = 'CONFIRMADA')`)).rows[0].n;
  const over = (await E.query('SELECT count(*)::int n FROM sections WHERE taken > capacity')).rows[0].n;
  await E.end();
  note('D. Conexiones cortadas durante la ráfaga', { conexionesTerminadas: killed, respuestas: tally(res.map((r) => r.status)) });
  check('D. Sin cupos perdidos ni matrículas huérfanas tras el fallo', mismatch === 0 && over === 0, { contadoresInconsistentes: mismatch, sobrecupos: over });
  check('D. Los fallos se informan como error técnico (5xx), nunca como éxito falso', res.every((r) => r.status === 201 || r.status >= 500 || r.status === 409), tally(res.map((r) => r.status)));
}

async function scenarioE() {
  // Saturación: ráfaga de 400 solicitudes simultáneas; el sistema rechaza con 503/429 controlados, no se cae ni corrompe datos
  await db.resetEnrollmentPeriod(PERIOD);
  const L = db.pool(db.DATABASES.legacy, 1);
  const st = (await L.query(`SELECT lower(code) u FROM students WHERE semester = 1 ORDER BY id LIMIT 400`)).rows.map((r) => r.u);
  await L.end();
  const tokens = [];
  for (let i = 0; i < st.length; i += 50) tokens.push(...(await Promise.all(st.slice(i, i + 50).map((u) => token(u, { deviceId: `E-${u}` })))));
  const t0 = Date.now();
  const res = await Promise.all(tokens.map(async (tk) => {
    const o = await http('GET', '/api/enrollment/offer', { token: tk });
    const s = o.json?.subjects?.find((x) => x.canEnroll);
    if (!s) return { status: o.status, json: o.json };
    return http('POST', '/api/enrollment/enrollments', { token: tk, body: { sectionId: s.sections[0].id }, headers: { 'idempotency-key': uuid() } });
  }));
  const E = db.pool(db.DATABASES.enrollment, 1);
  const over = (await E.query('SELECT count(*)::int n FROM sections WHERE taken > capacity')).rows[0].n;
  const dup = (await E.query(`SELECT count(*)::int n FROM (SELECT 1 FROM enrollments WHERE status='CONFIRMADA' GROUP BY student_id, period, subject_id HAVING count(*) > 1) d`)).rows[0].n;
  await E.end();
  const statuses = tally(res.map((r) => r.status));
  note('E. Ráfaga de 400 matrículas', { segundos: (Date.now() - t0) / 1000, respuestas: statuses });
  check('E. Ningún error 500 no controlado', !statuses[500], statuses);
  check('E. Sin sobrecupos ni duplicados bajo saturación', over === 0 && dup === 0, { sobrecupos: over, duplicados: dup });
}

console.log('\n== Arquitectura: MONOLITO (hallazgos, no se exige)');
await preset(admin, 'monolith');
await db.resetEnrollmentPeriod(PERIOD);
await scenarioA('monolith');
await scenarioB('monolith');
await scenarioC('monolith');

console.log('\n== Arquitectura: MICROSERVICIOS (garantías exigidas)');
await preset(admin, 'microservices');
await db.resetEnrollmentPeriod(PERIOD);
await scenarioA('microservices');
await scenarioB('microservices');
await scenarioC('microservices');
await scenarioD();
await scenarioE();

await preset(admin, 'restore');
await db.resetEnrollmentPeriod(PERIOD);
finish('concurrencia');
