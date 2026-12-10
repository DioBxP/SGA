/** Ejecutar en el laboratorio con datos de demostración: la comparación reinicia matrículas del período. */
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { http, token, uuid } from './_helpers.mjs';

const admin = await token('infra', { deviceId: 'test-lab-comparison' });
const cfg = await http('GET', '/api/lab/config', { token: admin });
assert.equal(cfg.status, 200);
assert.equal(cfg.json?.labMode, true, 'La prueba requiere un entorno de laboratorio con datos ficticios');

const rejected = await http('POST', '/api/lab/compare', { token: admin, body: { loads: [] } });
assert.equal(rejected.status, 422);
assert.equal(rejected.json?.error, 'COMPARACION_VACIA');

const started = await http('POST', '/api/lab/compare', {
  token: admin,
  body: { loads: [4, 4], architectures: ['monolith', 'microservices'], durationS: 10, rampS: 2, engine: 'native' },
});
assert.equal(started.status, 201, JSON.stringify(started.json));
const id = started.json.comparisonId;
assert.ok(id);

const parallel = await http('POST', '/api/lab/tests', { token: admin, body: { vus: 1, resetData: false } });
assert.equal(parallel.status, 409, 'Una corrida ajena no puede interrumpir el experimento');

let comparison;
const deadline = Date.now() + 180000;
while (Date.now() < deadline) {
  const response = await http('GET', '/api/lab/compare/status', { token: admin });
  assert.equal(response.status, 200);
  comparison = response.json;
  if (comparison.id === id && comparison.status !== 'EJECUTANDO') break;
  await delay(1500);
}
assert.equal(comparison?.id, id);
assert.equal(comparison?.status, 'COMPLETADA', JSON.stringify(comparison));
assert.equal(comparison.steps.length, 2);

const selected = await http('GET', '/api/lab/tests?comparisonId=' + id, { token: admin });
assert.equal(selected.status, 200);
assert.equal(selected.json.items.length, 2);
assert.deepEqual(selected.json.items.map((item) => item.architecture).sort(), ['microservices', 'monolith']);
for (const run of selected.json.items) {
  assert.equal(run.params.comparisonId, id);
  assert.equal(run.params.vus, 4);
  assert.equal(run.params.engine, 'native');
  assert.equal(run.status, 'COMPLETADA');
  assert.ok(run.verification?.legacy && run.verification?.nuevo);
}
const unrelated = await http('GET', '/api/lab/tests?comparisonId=' + uuid(), { token: admin });
assert.equal(unrelated.status, 200);
assert.deepEqual(unrelated.json.items, []);
console.log('Comparación registrada con dos corridas del mismo experimento y verificadas en PostgreSQL.');
