/**
 * API GATEWAY — la "higuera" del patrón Strangler Fig.
 *
 * Todas las solicitudes /api/<dominio>/... pasan por aquí. La tabla de rutas (en PostgreSQL)
 * decide si el dominio lo atiende el monolito o el servicio nuevo. Cambiar una ruta es la forma
 * de migrar y también de revertir. Además: balanceo de instancias de Matrículas, rate limiting
 * por usuario, métricas por dominio/destino y panel administrativo de migración.
 */
import express, { Request, Response, NextFunction } from 'express';
import httpProxy from 'http-proxy';
import { randomUUID } from 'crypto';
import type { IncomingMessage } from 'http';
import client from 'prom-client';
import { createPool, createRedis, verifyToken, env, envInt, envBool, AuthUser } from '@sga/common';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const db = require('@sga/database');

type Target = 'legacy' | 'new';
interface Route { domain: string; target: Target; phase: number; updated_at: string; updated_by: string | null }

const DOMAINS: string[] = Object.keys(db.DOMAINS);
const LEGACY_URL = env('LEGACY_URL', 'http://localhost:4000');
const SERVICE_URLS: Record<string, string[]> = Object.fromEntries(
  DOMAINS.map((d) => {
    const def = { auth: 3001, students: 3002, academic: 3003, enrollment: 3004, grades: 3005, promotion: 3006, welfare: 3007, scholarships: 3008, gym: 3009, notifications: 3010 } as Record<string, number>;
    const raw = process.env[`${d.toUpperCase()}_URLS`] || process.env[`${d.toUpperCase()}_URL`] || `http://localhost:${def[d]}`;
    return [d, raw.split(',').map((s) => s.trim()).filter(Boolean)];
  }),
);

const pool = createPool('sga_gateway', { max: 5, app: 'api-gateway' });
const redis = createRedis();

// ------------------------------------------------------------------ métricas
const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: 'sga_process_' });
const gwDuration = new client.Histogram({
  name: 'sga_gateway_request_duration_seconds', help: 'Duración vista por el gateway', labelNames: ['domain', 'target', 'method', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20], registers: [registry],
});
const gwRateLimited = new client.Counter({ name: 'sga_gateway_rate_limited_total', help: 'Solicitudes frenadas por rate limit', labelNames: ['domain'], registers: [registry] });
const gwUpstreamErrors = new client.Counter({ name: 'sga_gateway_upstream_errors_total', help: 'Destino no disponible', labelNames: ['domain', 'target', 'upstream'], registers: [registry] });
const gwRouteTarget = new client.Gauge({ name: 'sga_gateway_route_target', help: '1 = servicio nuevo, 0 = monolito', labelNames: ['domain'], registers: [registry] });

// ------------------------------------------------------------------ tabla de rutas (con caché resistente a fallos de BD)
let routes: Record<string, Route> = Object.fromEntries(DOMAINS.map((d) => [d, { domain: d, target: 'legacy', phase: db.DOMAINS[d].phase, updated_at: '', updated_by: null }]));
async function loadRoutes() {
  try {
    const r = await pool.query('SELECT * FROM routes');
    for (const row of r.rows) routes[row.domain] = row;
    for (const d of DOMAINS) gwRouteTarget.set({ domain: d }, routes[d].target === 'new' ? 1 : 0);
  } catch {
    /* si la BD del gateway falla se mantiene la última tabla conocida */
  }
}
setInterval(loadRoutes, 2000).unref();

async function setRoute(domain: string, target: Target, actor: string, action: string, details?: unknown) {
  const from = routes[domain]?.target;
  await pool.query(`UPDATE routes SET target = $2, updated_at = now(), updated_by = $3 WHERE domain = $1`, [domain, target, actor]);
  await pool.query(`INSERT INTO route_events (domain, action, from_target, to_target, actor, details) VALUES ($1,$2,$3,$4,$5,$6)`,
    [domain, action, from, target, actor, details ? JSON.stringify(details) : null]);
  await loadRoutes();
}

// ------------------------------------------------------------------ balanceo con salud pasiva (Matrículas escala a 1, 2 o 3 instancias)
const rr: Record<string, number> = {};
const downUntil = new Map<string, number>();
function pickUpstream(domain: string): { url: string; target: Target } {
  const target = routes[domain]?.target ?? 'legacy';
  if (target === 'legacy') return { url: LEGACY_URL, target };
  const list = SERVICE_URLS[domain];
  const healthy = list.filter((u) => (downUntil.get(u) ?? 0) < Date.now());
  const pool2 = healthy.length ? healthy : list;
  rr[domain] = ((rr[domain] ?? -1) + 1) % pool2.length;
  return { url: pool2[rr[domain]], target };
}

// ------------------------------------------------------------------ rate limiting por usuario (Redis, ventana fija de 10 s)
const WRITE_LIMIT = envInt('RATE_LIMIT_WRITES_PER_10S', 20);
const READ_LIMIT = envInt('RATE_LIMIT_READS_PER_10S', 200);
function identity(req: Request): string {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) {
    try {
      return `u${verifyToken(h.slice(7)).sub}`;
    } catch {
      /* token inválido: se limita por IP */
    }
  }
  return `ip${String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0]}`;
}
const LAB_KEY = process.env.LAB_BYPASS_KEY || '';
async function rateLimited(req: Request, domain: string): Promise<boolean> {
  if (!envBool('RATE_LIMIT_ENABLED', true) || redis.status !== 'ready') return false; // si Redis cae, no se bloquea a nadie
  // El Stress Lab inicia cientos de sesiones desde una sola IP: solo en LAB_MODE y con la llave compartida
  if (LAB_KEY && envBool('LAB_MODE', false) && req.headers['x-sga-lab-key'] === LAB_KEY && domain === 'auth') return false;
  const write = req.method !== 'GET';
  const key = `rl:${write ? 'w' : 'r'}:${identity(req)}:${Math.floor(Date.now() / 10000)}`;
  try {
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 11);
    if (n > (write ? WRITE_LIMIT : READ_LIMIT)) {
      gwRateLimited.inc({ domain });
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

// ------------------------------------------------------------------ proxy
const proxy = httpProxy.createProxyServer({ xfwd: true, proxyTimeout: envInt('UPSTREAM_TIMEOUT_MS', 20000) });
proxy.on('error', (err: any, req: IncomingMessage, res: any) => {
  const r = req as any;
  if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENOTFOUND'].includes(err.code)) downUntil.set(r.sgaUpstream, Date.now() + 5000);
  gwUpstreamErrors.inc({ domain: r.sgaDomain, target: r.sgaTarget, upstream: r.sgaUpstream });
  if (res && !res.headersSent && typeof res.writeHead === 'function') {
    res.writeHead(err.code === 'ECONNRESET' && /timeout/i.test(err.message) ? 504 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      error: 'SERVICIO_NO_DISPONIBLE', kind: 'TECNICO', domain: r.sgaDomain, target: r.sgaTarget,
      message: `El módulo ${r.sgaDomain} no responde en este momento. Los demás módulos siguen funcionando.`,
    }));
  }
});

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const id = (req.headers['x-request-id'] as string) || randomUUID();
  req.headers['x-request-id'] = id;
  res.setHeader('x-request-id', id);
  next();
});

app.get('/health', (_req, res) => res.json({ service: 'api-gateway', status: 'UP' }));
app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});

// ------------------------------------------------------------------ administración de la migración (solo infra_admin)
const admin = express.Router();
admin.use(express.json());
admin.use((req: Request, res: Response, next: NextFunction) => {
  try {
    const u = verifyToken(String(req.headers.authorization || '').replace(/^Bearer /, '')) as AuthUser;
    if (u.role !== 'infra_admin') return res.status(403).json({ error: 'PROHIBIDO', message: 'Solo administración de infraestructura', kind: 'NEGOCIO' });
    (req as any).user = u;
    next();
  } catch {
    res.status(401).json({ error: 'NO_AUTENTICADO', message: 'Token inválido', kind: 'NEGOCIO' });
  }
});
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out);
  } catch (e: any) {
    res.status(e.status || 500).json({ error: e.code || 'ERROR', message: e.message, details: e.details, kind: e.status && e.status < 500 ? 'NEGOCIO' : 'TECNICO' });
  }
};
const fail = (status: number, code: string, message: string, details?: unknown) => Object.assign(new Error(message), { status, code, details });
const busy = new Set<string>();

async function legacyFlags(): Promise<Record<string, boolean>> {
  const p = db.pool(db.DATABASES.legacy, 1);
  try {
    return Object.fromEntries((await p.query('SELECT domain, read_only FROM domain_flags')).rows.map((r: any) => [r.domain, r.read_only]));
  } catch {
    return {};
  } finally {
    await p.end();
  }
}

admin.get('/routes', wrap(async () => {
  await loadRoutes();
  const flags = await legacyFlags();
  return {
    labMode: envBool('LAB_MODE', false),
    items: DOMAINS.map((d) => ({
      domain: d, label: db.DOMAINS[d].label, phase: db.DOMAINS[d].phase, deps: db.DOMAINS[d].deps, target: routes[d].target,
      legacyReadOnly: Boolean(flags[d]), upstreams: routes[d].target === 'new' ? SERVICE_URLS[d] : [LEGACY_URL],
      updatedAt: routes[d].updated_at, updatedBy: routes[d].updated_by, busy: busy.has(d),
    })).sort((a, b) => a.phase - b.phase),
  };
}));

/** Migrar: dependencias -> solo lectura en el monolito -> copiar -> verificar -> cambiar ruta. Si algo falla, nada cambia. */
admin.post('/routes/:domain/migrate', wrap(async (req) => {
  const d = String(req.params.domain);
  const spec = db.DOMAINS[d];
  if (!spec) throw fail(404, 'NO_ENCONTRADO', 'Dominio desconocido');
  if (routes[d].target === 'new') throw fail(409, 'YA_MIGRADO', `${spec.label} ya está en el servicio nuevo`);
  const pending = spec.deps.filter((x: string) => routes[x].target !== 'new');
  if (pending.length) throw fail(409, 'DEPENDENCIAS_PENDIENTES', `Primero migre: ${pending.map((x: string) => db.DOMAINS[x].label).join(', ')}`, pending);
  if (busy.has(d)) throw fail(409, 'EN_CURSO', 'Ya hay una operación en curso para este dominio');
  busy.add(d);
  const run = (await pool.query(`INSERT INTO migration_runs (domain, kind, status) VALUES ($1,'migrate','EN_CURSO') RETURNING id`, [d])).rows[0].id;
  const actor = (req as any).user.username;
  try {
    const instanceHealth = await Promise.all(SERVICE_URLS[d].map(probe));
    if (!instanceHealth.some(({ status }) => status === 'UP')) {
      throw fail(503, 'DESTINO_NO_LISTO', 'El servicio nuevo debe estar listo antes de migrar el dominio');
    }
    const t0 = Date.now();
    const report = await db.migrateDomain(d);
    const verification = await db.verifyDomain(d);
    if (!verification.ok) {
      const legacy = db.pool(db.DATABASES.legacy, 1);
      await db.setLegacyReadOnly(legacy, d, false).finally(() => legacy.end());
      await pool.query(`UPDATE migration_runs SET status='FALLIDA', details=$2, finished_at=now() WHERE id=$1`, [run, JSON.stringify({ report, verification })]);
      throw fail(422, 'VERIFICACION_FALLIDA', 'Los datos no coinciden; la ruta sigue en el monolito', { report, verification });
    }
    await setRoute(d, 'new', actor, 'MIGRAR', { report, verification, ms: Date.now() - t0 });
    await pool.query(`UPDATE migration_runs SET status='COMPLETADA', details=$2, finished_at=now() WHERE id=$1`, [run, JSON.stringify({ report, verification, ms: Date.now() - t0 })]);
    return { domain: d, target: 'new', report, verification, ms: Date.now() - t0 };
  } catch (e: any) {
    if (e.code !== 'VERIFICACION_FALLIDA') {
      await pool.query(`UPDATE migration_runs SET status='FALLIDA', details=$2, finished_at=now() WHERE id=$1`, [run, JSON.stringify({ error: e.message })]);
    }
    throw e.status ? e : fail(500, 'MIGRACION_FALLIDA', e.message);
  } finally {
    busy.delete(d);
  }
}));

/** Revertir: la ruta vuelve al monolito, se copia lo escrito en el servicio nuevo y el monolito recupera la escritura. */
admin.post('/routes/:domain/rollback', wrap(async (req) => {
  if (envBool('SGA_HOSTED', false)) {
    throw fail(403, 'REVERSIÓN_NO_DISPONIBLE', 'El despliegue de servidor usa los servicios nuevos como dueños de los datos.');
  }
  const d = String(req.params.domain);
  const spec = db.DOMAINS[d];
  if (!spec) throw fail(404, 'NO_ENCONTRADO', 'Dominio desconocido');
  if (routes[d].target !== 'new') throw fail(409, 'NO_MIGRADO', `${spec.label} ya está en el monolito`);
  const dependents = DOMAINS.filter((x) => db.DOMAINS[x].deps.includes(d) && routes[x].target === 'new');
  if (dependents.length) throw fail(409, 'DEPENDIENTES_MIGRADOS', `Primero revierta: ${dependents.map((x) => db.DOMAINS[x].label).join(', ')}`, dependents);
  if (busy.has(d)) throw fail(409, 'EN_CURSO', 'Ya hay una operación en curso');
  busy.add(d);
  const actor = (req as any).user.username;
  const run = (await pool.query(`INSERT INTO migration_runs (domain, kind, status) VALUES ($1,'rollback','EN_CURSO') RETURNING id`, [d])).rows[0].id;
  try {
    const t0 = Date.now();
    await setRoute(d, 'legacy', actor, 'REVERTIR_INICIO');
    const report = await db.rollbackDomain(d);
    await pool.query(`INSERT INTO route_events (domain, action, to_target, actor, details) VALUES ($1,'REVERTIR',$2,$3,$4)`, [d, 'legacy', actor, JSON.stringify(report)]);
    await pool.query(`UPDATE migration_runs SET status='COMPLETADA', details=$2, finished_at=now() WHERE id=$1`, [run, JSON.stringify({ report, ms: Date.now() - t0 })]);
    return { domain: d, target: 'legacy', report, ms: Date.now() - t0 };
  } catch (e: any) {
    await pool.query(`UPDATE migration_runs SET status='FALLIDA', details=$2, finished_at=now() WHERE id=$1`, [run, JSON.stringify({ error: e.message })]);
    throw fail(500, 'REVERSION_FALLIDA', e.message);
  } finally {
    busy.delete(d);
  }
}));

admin.post('/routes/:domain/verify', wrap(async (req) => {
  const d = String(req.params.domain);
  if (!db.DOMAINS[d]) throw fail(404, 'NO_ENCONTRADO', 'Dominio desconocido');
  const v = await db.verifyDomain(d);
  await pool.query(`INSERT INTO migration_runs (domain, kind, status, details, finished_at) VALUES ($1,'verify',$2,$3,now())`, [d, v.ok ? 'COMPLETADA' : 'DIFERENCIAS', JSON.stringify(v)]);
  return v;
}));

admin.get('/route-events', wrap(async () => ({ items: (await pool.query('SELECT * FROM route_events ORDER BY id DESC LIMIT 200')).rows })));
admin.get('/migrations', wrap(async () => ({ items: (await pool.query('SELECT * FROM migration_runs ORDER BY id DESC LIMIT 100')).rows })));

async function probe(url: string) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 1500);
  const t0 = Date.now();
  try {
    const r = await fetch(`${url}/health/ready`, { signal: ac.signal });
    const body: any = await r.json().catch(() => ({}));
    return { url, status: r.ok ? 'UP' : 'DEGRADED', ms: Date.now() - t0, checks: body.checks ?? null };
  } catch {
    return { url, status: 'DOWN', ms: Date.now() - t0, checks: null };
  } finally {
    clearTimeout(t);
  }
}

/** Estado en vivo de cada destino (para la vista de arquitectura y simulación de fallos). */
admin.get('/health', wrap(async () => {
  const legacy = await probe(LEGACY_URL);
  const services = await Promise.all(DOMAINS.map(async (d) => ({ domain: d, target: routes[d].target, instances: await Promise.all(SERVICE_URLS[d].map(probe)) })));
  return { legacy, services, redis: redis.status === 'ready' ? 'UP' : 'DOWN' };
}));

/**
 * Solo en LAB_MODE (entorno aislado del Stress Lab): fija todas las rutas a una arquitectura para
 * compararlas con los mismos datos replicados. No migra ni bloquea el monolito.
 */
let savedRoutes: Record<string, Target> | null = null;
let savedFlags: Record<string, boolean> | null = null;
async function applyFlags(flags: Record<string, boolean>) {
  const legacy = db.pool(db.DATABASES.legacy, 1);
  try {
    for (const d of DOMAINS) await db.setLegacyReadOnly(legacy, d, Boolean(flags[d]));
  } finally {
    await legacy.end();
  }
}
admin.post('/preset/:name', wrap(async (req) => {
  if (!envBool('LAB_MODE', false)) throw fail(403, 'SOLO_LABORATORIO', 'Disponible solo con LAB_MODE=true (entorno aislado)');
  const name = String(req.params.name);
  const actor = (req as any).user.username;
  if (name === 'restore') {
    if (!savedRoutes) throw fail(409, 'SIN_RESPALDO', 'No hay una tabla de rutas guardada');
    for (const [d, t] of Object.entries(savedRoutes)) await setRoute(d, t, actor, 'PRESET_RESTAURAR');
    if (savedFlags) await applyFlags(savedFlags);
    savedRoutes = null;
    savedFlags = null;
  } else if (name === 'monolith' || name === 'microservices') {
    if (!savedRoutes) {
      savedRoutes = Object.fromEntries(DOMAINS.map((d) => [d, routes[d].target]));
      savedFlags = await legacyFlags();
    }
    // "Todo monolito" necesita que el monolito vuelva a escribir sus dominios (datos replicados, entorno aislado)
    if (name === 'monolith') await applyFlags({});
    for (const d of DOMAINS) await setRoute(d, name === 'monolith' ? 'legacy' : 'new', actor, `PRESET_${name.toUpperCase()}`);
    await new Promise((r) => setTimeout(r, 2500)); // el monolito refresca sus indicadores cada 2 s
  } else throw fail(400, 'DATO_INVALIDO', 'Use monolith, microservices o restore');
  return { preset: name, routes: Object.fromEntries(DOMAINS.map((d) => [d, routes[d].target])) };
}));

app.use('/api/admin', admin);

// ------------------------------------------------------------------ documentación OpenAPI de cada servicio nuevo
app.get(/^\/docs\/([a-z]+)(\/.*)?$/, (req, res) => {
  const d = req.params[0];
  if (!SERVICE_URLS[d]) return res.status(404).json({ error: 'NO_ENCONTRADO' });
  proxy.web(req, res, { target: SERVICE_URLS[d][0] });
});

// ------------------------------------------------------------------ enrutamiento de dominios
const ROUTE_RE = /^\/api\/([a-z]+)(\/.*)?$/;
app.use(async (req: Request, res: Response) => {
  const m = ROUTE_RE.exec(req.path);
  if (!m || !routes[m[1]]) return res.status(404).json({ error: 'NO_ENCONTRADO', message: 'Ruta desconocida', kind: 'NEGOCIO' });
  const domain = m[1];
  if (await rateLimited(req, domain)) {
    res.setHeader('Retry-After', '10');
    return res.status(429).json({ error: 'DEMASIADAS_SOLICITUDES', message: 'Está enviando solicitudes muy rápido. Espere unos segundos.', kind: 'NEGOCIO' });
  }
  const { url, target } = pickUpstream(domain);
  const r = req as any;
  r.sgaDomain = domain;
  r.sgaTarget = target;
  r.sgaUpstream = url;
  req.url = req.originalUrl.replace(/^\/api/, '');
  res.setHeader('x-sga-domain', domain);
  res.setHeader('x-sga-target', target);
  res.setHeader('x-sga-upstream', url.replace(/^https?:\/\//, ''));
  const end = gwDuration.startTimer({ domain, target, method: req.method });
  res.on('finish', () => end({ status: String(res.statusCode) }));
  proxy.web(req, res, { target: url });
});

(async () => {
  await db.ensureDatabases().catch(() => undefined);
  for (let i = 1; i <= 30; i++) {
    try {
      const fs = await import('fs');
      await pool.query(fs.readFileSync(db.schemaPath('gateway'), 'utf8'));
      for (const d of DOMAINS) {
        await pool.query(`INSERT INTO routes (domain, target, phase, updated_by) VALUES ($1,'legacy',$2,'gateway') ON CONFLICT DO NOTHING`, [d, db.DOMAINS[d].phase]);
      }
      break;
    } catch (e: any) {
      console.warn(`[gateway] esperando a PostgreSQL (${e.message})`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  await loadRoutes();
  const port = envInt('PORT', 8080);
  app.listen(port, '0.0.0.0', () => console.log(`[api-gateway] escuchando en :${port}; monolito=${LEGACY_URL}`));
})();
