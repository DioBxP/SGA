import { useRef, useState } from 'react';
import { BookOpenCheck, CheckCircle2, ClipboardList, Lock, Search } from 'lucide-react';
import { api, call, ApiError } from '@/lib/api';
import { Alert, Badge, Button, Card, Field, Spinner, inputCls, useLoad } from '@/components/ui';
import { ActionResult, StudentConfirm, StudentEmpty, StudentLoadError, StudentPageHeader, studentSearch, type ActionFeedback } from '@/components/StudentPortal';
import { cn, fmtDateTime } from '@/lib/utils';
import { hosted } from '@/lib/deployment';

type Id = number | string;

interface EnrollmentRecord {
  id: Id;
  subjectName: string;
  parallel: string;
  schedule: string;
  status: string;
  createdAt: string;
}

export type StudentEnrollments = { items: EnrollmentRecord[]; period: string };

interface EnrollmentSection {
  id: Id;
  parallel: string;
  schedule: string;
  capacity: number;
  available: number;
}

interface EnrollmentSubject {
  id: Id;
  code: string;
  name: string;
  semester: number;
  credits: number;
  enrolledSectionId: Id | null;
  canEnroll: boolean;
  prerequisites: { code: string; name: string; passed: boolean }[];
  sections: EnrollmentSection[];
}

type EnrollmentOffer = { period: string; subjects: EnrollmentSubject[] };
type EnrollmentLock = { enforced: boolean; expiresInSeconds?: number; note?: string; degraded?: boolean };

export function EnrollmentPage() {
  const offer = useLoad(() => api.get<EnrollmentOffer>('/enrollment/offer'));
  const mine = useLoad(() => api.get<StudentEnrollments>('/enrollment/mine'));
  const lock = useLoad(() => api.post<EnrollmentLock>('/enrollment/lock'));
  const [query, setQuery] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [pending, setPending] = useState<{ type: 'enroll' | 'cancel'; id: Id } | null>(null);
  const [toCancel, setToCancel] = useState<EnrollmentRecord | null>(null);
  const [feedback, setFeedback] = useState<ActionFeedback>({});
  const acting = useRef(false);
  const keys = useRef(new Map<Id, string>());
  const period = offer.data?.period ?? mine.data?.period;
  const subjects = offer.data?.subjects ?? [];
  const search = studentSearch(query);
  const matching = subjects.filter((subject) =>
    studentSearch(subject.name + ' ' + subject.code).includes(search) &&
    (!availableOnly || (subject.canEnroll && subject.sections.some((section) => section.available > 0))),
  );
  const records = mine.data?.items ?? [];

  async function enroll(sectionId: Id) {
    if (acting.current || !lock.data || lock.error) return;
    acting.current = true;
    setPending({ type: 'enroll', id: sectionId });
    setFeedback({});
    try {
      const key = keys.current.get(sectionId) ?? crypto.randomUUID();
      keys.current.set(sectionId, key);
      const result = await call<{ replay?: boolean }>('POST', '/enrollment/enrollments', { sectionId: Number(sectionId) }, { 'Idempotency-Key': key });
      keys.current.delete(sectionId);
      setFeedback({ message: result.data.replay ? 'Ya tenías esta matrícula registrada.' : 'Matrícula confirmada.', target: result.target });
      await Promise.all([offer.reload(), mine.reload()]);
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'NEGOCIO') keys.current.delete(sectionId);
      setFeedback({ error });
      await offer.reload();
    } finally {
      acting.current = false;
      setPending(null);
    }
  }

  async function cancel(record: EnrollmentRecord) {
    if (acting.current) return;
    acting.current = true;
    setToCancel(null);
    setPending({ type: 'cancel', id: record.id });
    setFeedback({});
    try {
      await api.del('/enrollment/enrollments/' + record.id);
      setFeedback({ message: 'Se canceló la matrícula de ' + record.subjectName + '.' });
      await Promise.all([offer.reload(), mine.reload()]);
    } catch (error) {
      setFeedback({ error });
    } finally {
      acting.current = false;
      setPending(null);
    }
  }

  return (
    <div className="space-y-5">
      <StudentPageHeader title="Matrícula" icon={BookOpenCheck} description="Busca una asignatura, compara horarios y elige un paralelo con cupo."
        actions={period && <Badge tone="blue">Período {period}</Badge>} />
      {lock.loading && !lock.data && <Spinner label="Habilitando matrícula en este dispositivo" />}
      <StudentLoadError error={lock.error} retry={() => void lock.reload()} />
      {lock.data?.enforced && !lock.error && (
        <Alert title="Matrícula habilitada en este dispositivo">
          <Lock className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
          El acceso se reservó para esta sesión por {Math.ceil((lock.data.expiresInSeconds ?? 0) / 60)} minutos.
        </Alert>
      )}
      {lock.data?.degraded && <Alert tone="warn">El control de dispositivo está temporalmente indisponible.</Alert>}
      {!hosted && lock.data?.note && <Alert>{lock.data.note}</Alert>}
      <ActionResult feedback={feedback} />
      <Card title="Oferta académica" actions={<a href="#mis-matriculas" className="text-sm font-semibold text-uleam-700 hover:underline">Ver mis matrículas</a>}>
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-full max-w-sm">
            <Field label="Buscar asignatura">
              <span className="relative block">
                <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-500" aria-hidden="true" />
                <input className={cn(inputCls, 'pl-9')} type="search" placeholder="Nombre o código" value={query} onChange={(event) => setQuery(event.target.value)} />
              </span>
            </Field>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-uleam-700" checked={availableOnly} onChange={(event) => setAvailableOnly(event.target.checked)} />
            Solo asignaturas en las que puedo matricularme
          </label>
        </div>
      </Card>
      <StudentLoadError error={offer.error} retry={() => void offer.reload()} />
      {offer.loading && !offer.data ? <Spinner label="Cargando oferta académica" /> : matching.length > 0 ? (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {matching.map((subject) => (
            <Card key={subject.id} title={subject.name}
              subtitle={subject.code + ' · ' + subject.credits + ' créditos · Semestre ' + subject.semester}
              actions={subject.enrolledSectionId != null ? <Badge tone="green">Matriculada</Badge> : !subject.canEnroll ? <Badge tone="amber">Prerrequisito pendiente</Badge> : null}>
              {subject.prerequisites.length > 0 && (
                <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                  <span>Prerrequisitos</span>
                  {subject.prerequisites.map((prerequisite) => (
                    <Badge key={prerequisite.code} tone={prerequisite.passed ? 'green' : 'amber'}>
                      {prerequisite.code} · {prerequisite.passed ? 'Aprobado' : 'Pendiente'}
                    </Badge>
                  ))}
                </div>
              )}
              <ul className="space-y-2">
                {subject.sections.map((section) => {
                  const selected = String(subject.enrolledSectionId) === String(section.id);
                  const full = section.available <= 0;
                  return (
                    <li key={section.id} className={cn('flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3', selected ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200')}>
                      <div className="min-w-0 flex-1 basis-36">
                        <p className="text-sm font-semibold text-slate-900">Paralelo {section.parallel}</p>
                        <p className="break-words text-sm text-slate-600">{section.schedule}</p>
                        <p className="mt-1 text-xs text-slate-600">{Math.max(0, section.available)} de {section.capacity} cupos libres</p>
                      </div>
                      {selected ? <Badge tone="green"><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Tu paralelo</Badge> : (
                        <Button type="button" variant="secondary" disabled={!subject.canEnroll || full || !!pending || !!lock.error || !lock.data || offer.loading}
                          loading={pending?.type === 'enroll' && pending.id === section.id} onClick={() => void enroll(section.id)}>
                          {full ? 'Sin cupo' : 'Matricularme'}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {subject.sections.length === 0 && <p className="text-sm text-slate-600">Aún no hay paralelos publicados.</p>}
            </Card>
          ))}
        </div>
      ) : !offer.error && (
        <StudentEmpty icon={BookOpenCheck}
          title={subjects.length ? 'Ninguna asignatura coincide con los filtros' : 'No hay asignaturas ofertadas en este período'}
          action={subjects.length ? <Button type="button" variant="secondary" onClick={() => { setQuery(''); setAvailableOnly(false); }}>Limpiar filtros</Button> : undefined} />
      )}
      <div id="mis-matriculas" className="scroll-mt-20">
        <Card title="Mis matrículas del período">
          <StudentLoadError error={mine.error} retry={() => void mine.reload()} />
          {mine.loading && !mine.data ? <Spinner label="Cargando matrículas" /> : records.length ? (
            <ul className="divide-y divide-slate-100">
              {records.map((record) => (
                <li key={record.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1 basis-44">
                    <p className="break-words text-sm font-semibold text-slate-900">{record.subjectName}</p>
                    <p className="mt-1 text-sm text-slate-600">Paralelo {record.parallel} · {record.schedule}</p>
                    <p className="mt-1 text-xs text-slate-500">{fmtDateTime(record.createdAt)}</p>
                  </div>
                  <Badge tone={record.status === 'CONFIRMADA' ? 'green' : 'slate'}>
                    {record.status === 'CONFIRMADA' ? 'Confirmada' : record.status === 'CANCELADA' ? 'Cancelada' : record.status}
                  </Badge>
                  {record.status === 'CONFIRMADA' && (
                    <Button type="button" variant="ghost" disabled={!!pending || mine.loading}
                      loading={pending?.type === 'cancel' && pending.id === record.id} onClick={() => setToCancel(record)}>
                      Cancelar matrícula
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : !mine.error && (
            <StudentEmpty icon={ClipboardList} title="Aún no tienes matrículas en este período" />
          )}
        </Card>
      </div>
      {toCancel && (
        <StudentConfirm title="¿Cancelar esta matrícula?"
          description={'Se liberará tu cupo en ' + toCancel.subjectName + ', paralelo ' + toCancel.parallel + '.'}
          label="Cancelar matrícula" onCancel={() => setToCancel(null)} onConfirm={() => void cancel(toCancel)} />
      )}
    </div>
  );
}
