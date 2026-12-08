/**
 * SGA Stress Lab — escenario k6 principal.
 * Cada usuario virtual (VU) es un estudiante real de los datos de demostración que inicia sesión,
 * consulta su oferta y se matricula. No se inventan respuestas: todo pasa por NGINX -> Gateway.
 *
 * Variables (las fija el backend del Stress Lab; también se pueden usar a mano):
 *   BASE_URL      http://nginx        (entrada pública)
 *   AUTH_URL      http://api-gateway:8080   (login durante setup, sin el rate limit de NGINX)
 *   USERS_FILE    /tmp/users.json      lista de usuarios ["e00001", ...]
 *   VUS           500                  usuarios virtuales máximos
 *   DURATION      60s                  tiempo sostenido
 *   RAMP          30s                  subida progresiva
 *   PROFILE       load|stress|spike|soak|recovery
 *   OPERATION     enrollment|gym|welfare|grades|mixed|read
 *   PASSWORD      Uleam2027!
 *
 * Ejemplo manual: k6 run -e VUS=500 -e PROFILE=load -e OPERATION=enrollment stress-lab/k6/sga.js
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import exec from 'k6/execution';

const BASE = __ENV.BASE_URL || 'http://localhost:8080';
const AUTH = __ENV.AUTH_URL || BASE;
const VUS = Number(__ENV.VUS || 100);
const DURATION = __ENV.DURATION || '60s';
const RAMP = __ENV.RAMP || '20s';
const PROFILE = __ENV.PROFILE || 'load';
const OPERATION = __ENV.OPERATION || 'enrollment';
const PASSWORD = __ENV.PASSWORD || 'Uleam2027!';
const USERS = __ENV.USERS_FILE ? JSON.parse(open(__ENV.USERS_FILE)) : Array.from({ length: VUS }, (_, i) => `e${String(i + 1).padStart(5, '0')}`);

const okCount = new Counter('sga_ok');
const replayCount = new Counter('sga_replay');
const businessCount = new Counter('sga_business_rejected');
const rateLimitedCount = new Counter('sga_rate_limited');
const technicalCount = new Counter('sga_technical_error');
const opDuration = new Trend('sga_operation_duration', true);

function secs(s) {
  const m = /^(\d+)(s|m|h)$/.exec(s);
  return m ? Number(m[1]) * { s: 1, m: 60, h: 3600 }[m[2]] : 60;
}
const D = secs(DURATION);

function stages() {
  if (PROFILE === 'spike') return [{ duration: '5s', target: VUS }, { duration: DURATION, target: VUS }, { duration: '5s', target: 0 }];
  if (PROFILE === 'stress') {
    const step = `${Math.max(Math.round(D / 5), 5)}s`;
    return [0.25, 0.5, 0.75, 1, 1.25].map((f) => ({ duration: step, target: Math.round(VUS * f) })).concat([{ duration: '10s', target: 0 }]);
  }
  if (PROFILE === 'soak') return [{ duration: RAMP, target: VUS }, { duration: DURATION, target: VUS }];
  return [{ duration: RAMP, target: VUS }, { duration: DURATION, target: VUS }, { duration: '10s', target: 0 }];
}

export const options = {
  setupTimeout: '600s',
  scenarios: { estudiantes: { executor: 'ramping-vus', startVUs: 0, stages: stages(), gracefulRampDown: '10s' } },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    // Umbrales informativos (no detienen la prueba): se reportan en el resumen
    http_req_duration: ['p(95)<2000'],
    sga_technical_error: ['count>=0'],
  },
};

function uuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Clasifica la respuesta: éxito, repetición idempotente, rechazo de negocio, rate limit o error técnico. */
function classify(res, started) {
  opDuration.add(Date.now() - started);
  if (res.status === 201 || (res.status === 200 && !(res.json && safeJson(res).replay))) okCount.add(1);
  else if (res.status === 200) replayCount.add(1);
  else if (res.status === 429) rateLimitedCount.add(1);
  else if (res.status >= 400 && res.status < 500) businessCount.add(1);
  else technicalCount.add(1);
}
function safeJson(res) {
  try {
    return res.json();
  } catch (e) {
    return {};
  }
}

export function setup() {
  const n = Math.min(VUS, USERS.length);
  const tokens = [];
  for (let i = 0; i < n; i += 50) {
    const batch = USERS.slice(i, Math.min(i + 50, n)).map((u) => ({
      method: 'POST', url: `${AUTH}/api/auth/login`,
      body: JSON.stringify({ username: u, password: PASSWORD, deviceId: `k6-${u}`, deviceLabel: 'k6', forceLogoutOthers: true }),
      params: { headers: { 'content-type': 'application/json', 'x-sga-lab-key': __ENV.LAB_BYPASS_KEY || '' }, tags: { name: 'login' } },
    }));
    for (const r of http.batch(batch)) tokens.push(r.status === 200 ? safeJson(r).token : null);
  }
  const valid = tokens.filter(Boolean).length;
  console.log(`setup: ${valid}/${n} sesiones iniciadas`);
  return { tokens };
}

export default function (data) {
  const token = data.tokens[(exec.vu.idInTest - 1) % data.tokens.length];
  if (!token) {
    sleep(1); // sesión no iniciada en setup (se informa en el registro de setup)
    return;
  }
  // La llave del laboratorio solo exime del límite por IP de NGINX (1000 estudiantes simulados salen de una sola IP);
  // el límite por usuario del gateway sigue aplicando.
  const h = { headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-sga-lab-key': __ENV.LAB_BYPASS_KEY || '' } };
  const op = OPERATION === 'mixed' ? ['enrollment', 'gym', 'welfare', 'grades', 'read'][Math.floor(Math.random() * 5)] : OPERATION;

  if (op === 'enrollment') {
    const offer = http.get(`${BASE}/api/enrollment/offer`, Object.assign({ tags: { name: 'offer' } }, h));
    if (offer.status !== 200) return void classify(offer, Date.now());
    const subjects = safeJson(offer).subjects || [];
    const open = subjects.filter((s) => s.canEnroll);
    if (open.length) {
      const s = open[Math.floor(Math.random() * open.length)];
      const withSeats = s.sections.filter((x) => x.available > 0);
      const sec = (withSeats.length ? withSeats : s.sections)[Math.floor(Math.random() * (withSeats.length || s.sections.length))];
      const key = uuid();
      const t0 = Date.now();
      const res = http.post(`${BASE}/api/enrollment/enrollments`, JSON.stringify({ sectionId: sec.id }),
        { headers: Object.assign({ 'idempotency-key': key }, h.headers), tags: { name: 'enroll' } });
      classify(res, t0);
      check(res, { 'matrícula respondida sin error técnico': (r) => r.status < 500 });
    } else {
      const enrolled = subjects.filter((s) => s.enrollmentId);
      if (enrolled.length && Math.random() < 0.3) {
        const e = enrolled[Math.floor(Math.random() * enrolled.length)];
        const t0 = Date.now();
        classify(http.del(`${BASE}/api/enrollment/enrollments/${e.enrollmentId}`, null, Object.assign({ tags: { name: 'cancel' } }, h)), t0);
      }
    }
  } else if (op === 'gym') {
    const slots = http.get(`${BASE}/api/gym/slots`, Object.assign({ tags: { name: 'gym_slots' } }, h));
    const items = (safeJson(slots).items || []).filter((x) => x.available > 0);
    if (items.length) {
      const s = items[Math.floor(Math.random() * Math.min(items.length, 20))];
      const t0 = Date.now();
      classify(http.post(`${BASE}/api/gym/reservations`, JSON.stringify({ slotId: s.id }),
        { headers: Object.assign({ 'idempotency-key': uuid() }, h.headers), tags: { name: 'gym_reserve' } }), t0);
    }
  } else if (op === 'welfare') {
    const t0 = Date.now();
    classify(http.get(`${BASE}/api/welfare/slots?kind=MEDICA`, Object.assign({ tags: { name: 'welfare_slots' } }, h)), t0);
  } else if (op === 'grades') {
    const t0 = Date.now();
    classify(http.get(`${BASE}/api/grades/mine`, Object.assign({ tags: { name: 'grades' } }, h)), t0);
  } else {
    const t0 = Date.now();
    classify(http.get(`${BASE}/api/notifications/mine`, Object.assign({ tags: { name: 'notifications' } }, h)), t0);
  }
  sleep(0.5 + Math.random());
}
