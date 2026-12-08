'use strict';
/**
 * SGA LEGACY — sistema de referencia "antes de migrar".
 * Un proceso, una base compartida, todos los módulos juntos. Expone el mismo contrato HTTP que los
 * servicios nuevos para que el API Gateway pueda enrutar cada dominio a uno u otro (Strangler Fig).
 * No contiene retrasos artificiales: su comportamiento es el de una implementación directa típica.
 */
const express = require('express');
const { pool, registry, httpDuration, flagsCache } = require('./core');
const events = require('./events');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

const normalize = (p) => p.split('?')[0].replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:uuid').replace(/\/\d+(?=\/|$)/g, '/:id');
app.use((req, res, next) => {
  if (req.path === '/metrics' || req.path === '/health') return next();
  const end = httpDuration.startTimer();
  res.on('finish', () => end({ service: 'legacy', method: req.method, route: normalize(req.originalUrl), status: String(res.statusCode) }));
  next();
});

app.get('/health', (req, res) => res.json({ service: 'legacy-monolith', status: 'UP', pid: process.pid }));
app.get('/health/ready', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ service: 'legacy-monolith', status: 'UP', checks: { postgres: 'UP', rabbitmq: events.isConnected() ? 'UP' : 'DOWN' } });
  } catch {
    res.status(503).json({ service: 'legacy-monolith', status: 'DOWN', checks: { postgres: 'DOWN' } });
  }
});
app.get('/metrics', async (req, res) => {
  res.set('Content-Type', registry.contentType);
  res.send(await registry.metrics());
});
app.get('/legacy/domain-flags', async (req, res) => {
  flagsCache.at = 0;
  res.json((await pool.query('SELECT * FROM domain_flags ORDER BY domain')).rows);
});

require('./modules/people')(app);
require('./modules/academic-record')(app);
require('./modules/welfare')(app);

app.use((req, res) => res.status(404).json({ error: 'NO_ENCONTRADO', message: `Ruta ${req.method} ${req.path} no existe`, kind: 'NEGOCIO' }));
app.use((err, req, res, _next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'DATO_INVALIDO', message: 'JSON inválido', kind: 'NEGOCIO' });
  console.error('[legacy]', err.message);
  res.status(500).json({ error: 'ERROR_INTERNO', message: 'Error interno', kind: 'TECNICO' });
});

(async () => {
  for (let i = 1; ; i++) {
    try {
      await events.ensureOutbox();
      break;
    } catch (e) {
      if (i > 30) throw e;
      console.warn(`[legacy] esperando a PostgreSQL (${e.message})`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  void events.connect();
  events.startRelay();
  const port = Number(process.env.PORT || 4000);
  app.listen(port, '0.0.0.0', () => console.log(`[legacy-monolith] escuchando en :${port}`));
})();
