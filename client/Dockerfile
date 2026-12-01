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
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY client/security-headers.conf /etc/nginx/snippets/security-headers.conf

# Listens on 8080 so the process does not need the privileges that binding a
# port below 1024 requires.
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
