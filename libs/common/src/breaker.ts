import { metrics } from './metrics';
import { BusinessError } from './errors';

type State = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

/**
 * Circuit breaker mínimo: tras N fallos seguidos abre el circuito y responde de inmediato
 * (sin esperar timeouts) durante `resetMs`; luego deja pasar una prueba (HALF_OPEN).
 * Evita que un servicio lento arrastre a los que dependen de él.
 */
export class CircuitBreaker {
  private state: State = 'CLOSED';
  private failures = 0;
  private openedAt = 0;

  constructor(
    private readonly service: string,
    private readonly target: string,
    private readonly threshold = 5,
    private readonly resetMs = 10_000,
  ) {}

  get status(): State {
    if (this.state === 'OPEN' && Date.now() - this.openedAt >= this.resetMs) this.state = 'HALF_OPEN';
    return this.state;
  }

  async exec<T>(fn: () => Promise<T>): Promise<T> {
    if (this.status === 'OPEN') {
      throw new BusinessError(503, 'DEPENDENCIA_NO_DISPONIBLE', `${this.target} no disponible (circuito abierto)`);
    }
    try {
      const r = await fn();
      this.failures = 0;
      this.state = 'CLOSED';
      metrics.breakerState.set({ service: this.service, target: this.target }, 0);
      return r;
    } catch (e) {
      if (e instanceof BusinessError && e.status < 500) throw e; // un 4xx no indica falla del destino
      this.failures++;
      if (this.state === 'HALF_OPEN' || this.failures >= this.threshold) {
        this.state = 'OPEN';
        this.openedAt = Date.now();
        metrics.breakerState.set({ service: this.service, target: this.target }, 1);
      }
      throw e;
    }
  }
}

/**
 * Llamada HTTP JSON con timeout y reintentos limitados con espera creciente.
 * Solo reintenta errores de red y 5xx; nunca reintenta 4xx.
 */
export async function httpJson<T>(
  url: string,
  opts: { method?: string; body?: unknown; headers?: Record<string, string>; timeoutMs?: number; retries?: number } = {},
): Promise<T> {
  const { method = 'GET', body, headers = {}, timeoutMs = 2000, retries = 1 } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ac.signal,
      });
      const text = await res.text();
      const data = text ? JSON.parse(text) : undefined;
      if (res.status >= 500) throw new Error(`HTTP ${res.status} en ${url}`);
      if (res.status >= 400) throw new BusinessError(res.status, data?.error ?? 'ERROR_REMOTO', data?.message ?? `HTTP ${res.status}`);
      return data as T;
    } catch (e) {
      lastErr = e;
      if (e instanceof BusinessError) throw e;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 100 * 2 ** attempt + Math.random() * 50));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}
