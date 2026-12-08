import { Pool, PoolClient, types } from 'pg';
import { readFileSync } from 'fs';
import { env, envInt } from './config';

// bigint -> number (los ids caben en 2^53), numeric -> number, date -> 'YYYY-MM-DD'
types.setTypeParser(20, (v: string) => Number.parseInt(v, 10));
types.setTypeParser(1700, (v: string) => Number.parseFloat(v));
types.setTypeParser(1082, (v: string) => v);

/**
 * Pool de conexiones fijo por instancia. El experimento de la propuesta mostró que abrir una
 * conexión por usuario agota max_connections de PostgreSQL; aquí el tamaño es acotado y las
 * solicitudes esperan su turno (con timeout) en lugar de tumbar la base.
 */
export function createPool(database: string, opts: { max?: number; app?: string } = {}): Pool {
  const pool = new Pool({
    host: env('PGHOST', 'localhost'),
    port: envInt('PGPORT', 5432),
    user: env('PGUSER', 'postgres'),
    password: process.env.PGPASSWORD,
    database,
    max: opts.max ?? envInt('DB_POOL_MAX', 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: envInt('DB_CONNECT_TIMEOUT_MS', 5_000),
    statement_timeout: envInt('DB_STATEMENT_TIMEOUT_MS', 10_000),
    application_name: opts.app ?? database,
  });
  pool.on('error', (e) => console.error(`[pg:${database}] error en conexión inactiva: ${e.message}`));
  // Una conexión prestada (dentro de una transacción) también puede cortarse: sin este manejador,
  // Node termina el proceso por un evento 'error' no atendido. Hallado con el escenario D.
  pool.on('connect', (client) => {
    client.on('error', (e) => console.error(`[pg:${database}] conexión cortada: ${e.message}`));
  });
  return pool;
}

/** Ejecuta fn dentro de una transacción ACID. Si fn lanza, se hace ROLLBACK. */
export async function withTx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* la conexión pudo haberse perdido: PostgreSQL ya descartó la transacción */
    }
    throw e;
  } finally {
    client.release();
  }
}

/** Aplica el esquema SQL idempotente del servicio al arrancar (CREATE ... IF NOT EXISTS). */
export async function applySchema(pool: Pool, sqlFile: string, retries = 30): Promise<void> {
  const sql = readFileSync(sqlFile, 'utf8');
  for (let i = 1; i <= retries; i++) {
    try {
      // Bloqueo consultivo: varias instancias del mismo servicio no aplican el esquema a la vez
      const c = await pool.connect();
      try {
        await c.query('SELECT pg_advisory_lock(424242)');
        await c.query(sql);
      } finally {
        await c.query('SELECT pg_advisory_unlock(424242)').catch(() => undefined);
        c.release();
      }
      return;
    } catch (e: any) {
      if (i === retries) throw e;
      console.warn(`[schema] intento ${i}/${retries} falló (${e.message}); reintentando en 2 s`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}
