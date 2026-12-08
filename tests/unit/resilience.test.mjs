/** Pruebas unitarias de los patrones de resiliencia de la librería común (requiere npm run build). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { CircuitBreaker, ConcurrencyLimiter, normalizeRoute, reqInt, reqUuid, reqEnum, BusinessError } = require('../../libs/common/dist/index.js');

test('circuit breaker se abre tras N fallos y responde de inmediato', async () => {
  const cb = new CircuitBreaker('test', 'destino', 3, 60_000);
  const boom = () => Promise.reject(new Error('caído'));
  for (let i = 0; i < 3; i++) await assert.rejects(cb.exec(boom), /caído/);
  assert.equal(cb.status, 'OPEN');
  const t0 = Date.now();
  await assert.rejects(cb.exec(() => Promise.resolve(1)), (e) => e instanceof BusinessError && e.status === 503);
  assert.ok(Date.now() - t0 < 50, 'no espera timeouts con el circuito abierto');
});

test('circuit breaker pasa a HALF_OPEN y se cierra con un éxito', async () => {
  const cb = new CircuitBreaker('test', 'destino', 1, 50);
  await assert.rejects(cb.exec(() => Promise.reject(new Error('x'))));
  assert.equal(cb.status, 'OPEN');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(cb.status, 'HALF_OPEN');
  assert.equal(await cb.exec(() => Promise.resolve(42)), 42);
  assert.equal(cb.status, 'CLOSED');
});

test('un 4xx del destino no abre el circuito', async () => {
  const cb = new CircuitBreaker('test', 'destino', 1, 60_000);
  await assert.rejects(cb.exec(() => Promise.reject(new BusinessError(404, 'NO', 'no'))));
  assert.equal(cb.status, 'CLOSED');
});

function fakeReqRes(method = 'POST') {
  const listeners = {};
  const res = {
    statusCode: 200, headers: {}, body: null,
    on: (ev, fn) => ((listeners[ev] ||= []).push(fn)),
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; (listeners.finish || []).forEach((f) => f()); return this; },
    finish() { (listeners.finish || []).forEach((f) => f()); },
  };
  return { req: { method, path: '/enrollment/enrollments' }, res };
}

test('limitador: procesa hasta maxInflight, encola y rechaza con 503 + Retry-After al superar la cola', async () => {
  const l = new ConcurrencyLimiter('test', 2, 1, 1000);
  const mw = l.middleware();
  const passed = [];
  const calls = Array.from({ length: 4 }, () => fakeReqRes());
  for (const c of calls) mw(c.req, c.res, () => passed.push(c));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(passed.length, 2, 'dos en curso');
  assert.equal(calls[3].res.statusCode, 503, 'el cuarto excede cola de 1');
  assert.equal(calls[3].res.headers['Retry-After'], '2');
  passed[0].res.finish(); // libera un lugar -> entra el que esperaba
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(passed.length, 3);
});

test('limitador: no limita lecturas GET', async () => {
  const l = new ConcurrencyLimiter('test', 0, 0, 10);
  let n = 0;
  const c = fakeReqRes('GET');
  l.middleware()(c.req, c.res, () => n++);
  assert.equal(n, 1);
});

test('normalizeRoute agrupa ids para no explotar la cardinalidad de métricas', () => {
  assert.equal(normalizeRoute('/gym/reservations/123?x=1'), '/gym/reservations/:id');
  assert.equal(normalizeRoute('/auth/sessions/3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90'), '/auth/sessions/:uuid');
});

test('validaciones de entrada', () => {
  assert.equal(reqInt('7', 'x'), 7);
  assert.throws(() => reqInt('abc', 'x'), (e) => e.status === 400);
  assert.throws(() => reqInt(0, 'x'), (e) => e.status === 400);
  assert.throws(() => reqUuid('no-uuid', 'k'), (e) => e.status === 400);
  assert.equal(reqUuid('3F2A9C1E-5B7D-4E8A-9C21-7D4E5F6A8B90', 'k'), '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90');
  assert.throws(() => reqEnum('X', 'e', ['A', 'B']), (e) => e.status === 400);
});
