-- Servicio de NOTIFICACIONES: consume eventos de los demás servicios y genera avisos.
CREATE TABLE IF NOT EXISTS notifications (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, type text NOT NULL, title text NOT NULL, body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz
);
CREATE INDEX IF NOT EXISTS notif_student ON notifications (student_id, created_at DESC);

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
