# SGA en un servidor

Esta instalación crea bases vacías e inicia los módulos en los microservicios. El perfil local sigue disponible para pruebas. Para operar con datos institucionales se necesita una fuente autorizada para cargar estudiantes, docentes, carreras, asignaturas, paralelos y calendarios.

## Configuración inicial

1. En una máquina Linux con Docker Compose, clonar el repositorio y definir el período académico y secretos propios en un archivo .env privado. Usar claves distintas para PostgreSQL, RabbitMQ, JWT, Grafana y Stress Lab.
2. Validar la configuración con los dos archivos Compose. El volumen por defecto del servidor es **sga_hosted_pgdata**. Usar un volumen vacío en la primera instalación.
3. Arrancar el conjunto en un entorno de prueba y revisar el estado del servicio de inicialización y los contenedores.
4. Configurar un proxy HTTPS. El origen predeterminado es **127.0.0.1:8080** en el servidor. PostgreSQL, RabbitMQ, Prometheus y los microservicios quedan en la red interna. Los accesos a Grafana y al Stress Lab están desactivados en la entrada web de este perfil.

~~~bash
docker compose -f docker-compose.yml -f docker-compose.hosted.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.hosted.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.hosted.yml ps -a
~~~

## Cuentas

Primero se crea la cuenta de Secretaría desde el servidor. El operador introduce una contraseña inicial de 16 a 72 caracteres ASCII que se entrega por un canal privado.

~~~bash
read -rsp 'Contraseña inicial: ' SGA_STAFF_PASSWORD
printf '\n'
printf '%s\n' "$SGA_STAFF_PASSWORD" | docker compose -f docker-compose.yml -f docker-compose.hosted.yml run --rm -T --no-deps seed node database/seed/create-staff.js secretaria academic_admin 'Secretaría Académica'
unset SGA_STAFF_PASSWORD
~~~

Secretaría abre **Cuentas** y vincula cada estudiante o docente con su código académico. El portal genera una contraseña inicial y el titular la cambia antes de recibir su primera sesión. Las cuentas de bienestar e infraestructura se crean por separado con los roles **welfare_staff** e **infra_admin**.

## Verificación antes de publicar

Cargar el padrón y los catálogos validados. Probar el alta de una cuenta por Secretaría, el primer ingreso y cambio de contraseña, matrícula, calificaciones, bienestar, becas y gimnasio con sus roles correspondientes. Comprobar que los respaldos se pueden restaurar y acordar la operación y recuperación de cuentas con los responsables del sistema.

## Prueba de Matrículas en un nodo separado

Este perfil sirve para ensayar el escalado en una red privada de laboratorio. La máquina principal conserva NGINX, el gateway y las bases preparadas con los datos de demostración. El segundo nodo ejecuta únicamente Matrículas. Un tercer equipo puede generar la carga para evitar compartir CPU con los servidores.

1. En el nodo de Matrículas, clonen la misma revisión que está en la máquina principal. En su `.env`, definan `ENROLLMENT_BIND_IP` con la IP privada de ese nodo. Configuren las conexiones privadas a PostgreSQL (`PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`), Redis (`REDIS_HOST`, `REDIS_PORT`) y RabbitMQ (`RABBITMQ_URL`). Usen el mismo `ACADEMIC_PERIOD` y `JWT_SECRET` que la instalación principal.
2. En el nodo de Matrículas, validen la configuración e inicien la instancia.

~~~bash
docker compose -f docker-compose.enrollment-node.yml config --quiet
docker compose -f docker-compose.enrollment-node.yml up -d --build
docker compose -f docker-compose.enrollment-node.yml ps
~~~

3. En la máquina principal, definan `ENROLLMENT_URLS` con las direcciones de las instancias que van a recibir tráfico. Para observar la instancia desde el laboratorio, inclúyanla también en `LAB_METRIC_TARGETS` y definan `LAB_ENVIRONMENT` con una descripción del entorno medido.
4. Vuelvan a crear gateway y Stress Lab para aplicar la configuración. En **Arquitectura en vivo**, comprueben que el gateway ve la instancia remota en estado disponible y que la ruta de Matrículas apunta al servicio nuevo.

~~~bash
docker compose up -d --no-deps --force-recreate api-gateway stress-lab
~~~

Usen la base PostgreSQL de Matrículas compartida por todas las instancias. En cada variante, preparen los mismos datos, lancen la misma carga y registren p95 del cliente, errores técnicos, duplicados y sobrecupos. El perfil publica únicamente el puerto de Matrículas en la dirección privada configurada. La conectividad privada a las dependencias se prepara antes de arrancar el nodo. Para operar con datos institucionales, la infraestructura y el acceso a esas dependencias requieren validación de la universidad.
