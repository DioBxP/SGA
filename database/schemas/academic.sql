-- Servicio de GESTIÓN ACADÉMICA: facultades, carreras, docentes, asignaturas, prerrequisitos y paralelos.
CREATE TABLE IF NOT EXISTS faculties (id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL);
CREATE TABLE IF NOT EXISTS careers (
  id bigserial PRIMARY KEY, faculty_id bigint NOT NULL REFERENCES faculties(id), code text NOT NULL UNIQUE,
  name text NOT NULL, semesters int NOT NULL
);
CREATE TABLE IF NOT EXISTS teachers (
  id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, first_name text NOT NULL, last_name text NOT NULL,
  email text NOT NULL, faculty_id bigint NOT NULL REFERENCES faculties(id)
);
CREATE TABLE IF NOT EXISTS subjects (
  id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, credits int NOT NULL CHECK (credits > 0),
  semester int NOT NULL, faculty_id bigint NOT NULL REFERENCES faculties(id)
);
CREATE TABLE IF NOT EXISTS prerequisites (
  subject_id bigint NOT NULL REFERENCES subjects(id), prerequisite_id bigint NOT NULL REFERENCES subjects(id),
  PRIMARY KEY (subject_id, prerequisite_id), CHECK (subject_id <> prerequisite_id)
);
CREATE TABLE IF NOT EXISTS sections (
  id bigserial PRIMARY KEY, subject_id bigint NOT NULL REFERENCES subjects(id), period text NOT NULL,
  parallel text NOT NULL, teacher_id bigint REFERENCES teachers(id), schedule text NOT NULL, room text NOT NULL,
  capacity int NOT NULL CHECK (capacity > 0), UNIQUE (subject_id, period, parallel)
);

-- Patrón outbox (eventos publicados tras el COMMIT) y consumo idempotente
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (id) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (event_id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
