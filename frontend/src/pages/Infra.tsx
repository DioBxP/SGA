import { useCallback, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, Play, Square, RotateCcw, ShieldCheck, ArrowRightLeft, GitBranch, Server, Database, Layers, Users, Send, Timer, AlertOctagon, Gauge, Cable } from 'lucide-react';
import { api } from '@/lib/api';
import { downloadLabResult } from '@/lib/lab-results';
import { Alert, Badge, Button, Card, ErrorAlert, Field, PageHeader, Spinner, Stat, Table, inputCls, useLoad, usePoll } from '@/components/ui';
import { DOMAIN_LABEL, fmtDateTime, fmtNum, cn } from '@/lib/utils';

const ARCH_LABEL: Record<string, string> = { monolith: 'Monolito', current: 'Híbrida', microservices: 'Microservicios' };
const PHASE_NAMES: Record<number, string> = { 2: 'Fase 2 · baja criticidad', 3: 'Fase 3 · datos maestros', 4: 'Fase 4 · notas y acceso', 5: 'Fase 5 · matrícula' };

// ------------------------------------------------------------------------------------- Arquitectura en vivo
export function ArchitecturePage() {
  const [focus, setFocus] = useState('students');
  const routes = useLoad(() => api.get('/admin/routes'));
  const health = useLoad(() => api.get('/admin/health'));
  const refresh = useCallback(() => { void routes.reload(); void health.reload(); }, [routes.reload, health.reload]);
  usePoll(refresh, 4000);
  const header = <PageHeader title="Arquitectura en vivo" subtitle="Cada solicitud entra por NGINX y el API Gateway decide, por dominio, si la atiende el monolito o el servicio nuevo. Se actualiza cada 4 segundos." />;
  if (!routes.data || !health.data) {
    return (
      <>
        {header}
        <ErrorAlert error={routes.error || health.error} />
        {(routes.loading || health.loading) && <Spinner label="Consultando el estado de la infraestructura" />}
      </>
    );
  }
  const hs = new Map<string, any>((health.data.services ?? []).map((s: any) => [s.domain, s]));
  const items = routes.data?.items ?? [];
  const legacyDomains = items.filter((r: any) => r.target === 'legacy');
  const status = (d: string) => {
    const inst = hs.get(d)?.instances ?? [];
    const up = inst.filter((i: any) => i.status === 'UP').length;
    return { up, total: inst.length };
  };
  const legacyUp = health.data?.legacy?.status === 'UP';
  const selected = items.find((r: any) => r.domain === focus);
  const pool = status(focus);
  const viaLegacy = selected?.target === 'legacy';
  const available = viaLegacy ? legacyUp : pool.up > 0;
  const unknown = Boolean(routes.error || health.error || (viaLegacy ? !health.data.legacy : !pool.total));
  const readiness = !pool.total ? 'Sin lectura' : !pool.up ? 'DOWN' : pool.up < pool.total ? 'Parcial' : 'UP';
  return (
    <>
      {header}
      <ErrorAlert error={routes.error || health.error} />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <Stat icon={GitBranch} label="Dominios migrados" value={`${items.filter((r: any) => r.target === 'new').length} / ${items.length}`} />
        <Stat icon={Server} label="Monolito" value={legacyUp ? 'Operativo' : 'Detenido'} tone={legacyUp ? 'good' : 'bad'} hint={`${health.data?.legacy?.ms ?? '—'} ms`} />
        <Stat icon={Database} label="Redis" value={health.data?.redis ?? '—'} tone={health.data?.redis === 'UP' ? 'good' : 'bad'} />
        <Stat icon={Layers} label="Instancias de Matrículas activas" value={`${status('enrollment').up} / ${status('enrollment').total}`} />
      </div>
      <Card title="¿Qué ruta recibe la solicitud?">
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <label htmlFor="route-focus" className="text-sm font-semibold">Dominio</label>
          <select id="route-focus" className="rounded-lg border bg-white px-3 py-2" value={focus} onChange={e => setFocus(e.target.value)}>
            {items.map((r: any) => <option key={r.domain} value={r.domain}>{r.label}</option>)}
          </select>
          <a className="text-sm underline" href="/Patrones_SGA.html" target="_blank" rel="noreferrer">Comparar los cuatro patrones</a>
        </div>
        <div aria-live="polite" className="mb-5 text-sm">
          {!selected || unknown ? <p>Sin lectura actual de la ruta. Revise el estado de los servicios.</p> : <>
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="rounded-lg bg-slate-100 p-3">API Gateway → <b>{selected.label}</b></div>
              <div className={cn('rounded-lg border p-3', viaLegacy ? 'border-blue-500' : 'border-dashed')}>
                Monolito · {legacyUp ? 'UP' : 'DOWN'}<br />{viaLegacy ? 'Recibe la solicitud' : 'Fuera de la ruta'}
              </div>
              <div className={cn('rounded-lg border p-3', viaLegacy ? 'border-dashed' : 'border-blue-500', pool.total && !pool.up ? 'bg-red-50 text-red-900' : 'bg-slate-50')}>
                Servicio · {readiness} ({pool.up}/{pool.total})<br />{viaLegacy ? 'Fuera de la ruta' : 'Recibe la solicitud'}
              </div>
            </div>
            <p className="mt-2">{!available
              ? 'Destino sin instancias disponibles. El gateway conserva la ruta y la consulta puede fallar.'
              : viaLegacy ? 'El monolito atiende este dominio aunque el servicio nuevo esté detenido.'
              : 'La ruta nueva tiene capacidad disponible. Compruebe la operación y sus dependencias en el portal.'}</p>
            {focus === 'students' && <p>Compruebe carrera, semestre y código en Mi panel después de recargar. El saludo puede venir de la sesión.</p>}
          </>}
        </div>
      </Card>
      <Card title="Diagrama del sistema">
        <div className="overflow-x-auto">
          <div className="min-w-[760px]">
            <div className="flex flex-col items-center gap-2">
              <Box tone="slate">Estudiantes, docentes y personal (500 a 1000 concurrentes)</Box>
              <Arrow />
              <Box tone="slate">NGINX · frontend React · rate limit por IP</Box>
              <Arrow />
              <Box tone="blue" className="w-[520px]"><b>API Gateway</b> · tabla de rutas Strangler Fig · rate limit por usuario · balanceo</Box>
            </div>
            <div className="mt-4 grid grid-cols-5 gap-4">
              <div className={cn('col-span-2 rounded-xl border-2 p-4', legacyUp ? 'border-amber-300 bg-amber-50/50' : 'border-red-300 bg-red-50')}>
                <div className="flex items-center justify-between"><b className="text-amber-900">Monolito SGA Legacy</b><Dot ok={legacyUp} /></div>
                <p className="text-xs text-amber-800">Base de datos compartida · un proceso</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {legacyDomains.map((r: any) => <Badge key={r.domain} tone="amber">{r.label}</Badge>)}
                  {!legacyDomains.length && <span className="text-xs text-amber-800">Sin dominios: listo para retirar</span>}
                </div>
                <div className="mt-4 rounded-lg border border-amber-200 bg-white px-3 py-2 text-center text-xs">PostgreSQL · sga_legacy</div>
              </div>
              <div className="col-span-3 rounded-xl border-2 border-emerald-300 bg-emerald-50/40 p-4">
                <b className="text-emerald-900">Servicios nuevos (NestJS) · una base por servicio</b>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {items.map((r: any) => {
                    const s = status(r.domain);
                    const migrated = r.target === 'new';
                    const allDown = s.up === 0;
                    return (
                      <div key={r.domain} className={cn('flex items-center justify-between rounded-lg border px-3 py-2 text-sm', migrated ? 'border-emerald-400 bg-white' : 'border-dashed border-slate-300 bg-white/60 text-slate-500')}>
                        <span>{r.label}{r.domain === 'enrollment' ? ` ×${s.total}` : ''}</span>
                        <span className="flex items-center gap-1.5 text-xs">
                          {migrated ? <Badge tone="green">migrado</Badge> : <Badge>pendiente</Badge>}
                          <Dot ok={!allDown} warn={s.up > 0 && s.up < s.total} />
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-4 text-center text-sm">
              <Box tone="slate">Redis · sesiones, candado de matrícula, rate limit <Dot ok={health.data?.redis === 'UP'} /></Box>
              <Box tone="slate">RabbitMQ · eventos entre servicios (outbox)</Box>
              <Box tone="slate">Prometheus + Grafana + Stress Lab (k6)</Box>
            </div>
          </div>
        </div>
      </Card>
      <Card title="Línea temporal de sustitución" className="mt-6" subtitle="Cada dominio pasa al servicio nuevo solo cuando sus dependencias ya migraron.">
        <ol className="grid gap-3 md:grid-cols-4">
          {[2, 3, 4, 5].map((ph) => (
            <li key={ph} className="rounded-xl border border-slate-200 p-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{PHASE_NAMES[ph]}</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {items.filter((r: any) => r.phase === ph).map((r: any) => <Badge key={r.domain} tone={r.target === 'new' ? 'green' : 'slate'}>{r.label}</Badge>)}
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </>
  );
}
const Box = ({ children, tone, className }: any) => (
  <div className={cn('rounded-xl border px-4 py-2.5 text-center text-sm', tone === 'blue' ? 'border-uleam-300 bg-uleam-50 text-uleam-900' : 'border-slate-200 bg-white', className)}>{children}</div>
);
const Arrow = () => <div className="h-4 w-px bg-slate-300" />;
const Dot = ({ ok, warn }: { ok?: boolean; warn?: boolean }) => (
  <span className={cn('inline-block h-2.5 w-2.5 rounded-full', !ok ? 'bg-red-500' : warn ? 'bg-amber-500' : 'bg-emerald-500')} title={!ok ? 'detenido' : warn ? 'degradado' : 'operativo'} />
);

// ------------------------------------------------------------------------------------- Migración
export function MigrationPage() {
  const routes = useLoad(() => api.get('/admin/routes'));
  const [busy, setBusy] = useState<string | null>(null);
  const [out, setOut] = useState<any>(null);
  const act = async (domain: string, action: 'migrate' | 'rollback' | 'verify') => {
    setBusy(`${domain}:${action}`);
    setOut(null);
    try {
      setOut({ ok: true, action, data: await api.post(`/admin/routes/${domain}/${action}`) });
    } catch (e) {
      setOut({ ok: false, error: e });
    } finally {
      setBusy(null);
      await routes.reload();
    }
  };
  return (
    <>
      <PageHeader title="Migración progresiva (Strangler Fig)" subtitle="Migrar = el monolito deja de escribir ese dominio, se copian los datos, se verifica conteo y huella, y recién entonces el gateway cambia la ruta. Revertir hace el camino inverso sin perder lo escrito." />
      {out?.ok && out.action !== 'verify' && (
        <Alert tone="success" title={`${DOMAIN_LABEL[out.data.domain]} ahora responde desde: ${out.data.target === 'new' ? 'servicio nuevo' : 'monolito'} (${out.data.ms} ms)`}>
          Filas copiadas: {Object.entries(out.data.report?.tables ?? {}).map(([t, n]) => `${t} ${n}`).join(' · ')}
          {out.data.report?.inheritedDuplicatesCancelled ? ` · duplicados heredados anulados: ${out.data.report.inheritedDuplicatesCancelled}` : ''}
          {out.data.report?.inheritedOverbookedSections ? ` · paralelos con sobrecupo heredado: ${out.data.report.inheritedOverbookedSections}` : ''}
        </Alert>
      )}
      {out?.ok && out.action === 'verify' && <VerifyResult v={out.data} />}
      {out && !out.ok && <ErrorAlert error={out.error} />}
      <Card className="mt-4">
        {routes.loading && !routes.data ? <Spinner /> : (
          <Table head={['Fase', 'Dominio', 'Depende de', 'Responde', 'Monolito', 'Último cambio', 'Acciones']}>
            {routes.data?.items?.map((r: any) => (
              <tr key={r.domain}>
                <td className="px-3 py-2">{r.phase}</td>
                <td className="px-3 py-2 font-medium">{r.label}</td>
                <td className="px-3 py-2 text-xs text-slate-500">{r.deps.map((d: string) => DOMAIN_LABEL[d]).join(', ') || '—'}</td>
                <td className="px-3 py-2">{r.target === 'new' ? <Badge tone="green">servicio nuevo</Badge> : <Badge tone="amber">monolito</Badge>}</td>
                <td className="px-3 py-2">{r.legacyReadOnly ? <Badge>solo lectura</Badge> : <Badge tone="blue">escribe</Badge>}</td>
                <td className="px-3 py-2 text-xs">{fmtDateTime(r.updatedAt)} · {r.updatedBy}</td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    {r.target === 'legacy'
                      ? <Button loading={busy === `${r.domain}:migrate`} disabled={!!busy} onClick={() => act(r.domain, 'migrate')}><ArrowRightLeft className="h-3.5 w-3.5" />Migrar</Button>
                      : <Button variant="secondary" loading={busy === `${r.domain}:rollback`} disabled={!!busy} onClick={() => act(r.domain, 'rollback')}><RotateCcw className="h-3.5 w-3.5" />Revertir</Button>}
                    <Button variant="ghost" loading={busy === `${r.domain}:verify`} disabled={!!busy} onClick={() => act(r.domain, 'verify')}><ShieldCheck className="h-3.5 w-3.5" />Verificar</Button>
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
function VerifyResult({ v }: { v: any }) {
  return (
    <Alert tone={v.ok ? 'success' : 'warn'} title={`Verificación de ${DOMAIN_LABEL[v.domain]}: ${v.ok ? 'consistente' : 'con diferencias'}`}>
      {v.tables.map((t: any) => `${t.table}: monolito ${t.legacy} / nuevo ${t.nuevo} ${t.checksumMatch ? '(huella igual)' : '(huella distinta)'}`).join(' · ')}
      {v.capacityInconsistencies !== undefined && ` · contadores de cupo inconsistentes: ${v.capacityInconsistencies}`}
    </Alert>
  );
}

// ------------------------------------------------------------------------------------- Stress Lab
export function StressLabPage() {
  const cfg = useLoad(() => api.get('/lab/config'));
  const history = useLoad(() => api.get('/lab/tests'));
  const [live, setLive] = useState<any>(null);
  const [form, setForm] = useState({ vus: 500, durationS: 60, rampS: 20, profile: 'load', operation: 'enrollment', architecture: 'current', engine: 'auto', resetData: true, chaosTarget: '' });
  const [err, setErr] = useState<unknown>(null);
  const [selected, setSelected] = useState<any>(null);
  const poll = useCallback(async () => {
    try {
      const l = await api.get('/lab/live');
      setLive(l);
      if (!l.running && live?.running) await history.reload();
    } catch { /* sin conexión momentánea */ }
  }, [live?.running, history.reload]);
  usePoll(poll, 2000);
  const start = async () => {
    setErr(null);
    try {
      await api.post('/lab/tests', { ...form, chaosTarget: form.chaosTarget || undefined });
      await poll();
    } catch (e) {
      setErr(e);
    }
  };
  const stop = () => api.post('/lab/tests/stop').catch(setErr);
  const open = async (id: string) => setSelected(await api.get(`/lab/tests/${id}`));
  const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  const c = cfg.data;
  return (
    <>
      <PageHeader title="SGA Stress Lab" subtitle="Pruebas reales con estudiantes de los datos de demostración: inician sesión, consultan su oferta y se matriculan. Solo escenarios predefinidos; nunca comandos libres." />
      <ErrorAlert error={cfg.error || err} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Configurar prueba" className="lg:col-span-1">
          <div className="space-y-3">
            <Field label="Usuarios virtuales (estudiantes concurrentes)">
              <div className="mb-2 flex flex-wrap gap-1">{(c?.vuPresets ?? [10, 50, 100, 250, 500, 1000]).map((v: number) => <Button key={v} variant={form.vus === v ? 'primary' : 'secondary'} className="px-2.5 py-1" onClick={() => set('vus', v)}>{v}</Button>)}</div>
              <input className={inputCls} type="number" min={1} max={c?.maxVus ?? 2000} value={form.vus} onChange={(e) => set('vus', Number(e.target.value))} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Duración (s)"><input className={inputCls} type="number" min={10} value={form.durationS} onChange={(e) => set('durationS', Number(e.target.value))} /></Field>
              <Field label="Subida (s)"><input className={inputCls} type="number" min={0} value={form.rampS} onChange={(e) => set('rampS', Number(e.target.value))} /></Field>
            </div>
            <Field label="Tipo de prueba">
              <select className={inputCls} value={form.profile} onChange={(e) => set('profile', e.target.value)}>
                <option value="load">Carga (subida y sostenida)</option><option value="stress">Estrés (25 % → 125 %)</option><option value="spike">Pico (0 → N en 5 s)</option>
                <option value="soak">Resistencia (larga)</option><option value="recovery">Recuperación (apaga y enciende un servicio)</option>
              </select>
            </Field>
            {form.profile === 'recovery' && (
              <Field label="Servicio a apagar a mitad de prueba" hint={c?.chaos ? '' : 'Requiere Docker'}>
                <input className={inputCls} placeholder="sga-gym" value={form.chaosTarget} onChange={(e) => set('chaosTarget', e.target.value)} />
              </Field>
            )}
            <Field label="Operación">
              <select className={inputCls} value={form.operation} onChange={(e) => set('operation', e.target.value)}>
                <option value="enrollment">Matrícula</option><option value="gym">Reserva de gimnasio</option><option value="welfare">Consulta de citas</option>
                <option value="grades">Consulta de notas</option><option value="mixed">Mixta</option><option value="read">Solo lectura</option>
              </select>
            </Field>
            <Field label="Arquitectura">
              <select className={inputCls} value={form.architecture} onChange={(e) => set('architecture', e.target.value)}>
                <option value="current">Actual (híbrida según la tabla de rutas)</option><option value="monolith">Todo monolito</option><option value="microservices">Todo microservicios</option>
              </select>
            </Field>
            <Field label="Motor">
              <select className={inputCls} value={form.engine} onChange={(e) => set('engine', e.target.value)}>
                <option value="auto">Automático ({c?.engines?.k6 ? 'k6' : 'nativo'})</option><option value="k6" disabled={!c?.engines?.k6}>k6</option><option value="native">Nativo (Node.js)</option>
              </select>
            </Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.resetData} onChange={(e) => set('resetData', e.target.checked)} /> Reiniciar matrículas del período antes (entorno aislado)</label>
            {!c?.labMode && <Alert tone="warn">LAB_MODE desactivado: solo arquitectura actual y sin reinicio de datos.</Alert>}
            <div className="flex gap-2">
              <Button onClick={start} disabled={live?.running}><Play className="h-4 w-4" />Iniciar</Button>
              <Button variant="danger" onClick={stop} disabled={!live?.running}><Square className="h-4 w-4" />Detener</Button>
            </div>
          </div>
        </Card>
        <div className="space-y-6 lg:col-span-2">
          <LivePanel live={live} />
          {selected && <RunDetail run={selected} onClose={() => setSelected(null)} />}
        </div>
      </div>
      <Card title="Historial de pruebas" className="mt-6">
        <Table head={['Inicio', 'Escenario', 'Arquitectura', 'VUs', 'Motor', 'Estado', 'Sol/s', 'p95 del cliente (ms)', 'Errores técn.', '']} empty={!history.data?.items?.length}>
          {history.data?.items?.map((r: any) => (
            <tr key={r.id}>
              <td className="px-3 py-2 text-xs">{fmtDateTime(r.startedAt)}</td>
              <td className="px-3 py-2">{r.scenario}</td>
              <td className="px-3 py-2">{ARCH_LABEL[r.architecture] ?? r.architecture}</td>
              <td className="px-3 py-2">{r.params?.vus}</td>
              <td className="px-3 py-2">{r.params?.engine}</td>
              <td className="px-3 py-2"><Badge tone={r.status === 'COMPLETADA' ? 'green' : r.status === 'FALLIDA' ? 'red' : 'amber'}>{r.status}</Badge></td>
              <td className="px-3 py-2 tabular-nums">{fmtNum(r.summary?.rps, 1)}</td>
              <td className="px-3 py-2 tabular-nums">{fmtNum(r.summary?.latencyMs?.p95, 0)}</td>
              <td className="px-3 py-2 tabular-nums">{r.summary?.outcomes?.technical ?? '—'}</td>
              <td className="px-3 py-2"><Button variant="ghost" onClick={() => open(r.id)}>Ver</Button></td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

function LivePanel({ live }: { live: any }) {
  if (!live?.running) return <Card title="Ejecución en vivo"><p className="text-sm text-slate-500">No hay pruebas en ejecución.</p></Card>;
  const p = live.partial;
  return (
    <Card title={`En ejecución · ${live.params.vus} VUs · ${live.params.profile}/${live.params.operation} · ${live.params.architecture}`} subtitle={`${live.phase} · ${live.elapsedSeconds} s · motor ${live.engine}`}>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={Users} label="VUs activos" value={live.vus} />
        <Stat icon={Send} label="Solicitudes" value={fmtNum(p?.requests)} />
        <Stat icon={Timer} label="p95 del cliente (ms)" value={fmtNum(p?.latencyMs?.p95)} />
        <Stat icon={AlertOctagon} label="Errores técnicos" value={fmtNum(p?.outcomes?.technical)} tone={p?.outcomes?.technical ? 'bad' : 'good'} />
      </div>
      <SeriesChart points={live.points} />
      {live.log?.length > 0 && <pre className="mt-3 max-h-32 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{live.log.join('\n')}</pre>}
    </Card>
  );
}

function SeriesChart({ points }: { points: any[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="h-56">
        <div className="mb-1 text-xs font-medium text-slate-500">Solicitudes/s y usuarios activos</div>
        <ResponsiveContainer>
          <LineChart data={points}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="t" tick={{ fontSize: 11 }} unit="s" />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Line dataKey="rps" name="sol/s" stroke="#174d8c" dot={false} strokeWidth={2} />
            <Line dataKey="vus" name="VUs" stroke="#94a3b8" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="h-56">
        <div className="mb-1 text-xs font-medium text-slate-500">Latencia (ms) medida en el gateway</div>
        <ResponsiveContainer>
          <LineChart data={points}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="t" tick={{ fontSize: 11 }} unit="s" />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Line dataKey="p50" stroke="#10b981" dot={false} />
            <Line dataKey="p95" stroke="#f59e0b" dot={false} strokeWidth={2} />
            <Line dataKey="p99" stroke="#ef4444" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="h-48 md:col-span-2">
        <div className="mb-1 text-xs font-medium text-slate-500">Errores técnicos (5xx), respuestas de negocio (4xx), rate limit (429) y conexiones a PostgreSQL</div>
        <ResponsiveContainer>
          <LineChart data={points}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="t" tick={{ fontSize: 11 }} unit="s" />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip />
            <Legend />
            <Line dataKey="errors5xx" name="5xx" stroke="#dc2626" dot={false} />
            <Line dataKey="status4xx" name="4xx" stroke="#d97706" dot={false} />
            <Line dataKey="rateLimited" name="429" stroke="#7c3aed" dot={false} />
            <Line dataKey="dbConnections" name="conexiones BD" stroke="#0f766e" dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function RunDetail({ run, onClose }: { run: any; onClose: () => void }) {
  const [exportError, setExportError] = useState<unknown>(null);
  const s = run.summary ?? {};
  const v = run.verification ?? {};
  return (
    <Card title={`Resultado · ${run.scenario} · ${run.params?.vus} VUs · ${run.architecture}`} subtitle={`${fmtDateTime(run.startedAt)} → ${fmtDateTime(run.finishedAt)} · ${run.status}`}
      actions={<>
        <a className="inline-flex items-center gap-1 text-sm text-uleam-700" href={`/api/lab/tests/${run.id}/export?format=csv`} onClick={(e) => { e.preventDefault(); void downloadLabResult(run.id, 'csv').catch(setExportError); }}><Download className="h-4 w-4" />CSV</a>
        <a className="inline-flex items-center gap-1 text-sm text-uleam-700" href="#" onClick={(e) => { e.preventDefault(); void downloadLabResult(run.id, 'json').catch(setExportError); }}><Download className="h-4 w-4" />JSON</a>
        <Button variant="ghost" onClick={onClose}>Cerrar</Button></>}>
      {run.error && <Alert tone="error">{run.error}</Alert>}
      <ErrorAlert error={exportError} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Solicitudes" value={fmtNum(s.requests)} hint={`${fmtNum(s.rps, 1)} por segundo`} />
        <Stat label="Latencia del cliente (ms)" value={`${fmtNum(s.latencyMs?.p50)} / ${fmtNum(s.latencyMs?.p95)} / ${fmtNum(s.latencyMs?.p99)}`} hint={`p50 / p95 / p99 · promedio ${fmtNum(s.latencyMs?.avg)} · máx ${fmtNum(s.latencyMs?.max)}`} />
        <Stat label="Éxitos" value={fmtNum(s.outcomes?.ok)} tone="good" hint={`repeticiones idempotentes ${s.outcomes?.replay ?? 0}`} />
        <Stat label="Rechazos de negocio" value={fmtNum(s.outcomes?.business)} hint="sin cupo, ya matriculado, requisitos" />
        <Stat label="Rate limit (429)" value={fmtNum(s.outcomes?.rateLimited)} />
        <Stat label="Errores técnicos" value={fmtNum(s.outcomes?.technical)} tone={s.outcomes?.technical ? 'bad' : 'good'} hint={`${fmtNum(s.errorRate, 2)} %`} />
        <Stat label="Sesiones iniciadas" value={s.setup ? `${s.setup.logins} / ${s.setup.logins + s.setup.failed}` : '—'} hint={s.setup ? `${fmtNum(s.setup.seconds, 1)} s` : ''} />
        <Stat label="Integridad (nuevo / monolito)" value={`${(v.nuevo?.duplicates ?? 0) + (v.nuevo?.overbookedSections ?? 0)} / ${(v.legacy?.duplicates ?? 0) + (v.legacy?.overbookedSections ?? 0)}`} hint="duplicados + paralelos con sobrecupo" tone={(v.legacy?.overbookedSections || v.nuevo?.overbookedSections) ? 'bad' : 'good'} />
      </div>
      {s.byCode && Object.keys(s.byCode).length > 0 && <p className="mt-3 text-xs text-slate-600">Códigos: {Object.entries(s.byCode).map(([k, n]) => `${k} ${n}`).join(' · ')}</p>}
      {run.timeseries?.length > 0 && <div className="mt-4"><SeriesChart points={run.timeseries} /></div>}
    </Card>
  );
}

// ------------------------------------------------------------------------------------- Monitoreo
export function MonitoringPage() {
  const snap = useLoad(() => api.get('/lab/snapshot'));
  usePoll(snap.reload, 6000);
  const p = snap.data?.point;
  const i = snap.data?.integrity;
  return (
    <>
      <PageHeader title="Monitoreo" subtitle="Métricas reales leídas de /metrics de cada servicio y de PostgreSQL. Para series completas por contenedor (CPU, RAM, disco, red) use Grafana." actions={<a className="text-sm font-medium text-uleam-700" href="/grafana/" target="_blank" rel="noreferrer">Abrir Grafana ↗</a>} />
      <ErrorAlert error={snap.error} />
      {!p ? <Spinner /> : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <Stat icon={Gauge} label="Solicitudes/s (gateway)" value={fmtNum(p.rps, 1)} />
            <Stat icon={Timer} label="p95 a través del gateway (ms)" value={fmtNum(p.p95)} />
            <Stat icon={Cable} label="Conexiones a PostgreSQL" value={fmtNum(p.dbConnections)} />
            <Stat icon={AlertOctagon} label="Errores 5xx (último intervalo)" value={fmtNum(p.errors5xx)} tone={p.errors5xx ? 'bad' : 'good'} />
          </div>
          <Card title="Procesos" className="mt-6">
            <Table head={['Proceso', 'Estado', 'CPU %', 'RAM (MB)', 'En curso', 'En espera', 'Pool BD esperando', 'Eventos pendientes de publicación']}>
              {Object.entries(p.services as Record<string, any>).map(([k, s]) => (
                <tr key={k}>
                  <td className="px-3 py-2 font-medium">{k}</td>
                  <td className="px-3 py-2">{s.up ? <Badge tone="green">operativo</Badge> : <Badge tone="red">sin respuesta</Badge>}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(s.cpuPct, 1)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(s.rssMb, 0)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(s.inflight)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(s.queued)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(s.poolWaiting)}</td>
                  <td className="px-3 py-2 tabular-nums">{fmtNum(s.outboxPending)}</td>
                </tr>
              ))}
            </Table>
          </Card>
          {i && (
            <Card title={`Integridad de matrícula · período ${i.period}`} className="mt-6">
              <div className="grid gap-4 sm:grid-cols-2">
                {[['Monolito', i.legacy], ['Servicio nuevo', i.nuevo]].map(([l, x]: any) => (
                  <div key={l} className="rounded-lg border border-slate-200 p-4 text-sm">
                    <div className="mb-2 font-semibold">{l}</div>
                    <div>Confirmadas: {fmtNum(x.confirmed)}</div>
                    <div>Duplicados: <b className={x.duplicates ? 'text-red-700' : 'text-emerald-700'}>{x.duplicates}</b></div>
                    <div>Paralelos con sobrecupo: <b className={x.overbookedSections ? 'text-red-700' : 'text-emerald-700'}>{x.overbookedSections}</b></div>
                    {x.counterMismatches !== undefined && <div>Contadores inconsistentes: {x.counterMismatches}</div>}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------- Fallos
export function FaultsPage() {
  const targets = useLoad(() => api.get('/lab/chaos/targets'));
  const health = useLoad(() => api.get('/admin/health'));
  usePoll(useCallback(() => { void targets.reload(); void health.reload(); }, [targets.reload, health.reload]), 5000);
  const [msg, setMsg] = useState<any>(null);
  const [limits, setLimits] = useState({ cpus: 0.5, memoryMb: 256 });
  const act = async (target: string, action: string) => {
    try {
      setMsg({ ok: true, data: await api.post('/lab/chaos', { target, action, ...(action === 'limit' ? limits : {}) }) });
      await targets.reload();
    } catch (e) {
      setMsg({ ok: false, error: e });
    }
  };
  const scale = async (n: number) => {
    try {
      setMsg({ ok: true, data: await api.post('/lab/scale/enrollment', { instances: n }) });
    } catch (e) {
      setMsg({ ok: false, error: e });
    }
  };
  return (
    <>
      <PageHeader title="Simulación de fallos" subtitle="Detenga un servicio y compruebe que los demás siguen funcionando. Solo se permiten contenedores etiquetados sga.chaos=true y acciones de una lista cerrada." />
      {msg?.ok && <Alert tone="success">{JSON.stringify(msg.data)}</Alert>}
      {msg && !msg.ok && <ErrorAlert error={msg.error} />}
      {targets.data && !targets.data.available && <Alert tone="warn">{targets.data.note}</Alert>}
      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <Card title="Contenedores" className="lg:col-span-2">
          <Table head={['Contenedor', 'Estado', 'Acciones']} empty={!targets.data?.items?.length}>
            {targets.data?.items?.map((t: any) => (
              <tr key={t.name}>
                <td className="px-3 py-2 font-mono text-xs">{t.name}</td>
                <td className="px-3 py-2"><Badge tone={t.state === 'running' ? 'green' : 'red'}>{t.state}</Badge> <span className="text-xs text-slate-500">{t.status}</span></td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">
                    {t.state === 'running' ? <Button variant="danger" className="px-2 py-1" onClick={() => act(t.name, 'stop')}>Detener</Button> : <Button variant="success" className="px-2 py-1" onClick={() => act(t.name, 'start')}>Iniciar</Button>}
                    <Button variant="secondary" className="px-2 py-1" onClick={() => act(t.name, 'restart')}>Reiniciar</Button>
                    <Button variant="secondary" className="px-2 py-1" onClick={() => act(t.name, 'isolate')}>Aislar red</Button>
                    <Button variant="secondary" className="px-2 py-1" onClick={() => act(t.name, 'reconnect')}>Reconectar</Button>
                    <Button variant="ghost" className="px-2 py-1" onClick={() => act(t.name, 'limit')}>Limitar recursos</Button>
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </Card>
        <div className="space-y-6">
          <Card title="Límites de CPU y RAM">
            <div className="grid grid-cols-2 gap-3">
              <Field label="CPU (núcleos)"><input className={inputCls} type="number" step={0.1} min={0.1} value={limits.cpus} onChange={(e) => setLimits({ ...limits, cpus: Number(e.target.value) })} /></Field>
              <Field label="RAM (MB)"><input className={inputCls} type="number" min={128} value={limits.memoryMb} onChange={(e) => setLimits({ ...limits, memoryMb: Number(e.target.value) })} /></Field>
            </div>
            <p className="mt-2 text-xs text-slate-500">Se aplican con “Limitar recursos” sobre el contenedor elegido.</p>
          </Card>
          <Card title="Instancias de Matrículas">
            <div className="flex gap-2">{[1, 2, 3].map((n) => <Button key={n} variant="secondary" onClick={() => scale(n)}>{n}</Button>)}</div>
            <p className="mt-2 text-xs text-slate-500">El gateway reparte entre las instancias sanas y deja de enviar a una caída durante 5 s.</p>
          </Card>
          <Card title="Estado visto por el gateway">
            <ul className="space-y-1 text-sm">
              <li>Monolito: {health.data?.legacy?.status}</li>
              {health.data?.services?.map((s: any) => <li key={s.domain}>{DOMAIN_LABEL[s.domain]}: {s.instances.map((i: any) => i.status).join(', ')} {s.target === 'new' ? '(atiende)' : ''}</li>)}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------- Eventos y seguridad
export function EventsPage() {
  const routes = useLoad(() => api.get('/admin/route-events'));
  const migr = useLoad(() => api.get('/admin/migrations'));
  const chaos = useLoad(() => api.get('/lab/chaos/events'));
  return (
    <>
      <PageHeader title="Eventos y auditoría" subtitle="Cambios de ruta, migraciones, reversiones y fallos simulados." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Cambios de ruta">
          <Table head={['Fecha', 'Dominio', 'Acción', 'De → a', 'Actor']} empty={!routes.data?.items?.length}>
            {routes.data?.items?.slice(0, 60).map((e: any) => (
              <tr key={e.id}><td className="px-3 py-2 text-xs">{fmtDateTime(e.created_at)}</td><td className="px-3 py-2">{DOMAIN_LABEL[e.domain]}</td><td className="px-3 py-2">{e.action}</td><td className="px-3 py-2 text-xs">{e.from_target ?? '—'} → {e.to_target ?? '—'}</td><td className="px-3 py-2 text-xs">{e.actor}</td></tr>
            ))}
          </Table>
        </Card>
        <Card title="Migraciones y verificaciones">
          <Table head={['Fecha', 'Dominio', 'Tipo', 'Estado', 'ms']} empty={!migr.data?.items?.length}>
            {migr.data?.items?.slice(0, 60).map((m: any) => (
              <tr key={m.id}><td className="px-3 py-2 text-xs">{fmtDateTime(m.started_at)}</td><td className="px-3 py-2">{DOMAIN_LABEL[m.domain]}</td><td className="px-3 py-2">{m.kind}</td><td className="px-3 py-2"><Badge tone={m.status === 'COMPLETADA' ? 'green' : m.status === 'EN_CURSO' ? 'amber' : 'red'}>{m.status}</Badge></td><td className="px-3 py-2">{m.details?.ms ?? '—'}</td></tr>
            ))}
          </Table>
        </Card>
        <Card title="Fallos simulados" className="lg:col-span-2">
          <Table head={['Fecha', 'Objetivo', 'Acción', 'Actor', 'Resultado']} empty={!chaos.data?.items?.length}>
            {chaos.data?.items?.map((c: any) => <tr key={c.id}><td className="px-3 py-2 text-xs">{fmtDateTime(c.createdAt)}</td><td className="px-3 py-2">{c.target}</td><td className="px-3 py-2">{c.action}</td><td className="px-3 py-2">{c.actor}</td><td className="px-3 py-2">{c.result}</td></tr>)}
          </Table>
        </Card>
      </div>
    </>
  );
}

export function SecurityPage() {
  const att = useLoad(() => api.get('/auth/admin/attempts'));
  const settings = useLoad(() => api.get('/auth/admin/settings'));
  const active = useLoad(() => api.get('/auth/admin/active-sessions'));
  const [msg, setMsg] = useState<any>(null);
  const save = async (key: string, value: string) => {
    try {
      await api.put(`/auth/admin/settings/${key}`, { value: Number(value) });
      setMsg({ ok: true });
      await settings.reload();
    } catch (e) {
      setMsg({ ok: false, error: e });
    }
  };
  const legacy = settings.error;
  return (
    <>
      <PageHeader title="Seguridad y sesiones" subtitle="Límite de sesiones por usuario, bloqueo por intentos fallidos e intentos sospechosos (servicio nuevo de Autenticación)." />
      {legacy ? <Alert tone="warn">La configuración solo existe en el servicio nuevo de Autenticación. Migre ese dominio para administrarla.</Alert> : null}
      {msg?.ok && <Alert tone="success">Parámetro actualizado.</Alert>}
      {msg && !msg.ok && <ErrorAlert error={msg.error} />}
      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <Card title="Parámetros">
          {settings.data?.items?.map((s: any) => (
            <div key={s.key} className="mb-3 flex items-end gap-2">
              <Field label={{ max_active_sessions: 'Sesiones activas máximas', lockout_failed_attempts: 'Intentos fallidos antes de bloquear', lockout_minutes: 'Minutos de bloqueo' }[s.key as string] ?? s.key}>
                <input className={inputCls} defaultValue={s.value} id={`set-${s.key}`} />
              </Field>
              <Button variant="secondary" onClick={() => save(s.key, (document.getElementById(`set-${s.key}`) as HTMLInputElement).value)}>Guardar</Button>
            </div>
          ))}
          {active.data && <p className="mt-4 text-sm">Sesiones activas en total: <b>{active.data.total}</b></p>}
        </Card>
        <Card title="Intentos sospechosos (última hora)" className="lg:col-span-2">
          <Table head={['Usuario', 'Fallos', 'Último']} empty={!att.data?.suspicious?.length}>
            {att.data?.suspicious?.map((s: any) => <tr key={s.username}><td className="px-3 py-2">{s.username}</td><td className="px-3 py-2">{s.failures}</td><td className="px-3 py-2">{fmtDateTime(s.last)}</td></tr>)}
          </Table>
          <h3 className="mb-2 mt-6 text-sm font-semibold">Últimos accesos</h3>
          <Table head={['Usuario', 'IP', 'Resultado', 'Fecha']}>
            {att.data?.attempts?.slice(0, 20).map((a: any, i: number) => <tr key={i}><td className="px-3 py-2">{a.username}</td><td className="px-3 py-2 font-mono text-xs">{a.ip}</td><td className="px-3 py-2">{a.success ? <Badge tone="green">correcto</Badge> : <Badge tone="red">fallido</Badge>}</td><td className="px-3 py-2 text-xs">{fmtDateTime(a.createdAt)}</td></tr>)}
          </Table>
        </Card>
      </div>
    </>
  );
}
