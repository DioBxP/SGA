import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { availableParallelism, platform, release } from 'node:os';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { compileFunction } from 'node:vm';

const [repoArg = '.', outputArg = 'resultados_E5_patrones_poc.json'] = process.argv.slice(2);
const repo = resolve(repoArg);
const output = resolve(outputArg);
const require = createRequire(import.meta.url);
const ts = require(process.env.SGA_E5_TYPESCRIPT || resolve(repo, 'node_modules/typescript'));
const metrics = new Proxy({}, { get: () => ({ inc() {}, set() {} }) });
class BusinessError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}

async function loadComponent(name) {
  const file = resolve(repo, 'libs/common/src', name + '.ts');
  const source = await readFile(file, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const module = { exports: {} };
  compileFunction(outputText, ['module', 'exports', 'require'], { filename: file })(
    module, module.exports, spec => {
      if (spec === './metrics') return { metrics };
      if (spec === './errors') return { BusinessError };
      throw new Error('Dependencia inesperada: ' + spec);
    },
  );
  return module.exports;
}

const { CircuitBreaker, httpJson } = await loadComponent('breaker');
const { ConcurrencyLimiter } = await loadComponent('limiter');
const phase = i => i < 3 ? 'rampa' : i < 6 ? 'pico' : 'sostenida';
const profile = Array.from({ length: 13 }, (_, i) => ({
  atMs: i * 140, phase: phase(i), amount: i < 3 ? 2 + i * 2 : i < 6 ? 16 : 8,
}));

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}
async function open(servers, handle) {
  const server = createServer((req, res) => {
    Promise.resolve().then(() => handle(req, res)).catch(error => {
      if (!res.headersSent) json(res, 500, { error: error.code ?? 'ERROR_POC' });
      else res.destroy(error);
    });
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
  servers.push(server);
  return 'http://127.0.0.1:' + server.address().port;
}

function limit(limiter, req, res, next) {
  req.path = req.url;
  res.status = status => { res.statusCode = status; return res; };
  res.json = data => json(res, res.statusCode, data);
  limiter.middleware()(req, res, next);
}

async function request(url, method, group, timing, clock) {
  const at = performance.now() - clock.start;
  const res = await fetch(url, { method, signal: AbortSignal.timeout(2500) });
  const body = await res.json();
  const ended = performance.now() - clock.start;
  return { group, phase: timing.phase, atMs: round(at), untilMs: round(ended), ms: round(ended-at), status: res.status, body };
}
const round = n => Math.round(n * 100) / 100;
const p95 = rows => {
  const times = rows.map(row => row.ms).sort((a,b) => a-b);
  return times.length ? times[Math.ceil(.95*times.length)-1] : null;
};
function metricsOf(rows) {
  return { requests: rows.length, p95Ms: p95(rows), responses: Object.fromEntries(
    Object.entries(Object.groupBy(rows, row => row.status)).map(([status, group]) => [status, group.length]),
  ) };
}

async function facade(servers, enabled, clock) {
  const slots = { citas: 1, gimnasio: 2 };
  const adapt = data => ({ id: data.idTurno, estado: data.estado });
  const origin = await open(servers, async (req, res) => {
    await sleep(8);
    json(res, 200, { idTurno: slots[req.url.slice(1)], estado: 'DISPONIBLE' });
  });
  const gateway = enabled ? await open(servers, async (req,res) => {
    const domain = req.url.slice('/api/'.length);
    assert.ok(Object.hasOwn(slots, domain));
    const upstream = await fetch(origin + '/' + domain);
    json(res, upstream.status, adapt(await upstream.json()));
  }) : origin;
  return {
    wave: wave => Array.from({ length: wave.amount }, (_, i) => {
      const group = i % 2 ? 'citas' : 'gimnasio';
      return request(gateway + (enabled ? '/api/' : '/') + group, 'GET', group, wave, clock);
    }),
    summarize(rows) {
      const incompatible = rows.filter(row => {
        const data = enabled ? row.body : adapt(row.body);
        return row.status !== 200 || data.id !== slots[row.group] || data.estado !== 'DISPONIBLE';
      }).length;
      return { ...metricsOf(rows), incompatible, p95ByPhase: Object.fromEntries(
        ['rampa','pico','sostenida'].map(label => [label, p95(rows.filter(row => row.phase === label))]),
      ) };
    },
  };
}

async function circuit(servers, enabled, clock) {
  const fault = { fromMs: 280, untilMs: 1120 };
  let failedUpstream = 0;
  let shortCircuited = 0;
  const legacy = await open(servers, async (_req, res) => {
    const t = performance.now() - clock.start;
    if (t >= fault.fromMs && t < fault.untilMs) {
      failedUpstream++;
      await sleep(50);
      json(res, 503, { error: 'FALLO_SINTETICO' });
    } else {
      await sleep(8);
      json(res, 200, { estado: 'LISTO' });
    }
  });
  const breaker = new CircuitBreaker('becas-lab','legado-lab',3,420);
  const call = () => httpJson(legacy + '/calificaciones', { timeoutMs: 800, retries: 1 });
  const gateway = await open(servers, async (req, res) => {
    if (req.url === '/nuevo') {
      json(res, 200, { estado: 'DISPONIBLE' });
      return;
    }
    try {
      const data = enabled ? await breaker.exec(call) : await call();
      json(res, 200, data);
    } catch (error) {
      if (error.code === 'DEPENDENCIA_NO_DISPONIBLE') shortCircuited++;
      json(res, 200, { estado: 'PENDIENTE_VERIFICACION' });
    }
  });
  return {
    wave: wave => [
      request(gateway + '/nuevo', 'GET', 'nuevo', wave, clock),
      ...Array.from({ length: Math.ceil(wave.amount/2) }, () => request(gateway + '/legado','GET','dependiente',wave,clock)),
    ],
    summarize(rows) {
      const dependent = rows.filter(row => row.group === 'dependiente');
      const recovery = dependent.filter(row => row.atMs >= fault.untilMs && row.body.estado === 'LISTO').map(row => row.untilMs);
      assert.ok(recovery.length > 0, 'El componente debe volver a consultar al legado');
      return { ...metricsOf(rows), fault, failedUpstream, shortCircuited, fallback: dependent.filter(row => row.body.estado === 'PENDIENTE_VERIFICACION').length,
        recoveryMs: round(Math.min(...recovery)-fault.untilMs), newService: metricsOf(rows.filter(row => row.group === 'nuevo')) };
    },
  };
}

async function bulkhead(servers, enabled, clock) {
  const shared = new ConcurrencyLimiter('compartido-lab',4,48,520);
  const medical = new ConcurrencyLimiter('citas-lab',2,24,520);
  const scholarships = new ConcurrencyLimiter('becas-lab',2,24,520);
  const host = await open(servers, (req, res) => {
    const isMedical = req.url === '/citas';
    limit(enabled ? (isMedical ? medical : scholarships) : shared, req, res, () => {
      void sleep(isMedical ? 90 : 10).then(() => json(res, 200, { ok: true }));
    });
  });
  return {
    wave: wave => [
      ...Array.from({length:wave.amount}, () => request(host+'/citas','POST','citas',wave,clock)),
      ...Array.from({length:2}, () => request(host+'/becas','POST','becas',wave,clock)),
    ],
    summarize: rows => ({ ...metricsOf(rows), medical: metricsOf(rows.filter(row => row.group === 'citas')),
      scholarships: metricsOf(rows.filter(row => row.group === 'becas')) }),
  };
}

async function rate(servers, enabled, clock) {
  const queue = new ConcurrencyLimiter('carga-lab',2,4,220);
  const windows = new Map();
  const host = await open(servers, (req,res) => {
    const group = req.url.slice(1);
    const window = Math.floor((performance.now()-clock.start)/500);
    const key = group + ':' + window;
    const count = (windows.get(key) ?? 0) + 1;
    windows.set(key, count);
    if (enabled && count > 5) {
      json(res, 429, { error:'LIMITE_EXCEDIDO' });
      return;
    }
    limit(queue, req, res, () => {
      void sleep(65).then(() => json(res, 200, { ok: true }));
    });
  });
  return {
    wave: wave => [
      request(host+'/normal','POST','normal',wave,clock),
      ...Array.from({length:wave.amount}, () => request(host+'/rafaga','POST','rafaga',wave,clock)),
    ],
    summarize(rows) {
      return { ...metricsOf(rows), controlled429: rows.filter(row => row.status === 429).length,
        overload503: rows.filter(row => row.status === 503).length,
        unexpected: rows.filter(row => ![200,429,503].includes(row.status)).length,
        normal: metricsOf(rows.filter(row => row.group === 'normal')) };
    },
  };
}

const experiments = { 'E5-P01': facade, 'E5-P02': circuit, 'E5-P03': bulkhead, 'E5-P04': rate };
const criteria = {
  'E5-P01': { maxAddedP95Ms: 50, maxIncompatible: 0 },
  'E5-P02': { minFailedCallReductionPct: 30, maxRecoveryMs: 700, maxNewServiceP95Ms: 100 },
  'E5-P03': { maxScholarshipsP95Ms: 100, maxAdditionalMedical503: 10 },
  'E5-P04': { maxOverload503: 0, maxNormalP95Ms: 250 },
};

function compare(id, base, variant) {
  const before = base.result;
  const after = variant.result;
  const rule = criteria[id];
  if (id === 'E5-P01') {
    const p95AddedMs = round(after.p95Ms - before.p95Ms);
    return { p95AddedMs, met: p95AddedMs <= rule.maxAddedP95Ms && after.incompatible <= rule.maxIncompatible };
  }
  if (id === 'E5-P02') {
    assert.ok(before.failedUpstream > 0, 'La línea base debe haber recibido fallos inyectados');
    const reducedFailedCallsPct = round(100 * (before.failedUpstream - after.failedUpstream) / before.failedUpstream);
    return { reducedFailedCallsPct, met: reducedFailedCallsPct >= rule.minFailedCallReductionPct &&
      after.recoveryMs <= rule.maxRecoveryMs && after.newService.p95Ms <= rule.maxNewServiceP95Ms &&
      after.newService.responses[200] === after.newService.requests };
  }
  if (id === 'E5-P03') {
    const additionalMedical503 = (after.medical.responses[503] ?? 0) - (before.medical.responses[503] ?? 0);
    return { additionalMedical503, met: additionalMedical503 <= rule.maxAdditionalMedical503 &&
      after.scholarships.p95Ms <= rule.maxScholarshipsP95Ms && after.scholarships.responses[200] === after.scholarships.requests };
  }
  return { met: after.controlled429 > 0 && after.overload503 <= rule.maxOverload503 &&
    after.normal.p95Ms <= rule.maxNormalP95Ms && after.normal.responses[200] === after.normal.requests && after.unexpected === 0 };
}

const runs = [];
const git = spawnSync('git', ['-C',repo,'rev-parse','HEAD'], { encoding:'utf8', windowsHide:true });
const startedAt = new Date().toISOString();
const chosen = process.env.SGA_E5_POC_PATTERN;
if (chosen) assert.ok(Object.hasOwn(experiments, chosen), 'Patrón desconocido');
for (const [id, setup] of Object.entries(experiments)) {
  if (chosen && chosen !== id) continue;
  for (let repetition = 1; repetition <= 3; repetition++) {
    for (const enabled of repetition % 2 ? [false,true] : [true,false]) {
      const servers = [];
      try {
        const clock = { start: 0 };
        const test = await setup(servers, enabled, clock);
        clock.start = performance.now();
        const waves = await Promise.all(profile.map(async wave => {
          await sleep(Math.max(0,wave.atMs-(performance.now()-clock.start)));
          return Promise.all(test.wave(wave));
        }));
        const rows = waves.flat();
        const result = test.summarize(rows);
        assert.equal(rows.length, result.requests);
        assert.ok(rows.every(row => row.status !== 500), 'Error inesperado del arnés');
        runs.push({ id, repetition, variant:enabled?'variante':'base', result,
          observations:rows.map(({ group, phase, atMs, untilMs, ms, status }) => ({ group, phase, atMs, untilMs, ms, status })) });
        console.log(id, repetition, enabled?'variante':'base', JSON.stringify(result));
      } finally {
        await Promise.all(servers.map(server => new Promise(done => {
          server.close(done);
          server.closeAllConnections();
        })));
      }
    }
  }
}
const comparisons = Object.entries(Object.groupBy(runs, run => run.id)).flatMap(([id, group]) =>
  [1,2,3].map(repetition => {
    const pair = group.filter(run => run.repetition === repetition);
    const base = pair.find(run => run.variant === 'base');
    const variant = pair.find(run => run.variant === 'variante');
    return { id, repetition, criteria:criteria[id], ...compare(id, base, variant) };
  }),
);
const evidence = { scope:'PoC comparativa con HTTP en bucle local y datos sintéticos', sourceCommit:git.status===0?git.stdout.trim():process.env.SGA_E5_SOURCE_REVISION??null,
  startedAt, finishedAt:new Date().toISOString(),
  environment:{ node:process.version, platform:platform(), os:release(), logicalParallelism:availableParallelism() },
  profile, comparisons, runs };
await writeFile(output, JSON.stringify(evidence)+'\n');
