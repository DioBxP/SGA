-- =====================================================================
-- SGA LEGACY: base de datos COMPARTIDA del monolito.
-- Todos los módulos leen y escriben todas las tablas. Las reglas de
-- negocio (cupos, duplicados) se validan solo en el código de la app,
-- como en muchos sistemas antiguos. No hay restricciones UNIQUE de
-- negocio ni CHECK de cupo: esa es la deuda técnica que se documenta.
-- =====================================================================

-- AUTENTICACIÓN
CREATE TABLE IF NOT EXISTS users (
  id            bigserial PRIMARY KEY,
  username      text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  full_name     text NOT NULL,
  role          text NOT NULL,
  student_id    bigint,
  teacher_id    bigint,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  id           uuid PRIMARY KEY,
  user_id      bigint NOT NULL,
  device_id    text,
  device_label text,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE TABLE IF NOT EXISTS login_attempts (
  id         bigserial PRIMARY KEY,
  username   text NOT NULL,
  ip         text,
  success    boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ESTUDIANTES
CREATE TABLE IF NOT EXISTS students (
  id             bigserial PRIMARY KEY,
  code           text NOT NULL UNIQUE,
  first_name     text NOT NULL,
  last_name      text NOT NULL,
  email          text NOT NULL,
  career_id      bigint NOT NULL,
  semester       int NOT NULL,
  status         text NOT NULL DEFAULT 'ACTIVO',
  enrolled_since date NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- GESTIÓN ACADÉMICA
CREATE TABLE IF NOT EXISTS faculties (id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL);
CREATE TABLE IF NOT EXISTS careers (
  id bigserial PRIMARY KEY, faculty_id bigint NOT NULL, code text NOT NULL UNIQUE, name text NOT NULL, semesters int NOT NULL
);
CREATE TABLE IF NOT EXISTS teachers (
  id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, first_name text NOT NULL, last_name text NOT NULL,
  email text NOT NULL, faculty_id bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS subjects (
  id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, credits int NOT NULL,
  semester int NOT NULL, faculty_id bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS prerequisites (
  subject_id bigint NOT NULL, prerequisite_id bigint NOT NULL, PRIMARY KEY (subject_id, prerequisite_id)
);
CREATE TABLE IF NOT EXISTS sections (
  id bigserial PRIMARY KEY, subject_id bigint NOT NULL, period text NOT NULL, parallel text NOT NULL,
  teacher_id bigint, schedule text NOT NULL, room text NOT NULL, capacity int NOT NULL
);

-- MATRÍCULAS (sin UNIQUE de negocio: el código valida con SELECT antes del INSERT)
CREATE TABLE IF NOT EXISTS enrollments (
  id           bigserial PRIMARY KEY,
  student_id   bigint NOT NULL,
  period       text NOT NULL,
  subject_id   bigint NOT NULL,
  section_id   bigint NOT NULL,
  status       text NOT NULL DEFAULT 'CONFIRMADA',
  created_at   timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS legacy_enr_student ON enrollments (student_id, period);
CREATE INDEX IF NOT EXISTS legacy_enr_section ON enrollments (section_id, status);

-- CALIFICACIONES
CREATE TABLE IF NOT EXISTS grades (
  id         bigserial PRIMARY KEY,
  student_id bigint NOT NULL,
  subject_id bigint NOT NULL,
  section_id bigint,
  period     text NOT NULL,
  partial1   numeric(4,2),
  partial2   numeric(4,2),
  final_exam numeric(4,2),
  average    numeric(4,2),
  status     text NOT NULL DEFAULT 'EN_CURSO',
  updated_by bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS legacy_grades_student ON grades (student_id);
CREATE TABLE IF NOT EXISTS grade_history (
  id bigserial PRIMARY KEY, grade_id bigint NOT NULL, field text NOT NULL, old_value numeric(4,2),
  new_value numeric(4,2), changed_by bigint NOT NULL, changed_at timestamptz NOT NULL DEFAULT now()
);

-- PROMOCIÓN
CREATE TABLE IF NOT EXISTS promotions (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, period text NOT NULL, from_semester int NOT NULL,
  to_semester int NOT NULL, status text NOT NULL, reason text, evaluated_at timestamptz NOT NULL DEFAULT now()
);

-- BIENESTAR
CREATE TABLE IF NOT EXISTS welfare_slots (
  id bigserial PRIMARY KEY, kind text NOT NULL, professional text NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, capacity int NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS appointments (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, slot_id bigint NOT NULL, kind text NOT NULL,
  reason text, status text NOT NULL DEFAULT 'AGENDADA', created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE TABLE IF NOT EXISTS clinical_notes (
  id bigserial PRIMARY KEY, appointment_id bigint NOT NULL, author_user_id bigint NOT NULL,
  note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

-- BECAS
CREATE TABLE IF NOT EXISTS scholarship_types (
  id bigserial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, description text NOT NULL,
  min_average numeric(4,2) NOT NULL, quota int NOT NULL
);
CREATE TABLE IF NOT EXISTS scholarship_applications (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, type_id bigint NOT NULL, period text NOT NULL,
  status text NOT NULL DEFAULT 'ENVIADA', average_snapshot numeric(4,2), justification text,
  submitted_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz, decided_by bigint, decision_comment text
);

-- GIMNASIO
CREATE TABLE IF NOT EXISTS gym_slots (
  id bigserial PRIMARY KEY, area text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  capacity int NOT NULL
);
CREATE TABLE IF NOT EXISTS gym_reservations (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, slot_id bigint NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVA', created_at timestamptz NOT NULL DEFAULT now(), cancelled_at timestamptz
);

-- NOTIFICACIONES
CREATE TABLE IF NOT EXISTS notifications (
  id bigserial PRIMARY KEY, student_id bigint NOT NULL, type text NOT NULL, title text NOT NULL,
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz
);
CREATE INDEX IF NOT EXISTS legacy_notif_student ON notifications (student_id, created_at DESC);

-- CONTROL DE MIGRACIÓN (Strangler Fig): un dominio migrado queda en solo lectura en el monolito
CREATE TABLE IF NOT EXISTS domain_flags (
  domain     text PRIMARY KEY,
  read_only  boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
