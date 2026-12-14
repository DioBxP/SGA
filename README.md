# SGA 2.0 · ULEAM — Migración progresiva con Strangler Fig

[![CI](https://github.com/DioBxP/SGA/actions/workflows/ci.yml/badge.svg)](https://github.com/DioBxP/SGA/actions/workflows/ci.yml)

> Prototipo académico **no oficial** · Asignatura Arquitectura del Computador · Universidad Laica Eloy Alfaro de Manabí · Datos ficticios

Sistema de gestión académica (matrícula, calificaciones, promoción, bienestar, becas y gimnasio) que reemplaza **por partes** un monolito anticuado por 10 microservicios, sin apagar nunca el sistema, y una herramienta propia (**SGA Stress Lab**) para medir qué pasa cuando 500 o 1000 estudiantes se matriculan a la vez. Todo corre en local, sin servicios en la nube.

## Recorrido del laboratorio

En el rol **Infraestructura**, abran **Migrar un servicio** para demostrar Gimnasio, **Probar Matrículas** para lanzar la misma carga en dos arquitecturas y **Ver resultados** para consultar la comparación o la evidencia guardada. El resto de funciones técnicas está en **Herramientas avanzadas**.

- [Guía de exposición en tres pasos](docs/guia-exposicion.md)
- [Demostración de arquitectura, patrones y fallos](docs/defensa/DEMOSTRACION.md)
- [Preparar Matrículas en un nodo separado](docs/despliegue-servidor.md#prueba-de-matrículas-en-un-nodo-separado)

## Qué incluye

| Componente | Carpeta | Tecnología |
| --- | --- | --- |
| Monolito de referencia (el "antes") | `legacy-monolith/` | Node.js + Express, una base compartida |
| 10 microservicios | `services/` | NestJS + TypeScript, una base PostgreSQL por servicio |
| API Gateway Strangler Fig | `api-gateway/` | Tabla de rutas por dominio, migración, verificación y reversión |
| Frontend por roles | `frontend/` | React + TypeScript + Tailwind (estructura compatible con **Lovable**) |
| SGA Stress Lab | `stress-lab/` | k6 o motor nativo, configuraciones **Taurus**, simulación de fallos con Docker |
| Bases de datos y datos de demostración | `database/` | PostgreSQL 16: 13 bases, 5000 estudiantes, 200 docentes, 100 asignaturas, 300 paralelos |
| Mensajería, caché, entrada | `docker-compose.yml` | RabbitMQ, Redis, NGINX |
| Observabilidad | `monitoring/` | Prometheus, Grafana, cAdvisor, exportadores |
| Pruebas | `tests/` | Unitarias, contratos, seguridad, concurrencia (A–E), migración, aislamiento de fallos |
| Documentación | `docs/` | Arquitectura (C4 y secuencias), 8 ADR, matriz, plan, informe de rendimiento, manuales, guía de exposición |

## Inicio rápido (Docker)

```bash
cp .env.example .env            # cambie las claves
docker compose up -d --build
```

Abra **http://localhost** e inicie sesión con una cuenta sintética del laboratorio.

| Usuario | Rol |
| --- | --- |
| `e00010` (o `e00001`…`e05000`) | Estudiante |
| `doc12` | Docente |
| `admin.academico` | Secretaría Académica |
| `bienestar` | Bienestar Estudiantil |
| `infra` | Infraestructura (migración, Stress Lab, fallos) |

Grafana: http://localhost/grafana · RabbitMQ: http://localhost:15672 · Prometheus: http://localhost:9090 · Contratos OpenAPI: http://localhost/docs/enrollment

Sin Docker: ver [manual técnico](docs/manual-tecnico.md) (`scripts/local-start.sh`).

## Cómo se evitan las malas prácticas en la matrícula

| Escenario | Control | Resultado medido |
| --- | --- | --- |
| A. Un estudiante en 5 dispositivos | Máx. 2 sesiones (configurable), matrícula abierta en un solo dispositivo, índice único en PostgreSQL | 1 matrícula válida (monolito: 3 a 5) |
| B. 5 estudiantes por el último cupo | `UPDATE … WHERE taken < capacity` en la misma transacción + `CHECK` | 0 sobrecupos en 20 intentos (monolito: 18 a 20 de 20) |
| C. Doble clic | Clave de idempotencia única por intento | 1 registro y 9 repeticiones con la respuesta original (monolito: 7 a 9 registros) |
| D. Fallo a mitad | Transacción ACID + outbox | 0 cupos perdidos, 0 matrículas huérfanas |
| E. Saturación | Pool fijo, sala de espera, rate limit, circuit breaker | 0 errores 500, 0 sobrecupos en una ráfaga de 400 matrículas |

Detalle y comparación de arquitecturas con 500 y 1000 usuarios: [informe de rendimiento](docs/informe-rendimiento.md).

## Orden de migración

Gimnasio → Bienestar → Becas (fase 2) → Notificaciones, Estudiantes, Académico (fase 3) → Calificaciones, Promoción, Autenticación (fase 4) → **Matrículas** (fase 5). Justificación: [matriz de priorización](docs/matriz-priorizacion.md) y [ADR-002](docs/adr/ADR-002-orden-de-migracion.md). El gateway impide migrar un dominio antes que sus dependencias.

## Pruebas

```bash
npm ci && npm run build
npm run test:unit
bash scripts/local-start.sh && REPORT_DIR=tests/reports npm run test:all
```

**Integración continua:** cada push a `main` y cada Pull Request ejecutan [GitHub Actions](.github/workflows/ci.yml): compilación del backend y pruebas unitarias, verificación de tipos y compilación del frontend, validación de `docker-compose` (local y servidor) y construcción de las tres imágenes Docker. Las pruebas de integración necesitan el stack completo y se corren en local.

En un laboratorio aislado con datos de demostración, `npm run test:comparison` comprueba el agrupamiento de dos corridas y la verificación en PostgreSQL. La prueba reinicia las matrículas del período de demostración.

## Documentación

- [Arquitectura (C4, transición, secuencias, eventos)](docs/arquitectura.md)
- [Decisiones de arquitectura (ADR)](docs/adr/)
- [Matriz de priorización y riesgos](docs/matriz-priorizacion.md)
- [Plan de migración y reversión](docs/plan-migracion-y-reversion.md)
- [Informe de rendimiento](docs/informe-rendimiento.md)
- [Relación con Arquitectura del Computador](docs/arquitectura-del-computador.md)
- [Manual técnico](docs/manual-tecnico.md) · [Manual de usuario](docs/manual-usuario.md)
- [Guía de exposición](docs/guia-exposicion.md)
- [Lovable y Taurus ("Torollo")](docs/lovable-y-taurus.md)
- [Fundamentos y referencias](docs/fundamentos.md)

## Línea base y variante por patrón

Abre **Infraestructura → Herramientas avanzadas → Implementación e impacto → Cuatro patrones a prueba**. La [guía de defensa](docs/defensa/README.md) enlaza los diagramas, los ADR, las 24 corridas y el anexo para exponer.
