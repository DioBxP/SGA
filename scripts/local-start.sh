#!/usr/bin/env bash
# Arranca TODO el SGA 2.0 sin Docker (requiere Node 20+, PostgreSQL, Redis y RabbitMQ locales).
# Útil en máquinas del laboratorio sin Docker. Con Docker use: docker compose up -d
#   ENROLLMENT_INSTANCES=1|2|3  (por defecto 2)
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p logs
: > .pids

export PGHOST=${PGHOST:-localhost} PGPORT=${PGPORT:-5432} PGUSER=${PGUSER:-postgres}
export REDIS_HOST=${REDIS_HOST:-localhost} RABBITMQ_URL=${RABBITMQ_URL:-amqp://guest:guest@localhost:5672}
export JWT_SECRET=${JWT_SECRET:-desarrollo-local-cambiar} ACADEMIC_PERIOD=${ACADEMIC_PERIOD:-2027-1}
export GATEWAY_URL=${GATEWAY_URL:-http://localhost:8080/api}
export LAB_MODE=${LAB_MODE:-true} LAB_BYPASS_KEY=${LAB_BYPASS_KEY:-clave-local-del-laboratorio}
N=${ENROLLMENT_INSTANCES:-2}

start() { # nombre, comando...
  local name=$1; shift
  ("$@" >"logs/$name.log" 2>&1 & echo $! >> .pids)
  echo "  $name"
}

echo "Iniciando servicios:"
PORT=4000 start legacy node legacy-monolith/src/server.js
PORT=3001 start auth node services/auth/dist/main.js
PORT=3002 start students node services/students/dist/main.js
PORT=3003 start academic node services/academic/dist/main.js
URLS=""
for i in $(seq 1 "$N"); do
  port=$((3004 + (i - 1) * 10))
  PORT=$port INSTANCE_ID=enrollment-$i start enrollment-$i node services/enrollment/dist/main.js
  URLS="${URLS:+$URLS,}http://localhost:$port"
done
PORT=3005 start grades node services/grades/dist/main.js
PORT=3006 start promotion node services/promotion/dist/main.js
PORT=3007 start welfare node services/welfare/dist/main.js
PORT=3008 start scholarships node services/scholarships/dist/main.js
PORT=3009 start gym node services/gym/dist/main.js
PORT=3010 start notifications node services/notifications/dist/main.js
PORT=8080 ENROLLMENT_URLS=$URLS start gateway node api-gateway/dist/main.js
if [ -f stress-lab/dist/main.js ]; then
  PORT=3100 LAB_TARGET_URL=${LAB_TARGET_URL:-http://localhost:8080} start stress-lab node stress-lab/dist/main.js
fi

echo -n "Esperando a que respondan"
for i in $(seq 1 60); do
  if curl -sf localhost:8080/health >/dev/null && curl -sf localhost:3004/health >/dev/null && curl -sf localhost:4000/health >/dev/null; then
    echo " listo."; echo "Gateway: http://localhost:8080/api  ·  Monolito: :4000  ·  Swagger: http://localhost:8080/docs/enrollment"; exit 0
  fi
  echo -n "."; sleep 1
done
echo " algunos servicios no respondieron; revise logs/"; exit 1
