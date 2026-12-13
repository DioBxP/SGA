// Ejecución dentro del contenedor stress-lab del proyecto aislado.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(process.cwd() + '/package.json');
const db = require('./database/index.js');
const [scenario, variant, index, size = '0'] = process.argv.slice(2);
const repetition = Number(index);
assert.ok([1, 2, 3].includes(repetition));
assert.equal(process.env.LAB_MODE, 'true');
const gateway = 'http://api-gateway:8080';
const lab = 'http://127.0.0.1:3100';
const password = process.env.LAB_PASSWORD;
const period = process.env.ACADEMIC_PERIOD || '2027-1';
assert.ok(password, 'Se requiere la contraseña de la semilla del laboratorio');
const startedAt = new Date().toISOString();

async function http(path, { token, body, idempotencyKey, base = gateway, method = body ? 'POST' : 'GET', timeoutMs = 30_000 } = {}) {
  const start = performance.now();
  try {
    const result = await fetch(base + path, {
      method, signal: AbortSignal.timeout(timeoutMs), body: body ? JSON.stringify(body) : undefined,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
    });
    const text = await result.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { message: text.slice(0, 200) }; }
    return { status: result.status, ms: performance.now() - start, target: result.headers.get('x-sga-target'), data };
  } catch (error) { return { status: 0, ms: performance.now() - start, data: { error: error.cause?.code || error.name } }; }
}
const expect = (response, status) => {
  assert.equal(response.status, status, JSON.stringify(response.data));
  return response.data;
};
async function login(username) {
  const body = { username, password, deviceId: 'lab-e5-' + username, forceLogoutOthers: true };
  let response = await http('/api/auth/login', { body });
  for (let retry = 0; response.status === 429 && retry < 3; retry++) {
    await sleep(10_500);
    response = await http('/api/auth/login', { body });
  }
  return expect(response, 200).token;
}
const admin = await login('infra');
const labCfg = expect(await http('/lab/config', { token: admin, base: lab }), 200);
assert.equal(labCfg.labMode, true);
assert.equal(labCfg.target, gateway, 'El Stress Lab debe pasar por el gateway aislado');

function stats(items) {
  const sorted = items.map(x => x.ms).sort((a, b) => a - b);
  return {
    requests: items.length, p95ms: sorted[Math.ceil(sorted.length * .95)-1],
    byStatus: Object.fromEntries(Object.entries(Object.groupBy(items, x => x.status)).map(([k, v]) => [k, v.length])),
    httpErrors: items.filter(x => x.status === 0 || x.status >= 500).length,
    rateLimited: items.filter(x => x.status === 429).length,
  };
}
const slim = item => ({ status: item.status, ms: item.ms, target: item.target, error: item.data?.error });
async function cohort(n) {
  const legacy = db.pool(db.DATABASES.legacy, 1);
  try {
    const { rows } = await legacy.query('SELECT lower(code) AS username FROM students WHERE semester=1 AND status=$1 ORDER BY id LIMIT $2', ['ACTIVO', n]);
    assert.equal(rows.length, n);
    const tokens = [];
    // El inicio de sesión queda fuera de la ventana de medición.
    for (let i=0; i<n; i+=10) tokens.push(...await Promise.all(rows.slice(i, i+10).map(row => login(row.username))));
    return tokens;
  } finally { await legacy.end(); }
}
async function usePreset(name) {
  expect(await http('/api/admin/preset/' + name, { token: admin, method: 'POST' }), 200);
}
async function enrollment() {
  assert.ok([500, 1000].includes(Number(size)));
  assert.ok(['monolith', 'microservices'].includes(variant));
  const run = expect(await http('/lab/tests', { token: admin, base: lab, body: {
    vus: Number(size), durationS: 45, rampS: 15, engine: 'native', profile: 'load', operation: 'enrollment',
    architecture: variant, resetData: true, label: 'E5 repeticion ' + repetition + ' ' + variant,
  } }), 201);
  console.error('[E5] Matrícula iniciada:', run.id);
  const deadline = Date.now() + 20 * 60_000;
  const pollingErrors = [];
  let consecutiveErrors = 0;
  while (Date.now() < deadline) {
    await sleep(8000);
    const response = await http('/lab/tests/' + run.id, { token: admin, base: lab, timeoutMs: 15_000 });
    if ([0, 429, 502, 503, 504].includes(response.status)) {
      const entry = { at: new Date().toISOString(), status: response.status, error: response.data?.error };
      pollingErrors.push(entry);
      consecutiveErrors++;
      console.error('[E5] Consulta de avance temporalmente indisponible', run.id, entry.status, entry.error ?? '');
      if (consecutiveErrors < 10) continue;
      throw new Error('Falló repetidamente la consulta de avance ' + run.id + ' (HTTP ' + response.status + ').');
    }
    consecutiveErrors = 0;
    const status = expect(response, 200);
    if (status.status === 'COMPLETADA') return { ...status, pollingErrors };
    assert.ok(['PREPARANDO', 'EN_COLA', 'EJECUTANDO'].includes(status.status), JSON.stringify({ id: run.id, status: status.status, error: status.error }));
  }
  throw new Error('Se agotó el tiempo de espera de la corrida ' + run.id);
}
async function medical() {
  assert.ok(['monolith', 'microservices'].includes(variant));
  await usePreset(variant);
  try {
    const tokens = await cohort(25);
    const pool = db.pool(variant === 'monolith' ? db.DATABASES.legacy : db.DATABASES.welfare, 1);
    try {
      const { rows: slots } = await pool.query(
        "INSERT INTO welfare_slots (kind,professional,starts_at,ends_at,capacity) SELECT 'MEDICA','Profesional sintético E5',NOW()+interval '1 day',NOW()+interval '1 day 1 hour',1 FROM generate_series(1,20) RETURNING id",
      );
      const planned = [0,3,6,9,12,15,15,15,15,15,18,22,26,30,34,38,42,46,50,54];
      const start = performance.now();
      const trials = await Promise.all(slots.map(async ({ id }, i) => {
        await sleep(Math.max(0, planned[i]*1000-(performance.now()-start)));
        const group = await Promise.all(tokens.slice(i % 5 * 5, (i % 5 + 1) * 5).map(token =>
          http('/api/welfare/appointments', { token, body: { slotId: Number(id) }, idempotencyKey: randomUUID() }),
        ));
        return { id: Number(id), plannedSecond: planned[i], attempts: group.map(slim) };
      }));
      const { rows: stored } = await pool.query("SELECT slot_id,count(*)::int n FROM appointments WHERE slot_id=ANY($1::bigint[]) AND status='AGENDADA' GROUP BY slot_id", [slots.map(x => x.id)]);
      const counts = new Map(stored.map(x => [Number(x.slot_id), x.n]));
      const output = trials.map(trial => ({ ...trial, persisted: counts.get(trial.id) || 0 }));
      const expectedTarget = variant === 'monolith' ? 'legacy' : 'new';
      const all = output.flatMap(x => x.attempts);
      return { ...stats(all), slots: output, wrongTarget: all.filter(x => x.target !== expectedTarget).length,
        persisted: stored.reduce((n,x) => n+x.n, 0), overflow: stored.filter(x => x.n > 1).length,
        reachedCriterion: output.every(x => x.persisted === 1 && x.attempts.filter(a => a.status === 201).length === 1 &&
          x.attempts.filter(a => a.status === 409 && a.error === 'SIN_CUPO').length === 4 && x.attempts.every(a => a.target === expectedTarget)) };
    } finally { await pool.end(); }
  } finally { await usePreset('restore'); }
}
async function scholarships() {
  assert.ok(['disponible', 'degradado'].includes(variant));
  const g = await fetch('http://grades:3005/health/ready', { signal: AbortSignal.timeout(5000) }).catch(() => null);
  assert.equal(Boolean(g?.ok), variant === 'disponible', 'Disponibilidad de Calificaciones distinta de la planeada');
  const tokens = await cohort(50);
  const pool = db.pool(db.DATABASES.scholarships, 1);
  try {
    const { rows: [type] } = await pool.query("INSERT INTO scholarship_types (code,name,description,min_average,quota) VALUES ($1,'Beca E5','Sintética',0,50) RETURNING id", [randomUUID()]);
    const send = token => http('/api/scholarships/applications', { token, body: { typeId: Number(type.id), justification: 'Prueba con datos ficticios' } });
    const start = performance.now();
    const pairs = await Promise.all(tokens.map(async (token, i) => {
      const second = i < 10 ? i*1.5 : i < 30 ? 15 : 18+(i-30)*2;
      await sleep(Math.max(0, second*1000-(performance.now()-start)));
      const submitted = await send(token);
      const duplicate = await send(token);
      return { plannedSecond: second, submitted: slim(submitted), repeated: slim(duplicate) };
    }));
    const { rows } = await pool.query('SELECT status,count(*)::int n,count(DISTINCT student_id)::int distinct_students FROM scholarship_applications WHERE type_id=$1 AND period=$2 GROUP BY status', [type.id, period]);
    const expected = variant === 'disponible' ? 'ENVIADA' : 'PENDIENTE_VERIFICACION';
    const attempts = pairs.flatMap(x => [x.submitted, x.repeated]);
    return { ...stats(attempts), gradesAvailableBefore: Boolean(g?.ok), statusesInDatabase: rows, pairs,
      reachedCriterion: rows.length === 1 && rows[0].status === expected && rows[0].n === 50 && rows[0].distinct_students === 50 &&
        pairs.every(x => x.submitted.status === 201 && x.repeated.status === 409 && x.repeated.error === 'YA_SOLICITADA' &&
          x.submitted.target === 'new' && x.repeated.target === 'new') };
  } finally { await pool.end(); }
}

async function legacyAvailability() {
  const response = await http('/health/ready', { base: 'http://legacy:4000' });
  return response.status === 200;
}

async function degradation() {
  assert.ok(['disponible', 'degradado'].includes(variant));
  const legacyBefore = await legacyAvailability();
  assert.equal(legacyBefore, variant === 'disponible', 'La disponibilidad inicial del legado debe coincidir con el escenario');
  const tokens = await cohort(25);
  const waves = [
    { phase: 'rampa', second: 0, amount: 5 }, { phase: 'rampa', second: 5, amount: 10 },
    { phase: 'rampa', second: 10, amount: 15 }, { phase: 'pico', second: 15, amount: 25 },
    { phase: 'sostenida', second: 25, amount: 15 }, { phase: 'sostenida', second: 35, amount: 15 },
    { phase: 'sostenida', second: 45, amount: 15 }, { phase: 'sostenida', second: 59, amount: 15 },
  ];
  const routes = [
    { domain: 'enrollment', path: '/api/enrollment/mine', valid: data => Array.isArray(data?.items) },
    { domain: 'welfare', path: '/api/welfare/slots?kind=MEDICA', valid: data => Array.isArray(data?.items) },
  ];
  const start = performance.now();
  const batches = await Promise.all(waves.map(async wave => {
    await sleep(Math.max(0, wave.second * 1000 - (performance.now() - start)));
    return Promise.all(tokens.slice(0, wave.amount).flatMap(token => routes.map(async route => {
      const response = await http(route.path, { token });
      return { ...slim(response), domain: route.domain, phase: wave.phase, second: wave.second,
        valid: response.status === 200 && route.valid(response.data) };
    })));
  }));
  const attempts = batches.flat();
  const legacyAfter = await legacyAvailability();
  const domains = Object.fromEntries(Object.entries(Object.groupBy(attempts, row => row.domain)).map(([domain, rows]) => [domain, stats(rows)]));
  return { legacyBefore, legacyAfter, attempts, domains, ...stats(attempts),
    reachedCriterion: legacyBefore === legacyAfter && attempts.every(row => row.valid && row.target === 'new') &&
      Object.values(domains).every(result => result.p95ms < 2000) };
}

async function cutover() {
  assert.ok(['gym', 'welfare'].includes(variant));
  const domain = variant;
  const isMedical = domain === 'welfare';
  const resource = isMedical ? 'appointments' : 'reservations';
  const key = isMedical ? 'appointment' : 'reservation';
  const route = '/api/' + domain;
  const adminRoute = '/api/admin/routes/' + domain;
  const [token] = await cohort(1);
  const legacy = db.pool(db.DATABASES.legacy, 1);
  let migrated = false;
  const checks = {};
  try {
    const fixture = isMedical
      ? "INSERT INTO welfare_slots (kind,professional,starts_at,ends_at,capacity) VALUES ('MEDICA','Profesional E5',NOW()+interval '1 day',NOW()+interval '1 day 1 hour',1) RETURNING id"
      : "INSERT INTO gym_slots (area,starts_at,ends_at,capacity) VALUES ('Sala E5',NOW()+interval '1 day',NOW()+interval '1 day 1 hour',1) RETURNING id";
    const { rows: [slot] } = await legacy.query(fixture);
    const before = await http(route + '/slots', { token });
    expect(before, 200);
    assert.equal(before.target, 'legacy', 'La PoC requiere el dominio inicialmente en el legado');
    checks.before = { target: before.target, status: before.status };
    const copy = expect(await http(adminRoute + '/migrate', { token: admin, method: 'POST' }), 200);
    migrated = true;
    assert.equal(copy.verification?.ok, true);
    checks.copy = { verification: copy.verification, ms: copy.ms };
    const created = await http(route + '/' + resource, { token, body: { slotId: Number(slot.id) }, idempotencyKey: randomUUID() });
    const booking = expect(created, 201)[key];
    assert.equal(created.target, 'new');
    assert.ok(booking?.id);
    checks.created = { target: created.target, id: booking.id };
    const rollback = expect(await http(adminRoute + '/rollback', { token: admin, method: 'POST' }), 200);
    migrated = false;
    assert.equal(rollback.target, 'legacy');
    const found = await http(route + '/' + resource + '/mine', { token });
    const listed = expect(found, 200).items;
    assert.equal(found.target, 'legacy');
    assert.ok(listed.some(row => Number(row.id) === Number(booking.id)));
    checks.rollback = { target: found.target, persisted: true, ms: rollback.ms };
    const verified = expect(await http(adminRoute + '/verify', { token: admin, method: 'POST' }), 200);
    assert.equal(verified.ok, true);
    return { checks, afterRollback: verified, reachedCriterion: true };
  } finally {
    await legacy.end();
    if (migrated) expect(await http(adminRoute + '/rollback', { token: admin, method: 'POST' }), 200);
  }
}

const prepareRoutes = async () => { await usePreset('microservices'); return { routes: 'microservices' }; };
const restoreRoutes = async () => { await usePreset('restore'); return { routes: 'restauradas' }; };
const actions = {
  matricula: enrollment, citas: medical, becas: scholarships, degradacion: degradation, migracion: cutover,
  'preparar-becas': prepareRoutes, 'cerrar-becas': restoreRoutes,
  'preparar-degradacion': prepareRoutes, 'cerrar-degradacion': restoreRoutes,
};
assert.ok(Object.hasOwn(actions, scenario));
const result = await actions[scenario]();
console.log(JSON.stringify({ scenario, variant, repetition, startedAt, finishedAt: new Date().toISOString(), result }));

