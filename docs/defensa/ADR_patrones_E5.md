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
