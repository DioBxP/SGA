# Imagen única del backend (monolito, 10 servicios, gateway y Stress Lab).
# Cada contenedor ejecuta un proceso distinto con "command" en docker-compose.yml.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY libs ./libs
COPY database ./database
COPY legacy-monolith ./legacy-monolith
COPY services ./services
COPY api-gateway ./api-gateway
COPY stress-lab ./stress-lab
COPY tests ./tests
RUN npm ci --no-audit --no-fund && npm run build && npm prune --omit=dev

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production TZ=America/Guayaquil
RUN apk add --no-cache tzdata wget
COPY --from=build /app /app
USER node

# El Stress Lab incluye el binario oficial de k6 y corre como root para usar el socket de Docker
# (simulación de fallos con lista cerrada de contenedores etiquetados sga.chaos=true).
FROM runtime AS lab
USER root
COPY --from=grafana/k6:1.4.2 /usr/bin/k6 /usr/bin/k6
