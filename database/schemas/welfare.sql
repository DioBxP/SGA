-- Servicio de BIENESTAR: citas médicas y psicológicas. Historial clínico de acceso restringido.
CREATE TABLE IF NOT EXISTS welfare_slots (
  id bigserial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('MEDICA','PSICOLOGICA')), professional text NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, capacity int NOT NULL DEFAULT 1, taken int NOT NULL DEFAULT 0,
  CONSTRAINT cupo_cita CHECK (taken >= 0 AND taken <= capacity)
);
CREATE INDEX IF NOT EXISTS welfare_slots_time ON welfare_slots (kind, starts_at);
CREATE TABLE IF NOT EXISTS appointments (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, slot_id bigint NOT NULL REFERENCES welfare_slots(id),
  kind text NOT NULL, reason text, status text NOT NULL DEFAULT 'AGENDADA' CHECK (status IN ('AGENDADA','CANCELADA','ATENDIDA')),
  idempotency_key uuid UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), cancelled_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS una_cita_por_turno ON appointments (student_id, slot_id) WHERE status = 'AGENDADA';
CREATE TABLE IF NOT EXISTS clinical_notes (
  id bigserial PRIMARY KEY, appointment_id bigint NOT NULL REFERENCES appointments(id), author_user_id bigint NOT NULL,
  note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

-- Patrón outbox (eventos publicados tras el COMMIT) y consumo idempotente
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (id) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (event_id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
