# Arquitectura del SGA 2.0

Los diagramas están en Mermaid (se ven directamente en GitHub, GitLab y VS Code con la extensión Mermaid). Siguen el modelo C4: contexto, contenedores y componentes, más secuencias de los escenarios críticos.

## 1. Contexto (C4 nivel 1)

```mermaid
flowchart LR
  est([Estudiante]) --> sga
  doc([Docente]) --> sga
  sec([Secretaría Académica]) --> sga
  bie([Bienestar Estudiantil]) --> sga
  inf([Administración de Infraestructura]) --> sga
  sga[[SGA 2.0 ULEAM<br/>matrícula, notas, promoción,<br/>bienestar, becas, gimnasio]]
  sga -. métricas .-> obs[(Prometheus + Grafana)]
```

## 2. Antes: el monolito

```mermaid
flowchart TB
  u([Usuarios]) --> app
  subgraph app[SGA Legacy · un proceso Express]
    auth[Autenticación] --- est[Estudiantes] --- aca[Académico] --- mat[Matrículas]
    not[Notas] --- pro[Promoción] --- bie[Bienestar] --- bec[Becas] --- gym[Gimnasio] --- ntf[Notificaciones]
  end
  app --> db[(PostgreSQL sga_legacy<br/>BASE COMPARTIDA<br/>un pool de 20 conexiones)]
```

Problemas que se miden en el proyecto: validación de cupos y duplicados solo en código (SELECT y luego INSERT), sesiones sin límite ni revocación, un pool para todos los módulos, escalamiento todo o nada, un fallo en cualquier módulo afecta al proceso entero.

## 3. Después: microservicios (C4 nivel 2 · contenedores)

```mermaid
flowchart TB
  u([500 a 1000 usuarios]) --> nginx[NGINX<br/>frontend React · rate limit por IP]
  nginx --> gw[API Gateway<br/>tabla de rutas Strangler Fig<br/>rate limit por usuario · balanceo]
  nginx --> lab[Stress Lab<br/>k6 / motor nativo · fallos con Docker]
  gw --> auth[Autenticación] & stu[Estudiantes] & aca[Académico]
  gw --> e1[Matrículas 1] & e2[Matrículas 2] & e3[Matrículas 3]
  gw --> gra[Calificaciones] & pro[Promoción] & wel[Bienestar] & sch[Becas] & gym[Gimnasio] & ntf[Notificaciones]
  auth --> dba[(sga_auth)]
  stu --> dbs[(sga_students)]
  aca --> dbac[(sga_academic)]
  e1 & e2 & e3 --> dbe[(sga_enrollment)]
  gra --> dbg[(sga_grades)]
  pro --> dbp[(sga_promotion)]
  wel --> dbw[(sga_welfare)]
  sch --> dbsc[(sga_scholarships)]
  gym --> dbgy[(sga_gym)]
  ntf --> dbn[(sga_notifications)]
  auth & e1 & e2 & e3 --- redis[(Redis<br/>sesiones · candado · rate limit)]
  auth & stu & aca & e1 & gra & pro & wel & sch & gym & ntf --- mq[[RabbitMQ<br/>exchange sga.events]]
  prom[Prometheus] -. scrape /metrics .-> gw & e1 & auth
  graf[Grafana] --> prom
```

Una sola instancia de PostgreSQL aloja 13 bases independientes. Ningún servicio lee tablas de otro: consulta por API (a través del gateway) o mantiene réplicas de solo lectura alimentadas por eventos.

## 4. Transición (Strangler Fig)

```mermaid
flowchart LR
  u([Usuarios]) --> gw{API Gateway<br/>¿dominio migrado?}
  gw -- no --> legacy[Monolito<br/>módulos restantes]
  gw -- sí --> new[Servicio nuevo]
  legacy --> ldb[(BD compartida)]
  new --> ndb[(BD propia)]
  legacy <-. eventos (outbox + capa anticorrupción) .-> mq[[RabbitMQ]]
  new <-. eventos .-> mq
```

Reglas de la transición:

1. **Un solo escritor por dominio.** Al migrar, el monolito marca el dominio como solo lectura (`domain_flags`) y espera 3 s de drenaje antes de copiar. Una escritura directa al monolito de un dominio migrado recibe `503 DOMINIO_MIGRADO`.
2. **Dependencias primero.** Matrícula no se migra hasta que Estudiantes, Académico, Calificaciones, Autenticación y Notificaciones estén migrados. No se revierte un dominio del que dependen otros ya migrados.
3. **Verificación obligatoria.** Tras copiar se comparan conteo y huella md5 de cada tabla. Si no coinciden, la ruta no cambia y el monolito recupera la escritura.
4. **Capa anticorrupción.** El monolito publica eventos (tabla `legacy_outbox`) cuando escribe algo que ya pertenece a un servicio nuevo, y consume eventos de los servicios nuevos para mantener al día las copias de los dominios que sus módulos restantes todavía leen.

## 5. Secuencia: matrícula segura (escenarios A, B y C)

```mermaid
sequenceDiagram
  autonumber
  participant F as Frontend
  participant G as API Gateway
  participant M as Matrículas
  participant R as Redis
  participant P as PostgreSQL (sga_enrollment)
  F->>G: POST /api/enrollment/enrollments {sectionId}<br/>Idempotency-Key: uuid
  G->>G: rate limit por usuario (Redis)
  G->>M: reenvía a una instancia sana (round robin)
  M->>R: SET enroll-lock:{estudiante} {sesión} NX EX 900
  alt otro dispositivo tiene la matrícula abierta
    M-->>F: 409 MATRICULA_EN_OTRO_DISPOSITIVO
  end
  M->>P: BEGIN
  M->>P: INSERT enrollments ... ON CONFLICT DO NOTHING
  alt ya existe (índice único o misma clave)
    P-->>M: 0 filas
    M-->>F: 200 respuesta original (repetición) o 409 YA_MATRICULADO
  end
  M->>P: UPDATE sections SET taken = taken + 1 WHERE id = ? AND taken < capacity
  alt sin cupo
    P-->>M: 0 filas → ROLLBACK
    M-->>F: 409 SIN_CUPO
  end
  M->>P: INSERT outbox ('enrollment.confirmed')
  M->>P: COMMIT
  M-->>F: 201 matrícula confirmada
  Note over M,P: El relay publica el evento en RabbitMQ solo después del COMMIT
```

## 6. Secuencia: fallo a mitad de matrícula (escenario D)

```mermaid
sequenceDiagram
  participant M as Matrículas
  participant P as PostgreSQL
  M->>P: BEGIN · INSERT enrollment · UPDATE taken+1
  P--xM: conexión cortada (pg_terminate_backend)
  Note over P: PostgreSQL descarta la transacción sin COMMIT:<br/>ni matrícula ni cupo consumido
  M-->>M: el error se clasifica como técnico
  M-->>Cliente: 503 SERVICIO_NO_DISPONIBLE (reintentable)
```

## 7. Eventos entre servicios

| Evento | Publica | Consume |
| --- | --- | --- |
| `enrollment.confirmed` / `enrollment.cancelled` | Matrículas (o el monolito si Notas ya migró) | Calificaciones (crea/borra registro EN_CURSO), Notificaciones |
| `grade.recorded` | Calificaciones | Matrículas (réplica de aprobadas), monolito (copia), Notificaciones |
| `student.updated` | Estudiantes | Matrículas (réplica), monolito (copia) |
| `academic.section.upserted` | Académico | Matrículas (réplica de paralelos y cupos), monolito (copia) |
| `promotion.evaluated` | Promoción | Estudiantes (sube semestre), Notificaciones |
| `gym.*`, `welfare.*`, `scholarship.*` | Gimnasio, Bienestar, Becas | Notificaciones (o el monolito mientras Notificaciones no migre) |
| `auth.suspicious_login` | Autenticación | Notificaciones |
| `legacy.notification` | Monolito (cuando Notificaciones ya migró) | Notificaciones |

Todos los consumidores registran el id del evento (`processed_events`) para no procesarlo dos veces.

## 8. Puertos

| Componente | Puerto local | Contenedor |
| --- | --- | --- |
| NGINX (entrada) | 80 | sga-nginx |
| API Gateway | 8080 | sga-api-gateway |
| Monolito | 4000 | sga-legacy |
| Autenticación … Notificaciones | 3001 … 3010 | sga-auth … sga-notifications |
| Matrículas 1/2/3 | 3004 / 3014 / 3024 (local) · 3004 en cada contenedor | sga-enrollment-1..3 |
| Stress Lab | 3100 | sga-stress-lab |
| PostgreSQL / Redis / RabbitMQ | 5432 / 6379 / 5672 (15672 panel) | sga-postgres / sga-redis / sga-rabbitmq |
| Prometheus / Grafana | 9090 / http://localhost/grafana | sga-prometheus / sga-grafana |
