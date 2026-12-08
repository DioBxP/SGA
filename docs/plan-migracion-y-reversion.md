# Plan de migración y reversión

## Fases

| Fase | Qué se hace | Criterio de salida (puerta) |
| --- | --- | --- |
| 0 · Levantamiento | Usuarios, carga por módulo, dependencias, criticidad, rendimiento inicial, riesgos | Matriz validada con datos reales y línea base medida con el Stress Lab apuntando al monolito |
| 1 · Infraestructura | Gateway, NGINX, contenedores, Prometheus, Grafana, registros, capa anticorrupción en el monolito (outbox y consumidor de eventos) | 100 % del tráfico pasa por el gateway sin cambios visibles para el usuario |
| 2 · Gimnasio, Bienestar, Becas | Migración y operación en el servicio nuevo | Reversión ensayada; caída de Gimnasio sin efecto en el resto (`fault-isolation.test.mjs`) |
| 3 · Notificaciones, Estudiantes, Académico | Datos maestros que usará la matrícula | Conteos y huellas iguales; eventos sincronizan las copias del monolito |
| 4 · Calificaciones, Promoción, Autenticación | Notas, avance de semestre, sesiones y dispositivos | Notas idénticas entre sistemas; límite de sesiones activo |
| 5 · Matrículas | 1 a 3 instancias | Con 1000 usuarios: 0 sobrecupos y 0 duplicados (`concurrency.test.mjs`); reversión ensayada |
| 6 · Retiro del monolito | Verificar, eliminar dependencias obsoletas, archivar | Ningún dominio en el monolito; base compartida respaldada y archivada |

## Procedimiento para migrar un dominio

Desde la pantalla **Migración** (rol infra) o con la API:

```bash
TOKEN=$(curl -s -X POST localhost/api/auth/login -H 'content-type: application/json' \
  -d '{"username":"infra","password":"Uleam2027!"}' | jq -r .token)
curl -X POST localhost/api/admin/routes/gym/migrate -H "authorization: Bearer $TOKEN"
```

El gateway ejecuta, en orden y sin intervención:

1. Comprueba que las dependencias ya estén migradas.
2. Marca el dominio como solo lectura en el monolito (`domain_flags`).
3. Espera 3 s de drenaje para que el monolito y sus transacciones en curso lo vean.
4. Copia cada tabla (como texto exacto, por lotes de 1000, con `UPSERT` por clave) y ajusta las secuencias.
5. Recalcula los contadores propios del servicio nuevo (cupos ocupados).
6. Verifica conteo y huella md5 de cada tabla. Si no coinciden: deshace el paso 2 y no cambia la ruta.
7. Cambia la ruta a `new` y registra el evento (`route_events`, `migration_runs`).
8. Marca al servicio nuevo como dueño para sus consumidores de eventos (`service_state.owner`).

## Procedimiento de reversión

```bash
curl -X POST localhost/api/admin/routes/gym/rollback -H "authorization: Bearer $TOKEN"
```

1. Comprueba que ningún dominio migrado dependa de este.
2. Devuelve la ruta al monolito (las escrituras reciben 503 unos instantes porque el dominio sigue en solo lectura).
3. Devuelve la propiedad de eventos al monolito.
4. Copia al monolito todo lo que el servicio nuevo escribió (UPSERT por id) y ajusta secuencias.
5. Quita el modo solo lectura del monolito.

Se verifica con `POST /api/admin/routes/<dominio>/verify`. La prueba `tests/integration/migration.test.mjs` hace el ciclo completo y comprueba que una reserva creada en el servicio nuevo sigue existiendo tras revertir.

## Datos heredados

Al migrar Matrículas, el monolito puede traer duplicados y sobrecupos que él mismo permitió. La migración:

- conserva la matrícula más antigua de cada estudiante y materia y marca las demás como `CANCELADA` (se informan en `inheritedDuplicatesCancelled`);
- si un paralelo tiene más confirmados que cupo, sube el cupo de la réplica a lo realmente ocupado para no violar el `CHECK` y lo informa (`inheritedOverbookedSections`) para que Secretaría lo resuelva.
