import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookOpenCheck, Dumbbell, Stethoscope, HandCoins, Lock, CheckCircle2, GraduationCap, Bell, Monitor } from 'lucide-react';
import { api, call, session, ApiError } from '@/lib/api';
import { Alert, Badge, Button, Card, ErrorAlert, Field, PageHeader, Spinner, Stat, Table, TargetBadge, inputCls, useLoad } from '@/components/ui';
import { fmtDate, fmtDateTime, fmtNum, fmtTime, localDay } from '@/lib/utils';
import { hosted } from '@/lib/deployment';
import PortalLinks from '@/components/PortalLinks';

const STUDENT_LINKS = [
  { to: '/notas', label: 'Consultar calificaciones', icon: GraduationCap },
  { to: '/citas', label: 'Agendar cita de bienestar', icon: Stethoscope },
  { to: '/gimnasio', label: 'Reservar gimnasio', icon: Dumbbell },
  { to: '/becas', label: 'Solicitar beca', icon: HandCoins },
];

export function StudentDashboard() {
  const student = useLoad(() => api.get('/students/me'));
  const summary = useLoad(() => api.get('/grades/students/' + session.user!.studentId + '/summary'));
  const enrollment = useLoad(() => api.get('/enrollment/mine'));
  const notes = useLoad(() => api.get('/notifications/mine'));
  const info = student.data;
  const studentName = info?.firstName ?? session.user?.fullName.split(' ')[0];
  const recent = notes.data?.items?.slice(0, 5) ?? [];
  const confirmed = enrollment.data?.items?.filter((item: any) => item.status === 'CONFIRMADA').length;

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-2xl border border-uleam-800 bg-uleam-900 bg-[radial-gradient(ellipse_at_top_right,_#1e507d_0%,_transparent_65%)] p-5 text-white sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            {enrollment.data?.period && <p className="mb-2 text-sm font-medium text-uleam-200">Período {enrollment.data.period}</p>}
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{studentName ? 'Hola, ' + studentName : 'Mi panel'}</h1>
            {info && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-uleam-100">
                <span>{info.careerName ?? 'Carrera ' + info.careerId}</span>
                <span className="h-1 w-1 rounded-full bg-uleam-200" aria-hidden="true" />
                <span>Semestre {info.semester}</span>
                <span className="font-mono text-uleam-200">{info.code}</span>
              </div>
            )}
          </div>
          <Link to="/matricula" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-uleam-900 hover:bg-uleam-100">
            <BookOpenCheck className="h-4 w-4" aria-hidden="true" /> Abrir matrícula
          </Link>
        </div>
      </section>
      <ErrorAlert error={student.error || summary.error || enrollment.error} />
      <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2 xl:grid-cols-4">
        <Stat label="Promedio general" value={fmtNum(summary.data?.average, 2)} hint="Asignaturas cerradas" />
        <Stat label="Asignaturas aprobadas" value={summary.data?.passedSubjectIds?.length ?? '—'} />
        <Stat label="Matrículas confirmadas" value={confirmed ?? '—'} />
        <Stat label="Avisos sin leer" value={notes.data?.items?.filter((item: any) => !item.readAt).length ?? '—'} />
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(18rem,1fr)]">
        <Card title="Últimos avisos" actions={<Link className="text-sm font-semibold text-uleam-700 hover:underline" to="/notificaciones">Ver todos</Link>}>
          {notes.loading ? <Spinner /> : notes.error ? <ErrorAlert error={notes.error} /> : recent.length > 0 ? (
            <ul className="divide-y divide-slate-100">
              {recent.map((notice: any) => (
                <li key={notice.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-uleam-50 text-uleam-700">
                    <Bell className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="break-words text-sm font-semibold text-slate-900">{notice.title}</p>
                      {!notice.readAt && <Badge tone="blue">Sin leer</Badge>}
                    </div>
                    <p className="mt-1 text-sm leading-6 text-slate-600">{notice.body}</p>
                    <time dateTime={notice.createdAt} className="text-xs text-slate-500">{fmtDateTime(notice.createdAt)}</time>
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="py-3 text-sm text-slate-600">Todavía no tienes avisos.</p>}
        </Card>
        <Card title="Trámites y servicios">
          <PortalLinks items={STUDENT_LINKS} />
        </Card>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------- Matrícula
export function EnrollmentPage() {
  const offer = useLoad(() => api.get('/enrollment/offer'));
  const mine = useLoad(() => api.get('/enrollment/mine'));
  const [lock, setLock] = useState<any>(null);
  const [lockErr, setLockErr] = useState<unknown>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [result, setResult] = useState<{ ok: boolean; msg: string; target?: string | null; error?: unknown } | null>(null);
  // Una clave de idempotencia por intento: si el estudiante hace doble clic o la red reintenta, no se duplica
  const [keys] = useState(() => new Map<number, string>());

  const claim = async () => {
    try {
      setLock(await api.post('/enrollment/lock'));
      setLockErr(null);
    } catch (e) {
      setLockErr(e);
    }
  };
  useEffect(() => {
    void claim();
  }, []);

  const enroll = async (sectionId: number) => {
    setBusy(sectionId);
    setResult(null);
    if (!keys.has(sectionId)) keys.set(sectionId, crypto.randomUUID());
    try {
      const r = await call('POST', '/enrollment/enrollments', { sectionId }, { 'Idempotency-Key': keys.get(sectionId)! });
      setResult({ ok: true, msg: r.data.replay ? 'Su matrícula ya estaba registrada (solicitud repetida, sin duplicar).' : 'Matrícula confirmada.', target: r.target });
      keys.delete(sectionId);
      await Promise.all([offer.reload(), mine.reload()]);
    } catch (e) {
      if (e instanceof ApiError && e.kind === 'NEGOCIO') keys.delete(sectionId);
      setResult({ ok: false, msg: '', error: e });
      await offer.reload();
    } finally {
      setBusy(null);
    }
  };

  const cancel = async (id: number) => {
    try {
      await api.del(`/enrollment/enrollments/${id}`);
      setResult({ ok: true, msg: 'Matrícula cancelada; el cupo quedó libre.' });
      await Promise.all([offer.reload(), mine.reload()]);
    } catch (e) {
      setResult({ ok: false, msg: '', error: e });
    }
  };

  return (
    <>
      <PageHeader
        title="Matrícula"
        subtitle="Consulta los cupos disponibles y elige un paralelo por asignatura."
        actions={offer.data?.period ? <Badge tone="blue">Período {offer.data.period}</Badge> : undefined}
      />
      <div className="mb-4 space-y-3">
        {lock && (lock.enforced
          ? <Alert tone="info" title="Matrícula abierta en este dispositivo"><Lock className="mr-1 inline h-3.5 w-3.5" />Otros dispositivos con su usuario no podrán matricular durante {Math.round(lock.expiresInSeconds / 60)} minutos.</Alert>
          : <Alert tone="warn" title="Control de dispositivo no activo">{lock.note ?? 'Redis no disponible: la base de datos sigue impidiendo duplicados.'}</Alert>)}
        <ErrorAlert error={lockErr} />
        {result && (result.ok
          ? <Alert tone="success" title={result.msg}>{!hosted && result.target && <TargetBadge target={result.target} />}</Alert>
          : <ErrorAlert error={result.error} />)}
      </div>
      {offer.loading && !offer.data ? <Spinner /> : <ErrorAlert error={offer.error} />}
      <div className="grid gap-4 lg:grid-cols-2">
        {offer.data?.subjects?.map((s: any) => (
          <Card key={s.id} title={<span>{s.name} <span className="font-mono text-xs text-slate-500">{s.code}</span></span>}
            subtitle={`${s.credits} créditos · ${s.semester}.º semestre`}
            actions={s.enrolledSectionId ? <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> Matriculado</Badge> : !s.canEnroll ? <Badge tone="red">Prerrequisito pendiente</Badge> : null}>
            {s.prerequisites.length > 0 && (
              <p className="mb-3 text-xs text-slate-500">Prerrequisitos: {s.prerequisites.map((p: any) => `${p.code} ${p.passed ? '✓' : '✗'}`).join(', ')}</p>
            )}
            <div className="space-y-2">
              {s.sections.map((x: any) => {
                const pct = Math.min(100, Math.round((x.taken / x.capacity) * 100));
                const mineHere = s.enrolledSectionId === x.id;
                return (
                  <div key={x.id} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2">
                    <div className="w-8 text-center text-lg font-semibold text-uleam-700">{x.parallel}</div>
                    <div className="flex-1">
                      <div className="text-sm">{x.schedule}</div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-100"><div className={pct >= 100 ? 'h-full bg-red-500' : pct > 80 ? 'h-full bg-amber-500' : 'h-full bg-emerald-500'} style={{ width: `${pct}%` }} /></div>
                      <div className="mt-0.5 text-xs text-slate-500">{x.available} de {x.capacity} cupos libres</div>
                    </div>
                    {mineHere ? (
                      <Button variant="secondary" onClick={() => cancel(s.enrollmentId)}>Cancelar</Button>
                    ) : (
                      <Button disabled={!s.canEnroll || x.available <= 0} loading={busy === x.id} onClick={() => enroll(x.id)}>{x.available <= 0 ? 'Sin cupo' : 'Matricular'}</Button>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        ))}
      </div>
      <Card title="Mis matrículas del período" className="mt-6">
        <Table head={['Asignatura', 'Paralelo', 'Horario', 'Estado', 'Fecha']} empty={!mine.data?.items?.length}>
          {mine.data?.items?.map((e: any) => (
            <tr key={e.id}>
              <td className="px-3 py-2">{e.subjectName}</td>
              <td className="px-3 py-2">{e.parallel}</td>
              <td className="px-3 py-2">{e.schedule}</td>
              <td className="px-3 py-2"><Badge tone={e.status === 'CONFIRMADA' ? 'green' : 'slate'}>{e.status}</Badge></td>
              <td className="px-3 py-2">{fmtDateTime(e.createdAt)}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------------------------- Notas
export function GradesPage() {
  const grades = useLoad(() => api.get('/grades/mine'));
  const subjects = useLoad(() => api.get('/academic/subjects'));
  const names = useMemo(() => new Map((subjects.data?.items ?? []).map((s: any) => [s.id, s])), [subjects.data]);
  const byPeriod = useMemo(() => {
    const m = new Map<string, any[]>();
    for (const g of grades.data?.items ?? []) m.set(g.period, [...(m.get(g.period) ?? []), g]);
    return [...m.entries()];
  }, [grades.data]);
  return (
    <>
      <PageHeader title="Notas e historial académico" subtitle="Promedio = (parcial 1 + parcial 2 + examen final) / 3. Se aprueba con 7,00." />
      <ErrorAlert error={grades.error} />
      {grades.loading ? <Spinner /> : byPeriod.map(([period, items]) => (
        <Card key={period} title={`Período ${period}`} className="mb-4">
          <Table head={['Asignatura', 'Parcial 1', 'Parcial 2', 'Final', 'Promedio', 'Estado']}>
            {items.map((g: any) => (
              <tr key={g.id}>
                <td className="px-3 py-2">{(names.get(g.subjectId) as any)?.name ?? `Asignatura ${g.subjectId}`}</td>
                <td className="px-3 py-2 tabular-nums">{fmtNum(g.partial1, 2)}</td>
                <td className="px-3 py-2 tabular-nums">{fmtNum(g.partial2, 2)}</td>
                <td className="px-3 py-2 tabular-nums">{fmtNum(g.finalExam, 2)}</td>
                <td className="px-3 py-2 font-semibold tabular-nums">{fmtNum(g.average, 2)}</td>
                <td className="px-3 py-2"><Badge tone={g.status === 'APROBADO' ? 'green' : g.status === 'REPROBADO' ? 'red' : 'blue'}>{g.status}</Badge></td>
              </tr>
            ))}
          </Table>
        </Card>
      ))}
    </>
  );
}

// ------------------------------------------------------------------------------------- Becas
interface ScholarshipType {
  id: number | string;
  name: string;
  minAverage: number | string;
}

interface ScholarshipApplication {
  id: number | string;
  typeName: string;
  period: string;
  averageSnapshot: number | string | null;
  status: string;
}

const SCHOLARSHIP_STATUS: Record<string, string> = {
  ENVIADA: 'Enviada',
  PENDIENTE_VERIFICACION: 'Pendiente de verificación',
  APROBADA: 'Aprobada',
  RECHAZADA: 'Rechazada',
};

export function ScholarshipsPage() {
  const types = useLoad(() => api.get<{ items: ScholarshipType[] }>('/scholarships/types'));
  const mine = useLoad(() => api.get<{ items: ScholarshipApplication[] }>('/scholarships/applications/mine'));
  const [typeId, setTypeId] = useState('');
  const [justification, setJustification] = useState('');
  const [status, setStatus] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const options = types.data?.items ?? [];
  const selected = options.find((type) => String(type.id) === typeId);
  const applications = mine.data?.items ?? [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || submitting) return;

    setSubmitting(true);
    setActionError(null);
    setStatus('');
    try {
      const application = await api.post<Pick<ScholarshipApplication, 'status'>>('/scholarships/applications', {
        typeId: Number(selected.id),
        justification: justification.trim(),
      });
      setStatus(application.status);
      setTypeId('');
      setJustification('');
      await mine.reload();
    } catch (error) {
      setActionError(error);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <PageHeader title="Becas" subtitle="Solicita una beca y consulta el estado de tus trámites." />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card title="Nueva solicitud">
          {types.loading ? (
            <Spinner label="Cargando tipos de beca" />
          ) : types.error ? (
            <ErrorAlert error={types.error} />
          ) : options.length === 0 ? (
            <p className="text-sm text-slate-600">En este momento no hay tipos de beca publicados.</p>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <Field label="Tipo de beca">
                <select className={inputCls} value={typeId} onChange={(event) => setTypeId(event.target.value)} disabled={submitting} required>
                  <option value="" disabled>Selecciona un tipo de beca</option>
                  {options.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                </select>
              </Field>
              {selected && <p className="text-sm text-slate-600">Promedio mínimo requerido: <strong>{fmtNum(Number(selected.minAverage), 2)}</strong>.</p>}
              <Field label="Justificación" hint="Opcional · Máximo 2.000 caracteres">
                <textarea className={inputCls} rows={4} value={justification} onChange={(event) => setJustification(event.target.value)} maxLength={2000} disabled={submitting} />
              </Field>
              {status && (
                <Alert tone="success" title="Solicitud registrada">
                  {status === 'PENDIENTE_VERIFICACION' ? 'El promedio se verificará cuando el servicio de calificaciones esté disponible.' : (SCHOLARSHIP_STATUS[status] ?? status)}
                </Alert>
              )}
              <ErrorAlert error={actionError} />
              <Button type="submit" disabled={!selected} loading={submitting}>Enviar solicitud</Button>
            </form>
          )}
        </Card>
        <Card title="Mis solicitudes">
          <ErrorAlert error={mine.error} />
          {mine.loading && !mine.data ? (
            <Spinner label="Cargando solicitudes" />
          ) : applications.length > 0 ? (
            <ul className="divide-y divide-slate-200">
              {applications.map((application) => (
                <li key={application.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 break-words text-sm font-semibold text-slate-900">{application.typeName}</p>
                    <Badge tone={application.status === 'APROBADA' ? 'green' : application.status === 'RECHAZADA' ? 'red' : 'blue'}>
                      {SCHOLARSHIP_STATUS[application.status] ?? application.status}
                    </Badge>
                  </div>
                  <p className="text-sm text-slate-600">
                    Período {application.period} · Promedio {application.averageSnapshot === null ? 'por verificar' : fmtNum(Number(application.averageSnapshot), 2)}
                  </p>
                </li>
              ))}
            </ul>
          ) : !mine.error && (
            <p className="text-sm text-slate-600">Todavía no has enviado solicitudes de beca.</p>
          )}
        </Card>
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------------- Citas y gimnasio (mismo patrón de turnos con cupo)
function SlotBooking({ kind }: { kind: 'welfare' | 'gym' }) {
  const [day, setDay] = useState(localDay(1));
  const [type, setType] = useState('MEDICA');
  const [reason, setReason] = useState('');
  const isGym = kind === 'gym';
  const slots = useLoad(() => api.get(isGym ? `/gym/slots?date=${day}` : `/welfare/slots?kind=${type}&date=${day}`), [day, type]);
  const mine = useLoad(() => api.get(isGym ? '/gym/reservations/mine' : '/welfare/appointments/mine'));
  const [msg, setMsg] = useState<any>(null);
  const book = async (id: number) => {
    try {
      const r = await call('POST', isGym ? '/gym/reservations' : '/welfare/appointments', isGym ? { slotId: id } : { slotId: id, reason }, { 'Idempotency-Key': crypto.randomUUID() });
      setMsg({ ok: true, target: r.target });
      await Promise.all([slots.reload(), mine.reload()]);
    } catch (e) {
      setMsg({ ok: false, error: e });
    }
  };
  const cancel = async (id: number) => {
    try {
      await api.del(isGym ? `/gym/reservations/${id}` : `/welfare/appointments/${id}`);
      await Promise.all([slots.reload(), mine.reload()]);
    } catch (e) {
      setMsg({ ok: false, error: e });
    }
  };
  const days = Array.from({ length: 10 }, (_, i) => localDay(i + 1));
  return (
    <>
      <PageHeader title={isGym ? 'Gimnasio' : 'Citas de bienestar'} subtitle={isGym ? 'Reserve un turno de una hora. Cada turno tiene capacidad limitada.' : 'Citas médicas y psicológicas. Su historial clínico solo lo ve el personal de Bienestar.'} />
      <Card className="mb-6">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Día">
            <select className={inputCls} value={day} onChange={(e) => setDay(e.target.value)}>
              {days.map((d) => <option key={d} value={d}>{fmtDate(`${d}T12:00:00-05:00`)}</option>)}
            </select>
          </Field>
          {!isGym && (
            <>
              <Field label="Tipo">
                <select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="MEDICA">Médica</option>
                  <option value="PSICOLOGICA">Psicológica</option>
                </select>
              </Field>
              <Field label="Motivo (opcional)"><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
            </>
          )}
        </div>
        <div className="mt-4">
          {msg?.ok && <Alert tone="success" title="Reserva confirmada">Respondió: <TargetBadge target={msg.target} /></Alert>}
          {msg && !msg.ok && <ErrorAlert error={msg.error} />}
        </div>
        {slots.loading ? <Spinner /> : <ErrorAlert error={slots.error} />}
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {slots.data?.items?.map((s: any) => (
            <div key={s.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <div>
                <div className="font-medium">{fmtTime(s.startsAt)} · {isGym ? s.area : s.professional}</div>
                <div className="text-xs text-slate-500">{s.available} de {s.capacity} libres</div>
              </div>
              <Button variant="secondary" disabled={s.available <= 0} onClick={() => book(s.id)}>{s.available <= 0 ? 'Lleno' : 'Reservar'}</Button>
            </div>
          ))}
          {slots.data && !slots.data.items?.length && <p className="text-sm text-slate-500">No hay turnos ese día.</p>}
        </div>
      </Card>
      <Card title={isGym ? 'Mis reservas' : 'Mis citas'}>
        <Table head={['Fecha', isGym ? 'Área' : 'Profesional', 'Estado', '']} empty={!mine.data?.items?.length}>
          {mine.data?.items?.map((r: any) => (
            <tr key={r.id}>
              <td className="px-3 py-2">{fmtDateTime(r.startsAt)}</td>
              <td className="px-3 py-2">{isGym ? r.area : r.professional}</td>
              <td className="px-3 py-2"><Badge tone={['ACTIVA', 'AGENDADA'].includes(r.status) ? 'green' : 'slate'}>{r.status}</Badge></td>
              <td className="px-3 py-2 text-right">{['ACTIVA', 'AGENDADA'].includes(r.status) && <Button variant="ghost" onClick={() => cancel(r.id)}>Cancelar</Button>}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
export const AppointmentsPage = () => <SlotBooking kind="welfare" />;
export const GymPage = () => <SlotBooking kind="gym" />;

// ------------------------------------------------------------------------------------- Notificaciones y sesiones
interface StudentNotice {
  id: number | string;
  title: string;
  type: string;
  body: string;
  createdAt: string;
  readAt: string | null;
}

export function NotificationsPage() {
  const notes = useLoad(() => api.get<{ items: StudentNotice[] }>('/notifications/mine'));
  const [reading, setReading] = useState<StudentNotice['id'] | null>(null);
  const [readError, setReadError] = useState<unknown>(null);
  const items = notes.data?.items ?? [];

  async function markRead(id: StudentNotice['id']) {
    if (reading !== null) return;
    setReading(id);
    setReadError(null);
    try {
      await api.post('/notifications/' + id + '/read');
      const readAt = new Date().toISOString();
      notes.setData((current) => current && ({
        items: current.items.map((notice) => notice.id === id ? { ...notice, readAt } : notice),
      }));
    } catch (error) {
      setReadError(error);
    } finally {
      setReading(null);
    }
  }

  return (
    <>
      <PageHeader title="Notificaciones" subtitle="Consulta los avisos de tus trámites académicos y de bienestar." />
      <Card>
        <ErrorAlert error={readError || notes.error} />
        {notes.loading && !notes.data ? (
          <Spinner label="Cargando notificaciones" />
        ) : items.length > 0 ? (
          <ul className="divide-y divide-slate-200">
            {items.map((notice) => (
              <li key={notice.id} className="flex flex-wrap items-start gap-3 py-4 first:pt-0 last:pb-0 sm:flex-nowrap">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-uleam-50 text-uleam-700" aria-hidden="true">
                  <Bell className="h-4 w-4" />
                </span>
                <div className="min-w-[min(13rem,100%)] flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="break-words text-sm font-semibold text-slate-900">{notice.title}</p>
                    <Badge>{notice.type}</Badge>
                    {!notice.readAt && <Badge tone="blue">Sin leer</Badge>}
                  </div>
                  <p className="break-words text-sm leading-6 text-slate-600">{notice.body}</p>
                  <time dateTime={notice.createdAt} className="block text-xs text-slate-500">{fmtDateTime(notice.createdAt)}</time>
                </div>
                {!notice.readAt && (
                  <Button
                    type="button"
                    variant="secondary"
                    loading={reading === notice.id}
                    disabled={reading !== null}
                    onClick={() => void markRead(notice.id)}
                  >
                    Marcar como leída
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : !notes.error && (
          <p className="text-sm text-slate-600">Todavía no tienes notificaciones.</p>
        )}
      </Card>
    </>
  );
}

interface StudentSession {
  id: string;
  deviceLabel: string | null;
  ip: string | null;
  createdAt: string;
}

export function SessionsPage() {
  const navigate = useNavigate();
  const sessions = useLoad(() => api.get<{ sessions: StudentSession[]; enforced: boolean; limit: number | null }>('/auth/sessions'));
  const identity = useLoad(() => api.get<{ sessionId: string }>('/auth/me'));
  const [closing, setClosing] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<unknown>(null);
  const devices = sessions.data?.sessions ?? [];
  const currentSessionId = identity.data?.sessionId;

  async function revoke(id: string) {
    if (closing !== null) return;
    setClosing(id);
    setCloseError(null);
    try {
      await api.del('/auth/sessions/' + id);
      if (id === currentSessionId) {
        session.clear();
        navigate('/login', { replace: true });
        return;
      }
      sessions.setData((current) => current && ({ ...current, sessions: current.sessions.filter((item) => item.id !== id) }));
    } catch (error) {
      setCloseError(error);
    } finally {
      setClosing(null);
    }
  }

  return (
    <>
      <PageHeader title="Mis sesiones y dispositivos" subtitle="Revisa dónde tienes una sesión activa y cierra las que no reconozcas." />
      <div className="space-y-4">
        {sessions.data && (
          sessions.data.enforced
            ? <Alert tone="info">Sesiones activas: <strong>{devices.length} de {sessions.data.limit}</strong>.</Alert>
            : <Alert tone="warn">En este entorno, el acceso de otros dispositivos puede seguir vigente hasta que expire su sesión.</Alert>
        )}
        <Card title="Dispositivos conectados">
          <ErrorAlert error={closeError || sessions.error || identity.error} />
          {sessions.loading && !sessions.data ? (
            <Spinner label="Cargando sesiones" />
          ) : devices.length > 0 ? (
            <ul className="divide-y divide-slate-200">
              {devices.map((device) => {
                const current = device.id === currentSessionId;
                const address = device.ip?.split(',')[0].trim();
                return (
                  <li key={device.id} className="flex flex-wrap items-start justify-between gap-3 py-4 first:pt-0 last:pb-0 sm:flex-nowrap">
                    <div className="flex min-w-0 gap-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-uleam-50 text-uleam-700" aria-hidden="true">
                        <Monitor className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="break-words text-sm font-semibold text-slate-900">{device.deviceLabel ?? 'Dispositivo sin nombre'}</p>
                          {current && <Badge tone="blue">Este dispositivo</Badge>}
                        </div>
                        <p className="text-xs leading-5 text-slate-600">
                          Inicio {fmtDateTime(device.createdAt)}{address && <span> · IP <code className="break-all">{address}</code></span>}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={closing !== null || !currentSessionId}
                      loading={closing === device.id}
                      onClick={() => void revoke(device.id)}
                    >
                      {current ? 'Cerrar esta sesión' : 'Cerrar sesión'}
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : !sessions.error && (
            <p className="text-sm text-slate-600">No hay sesiones activas para mostrar.</p>
          )}
        </Card>
      </div>
    </>
  );
}
