# syntax=docker/dockerfile:1

# The whole app as one image: the API also serves the built client.
#
# For hosts that give you a single service. It is not a duplicate of
# server/Dockerfile, which is the API alone and is what docker-compose runs
# behind nginx. Both exist because a static host sitting in front of the API
# usually buffers proxied responses, which would collect the streamed answer
# and deliver it in one go, and because splitting the origins would break the
# SameSite=Strict refresh cookie.
#
# Debian rather than Alpine: onnxruntime-node and native bcrypt link against
# glibc and will not load on musl.
FROM node:26-bookworm-slim AS deps
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci

FROM deps AS build
WORKDIR /app
COPY tsconfig.base.json ./
COPY shared/ shared/
COPY server/ server/
COPY client/ client/
RUN npm run build:server && npm run build:client

FROM node:26-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

RUN apt-get update \
  && apt-get install -y --no-install-recommends dumb-init \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace @support/server --include-workspace-root \
  && npm cache clean --force \
  # Prebuilt binaries for platforms this image never runs, plus the browser
  # backend a Node process never loads. Over 350MB that would otherwise be
  # pulled on every cold start.
  && rm -rf node_modules/onnxruntime-node/bin/napi-v6/win32 \
    node_modules/onnxruntime-node/bin/napi-v6/darwin \
    node_modules/onnxruntime-web

# The server build carries the knowledge base with it.
COPY --from=build /app/server/dist ./server/dist
# Sits beside the bundle, which is where serveClient looks by default.
COPY --from=build /app/client/dist ./server/dist/client

# Only the model cache is writable. A recursive chown of /app would make
# Docker store a second copy of node_modules to change an ownership bit, and
# leaving the code read-only to the app user is the safer arrangement.
RUN mkdir -p /app/.models && chown node:node /app/.models
USER node

EXPOSE 4000

# PID 1 in a container neither reaps children nor forwards signals, which
# breaks graceful shutdown on SIGTERM.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server/dist/index.js"]
