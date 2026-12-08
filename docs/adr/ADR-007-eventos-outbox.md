# ADR-007 · Eventos con patrón outbox y consumo idempotente

- **Estado:** aceptada
- **Contexto:** avisar de una matrícula que luego hace ROLLBACK, o perder el aviso si RabbitMQ está caído, rompe la confianza en el sistema.
- **Decisión:** el evento se inserta en la tabla `outbox` en la misma transacción del cambio; un relay lo publica después del COMMIT con confirmación del broker. Cada consumidor registra el id en `processed_events`.
- **Consecuencias:** entrega al menos una vez y procesamiento exactamente una vez por consumidor; los avisos pueden llegar con segundos de retraso.
