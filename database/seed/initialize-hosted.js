'use strict';

const {
  DATABASES, DOMAINS, pool, ensureDatabases, applySchemas, setLegacyReadOnly, setOwner,
} = require('..');

async function initialize() {
  const secret = process.env.JWT_SECRET ?? '';
  if (secret.length < 32 || secret.startsWith('cambie-')) {
    throw new Error('Defina un JWT_SECRET privado de al menos 32 caracteres.');
  }
  await ensureDatabases();
  await applySchemas();
  const gateway = pool(DATABASES.gateway, 1);
  const legacy = pool(DATABASES.legacy, 1);

  try {
    const demo = await gateway.query(
      "SELECT 1 FROM route_events WHERE action = 'INICIAL' AND actor = 'seed' LIMIT 1",
    );
    if (demo.rowCount) {
      throw new Error('El volumen contiene datos de demostración. Use un volumen nuevo para el servidor.');
    }
    const existing = await gateway.query('SELECT domain, target FROM routes');
    const targets = new Map(existing.rows.map(({ domain, target }) => [domain, target]));
    for (const [domain, spec] of Object.entries(DOMAINS)) {
      if (targets.has(domain)) continue;
      await setLegacyReadOnly(legacy, domain, true);
      if (spec.stateful) {
        const service = pool(DATABASES[spec.db], 1);
        try {
          await setOwner(service, 'new');
        } finally {
          await service.end();
        }
      }
      await gateway.query(
        `INSERT INTO routes (domain, target, phase, updated_by) VALUES ($1, 'new', $2, 'initialize-hosted')
         ON CONFLICT (domain) DO NOTHING`,
        [domain, spec.phase],
      );
    }
  } finally {
    await Promise.all([gateway.end(), legacy.end()]);
  }
  console.log('Bases preparadas sin datos de demostración.');
}

initialize().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
