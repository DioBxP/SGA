# ADR-008 · Saturación: pool fijo, sala de espera, rate limiting y circuit breaker

- **Estado:** aceptada
- **Contexto:** el experimento inicial mostró que con una conexión por usuario PostgreSQL rechaza todo lo que pasa de `max_connections` (43 % a 70 % de fallos con 500 y 1000 usuarios).
- **Decisión:** pool fijo por instancia (10); limitador de concurrencia en Matrículas (64 en curso, cola de 2000, espera máx. 15 s, luego 503 con Retry-After); rate limit por IP en NGINX y por usuario en el gateway (20 escrituras / 10 s); timeouts y reintentos limitados con espera creciente; circuit breaker en llamadas entre servicios.
- **Consecuencias:** bajo picos el sistema responde más lento o con 503 controlados en lugar de caerse; ningún error 500 no controlado en la ráfaga de 400 matrículas (escenario E).
