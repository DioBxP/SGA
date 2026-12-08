-- Servicio de PROMOCIÓN: evalúa el avance de semestre consultando Notas, Académico y Estudiantes.
CREATE TABLE IF NOT EXISTS promotions (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, period text NOT NULL, from_semester int NOT NULL,
  to_semester int NOT NULL, status text NOT NULL CHECK (status IN ('PROMOVIDO','NO_PROMOVIDO','PENDIENTE_VERIFICACION')),
  reason text, evaluated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (student_id, period)
);

-- Patrón outbox (eventos publicados tras el COMMIT) y consumo idempotente
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (id) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (event_id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
