import { CircuitBreaker, httpJson } from './breaker';
import { env } from './config';

/**
 * Cliente hacia OTRO dominio. Siempre pasa por el API Gateway, así no importa si ese dominio
 * todavía vive en el monolito o ya migró: el gateway decide (Strangler Fig).
 * Propaga el token del usuario (sin cuentas de servicio con superpoderes) y usa circuit breaker.
 */
export class RemoteDomain {
  readonly breaker: CircuitBreaker;
  private readonly cache = new Map<string, { at: number; value: unknown }>();

  constructor(service: string, private readonly domain: string, private readonly timeoutMs = 2000) {
    this.breaker = new CircuitBreaker(service, domain, 5, 10_000);
  }

  private url(path: string) {
    return `${env('GATEWAY_URL', 'http://localhost:8080/api')}${path}`;
  }

  get<T>(path: string, token: string, cacheMs = 0): Promise<T> {
    const key = `${path}`;
    if (cacheMs) {
      const hit = this.cache.get(key);
      if (hit && Date.now() - hit.at < cacheMs) return Promise.resolve(hit.value as T);
    }
    return this.breaker.exec(async () => {
      const v = await httpJson<T>(this.url(path), {
        headers: { authorization: `Bearer ${token}`, 'x-sga-caller': 'service' },
        timeoutMs: this.timeoutMs,
        retries: 1,
      });
      if (cacheMs) this.cache.set(key, { at: Date.now(), value: v });
      return v;
    });
  }
}

/** Extrae el token crudo del encabezado Authorization para propagarlo. */
export function rawToken(req: { headers: Record<string, any> }): string {
  return String(req.headers['authorization'] || '').replace(/^Bearer /, '');
}

export const fmtLocal = (d: Date | string) =>
  new Date(d).toLocaleString('es-EC', {
    timeZone: 'America/Guayaquil', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });

/** snake_case -> camelCase para respuestas JSON (mismo contrato que el monolito). */
export function camel<T = any>(row: Record<string, any> | undefined | null): T {
  if (!row) return row as any;
  const o: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) o[k.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = v;
  return o as T;
}
