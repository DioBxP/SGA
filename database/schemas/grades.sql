-- Servicio de CALIFICACIONES: registro, consulta, actualización autorizada e historial.
CREATE TABLE IF NOT EXISTS grades (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, subject_id bigint NOT NULL, section_id bigint, period text NOT NULL,
  partial1 numeric(4,2) CHECK (partial1 BETWEEN 0 AND 10), partial2 numeric(4,2) CHECK (partial2 BETWEEN 0 AND 10),
  final_exam numeric(4,2) CHECK (final_exam BETWEEN 0 AND 10), average numeric(4,2),
  status text NOT NULL DEFAULT 'EN_CURSO' CHECK (status IN ('EN_CURSO','APROBADO','REPROBADO')),
  updated_by bigint, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS una_nota_por_materia_periodo ON grades (student_id, subject_id, period);
CREATE TABLE IF NOT EXISTS grade_history (
  id bigserial PRIMARY KEY, grade_id bigint NOT NULL REFERENCES grades(id), field text NOT NULL,
  old_value numeric(4,2), new_value numeric(4,2), changed_by bigint NOT NULL, changed_at timestamptz NOT NULL DEFAULT now()
);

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
