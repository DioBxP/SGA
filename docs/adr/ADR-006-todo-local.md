# ADR-006 · Todo local con Docker Compose

- **Estado:** aceptada
- **Contexto:** requisito del curso: sin servicios en la nube.
- **Decisión:** `docker compose up` levanta 25 contenedores: 24 permanentes (datos, monolito, 12 procesos de servicios, gateway, Stress Lab, NGINX y observabilidad) y uno de carga inicial de datos. Alternativa sin Docker: `scripts/local-start.sh`.
- **Consecuencias:** costo cero y reproducible; el límite de carga lo pone el hardware del laboratorio. Los límites de CPU y RAM por contenedor son configurables en `.env`.
