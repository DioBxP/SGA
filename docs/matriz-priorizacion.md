# Matriz de priorización y riesgos

Gimnasio obtiene el puntaje más alto (4,70 de 5) y Matrículas el más bajo (1,20): por eso el primero migra primero y el segundo al final. Cada dominio se califica de 1 a 5 en diez criterios; **5 significa "conviene migrarlo temprano"** (baja criticidad, pocas dependencias, fácil de revertir, poca carga).

**Pesos (suman 100):** criticidad académica 15 · impacto si se cae 15 · dependencias 15 · facilidad de reversión 10 · complejidad de reglas y datos 10 · riesgo de inconsistencia 10 · carga pico 10 · usuarios afectados 5 · costo computacional 5 · beneficio y aprendizaje 5.

| Orden | Dominio | Crit. | Impacto | Dep. | Revers. | Complej. | Riesgo | Usuarios | Carga | Costo | Benef. | Puntaje | Fase |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Gimnasio | 5 | 5 | 5 | 5 | 4 | 5 | 4 | 4 | 5 | 4 | **4,70** | 2 |
| 2 | Bienestar (citas) | 4 | 4 | 4 | 4 | 3 | 4 | 4 | 4 | 5 | 4 | **3,95** | 2 |
| 3 | Notificaciones | 4 | 4 | 3 | 5 | 4 | 5 | 2 | 3 | 4 | 5 | **3,90** | 3 |
| 4 | Becas | 3 | 4 | 3 | 4 | 3 | 3 | 4 | 4 | 5 | 3 | **3,50** | 2 |
| 5 | Gestión académica | 2 | 3 | 2 | 3 | 2 | 3 | 2 | 3 | 4 | 3 | **2,60** | 3 |
| 6 | Estudiantes | 2 | 2 | 2 | 3 | 3 | 3 | 2 | 3 | 4 | 4 | **2,60** | 3 |
| 7 | Promoción | 2 | 3 | 1 | 3 | 2 | 2 | 3 | 4 | 3 | 2 | **2,40** | 4 |
| 8 | Calificaciones | 2 | 2 | 2 | 2 | 3 | 2 | 2 | 3 | 4 | 3 | **2,35** | 4 |
| 9 | Autenticación | 1 | 1 | 1 | 2 | 2 | 2 | 1 | 2 | 3 | 5 | **1,70** | 4 |
| 10 | Matrículas | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 5 | **1,20** | 5 |

**Ajustes por dependencias (no por puntaje):**

- Becas va en la fase 2, antes que Notificaciones, aunque puntúa menos: todos los servicios envían avisos, así que cambiar Notificaciones toca cada flujo y conviene hacerlo cuando el patrón ya está probado.
- Calificaciones va antes que Promoción: Promoción lee las notas aprobadas.
- Autenticación va justo antes de Matrículas: el límite de sesiones y el control de dispositivos son requisito de la matrícula segura.

Las dependencias se hacen cumplir en el código (`database/index.js`, campo `deps`): el gateway rechaza migrar Matrículas con `DEPENDENCIAS_PENDIENTES` y revertir un dominio del que otros dependen con `DEPENDIENTES_MIGRADOS`.

## Supuestos frente a mediciones

Hoy las notas son juicio del equipo. En la fase 0 se reemplazan con datos:

| Criterio | Fuente en la fase 0 |
| --- | --- |
| Usuarios, carga, costo | Registros del servidor del SGA: solicitudes por hora y por módulo, CPU, consultas lentas |
| Dependencias | Revisión de qué tablas lee y escribe cada módulo |
| Criticidad, impacto | Entrevistas a Secretaría Académica, Bienestar Estudiantil y Dirección de TI |
| Riesgo, reversión | Ensayo de migración y reversión en el laboratorio (este repositorio) |

Si los datos cambian una nota, se recalcula y el orden puede moverse.

## Riesgos

| Riesgo | Probabilidad | Impacto | Mitigación |
| --- | --- | --- | --- |
| El gateway se vuelve punto único de falla o cuello de botella | Media | Alto | Lógica mínima, salud pasiva de instancias, réplicas de NGINX; su latencia se mide en cada prueba |
| Datos desincronizados entre monolito y servicio nuevo | Media | Alto | Un solo escritor, drenaje de 3 s, copia exacta como texto, verificación con conteo y huella md5 |
| Datos heredados inconsistentes (duplicados, sobrecupos del monolito) | Alta | Medio | La migración de Matrículas anula duplicados (conserva el más antiguo) y reporta paralelos con sobrecupo |
| Más piezas que operar (25 contenedores) | Alta | Medio | Plantilla común por servicio (`libs/common`), tableros de Grafana, documentación |
| La máquina de demostración no alcanza 1000 usuarios | Media | Medio | Documentar el límite real y el recurso agotado; ejecutar la carga desde otro equipo |
| Datos sensibles de Bienestar | Baja | Alto | Acceso solo con rol `welfare_staff`, base propia, controles OWASP |
| Conexión a la base cortada a mitad de transacción tumba un proceso | Hallado | Alto | Manejador de error por conexión prestada (corregido tras el escenario D) |
