-- Servicio de GIMNASIO: horarios, capacidad por turno, reservas y cancelaciones.
CREATE TABLE IF NOT EXISTS gym_slots (
  id bigserial PRIMARY KEY, area text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  capacity int NOT NULL, taken int NOT NULL DEFAULT 0, CONSTRAINT cupo_gym CHECK (taken >= 0 AND taken <= capacity)
);
CREATE INDEX IF NOT EXISTS gym_slots_time ON gym_slots (starts_at);
CREATE TABLE IF NOT EXISTS gym_reservations (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, slot_id bigint NOT NULL REFERENCES gym_slots(id),
  status text NOT NULL DEFAULT 'ACTIVA' CHECK (status IN ('ACTIVA','CANCELADA','ASISTIO')),
  idempotency_key uuid UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), cancelled_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS una_reserva_por_turno ON gym_reservations (student_id, slot_id) WHERE status = 'ACTIVA';

-- Patrón outbox (eventos publicados tras el COMMIT) y consumo idempotente
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (id) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (event_id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
