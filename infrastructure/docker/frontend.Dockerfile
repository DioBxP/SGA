# Frontend React compilado y servido por NGINX, que además es la entrada única (puerto 80):
# reparte /api al API Gateway, /api/lab al Stress Lab, /grafana a Grafana.
FROM node:22-alpine AS build
WORKDIR /app/frontend
ARG VITE_SGA_HOSTED=false
ENV VITE_SGA_HOSTED=${VITE_SGA_HOSTED}
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend ./
COPY docs/evidencia/experimentos-e5/resultados_E5_docker.json /app/docs/evidencia/experimentos-e5/
RUN npm run build

FROM nginx:1.27-alpine
ENV SGA_HOSTED=false
COPY --from=build /app/frontend/dist /usr/share/nginx/html
COPY infrastructure/nginx/default.conf.template /etc/nginx/templates/default.conf.template
