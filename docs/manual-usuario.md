# Manual de usuario

Prototipo académico no oficial. Todos los datos son ficticios. Contraseña de todos los usuarios de prueba: `Uleam2027!`

| Usuario | Rol | Qué puede hacer |
| --- | --- | --- |
| `e00001` … `e05000` | Estudiante | Matrícula, notas, becas, citas, gimnasio, notificaciones, sesiones |
| `doc1` … `doc200` | Docente | Registrar notas de sus paralelos |
| `admin.academico` | Secretaría Académica | Estado de matrícula, estudiantes, cupos, promoción, becas |
| `bienestar` | Bienestar Estudiantil | Agenda de citas, notas clínicas, becas |
| `infra` | Infraestructura | Arquitectura en vivo, migración, Stress Lab, comparación, monitoreo, fallos, auditoría, seguridad |

## Estudiante

**Iniciar sesión.** Si ya tiene el máximo de sesiones abiertas (2 cuando Autenticación está en el servicio nuevo), el sistema muestra en qué dispositivos y le ofrece cerrar la más antigua. La casilla *Simular otro dispositivo* sirve para la demostración de varios dispositivos desde un mismo navegador.

**Matrícula.** Al abrir la pantalla, la matrícula queda "abierta" en ese dispositivo durante 15 minutos; otro dispositivo con el mismo usuario recibirá un aviso. Cada asignatura muestra sus paralelos con barra de ocupación. Pulse *Matricular*:

- *Matrícula confirmada* → el cupo es suyo.
- *Sin cupo* → otro estudiante tomó el último cupo un instante antes; elija otro paralelo.
- *Ya está matriculado* → no se duplica aunque pulse dos veces.
- *Sistema saturado, intente en unos segundos* → su lugar no se perdió; reintente.

La etiqueta *servicio nuevo* / *monolito* indica qué sistema atendió la solicitud (sirve para ver la migración en vivo).

**Notas, becas, citas y gimnasio.** Las citas y reservas se eligen por día; los turnos llenos no se pueden tomar. Si al solicitar una beca el servicio de notas no responde, la solicitud queda *pendiente de verificación* (no se pierde).

**Mis sesiones.** Lista de dispositivos con sesión abierta; *Cerrar* la revoca al instante (solo con el servicio nuevo de Autenticación).

## Docente

Elija un paralelo, escriba parcial 1, parcial 2 y examen final, y pulse *Guardar*. El promedio y el estado (APROBADO desde 7,00) se calculan solos; cada cambio queda en el historial.

## Secretaría Académica

- **Matrícula: estado** — confirmadas, cupos, duplicados y sobrecupos (deben ser 0).
- **Paralelos y cupos** — el servicio nuevo no permite bajar un cupo por debajo de los matriculados.
- **Promoción** — evalúa estudiantes; se promueve a quien aprobó todas las asignaturas de su semestre.
- **Becas** — aprobar o rechazar respetando el cupo de cada tipo.

## Bienestar

Agenda del día; al seleccionar una cita se ven y registran notas clínicas (solo este rol puede verlas).

## Infraestructura

- **Arquitectura en vivo** — diagrama que se actualiza cada 4 s: qué dominios atiende cada sistema y qué está caído.
- **Migración** — botones *Migrar*, *Revertir* y *Verificar* por dominio, en el orden de fases.
- **Stress Lab** — elija usuarios (10 a 1000 o propio), duración, tipo de prueba, operación y arquitectura; *Iniciar* muestra gráficos en vivo; el historial permite abrir y exportar CSV/JSON.
- **Comparar arquitecturas** — corre la misma carga en monolito, híbrida y microservicios y muestra la tabla y el gráfico.
- **Monitoreo** — CPU, RAM, cola y conexiones por proceso, e integridad de la matrícula; enlace a Grafana.
- **Simulación de fallos** — detener, iniciar, reiniciar, aislar de la red o limitar CPU/RAM de un contenedor; elegir 1, 2 o 3 instancias de Matrículas.
- **Eventos y auditoría** — cambios de ruta, migraciones y fallos simulados.
- **Seguridad y sesiones** — parámetros de sesiones y bloqueo, intentos sospechosos.
