# Demostración del SGA 2.0

El alcance sigue E1–E6 de la propuesta y los cinco roles del InformeSGA. El laboratorio usa datos ficticios. Este recorrido indica qué abrir, qué observar y qué evidencia respalda cada afirmación.

## Abrir antes de la exposición

| Ventana | Pantalla o herramienta | Comprobación |
| --- | --- | --- |
| Chrome, Infraestructura | **Migrar un servicio**, **Arquitectura en vivo**, **Implementación e impacto** y **Ver resultados** | Rutas reales, huellas de migración, estado del gateway, efectos de cada caída y 36 corridas archivadas. |
| Edge, Estudiante | **Gimnasio**, **Mis reservas** y **Notificaciones** | Crear una reserva ficticia, identificarla y encontrarla después de la reversión. |
| Chrome, monitoreo | **Monitoreo** y [Grafana local](http://localhost/grafana/) | Mostrar solicitudes/s, p95 del gateway y eventos pendientes de publicación. |
| Chrome, infraestructura | [Prometheus local](http://localhost:9090/targets) y [RabbitMQ local](http://localhost:15672/) | Mostrar el target del gateway y, con la cuenta local de RabbitMQ, las colas del laboratorio. Mantener las credenciales fuera de la presentación. |

El portal de Infraestructura muestra los destinos con `/api/admin/health`. En **Implementación e impacto → RabbitMQ** el estado proviene de las comprobaciones `/health/ready` de los procesos. En **Monitoreo**, la columna de eventos pendientes proviene de `sga_outbox_pending_events`. Un valor ausente indica que la métrica no está disponible para ese proceso.

## Recorrido y responsables

| Tiempo | Integrante | Acción y evidencia |
| --- | --- | --- |
| 0:00–2:00 | Eddy | Muestra el diagrama y explica React → NGINX → Gateway → legado o servicio nuevo. Abre **Implementación e impacto**. Defiende ADR-001 con el contrato de entrada y el enrutamiento por dominio. |
| 2:00–4:00 | Leonel | Desde **Migrar un servicio**, comprueba que Gimnasio apunta al legado, migra y enseña conteos y huellas. Explica el orden y las dependencias del ADR-002. |
| 4:00–6:00 | Anthony | Reserva en Gimnasio como Estudiante. Muestra RabbitMQ y el estado del outbox. Revierte Gimnasio, recarga **Mis reservas** y verifica la misma reserva. Explica el escritor único del ADR-005. |
| 6:00–10:00 | Diocles | Abre **Stress Lab**, el selector nativo/k6, el resultado archivado y Grafana. Compara 500 y 1.000 usuarios, p95, cupos y errores. Defiende las transacciones e idempotencia del ADR-004 e indica el umbral de 2 s. |

El sistema guarda el evento `gym.reserved` en la misma transacción que la reserva. El publicador lo envía a RabbitMQ y el consumidor activo de Notificaciones lo procesa. RabbitMQ puede tener cero mensajes pendientes cuando el consumo es inmediato. El historial de notificaciones y la métrica del outbox permiten explicar qué ocurrió sin esperar que una cola se acumule.

Para una carga corta de exhibición, usar **Stress Lab personalizado**, arquitectura actual, motor k6 y operación de consulta. Conservar el perfil del entorno y desactivar el reinicio de datos. Abrir **Ver resultados** para mostrar las corridas históricas de 500 y 1.000 usuarios. Esas cifras se obtuvieron con el motor nativo. Taurus/JMeter son configuraciones alternativas del repositorio. La exposición usa el generador integrado, y la evidencia de carga disponible identifica su motor.

## Del requisito al código

| Entregable | Implementación | Evidencia |
| --- | --- | --- |
| E1. Inventario | [Módulos del monolito](../../legacy-monolith/src/modules) y [esquemas](../../database/schemas) | [Arquitectura](../arquitectura.md), [manual por rol](../manual-usuario.md). |
| E2. Casos y criterios | [Defensa técnica](Defensa_SGA_2_0.pdf) y [pruebas de contratos](../../tests/integration/contracts.test.mjs) | [Registro con umbrales](../evidencia/experimentos-e5/RESULTADOS_DOCKER.md). |
| E3. Arquitectura, privacidad y ADR | [Gateway](../../api-gateway/src/main.ts), [servicios por dominio](../../services), [roles y JWT](../../libs/common/src/auth.ts) y [pruebas de seguridad](../../tests/integration/security.test.mjs) | [ADR de patrones](ADR_patrones_E5.md) y [ADR del proyecto](../adr). Mostrar solo datos sintéticos. |
| E4. Coexistencia y reversión | [Tabla de rutas y cambios por dominio](../../api-gateway/src/main.ts), [copia y huellas](../../database/index.js), [adaptador de eventos del legado](../../legacy-monolith/src/events.js) | [Plan de fases](../plan-migracion-y-reversion.md), [prueba de migración](../../tests/integration/migration.test.mjs). |
| E5. Tres escenarios y cuatro patrones | [Stress Lab](../../stress-lab/src/main.ts), [k6](../../stress-lab/k6/sga.js), [tableros](../../monitoring/grafana/dashboards), [comparación de patrones](../../tests/experimental/e5/patrones-poc.mjs) | [36 corridas](../evidencia/experimentos-e5/resultados_E5_docker.json) y [comparación controlada de cuatro patrones](../evidencia/experimentos-e5/resultados_E5_patrones_poc.json). |
| E6. Informe y defensa | [Informe actualizado](Defensa_SGA_2_0.pdf), [pantalla de implementación](../../frontend/src/pages/Implementation.tsx) | Reparto y recorrido de esta guía. |

La propuesta pide elegir al menos cuatro estrategias y tres escenarios. La evidencia cubre fachada/capa anticorrupción, circuit breaker con retry, bulkhead y rate limiting. Matrículas, citas y caída del legado son los tres escenarios principales. Becas y corte/reversión aportan evidencia adicional. El bulkhead fijo de la PoC no cumplió el criterio conjunto. El canary porcentual, CQRS y la caché del ejemplo son alternativas del documento.

## Si se detiene un componente

| Componente | Impacto esperado |
| --- | --- |
| Monolito | Fallan las rutas que todavía apuntan a `legacy`. Las rutas nuevas conservan su destino si está disponible. El estado actual se consulta en **Implementación e impacto**. |
| Servicio nuevo | Si es el destino activo y todas sus instancias dejan de responder, falla ese dominio y pueden degradarse sus dependientes. Por ejemplo, Becas puede guardar una postulación pendiente cuando Calificaciones no responde, aunque bajo carga pueden ocurrir timeouts. |
| RabbitMQ | Se retrasan notificaciones y sincronización de réplicas. Las operaciones con outbox pueden seguir registrándose en PostgreSQL y publicar al recuperarse. |
| Redis | Se degrada el límite por usuario del gateway y el candado por dispositivo. Las restricciones de PostgreSQL siguen protegiendo el cupo. |
| PostgreSQL | Fallan las operaciones que necesitan leer o escribir datos. Las bases de cada dominio comparten una instancia en este laboratorio. |
| Gateway o NGINX | El gateway interrumpe el acceso a la API de negocio. Si se detiene NGINX, el navegador pierde la entrada común del portal. |
| Prometheus, Grafana o Stress Lab | Se pierde respectivamente recolección, visualización o generación y consulta de pruebas. Los procesos de negocio se ejecutan por separado. |

Retirar el monolito requiere completar las rutas válidas, comprobar integraciones y consumidores de eventos, observar tráfico sin dependencia del legado y ensayar restauración del respaldo. El apagado temporal documentado en E5 verificó Matrículas y Bienestar ya en rutas nuevas.

## Alcance de la evidencia

Las pruebas archivadas permiten presentar los tres escenarios y seis reversiones sin una carga larga en la exposición. A 1.000 usuarios el criterio de latencia quedó sin cumplir en ambas arquitecturas. La prueba integral de Becas con Calificaciones detenida cumplió el criterio en una de tres repeticiones. El perfil de nodo separado permanece como configuración reproducible. La comparación de latencia entre nodos y el retiro definitivo requieren pruebas propias.

## Cuatro patrones a prueba

Desde **Implementación e impacto → Cuatro patrones a prueba**, muestra los dos diagramas de cada patrón. El selector alterna la vista de línea base y variante. Las tablas registran tres repeticiones emparejadas, el criterio y el resultado.

En Docker o en **Simulación de fallos**, comprueba el estado antes y después de detener o restaurar un servicio. El resultado en vivo depende de las rutas activas. El ensayo de patrones usa un generador independiente y activa su configuración de base o de variante en cada corrida.

- [Diagramas y resultados](../../frontend/public/Patrones_SGA.html)
- [Cuatro ADR](ADR_patrones_E5.md)
- [Observaciones por solicitud](../evidencia/experimentos-e5/resultados_E5_patrones_actualizados.json)


### Cómo explicar el apagado de Estudiantes

1. En **Arquitectura en vivo**, selecciona Estudiantes. Anota qué destino recibe el tráfico y cuántas instancias están disponibles. Se actualiza cada cuatro segundos.
2. Con una sesión de estudiante, abre **Mi panel** y localiza carrera, semestre y código. El saludo puede proceder de la sesión.
3. En el laboratorio local, usa **Simulación de fallos** para detener únicamente `sga-students`. Recarga el perfil y consulta `up{job="sga-services",instance="students:3002"}` en Prometheus.
4. Inicia el mismo servicio y espera hasta que el SGA indique UP y la serie vuelva a 1. Verifica el perfil. Detener e iniciar conservan la conexión de red. Aislar y reconectar son otro experimento.
5. En [el diagrama interactivo](../../frontend/public/Patrones_SGA.html#ruta) alterna el destino y el estado del componente. Esta simulación no cambia rutas ni contenedores.

En la comprobación del 17 de diciembre de 2026, el monolito atendía los diez dominios. Tras detener el servicio de Estudiantes, el código y el semestre se conservaron al recargar. Tras iniciarlo se recuperaron los 12 objetivos del grupo sga-services. Con la ruta migrada se espera que la consulta al perfil falle mientras no exista una instancia disponible. Este segundo caso es una predicción del diseño. El gateway mantiene la ruta hasta que se cambie expresamente.
