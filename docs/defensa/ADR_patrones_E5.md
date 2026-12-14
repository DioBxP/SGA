# Decisiones evaluadas con PoC HTTP

**Registro experimental del 12 de diciembre de 2026.** Autoría académica y fecha de adopción a confirmar con el equipo. El [registro E5](../evidencia/experimentos-e5/resultados_E5_patrones_poc.json) contiene los tres pares de cada decisión y los umbrales aplicados. Las referencias apuntan al informe E2 y a la arquitectura. Para reproducirlo, consultar [el ejecutor](../../tests/experimental/e5/README.md).

## ADR-001 · Enrutar gradualmente por fachada y adaptar el contrato

**Estado.** Aceptada para la transición. Responsable sugerido, integrante 1. Complementa los ADR-002 y ADR-005.

**Contexto y decisión.** QS-04 requiere mantener el contrato y revertir de forma verificable. El gateway enruta por dominio y la capa anticorrupción adapta datos y eventos. Se prepara primero Gym y Bienestar. La copia se verifica antes de cambiar la ruta. Sustento de la secuencia. [Fowler](https://martinfowler.com/bliki/StranglerFigApplication.html) · [Newman](https://samnewman.io/books/monolith-to-microservices/)

**Alternativas.** Mantener el acceso directo obliga a cambiar clientes durante el corte. Conmutar todo en una entrega reduce el tiempo de coexistencia, pero aumenta el alcance de una reversión.

**Hipótesis, prueba y resultado.** E5-P01 comparó el mismo origen directo y tras proxy en dos consultas sintéticas. Umbral ≤ 50 ms de p95 añadido, cero incompatibilidades. La variante añadió 16,13 a 23,73 ms y conservó los contratos en tres pares. El p95 de este proxy se mide en la PoC. El costo del gateway completo se determina en el despliegue.

**Consecuencia y revisión.** El gateway queda en la ruta crítica. Revisar si el p95 añadido supera el criterio o falla la verificación de datos. El ensayo existente de Gimnasio registra su reversión y el ejecutor incorpora Bienestar.

## ADR-009 · Mantener un circuit breaker alrededor de la dependencia

**Estado.** Propuesta respaldada en la PoC. Responsable sugerido, integrante 2. Complementa el ADR-001.

**Contexto y decisión.** QS-05 busca que una caída de Calificaciones o de un legado dependiente no agote al servicio consumidor. El cliente usa un reintento con espera y deja una respuesta degradada identificable. El circuito frena llamadas mientras la dependencia permanece caída.

**Alternativas.** Fallar de inmediato simplifica la operación, pero pierde recuperación en fallos transitorios. Reintentar sin circuito preserva intentos durante fallos breves, a cambio de carga adicional cuando el fallo se sostiene.

**Hipótesis, prueba y resultado.** E5-P02 aplicó el mismo fallo 503 y el mismo reintento a base y variante. Se exigió ≥ 30 % de reducción, recuperación ≤ 700 ms y p95 ≤ 100 ms con todas las respuestas válidas en el servicio independiente. Las llamadas fallidas fueron 198 frente a 82 en el agregado. Los 39 controles del servicio independiente pasaron en la variante. La recuperación fue de 34,00 a 200,09 ms. Tres pares cumplieron.

**Consecuencia y revisión.** El circuito reduce llamadas a cambio de prolongar algunas respuestas degradadas. Ajustar la ventana de reapertura con la tasa de recuperación y verificar persistencia en Becas durante la caída integral.

## ADR-010 · Descartar la partición fija 2 + 2 para la ráfaga medida

**Estado.** Variante ensayada y descartada para este perfil. Responsable sugerido, integrante 3. Complementa el ADR-009.

**Contexto y decisión.** QS-06 exige proteger Becas durante el pico de Citas sin transferirle a Citas una pérdida excesiva. Se mantuvo capacidad total de cuatro plazas de ejecución en ambas variantes. La variante fija 2 + 2 se descarta ante el aumento de 503 de Citas.

**Alternativas.** Usar una cola compartida permite aprovechar toda la capacidad, pero expone Becas al pico de Citas. Reservar capacidad asimétrica o admitir préstamo controlado podría reducir el costo del aislamiento y requiere una nueva prueba. [Microsoft, patrón Bulkhead](https://learn.microsoft.com/azure/architecture/patterns/bulkhead)

**Hipótesis, prueba y resultado.** E5-P03 fijó p95 ≤ 100 ms y 100 % de respuestas válidas en Becas, con hasta diez 503 adicionales en Citas. Becas pasó de p95 de 547,67–562,13 ms a 31,89–55,75 ms. Citas sumó 38–42 rechazos 503 adicionales por corrida. Cero pares cumplieron el criterio conjunto.

**Consecuencia y revisión.** Reservar capacidad puede proteger a un servicio y desperdiciar recursos cuando la carga es desigual. Reconsiderar al estabilizar las tasas de llegada o si una reserva asimétrica cumple ambos criterios.

## ADR-011 · Aplicar un límite por cliente antes de la cola

**Estado.** Propuesta respaldada para el perfil de la PoC. Responsable sugerido, integrante 4. Complementa el ADR-008 del repositorio.

**Contexto y decisión.** QS-07 requiere proteger solicitudes normales durante un exceso de un cliente. La variante limita a cinco solicitudes por ventana de 500 ms en el laboratorio. El gateway de la aplicación usa sus propios valores y su contador compartido.

**Alternativas.** Admitir todo y esperar el vencimiento de la cola brinda el mismo acceso inicial a todos, pero produce más 503. Un límite global sencillo protege capacidad sin diferenciar carga normal de la ráfaga.

**Hipótesis, prueba y resultado.** E5-P04 usó la misma cola y cambió únicamente el límite. Se esperaban cero 503, rechazos 429 y todas las respuestas del usuario normal en 200 con p95 ≤ 250 ms. Se observaron 240 frente a cero 503 en tres pares y 288 rechazos 429 en la variante. Las 39 solicitudes normales obtuvieron 200. Tres pares cumplieron. [Microsoft, patrón Throttling](https://learn.microsoft.com/azure/architecture/patterns/throttling)

**Consecuencia y revisión.** Un límite demasiado bajo reduce solicitudes aceptadas. Medir la distribución por cliente y revisar si usuarios normales reciben 429 o si la cola se llena.

## Repetición después de la revisión

La [vista de arquitectura](../../frontend/public/Patrones_SGA.html) muestra el diagrama de línea base y variante de cada patrón. Se repitió el ensayo con los mismos umbrales y tres pares por patrón. [Registro de las 24 corridas](../evidencia/experimentos-e5/resultados_E5_patrones_actualizados.json).

# ADR de los cuatro patrones E5 del SGA 2.0

24 corridas HTTP locales con datos sintéticos. Se alternó el orden de la línea base y la variante en tres pares por patrón. Cada corrida usa 13 olas separadas por 140 ms. La rampa tiene 3 olas de 2, 4 y 6, el pico tiene 3 de 16 y el tramo sostenido 7 de 8. El tráfico de cada patrón detalla qué solicitudes agrega o distribuye sobre esas olas.

### ADR-001 · Fachada Strangler Fig (E5-P01)

**Línea base.** El cliente consulta el origen HTTP directamente. La comprobación normaliza la respuesta de la línea base para contrastar el contrato.

**Variante.** La fachada recibe la petición, consulta el mismo origen y adapta el contrato de Citas y Gimnasio.

**Perfil.** 116 lecturas alternadas por corrida. El mismo origen conserva 8 ms de demora.

**Criterio QS-04.** p95 añadido ≤ 50 ms y cero incompatibilidades.

| Par | Línea base | Variante | Resultado |
| --- | --- | --- | --- |
| 1 | p95 58,7 ms, 0 incompatibles | p95 63,95 ms, 0 incompatibles | Cumple. 5,25 ms añadidos. |
| 2 | p95 32,84 ms, 0 incompatibles | p95 56,57 ms, 0 incompatibles | Cumple. 23,73 ms añadidos. |
| 3 | p95 33,29 ms, 0 incompatibles | p95 52,36 ms, 0 incompatibles | Cumple. 19,07 ms añadidos. |

**Decisión.** Mantener la fachada para los cortes por dominio y medir el costo del gateway completo.

**Demostración.** En Migrar un servicio, muestra la ruta de Gimnasio, migra, comprueba conteo y huella y revierte. El ensayo HTTP habilita o evita el proxy. Detener el gateway rompería la entrada común del portal.

### ADR-009 · Circuit breaker (E5-P02)

**Línea base.** El consumidor reintenta una vez y entrega una respuesta degradada ante un fallo. La ruta independiente sigue disponible.

**Variante.** El circuito abre tras tres fallos y admite una nueva prueba tras 420 ms. Conserva el reintento y la respuesta degradada.

**Perfil.** 58 consultas dependientes y 13 independientes por corrida. El origen devuelve 503 entre 280 y 1.120 ms en los dos modos.

**Criterio QS-05.** Reducción de fallos al origen ≥ 30 %, recuperación ≤ 700 ms y 100 % de respuestas válidas en la ruta independiente con p95 ≤ 100 ms.

| Par | Línea base | Variante | Resultado |
| --- | --- | --- | --- |
| 1 | 66 fallos al origen | 22 fallos al origen | Cumple. 66,67 % menos fallos. Recuperación 186,4 ms. Ruta nueva 13/13 en 200, p95 17,77 ms. |
| 2 | 66 fallos al origen | 22 fallos al origen | Cumple. 66,67 % menos fallos. Recuperación 181 ms. Ruta nueva 13/13 en 200, p95 17,35 ms. |
| 3 | 66 fallos al origen | 22 fallos al origen | Cumple. 66,67 % menos fallos. Recuperación 181,24 ms. Ruta nueva 13/13 en 200, p95 17,91 ms. |

**Decisión.** Mantener el circuito para reducir solicitudes a la dependencia y calibrar el tiempo que se muestra el estado degradado.

**Demostración.** En Simulación de fallos, detener y restaurar Calificaciones permite observar el efecto en Becas. Ese apagado es el estímulo del SGA. El ensayo local alterna el circuito con el mismo estímulo en ambos modos.

### ADR-010 · Bulkhead de Citas y Becas (E5-P03)

**Línea base.** Citas y Becas comparten cuatro plazas de ejecución y hasta 48 solicitudes en espera.

**Variante.** Cada dominio recibe dos plazas y hasta 24 solicitudes en espera. Se mantiene el máximo de espera en 520 ms.

**Perfil.** 116 solicitudes a Citas y 26 a Becas por corrida. El trabajo demora 90 ms en Citas y 10 ms en Becas. Capacidad total de cuatro plazas en los dos modos.

**Criterio QS-06.** Becas responde 100 % y su p95 ≤ 100 ms. Citas suma como máximo diez 503 por corrida.

| Par | Línea base | Variante | Resultado |
| --- | --- | --- | --- |
| 1 | Becas p95 554,61 ms y 14/26 en 200. Citas 28 en 503 | Becas p95 40,92 ms y 26/26 en 200. Citas 68 en 503 | Fuera del criterio. 40 respuestas 503 adicionales en Citas. |
| 2 | Becas p95 544,44 ms y 14/26 en 200. Citas 28 en 503 | Becas p95 31,23 ms y 26/26 en 200. Citas 68 en 503 | Fuera del criterio. 40 respuestas 503 adicionales en Citas. |
| 3 | Becas p95 542,68 ms y 14/26 en 200. Citas 28 en 503 | Becas p95 41,19 ms y 26/26 en 200. Citas 70 en 503 | Fuera del criterio. 42 respuestas 503 adicionales en Citas. |

**Decisión.** Descartar el reparto fijo 2 + 2 para esta carga. La mejora de Becas deja demasiados rechazos en Citas.

**Demostración.** El ejecutor recrea las colas al alternar el modo. Para esta comparación Citas y Becas siguen disponibles en ambas variantes.

### ADR-011 · Límite de solicitudes por cliente (E5-P04)

**Línea base.** Todo el tráfico pasa directo a la cola. La saturación produce 503.

**Variante.** El filtro admite cinco solicitudes por cliente cada 500 ms. El exceso recibe 429 antes de llegar a la misma cola.

**Perfil.** 116 solicitudes de ráfaga y 13 normales por corrida. Cola de dos plazas, cuatro esperas y 220 ms de espera máxima.

**Criterio QS-07.** 429 controlados, cero 503 y 100 % de respuestas normales en 200 con p95 ≤ 250 ms.

| Par | Línea base | Variante | Resultado |
| --- | --- | --- | --- |
| 1 | 80 en 503, 0 en 429. Tráfico normal 12/13 en 200, p95 216,02 ms | 0 en 503, 96 en 429. Tráfico normal 13/13 en 200, p95 186,14 ms | Cumple. Límite aplicado antes de la cola. |
| 2 | 79 en 503, 0 en 429. Tráfico normal 11/13 en 200, p95 170,44 ms | 0 en 503, 96 en 429. Tráfico normal 13/13 en 200, p95 158,27 ms | Cumple. Límite aplicado antes de la cola. |
| 3 | 80 en 503, 0 en 429. Tráfico normal 11/13 en 200, p95 184,77 ms | 0 en 503, 96 en 429. Tráfico normal 13/13 en 200, p95 188,04 ms | Cumple. Límite aplicado antes de la cola. |

**Decisión.** Mantener el filtro antes de la cola y calibrarlo con el tráfico del gateway.

**Demostración.** El ejecutor alterna el filtro y mantiene la cola y el tráfico. En el SGA, usa Prometheus y Grafana para observar los códigos. La caída de Redis también afecta otras funciones del portal.
