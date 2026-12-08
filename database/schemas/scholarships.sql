-- Servicio de BECAS: tipos, solicitudes, requisitos, seguimiento y decisión.
CREATE TABLE IF NOT EXISTS scholarship_types (
  id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, description text NOT NULL,
  min_average numeric(4,2) NOT NULL, quota int NOT NULL
);
CREATE TABLE IF NOT EXISTS scholarship_applications (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, type_id bigint NOT NULL REFERENCES scholarship_types(id),
  period text NOT NULL, status text NOT NULL DEFAULT 'ENVIADA'
    CHECK (status IN ('ENVIADA','EN_REVISION','PENDIENTE_VERIFICACION','APROBADA','RECHAZADA')),
  average_snapshot numeric(4,2), justification text, submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz, decided_by bigint, decision_comment text, UNIQUE (student_id, type_id, period)
);

-- Patrón outbox (eventos publicados tras el COMMIT) y consumo idempotente
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (id) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (event_id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
