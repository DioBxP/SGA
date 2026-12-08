# Manual técnico

## Requisitos

| Modo | Requisitos | Recomendado para |
| --- | --- | --- |
| Docker (recomendado) | Docker Engine o Docker Desktop con Compose v2; 4 núcleos y 16 GB de RAM para 1000 usuarios en el mismo equipo (estimado) | Exposición y pruebas de carga |
| Local sin Docker | Node.js 20+, PostgreSQL 16, Redis 7, RabbitMQ 3.12+ | Desarrollo y equipos sin Docker |

## Arranque con Docker

```bash
cp .env.example .env          # cambie las claves
docker compose up -d --build  # la primera vez descarga imágenes y compila (varios minutos)
docker compose ps             # todos "healthy"; el contenedor "seed" termina con código 0
```

- Aplicación: http://localhost
- Grafana: http://localhost/grafana (anónimo en modo lectura; admin con GRAFANA_ADMIN_PASSWORD)
- RabbitMQ: http://localhost:15672
- Prometheus: http://localhost:9090
- Contratos OpenAPI: http://localhost/docs/enrollment (y `/docs/<servicio>` para cada uno)

Volver a cargar los datos de demostración desde cero:

```bash
docker compose run --rm seed node database/seed/seed.js --reset
docker compose restart
```

## Arranque local sin Docker

```bash
npm ci && npm run build          # compila librería común, servicios, gateway y Stress Lab
node database/seed/seed.js       # crea 13 bases, esquemas y datos (5000 estudiantes)
bash scripts/local-start.sh      # monolito :4000, servicios :3001-3010, Matrículas :3004 y :3014, gateway :8080, lab :3100
cd frontend && npm ci && npm run dev   # http://localhost:5173 (proxy a :8080 y :3100)
bash scripts/local-stop.sh
```

Variables útiles: `ENROLLMENT_INSTANCES=1|2|3`, `PGHOST`, `REDIS_HOST`, `RABBITMQ_URL`, `JWT_SECRET`.

## Estructura del repositorio

```
frontend/            React + TypeScript + Tailwind (estructura compatible con Lovable)
legacy-monolith/     SGA Legacy: Express, base compartida, validación solo en código
api-gateway/         Fachada Strangler Fig: rutas, balanceo, rate limit, migración y reversión
services/            auth, students, academic, enrollment, grades, promotion, welfare, scholarships, gym, notifications (NestJS)
libs/common/         Transversal: BD y transacciones, JWT y roles, outbox/eventos, métricas, circuit breaker, limitador, Swagger
database/            Esquemas SQL por servicio, datos de demostración, especificación de dominios y migrador
stress-lab/          Backend del Stress Lab, motor nativo, escenario k6, configuraciones Taurus
infrastructure/      Dockerfiles y plantilla de NGINX
monitoring/          Prometheus y tableros de Grafana
tests/               Unitarias e integración (contratos, seguridad, concurrencia, migración, fallos)
docs/                Arquitectura, ADR, matriz, plan, informe de rendimiento, manuales y guía de exposición
```

## Anatomía de un servicio

Cada servicio es un archivo `services/<nombre>/src/main.ts` con su módulo NestJS y una llamada a `bootstrapService()` de `libs/common`, que agrega:

- pool PostgreSQL fijo (`DB_POOL_MAX`), aplicación idempotente del esquema `database/schemas/<nombre>.sql` con bloqueo consultivo;
- guard JWT global con roles (`@Roles`) y revocación inmediata vía Redis para tokens del servicio nuevo;
- filtro de errores que separa **NEGOCIO** (4xx) de **TÉCNICO** (5xx) y los cuenta en Prometheus;
- `/health`, `/health/ready`, `/metrics` y Swagger en `/docs/<nombre>`;
- bus de eventos RabbitMQ con relay de outbox y reconexión automática.

## API Gateway

| Ruta | Descripción |
| --- | --- |
| `/api/<dominio>/...` | Se reenvía al monolito o al servicio nuevo según la tabla de rutas; cabeceras de respuesta `x-sga-target` y `x-sga-upstream` |
| `GET /api/admin/routes` | Tabla de rutas, dependencias y modo solo lectura del monolito |
| `POST /api/admin/routes/:d/migrate` · `rollback` · `verify` | Migrar, revertir, verificar |
| `GET /api/admin/health` | Salud de cada destino e instancia |
| `GET /api/admin/route-events` · `migrations` | Auditoría |
| `POST /api/admin/preset/monolith|microservices|restore` | Solo con `LAB_MODE=true`: comparar arquitecturas con datos replicados |

## Stress Lab

| Ruta (`/api/lab/...`) | Descripción |
| --- | --- |
| `GET config` | Motores disponibles (k6 / nativo), modo laboratorio, Docker |
| `POST tests` | Inicia una prueba: `vus`, `durationS`, `rampS`, `profile` (load, stress, spike, soak, recovery), `operation`, `architecture`, `engine`, `resetData` |
| `GET live` · `POST tests/stop` | Progreso en vivo y detener |
| `GET tests` · `tests/:id` · `tests/:id/export?format=csv|json` | Historial y exportación |
| `POST compare` · `GET compare/status` | Comparación automática de arquitecturas |
| `GET chaos/targets` · `POST chaos` · `POST scale/enrollment` | Fallos (stop, start, restart, isolate, reconnect, limit) y escalado |
| `GET integrity` · `GET snapshot` | Integridad de matrícula y foto de métricas |

Seguridad del laboratorio: solo rol `infra_admin`; solo escenarios predefinidos con parámetros validados; k6 se invoca sin shell; Docker solo sobre contenedores con etiqueta `sga.chaos=true` y una lista cerrada de acciones. El contenedor del laboratorio monta el socket de Docker: en un despliegue real se desactiva (`CHAOS_ENABLED=false`).

## Pruebas

```bash
npm run test:unit            # sin servicios en marcha
npm run test:contracts       # requieren el sistema en marcha (local o Docker)
npm run test:security
npm run test:concurrency     # requiere LAB_MODE=true
npm run test:migration
npm run test:faults          # en Docker: SGA_MODE=docker SGA_URL=http://localhost
REPORT_DIR=tests/reports npm run test:all
```

Contra Docker (desde el equipo anfitrión, con Node instalado y `npm ci` hecho):

```bash
export SGA_URL=http://localhost LAB_URL=http://localhost/api/lab SGA_MODE=docker
export PGPASSWORD=<POSTGRES_PASSWORD de .env> LAB_BYPASS_KEY=<LAB_BYPASS_KEY de .env>
npm run test:security && npm run test:concurrency && npm run test:migration && npm run test:faults
```

Las pruebas de contratos llaman directamente a cada servicio (puertos 4000 y 3001–3010), que Docker no publica: ejecútelas en modo local. La comprobación de escritura directa al monolito en la prueba de migración se omite si su puerto no está publicado.

## Problemas frecuentes

| Síntoma | Causa y solución |
| --- | --- |
| `nginx` no arranca: "duplicate" en el map | `LAB_BYPASS_KEY` vacía en `.env` |
| 401 en todos los servicios tras reiniciar uno | `JWT_SECRET` distinto entre contenedores: use el mismo `.env` |
| `MATRICULA_EN_OTRO_DISPOSITIVO` inesperado | Otra sesión del estudiante tiene la matrícula abierta (15 min) o quedó un candado de una sesión borrada: reinicie Autenticación (resincroniza Redis) |
| Muchas `429` en pruebas manuales | Rate limit por usuario (20 escrituras / 10 s); ajuste `RATE_LIMIT_WRITES_PER_10S` |
| cAdvisor sin métricas en Docker Desktop | Limitación de Docker Desktop; en Linux funciona completo |
