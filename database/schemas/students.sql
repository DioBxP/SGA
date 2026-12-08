-- Servicio de ESTUDIANTES: dueño de la información personal y estado académico del estudiante.
CREATE TABLE IF NOT EXISTS students (
  id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, first_name text NOT NULL, last_name text NOT NULL,
  email text NOT NULL, career_id bigint NOT NULL, semester int NOT NULL CHECK (semester BETWEEN 1 AND 12),
  status text NOT NULL DEFAULT 'ACTIVO' CHECK (status IN ('ACTIVO','INACTIVO','GRADUADO','RETIRADO')),
  enrolled_since date NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS students_career ON students (career_id, semester);

-- Patrón outbox (eventos publicados tras el COMMIT) y consumo idempotente
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (id) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (event_id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
-- Dueño actual del dominio para los consumidores de eventos (un solo escritor durante la transición)
CREATE TABLE IF NOT EXISTS service_state (key text PRIMARY KEY, value text NOT NULL);
INSERT INTO service_state (key, value) VALUES ('owner', 'legacy') ON CONFLICT DO NOTHING;
