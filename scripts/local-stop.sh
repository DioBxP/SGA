#!/usr/bin/env bash
# Detiene los procesos iniciados por local-start.sh
cd "$(dirname "$0")/.."
[ -f .pids ] || { echo "No hay procesos registrados"; exit 0; }
while read -r pid; do kill "$pid" 2>/dev/null || true; done < .pids
rm -f .pids
echo "Servicios detenidos"
