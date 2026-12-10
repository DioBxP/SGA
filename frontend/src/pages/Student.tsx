import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight, Award, Bell, BookOpenCheck, CalendarDays, ClipboardList, Dumbbell, GraduationCap, HandCoins, KeyRound, Monitor, Stethoscope, TrendingUp,
} from 'lucide-react';
import { api, session } from '@/lib/api';
import { Alert, Badge, Button, Card, ErrorAlert, Field, Spinner, Stat, Table, inputCls, useLoad } from '@/components/ui';
import { ActionResult, StudentConfirm, StudentEmpty, StudentIcon, StudentLoadError, StudentPageHeader, type ActionFeedback } from '@/components/StudentPortal';
import { cn, fmtDateTime, fmtNum } from '@/lib/utils';
import type { StudentEnrollments } from '@/pages/StudentEnrollment';

export { EnrollmentPage } from '@/pages/StudentEnrollment';
export { AppointmentsPage, GymPage } from '@/pages/StudentBooking';

type Id = number | string;
type Items<T> = { items: T[] };
type Decimal = number | string | null;

interface StudentProfile {
  firstName: string;
  careerName?: string | null;
  careerId?: Id;
  code: string;
  semester: number;
}

const STUDENT_LINKS = [
  { to: '/notas', label: 'Calificaciones', description: 'Parciales, promedios e historial', icon: GraduationCap },
  { to: '/becas', label: 'Becas', description: 'Solicitudes y seguimiento', icon: HandCoins },
  { to: '/citas', label: 'Citas de bienestar', description: 'Atención médica y psicológica', icon: Stethoscope },
  { to: '/gimnasio', label: 'Gimnasio', description: 'Horarios y reservas', icon: Dumbbell },
];

function StudentLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1.5 rounded-md py-1 text-sm font-semibold text-uleam-700 hover:underline">
      {children} <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}

function formatDecimal(value: Decimal | undefined) {
  return value === null || value === undefined ? '—' : fmtNum(Number(value), 2);
}

export function StudentDashboard() {
  const studentId = session.user?.studentId;
  const student = useLoad(() => api.get<StudentProfile>('/students/me'));
  const summary = useLoad(() => studentId == null
    ? Promise.resolve(null)
    : api.get<{ average: Decimal; passedSubjectIds: Id[] }>('/grades/students/' + studentId + '/summary'), [studentId]);
  const enrollment = useLoad(() => api.get<StudentEnrollments>('/enrollment/mine'));
  const notes = useLoad(() => api.get<Items<StudentNotice>>('/notifications/mine'));
  const info = student.data;
  const studentName = info?.firstName ?? session.user?.fullName.trim().split(/\s+/)[0];
  const career = info?.careerName ?? (info?.careerId != null ? 'Carrera ' + info.careerId : null);
  const confirmed = enrollment.data?.items.filter((item) => item.status === 'CONFIRMADA');
  const recent = notes.data?.items.slice(0, 3) ?? [];
  const unread = notes.data?.items.filter((notice) => !notice.readAt).length;

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-2xl bg-uleam-900 px-5 py-7 text-white shadow-pop sm:px-8 sm:py-9">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_#26629b_0%,_transparent_70%)]" aria-hidden="true" />
        <div className="pointer-events-none absolute -right-20 -top-28 hidden h-80 w-80 rounded-full border border-white/10 ring-[40px] ring-white/[0.03] sm:block" aria-hidden="true" />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div>
            {enrollment.data?.period && (
              <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-uleam-100">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> Período {enrollment.data.period}
              </p>
            )}
            <h1 className="text-3xl font-bold tracking-tight sm:text-[2.65rem]">{studentName ? 'Hola, ' + studentName : 'Mi panel'}</h1>
            {info && (
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-uleam-100">
                {career && <span>{career}</span>}
                <span>Semestre {info.semester}</span>
                <span>Código {info.code}</span>
              </div>
            )}
          </div>
          <Link to="/matricula" className="group inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-uleam-900 shadow-sm transition-colors hover:bg-uleam-50">
            <BookOpenCheck className="h-4 w-4" aria-hidden="true" /> Ir a matrícula <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </section>
      <StudentLoadError error={student.error || summary.error} retry={() => void Promise.all([student.reload(), summary.reload()])} />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card title="Mis clases del período" actions={<>{confirmed && <Badge tone="blue">{confirmed.length} confirmadas</Badge>}<StudentLink to="/matricula">Ver matrícula</StudentLink></>}>
          <StudentLoadError error={enrollment.error} retry={() => void enrollment.reload()} />
          {enrollment.loading && !enrollment.data ? <Spinner label="Cargando matrículas" /> : confirmed?.length ? (
            <ul className="divide-y divide-slate-100">
              {confirmed.slice(0, 4).map((item) => (
                <li key={item.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                  <StudentIcon icon={BookOpenCheck} />
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-slate-900">{item.subjectName}</p>
                    <p className="mt-1 text-sm text-slate-600">Paralelo {item.parallel} · {item.schedule}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : !enrollment.error && (
            <StudentEmpty icon={ClipboardList} title="Sin matrículas confirmadas" description="Consulta la oferta para ver las asignaturas y los cupos de tu período." />
          )}
        </Card>
        <Card title="Últimos avisos" actions={<>{unread != null && <Badge tone={unread ? "blue" : "slate"}>{unread} sin leer</Badge>}<StudentLink to="/notificaciones">Ver avisos</StudentLink></>}>
          <StudentLoadError error={notes.error} retry={() => void notes.reload()} />
          {notes.loading && !notes.data ? <Spinner label="Cargando avisos" /> : recent.length ? (
            <ul className="divide-y divide-slate-100">
              {recent.map((notice) => <NoticeRow key={notice.id} notice={notice} />)}
            </ul>
          ) : !notes.error && (
            <StudentEmpty icon={Bell} title="Aún no tienes avisos" />
          )}
        </Card>
      </div>
      <section aria-label="Resumen de calificaciones" className="grid gap-3 sm:grid-cols-2">
        <Stat icon={TrendingUp} label="Promedio general" value={formatDecimal(summary.data?.average)} hint="Asignaturas con nota final" />
        <Stat icon={Award} label="Asignaturas aprobadas" value={summary.data?.passedSubjectIds?.length ?? '—'} />
      </section>
      <section aria-labelledby="student-services">
        <h2 id="student-services" className="mb-3 text-lg font-bold text-uleam-900">Trámites y consultas</h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {STUDENT_LINKS.map(({ to, label, description, icon }) => (
            <li key={to}>
              <Link to={to} className="group flex h-full items-center gap-3 rounded-xl border border-slate-200/90 bg-white p-3 shadow-card transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-uleam-200 hover:shadow-card-hover">
                <StudentIcon icon={icon} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-900">{label}</span>
                  <span className="mt-0.5 block text-xs leading-5 text-slate-600">{description}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-uleam-700 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

interface StudentGrade {
  id: Id;
  subjectId: Id;
  period: string;
  partial1: Decimal;
  partial2: Decimal;
  finalExam: Decimal;
  average: Decimal;
  status: string;
}

const GRADE_STATUS = {
  APROBADO: { label: 'Aprobada', tone: 'green' },
  REPROBADO: { label: 'Reprobada', tone: 'red' },
  EN_CURSO: { label: 'En curso', tone: 'blue' },
} as const;

const GRADE_COLUMNS = [
  { key: 'partial1', label: 'Parcial 1' },
  { key: 'partial2', label: 'Parcial 2' },
  { key: 'finalExam', label: 'Examen final' },
  { key: 'average', label: 'Promedio' },
] as const;

function GradeStatus({ status }: { status: string }) {
  const info = GRADE_STATUS[status as keyof typeof GRADE_STATUS];
  return <Badge tone={info?.tone}>{info?.label ?? status}</Badge>;
}

export function GradesPage() {
  const grades = useLoad(() => api.get<Items<StudentGrade>>('/grades/mine'));
  const subjects = useLoad(() => api.get<Items<{ id: Id; name: string; code: string }>>('/academic/subjects'));
  const [period, setPeriod] = useState('');
  const [status, setStatus] = useState('');
  const names = useMemo(() => new Map(subjects.data?.items.map((subject) => [String(subject.id), subject.name])), [subjects.data]);
  const records = grades.data?.items ?? [];
  const periods = [...new Set(records.map((grade) => grade.period))].sort((a, b) => b.localeCompare(a));
  const visiblePeriods = (period ? periods.filter((item) => item === period) : periods)
    .map((item) => ({ period: item, grades: records.filter((grade) => grade.period === item && (!status || grade.status === status)) }))
    .filter((item) => item.grades.length > 0);
  const getName = (id: Id) => names.get(String(id)) ?? 'Asignatura ' + id;

  return (
    <div className="space-y-5">
      <StudentPageHeader title="Notas e historial" icon={GraduationCap}
        description="Consulta tus parciales, el examen final y el resultado de cada asignatura. Se aprueba con 7,00." />
      <Card title="Filtrar calificaciones">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Período">
            <select className={inputCls} value={period} onChange={(event) => setPeriod(event.target.value)}>
              <option value="">Todos los períodos</option>
              {periods.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </Field>
          <Field label="Estado">
            <select className={inputCls} value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">Todos los estados</option>
              {Object.entries(GRADE_STATUS).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
            </select>
          </Field>
        </div>
      </Card>
      <StudentLoadError error={grades.error} retry={() => void grades.reload()} />
      <StudentLoadError error={subjects.error} retry={() => void subjects.reload()} />
      {grades.loading && !grades.data ? <Spinner label="Cargando calificaciones" /> : visiblePeriods.length ? (
        visiblePeriods.map((group) => (
          <Card key={group.period} title={'Período ' + group.period}>
            <div className="hidden md:block">
              <Table head={['Asignatura', ...GRADE_COLUMNS.map((column) => column.label), 'Estado']}>
                {group.grades.map((grade) => (
                  <tr key={grade.id}>
                    <th scope="row" className="px-3 py-3 font-medium text-slate-900">{getName(grade.subjectId)}</th>
                    {GRADE_COLUMNS.map(({ key }) => (
                      <td key={key} className={cn('px-3 py-3 tabular-nums', key === 'average' && 'font-semibold text-uleam-900')}>{formatDecimal(grade[key])}</td>
                    ))}
                    <td className="px-3 py-3"><GradeStatus status={grade.status} /></td>
                  </tr>
                ))}
              </Table>
            </div>
            <ul className="space-y-3 md:hidden">
              {group.grades.map((grade) => (
                <li key={grade.id} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{getName(grade.subjectId)}</h3>
                    <GradeStatus status={grade.status} />
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-2">
                    {GRADE_COLUMNS.map(({ key, label }) => (
                      <div key={key} className="rounded-lg bg-slate-50 p-2">
                        <dt className="text-xs text-slate-600">{label}</dt>
                        <dd className={cn('text-sm tabular-nums text-uleam-900', key === 'average' && 'font-semibold')}>{formatDecimal(grade[key])}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </Card>
        ))
      ) : !grades.error && (
        <StudentEmpty icon={GraduationCap}
          title={records.length ? 'No hay calificaciones con estos filtros' : 'Aún no tienes calificaciones publicadas'}
          action={records.length ? <Button type="button" variant="secondary" onClick={() => { setPeriod(''); setStatus(''); }}>Limpiar filtros</Button> : undefined} />
      )}
    </div>
  );
}

interface ScholarshipType {
  id: Id;
  name: string;
  minAverage: number | string;
  description?: string | null;
}

interface ScholarshipApplication {
  id: Id;
  typeName: string;
  period: string;
  averageSnapshot: Decimal;
  status: string;
  createdAt?: string;
}

const SCHOLARSHIP_STATUS = {
  ENVIADA: { label: 'Enviada', tone: 'blue' },
  PENDIENTE_VERIFICACION: { label: 'Pendiente de verificación', tone: 'amber' },
  APROBADA: { label: 'Aprobada', tone: 'green' },
  RECHAZADA: { label: 'Rechazada', tone: 'red' },
} as const;

function scholarshipStatus(status: string) {
  return SCHOLARSHIP_STATUS[status as keyof typeof SCHOLARSHIP_STATUS];
}

export function ScholarshipsPage() {
  const types = useLoad(() => api.get<Items<ScholarshipType>>('/scholarships/types'));
  const mine = useLoad(() => api.get<Items<ScholarshipApplication>>('/scholarships/applications/mine'));
  const [typeId, setTypeId] = useState('');
  const [justification, setJustification] = useState('');
  const [status, setStatus] = useState('');
  const [filter, setFilter] = useState('');
  const [actionError, setActionError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const options = types.data?.items ?? [];
  const selected = options.find((type) => String(type.id) === typeId);
  const applications = mine.data?.items ?? [];
  const visible = filter ? applications.filter((application) => application.status === filter) : applications;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || submittingRef.current) return;
    submittingRef.current = true;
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
      setFilter('');
      await mine.reload();
    } catch (error) {
      setActionError(error);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <>
      <StudentPageHeader title="Becas" icon={HandCoins} description="Consulta los requisitos, envía una solicitud y sigue su estado." />
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card title="Nueva solicitud">
          {types.loading && !types.data ? <Spinner label="Cargando tipos de beca" /> : types.error ? (
            <StudentLoadError error={types.error} retry={() => void types.reload()} />
          ) : options.length === 0 ? (
            <StudentEmpty icon={HandCoins} title="No hay becas publicadas por ahora" />
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <Field label="Tipo de beca">
                <select className={inputCls} value={typeId} onChange={(event) => setTypeId(event.target.value)} disabled={submitting} required>
                  <option value="" disabled>Selecciona un tipo de beca</option>
                  {options.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
                </select>
              </Field>
              {selected && (
                <div className="rounded-xl bg-uleam-50 p-3 text-sm text-uleam-900">
                  <p>Promedio mínimo requerido <strong>{formatDecimal(selected.minAverage)}</strong></p>
                  {selected.description && <p className="mt-1 text-slate-700">{selected.description}</p>}
                </div>
              )}
              <Field label="Justificación" hint={'Opcional · ' + justification.length.toLocaleString('es-EC') + ' de 2.000 caracteres'}>
                <textarea className={inputCls} rows={4} value={justification} onChange={(event) => setJustification(event.target.value)} maxLength={2000} disabled={submitting} />
              </Field>
              {status && (
                <Alert tone="success" title="Solicitud registrada">
                  {status === 'PENDIENTE_VERIFICACION' ? 'Tu promedio se verificará cuando esté disponible el servicio de calificaciones.' : (scholarshipStatus(status)?.label ?? status)}
                </Alert>
              )}
              <ErrorAlert error={actionError} />
              <Button type="submit" disabled={!selected} loading={submitting}>Enviar solicitud</Button>
            </form>
          )}
        </Card>
        <Card title="Mis solicitudes" actions={mine.data && <Badge tone="blue">{applications.length} {applications.length === 1 ? 'solicitud' : 'solicitudes'}</Badge>}>
          <div className="space-y-4">
            <StudentLoadError error={mine.error} retry={() => void mine.reload()} />
            {applications.length > 0 && (
              <Field label="Filtrar por estado">
                <select className={inputCls} value={filter} onChange={(event) => setFilter(event.target.value)}>
                  <option value="">Todos los estados</option>
                  {Object.entries(SCHOLARSHIP_STATUS).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
                </select>
              </Field>
            )}
            {mine.loading && !mine.data ? <Spinner label="Cargando solicitudes" /> : visible.length > 0 ? (
              <ul className="space-y-2">
                {visible.map((application) => {
                  const state = scholarshipStatus(application.status);
                  return (
                    <li key={application.id} className="rounded-xl border border-slate-200 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="min-w-0 break-words text-sm font-semibold text-slate-900">{application.typeName}</p>
                        <Badge tone={state?.tone}>{state?.label ?? application.status}</Badge>
                      </div>
                      <p className="mt-2 text-sm text-slate-600">
                        Período {application.period} · Promedio {application.averageSnapshot == null ? 'por verificar' : formatDecimal(application.averageSnapshot)}
                      </p>
                      {application.createdAt && <p className="mt-1 text-xs text-slate-500">Enviada el {fmtDateTime(application.createdAt)}</p>}
                    </li>
                  );
                })}
              </ul>
            ) : !mine.error && (
              <StudentEmpty icon={HandCoins}
                title={applications.length ? 'No tienes solicitudes con este estado' : 'Aún no has enviado solicitudes de beca'} />
            )}
          </div>
        </Card>
      </div>
    </>
  );
}

interface StudentNotice {
  id: Id;
  title: string;
  type: string;
  body: string;
  createdAt: string;
  readAt: string | null;
}

function NoticeRow({ notice, actions, showType = false }: {
  notice: StudentNotice;
  actions?: ReactNode;
  showType?: boolean;
}) {
  return (
    <li className="flex flex-wrap items-start gap-3 py-4 first:pt-0 last:pb-0 sm:flex-nowrap">
      <StudentIcon icon={Bell} />
      <div className="min-w-0 flex-1 basis-40 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="break-words text-sm font-semibold text-slate-900">{notice.title}</p>
          {showType && notice.type && <Badge>{notice.type.replace(/_/g, ' ')}</Badge>}
          {!notice.readAt && <Badge tone="blue">Sin leer</Badge>}
        </div>
        <p className="break-words text-sm leading-6 text-slate-600">{notice.body}</p>
        <time dateTime={notice.createdAt} className="block text-xs text-slate-500">{fmtDateTime(notice.createdAt)}</time>
      </div>
      {actions}
    </li>
  );
}

export function NotificationsPage() {
  const notes = useLoad(() => api.get<Items<StudentNotice>>('/notifications/mine'));
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [reading, setReading] = useState<Id | null>(null);
  const [readError, setReadError] = useState<unknown>(null);
  const acting = useRef(false);
  const items = notes.data?.items ?? [];
  const unread = items.filter((notice) => !notice.readAt);
  const visible = unreadOnly ? unread : items;

  async function markRead(id: Id) {
    if (acting.current) return;
    acting.current = true;
    setReading(id);
    setReadError(null);
    try {
      await api.post('/notifications/' + id + '/read');
      const readAt = new Date().toISOString();
      notes.setData((current) => current && ({
        ...current,
        items: current.items.map((notice) => notice.id === id ? { ...notice, readAt } : notice),
      }));
    } catch (error) {
      setReadError(error);
    } finally {
      acting.current = false;
      setReading(null);
    }
  }

  return (
    <>
      <StudentPageHeader title="Notificaciones" icon={Bell} description="Revisa los avisos de tus trámites académicos y de bienestar."
        actions={notes.data && <Badge tone={unread.length ? 'blue' : 'slate'}>{unread.length} sin leer</Badge>} />
      <Card title="Bandeja de avisos" actions={
        <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Filtrar avisos">
          <Button type="button" variant={unreadOnly ? 'ghost' : 'secondary'} aria-pressed={!unreadOnly} onClick={() => setUnreadOnly(false)}>Todos</Button>
          <Button type="button" variant={unreadOnly ? 'secondary' : 'ghost'} aria-pressed={unreadOnly} onClick={() => setUnreadOnly(true)}>Sin leer</Button>
        </div>
      }>
        <div className="space-y-4">
          <StudentLoadError error={notes.error} retry={() => void notes.reload()} />
          <ErrorAlert error={readError} />
          {notes.loading && !notes.data ? <Spinner label="Cargando avisos" /> : visible.length ? (
            <ul className="divide-y divide-slate-200">
              {visible.map((notice) => (
                <NoticeRow key={notice.id} notice={notice} showType actions={!notice.readAt && (
                  <Button type="button" variant="secondary" loading={reading === notice.id} disabled={reading !== null || notes.loading}
                    onClick={() => void markRead(notice.id)}>
                    Marcar como leído
                  </Button>
                )} />
              ))}
            </ul>
          ) : !notes.error && (
            <StudentEmpty icon={Bell} title={unreadOnly ? 'Estás al día con tus avisos' : 'Aún no tienes avisos'}
              action={unreadOnly && items.length > 0 ? <Button type="button" variant="secondary" onClick={() => setUnreadOnly(false)}>Ver todos</Button> : undefined} />
          )}
        </div>
      </Card>
    </>
  );
}

interface StudentSession {
  id: string;
  deviceLabel: string | null;
  ip: string | null;
  createdAt: string;
  lastSeenAt?: string | null;
}

export function SessionsPage() {
  const navigate = useNavigate();
  const sessions = useLoad(() => api.get<{ sessions: StudentSession[]; enforced: boolean; limit: number | null }>('/auth/sessions'));
  const identity = useLoad(() => api.get<{ sessionId: string }>('/auth/me'));
  const [closing, setClosing] = useState<string | null>(null);
  const [selected, setSelected] = useState<StudentSession | null>(null);
  const [feedback, setFeedback] = useState<ActionFeedback>({});
  const acting = useRef(false);
  const currentSessionId = identity.data?.sessionId;
  const devices = (sessions.data?.sessions ?? []).slice().sort((a, b) =>
    Number(b.id === currentSessionId) - Number(a.id === currentSessionId) || Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  async function revoke(id: string) {
    if (acting.current) return;
    acting.current = true;
    setSelected(null);
    setClosing(id);
    setFeedback({});
    try {
      await api.del('/auth/sessions/' + id);
      if (id === currentSessionId) {
        session.clear();
        navigate('/login', { replace: true });
        return;
      }
      sessions.setData((current) => current && ({ ...current, sessions: current.sessions.filter((item) => item.id !== id) }));
      setFeedback({ message: 'Se cerró la sesión del dispositivo.' });
    } catch (error) {
      setFeedback({ error });
    } finally {
      acting.current = false;
      setClosing(null);
    }
  }

  return (
    <>
      <StudentPageHeader title="Mis sesiones" icon={KeyRound} description="Identifica tu dispositivo actual y administra las sesiones abiertas en tu cuenta."
        actions={sessions.data && <Badge tone="blue">{devices.length} {devices.length === 1 ? 'sesión activa' : 'sesiones activas'}</Badge>} />
      <div className="space-y-4">
        {sessions.data?.enforced && sessions.data.limit != null && (
          <Alert title="Límite de dispositivos">
            Tienes <strong>{devices.length} de {sessions.data.limit}</strong> sesiones activas.
          </Alert>
        )}
        {sessions.data && !sessions.data.enforced && (
          <Alert tone="warn">En este entorno, el acceso de otros dispositivos puede seguir vigente hasta que expire su sesión.</Alert>
        )}
        <ActionResult feedback={feedback} />
        <Card title="Dispositivos conectados">
          <div className="space-y-4">
            <StudentLoadError error={sessions.error || identity.error}
              retry={() => void Promise.all([sessions.reload(), identity.reload()])} />
            {(sessions.loading || identity.loading) && !sessions.data ? <Spinner label="Cargando sesiones" /> : devices.length > 0 ? (
              <ul className="space-y-3">
                {devices.map((device) => {
                  const current = device.id === currentSessionId;
                  const address = device.ip?.split(',')[0].trim();
                  return (
                    <li key={device.id} className={cn('flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3', current ? 'border-uleam-200 bg-uleam-50/50' : 'border-slate-200')}>
                      <div className="flex min-w-0 flex-1 basis-56 gap-3">
                        <StudentIcon icon={Monitor} />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="break-words text-sm font-semibold text-slate-900">{device.deviceLabel ?? 'Dispositivo sin nombre'}</p>
                            {current && <Badge tone="blue">Este dispositivo</Badge>}
                          </div>
                          <p className="text-xs leading-5 text-slate-600">Inicio {fmtDateTime(device.createdAt)}</p>
                          {device.lastSeenAt && <p className="text-xs leading-5 text-slate-600">Última actividad {fmtDateTime(device.lastSeenAt)}</p>}
                          {address && <p className="text-xs leading-5 text-slate-600">IP <code className="break-all">{address}</code></p>}
                        </div>
                      </div>
                      <Button type="button" variant="secondary" disabled={closing !== null || !currentSessionId || sessions.loading || identity.loading}
                        loading={closing === device.id} onClick={() => setSelected(device)}>
                        {current ? 'Cerrar esta sesión' : 'Cerrar sesión'}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : !sessions.error && (
              <StudentEmpty icon={Monitor} title="No hay sesiones activas para mostrar" />
            )}
          </div>
        </Card>
      </div>
      {selected && (
        <StudentConfirm title={selected.id === currentSessionId ? '¿Cerrar tu sesión actual?' : '¿Cerrar la sesión del dispositivo?'}
          description={selected.id === currentSessionId ? 'Volverás a la pantalla de inicio de sesión.' : (selected.deviceLabel ?? 'Este dispositivo') + ' tendrá que iniciar sesión de nuevo para entrar.'}
          label="Cerrar sesión" onCancel={() => setSelected(null)} onConfirm={() => void revoke(selected.id)} />
      )}
    </>
  );
}
