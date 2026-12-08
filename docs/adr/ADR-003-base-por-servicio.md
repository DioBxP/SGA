# ADR-003 · Cada servicio es dueño exclusivo de su base

- **Estado:** aceptada
- **Contexto:** en el monolito cualquier módulo lee y escribe cualquier tabla; nadie es dueño del dato.
- **Decisión:** un servidor PostgreSQL con 13 bases (`sga_<servicio>`). Ningún servicio accede a tablas ajenas: consulta por API a través del gateway (con circuit breaker) o mantiene réplicas de solo lectura alimentadas por eventos (`*_ref` en Matrículas).
- **Alternativa descartada:** un servidor PostgreSQL por servicio (más aislamiento, pero 11 servidores no caben en un computador personal).
- **Consecuencias:** se necesita sincronizar por eventos y aceptar consistencia eventual en las réplicas (segundos). La consistencia fuerte se mantiene dentro de cada servicio.
