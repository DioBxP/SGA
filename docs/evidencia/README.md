# Evidencia de las mediciones

Todo lo de esta carpeta salió de ejecuciones reales del sistema (ver `docs/informe-rendimiento.md` para el entorno y la lectura de los resultados).

| Archivo | Contenido |
| --- | --- |
| `stress-lab/<usuarios>-<arquitectura>.json` | Prueba completa exportada por el Stress Lab: parámetros, resumen (solicitudes, p50/p95/p99, éxitos, rechazos de negocio, errores técnicos, códigos), serie de tiempo cada 2 s y verificación de integridad en ambas bases |
| `stress-lab/<usuarios>-<arquitectura>.csv` | Lo mismo en CSV (resumen + serie de tiempo), listo para Excel |
| `pruebas/*.json` | Resultado de cada suite de integración: concurrencia A–E, migración, seguridad, aislamiento de fallos, contratos |
| `experimento-capa-de-datos.json` y `experimento_matricula.py` | Experimento previo directo contra PostgreSQL (5 corridas): lógica del monolito frente a transacción atómica, con y sin pool de conexiones |

Arquitecturas: `monolito` (todas las rutas al monolito), `hibrida` (fases 2–4 migradas, Matrículas aún en el monolito), `microservicios` (todas las rutas a servicios nuevos).
