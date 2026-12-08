# Frontend React compilado y servido por NGINX, que además es la entrada única (puerto 80):
# reparte /api al API Gateway, /api/lab al Stress Lab, /grafana a Grafana.
FROM node:22-alpine AS build
WORKDIR /fe
ARG VITE_SGA_HOSTED=false
ENV VITE_SGA_HOSTED=${VITE_SGA_HOSTED}
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend ./
RUN npm run build

FROM nginx:1.27-alpine
ENV SGA_HOSTED=false
COPY --from=build /fe/dist /usr/share/nginx/html
COPY infrastructure/nginx/default.conf.template /etc/nginx/templates/default.conf.template
