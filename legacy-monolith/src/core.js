'use strict';
/**
 * Núcleo del monolito: UNA base compartida, UN pool para todos los módulos, UN proceso.
 * Esto es el "antes": todo compite por los mismos recursos y un fallo afecta a todo.
 */
const { Pool, types } = require('pg');
// bigint -> number (los ids caben en 2^53), numeric -> number, date -> 'YYYY-MM-DD'
types.setTypeParser(20, (v) => Number.parseInt(v, 10));
types.setTypeParser(1700, (v) => Number.parseFloat(v));
types.setTypeParser(1082, (v) => v);
const jwt = require('jsonwebtoken');
const client = require('prom-client');

const pool = new Pool({
  host: process.env.PGHOST || 'localhost',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD,
  database: process.env.LEGACY_DB || 'sga_legacy',
  max: Number(process.env.DB_POOL_MAX || 20),
  connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS || 5000),
  statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS || 10000),
  application_name: 'legacy-monolith',
});
pool.on('error', (e) => console.error('[legacy:pg]', e.message));
pool.on('connect', (client) => client.on('error', (e) => console.error('[legacy:pg] conexión cortada:', e.message)));

const SECRET = process.env.JWT_SECRET || 'cambiar-este-secreto-en-.env';
const PERIOD = process.env.ACADEMIC_PERIOD || '2027-1';

class BusinessError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ---- Métricas (mismas etiquetas que los servicios nuevos, para comparar en igualdad)
const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: 'sga_process_' });
const httpDuration = new client.Histogram({
  name: 'sga_http_request_duration_seconds', help: 'Duración de solicitudes HTTP',
  labelNames: ['service', 'method', 'route', 'status'], buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [registry],
});
const businessRejections = new client.Counter({
  name: 'sga_business_rejections_total', help: 'Rechazos de negocio', labelNames: ['service', 'code'], registers: [registry],
});
const technicalErrors = new client.Counter({
  name: 'sga_technical_errors_total', help: 'Errores técnicos', labelNames: ['service', 'type'], registers: [registry],
});
const businessEvents = new client.Counter({
  name: 'sga_business_events_total', help: 'Operaciones exitosas', labelNames: ['service', 'event'], registers: [registry],
});
const dbPoolGauge = new client.Gauge({
  name: 'sga_db_pool_connections', help: 'Conexiones del pool', labelNames: ['service', 'state'], registers: [registry],
});
setInterval(() => {
  dbPoolGauge.set({ service: 'legacy', state: 'total' }, pool.totalCount);
  dbPoolGauge.set({ service: 'legacy', state: 'idle' }, pool.idleCount);
  dbPoolGauge.set({ service: 'legacy', state: 'waiting' }, pool.waitingCount);
}, 2000).unref();

const camel = (row) => {
  if (!row) return row;
  const o = {};
  for (const [k, v] of Object.entries(row)) o[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  return o;
};

/** Envuelve un handler async: traduce errores a respuestas, separando negocio de técnico. */
const h = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out === undefined ? { ok: true } : out);
  } catch (e) {
    if (e instanceof BusinessError) {
      businessRejections.inc({ service: 'legacy', code: e.code });
      return res.status(e.status).json({ error: e.code, message: e.message, details: e.details, kind: 'NEGOCIO' });
    }
    technicalErrors.inc({ service: 'legacy', type: e.code || e.name || 'Error' });
    console.error(`[legacy] ${req.method} ${req.originalUrl}: ${e.message}`);
    const unavailable = ['ECONNREFUSED', 'ECONNRESET', '57P01', '57P02', '57P03', '53300', 'ETIMEDOUT', '57014', '08006', '08003'].includes(e.code)
      || /timeout|Connection terminated|connection error/i.test(e.message);
    res.status(unavailable ? 503 : 500).json({
      error: unavailable ? 'SERVICIO_NO_DISPONIBLE' : 'ERROR_INTERNO',
      message: unavailable ? 'El sistema no responde, intente más tarde' : 'Error interno',
      kind: 'TECNICO',
    });
  }
};

function auth(...roles) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'NO_AUTENTICADO', message: 'Falta el token', kind: 'NEGOCIO' });
    try {
      req.user = jwt.verify(header.slice(7), SECRET);
    } catch {
      return res.status(401).json({ error: 'NO_AUTENTICADO', message: 'Token inválido o expirado', kind: 'NEGOCIO' });
    }
    if (roles.length && !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'PROHIBIDO', message: 'Rol no autorizado', kind: 'NEGOCIO' });
    }
    next();
  };
}

// ---- Solo lectura por dominio (Strangler Fig): cuando un dominio migra, el monolito deja de escribirlo
const flagsCache = { at: 0, flags: {} };
async function readOnlyDomains() {
  if (Date.now() - flagsCache.at < 2000) return flagsCache.flags;
  const r = await pool.query('SELECT domain, read_only FROM domain_flags');
  flagsCache.flags = Object.fromEntries(r.rows.map((x) => [x.domain, x.read_only]));
  flagsCache.at = Date.now();
  return flagsCache.flags;
}
const isReadOnly = async (domain) => Boolean((await readOnlyDomains())[domain]);
function writable(domain) {
  return async (req, res, next) => {
    if (req.method === 'GET') return next();
    try {
      if (await isReadOnly(domain)) {
        businessRejections.inc({ service: 'legacy', code: 'DOMINIO_MIGRADO' });
        return res.status(503).json({
          error: 'DOMINIO_MIGRADO', kind: 'TECNICO',
          message: `El módulo ${domain} ya no se administra en el monolito (migración Strangler Fig)`,
        });
      }
      next();
    } catch (e) {
      next(e);
    }
  };
}

module.exports = {
  pool, SECRET, PERIOD, BusinessError, h, auth, camel, registry, httpDuration, businessEvents, isReadOnly, writable,
  flagsCache,
};
