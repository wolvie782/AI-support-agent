# syntax=docker/dockerfile:1

FROM node:26-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --workspace @support/client --include-workspace-root

COPY shared/ shared/
COPY client/ client/
COPY tsconfig.base.json ./
RUN npm run build --workspace @support/client

FROM nginx:1.29-alpine AS runtime

COPY --from=build /app/client/dist /usr/share/nginx/html
COPY client/security-headers.conf /etc/nginx/snippets/security-headers.conf

# The nginx image runs envsubst over anything in templates/ at startup. That
# is what lets the same image run under compose, where the backend is
# `server`, and on a host that injects its own PORT and internal hostname,
# without baking either into the build.
COPY client/nginx.conf.template /etc/nginx/templates/default.conf.template

# Defaults match docker-compose, so `docker compose up` needs no extra config.
ENV PORT=8080
ENV API_UPSTREAM=http://server:4000
# Without this, envsubst would also try to expand nginx's own runtime
# variables such as $host and $remote_addr, blanking them.
ENV NGINX_ENVSUBST_FILTER="^(PORT|API_UPSTREAM)$"

# Listens on 8080 so the process does not need the privileges that binding a
# port below 1024 requires.
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
