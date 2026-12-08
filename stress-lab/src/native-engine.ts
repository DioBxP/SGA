/**
 * Motor de carga NATIVO (Node.js). Reproduce exactamente la lógica de k6/sga.js para poder
 * ejecutar el Stress Lab en equipos sin k6. Cada VU es un estudiante real con su propia sesión.
 * Las mediciones son reales: tiempo de cada solicitud HTTP de extremo a extremo.
 */
import { randomUUID } from 'crypto';
import { Agent, setGlobalDispatcher } from 'undici';

setGlobalDispatcher(new Agent({ connections: 4096, keepAliveTimeout: 10_000, pipelining: 1 }));

export interface RunParams {
  baseUrl: string;
  authUrl: string;
  users: string[];
  vus: number;
  durationS: number;
  rampS: number;
  profile: 'load' | 'stress' | 'spike' | 'soak' | 'recovery';
  operation: 'enrollment' | 'gym' | 'welfare' | 'grades' | 'mixed' | 'read';
  password: string;
}

export interface Sample { t: number; vus: number }

export class NativeEngine {
  private stopped = false;
  private activeVus = 0;
  readonly latencies: number[] = [];
  readonly outcomes = { ok: 0, replay: 0, business: 0, rateLimited: 0, technical: 0 };
  readonly byStatus: Record<string, number> = {};
  readonly byCode: Record<string, number> = {};
  readonly opLatencies: Record<string, number[]> = {};
  requests = 0;
  setup = { logins: 0, failed: 0, seconds: 0 };
  vuSamples: Sample[] = [];
  startedAt = 0;

  constructor(private readonly p: RunParams) {}

  stop() {
    this.stopped = true;
  }

  get vus() {
    return this.activeVus;
  }

  /** VUs objetivo en el segundo t según el perfil (misma forma que las etapas de k6). */
  target(t: number): number {
    const { vus, durationS: d, rampS: r, profile } = this.p;
    if (profile === 'spike') return t < 5 ? Math.ceil((vus * t) / 5) : t < 5 + d ? vus : 0;
    if (profile === 'stress') {
      const step = Math.max(Math.round(d / 5), 5);
      const i = Math.floor(t / step);
      return i < 5 ? Math.round(vus * [0.25, 0.5, 0.75, 1, 1.25][i]) : 0;
    }
    if (profile === 'soak') return t < r ? Math.ceil((vus * t) / r) : t < r + d ? vus : 0;
    return t < r ? Math.max(1, Math.ceil((vus * t) / r)) : t < r + d ? vus : 0;
  }

  totalSeconds(): number {
    const { durationS: d, rampS: r, profile } = this.p;
    if (profile === 'spike') return d + 10;
    if (profile === 'stress') return Math.max(Math.round(d / 5), 5) * 5 + 5;
    return r + d;
  }

  private async http(method: string, url: string, token: string | null, body?: unknown, key?: string, op = 'other') {
    const t0 = performance.now();
    let status = 0;
    let json: any = null;
    try {
      const res = await fetch(url, {
        method,
        headers: {
          'content-type': 'application/json',
          'x-sga-lab-key': process.env.LAB_BYPASS_KEY || '',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(key ? { 'idempotency-key': key } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      status = res.status;
      const text = await res.text();
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
    } catch {
      status = 0; // error de red o tiempo agotado
    }
    const ms = performance.now() - t0;
    this.requests++;
    this.latencies.push(ms);
    (this.opLatencies[op] ||= []).push(ms);
    this.byStatus[status] = (this.byStatus[status] || 0) + 1;
    if (json?.error) this.byCode[json.error] = (this.byCode[json.error] || 0) + 1;
    return { status, json, ms };
  }

  private classify(r: { status: number; json: any }) {
    if (r.status === 201 || (r.status === 200 && !r.json?.replay)) this.outcomes.ok++;
    else if (r.status === 200) this.outcomes.replay++;
    else if (r.status === 429) this.outcomes.rateLimited++;
    else if (r.status >= 400 && r.status < 500) this.outcomes.business++;
    else this.outcomes.technical++;
  }

  async login(): Promise<(string | null)[]> {
    const t0 = Date.now();
    const users = this.p.users.slice(0, this.p.vus);
    const tokens: (string | null)[] = new Array(users.length).fill(null);
    let next = 0;
    const worker = async () => {
      while (next < users.length && !this.stopped) {
        const i = next++;
        try {
          const res = await fetch(`${this.p.authUrl}/api/auth/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-sga-lab-key': process.env.LAB_BYPASS_KEY || '' },
            body: JSON.stringify({ username: users[i], password: this.p.password, deviceId: `lab-${users[i]}`, deviceLabel: 'stress-lab', forceLogoutOthers: true }),
          });
          const j: any = await res.json();
          tokens[i] = res.ok ? j.token : null;
        } catch {
          tokens[i] = null;
        }
      }
    };
    await Promise.all(Array.from({ length: 50 }, worker));
    this.setup = { logins: tokens.filter(Boolean).length, failed: tokens.filter((t) => !t).length, seconds: (Date.now() - t0) / 1000 };
    return tokens;
  }

  private async iteration(token: string) {
    const B = this.p.baseUrl;
    const ops = ['enrollment', 'gym', 'welfare', 'grades', 'read'];
    const op = this.p.operation === 'mixed' ? ops[Math.floor(Math.random() * ops.length)] : this.p.operation;
    if (op === 'enrollment') {
      const offer = await this.http('GET', `${B}/api/enrollment/offer`, token, undefined, undefined, 'offer');
      if (offer.status !== 200) return this.classify(offer);
      const subjects: any[] = offer.json?.subjects ?? [];
      const open = subjects.filter((s) => s.canEnroll);
      if (open.length) {
        const s = open[Math.floor(Math.random() * open.length)];
        const withSeats = s.sections.filter((x: any) => x.available > 0);
        const list = withSeats.length ? withSeats : s.sections;
        const sec = list[Math.floor(Math.random() * list.length)];
        this.classify(await this.http('POST', `${B}/api/enrollment/enrollments`, token, { sectionId: sec.id }, randomUUID(), 'enroll'));
      } else {
        const enrolled = subjects.filter((s) => s.enrollmentId);
        if (enrolled.length && Math.random() < 0.3) {
          const e = enrolled[Math.floor(Math.random() * enrolled.length)];
          this.classify(await this.http('DELETE', `${B}/api/enrollment/enrollments/${e.enrollmentId}`, token, undefined, undefined, 'cancel'));
        }
      }
    } else if (op === 'gym') {
      const slots = await this.http('GET', `${B}/api/gym/slots`, token, undefined, undefined, 'gym_slots');
      const items = (slots.json?.items ?? []).filter((x: any) => x.available > 0);
      if (items.length) {
        const s = items[Math.floor(Math.random() * Math.min(items.length, 20))];
        this.classify(await this.http('POST', `${B}/api/gym/reservations`, token, { slotId: s.id }, randomUUID(), 'gym_reserve'));
      }
    } else if (op === 'welfare') {
      this.classify(await this.http('GET', `${B}/api/welfare/slots?kind=MEDICA`, token, undefined, undefined, 'welfare_slots'));
    } else if (op === 'grades') {
      this.classify(await this.http('GET', `${B}/api/grades/mine`, token, undefined, undefined, 'grades'));
    } else {
      this.classify(await this.http('GET', `${B}/api/notifications/mine`, token, undefined, undefined, 'notifications'));
    }
  }

  async run(onTick?: (t: number, vus: number) => void): Promise<void> {
    const tokens = await this.login();
    this.startedAt = Date.now();
    const total = this.totalSeconds();
    const running = new Set<number>();
    const vuLoop = async (i: number) => {
      running.add(i);
      this.activeVus++;
      try {
        while (!this.stopped) {
          const t = (Date.now() - this.startedAt) / 1000;
          if (i >= this.target(t) || t >= total) break;
          const token = tokens[i % tokens.length];
          if (!token) {
            await sleep(1000); // sesión no iniciada: ya se contó en setup.failed
            continue;
          }
          await this.iteration(token);
          await sleep(500 + Math.random() * 1000);
        }
      } finally {
        running.delete(i);
        this.activeVus--;
      }
    };
    while (!this.stopped) {
      const t = (Date.now() - this.startedAt) / 1000;
      if (t >= total) break;
      const want = this.target(t);
      for (let i = 0; i < want; i++) if (!running.has(i)) void vuLoop(i);
      this.vuSamples.push({ t: Math.round(t), vus: this.activeVus });
      onTick?.(t, this.activeVus);
      await sleep(1000);
    }
    const deadline = Date.now() + 35_000;
    while (running.size && Date.now() < deadline) await sleep(200);
    this.stopped = true;
  }

  summary() {
    const s = [...this.latencies].sort((a, b) => a - b);
    const q = (p: number) => (s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null);
    const elapsed = this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0;
    const perOp = Object.fromEntries(Object.entries(this.opLatencies).map(([k, v]) => {
      const o = [...v].sort((a, b) => a - b);
      const qq = (p: number) => o[Math.min(o.length - 1, Math.ceil((p / 100) * o.length) - 1)];
      return [k, { count: o.length, p50: r1(qq(50)), p95: r1(qq(95)), p99: r1(qq(99)) }];
    }));
    return {
      engine: 'native',
      vusMax: this.p.vus,
      elapsedSeconds: r1(elapsed),
      requests: this.requests,
      rps: r1(this.requests / Math.max(elapsed, 1)),
      latencyMs: {
        avg: r1(s.reduce((a, b) => a + b, 0) / Math.max(s.length, 1)), min: r1(q(0.0001)), p50: r1(q(50)), p90: r1(q(90)),
        p95: r1(q(95)), p99: r1(q(99)), max: r1(s[s.length - 1] ?? null),
      },
      outcomes: this.outcomes,
      errorRate: r1((100 * this.outcomes.technical) / Math.max(this.requests, 1)),
      byStatus: this.byStatus,
      byCode: this.byCode,
      byOperation: perOp,
      setup: this.setup,
    };
  }
}

const r1 = (n: number | null) => (n === null || n === undefined || Number.isNaN(n) ? null : Math.round(n * 10) / 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
