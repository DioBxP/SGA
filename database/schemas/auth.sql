-- Servicio de AUTENTICACIÓN: dueño de usuarios, sesiones, dispositivos e intentos de acceso.
CREATE TABLE IF NOT EXISTS users (
  id bigserial PRIMARY KEY, username text NOT NULL UNIQUE, password_hash text NOT NULL, full_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('student','teacher','academic_admin','welfare_staff','infra_admin')),
  student_id bigint, teacher_id bigint, active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS account_creation_audit (
  id bigserial PRIMARY KEY, actor_id bigint NOT NULL REFERENCES users(id),
  user_id bigint NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY, user_id bigint NOT NULL REFERENCES users(id), device_id text, device_label text, ip text,
  user_agent text, created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL, revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS sessions_active ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE TABLE IF NOT EXISTS login_attempts (
  id bigserial PRIMARY KEY, username text NOT NULL, ip text, success boolean NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_recent ON login_attempts (username, created_at DESC);
CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO settings (key, value) VALUES ('max_active_sessions', '2'), ('lockout_failed_attempts', '5'), ('lockout_minutes', '5')
  ON CONFLICT DO NOTHING;

-- Patrón outbox (eventos publicados tras el COMMIT) y consumo idempotente
CREATE TABLE IF NOT EXISTS outbox (
  id bigserial PRIMARY KEY, type text NOT NULL, payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (id) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (event_id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
