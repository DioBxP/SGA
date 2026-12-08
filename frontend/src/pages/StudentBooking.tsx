import { useRef, useState } from 'react';
import { CalendarDays, Dumbbell, Stethoscope } from 'lucide-react';
import { api, call, ApiError } from '@/lib/api';
import { Badge, Button, Card, Field, Spinner, inputCls, useLoad } from '@/components/ui';
import { ActionResult, StudentConfirm, StudentEmpty, StudentLoadError, StudentPageHeader, type ActionFeedback } from '@/components/StudentPortal';
import { cn, fmtDate, fmtDateTime, fmtTime, localDay } from '@/lib/utils';

type Id = number | string;
type Items<T> = { items: T[] };

interface BookingSlot {
  id: Id;
  startsAt: string;
  endsAt?: string;
  available: number;
  capacity: number;
  area?: string;
  professional?: string;
}

interface BookingRecord {
  id: Id;
  slotId?: Id;
  startsAt: string;
  endsAt?: string;
  status: string;
  area?: string;
  professional?: string;
  kind?: string;
}

function isActiveBooking(item: BookingRecord) {
  return item.status === 'ACTIVA' || item.status === 'AGENDADA';
}

function bookingName(item: BookingSlot | BookingRecord, isGym: boolean) {
  return isGym ? item.area ?? 'Gimnasio' : item.professional ?? 'Bienestar estudiantil';
}

function SlotAvailability({ url, day, isGym, revision, pending, booked, onBook }: {
  url: string;
  day: string;
  isGym: boolean;
  revision: number;
  pending: { type: 'book' | 'cancel'; id: Id } | null;
  booked: Set<string>;
  onBook: (id: Id) => void;
}) {
  const slots = useLoad(() => api.get<Items<BookingSlot>>(url), [url, revision]);
  const items = slots.data?.items ?? [];
  const icon = isGym ? Dumbbell : Stethoscope;

  return (
    <Card title="Turnos disponibles" subtitle={fmtDate(day + 'T12:00:00-05:00')}>
      <StudentLoadError error={slots.error} retry={() => void slots.reload()} />
      {slots.loading && !slots.data ? <Spinner label="Cargando turnos" /> : items.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
          {items.map((slot) => {
            const alreadyBooked = booked.has(String(slot.id));
            const full = slot.available <= 0;
            return (
              <li key={slot.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                <div className="min-w-0 flex-1 basis-36">
                  <p className="text-sm font-semibold text-uleam-900">
                    {fmtTime(slot.startsAt)}{slot.endsAt && ' a ' + fmtTime(slot.endsAt)}
                  </p>
                  <p className="mt-0.5 break-words text-sm text-slate-700">{bookingName(slot, isGym)}</p>
                  <p className="mt-1 text-xs text-slate-600">{Math.max(slot.available, 0)} de {slot.capacity} cupos libres</p>
                </div>
                {alreadyBooked ? <Badge tone="green">{isGym ? 'Reservado' : 'Agendada'}</Badge> : (
                  <Button type="button" variant="secondary" disabled={full || !!pending || slots.loading || !!slots.error}
                    loading={pending?.type === 'book' && pending.id === slot.id} onClick={() => onBook(slot.id)}>
                    {full ? 'Sin cupo' : isGym ? 'Reservar' : 'Agendar'}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : !slots.error && (
        <StudentEmpty icon={icon} title="No hay turnos para esta selección" description={isGym ? 'Prueba con otra fecha.' : 'Prueba con otra fecha o tipo de atención.'} />
      )}
    </Card>
  );
}

function SlotBooking({ kind }: { kind: 'welfare' | 'gym' }) {
  const [day, setDay] = useState(() => localDay(1));
  const [type, setType] = useState('MEDICA');
  const [reason, setReason] = useState('');
  const [revision, setRevision] = useState(0);
  const [tab, setTab] = useState<'upcoming' | 'history'>('upcoming');
  const [feedback, setFeedback] = useState<ActionFeedback>({});
  const [pending, setPending] = useState<{ type: 'book' | 'cancel'; id: Id } | null>(null);
  const [toCancel, setToCancel] = useState<BookingRecord | null>(null);
  const acting = useRef(false);
  const keys = useRef(new Map<Id, string>());
  const isGym = kind === 'gym';
  const icon = isGym ? Dumbbell : Stethoscope;
  const endpoint = isGym ? '/gym/reservations' : '/welfare/appointments';
  const mine = useLoad(() => api.get<Items<BookingRecord>>(endpoint + '/mine'), [endpoint]);
  const today = localDay();
  const validDay = Boolean(day && day >= today);
  const query = new URLSearchParams({ date: day });
  if (!isGym) query.set('kind', type);
  const url = (isGym ? '/gym/slots?' : '/welfare/slots?') + query.toString();
  const records = mine.data?.items ?? [];
  const now = Date.now();
  const isUpcoming = (item: BookingRecord) => isActiveBooking(item) && Date.parse(item.endsAt ?? item.startsAt) > now;
  const upcoming = records.filter(isUpcoming);
  const booked = new Set(upcoming.filter((item) => item.slotId != null).map((item) => String(item.slotId)));
  const history = records.filter((item) => !isUpcoming(item));
  const visible = tab === 'upcoming'
    ? [...upcoming].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
    : history;

  async function book(id: Id) {
    if (acting.current) return;
    acting.current = true;
    setPending({ type: 'book', id });
    setFeedback({});
    try {
      const key = keys.current.get(id) ?? crypto.randomUUID();
      keys.current.set(id, key);
      const request = isGym ? { slotId: Number(id) } : { slotId: Number(id), reason: reason.trim() };
      const result = await call('POST', endpoint, request, { 'Idempotency-Key': key });
      keys.current.delete(id);
      setFeedback({ message: isGym ? 'Reserva confirmada.' : 'Cita agendada.', target: result.target });
      setReason('');
      setTab('upcoming');
      setRevision((value) => value + 1);
      await mine.reload();
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'NEGOCIO') keys.current.delete(id);
      setFeedback({ error });
      setRevision((value) => value + 1);
      await mine.reload();
    } finally {
      acting.current = false;
      setPending(null);
    }
  }

  async function cancel(record: BookingRecord) {
    if (acting.current) return;
    acting.current = true;
    setToCancel(null);
    setPending({ type: 'cancel', id: record.id });
    setFeedback({});
    try {
      await api.del(endpoint + '/' + record.id);
      setFeedback({ message: isGym ? 'Reserva cancelada.' : 'Cita cancelada.' });
      setRevision((value) => value + 1);
      await mine.reload();
    } catch (error) {
      setFeedback({ error });
    } finally {
      acting.current = false;
      setPending(null);
    }
  }

  return (
    <div className="space-y-5">
      <StudentPageHeader title={isGym ? 'Gimnasio' : 'Citas de bienestar'} icon={icon}
        description={isGym ? 'Revisa los horarios del gimnasio y reserva un turno con cupo.' : 'Agenda una cita médica o psicológica y consulta tus citas registradas.'} />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Card title={isGym ? 'Buscar un turno' : 'Buscar una cita'}>
            <div className={cn('grid gap-3', !isGym && 'sm:grid-cols-2')}>
              <Field label="Fecha">
                <input type="date" className={inputCls} value={day} min={today} disabled={!!pending} onChange={(event) => setDay(event.target.value)} />
              </Field>
              {!isGym && (
                <Field label="Tipo de atención">
                  <select className={inputCls} value={type} disabled={!!pending} onChange={(event) => setType(event.target.value)}>
                    <option value="MEDICA">Médica</option>
                    <option value="PSICOLOGICA">Psicológica</option>
                  </select>
                </Field>
              )}
              {!isGym && (
                <div className="sm:col-span-2">
                  <Field label="Motivo de la cita" hint="Opcional · Máximo 300 caracteres">
                    <input className={inputCls} value={reason} maxLength={300} disabled={!!pending} onChange={(event) => setReason(event.target.value)} />
                  </Field>
                </div>
              )}
            </div>
          </Card>
          <ActionResult feedback={feedback} />
          {validDay ? (
            <SlotAvailability key={url} url={url} day={day} isGym={isGym} revision={revision} pending={pending} booked={booked} onBook={(id) => void book(id)} />
          ) : (
            <StudentEmpty icon={CalendarDays} title="Elige una fecha a partir de hoy" />
          )}
        </div>
        <Card title={isGym ? 'Mis reservas' : 'Mis citas'}>
          <div className="space-y-4">
            <Field label="Mostrar">
              <select className={inputCls} value={tab} onChange={(event) => setTab(event.target.value === 'history' ? 'history' : 'upcoming')}>
                <option value="upcoming">Próximas</option>
                <option value="history">Historial</option>
              </select>
            </Field>
            <StudentLoadError error={mine.error} retry={() => void mine.reload()} />
            {mine.loading && !mine.data ? <Spinner label={isGym ? 'Cargando reservas' : 'Cargando citas'} /> : visible.length ? (
              <ul className="space-y-2">
                {visible.map((item) => {
                  const active = isActiveBooking(item);
                  const expired = active && Date.parse(item.endsAt ?? item.startsAt) <= now;
                  return (
                    <li key={item.id} className="rounded-xl border border-slate-200 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-900">{bookingName(item, isGym)}</p>
                        <Badge tone={active && !expired ? 'green' : 'slate'}>
                          {expired ? 'Pasada' : item.status === 'CANCELADA' ? 'Cancelada' : active ? isGym ? 'Reservada' : 'Agendada' : item.status}
                        </Badge>
                      </div>
                      <p className="mt-1 text-sm text-slate-600">
                        {fmtDateTime(item.startsAt)}{item.endsAt && ' a ' + fmtTime(item.endsAt)}
                      </p>
                      {active && (
                        <Button type="button" variant="ghost" className="mt-2" disabled={!!pending || mine.loading}
                          loading={pending?.type === 'cancel' && pending.id === item.id} onClick={() => setToCancel(item)}>
                          {isGym ? 'Cancelar reserva' : 'Cancelar cita'}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : !mine.error && (
              <StudentEmpty icon={icon} title={tab === 'history' ? 'Aún no hay registros en el historial' : isGym ? 'No tienes próximas reservas' : 'No tienes próximas citas'} />
            )}
          </div>
        </Card>
      </div>
      {toCancel && (
        <StudentConfirm title={isGym ? '¿Cancelar la reserva?' : '¿Cancelar la cita?'}
          description={'Se liberará el turno del ' + fmtDateTime(toCancel.startsAt) + '.'}
          label={isGym ? 'Cancelar reserva' : 'Cancelar cita'} onCancel={() => setToCancel(null)} onConfirm={() => void cancel(toCancel)} />
      )}
    </div>
  );
}

export const AppointmentsPage = () => <SlotBooking kind="welfare" />;
export const GymPage = () => <SlotBooking kind="gym" />;
