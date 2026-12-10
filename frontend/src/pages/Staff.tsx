import { useState } from 'react';
import { Armchair, CircleCheck, ClipboardList, KeyRound, RefreshCw, Users } from 'lucide-react';
import { api, session } from '@/lib/api';
import { Alert, Badge, Button, Card, ErrorAlert, Field, PageHeader, Spinner, Stat, Table, inputCls, useLoad } from '@/components/ui';
import { fmtDateTime, fmtNum, fmtTime, localDay } from '@/lib/utils';
import { hosted } from '@/lib/deployment';
import PortalLinks from '@/components/PortalLinks';

// ------------------------------------------------------------------------------------- Docente
export function TeacherPage() {
  const me = session.user!;
  const sections = useLoad(() => api.get(`/academic/sections?teacherId=${me.teacherId}`));
  const current = sections.data?.items ?? [];
  const [sel, setSel] = useState<number | null>(null);
  const grades = useLoad(() => (sel ? api.get(`/grades/sections/${sel}`) : Promise.resolve({ items: [] })), [sel]);
  const [edit, setEdit] = useState<Record<number, any>>({});
  const [msg, setMsg] = useState<any>(null);
  const save = async (g: any) => {
    const e = edit[g.id] ?? {};
    const body: any = {};
    for (const k of ['partial1', 'partial2', 'finalExam']) if (e[k] !== undefined && e[k] !== '') body[k] = Number(e[k]);
    try {
      await api.put(`/grades/${g.id}`, body);
      setMsg({ ok: true });
      await grades.reload();
    } catch (err) {
      setMsg({ ok: false, error: err });
    }
  };
  return (
    <>
      <PageHeader title="Mis paralelos y calificaciones" subtitle="Solo el docente del paralelo puede registrar notas; cada cambio queda en el historial." />
      {sections.loading ? <Spinner /> : <ErrorAlert error={sections.error} />}
      <div className="mb-6 flex flex-wrap gap-2">
        {current.map((s: any) => (
          <Button key={s.id} variant={sel === s.id ? 'primary' : 'secondary'} onClick={() => setSel(s.id)}>{s.subjectCode} · {s.parallel} ({s.period})</Button>
        ))}
        {sections.data && !current.length && <Alert tone="info">No tiene paralelos asignados.</Alert>}
      </div>
      {sel && (
        <Card title="Registro de notas" subtitle="Los estudiantes aparecen cuando su matrícula se confirma.">
          {msg?.ok && <div className="mb-3"><Alert tone="success">Calificación guardada.</Alert></div>}
          {msg && !msg.ok && <div className="mb-3"><ErrorAlert error={msg.error} /></div>}
          <ErrorAlert error={grades.error} />
          {grades.loading ? <Spinner label="Cargando calificaciones" /> : !grades.error && (
            <Table head={['Estudiante', 'Parcial 1', 'Parcial 2', 'Final', 'Promedio', 'Estado', '']} empty={!grades.data?.items?.length}>
              {grades.data?.items?.map((g: any) => (
                <tr key={g.id}>
                  <td className="px-3 py-2 font-mono text-xs">#{g.studentId}</td>
                  {(['partial1', 'partial2', 'finalExam'] as const).map((k) => (
                    <td key={k} className="px-3 py-2">
                      <input className={`${inputCls} w-20`} type="number" min={0} max={10} step={0.01} defaultValue={g[k] ?? ''}
                        onChange={(e) => setEdit({ ...edit, [g.id]: { ...(edit[g.id] ?? {}), [k]: e.target.value } })} />
                    </td>
                  ))}
                <td className="px-3 py-2 tabular-nums">{fmtNum(g.average, 2)}</td>
                <td className="px-3 py-2"><Badge tone={g.status === 'APROBADO' ? 'green' : g.status === 'REPROBADO' ? 'red' : 'blue'}>{g.status}</Badge></td>
                <td className="px-3 py-2"><Button variant="secondary" onClick={() => save(g)}>Guardar</Button></td>
              </tr>
            ))}
            </Table>
          )}
        </Card>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------- Secretaría académica
const SECRETARIAT_LINKS = [
  { to: '/estudiantes', label: 'Consultar estudiantes', icon: Users },
  { to: '/paralelos', label: 'Gestionar paralelos y cupos', icon: ClipboardList },
  ...(hosted ? [{ to: '/cuentas', label: 'Crear cuentas de acceso', icon: KeyRound }] : []),
];

export function EnrollmentStatusPage() {
  const stats = useLoad(() => api.get('/enrollment/stats'));
  const summary = stats.data;
  const integrity = summary ? [
    { label: 'Matrículas duplicadas', count: summary.duplicateEnrollments },
    { label: 'Paralelos con sobrecupo', count: summary.overbookedSections },
    ...(summary.oversoldSeats === undefined ? [] : [{ label: 'Cupos excedidos', count: summary.oversoldSeats }]),
    ...(summary.counterMismatches === undefined ? [] : [{ label: 'Diferencias en el conteo de cupos', count: summary.counterMismatches }]),
  ] : [];
  return (
    <>
      <PageHeader
        title="Seguimiento de matrícula"
        subtitle={summary?.period ? 'Período académico ' + summary.period : 'Consulta el estado de las matrículas y la ocupación de los paralelos.'}
        actions={<Button variant="secondary" loading={stats.loading} onClick={stats.reload}><RefreshCw className="h-4 w-4" aria-hidden="true" /> Actualizar</Button>}
      />
      <ErrorAlert error={stats.error} />
      {stats.loading && !summary && <Spinner label="Cargando el estado de la matrícula" />}
      {summary && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Stat icon={CircleCheck} label="Matrículas confirmadas" value={fmtNum(summary.confirmed)} hint={fmtNum(summary.cancelled) + ' canceladas'} />
            <Stat icon={Armchair} label="Cupos ocupados" value={fmtNum(summary.seatsTaken)} hint={'De ' + fmtNum(summary.seatsTotal) + ' cupos totales'} />
          </div>
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(18rem,1fr)]">
            <Card
              title="Control de integridad"
              actions={!hosted && summary.architecture ? <Badge tone="blue">{summary.architecture === 'new' ? 'Servicio nuevo' : 'Monolito'}</Badge> : undefined}
            >
              <dl className="divide-y divide-slate-100">
                {integrity.map(({ label, count }) => (
                  <div key={label} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <dt className="text-sm text-slate-700">{label}</dt>
                    <dd><Badge tone={count > 0 ? 'red' : 'slate'}>{fmtNum(count)}</Badge></dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Card title="Gestión académica">
              <PortalLinks items={SECRETARIAT_LINKS} />
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

export function StudentsAdminPage() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const list = useLoad(() => api.get(`/students?q=${encodeURIComponent(q)}&page=${page}&size=20`), [q, page]);
  return (
    <>
      <PageHeader title="Estudiantes" subtitle={`${fmtNum(list.data?.total)} registros`} />
      <Card>
        <input className={`${inputCls} mb-4 max-w-sm`} placeholder="Buscar por código o nombre" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <ErrorAlert error={list.error} />
        {list.loading ? <Spinner label="Cargando estudiantes" /> : !list.error && (
          <Table head={['Código', 'Nombre', 'Carrera', 'Semestre', 'Estado']} empty={!list.data?.items?.length}>
            {list.data?.items?.map((s: any) => (
              <tr key={s.id}>
                <td className="px-3 py-2 font-mono text-xs">{s.code}</td>
                <td className="px-3 py-2">{s.firstName} {s.lastName}</td>
                <td className="px-3 py-2">{s.careerId}</td>
                <td className="px-3 py-2">{s.semester}</td>
                <td className="px-3 py-2"><Badge tone={s.status === 'ACTIVO' ? 'green' : 'slate'}>{s.status}</Badge></td>
              </tr>
            ))}
          </Table>
        )}
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Anterior</Button>
          <Button variant="secondary" disabled={(list.data?.items?.length ?? 0) < 20} onClick={() => setPage(page + 1)}>Siguiente</Button>
        </div>
      </Card>
    </>
  );
}

export function SectionsAdminPage() {
  const enrollment = useLoad(() => api.get<{ period: string }>('/enrollment/stats'));
  const period = enrollment.data?.period;
  const sections = useLoad(() => period ? api.get('/academic/sections?period=' + encodeURIComponent(period)) : Promise.resolve(null), [period]);
  const [cap, setCap] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<any>(null);
  const save = async (id: number) => {
    try {
      await api.put(`/academic/sections/${id}`, { capacity: Number(cap[id]) });
      setMsg({ ok: true, id });
      await sections.reload();
    } catch (e) {
      setMsg({ ok: false, error: e });
    }
  };
  return (
    <>
      <PageHeader title="Paralelos y cupos" subtitle={period ? "Período académico " + period : "Consulta los paralelos y los cupos del período."} />
      {msg?.ok && <Alert tone="success">Cupo actualizado (paralelo {msg.id}).</Alert>}
      {msg && !msg.ok && <ErrorAlert error={msg.error} />}
      <Card className="mt-4">
        <ErrorAlert error={enrollment.error || sections.error} />
        {enrollment.loading || sections.loading ? <Spinner label="Cargando paralelos" /> : !(enrollment.error || sections.error) && (
          <Table head={['Asignatura', 'Paralelo', 'Docente', 'Horario', 'Cupo', '']} empty={!sections.data?.items?.length}>
            {sections.data?.items?.slice(0, 120).map((s: any) => (
              <tr key={s.id}>
                <td className="px-3 py-2">{s.subjectName}</td>
                <td className="px-3 py-2">{s.parallel}</td>
                <td className="px-3 py-2">{s.teacherName}</td>
                <td className="px-3 py-2">{s.schedule}</td>
                <td className="px-3 py-2"><input className={`${inputCls} w-20`} type="number" min={1} defaultValue={s.capacity} onChange={(e) => setCap({ ...cap, [s.id]: e.target.value })} /></td>
                <td className="px-3 py-2"><Button variant="secondary" disabled={!cap[s.id]} onClick={() => save(s.id)}>Guardar</Button></td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}

export function PromotionAdminPage() {
  const results = useLoad(() => api.get('/promotion/results'));
  const [out, setOut] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const run = async () => {
    setLoading(true);
    try {
      setOut({ ok: true, data: await api.post('/promotion/run', { limit: 25 }) });
      await results.reload();
    } catch (e) {
      setOut({ ok: false, error: e });
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <PageHeader title="Promoción de semestre" subtitle="Se promueve a quien aprobó todas las asignaturas de su semestre." actions={<Button loading={loading} onClick={run}>Evaluar 25 estudiantes</Button>} />
      {out?.ok && <Alert tone="success">Evaluados {out.data.evaluated} · promovidos {out.data.promoted} {out.data.failed ? `· fallidos ${out.data.failed}` : ''}</Alert>}
      {out && !out.ok && <ErrorAlert error={out.error} />}
      <Card className="mt-4">
        <Table head={['Estudiante', 'Período', 'De', 'A', 'Estado', 'Motivo']} empty={!results.data?.items?.length}>
          {results.data?.items?.map((p: any) => (
            <tr key={p.id}>
              <td className="px-3 py-2">#{p.studentId}</td>
              <td className="px-3 py-2">{p.period}</td>
              <td className="px-3 py-2">{p.fromSemester}</td>
              <td className="px-3 py-2">{p.toSemester}</td>
              <td className="px-3 py-2"><Badge tone={p.status === 'PROMOVIDO' ? 'green' : 'amber'}>{p.status}</Badge></td>
              <td className="px-3 py-2 text-xs text-slate-600">{p.reason}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

export function ScholarshipReviewPage() {
  const [status, setStatus] = useState('');
  const list = useLoad(() => api.get(`/scholarships/applications${status ? `?status=${status}` : ''}`), [status]);
  const [msg, setMsg] = useState<any>(null);
  const decide = async (id: number, decision: string) => {
    try {
      await api.post(`/scholarships/applications/${id}/decision`, { decision, comment: decision === 'APROBADA' ? 'Cumple requisitos' : 'No cumple requisitos' });
      await list.reload();
    } catch (e) {
      setMsg(e);
    }
  };
  return (
    <>
      <PageHeader title="Revisión de becas" subtitle="Al aprobar se respeta el cupo de cada tipo de beca, aun con varios revisores a la vez." />
      <ErrorAlert error={msg} />
      <Card className="mt-2">
        <select className={`${inputCls} mb-4 max-w-xs`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Todas</option>
          {['ENVIADA', 'EN_REVISION', 'PENDIENTE_VERIFICACION', 'APROBADA', 'RECHAZADA'].map((s) => <option key={s}>{s}</option>)}
        </select>
        <Table head={['#', 'Estudiante', 'Beca', 'Promedio', 'Estado', '']}>
            {list.data?.items?.map((a: any) => (
              <tr key={a.id}>
                <td className="px-3 py-2">{a.id}</td>
                <td className="px-3 py-2">#{a.studentId}</td>
                <td className="px-3 py-2">{a.typeName}</td>
                <td className="px-3 py-2">{fmtNum(a.averageSnapshot, 2)}</td>
                <td className="px-3 py-2"><Badge tone={a.status === 'APROBADA' ? 'green' : a.status === 'RECHAZADA' ? 'red' : 'amber'}>{a.status}</Badge></td>
                <td className="px-3 py-2 text-right">
                  {!['APROBADA', 'RECHAZADA'].includes(a.status) && (
                    <span className="inline-flex gap-1">
                      <Button variant="success" onClick={() => decide(a.id, 'APROBADA')}>Aprobar</Button>
                      <Button variant="secondary" onClick={() => decide(a.id, 'RECHAZADA')}>Rechazar</Button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
        </Table>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------------------------- Bienestar
export function WelfareAgendaPage() {
  const [day, setDay] = useState(localDay(1));
  const list = useLoad(() => api.get(`/welfare/appointments?date=${day}`), [day]);
  const [sel, setSel] = useState<any>(null);
  const notes = useLoad(() => (sel ? api.get(`/welfare/appointments/${sel.id}/notes`) : Promise.resolve({ items: [] })), [sel]);
  const [note, setNote] = useState('');
  const add = async () => {
    await api.post(`/welfare/appointments/${sel.id}/notes`, { note });
    setNote('');
    await Promise.all([notes.reload(), list.reload()]);
  };
  return (
    <>
      <PageHeader title="Agenda de Bienestar" subtitle="Las notas clínicas solo son visibles para el personal de Bienestar (acceso restringido por rol)." />
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3" title="Citas del día" actions={<input type="date" aria-label="Fecha de las citas" className={inputCls} value={day} onChange={(e) => { setSel(null); setDay(e.target.value); }} />}>
          <ErrorAlert error={list.error} />
          {list.loading ? <Spinner label="Cargando citas" /> : !list.error && (
            <Table head={['Hora', 'Profesional', 'Estudiante', 'Tipo', 'Estado']} empty={!list.data?.items?.length}>
            {list.data?.items?.map((a: any) => (
              <tr key={a.id} className={sel?.id === a.id ? 'bg-uleam-50' : 'cursor-pointer hover:bg-slate-50'} onClick={() => setSel(a)}>
                <td className="px-3 py-2">{fmtTime(a.startsAt)}</td>
                <td className="px-3 py-2">{a.professional}</td>
                <td className="px-3 py-2">{a.studentName ?? `#${a.studentId}`}</td>
                <td className="px-3 py-2">{a.kind}</td>
                <td className="px-3 py-2"><Badge tone={a.status === 'AGENDADA' ? 'blue' : a.status === 'ATENDIDA' ? 'green' : 'slate'}>{a.status}</Badge></td>
              </tr>
            ))}
            </Table>
          )}
        </Card>
        <Card className="lg:col-span-2" title={sel ? `Historial · cita #${sel.id}` : 'Seleccione una cita'}>
          {sel && (
            <>
              <ErrorAlert error={notes.error} />
              <ul className="mb-4 space-y-2">
                {notes.data?.items?.map((n: any) => <li key={n.id} className="rounded-lg bg-slate-50 p-3 text-sm">{n.note}<div className="text-xs text-slate-400">{fmtDateTime(n.createdAt)}</div></li>)}
              </ul>
              <Field label="Nueva nota clínica"><textarea className={inputCls} rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
              <Button className="mt-2" disabled={!note} onClick={add}>Guardar y marcar atendida</Button>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
