import Redis from 'ioredis';
import { env, envInt } from './config';

/**
 * Cliente Redis que falla rápido: si Redis no está, las operaciones lanzan error de inmediato
 * en vez de encolarse. Cada uso decide su comportamiento degradado con safeRedis().
 * Redis NUNCA es la fuente de verdad de cupos ni matrículas: eso vive en PostgreSQL.
 */
export function createRedis(): Redis {
  const r = new Redis({
    host: env('REDIS_HOST', 'localhost'),
    port: envInt('REDIS_PORT', 6379),
    lazyConnect: false,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  let warned = false;
  r.on('error', (e) => {
    if (!warned) console.warn(`[redis] no disponible: ${e.message} (modo degradado)`);
    warned = true;
  });
  r.on('ready', () => {
    if (warned) console.log('[redis] recuperado');
    warned = false;
  });
  return r;
}

export async function safeRedis<T>(fn: () => Promise<T>, fallback: T): Promise<{ value: T; degraded: boolean }> {
  try {
    return { value: await fn(), degraded: false };
  } catch {
    return { value: fallback, degraded: true };
  }
}
