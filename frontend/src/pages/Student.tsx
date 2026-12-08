import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpenCheck, Dumbbell, Stethoscope, HandCoins, Lock, CheckCircle2 } from 'lucide-react';
import { api, call, session, ApiError } from '@/lib/api';
import { Alert, Badge, Button, Card, ErrorAlert, Field, PageHeader, Spinner, Stat, Table, TargetBadge, inputCls, useLoad } from '@/components/ui';
import { fmtDate, fmtDateTime, fmtNum, fmtTime, localDay } from '@/lib/utils';

// ------------------------------------------------------------------------------------- Panel
export function StudentDashboard() {
  const me = useLoad(() => api.get('/students/me'));
  const summary = useLoad(() => api.get(`/grades/students/${session.user!.studentId}/summary`));
  const mine = useLoad(() => api.get('/enrollment/mine'));
  const notes = useLoad(() => api.get('/notifications/mine'));
  const s = me.data;
  return (
    <>
      <PageHeader title={s ? `Hola, ${s.firstName}` : 'Mi panel'} subtitle={s && `${s.code} · ${s.careerName ?? `Carrera ${s.careerId}`} · ${s.semester}.º semestre · ${s.status}`} />
      <ErrorAlert error={me.error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Promedio general" value={fmtNum(summary.data?.average, 2)} hint="Asignaturas cerradas" />
        <Stat label="Asignaturas aprobadas" value={summary.data?.passedSubjectIds?.length ?? '—'} />
        <Stat label={`Matrículas ${mine.data?.period ?? ''}`} value={mine.data?.items?.filter((e: any) => e.status === 'CONFIRMADA').length ?? '—'} />
        <Stat label="Avisos sin leer" value={notes.data?.items?.filter((n: any) => !n.readAt).length ?? '—'} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card title="Accesos rápidos" className="lg:col-span-1">
          <div className="grid gap-2">
            {[['/matricula', 'Matricularme', BookOpenCheck], ['/citas', 'Agendar cita médica', Stethoscope], ['/gimnasio', 'Reservar gimnasio', Dumbbell], ['/becas', 'Solicitar beca', HandCoins]].map(([to, l, I]: any) => (
              <Link key={to} to={to} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-sm hover:border-uleam-300 hover:bg-uleam-50">
                <I className="h-4 w-4 text-uleam-600" /> {l}
              </Link>
            ))}
          </div>
        </Card>
        <Card title="Últimos avisos" className="lg:col-span-2" actions={<Link className="text-sm text-uleam-700" to="/notificaciones">Ver todos</Link>}>
          {notes.loading ? <Spinner /> : (
            <ul className="divide-y divide-slate-100">
              {notes.data?.items?.slice(0, 6).map((n: any) => (
                <li key={n.id} className="py-2.5">
                  <div className="flex items-center gap-2 text-sm font-medium">{!n.readAt && <span className="h-2 w-2 rounded-full bg-uleam-500" />}{n.title} <Badge>{n.type}</Badge></div>
                  <div className="text-sm text-slate-600">{n.body}</div>
                  <div className="text-xs text-slate-400">{fmtDateTime(n.createdAt)}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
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
      <PageHeader title={`Matrícula ${offer.data?.period ?? ''}`} subtitle="Elija un paralelo por asignatura. Los cupos se reservan de forma atómica: si dos estudiantes piden el último cupo, solo uno lo obtiene." />
      <div className="mb-4 space-y-3">
        {lock && (lock.enforced
          ? <Alert tone="info" title="Matrícula abierta en este dispositivo"><Lock className="mr-1 inline h-3.5 w-3.5" />Otros dispositivos con su usuario no podrán matricular durante {Math.round(lock.expiresInSeconds / 60)} minutos.</Alert>
          : <Alert tone="warn" title="Control de dispositivo no activo">{lock.note ?? 'Redis no disponible: la base de datos sigue impidiendo duplicados.'}</Alert>)}
        <ErrorAlert error={lockErr} />
        {result && (result.ok
          ? <Alert tone="success" title={result.msg}>Respondió: <TargetBadge target={result.target} /></Alert>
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
export function ScholarshipsPage() {
  const types = useLoad(() => api.get('/scholarships/types'));
  const mine = useLoad(() => api.get('/scholarships/applications/mine'));
  const [typeId, setTypeId] = useState('');
  const [just, setJust] = useState('');
  const [msg, setMsg] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const submit = async () => {
    setLoading(true);
    try {
      const r = await call('POST', '/scholarships/applications', { typeId: Number(typeId), justification: just });
      setMsg({ ok: true, status: r.data.status, target: r.target });
      setJust('');
      await mine.reload();
    } catch (e) {
      setMsg({ ok: false, error: e });
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <PageHeader title="Becas" subtitle="El promedio se verifica con el servicio de Calificaciones. Si no responde, la solicitud se guarda como pendiente de verificación." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Nueva solicitud">
          <div className="space-y-3">
            <Field label="Tipo de beca">
              <select className={inputCls} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                <option value="">Seleccione…</option>
                {types.data?.items?.map((t: any) => <option key={t.id} value={t.id}>{t.name} (mín. {fmtNum(t.minAverage, 2)})</option>)}
              </select>
            </Field>
            <Field label="Justificación"><textarea className={inputCls} rows={4} value={just} onChange={(e) => setJust(e.target.value)} maxLength={2000} /></Field>
            {msg?.ok && <Alert tone={msg.status === 'PENDIENTE_VERIFICACION' ? 'warn' : 'success'} title={`Solicitud ${msg.status}`}>Respondió: <TargetBadge target={msg.target} /></Alert>}
            {msg && !msg.ok && <ErrorAlert error={msg.error} />}
            <Button disabled={!typeId} loading={loading} onClick={submit}>Enviar solicitud</Button>
          </div>
        </Card>
        <Card title="Mis solicitudes">
          <Table head={['Beca', 'Período', 'Promedio', 'Estado']} empty={!mine.data?.items?.length}>
            {mine.data?.items?.map((a: any) => (
              <tr key={a.id}>
                <td className="px-3 py-2">{a.typeName}</td>
                <td className="px-3 py-2">{a.period}</td>
                <td className="px-3 py-2">{fmtNum(a.averageSnapshot, 2)}</td>
                <td className="px-3 py-2"><Badge tone={a.status === 'APROBADA' ? 'green' : a.status === 'RECHAZADA' ? 'red' : 'amber'}>{a.status}</Badge></td>
              </tr>
            ))}
          </Table>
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
export function NotificationsPage() {
  const notes = useLoad(() => api.get('/notifications/mine'));
  const read = async (id: number) => {
    await api.post(`/notifications/${id}/read`).catch(() => undefined);
    await notes.reload();
  };
  return (
    <>
      <PageHeader title="Notificaciones" subtitle="Avisos generados por eventos de matrícula, notas, citas, gimnasio y becas." />
      <Card>
        {notes.loading ? <Spinner /> : (
          <ul className="divide-y divide-slate-100">
            {notes.data?.items?.map((n: any) => (
              <li key={n.id} className="flex items-start justify-between gap-4 py-3">
                <div>
                  <div className="text-sm font-medium">{n.title} <Badge>{n.type}</Badge></div>
                  <div className="text-sm text-slate-600">{n.body}</div>
                  <div className="text-xs text-slate-400">{fmtDateTime(n.createdAt)}</div>
                </div>
                {!n.readAt && <Button variant="ghost" onClick={() => read(n.id)}>Marcar leída</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

export function SessionsPage() {
  const s = useLoad(() => api.get('/auth/sessions'));
  const revoke = async (id: string) => {
    await api.del(`/auth/sessions/${id}`).catch(() => undefined);
    await s.reload();
  };
  return (
    <>
      <PageHeader title="Mis sesiones y dispositivos" subtitle="Cierre las sesiones que no reconozca. El servicio nuevo de Autenticación las revoca al instante; el monolito no puede hacerlo." />
      {s.data && (s.data.enforced
        ? <Alert tone="info">Límite de sesiones activas: <b>{s.data.limit}</b>.</Alert>
        : <Alert tone="warn">Autenticación aún responde desde el monolito: no hay límite de sesiones ni revocación inmediata.</Alert>)}
      <Card className="mt-4">
        <Table head={['Dispositivo', 'IP', 'Inicio', '']} empty={!s.data?.sessions?.length}>
          {s.data?.sessions?.map((x: any) => (
            <tr key={x.id}>
              <td className="px-3 py-2">{x.deviceLabel ?? 'Desconocido'}</td>
              <td className="px-3 py-2 font-mono text-xs">{x.ip}</td>
              <td className="px-3 py-2">{fmtDateTime(x.createdAt)}</td>
              <td className="px-3 py-2 text-right"><Button variant="ghost" onClick={() => revoke(x.id)}>Cerrar</Button></td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
