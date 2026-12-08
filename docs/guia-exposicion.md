# Guía de exposición (20 a 25 minutos)

Antes de empezar: `docker compose up -d`, abrir http://localhost en dos navegadores (o uno normal y uno en modo incógnito) y Grafana en otra pestaña. Ejecutar una vez `docker compose run --rm seed node database/seed/seed.js --reset` para partir de datos limpios.

## 1. El problema (3 min)

- Mostrar el diagrama del monolito (`docs/arquitectura.md` §2) y las limitaciones.
- Mensaje: *el problema del monolito con 1000 estudiantes no es solo la velocidad: es que vende cupos que no existen*.

## 2. Por qué este orden (3 min)

- Matriz de priorización (`docs/matriz-priorizacion.md`): Gimnasio 4,70 → Matrículas 1,20.
- Regla: empezar donde un error cuesta poco; la mayor carga se ataca cuando la plataforma ya demostró que funciona.

## 3. Migrar Gimnasio sin interrumpir el SGA (4 min)

1. Entrar como `infra` → **Arquitectura en vivo**: todo en el monolito.
2. En el otro navegador, entrar como `e00010` → **Gimnasio**: reservar; la etiqueta dice *monolito*.
3. **Migración** → *Migrar* Gimnasio. Señalar: dependencias, solo lectura, drenaje, copia, verificación (huellas iguales).
4. Volver al estudiante: reservar otro turno → *servicio nuevo*. La matrícula sigue en el monolito (coexistencia).
5. *Revertir* y mostrar que la reserva hecha en el servicio nuevo sigue ahí.

## 4. Cinco dispositivos y último cupo (5 min)

Opción en vivo: `npm run test:concurrency` (≈2 min) y comentar la salida:

- Monolito: el mismo estudiante termina con 3 a 5 matrículas de la misma materia; sobrecupo en 18–20 de 20 intentos con 5 estudiantes por el último cupo; doble clic → 7 a 9 registros.
- Microservicios: máximo 2 sesiones; 1 matrícula válida; nunca más de un ganador; doble clic → 1 registro y 9 repeticiones con la respuesta original.

Opción manual: con el estudiante, marcar *Simular otro dispositivo* en tres pestañas incógnito → el tercer inicio de sesión muestra el límite; en la segunda pestaña, la matrícula avisa *abierta en otro dispositivo*.

## 5. 500 y 1000 usuarios (5 min)

- **Stress Lab**: 500 usuarios, carga, matrícula, arquitectura actual → *Iniciar*. Mientras corre, abrir Grafana (tablero *SGA 2.0 · Visión general*).
- **Comparar arquitecturas**: mostrar resultados ya ejecutados (tabla y gráfico) y leerlos con honestidad: en un solo equipo los microservicios pueden ser más lentos (más procesos y saltos de red compitiendo por la misma CPU); su ventaja es la corrección, el aislamiento de fallos y la posibilidad de escalar solo Matrículas en otro hardware.

## 6. Si se cae Gimnasio, la matrícula sigue (3 min)

**Simulación de fallos** → detener `sga-gym`. **Arquitectura en vivo** lo muestra en rojo. El estudiante se matricula y consulta notas sin problema; Gimnasio responde *no disponible* en milisegundos (no se cuelga). Iniciarlo de nuevo.

## 7. Cierre (2 min)

- Hallazgos reales durante el desarrollo, corregidos gracias a las pruebas: escrituras tardías al migrar (→ drenaje), pérdida de microsegundos al copiar (→ copia como texto), caída de una instancia por conexión cortada (→ manejador de errores), candados de sesiones inexistentes (→ resincronización de Redis).
- Próximo paso: fase 0 con datos reales del SGA de la ULEAM.

## Preguntas probables

| Pregunta | Respuesta corta |
| --- | --- |
| ¿Por qué no Redis para los cupos? | Redis acelera, pero puede caerse o perder datos; la garantía está en PostgreSQL (prueba con Redis caído: sigue sin duplicar) |
| ¿Y si se cae el gateway? | Es el punto único del patrón (AWS lo advierte); se mitiga con lógica mínima y réplicas detrás de NGINX |
| ¿Por qué microservicios si fueron más lentos? | Porque se miden en un solo equipo saturado; permiten escalar solo Matrículas, aislar fallos y desplegar sin detener todo |
| ¿Cómo evitan que el monolito y el nuevo escriban a la vez? | Un solo escritor por dominio: solo lectura + drenaje antes de copiar |
| ¿Qué es Torollo? | Lo interpretamos como Taurus (bzt); el repositorio incluye configuraciones Taurus que ejecutan el mismo escenario k6 |
