-- Servicio de MATRÍCULAS. Dueño de las matrículas y del contador de cupos.
-- Las tablas *_ref son réplicas de solo lectura alimentadas por eventos de otros servicios:
-- así matrícula sigue funcionando aunque Académico, Notas o Estudiantes estén caídos.
CREATE TABLE IF NOT EXISTS sections (
  id bigint PRIMARY KEY, subject_id bigint NOT NULL, period text NOT NULL, parallel text NOT NULL,
  schedule text NOT NULL, capacity int NOT NULL, taken int NOT NULL DEFAULT 0,
  CONSTRAINT cupo_valido CHECK (taken >= 0 AND taken <= capacity)
);
CREATE INDEX IF NOT EXISTS sections_subject ON sections (subject_id, period);
CREATE TABLE IF NOT EXISTS subjects_ref (
  id bigint PRIMARY KEY, code text NOT NULL, name text NOT NULL, credits int NOT NULL, semester int NOT NULL, faculty_id bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS prerequisites_ref (subject_id bigint NOT NULL, prerequisite_id bigint NOT NULL, PRIMARY KEY (subject_id, prerequisite_id));
CREATE TABLE IF NOT EXISTS students_ref (
  id bigint PRIMARY KEY, career_id bigint NOT NULL, faculty_id bigint NOT NULL, semester int NOT NULL, status text NOT NULL
);
CREATE TABLE IF NOT EXISTS passed_subjects (student_id bigint NOT NULL, subject_id bigint NOT NULL, PRIMARY KEY (student_id, subject_id));
CREATE TABLE IF NOT EXISTS enrollments (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, period text NOT NULL, subject_id bigint NOT NULL,
  section_id bigint NOT NULL REFERENCES sections(id), status text NOT NULL DEFAULT 'CONFIRMADA'
    CHECK (status IN ('CONFIRMADA','CANCELADA')),
  idempotency_key uuid UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), cancelled_at timestamptz
);
-- Garantía principal: un estudiante solo puede tener UNA matrícula vigente por materia y período,
-- sin importar desde cuántos dispositivos o pestañas lo intente.
CREATE UNIQUE INDEX IF NOT EXISTS una_matricula_vigente ON enrollments (student_id, period, subject_id) WHERE status = 'CONFIRMADA';
CREATE INDEX IF NOT EXISTS enrollments_student ON enrollments (student_id, period);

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
