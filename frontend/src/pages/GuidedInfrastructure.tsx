import { useCallback, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ClipboardCheck, Download, GitBranch, Play } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, Badge, Button, Card, ErrorAlert, Field, PageHeader, Spinner, Table, inputCls, useLoad, usePoll } from '@/components/ui';
import { ARCHITECTURE_LABEL, ARCHIVED_RESULTS, downloadLabResult, type ComparisonRun, type LabArchitecture } from '@/lib/lab-results';
import { fmtDateTime, fmtNum } from '@/lib/utils';
import { DefenseEvidence } from '@/pages/DefenseEvidence';

const EVIDENCE = 'https://github.com/DioBxP/SGA/blob/main/docs/evidencia';
const NEXT_LINK = 'inline-flex min-h-10 items-center gap-2 rounded-lg bg-uleam-700 px-4 py-2 text-sm font-semibold text-white hover:bg-uleam-800';
const SECONDARY_LINK = 'inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-uleam-700 hover:bg-uleam-50';

interface RouteInfo {
  domain: string;
  label: string;
  phase: number;
  target: 'legacy' | 'new';
  deps: string[];
  busy: boolean;
}

interface Verification {
  ok: boolean;
  tables: { table: string; legacy: number; nuevo: number; checksumMatch: boolean }[];
  capacityInconsistencies?: number;
}

type MigrationAction = 'migrate' | 'rollback' | 'verify';

const MIGRATION_LABEL: Record<MigrationAction, string> = {
  migrate: 'Migrar Gimnasio',
  rollback: 'Revertir Gimnasio',
  verify: 'Verificar datos',
};

function NextLink({ to, label }: { to: string; label: string }) {
  return <Link to={to} className={NEXT_LINK}>{label}<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>;
}

export function GuidedMigrationPage() {
  const routes = useLoad(() => api.get<{ items: RouteInfo[]; labMode: boolean }>('/admin/routes'));
  const [action, setAction] = useState<MigrationAction | null>(null);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [outcome, setOutcome] = useState('');
  const [error, setError] = useState<unknown>(null);
  const inFlight = useRef(false);
  const gym = routes.data?.items.find((route) => route.domain === 'gym');
  const enrollment = routes.data?.items.find((route) => route.domain === 'enrollment');
  const migration = gym?.target === 'new' ? 'rollback' : 'migrate';
  const phases = [2, 3, 4, 5];

  async function execute(next: MigrationAction) {
    if (inFlight.current || !routes.data?.labMode || gym?.busy) return;
    inFlight.current = true;
    setAction(next);
    setError(null);
    setOutcome('');
    setVerification(null);
    try {
      const url = '/admin/routes/gym/';
      if (next === 'verify') {
        setVerification(await api.post<Verification>(url + next));
        return;
      }
      const result = await api.post<{ target: RouteInfo['target']; verification?: Verification }>(url + next);
      setOutcome(result.target === 'new' ? 'El gateway ahora dirige Gimnasio al servicio nuevo.' : 'El gateway volvió a dirigir Gimnasio al monolito.');
      if (result.verification) setVerification(result.verification);
      if (next === 'rollback') setVerification(await api.post<Verification>(url + 'verify'));
    } catch (err) {
      setError(err);
    } finally {
      await routes.reload();
      inFlight.current = false;
      setAction(null);
    }
  }

  return (
    <>
      <PageHeader icon={GitBranch} title="Migrar un servicio" subtitle="Gimnasio permite comprobar la copia de datos, el cambio de ruta y la reversión con una reserva." />
      <div className="space-y-5">
        <ErrorAlert error={routes.error} />
        {routes.loading && !routes.data && <Spinner label="Consultando las rutas del gateway" />}
        {routes.data && !routes.data.labMode && <Alert tone="warn">Activa el modo laboratorio en una instalación con datos de demostración para ejecutar el recorrido.</Alert>}
        {gym && (
          <Card title="Gimnasio" actions={<Badge tone={gym.target === 'new' ? 'green' : 'amber'}>{gym.target === 'new' ? 'Servicio nuevo' : 'Monolito'}</Badge>}>
            <div className="space-y-4">
              <p className="text-sm leading-6 text-slate-600">El gateway comprueba las dependencias. El monolito pasa a solo lectura, se copian los datos, se verifica la copia y se cambia la ruta.</p>
              {enrollment && <p className="text-sm text-slate-700">Matrículas sigue atendida por <strong>{enrollment.target === 'new' ? 'el servicio nuevo' : 'el monolito'}</strong>.</p>}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void execute(migration)} loading={action === migration} disabled={!!action || gym.busy || !routes.data?.labMode}>
                  {MIGRATION_LABEL[migration]}
                </Button>
                <Button variant="secondary" onClick={() => void execute('verify')} loading={action === 'verify'} disabled={!!action || gym.busy || !routes.data?.labMode}>
                  {MIGRATION_LABEL.verify}
                </Button>
              </div>
              {outcome && <Alert tone="success">{outcome}</Alert>}
              <ErrorAlert error={error} />
              {verification && (
                <div className="space-y-2">
                  <Alert tone={verification.ok ? 'success' : 'warn'}>
                    {verification.ok ? 'La verificación de los datos pasó.' : 'La verificación encontró diferencias.'}
                    {verification.capacityInconsistencies !== undefined && ' Cupos inconsistentes: ' + verification.capacityInconsistencies + '.'}
                  </Alert>
                  <Table head={['Datos', 'Monolito', 'Servicio nuevo', 'Huella de datos']}>
                    {verification.tables.map((table) => (
                      <tr key={table.table}>
                        <th scope="row" className="px-3 py-2 font-medium">{table.table === 'gym_slots' ? 'Turnos' : table.table === 'gym_reservations' ? 'Reservas' : table.table}</th>
                        <td className="px-3 py-2">{fmtNum(table.legacy)}</td>
                        <td className="px-3 py-2">{fmtNum(table.nuevo)}</td>
                        <td className="px-3 py-2"><Badge tone={table.checksumMatch ? 'green' : 'red'}>{table.checksumMatch ? 'Igual' : 'Distinta'}</Badge></td>
                      </tr>
                    ))}
                  </Table>
                </div>
              )}
            </div>
          </Card>
        )}
        {routes.data && (
          <Card title="Orden de migración" subtitle="El gateway impide mover un dominio mientras tenga dependencias pendientes.">
            <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {phases.map((phase) => (
                <li key={phase} className="rounded-lg border border-slate-200 p-3">
                  <p className="text-xs font-semibold text-uleam-700">Fase {phase}</p>
                  <p className="mt-1 text-sm text-slate-800">{routes.data?.items.filter((route) => route.phase === phase).map((route) => route.label).join(' · ')}</p>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-sm text-slate-600">Gimnasio empieza por tener menos dependencias. Matrículas va al final porque requiere {enrollment?.deps.map((id) => routes.data?.items.find((route) => route.domain === id)?.label ?? id).join(', ') || 'los datos académicos y de acceso'}.</p>
          </Card>
        )}
        <div className="flex flex-wrap gap-2">
          <NextLink to="/pruebas-matricula" label="Continuar a Probar Matrículas" />
          <Link className={SECONDARY_LINK} to="/migracion">Gestionar todos los dominios</Link>
        </div>
      </div>
    </>
  );
}

interface ComparisonStatus {
  id?: string;
  status: 'SIN_COMPARACION' | 'EJECUTANDO' | 'COMPLETADA' | 'FALLIDA';
  steps?: { vus: number; architecture: LabArchitecture; status: ComparisonRun['status']; runId?: string; error?: string }[];
}

function StatusBadge({ status }: { status: ComparisonStatus['status'] | ComparisonRun['status'] }) {
  if (status === 'SIN_COMPARACION') return null;
  return <Badge tone={status === 'COMPLETADA' ? 'green' : status === 'FALLIDA' ? 'red' : 'blue'}>{status === 'EJECUTANDO' ? 'En ejecución' : status === 'COMPLETADA' ? 'Completada' : status === 'FALLIDA' ? 'Fallida' : status === 'DETENIDA' ? 'Detenida' : 'En cola'}</Badge>;
}

export function EnrollmentLabPage() {
  const config = useLoad(() => api.get<{ labMode: boolean; maxVus: number }>('/lab/config'));
  const progress = useLoad(() => api.get<ComparisonStatus>('/lab/compare/status'));
  const [users, setUsers] = useState(500);
  const [duration, setDuration] = useState(45);
  const [error, setError] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const { reload } = progress;
  usePoll(useCallback(() => { void reload(); }, [reload]), 2500, config.data?.labMode === true);

  async function compare() {
    if (startingRef.current || !config.data?.labMode || progress.data?.status === 'EJECUTANDO') return;
    startingRef.current = true;
    setStarting(true);
    setError(null);
    try {
      await api.post('/lab/compare', { loads: [users], architectures: ['monolith', 'microservices'], operation: 'enrollment', rampS: 15, durationS: duration });
      await reload();
    } catch (err) {
      setError(err);
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  const running = progress.data?.status === 'EJECUTANDO';
  const valid = config.data && users <= config.data.maxVus && Number.isInteger(duration) && duration >= 10 && duration <= 900;

  return (
    <>
      <PageHeader icon={Play} title="Probar Matrículas" subtitle="Repite el mismo escenario contra el monolito y el servicio nuevo. Las solicitudes llegan a la API y se comprueba el resultado en PostgreSQL." />
      <div className="space-y-5">
        <ErrorAlert error={config.error || progress.error || error} />
        {config.data && !config.data.labMode && <Alert tone="warn">La comparación se ejecuta en el modo laboratorio con datos de demostración.</Alert>}
        <div className="grid gap-5 lg:grid-cols-2">
          <Card title="Comparación de carga">
            <div className="space-y-4">
              <Field label="Estudiantes virtuales">
                <select className={inputCls} value={users} disabled={running || starting} onChange={(event) => setUsers(Number(event.target.value))}>
                  {[500, 1000].map((count) => <option key={count} value={count} disabled={!!config.data && count > config.data.maxVus}>{fmtNum(count)}</option>)}
                </select>
              </Field>
              <p className="text-sm text-slate-600">Cada corrida aumenta la carga durante 15 segundos y vuelve a preparar las matrículas ficticias del período. El inicio de sesión también forma parte de la preparación.</p>
              <details>
                <summary className="cursor-pointer text-sm font-semibold text-uleam-700">Ajustar duración</summary>
                <div className="mt-2">
                  <Field label="Segundos de carga sostenida">
                    <input type="number" min={10} max={900} className={inputCls} value={Number.isNaN(duration) ? '' : duration} disabled={running || starting} onChange={(event) => setDuration(event.target.valueAsNumber)} />
                  </Field>
                </div>
              </details>
              <Button loading={starting} disabled={!config.data?.labMode || !valid || running || !progress.data || !!progress.error} onClick={() => void compare()}>
                <Play className="h-4 w-4" aria-hidden="true" /> Comparar monolito y microservicios
              </Button>
            </div>
          </Card>
          <Card title="Cinco estudiantes por el último cupo" subtitle="Prueba de integridad documentada">
            <div className="space-y-3 text-sm leading-6 text-slate-700">
              <p>Cinco estudiantes intentan ocupar el mismo cupo al mismo tiempo. La prueba comprueba que PostgreSQL confirma solo una matrícula.</p>
              <p>En la evidencia guardada, el servicio nuevo registró <strong>0 sobrecupos en 20 intentos</strong>.</p>
              <a className="font-semibold text-uleam-700 hover:underline" href={EVIDENCE + '/pruebas/concurrencia.json'}>Abrir evidencia de concurrencia</a>
            </div>
          </Card>
        </div>
        {progress.data?.id && (
          <Card title="Estado de la comparación" actions={<StatusBadge status={progress.data.status} />}>
            <div className="space-y-4">
              <ul className="divide-y divide-slate-200">
                {progress.data.steps?.map((step) => (
                  <li key={step.vus + ':' + step.architecture} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <div>
                      <p className="font-semibold text-slate-800">{ARCHITECTURE_LABEL[step.architecture]} · {fmtNum(step.vus)} usuarios</p>
                      {step.error && <p className="text-red-700">{step.error}</p>}
                    </div>
                    <StatusBadge status={step.status} />
                  </li>
                ))}
              </ul>
              <NextLink label="Ver resultados de esta comparación" to={'/resultados?comparacion=' + progress.data.id} />
            </div>
          </Card>
        )}
        <div className="flex flex-wrap gap-2">
          <Link className={SECONDARY_LINK} to="/resultados?comparacion=archivo">Ver evidencia guardada</Link>
          <Link className={SECONDARY_LINK} to="/stress-lab">Configurar una prueba personalizada</Link>
        </div>
      </div>
    </>
  );
}

function clientLatency(value: number | null | undefined) {
  return value == null ? '—' : fmtNum(value, 1) + ' ms';
}

const RESULT_COLUMNS = ['Usuarios', 'Arquitectura', 'p95 del cliente', 'Errores técnicos', 'Duplicados', 'Paralelos con sobrecupo', 'Evidencia'];

function ArchivedComparison() {
  return (
    <Card title="Comparación histórica de Matrículas" subtitle="Corridas con el motor nativo, en un equipo de 2 vCPU y 7 GB de RAM compartido con los servicios.">
      <Table head={RESULT_COLUMNS}>
        {ARCHIVED_RESULTS.map((run) => (
          <tr key={run.file}>
            <td className="px-3 py-2">{fmtNum(run.vus)}</td>
            <th scope="row" className="px-3 py-2 font-medium">{run.architecture === 'current' ? 'Híbrida' : ARCHITECTURE_LABEL[run.architecture]}</th>
            <td className="px-3 py-2">{clientLatency(run.p95)}</td>
            <td className="px-3 py-2">{fmtNum(run.technical)}</td>
            <td className="px-3 py-2">{fmtNum(run.duplicates)}</td>
            <td className="px-3 py-2"><Badge tone={run.overbookedSections > 0 ? 'red' : 'green'}>{fmtNum(run.overbookedSections)}</Badge></td>
            <td className="px-3 py-2"><a className="font-semibold text-uleam-700 hover:underline" href={'https://github.com/DioBxP/SGA/blob/main/docs/evidencia/stress-lab/' + run.file}>JSON</a></td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function RecordedComparison({ id }: { id: string }) {
  const recorded = useLoad(() => api.get<{ items: ComparisonRun[] }>('/lab/tests?comparisonId=' + encodeURIComponent(id)), [id]);
  const { reload } = recorded;
  const items = recorded.data?.items ?? [];
  const [exportError, setExportError] = useState<unknown>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const first = items[0];
  usePoll(useCallback(() => { void reload(); }, [reload]), 4000);

  async function download(runId: string, format: 'csv' | 'json') {
    setExportError(null);
    setExporting(runId);
    try {
      await downloadLabResult(runId, format);
    } catch (error) {
      setExportError(error);
    } finally {
      setExporting(null);
    }
  }

  return (
    <Card title="Resultados del laboratorio" subtitle={first && [fmtDateTime(first.startedAt), first.params.environment, 'Motor ' + first.params.engine, first.params.durationS + ' s de carga sostenida'].filter(Boolean).join(' · ')}>
      <div className="space-y-3">
        <ErrorAlert error={recorded.error || exportError} />
        {recorded.loading && !recorded.data ? <Spinner label="Cargando corridas" /> : items.length > 0 ? (
          <Table head={[...RESULT_COLUMNS.slice(0, -1), 'Estado', 'Evidencia']}>
            {items.map((run) => {
              const integrity = run.architecture === 'microservices' ? run.verification?.nuevo
                : run.architecture === 'monolith' ? run.verification?.legacy : undefined;
              return (
                <tr key={run.id}>
                  <td className="px-3 py-2">{fmtNum(run.params.vus)}</td>
                  <th scope="row" className="px-3 py-2 font-medium">{ARCHITECTURE_LABEL[run.architecture]}</th>
                  <td className="px-3 py-2">{clientLatency(run.summary?.latencyMs?.p95)}</td>
                  <td className="px-3 py-2">{fmtNum(run.summary?.outcomes?.technical)}</td>
                  <td className="px-3 py-2">{fmtNum(integrity?.duplicates)}</td>
                  <td className="px-3 py-2">{fmtNum(integrity?.overbookedSections)}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={run.status} />
                    {(run.error || run.verification?.error) && <p className="mt-1 text-xs text-red-700">{run.error || run.verification?.error}</p>}
                  </td>
                  <td className="px-3 py-2">
                    {run.status !== 'EJECUTANDO' && run.status !== 'EN_COLA' && (
                      <div className="flex gap-1">
                        <Button variant="ghost" className="px-2" disabled={!!exporting} onClick={() => void download(run.id, 'json')} aria-label="Descargar JSON">
                          <Download className="h-4 w-4" aria-hidden="true" /> JSON
                        </Button>
                        <Button variant="ghost" className="px-2" disabled={!!exporting} onClick={() => void download(run.id, 'csv')} aria-label="Descargar CSV">CSV</Button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        ) : !recorded.error && <p className="text-sm text-slate-600">Aún no hay corridas registradas para esta comparación.</p>}
      </div>
    </Card>
  );
}

const COMPARISON_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function LabResultsPage() {
  const [query, setQuery] = useSearchParams();
  const history = useLoad(() => api.get<{ items: ComparisonRun[] }>('/lab/tests'));
  const comparisons = new Map<string, string>();
  const requested = query.get('comparacion') ?? 'archivo';
  const selected = COMPARISON_ID.test(requested) ? requested : 'archivo';
  for (const item of history.data?.items ?? []) {
    const id = item.params.comparisonId;
    if (id && !comparisons.has(id)) comparisons.set(id, fmtDateTime(item.startedAt) + ' · ' + id.slice(0, 8));
  }
  if (selected !== 'archivo' && !comparisons.has(selected)) comparisons.set(selected, 'Comparación ' + selected.slice(0, 8));

  return (
    <>
      <PageHeader icon={ClipboardCheck} title="Ver resultados" subtitle="Consulta la evidencia guardada o selecciona una comparación ejecutada en el laboratorio." />
      <div className="space-y-5">
        <Card>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full max-w-sm">
              <Field label="Evidencia">
                <select className={inputCls} value={selected} onChange={(event) => setQuery({ comparacion: event.target.value })}>
                  <option value="archivo">Mediciones guardadas de 500 y 1.000 usuarios</option>
                  {[...comparisons].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </Field>
            </div>
            <Button variant="secondary" loading={history.loading} onClick={() => void history.reload()}>Actualizar lista</Button>
          </div>
          <ErrorAlert error={history.error} />
        </Card>
        {selected === 'archivo' ? <><DefenseEvidence /><ArchivedComparison /></> : <RecordedComparison key={selected} id={selected} />}
        <Card title="Cómo leer la comparación">
          <dl className="grid gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="font-semibold text-slate-900">Latencia del cliente</dt>
              <dd className="mt-1 text-slate-600">El generador registra cuánto tarda cada solicitud. El p95 indica el tiempo dentro del que termina el 95 % de las solicitudes de la corrida.</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-900">Tiempo a través del gateway</dt>
              <dd className="mt-1 text-slate-600">El gateway registra el tiempo de reenvío y respuesta del servicio destino. Grafana muestra ese historial por dominio.</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-900">Integridad de matrículas</dt>
              <dd className="mt-1 text-slate-600">PostgreSQL permite verificar duplicados y paralelos con sobrecupo. Los rechazos por cupo lleno corresponden al flujo esperado.</dd>
            </div>
          </dl>
        </Card>
        <div className="flex flex-wrap gap-2">
          <Link className={SECONDARY_LINK} to="/pruebas-matricula">Volver a Probar Matrículas</Link>
          <Link className={SECONDARY_LINK} to="/monitoreo">Abrir monitoreo del gateway</Link>
        </div>
      </div>
    </>
  );
}
