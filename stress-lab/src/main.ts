/**
 * SGA STRESS LAB — backend.
 * Ejecuta SOLO escenarios predefinidos (k6 o motor nativo) con parámetros validados; nunca
 * comandos arbitrarios. Mide en vivo desde /metrics y PostgreSQL, verifica integridad al final,
 * simula fallos con Docker (lista cerrada) y exporta resultados en CSV y JSON.
 */
import { Body, Controller, Get, HttpCode, Inject, Injectable, Module, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { spawn, ChildProcess, execFileSync } from 'child_process';
import { randomUUID } from 'crypto';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Pool } from 'pg';
import type { Response } from 'express';
import { bootstrapService, PG, Roles, BusinessError, camel, reqInt, reqEnum, reqUuid, env, envBool, CURRENT_PERIOD, rawToken, AuthUser, CurrentUser } from '@sga/common';
import { NativeEngine, RunParams } from './native-engine';
import { Sampler, Point } from './sampler';
import { chaos, chaosTargets, dockerAvailable, ACTIONS, ChaosAction } from './docker';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const db = require('@sga/database');

const NAME = 'stress-lab';
const PROFILES = ['load', 'stress', 'spike', 'soak', 'recovery'] as const;
const OPERATIONS = ['enrollment', 'gym', 'welfare', 'grades', 'mixed', 'read'] as const;
const ARCHS = ['current', 'monolith', 'microservices'] as const;
const VU_PRESETS = [10, 50, 100, 250, 500, 1000];

const TARGET_URL = () => env('LAB_TARGET_URL', 'http://localhost:8080'); // entrada pública (NGINX en Docker)
const AUTH_URL = () => env('LAB_AUTH_URL', env('LAB_TARGET_URL', 'http://localhost:8080'));
const GATEWAY_URL = () => env('LAB_GATEWAY_URL', 'http://localhost:8080');
const METRIC_TARGETS = (): Record<string, string> =>
  Object.fromEntries(env('LAB_METRIC_TARGETS', 'legacy=http://localhost:4000,enrollment-1=http://localhost:3004,enrollment-2=http://localhost:3014,gym=http://localhost:3009,auth=http://localhost:3001')
    .split(',').map((x) => x.split('=') as [string, string]));

function k6Binary(): string | null {
  const bin = process.env.K6_BIN || 'k6';
  try {
    execFileSync(bin, ['version'], { stdio: 'ignore' });
    return bin;
  } catch {
    return null;
  }
}

interface ComparisonStep {
  vus: number;
  architecture: (typeof ARCHS)[number];
  status: 'EJECUTANDO' | 'COMPLETADA' | 'FALLIDA' | 'DETENIDA';
  runId?: string;
  error?: string;
}

interface ComparisonQueue {
  id: string;
  status: 'EJECUTANDO' | 'COMPLETADA' | 'FALLIDA';
  steps: ComparisonStep[];
}

interface ActiveRun {
  id: string;
  params: any;
  startedAt: number;
  engine: 'k6' | 'native';
  native?: NativeEngine;
  child?: ChildProcess;
  sampler: Sampler;
  k6Vus: number;
  log: string[];
  stopRequested: boolean;
  phase: string;
}

@Injectable()
class LabService {
  active: ActiveRun | null = null;
  private starting = false;
  compareQueue: ComparisonQueue | null = null;

  constructor(@Inject(PG) private readonly pool: Pool) {}

  /** Estudiantes reales para la prueba. Para matrícula se usa 1.er semestre (sin prerrequisitos) para generar competencia por cupos. */
  async pickUsers(n: number, operation: string): Promise<string[]> {
    const legacy = db.pool(db.DATABASES.legacy, 1);
    try {
      const order = operation === 'enrollment' ? 'semester, id' : 'id';
      const r = await legacy.query(`SELECT lower(code) AS u FROM students WHERE status = 'ACTIVO' ORDER BY ${order} LIMIT $1`, [n]);
      return r.rows.map((x: any) => x.u);
    } finally {
      await legacy.end();
    }
  }

  async integrity() {
    const legacy = db.pool(db.DATABASES.legacy, 1);
    const enr = db.pool(db.DATABASES.enrollment, 1);
    const period = CURRENT_PERIOD();
    try {
      const l = (await legacy.query(`SELECT
          (SELECT count(*) FROM enrollments WHERE period=$1 AND status='CONFIRMADA')::int AS confirmed,
          (SELECT count(*) FROM (SELECT 1 FROM enrollments WHERE period=$1 AND status='CONFIRMADA' GROUP BY student_id, subject_id HAVING count(*)>1) d)::int AS duplicates,
          (SELECT count(*) FROM (SELECT s.id FROM sections s JOIN enrollments e ON e.section_id=s.id AND e.status='CONFIRMADA' WHERE s.period=$1 GROUP BY s.id, s.capacity HAVING count(*) > s.capacity) o)::int AS overbooked_sections,
          (SELECT COALESCE(sum(n - capacity),0) FROM (SELECT s.capacity, count(*) n FROM sections s JOIN enrollments e ON e.section_id=s.id AND e.status='CONFIRMADA' WHERE s.period=$1 GROUP BY s.id, s.capacity HAVING count(*) > s.capacity) o)::int AS oversold_seats`, [period])).rows[0];
      const n = (await enr.query(`SELECT
          (SELECT count(*) FROM enrollments WHERE period=$1 AND status='CONFIRMADA')::int AS confirmed,
          (SELECT count(*) FROM (SELECT 1 FROM enrollments WHERE period=$1 AND status='CONFIRMADA' GROUP BY student_id, subject_id HAVING count(*)>1) d)::int AS duplicates,
          (SELECT count(*) FROM sections WHERE period=$1 AND taken > capacity)::int AS overbooked_sections,
          (SELECT count(*) FROM sections s WHERE period=$1 AND taken <> (SELECT count(*) FROM enrollments e WHERE e.section_id=s.id AND e.status='CONFIRMADA'))::int AS counter_mismatches`, [period])).rows[0];
      return { period, legacy: camel(l), nuevo: camel(n) };
    } finally {
      await Promise.all([legacy.end(), enr.end()]);
    }
  }

  async preset(arch: string, token: string) {
    if (arch === 'current') return;
    const r = await fetch(`${GATEWAY_URL()}/api/admin/preset/${arch === 'monolith' ? 'monolith' : 'microservices'}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` },
    });
    if (!r.ok) throw new BusinessError(409, 'PRESET_RECHAZADO', `El gateway no aceptó la arquitectura ${arch}: ${await r.text()}`);
  }

  async restore(token: string) {
    const response = await fetch(GATEWAY_URL() + '/api/admin/preset/restore', {
      method: 'POST', headers: { authorization: 'Bearer ' + token },
    });
    if (!response.ok) throw new Error('El gateway no pudo restaurar las rutas anteriores (HTTP ' + response.status + ').');
  }

  validate(body: any) {
    const vus = reqInt(body?.vus, 'vus', 1, Number(process.env.LAB_MAX_VUS || 2000));
    return {
      vus,
      durationS: reqInt(body?.durationS ?? 60, 'durationS', 10, 3600),
      rampS: reqInt(body?.rampS ?? 20, 'rampS', 0, 600),
      profile: reqEnum(body?.profile ?? 'load', 'profile', PROFILES),
      operation: reqEnum(body?.operation ?? 'enrollment', 'operation', OPERATIONS),
      architecture: reqEnum(body?.architecture ?? 'current', 'architecture', ARCHS),
      engine: reqEnum(body?.engine ?? 'auto', 'engine', ['auto', 'k6', 'native'] as const),
      resetData: body?.resetData !== false,
      chaosTarget: body?.chaosTarget ? String(body.chaosTarget) : null,
      label: body?.label ? String(body.label).slice(0, 80) : null,
    };
  }

  async start(body: any, user: AuthUser, token: string, comparisonId?: string): Promise<{ id: string }> {
    const comparison = this.compareQueue;
    const reserved = comparison?.status === 'EJECUTANDO' && comparison.id !== comparisonId;
    if (this.active || this.starting || reserved) {
      throw new BusinessError(409, 'PRUEBA_EN_CURSO', 'Ya hay una prueba o comparación en ejecución');
    }
    const p = this.validate(body);
    if ((p.architecture !== 'current' || p.resetData) && !envBool('LAB_MODE', false)) {
      throw new BusinessError(403, 'SOLO_LABORATORIO', 'Cambiar de arquitectura o reiniciar datos requiere LAB_MODE=true (entorno aislado)');
    }
    const k6 = p.engine !== 'native' && Boolean(k6Binary());
    if (p.engine === 'k6' && !k6) {
      throw new BusinessError(422, 'K6_NO_DISPONIBLE', 'k6 no está instalado en este equipo; use el motor nativo');
    }

    const engine = k6 ? 'k6' : 'native';
    const id = randomUUID();
    const params = { ...p, engine, comparisonId, environment: env('LAB_ENVIRONMENT', 'Laboratorio SGA') };

    this.starting = true;
    try {
      await this.pool.query(
        "INSERT INTO test_runs (id, scenario, params, architecture, status, requested_by) VALUES ($1,$2,$3,$4,'EJECUTANDO',$5)",
        [id, p.profile + '/' + p.operation, JSON.stringify(params), p.architecture, user.username],
      );
      const sampler = new Sampler(GATEWAY_URL(), METRIC_TARGETS(), this.pool);
      this.active = { id, params, startedAt: Date.now(), engine, sampler, k6Vus: 0, log: [], stopRequested: false, phase: 'preparando' };
      void this.execute(this.active, token).catch((e) => console.error('[lab]', e));
      return { id };
    } finally {
      this.starting = false;
    }
  }

  private async execute(run: ActiveRun, token: string) {
    const p = run.params;
    let status = 'COMPLETADA';
    let error: string | null = null;
    let summary: any = null;
    let switchedRoutes = false;
    const timer = setInterval(() => {
      const t = (Date.now() - run.startedAt) / 1000;
      const vus = run.native ? run.native.vus : run.k6Vus;
      void run.sampler.tick(t, vus);
    }, 2000);
    try {
      await this.preset(p.architecture, token);
      switchedRoutes = p.architecture !== 'current';
      if (p.resetData) {
        run.phase = 'reiniciando datos de matrícula';
        await db.resetEnrollmentPeriod(CURRENT_PERIOD());
      }
      run.phase = 'iniciando sesiones';
      const users = await this.pickUsers(p.vus, p.operation);
      if (p.profile === 'recovery' && p.chaosTarget && dockerAvailable()) this.scheduleChaos(run, p);
      if (run.engine === 'native') {
        const params: RunParams = { baseUrl: TARGET_URL(), authUrl: AUTH_URL(), users, vus: p.vus, durationS: p.durationS, rampS: p.rampS, profile: p.profile, operation: p.operation, password: env('LAB_PASSWORD', 'Uleam2027!') };
        run.native = new NativeEngine(params);
        run.phase = 'ejecutando';
        await run.native.run();
        summary = run.native.summary();
      } else {
        summary = await this.runK6(run, users);
      }
      if (run.stopRequested) status = 'DETENIDA';
      if (summary?.setup && summary.setup.logins === 0) {
        status = 'FALLIDA';
        error = `Ningún usuario pudo iniciar sesión (${summary.setup.failed} intentos): revise que Autenticación acepte escrituras en la arquitectura elegida`;
      }
    } catch (e: any) {
      status = 'FALLIDA';
      error = e.message;
    } finally {
      clearInterval(timer);
      await run.sampler.tick((Date.now() - run.startedAt) / 1000, 0).catch(() => undefined);
      if (switchedRoutes) {
        try {
          await this.restore(token);
        } catch (restoreError: any) {
          status = 'FALLIDA';
          error = [error, restoreError.message].filter(Boolean).join(' · ');
        }
      }
      const verification = await this.integrity().catch((e) => ({ error: e.message }));
      if ('error' in verification && status === 'COMPLETADA') {
        status = 'FALLIDA';
        error = 'No se pudo verificar la integridad en PostgreSQL.';
      }
      try {
        await this.pool.query(
          'UPDATE test_runs SET status=$2, finished_at=now(), summary=$3, timeseries=$4, verification=$5, log_tail=$6, error=$7 WHERE id=$1',
          [run.id, status, JSON.stringify(summary), JSON.stringify(run.sampler.points), JSON.stringify(verification), run.log.slice(-60).join('\n'), error],
        );
      } finally {
        this.active = null;
      }
    }
  }

  private scheduleChaos(run: ActiveRun, p: any) {
    const total = p.rampS + p.durationS;
    setTimeout(() => {
      if (this.active?.id !== run.id) return;
      run.log.push(`[caos] deteniendo ${p.chaosTarget}`);
      void chaos(p.chaosTarget, 'stop').then(() => this.logChaos(p.chaosTarget, 'stop', 'lab-recovery')).catch((e) => run.log.push(`[caos] ${e.message}`));
    }, (total / 3) * 1000);
    setTimeout(() => {
      if (this.active?.id !== run.id) return;
      run.log.push(`[caos] reiniciando ${p.chaosTarget}`);
      void chaos(p.chaosTarget, 'start').then(() => this.logChaos(p.chaosTarget, 'start', 'lab-recovery')).catch((e) => run.log.push(`[caos] ${e.message}`));
    }, ((2 * total) / 3) * 1000);
  }

  async logChaos(target: string, action: string, actor: string, details?: unknown) {
    await this.pool.query('INSERT INTO chaos_events (target, action, actor, result, details) VALUES ($1,$2,$3,$4,$5)', [target, action, actor, 'OK', details ? JSON.stringify(details) : null]);
  }

  private runK6(run: ActiveRun, users: string[]): Promise<any> {
    const p = run.params;
    const dir = mkdtempSync(join(tmpdir(), 'sga-k6-'));
    const usersFile = join(dir, 'users.json');
    const summaryFile = join(dir, 'summary.json');
    writeFileSync(usersFile, JSON.stringify(users));
    const script = join(__dirname, '..', 'k6', 'sga.js');
    const args = ['run', '--no-color', '--summary-export', summaryFile, '--summary-trend-stats', 'avg,min,med,max,p(90),p(95),p(99)'];
    if (process.env.K6_PROMETHEUS_RW_SERVER_URL) args.push('-o', 'experimental-prometheus-rw');
    args.push(script);
    run.phase = 'ejecutando (k6)';
    return new Promise((resolve, reject) => {
      // Sin shell: argumentos en arreglo y variables validadas; no hay forma de inyectar comandos
      const child = spawn(k6Binary()!, args, {
        env: {
          ...process.env, BASE_URL: TARGET_URL(), AUTH_URL: AUTH_URL(), USERS_FILE: usersFile, VUS: String(p.vus), DURATION: `${p.durationS}s`,
          RAMP: `${p.rampS}s`, PROFILE: p.profile === 'recovery' ? 'load' : p.profile, OPERATION: p.operation, PASSWORD: env('LAB_PASSWORD', 'Uleam2027!'),
          K6_PROMETHEUS_RW_TREND_STATS: 'p(50),p(95),p(99),avg', K6_PROMETHEUS_RW_PUSH_INTERVAL: '5s',
        },
      });
      run.child = child;
      const onData = (b: Buffer) => {
        for (const line of b.toString().split(/\r?\n|\r/)) {
          const m = /(\d+)\/(\d+) VUs/.exec(line);
          if (m) run.k6Vus = Number(m[1]);
          if (line.trim()) run.log.push(line.trim().slice(0, 300));
          if (run.log.length > 400) run.log.splice(0, 200);
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', reject);
      child.on('close', () => {
        if (!existsSync(summaryFile)) return reject(new Error('k6 terminó sin resumen; revise el registro'));
        const s = JSON.parse(readFileSync(summaryFile, 'utf8')).metrics;
        const d = s.http_req_duration ?? {};
        const c = (k: string) => s[k]?.count ?? 0;
        const reqs = c('http_reqs');
        resolve({
          engine: 'k6', vusMax: p.vus, requests: reqs, rps: round(s.http_reqs?.rate ?? 0),
          latencyMs: { avg: round(d.avg), min: round(d.min), p50: round(d.med), p90: round(d['p(90)']), p95: round(d['p(95)']), p99: round(d['p(99)']), max: round(d.max) },
          outcomes: { ok: c('sga_ok'), replay: c('sga_replay'), business: c('sga_business_rejected'), rateLimited: c('sga_rate_limited'), technical: c('sga_technical_error') },
          errorRate: round((100 * c('sga_technical_error')) / Math.max(reqs, 1)),
          checks: s.checks ?? null,
        });
      });
    });
  }

  stop() {
    if (!this.active) throw new BusinessError(404, 'SIN_PRUEBA', 'No hay prueba en ejecución');
    this.active.stopRequested = true;
    this.active.native?.stop();
    this.active.child?.kill('SIGINT');
    return { ok: true };
  }

  live() {
    const a = this.active;
    if (!a) return { running: false };
    const pts = a.sampler.points;
    return {
      running: true, id: a.id, params: a.params, phase: a.phase, engine: a.engine, elapsedSeconds: Math.round((Date.now() - a.startedAt) / 1000),
      vus: a.native ? a.native.vus : a.k6Vus, partial: a.native ? a.native.summary() : null, points: pts.slice(-120), log: a.log.slice(-15),
    };
  }

  /** Conserva las corridas de un mismo experimento bajo el mismo identificador. */
  async compare(body: any, user: AuthUser, token: string) {
    if (!envBool('LAB_MODE', false)) {
      throw new BusinessError(403, 'SOLO_LABORATORIO', 'La comparación requiere LAB_MODE=true');
    }
    if (this.compareQueue?.status === 'EJECUTANDO' || this.active || this.starting) {
      throw new BusinessError(409, 'PRUEBA_EN_CURSO', 'Ya hay pruebas en ejecución');
    }
    const requestedLoads: unknown[] = Array.isArray(body?.loads) ? body.loads : [500, 1000];
    const requestedArchs: unknown[] = Array.isArray(body?.architectures) ? body.architectures : ['monolith', 'current', 'microservices'];
    const loads = [...new Set(requestedLoads.map((v) => reqInt(v, 'loads', 1, Number(process.env.LAB_MAX_VUS || 2000))))];
    const architectures = [...new Set(requestedArchs.map((v) => reqEnum(v, 'architectures', ARCHS)))];
    if (!loads.length || !architectures.length) {
      throw new BusinessError(422, 'COMPARACION_VACIA', 'Seleccione al menos una carga y una arquitectura');
    }

    const engineChoice = reqEnum(body?.engine ?? 'auto', 'engine', ['auto', 'k6', 'native'] as const);
    const engine = engineChoice === 'auto' ? (k6Binary() ? 'k6' : 'native') : engineChoice;
    const plan = this.validate({
      ...body, engine, vus: loads[0], architecture: architectures[0], profile: 'load',
      durationS: reqInt(body?.durationS ?? 60, 'durationS', 10, 900), resetData: true,
    });
    const queue: ComparisonQueue = { id: randomUUID(), status: 'EJECUTANDO', steps: [] };
    this.compareQueue = queue;

    void (async () => {
      const steps = loads.flatMap((vus) => architectures.map((architecture) => ({ vus, architecture })));
      for (const [index, config] of steps.entries()) {
        const step: ComparisonStep = { ...config, status: 'EJECUTANDO' };
        queue.steps.push(step);
        try {
          const { id } = await this.start({ ...plan, ...config, label: 'comparacion ' + queue.id }, user, token, queue.id);
          step.runId = id;
          while (this.active?.id === id) await new Promise((resolve) => setTimeout(resolve, 1000));
          const result = await this.pool.query('SELECT status, error FROM test_runs WHERE id = $1', [id]);
          const run = result.rows[0];
          if (run?.status === 'COMPLETADA' || run?.status === 'DETENIDA') {
            step.status = run.status;
          } else {
            step.status = 'FALLIDA';
            step.error = run?.error ?? 'No se pudo confirmar el resultado de la corrida.';
          }
        } catch (error: any) {
          step.status = 'FALLIDA';
          step.error = error.message;
        }
        if (step.status !== 'COMPLETADA') break;
        if (index < steps.length - 1) await new Promise((resolve) => setTimeout(resolve, 5000));
      }
      queue.status = queue.steps.every((step) => step.status === 'COMPLETADA') ? 'COMPLETADA' : 'FALLIDA';
    })().catch((error) => {
      queue.status = 'FALLIDA';
      console.error('[lab comparison]', error);
    });
    return { comparisonId: queue.id };
  }
}

const round = (n: number | undefined) => (n === undefined || n === null ? null : Math.round(n * 10) / 10);

function toCsv(run: any): string {
  const lines = ['seccion,clave,valor'];
  const flat = (prefix: string, o: any) => {
    for (const [k, v] of Object.entries(o ?? {})) {
      if (v && typeof v === 'object' && !Array.isArray(v)) flat(`${prefix}${k}.`, v);
      else lines.push(`resumen,${prefix}${k},${JSON.stringify(v ?? '')}`);
    }
  };
  flat('', { id: run.id, escenario: run.scenario, arquitectura: run.architecture, estado: run.status, inicio: run.startedAt, fin: run.finishedAt, parametros: run.params });
  flat('', run.summary);
  flat('verificacion.', run.verification);
  lines.push('', 't_segundos,vus,solicitudes_por_s,p50_ms,p95_ms,p99_ms,errores_5xx,respuestas_4xx,limitadas_429,conexiones_bd');
  for (const p of (run.timeseries ?? []) as Point[]) {
    lines.push([p.t, p.vus, p.rps, p.p50, p.p95, p.p99, p.errors5xx, p.status4xx, p.rateLimited, p.dbConnections].map((x) => (x ?? '')).join(','));
  }
  return lines.join('\n');
}

@ApiTags('Stress Lab')
@ApiBearerAuth()
@Roles('infra_admin')
@Controller('lab')
class LabController {
  constructor(private readonly svc: LabService, @Inject(PG) private readonly pool: Pool) {}

  @Get('config')
  config() {
    return {
      engines: { k6: Boolean(k6Binary()), native: true }, chaos: dockerAvailable(), labMode: envBool('LAB_MODE', false),
      vuPresets: VU_PRESETS, profiles: PROFILES, operations: OPERATIONS, architectures: ARCHS, metricTargets: Object.keys(METRIC_TARGETS()),
      target: TARGET_URL(), maxVus: Number(process.env.LAB_MAX_VUS || 2000),
    };
  }

  @Post('tests')
  start(@Body() body: any, @CurrentUser() u: AuthUser, @Req() req: any) {
    return this.svc.start(body, u, rawToken(req));
  }

  @Get('live')
  live() {
    return this.svc.live();
  }

  @Post('tests/stop')
  @HttpCode(200)
  stop() {
    return this.svc.stop();
  }

  @Get('tests')
  async list(@Query('comparisonId') comparisonId?: string) {
    const id = comparisonId === undefined ? null : reqUuid(comparisonId, 'comparisonId');
    const r = await this.pool.query(
      "SELECT id, scenario, params, architecture, status, requested_by, started_at, finished_at, summary, verification, error " +
      "FROM test_runs WHERE ($1::text IS NULL OR params->>'comparisonId' = $1) ORDER BY started_at DESC LIMIT 100", [id],
    );
    return { items: r.rows.map(camel) };
  }

  @Get('tests/:id')
  async get(@Param('id') id: string) {
    const r = await this.pool.query('SELECT * FROM test_runs WHERE id = $1', [id]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Prueba no existe');
    return camel(r.rows[0]);
  }

  @Get('tests/:id/export')
  async export(@Param('id') id: string, @Query('format') format: string, @Res() res: Response) {
    const r = await this.pool.query('SELECT * FROM test_runs WHERE id = $1', [id]);
    if (!r.rowCount) throw new BusinessError(404, 'NO_ENCONTRADO', 'Prueba no existe');
    const run = camel(r.rows[0]);
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="sga-prueba-${id.slice(0, 8)}.csv"`);
      return res.send(toCsv(run));
    }
    res.setHeader('Content-Disposition', `attachment; filename="sga-prueba-${id.slice(0, 8)}.json"`);
    return res.json(run);
  }

  @Post('compare')
  compare(@Body() body: any, @CurrentUser() u: AuthUser, @Req() req: any) {
    return this.svc.compare(body, u, rawToken(req));
  }

  @Get('compare/status')
  compareStatus() {
    return this.svc.compareQueue ?? { status: 'SIN_COMPARACION' };
  }

  @Get('integrity')
  integrity() {
    return this.svc.integrity();
  }

  @Post('reset')
  @HttpCode(200)
  async reset() {
    if (!envBool('LAB_MODE', false)) throw new BusinessError(403, 'SOLO_LABORATORIO', 'Requiere LAB_MODE=true');
    return db.resetEnrollmentPeriod(CURRENT_PERIOD());
  }

  @Get('chaos/targets')
  async targets() {
    if (!dockerAvailable()) return { available: false, items: [], note: 'Docker no está disponible para el Stress Lab (modo local sin contenedores)' };
    return { available: true, items: await chaosTargets() };
  }

  @Post('chaos')
  @HttpCode(200)
  async chaos(@Body() body: any, @CurrentUser() u: AuthUser) {
    if (!dockerAvailable()) throw new BusinessError(422, 'CAOS_NO_DISPONIBLE', 'La simulación de fallos requiere Docker');
    const action = reqEnum(body?.action, 'action', ACTIONS) as ChaosAction;
    try {
      const r = await chaos(String(body?.target ?? ''), action, { cpus: body?.cpus, memoryMb: body?.memoryMb });
      await this.svc.logChaos(r.target, action, u.username, { cpus: body?.cpus, memoryMb: body?.memoryMb });
      return r;
    } catch (e: any) {
      throw new BusinessError(e.status ?? 500, 'CAOS_FALLIDO', e.message);
    }
  }

  @Get('chaos/events')
  async events() {
    return { items: (await this.pool.query('SELECT * FROM chaos_events ORDER BY id DESC LIMIT 100')).rows.map(camel) };
  }

  /** Escalar Matrículas: inicia o detiene las instancias 2 y 3 (contenedores existentes en compose). */
  @Post('scale/enrollment')
  @HttpCode(200)
  async scale(@Body() body: any, @CurrentUser() u: AuthUser) {
    if (!dockerAvailable()) throw new BusinessError(422, 'CAOS_NO_DISPONIBLE', 'Escalar requiere Docker');
    const n = reqInt(body?.instances, 'instances', 1, 3);
    const out = [];
    for (const i of [2, 3]) out.push(await chaos(`sga-enrollment-${i}`, i <= n ? 'start' : 'stop'));
    await this.svc.logChaos('enrollment', `scale:${n}`, u.username);
    return { instances: n, actions: out };
  }

  /** Foto actual para el panel de monitoreo. */
  @Get('snapshot')
  async snapshot() {
    const s = new Sampler(GATEWAY_URL(), METRIC_TARGETS(), this.pool);
    await s.tick(0, 0);
    await new Promise((r) => setTimeout(r, 1000));
    const p = await s.tick(1, 0);
    return { at: new Date().toISOString(), point: p, integrity: await this.svc.integrity().catch(() => null) };
  }
}

@Module({ controllers: [LabController], providers: [LabService] })
class LabModule {}

void bootstrapService(LabModule, {
  name: NAME,
  title: 'Stress Lab',
  database: 'sga_lab',
  schemaFile: require.resolve('@sga/database/schemas/lab.sql'),
  port: 3100,
});
