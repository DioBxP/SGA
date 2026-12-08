# ADR-004 · Cupos, unicidad e idempotencia se garantizan en PostgreSQL

- **Estado:** aceptada
- **Contexto:** la prueba de concurrencia mostró que validar con SELECT y luego INSERT permite sobrecupos (18 a 20 de 20 intentos con 5 estudiantes por el último cupo) y matrículas duplicadas (doble clic: 7 a 9 registros).
- **Decisión:** en una sola transacción: `INSERT ... ON CONFLICT DO NOTHING` sobre un índice único parcial `(student_id, period, subject_id) WHERE status = 'CONFIRMADA'` y un índice único de `idempotency_key`; luego `UPDATE sections SET taken = taken + 1 WHERE id = ? AND taken < capacity` (condición y escritura en una sentencia, con bloqueo de fila); `CHECK (taken <= capacity)` como última defensa; evento en outbox dentro de la misma transacción.
- **Alternativas descartadas:** confiar en Redis (puede caerse o perder datos), en la sesión o en el frontend (manipulables); `SERIALIZABLE` con reintentos (correcto, pero más abortos bajo carga).
- **Consecuencias:** el paralelo más demandado se vuelve un punto de contención por bloqueo de fila; se mide en el Stress Lab.
