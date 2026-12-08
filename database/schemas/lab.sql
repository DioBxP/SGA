-- SGA STRESS LAB: ejecuciones de pruebas, resultados y eventos de fallos simulados.
CREATE TABLE IF NOT EXISTS test_runs (
  id uuid PRIMARY KEY, scenario text NOT NULL, params jsonb NOT NULL, architecture text NOT NULL,
  status text NOT NULL CHECK (status IN ('EN_COLA','EJECUTANDO','COMPLETADA','FALLIDA','DETENIDA')),
  requested_by text, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
  summary jsonb, timeseries jsonb, verification jsonb, log_tail text, error text
);
CREATE TABLE IF NOT EXISTS chaos_events (
  id bigserial PRIMARY KEY, target text NOT NULL, action text NOT NULL, actor text, result text,
  details jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
