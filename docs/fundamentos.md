# Fundamentos y referencias

Referencias verificadas en diciembre de 2026. No se citan páginas ni frases textuales que no se hayan comprobado.

| Tema | Referencia | Uso en el proyecto |
| --- | --- | --- |
| Patrón Strangler Fig | Martin Fowler, [Strangler Fig](https://martinfowler.com/bliki/StranglerFigApplication.html) (versión actualizada en 2024) y [Original Strangler Fig Application](https://martinfowler.com/bliki/OriginalStranglerFigApplication.html) (2004) | Migración progresiva, coexistencia, "event interception" (capa anticorrupción del monolito), reducción de riesgo frente a reescritura total |
| Guías del patrón | [Microsoft Azure Architecture Center](https://learn.microsoft.com/azure/architecture/patterns/strangler-fig), [AWS Prescriptive Guidance](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/strangler-fig.html) | Fases transformar/coexistir/eliminar; advertencia de que la capa proxy puede ser punto único de falla |
| Sistemas de datos | Martin Kleppmann y Chris Riccomini, *Designing Data-Intensive Applications*, 2.ª ed., O'Reilly, 2026 ([O'Reilly](https://www.oreilly.com/library/view/designing-data-intensive-applications/9781098119058/)) | Cap. 1 (compromisos de arquitectura), cap. 8 (transacciones: condiciones de carrera, actualizaciones perdidas), cap. 10 (consistencia), glosario (backpressure) |
| Calidad de producto | [ISO/IEC 25010:2023](https://www.iso.org/standard/78176.html), modelo de calidad con nueve características | Qué se mide: eficiencia de desempeño, fiabilidad (tolerancia a fallos, recuperabilidad), seguridad, mantenibilidad |
| Descripción de arquitectura | ISO/IEC/IEEE 42010 | Vistas: contexto, contenedores, despliegue, secuencias (`docs/arquitectura.md`) |
| Seguridad | [OWASP Top 10:2025](https://owasp.org/Top10/2025/es/) | A01 pérdida de control de acceso (roles, propiedad del recurso), fallas de autenticación (bloqueo por intentos, límite de sesiones), inyección (consultas parametrizadas), manejo de condiciones excepcionales (errores técnicos frente a negocio) |
| Herramientas de carga | [k6](https://k6.io) y [Taurus (bzt)](https://pypi.org/project/bzt/) | Stress Lab y configuraciones `stress-lab/taurus/` |

## Conceptos aplicados

- **ACID:** la matrícula, el cupo y el evento se escriben en una transacción; el escenario D demuestra que un corte a mitad no deja cupos perdidos.
- **Escalabilidad horizontal y vertical:** 1 a 3 instancias de Matrículas (horizontal) frente a límites de CPU/RAM por contenedor (vertical).
- **Tolerancia a fallos:** aislamiento por proceso, circuit breaker, timeouts, reintentos limitados, degradación controlada (Redis caído, Calificaciones caído → beca pendiente de verificación).
- **Observabilidad:** métricas RED (tasa, errores, duración) por servicio y dominio, métricas USE (uso, saturación, errores) por contenedor, auditoría de rutas y migraciones.
- **Idempotencia:** clave por intento en matrícula, citas y gimnasio; procesamiento de eventos una sola vez por consumidor.
