# Relación con Arquitectura del Computador

El proyecto usa la matrícula masiva como laboratorio para ver, con métricas reales, los recursos físicos que estudia la asignatura.

| Concepto | Dónde se ve en el SGA 2.0 | Cómo medirlo |
| --- | --- | --- |
| CPU, núcleos e hilos | Node.js ejecuta JavaScript en un hilo por proceso; cada servicio es un proceso. Con 2 núcleos, 13 procesos de Node y PostgreSQL compiten por el planificador del sistema operativo | Stress Lab → Monitoreo (CPU % por proceso); Grafana → "CPU por contenedor" |
| Concurrencia frente a paralelismo | 1000 estudiantes son concurrentes; solo hay tantos ejecutándose a la vez como núcleos. Las esperas de E/S (base de datos, red) permiten intercalarlos | Comparar p95 con 1, 2 y 3 instancias de Matrículas con el mismo límite de CPU |
| Sección crítica y exclusión mutua | El último cupo: `UPDATE ... WHERE taken < capacity` toma un bloqueo de fila; las demás transacciones esperan su turno | Escenario B: 0 sobrecupos en el servicio nuevo, 18–20 de 20 en el monolito |
| Memoria y jerarquía | Cada conexión de PostgreSQL es un proceso con su propia memoria → límite de conexiones y pool. Redis guarda en RAM sesiones y contadores (acceso en microsegundos) frente al disco de PostgreSQL | Panel "Conexiones a PostgreSQL"; experimento sin pool (43–70 % de fallos) |
| Entrada/salida y almacenamiento | Cada `COMMIT` escribe en el registro de transacciones (WAL) y espera al disco | Grafana → "Disco escrito por contenedor" |
| Red | NGINX → gateway → servicio → base: cada salto suma latencia. En un solo equipo saturado, los microservicios fueron más lentos que el monolito | Comparación de arquitecturas (p95) |
| Virtualización y contenedores | Docker usa cgroups para limitar CPU y RAM; se puede simular "un servidor pequeño" | `.env` (SERVICE_CPUS, ENROLLMENT_CPUS, …) o Simulación de fallos → Limitar recursos |
| Planificación y colas | La sala de espera de Matrículas (64 en curso, cola de 2000) es una cola FIFO con tiempo máximo; el resto recibe 503 con Retry-After | Métrica `sga_queue_waiting_requests` |
| Cuellos de botella | Ley de Amdahl en la práctica: escalar Matrículas no ayuda si el cuello es PostgreSQL o la CPU compartida | Stress Lab: mismo escenario variando instancias y límites |

## Experimentos sugeridos para la exposición

1. **Instancias:** en Simulación de fallos, deje 1 instancia de Matrículas; corra 500 usuarios. Repita con 2 y 3. Compare p95 y solicitudes por segundo. Explique por qué la mejora no es lineal.
2. **CPU:** limite `sga-enrollment-1` a 0,25 núcleos y repita. Observe la cola de espera y los 503 controlados.
3. **Memoria:** limite el monolito a 128 MB, aplique carga y observe si el contenedor se reinicia por falta de memoria (OOM) y qué módulos dejan de responder, frente a limitar solo un servicio nuevo.
4. **Pool:** cambie `DB_POOL_MAX` de 10 a 2 y a 50; observe `sga_db_pool_connections{state="waiting"}` y la latencia.
