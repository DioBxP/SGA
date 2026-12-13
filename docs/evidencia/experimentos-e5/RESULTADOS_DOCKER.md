# Resultados E5 en Docker

Del 12 al 13 de diciembre de 2026, hora de Ecuador. Se completaron 30 corridas de carga y 6 de migración y reversión por el API Gateway en Docker Desktop local, con datos sintéticos. El código de la aplicación corresponde a la revisión `d4472d8ad54116d9f031d659c059ce4dd6c0e71b`.

## Matrículas

Se usaron 500 y 1.000 usuarios virtuales para cubrir los dos extremos del pico previsto. La carga subió durante 15 s y se sostuvo 45 s. El criterio QS-01 exige p95 menor a 2 s, cero duplicados vigentes y cero secciones sobreocupadas. El p95 es el tiempo por debajo del cual terminó el 95 % de las solicitudes medidas.

| Usuarios | Arquitectura | Rango de p95 | Errores técnicos | Cumplieron QS-01 |
| --- | --- | --- | --- | --- |
| 500 | Monolito | 0,69–2,23 s | 0,0 % | 2/3 |
| 500 | Microservicios | 1,47–2,57 s | 0,0 % | 2/3 |
| 1.000 | Monolito | 4,91–5,43 s | 0,5–0,9 % | 0/3 |
| 1.000 | Microservicios | 5,13–8,79 s | 1,2–2,2 % | 0/3 |

Las dos arquitecturas terminaron con cero duplicados y cero secciones sobreocupadas en estas 12 corridas. A 1.000 usuarios, el p95 superó 2 s en las seis corridas. La mediana de los p95 a esa carga fue 5,13 s en el monolito y 7,41 s en microservicios.

## Citas y caída del legado

| Escenario | Resultado |
| --- | --- |
| QS-02. Citas de cupo uno | Microservicios confirmaron exactamente una cita por turno y produjeron cuatro rechazos por falta de cupo en cada turno, en las tres repeticiones. En el monolito se excedió el cupo en 19, 19 y 20 de los 20 turnos. Cinco solicitudes por turno permiten comprobar la competencia por un solo cupo. |
| QS-03. Consultas con el legado caído | Las 690 consultas de Matrículas y Bienestar devolvieron 200 desde los servicios nuevos. El mayor p95 por servicio en las tres repeticiones fue 694 ms, frente al límite de 2.000 ms. |
| QS-04. Migración y reversión | Se verificaron tres cortes en Gimnasio y tres en Bienestar. Los seis igualaron conteos y huellas al copiar. La reserva o cita creada en el servicio nuevo siguió visible desde el legado después de revertir. |

## Becas durante la caída de Calificaciones

Se probaron 50 estudiantes por corrida para representar una ráfaga piloto. Cada uno hizo un envío y un reenvío. Con Calificaciones disponible, las tres corridas guardaron 50 solicitudes como `ENVIADA` y rechazaron los 50 reenvíos. Con Calificaciones detenido, el criterio exigía 50 solicitudes únicas como `PENDIENTE_VERIFICACION` y 50 reenvíos rechazados con respuesta de negocio.

| Repetición | Solicitudes pendientes guardadas | Solicitudes sin respuesta a tiempo | p95 del cliente | Cumplió |
| --- | --- | --- | --- | --- |
| 1 | 34/50 | 60/100 | 30,00 s | No |
| 2 | 50/50 | 0/100 | 15,33 s | Sí |
| 3 | 50/50 | 50/100 | 30,00 s | No |

En la última repetición se guardaron las 50 solicitudes únicas. Los tiempos de espera agotados impidieron confirmar todas las respuestas al cliente. La prueba de degradación de Becas cumplió el criterio completo en 1 de 3 corridas.

## Registro y alcance

El [registro por corrida](resultados_E5_docker.json) contiene fechas, métricas, criterios, identificador del entorno y SHA-256 de los JSON originales. Se conservaron las primeras mediciones completas de cada caso. Los dos últimos ensayos de Becas guardaron los resultados antes de restaurar las rutas. Cinco cortes se ejecutaron con una semilla independiente para excluir las citas creadas en las pruebas de carga. El primer corte de Gimnasio ya se había verificado en el entorno de carga.

Los p95 describen este laboratorio en una sola máquina. Los intervalos muestran el mínimo y el máximo de los p95 de cada corrida. Las comparaciones controladas del costo de la fachada, circuit breaker, bulkhead y rate limiting siguen en el [registro de la PoC](resultados_E5_patrones_poc.json).
