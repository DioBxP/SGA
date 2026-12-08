import client from 'prom-client';
import type { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';

/** Registro único de métricas por proceso, expuesto en /metrics para Prometheus. */
export const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry, prefix: 'sga_process_' });

export const metrics = {
  httpDuration: new client.Histogram({
    name: 'sga_http_request_duration_seconds',
    help: 'Duración de solicitudes HTTP',
    labelNames: ['service', 'method', 'route', 'status'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
    registers: [registry],
  }),
  inflight: new client.Gauge({
    name: 'sga_http_inflight_requests',
    help: 'Solicitudes en curso',
    labelNames: ['service'],
    registers: [registry],
  }),
  queued: new client.Gauge({
    name: 'sga_queue_waiting_requests',
    help: 'Solicitudes esperando turno (sala de espera)',
    labelNames: ['service'],
    registers: [registry],
  }),
  shed: new client.Counter({
    name: 'sga_load_shed_total',
    help: 'Solicitudes rechazadas por backpressure (503)',
    labelNames: ['service'],
    registers: [registry],
  }),
  businessRejections: new client.Counter({
    name: 'sga_business_rejections_total',
    help: 'Rechazos de negocio (sin cupo, duplicado, requisitos)',
    labelNames: ['service', 'code'],
    registers: [registry],
  }),
  technicalErrors: new client.Counter({
    name: 'sga_technical_errors_total',
    help: 'Errores técnicos (BD caída, timeouts, excepciones)',
    labelNames: ['service', 'type'],
    registers: [registry],
  }),
  businessEvents: new client.Counter({
    name: 'sga_business_events_total',
    help: 'Operaciones de negocio exitosas',
    labelNames: ['service', 'event'],
    registers: [registry],
  }),
  dbPool: new client.Gauge({
    name: 'sga_db_pool_connections',
    help: 'Conexiones del pool a PostgreSQL',
    labelNames: ['service', 'state'],
    registers: [registry],
  }),
  breakerState: new client.Gauge({
    name: 'sga_circuit_breaker_open',
    help: '1 si el circuit breaker está abierto',
    labelNames: ['service', 'target'],
    registers: [registry],
  }),
  outboxPending: new client.Gauge({
    name: 'sga_outbox_pending_events',
    help: 'Eventos pendientes de publicar',
    labelNames: ['service'],
    registers: [registry],
  }),
};

/** Normaliza rutas para no crear una serie por cada id (/gym/reservations/123 -> /gym/reservations/:id). */
export function normalizeRoute(path: string): string {
  return path
    .split('?')[0]
    .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:uuid')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

export function httpMetricsMiddleware(service: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/metrics' || req.path === '/health') return next();
    const end = metrics.httpDuration.startTimer();
    metrics.inflight.inc({ service });
    res.on('finish', () => {
      metrics.inflight.dec({ service });
      end({ service, method: req.method, route: normalizeRoute(req.originalUrl), status: String(res.statusCode) });
    });
    next();
  };
}

export function trackPool(service: string, pool: Pool) {
  const t = setInterval(() => {
    metrics.dbPool.set({ service, state: 'total' }, pool.totalCount);
    metrics.dbPool.set({ service, state: 'idle' }, pool.idleCount);
    metrics.dbPool.set({ service, state: 'waiting' }, pool.waitingCount);
  }, 2000);
  t.unref();
}
