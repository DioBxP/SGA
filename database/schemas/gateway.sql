-- API GATEWAY (Strangler Fig): tabla de rutas por dominio, auditoría y ejecuciones de migración.
CREATE TABLE IF NOT EXISTS routes (
  domain text PRIMARY KEY, target text NOT NULL CHECK (target IN ('legacy','new')),
  phase int NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text
);
CREATE TABLE IF NOT EXISTS route_events (
  id bigserial PRIMARY KEY, domain text NOT NULL, action text NOT NULL, from_target text, to_target text,
  actor text, details jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS migration_runs (
  id bigserial PRIMARY KEY, domain text NOT NULL, kind text NOT NULL CHECK (kind IN ('migrate','verify','rollback')),
  status text NOT NULL, details jsonb, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
