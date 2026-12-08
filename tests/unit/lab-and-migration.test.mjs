/** Pruebas unitarias del Stress Lab (perfiles, parser de métricas) y de la limpieza de datos heredados al migrar. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { NativeEngine } = require('../../stress-lab/dist/native-engine.js');
const { parseProm } = require('../../stress-lab/dist/sampler.js');
const db = require('../../database/index.js');

const engine = (profile, vus = 100, durationS = 50, rampS = 10) =>
  new NativeEngine({ baseUrl: '', authUrl: '', users: [], vus, durationS, rampS, profile, operation: 'read', password: '' });

test('perfil de carga: sube linealmente y se sostiene', () => {
  const e = engine('load');
  assert.equal(e.target(0), 1);
  assert.equal(e.target(5), 50);
  assert.equal(e.target(10), 100);
  assert.equal(e.target(59), 100);
  assert.equal(e.target(60), 0);
});

test('perfil de estrés: escalones 25/50/75/100/125 %', () => {
  const e = engine('stress', 100, 50);
  assert.deepEqual([0, 10, 20, 30, 40].map((t) => e.target(t)), [25, 50, 75, 100, 125]);
});

test('perfil de pico: de 0 a N en 5 s', () => {
  const e = engine('spike', 1000, 30);
  assert.equal(e.target(5), 1000);
  assert.ok(e.target(1) <= 200);
});

test('parser de formato Prometheus', () => {
  const m = parseProm('# HELP x\nsga_x_total{a="1"} 5\nsga_y 2.5\n');
  assert.equal(m.get('sga_x_total{a="1"}'), 5);
  assert.equal(m.get('sga_y'), 2.5);
});

test('migración de matrícula anula duplicados heredados del monolito (conserva el más antiguo)', () => {
  const ctx = { report: {} };
  const rows = [
    { id: 3, student_id: 1, period: 'P', subject_id: 9, status: 'CONFIRMADA' },
    { id: 1, student_id: 1, period: 'P', subject_id: 9, status: 'CONFIRMADA' },
    { id: 2, student_id: 2, period: 'P', subject_id: 9, status: 'CONFIRMADA' },
  ];
  const out = db.DOMAINS.enrollment.transform('enrollments', rows, ctx);
  assert.equal(out.find((r) => r.id === 1).status, 'CONFIRMADA');
  assert.equal(out.find((r) => r.id === 3).status, 'CANCELADA');
  assert.equal(ctx.report.inheritedDuplicatesCancelled, 1);
});

test('orden de migración respeta fases y dependencias', () => {
  const pos = Object.fromEntries(db.ORDER.map((d, i) => [d, i]));
  for (const [d, spec] of Object.entries(db.DOMAINS)) for (const dep of spec.deps) assert.ok(pos[dep] < pos[d], `${dep} antes que ${d}`);
  assert.equal(db.ORDER[0], 'gym');
  assert.equal(db.ORDER.at(-1), 'enrollment');
});
