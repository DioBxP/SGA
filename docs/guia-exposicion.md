# Demostración del SGA en tres pasos

**Objetivo.** Mostrar cuándo conviene extraer un servicio de un monolito y cómo se verifica el resultado. Gimnasio demuestra la migración. Matrículas demuestra la integridad bajo concurrencia.

## Preparación

Levanten el entorno local con datos de demostración y `LAB_MODE=true`. Ingresen con el rol Infraestructura y mantengan una segunda sesión de estudiante para comprobar reservas. El perfil de servidor usa **Servicios y rutas**, auditoría y seguridad para la operación habitual.

Revisen que Gimnasio y Matrículas aparezcan en el monolito antes de la demo de migración. Abran **Ver resultados** y comprueben que carga la evidencia guardada. Para ejecutar la comparación durante la exposición, inícienla con anticipación porque primero se preparan las sesiones de prueba.

## 1. Migrar un servicio

1. Abran **Migrar un servicio** y señalen que el gateway dirige Gimnasio al monolito. Hagan una reserva como estudiante.
2. Pulsen **Migrar Gimnasio**. Muestren los turnos y las reservas copiados, el conteo y la coincidencia de la huella de datos.
3. Hagan otra reserva y pulsen **Revertir Gimnasio**. Verifiquen que la reserva aparece en el portal de estudiante después de volver al monolito.
4. Señalen la fase de Matrículas al final de la pantalla. Depende de estudiantes, gestión académica, calificaciones, autenticación y notificaciones.

Durante la copia, el dominio antiguo queda en solo lectura. Las escrituras de ese dominio pueden recibir una respuesta temporal de indisponibilidad. El gateway mueve la ruta cuando la verificación pasa. [Procedimiento técnico](plan-migracion-y-reversion.md)

## 2. Probar Matrículas

1. En **Probar Matrículas**, elijan **500** o **1.000** estudiantes y pulsen **Comparar monolito y microservicios**. El laboratorio prepara datos ficticios, mantiene la misma duración y usa el mismo motor en ambas corridas.
2. Muestren el estado de cada corrida. La pantalla enlaza también la evidencia del caso de cinco estudiantes por el último cupo.
3. Expliquen la garantía. PostgreSQL confirma la operación con una transacción, comprueba la disponibilidad al tomar el cupo y aplica unicidad a la matrícula vigente del estudiante por materia y período.

El comparador necesita un entorno aislado porque vuelve a preparar las matrículas del período. Para validar el agrupamiento de resultados con cuatro estudiantes de prueba, ejecuten `npm run test:comparison` sobre el laboratorio levantado. [Evidencia de concurrencia](evidencia/pruebas/concurrencia.json)

## 3. Ver resultados

Abran la comparación recién ejecutada o seleccionen **Mediciones guardadas de 500 y 1.000 usuarios**. Las mediciones guardadas se hicieron con el motor nativo en una máquina de 2 vCPU y 7 GB de RAM compartida con el sistema.

| Qué se muestra | De dónde sale |
| --- | --- |
| Latencia p95 del cliente | Solicitudes HTTP que registra el generador de carga |
| Tiempo a través del gateway | Histograma del gateway visible en Prometheus y Grafana |
| Errores técnicos | Errores y tiempos de espera registrados por el generador |
| Duplicados y paralelos con sobrecupo | Consultas de verificación en PostgreSQL |

En la evidencia guardada de 1.000 usuarios, el servicio nuevo terminó con cero paralelos con sobrecupo. En el equipo compartido, su p95 fue de 4,82 s y el del monolito de 3,59 s. El siguiente experimento compara una y dos instancias de Matrículas en otro nodo con la misma carga. [Informe de rendimiento](informe-rendimiento.md) · [Despliegue en otro nodo](despliegue-servidor.md#prueba-de-matrículas-en-un-nodo-separado)

## Reparto para la exposición

- La primera persona hace la reserva, migra Gimnasio y verifica la reversión.
- La segunda explica la prueba del último cupo y cómo se prepara la comparación de carga.
- La tercera lee los resultados y explica qué medirían al mover Matrículas a otro nodo.

El diagrama completo, Monitoreo, Simulación de fallos, Auditoría y Seguridad están en **Herramientas avanzadas**.
