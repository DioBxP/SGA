# Entrega final del SGA 2.0

Las observaciones del profesor piden una defensa con evidencia medible, dos servicios prioritarios tras la fachada, al menos tres escenarios institucionales y cuatro estrategias comparadas. Se revisó la propuesta actualizada y el video [Observaciones para el Trabajo Final](https://www.youtube.com/watch?v=yiU6n0Qgvwc). En el video, 3:21–5:15 cubre la PoC, la comparación y las repeticiones. En 7:00–8:15 se revisan E3 y el orden de corte. En 9:25–11:52 se discuten las herramientas, la distribución del laboratorio y las referencias. En 12:23–16:57 se explica cómo sostener un ADR.

| Entregable | Ubicación y evidencia |
| --- | --- |
| E1. Diagnóstico | [Informe integral](Defensa_SGA_2_0.pdf), inventario de módulos, datos e integraciones del legado. |
| E2. Escenarios de calidad | Informe integral, QS-01 a QS-07. Prioridad, estímulo, respuesta y umbral para cada escenario. |
| E3. Arquitectura y ADR | Informe integral, tres páginas de arquitectura y decisiones. [ADR de los cuatro patrones E5](ADR_patrones_E5.md) y [registros históricos](../adr/). El equipo confirma autoría individual y fecha de adopción antes de entregar. |
| E4. Transición | [Arquitectura y diagrama](../arquitectura.md#4-transición-strangler-fig), [plan de migración y reversión](../plan-migracion-y-reversion.md), seis cortes y reversiones comprobados en Gimnasio y Bienestar. |
| E5. Evidencia | [Resultados en Docker](../evidencia/experimentos-e5/RESULTADOS_DOCKER.md), [Registro PoC por solicitud](../evidencia/experimentos-e5/resultados_E5_patrones_poc.json), [pruebas de componente](../evidencia/experimentos-e5/resultados_E5_componentes.json) y [mediciones originales](../evidencia/stress-lab/). |
| E6. Defensa | Última página del informe. Guion de 10 minutos con demostración, evidencias y preguntas. |

## Qué se ejecutó

- La aplicación completa ya tiene mediciones archivadas de Matrículas a 500 y 1.000 usuarios, y una migración real de Gimnasio. A 1.000, el servicio nuevo registró cero sobrecupos y un p95 de 4,82 s frente a 3,59 s del monolito.
- Se ejecutaron 18 pruebas de componente con los controladores y los esquemas originales, sobre PostgreSQL embebido. Las pruebas con un único cupo documentan integridad en esa configuración serial. Becas conservó 150 postulaciones en estado pendiente ante un fallo de Calificaciones simulado.
- La PoC produjo 24 corridas de HTTP local con tres pares por patrón. Circuit breaker y limitador de concurrencia usan el código del repositorio. La fachada de dos rutas, el legado simulado y el contador por ventana pertenecen a la PoC. Los porcentajes y latencias corresponden a ese laboratorio. Para E5-P03 se descarta el reparto fijo 2 + 2 bajo el perfil ensayado, porque Citas registró más 503 de los permitidos aunque Becas mejoró.
- El [ejecutor integral](../../tests/experimental/e5/README.md) completó 30 corridas de carga y seis cortes en Docker. Las seis corridas de Matrículas a 1.000 usuarios superaron 2 s. Citas nuevas cumplieron el criterio de cupo en las tres repeticiones, y las consultas nuevas mantuvieron respuestas válidas con el legado detenido. Becas con Calificaciones detenido cumplió el criterio completo en una de tres corridas. Los [resultados en Docker](../evidencia/experimentos-e5/RESULTADOS_DOCKER.md) respaldan las cifras y el guion de la versión actual del informe en PDF.

## Demostración y reparto

Para mostrar componentes y flujo, abrir **Infraestructura → Herramientas avanzadas → Arquitectura**. En **Stress Lab** mostrar el perfil en ejecución, el p95 y los resultados que guarda el sistema. Para contrastes en la PoC, abrir el registro y los umbrales de los ADR. Se puede repartir el ejecutor por escenario con `-Escenario` para no sobrecargar un solo equipo. Cada integrante defiende una decisión y sus consecuencias. Con tres integrantes, uno cubre dos ADR.

## Sustento de las decisiones

- Martin Fowler describe el reemplazo gradual del legado. Sustenta la fachada, el orden por riesgo y un primer corte reversible. [Strangler Fig](https://martinfowler.com/bliki/StranglerFigApplication.html)
- Sam Newman trata la descomposición incremental mientras el sistema sigue prestando servicio. Sustenta las fronteras de dominio, la coexistencia y la extracción de Gym y Bienestar antes de Matrículas. [Monolith to Microservices](https://samnewman.io/books/monolith-to-microservices/)
- Martin Kleppmann y Chris Riccomini separan garantías transaccionales y concurrencia. Sustentan la restricción de unicidad y la comprobación del cupo en una escritura atómica. [Designing Data-Intensive Applications, 2.ª ed., cap. 8](https://www.oreilly.com/library/view/designing-data-intensive-applications/9781098119058/ch08.html)
- El aislamiento de recursos y los límites se evalúan mediante los costos observados en E5-P03 y E5-P04. [Bulkhead](https://learn.microsoft.com/azure/architecture/patterns/bulkhead) · [Throttling](https://learn.microsoft.com/azure/architecture/patterns/throttling)
- Referencias normativas del caso. Los experimentos se ejecutan con datos sintéticos y la arquitectura reserva las notas clínicas al rol habilitado. [LOPDP](https://www.gob.ec/sites/default/files/regulations/2022-08/Ley-Org%C3%A1nica-Protecci%C3%B3n-Datos-Personales.pdf) · [Reglamento de Régimen Académico](https://www.ces.gob.ec/wp-content/uploads/2025/05/Reglamento-de-Regimen-Academico.pdf)

## Observaciones sobre línea base y variante

En **Infraestructura → Herramientas avanzadas → Implementación e impacto → Cuatro patrones a prueba**, abre los diagramas de cada configuración y explica qué componente cambia. Usa el mismo perfil de carga en ambas variantes y muestra los criterios junto a las mediciones. La [guía de demostración](DEMOSTRACION.md) enlaza los [diagramas imprimibles](../../frontend/public/Patrones_SGA.html) y los [ADR con los resultados por repetición](ADR_patrones_E5.md#repetición-después-de-la-revisión).
