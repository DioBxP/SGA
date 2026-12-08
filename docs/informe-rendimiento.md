# Informe de rendimiento y pruebas

Todas las cifras de este informe se midieron ejecutando el sistema real; ninguna es estimada. Los archivos completos (resumen, serie de tiempo cada 2 s y verificación de integridad) están en `docs/evidencia/`.

## 1. Entorno de medición

| Elemento | Valor |
| --- | --- |
| Equipo | Contenedor Linux de desarrollo con **2 núcleos virtuales y 7 GB de RAM** (no es el equipo del laboratorio) |
| Modo | Local sin Docker (`scripts/local-start.sh`): monolito, 10 servicios, 2 instancias de Matrículas, gateway y Stress Lab como procesos Node.js |
| Base de datos | PostgreSQL 16.15, `max_connections = 300`, una instancia con 13 bases |
| Mensajería y caché | RabbitMQ 3.12, Redis 7 |
| Generador de carga | Motor nativo del Stress Lab, **en el mismo equipo** (compite por la misma CPU) |
| Escenario | Perfil *carga*: 15 s de subida y 45 s sostenidos; operación *matrícula*; estudiantes de 1.er semestre primero (para que compitan por cupos); se reinician las matrículas antes de cada corrida |

Limitación principal: todo (servidores y generador de carga) comparte 2 núcleos. Los resultados muestran el comportamiento **bajo saturación de CPU** y deben repetirse en los equipos del laboratorio con Docker, donde se pueden asignar núcleos por contenedor.

## 2. Comparación de arquitecturas con 500 y 1000 usuarios

*Híbrida* = fases 2 a 4 migradas (Gimnasio, Bienestar, Becas, Notificaciones, Estudiantes, Académico, Calificaciones, Promoción, Autenticación) y Matrículas todavía en el monolito.

| Usuarios | Arquitectura | Solicitudes/s | p50 (ms) | p95 (ms) | p99 (ms) | Éxitos | Sin cupo (negocio) | Errores técnicos | Cupos vendidos de más |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 500 | Monolito | 315,1 | 717 | 909 | 947 | 6 566 | 0 | 0 | 0 |
| 500 | Híbrida | 277,6 | 865 | 1 231 | 1 412 | 5 812 | 2 | 0 | 0 |
| 500 | Microservicios | 266,8 | 946 | 1 357 | 1 739 | 5 672 | 0 | 0 | 0 |
| 1000 | Monolito | 339,8 | 1 532 | 3 594 | 5 670 | 7 168 | 385 | 0 | **1** |
| 1000 | Híbrida | 246,6 | 2 580 | 4 986 | 7 068 | 5 645 | 250 | 0 | **1** |
| 1000 | Microservicios | 253,6 | 1 982 | 4 819 | 7 533 | 5 958 | 301 | 34 (0,2 %) | 0 |

Archivos: `docs/evidencia/stress-lab/<usuarios>-<monolito|hibrida|microservicios>.csv|json`. Capturas de las pantallas en `docs/capturas/`.

**Lectura:**

1. **En un solo equipo saturado, el monolito fue más rápido.** Con 500 usuarios atendió 18 % más solicitudes por segundo que los microservicios y con un p95 un 33 % menor. Cada solicitud de microservicios recorre más procesos (gateway → instancia de Matrículas → Redis → PostgreSQL) y 13 procesos compiten por 2 núcleos. Esto confirma la advertencia del enunciado: no se debe presuponer que los microservicios son más rápidos.
2. **Con 1000 usuarios todas las arquitecturas se saturan** (entre 247 y 340 solicitudes por segundo y p95 entre 3,6 y 5 s). El recurso agotado es la CPU, no la base de datos: el pool de conexiones nunca superó su tamaño y las conexiones activas se mantuvieron bajo 80.
3. **El monolito vendió un cupo que no existía con 1000 usuarios**, tanto en la corrida "monolito" como en la "híbrida" (donde Matrículas aún vive en él). Los microservicios terminaron con 0 sobrecupos y 0 duplicados en todas las corridas. Con carga realista la condición de carrera es rara; con competencia directa por el último cupo es casi segura (sección 3).
4. **Los 34 errores técnicos** de microservicios con 1000 usuarios son solicitudes que superaron el tiempo máximo de 30 s del generador mientras esperaban CPU; ninguno dejó datos inconsistentes.
5. **El inicio masivo de sesión es un cuello de botella propio**: 500 sesiones tardaron unos 45 s y 1000 unos 90 s (≈11 por segundo), porque verificar contraseñas con bcrypt consume CPU de forma intencional. Escalar Autenticación horizontalmente o escalonar el ingreso (sala de espera) son las salidas.

**Conclusión técnica:** la razón para reemplazar el servicio de Matrículas no es la velocidad en un solo equipo, sino la **corrección bajo concurrencia** (sección 3), el **aislamiento de fallos** (sección 5) y la posibilidad de **escalar solo Matrículas** en hardware separado, que en un monolito obliga a replicar todo.

### Primera serie (antes de las correcciones)

Una primera comparación, ejecutada antes de corregir los hallazgos de la sección 6 y solo con monolito y microservicios, dio la misma tendencia: 500 usuarios, 341 frente a 223 solicitudes/s (p95 792 frente a 2 120 ms); 1000 usuarios, p95 3 384 frente a 4 328 ms; 0 sobrecupos en ambas. Se informa para mostrar que el resultado se repite.

## 3. Escenarios de concurrencia A–E

Prueba: `tests/integration/concurrency.test.mjs` (evidencia en `docs/evidencia/pruebas/concurrencia.json`). Para el monolito se registra lo que ocurre; al servicio nuevo se le exige la garantía.

| Escenario | Monolito (3 ejecuciones) | Servicio nuevo |
| --- | --- | --- |
| A. 5 dispositivos del mismo estudiante | 5 sesiones aceptadas; terminó con **3 a 5 matrículas** de la misma materia | 2 sesiones (límite) y 3 rechazos `MAX_SESIONES`; **1 matrícula** |
| B. 5 estudiantes por el último cupo (20 intentos) | **Sobrecupo en 18 a 20 de 20 intentos** (69 a 82 "ganadores" para 20 cupos) | **0 sobrecupos**, exactamente 20 ganadores |
| C. Doble clic (10 envíos de la misma solicitud) | **7 a 9 matrículas** | 1 matrícula; 9 respuestas de repetición idénticas a la original |
| D. Conexiones a la base cortadas durante 40 matrículas | — | 35 confirmadas, 5 con 503; **0 cupos perdidos, 0 huérfanas** |
| E. Ráfaga de 400 matrículas simultáneas | — | 242 confirmadas, 158 rechazos de negocio, **0 errores 500, 0 sobrecupos, 0 duplicados** |

## 4. Experimento previo en la capa de datos

Antes de construir el sistema se comparó la lógica de matrícula directamente contra PostgreSQL, 5 corridas (`docs/evidencia/experimento-capa-de-datos.json`, script `docs/evidencia/experimento_matricula.py`):

- Con 1000 estudiantes simultáneos y 800 cupos, la validación SELECT-luego-INSERT vendió entre 8 y 13 cupos de más por corrida; la transacción atómica, ninguno.
- Sin pool (una conexión por usuario) falló entre el 43 % y el 70 % de los intentos por agotar `max_connections`; con un pool de 20, 0 fallos. Esto fundamenta ADR-008.

## 5. Aislamiento de fallos y recuperación

Prueba: `tests/integration/fault-isolation.test.mjs` — 8 de 8 comprobaciones.

| Situación | Resultado |
| --- | --- |
| Gimnasio detenido | Su ruta responde 503 en 7 ms (no se cuelga); Matrículas (oferta 200, matrícula 201), Calificaciones y Notificaciones siguen funcionando |
| Gimnasio reiniciado | Vuelve a atender sin tocar los demás servicios |
| Redis detenido | Inicio de sesión funciona (sesión en PostgreSQL); el candado de dispositivo pasa a modo degradado; 3 envíos con la misma clave → 1 sola matrícula (la garantía está en PostgreSQL) |
| Redis de vuelta | Autenticación resincroniza las sesiones y los tokens siguen válidos |

## 6. Hallazgos durante el desarrollo (encontrados por las pruebas y corregidos)

| Hallazgo | Cómo se detectó | Corrección |
| --- | --- | --- |
| Una escritura llegaba al monolito ~1 s después de iniciar la migración y no se copiaba | Escritura simultánea a la migración de Gimnasio | Drenaje de 3 s después de poner el dominio en solo lectura (ADR-005) |
| La verificación de Gimnasio fallaba con conteos iguales | Huella md5 distinta | Las marcas de tiempo perdían los microsegundos al pasar por JavaScript; la copia ahora viaja como texto exacto |
| Una instancia de Matrículas se caía si la base cortaba una conexión en plena transacción | Escenario D | Manejador de errores en cada conexión prestada del pool |
| Candados de matrícula de sesiones inexistentes bloqueaban a estudiantes | Escenario A tras reiniciar la base | Autenticación elimina de Redis las sesiones que ya no están en PostgreSQL |
| Con dominios migrados, el modo "todo monolito" del laboratorio no podía escribir | Comparación de arquitecturas | El modo laboratorio respalda y restaura los indicadores de solo lectura |

## 7. Resumen de pruebas automáticas

| Suite | Resultado |
| --- | --- |
| Unitarias (`tests/unit`) | 13 de 13 |
| Contratos monolito ↔ servicio nuevo | 14 de 14 |
| Seguridad (OWASP) | 14 de 14 |
| Concurrencia A–E | 9 de 9 (garantías del servicio nuevo) |
| Migración y reversión | 13 de 13 |
| Aislamiento de fallos | 8 de 8 |

## 8. Qué falta medir en el laboratorio

- Repetir la comparación con Docker y núcleos asignados por contenedor (por ejemplo, Matrículas con 1, 2 y 3 instancias de 1 núcleo cada una) y con el generador de carga en otro equipo.
- Ejecutar con k6 o Taurus (en el equipo de medición k6 no estaba disponible; se usó el motor nativo, que reproduce la misma lógica del escenario k6).
- Perfil de resistencia (30–60 min) y de recuperación con caída de Matrículas a mitad de prueba.
