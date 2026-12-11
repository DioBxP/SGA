import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { compileFunction } from 'node:vm';

const [repo, dependencies, destination] = process.argv.slice(2);
const require = createRequire(import.meta.url);
const { PGlite } = require(join(dependencies, 'pglite/package/dist/index.cjs'));
const ts = require(join(dependencies, 'ts/package/lib/typescript.js'));
const version = require(join(dependencies, 'pglite/package/package.json')).version;
const period = '2027-1';
const decorate = new Proxy({}, { get: () => () => () => undefined });
const metrics = new Proxy({}, { get: () => ({ inc() {}, set() {} }) });
const noop = () => undefined;

async function useSource(relative, imports = {}, expose = [], transport = globalThis.fetch) {
  const file = join(repo, relative);
  const raw = await readFile(file, 'utf8');
  const input = raw + '\n' + expose.map(name => 'exports.' + name + ' = ' + name + ';').join('\n');
  const source = relative.endsWith('.ts') ? ts.transpileModule(input, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, experimentalDecorators: true },
  }).outputText : input;
  const module = { exports: {} };
  const run = compileFunction(source, ['module', 'exports', 'require', 'fetch'], { filename: file });
  const load = spec => Object.hasOwn(imports, spec) ? imports[spec] : require(spec);
  load.resolve = spec => spec.startsWith('@sga/database/') ? join(repo, spec.replace('@sga/database/', 'database/')) : require.resolve(spec);
  run(module, module.exports, load, transport);
  return module.exports;
}

// Adaptador del motor embebido. Una instancia PGlite tiene una sesión de
// base de datos, por lo que cada préstamo se serializa hasta su liberación.
function makePool(pg) {
  let queue = Promise.resolve();
  const query = async (sql, values) => {
    const result = await pg.query(sql, values);
    return { ...result, rowCount: result.affectedRows || result.rows.length };
  };
  async function connect() {
    const previous = queue;
    let release;
    queue = new Promise(resolve => { release = resolve; });
    await previous;
    return { query, release };
  }
  return {
    connect,
    async query(sql, values) {
      const client = await connect();
      try { return await client.query(sql, values); } finally { client.release(); }
    },
  };
}

const config = { env: (key, value) => process.env[key] ?? value };
const errors = await useSource('libs/common/src/errors.ts', { '@nestjs/common': decorate, './metrics': { metrics } });
const validation = await useSource('libs/common/src/validate.ts', { './errors': errors });
const transactions = await useSource('libs/common/src/db.ts', { pg: { types: { setTypeParser: noop } }, './config': config });
const events = await useSource('libs/common/src/events.ts', { amqplib: {}, './config': config, './metrics': { metrics } });
let gradesAvailable = true;
let gradesRequests = 0;
async function gradesTransport(url) {
  assert.match(url, /\/grades\/students\/\d+\/summary$/);
  gradesRequests++;
  return Response.json(gradesAvailable ? { average: 9 } : { error: 'FALLO_SINTETICO' }, { status: gradesAvailable ? 200 : 503 });
}
const breaker = await useSource('libs/common/src/breaker.ts', { './errors': errors, './metrics': { metrics } }, [], gradesTransport);
const remote = await useSource('libs/common/src/remote.ts', { './config': config, './breaker': breaker });
const common = {
  ...errors, ...validation, ...transactions, ...events, ...remote,
  metrics, CURRENT_PERIOD: () => period, envInt: (_key, value) => value,
  envBool: () => false, Roles: decorate.Role, CurrentUser: decorate.CurrentUser,
  bootstrapService: async () => undefined,
};
const nest = { '@nestjs/common': decorate, '@nestjs/swagger': decorate, '@sga/common': common };
const { WelfareController } = await useSource('services/welfare/src/main.ts', nest, ['WelfareController']);
const { ScholarshipsController } = await useSource('services/scholarships/src/main.ts', nest, ['ScholarshipsController']);
const { EnrollmentService, EnrollmentController } = await useSource('services/enrollment/src/main.ts', nest, ['EnrollmentService', 'EnrollmentController']);

async function database(schema) {
  const pg = new PGlite();
  await pg.exec(await readFile(join(repo, 'database/schemas', schema + '.sql'), 'utf8'));
  return { pg, pool: makePool(pg) };
}

async function legacyRoutes(pool) {
  const posts = new Map();
  const app = { use: noop, get: noop, delete: noop, put: noop, patch: noop, post: (url, ...handlers) => posts.set(url, handlers.at(-1)) };
  const deps = {
    '../core': { pool, PERIOD: period, ...errors, h: fn => fn, auth: noop, writable: noop, isReadOnly: () => false,
      camel: remote.camel, businessEvents: metrics.businessEvents },
    '../events': {
      // Persiste la notificación en la misma BD; el relay de mensajería no
      // forma parte de esta prueba de componente.
      notify: (client, studentId, type, title, detail) => client.query(
        'INSERT INTO notifications (student_id, type, title, body) VALUES ($1,$2,$3,$4)',
        [studentId, type, title, detail],
      ),
      emit: async () => undefined,
    },
  };
  for (const name of ['academic-record', 'welfare']) {
    (await useSource('legacy-monolith/src/modules/' + name + '.js', deps))(app);
  }
  return posts;
}

function actor(id) { return { studentId: id, sid: 'synthetic-' + id, sub: id, role: 'student' }; }

async function call(handler, defaultStatus = 201) {
  const start = performance.now();
  let status = defaultStatus;
  let code;
  let response;
  const res = { status: newStatus => { status = newStatus; return res; } };
  try { response = await handler(res); }
  catch (err) {
    if (!(err instanceof errors.BusinessError)) throw err;
    status = err.status;
    code = err.code;
  }
  return { status, code, outcome: response?.application?.status ?? response?.status, replay: Boolean(response?.replay),
    ms: Math.round((performance.now() - start) * 100) / 100 };
}

const sum = (rows, property) => rows.reduce((total, row) => total + row[property], 0);
function stats(attempts) {
  const statuses = Object.groupBy(attempts, result => result.status);
  const sorted = attempts.map(attempt => attempt.ms).sort((a, b) => a - b);
  return { responses: Object.fromEntries(Object.entries(statuses).map(([status, items]) => [status, items.length])),
    p95ms: sorted[Math.ceil(sorted.length * .95) - 1], technicalErrors: attempts.filter(x => x.status >= 500).length };
}
const results = [];
async function fixtures(pool, schema) {
  if (schema === 'legacy') {
    await pool.query("INSERT INTO careers (id,faculty_id,code,name,semesters) VALUES (1,1,'SINT','Sintética',8)");
    await pool.query("INSERT INTO students (id,code,first_name,last_name,email,career_id,semester,enrolled_since) SELECT i,'S'||i,'Asiento','Sintético','s'||i||'@example.invalid',1,1,CURRENT_DATE FROM generate_series(1,50) i");
    await pool.query("INSERT INTO subjects (id,code,name,credits,semester,faculty_id) SELECT i,'E'||i,'Materia sintética',3,1,1 FROM generate_series(1,20) i");
    await pool.query("INSERT INTO sections (id,subject_id,period,parallel,schedule,room,capacity) SELECT i,i,$1,'A','Prueba','Prueba',1 FROM generate_series(1,20) i", [period]);
  } else {
    await pool.query("INSERT INTO students_ref (id,career_id,faculty_id,semester,status) SELECT i,1,1,1,'ACTIVO' FROM generate_series(1,50) i");
    await pool.query("INSERT INTO subjects_ref (id,code,name,credits,semester,faculty_id) SELECT i,'E'||i,'Materia sintética',3,1,1 FROM generate_series(1,20) i");
    await pool.query("INSERT INTO sections (id,subject_id,period,parallel,schedule,capacity) SELECT i,i,$1,'A','Prueba',1 FROM generate_series(1,20) i", [period]);
  }
}
async function lastSeat(repetition, variant, db, request, table, relation, extra = {}) {
  const attempts = [];
  const seats = [];
  for (let id = 1; id <= 20; id++) {
    const group = await Promise.all(Array.from({ length: 5 }, (_, i) => call(res => request(id, actor(i+1), randomUUID(), res))));
    attempts.push(...group);
    const count = (await db.query('SELECT count(*)::int AS n FROM ' + table + ' WHERE ' + relation + '=$1', [id])).rows[0].n;
    seats.push({ id, count, success: group.filter(x => x.status === 201).length });
  }
  const overflow = seats.filter(x => x.count > 1).length;
  assert.ok(seats.every(x => x.count === x.success), 'HTTP and database counts differ');
  if (variant === 'nuevo') assert.ok(seats.every(x => x.count === 1));
  results.push({ scenario: table, variant, repetition, trials: 20, clientsPerSeat: 5, capacity: 1, ...stats(attempts),
    persisted: sum(seats, 'count'), overflow, seats, attempts, ...extra });
}

{
  const dateStarted = new Date().toISOString();
  for (let repetition = 1; repetition <= 3; repetition++) {
    const [legacy, enrollment, welfare, scholarships] = await Promise.all(
      ['legacy', 'enrollment', 'welfare', 'scholarships'].map(database),
    );
    try {
      const routes = await legacyRoutes(legacy.pool);
      const old = (url, data, u, res) => routes.get(url)({ body: data, user: u, query: {} }, res);
      await fixtures(legacy.pool, 'legacy');
      await fixtures(enrollment.pool, 'enrollment');
      const newEnrollment = new EnrollmentController(new EnrollmentService(enrollment.pool, null, null), enrollment.pool);
      const newWelfare = new WelfareController(welfare.pool);
      const slots = "INSERT INTO welfare_slots (id,kind,professional,starts_at,ends_at,capacity) SELECT i,'MEDICA','Prueba',NOW()+interval '1 day',NOW()+interval '1 day 1 hour',1 FROM generate_series(1,20) i";
      await legacy.pool.query(slots);
      await welfare.pool.query(slots);
      const variants = repetition % 2 ? ['legado', 'nuevo'] : ['nuevo', 'legado'];
      for (const variant of variants) {
        const fresh = variant === 'nuevo';
        await lastSeat(repetition, variant, fresh ? enrollment.pool : legacy.pool,
          (id, u, k, rs) => fresh ? newEnrollment.enroll({ sectionId: id }, k, u, rs) : old('/enrollment/enrollments', { sectionId: id }, u, rs),
          'enrollments', 'section_id');
        await lastSeat(repetition, variant, fresh ? welfare.pool : legacy.pool,
          (id, u, k, rs) => fresh ? newWelfare.book({ slotId: id }, k, u, rs) : old('/welfare/appointments', { slotId: id }, u, rs),
          'appointments', 'slot_id');
      }
      for (const available of repetition % 2 ? [true, false] : [false, true]) {
        gradesAvailable = available;
        gradesRequests = 0;
        const { id } = (await scholarships.pool.query("INSERT INTO scholarship_types (code,name,description,min_average,quota) VALUES ($1,'Sintética','Prueba',0,50) RETURNING id", [randomUUID()])).rows[0];
        const service = new ScholarshipsController(scholarships.pool);
        const submit = i => call(() => service.apply({ typeId: Number(id), justification: 'Postulación sintética' }, actor(i), { headers: { authorization: 'Bearer token-sintetico' } }));
        const accepted = await Promise.all(Array.from({ length: 50 }, (_, i) => submit(i+1)));
        const replayed = await Promise.all(Array.from({ length: 50 }, (_, i) => submit(i+1)));
        const counts = (await scholarships.pool.query('SELECT status,count(*)::int AS n FROM scholarship_applications WHERE type_id=$1 GROUP BY status', [id])).rows;
        assert.deepEqual(counts, [{ status: available ? 'ENVIADA' : 'PENDIENTE_VERIFICACION', n: 50 }]);
        assert.ok(accepted.every(x => x.status === 201) && replayed.every(x => x.code === 'YA_SOLICITADA'));
        results.push({ scenario: 'scholarships', variant: available ? 'calificaciones-disponible' : 'calificaciones-503',
          repetition, clients: 50, ...stats(accepted.concat(replayed)), persisted: 50, duplicated: 0, gradesRequests,
          statusesInDatabase: counts, attempts: accepted.concat(replayed) });
      }
    } finally { await Promise.all([legacy, enrollment, welfare, scholarships].map(db => db.pg.close())); }
    console.log('Repetición completada', repetition);
  }
  await writeFile(destination, JSON.stringify({ level: 'componentes', revision: 'd4472d8ad54116d9f031d659c059ce4dd6c0e71b',
    dateStarted, dateFinished: new Date().toISOString(), postgres: 'PGlite ' + version + ' / PostgreSQL 17.5 WASM',
    scope: 'Código y esquemas SGA, sesión SQL serial por instancia, respuesta HTTP de Calificaciones simulada en memoria; sin tráfico de red, gateway, autenticación, Redis ni RabbitMQ.',
    results }, null, 2));
}

