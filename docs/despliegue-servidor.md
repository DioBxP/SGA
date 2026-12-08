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
