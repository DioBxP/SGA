# ADR-001 · Migración progresiva con Strangler Fig detrás de un API Gateway

- **Estado:** aceptada
- **Contexto:** el SGA actual es un monolito con base compartida. Reescribirlo completo y cambiarlo en un solo día (big bang) arriesga la matrícula de todo un período, y el monolito debe seguir operando mientras se moderniza.
- **Decisión:** todas las solicitudes pasan por un API Gateway con una tabla de rutas por dominio (`sga_gateway.routes`). Migrar un dominio es copiar sus datos, verificarlos y cambiar su ruta al servicio nuevo. Revertir es devolver la ruta.
- **Alternativas descartadas:** reescritura total (riesgo y plazo); ramas por funcionalidad dentro del monolito (no resuelve escalamiento ni aislamiento de fallos).
- **Consecuencias:** monolito y servicios conviven meses; el gateway se vuelve componente crítico (se mitiga con salud pasiva, límites y réplicas de NGINX). Se demuestra en `tests/integration/migration.test.mjs`.
