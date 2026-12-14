/**
 * Muestreo de métricas REALES durante una prueba: lee el endpoint /metrics (formato Prometheus) del
 * gateway y de cada servicio, y consulta pg_stat_activity. No usa valores simulados: si una fuente
 * no responde, el punto queda vacío y se marca como no disponible.
 */
import type { Pool } from 'pg';

type Series = Map<string, number>; // clave "nombre{etiquetas}" -> valor

export function parseProm(text: string): Series {
  const out: Series = new Map();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const i = line.lastIndexOf(' ');
    const v = Number(line.slice(i + 1));
    if (!Number.isNaN(v)) out.set(line.slice(0, i), v);
  }
  return out;
}

const label = (key: string, name: string) => new RegExp(`${name}="([^"]*)"`).exec(key)?.[1];

async function scrape(url: string): Promise<Series | null> {
  try {
    const r = await fetch(`${url}/metrics`, { signal: AbortSignal.timeout(1500) });
    return r.ok ? parseProm(await r.text()) : null;
  } catch {
    return null;
  }
}

/** Percentil a partir de incrementos de buckets de un histograma (aproximación estándar de Prometheus). */
function histQuantile(q: number, buckets: Array<[number, number]>): number | null {
  const sorted = buckets.sort((a, b) => a[0] - b[0]);
  const total = sorted.at(-1)?.[1] ?? 0;
  if (!total) return null;
  const rank = q * total;
  let prevLe = 0, prevC = 0;
  for (const [le, c] of sorted) {
    if (c >= rank) {
      if (le === Infinity) return prevLe;
      return prevLe + ((le - prevLe) * (rank - prevC)) / Math.max(c - prevC, 1e-9);
    }
    prevLe = le;
    prevC = c;
  }
  return prevLe;
}

export interface Point {
  t: number;
  vus: number;
  rps: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  errors5xx: number | null;
  rateLimited: number | null;
  status4xx: number | null;
  dbConnections: number | null;
  services: Record<string, { cpuPct: number | null; rssMb: number | null; inflight: number | null; queued: number | null; poolWaiting: number | null; outboxPending: number | null; up: boolean }>;
}

export class Sampler {
  private prevGw: Series | null = null;
  private prevSvc = new Map<string, Series>();
  private prevAt = 0;
  readonly points: Point[] = [];

  constructor(
    private readonly gatewayUrl: string,
    private readonly targets: Record<string, string>,
    private readonly pg: Pool,
  ) {}

  async tick(t: number, vus: number): Promise<Point> {
    const now = Date.now();
    const dt = this.prevAt ? (now - this.prevAt) / 1000 : null;
    const gw = await scrape(this.gatewayUrl);
    const p: Point = { t: Math.round(t), vus, rps: null, p50: null, p95: null, p99: null, errors5xx: null, rateLimited: null, status4xx: null, dbConnections: null, services: {} };
    if (gw && this.prevGw && dt) {
      let count = 0, e5 = 0, e4 = 0;
      const buckets = new Map<number, number>();
      for (const [k, v] of gw) {
        const d = v - (this.prevGw.get(k) ?? 0);
        if (k.startsWith('sga_gateway_request_duration_seconds_count')) {
          count += d;
          const st = label(k, 'status') ?? '';
          if (st.startsWith('5')) e5 += d;
          if (st.startsWith('4')) e4 += d;
        } else if (k.startsWith('sga_gateway_request_duration_seconds_bucket')) {
          const le = label(k, 'le')!;
          const n = le === '+Inf' ? Infinity : Number(le);
          buckets.set(n, (buckets.get(n) ?? 0) + d);
        }
      }
      const rl = [...gw].filter(([k]) => k.startsWith('sga_gateway_rate_limited_total')).reduce((a, [k, v]) => a + v - (this.prevGw!.get(k) ?? 0), 0);
      const b = [...buckets.entries()];
      p.rps = round(count / dt);
      p.p50 = ms(histQuantile(0.5, b));
      p.p95 = ms(histQuantile(0.95, b));
      p.p99 = ms(histQuantile(0.99, b));
      p.errors5xx = Math.round(e5);
      p.status4xx = Math.round(e4);
      p.rateLimited = Math.round(rl);
    }
    if (gw) this.prevGw = gw;
    await Promise.all(Object.entries(this.targets).map(async ([name, url]) => {
      const s = await scrape(url);
      const prev = this.prevSvc.get(name);
      const get = (m: Series | undefined, prefix: string) => (m ? [...m].filter(([k]) => k.startsWith(prefix)).reduce((a, [, v]) => a + v, 0) : null);
      const cpuNow = get(s ?? undefined, 'sga_process_cpu_seconds_total');
      const cpuPrev = get(prev, 'sga_process_cpu_seconds_total');
      p.services[name] = {
        up: Boolean(s),
        cpuPct: s && prev && dt && cpuNow !== null && cpuPrev !== null ? round((100 * (cpuNow - cpuPrev)) / dt) : null,
        rssMb: s ? round((get(s, 'sga_process_resident_memory_bytes') ?? 0) / 1048576) : null,
        inflight: s ? get(s, 'sga_http_inflight_requests') : null,
        queued: s ? get(s, 'sga_queue_waiting_requests') : null,
        outboxPending: s?.get(`sga_outbox_pending_events{service="${name}"}`)
          ?? (s ? [...s].find(([key]) => key.startsWith('sga_outbox_pending_events{'))?.[1] : undefined) ?? null,
        poolWaiting: s ? [...s].filter(([k]) => k.startsWith('sga_db_pool_connections') && k.includes('state="waiting"')).reduce((a, [, v]) => a + v, 0) : null,
      };
      if (s) this.prevSvc.set(name, s);
    }));
    try {
      p.dbConnections = (await this.pg.query(`SELECT count(*)::int n FROM pg_stat_activity WHERE datname LIKE 'sga_%'`)).rows[0].n;
    } catch {
      p.dbConnections = null;
    }
    this.prevAt = now;
    if (this.points.length || t > 0) this.points.push(p);
    return p;
  }
}

const round = (n: number) => Math.round(n * 10) / 10;
const ms = (s: number | null) => (s === null ? null : Math.round(s * 10000) / 10);
