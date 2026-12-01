# syntax=docker/dockerfile:1

# Debian rather than Alpine on purpose: onnxruntime-node, which runs the
# embedding model, and the native bcrypt binding both link against glibc and
# will not load on musl.
FROM node:26-bookworm-slim AS deps
WORKDIR /app

# Native modules need a toolchain to build, which is why this happens in a
# stage that is thrown away rather than in the runtime image.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/

# Only the server workspace is installed, and the client is left out of the
# runtime image entirely.
RUN npm ci --workspace @support/server --include-workspace-root

FROM deps AS build
WORKDIR /app
COPY shared/ shared/
COPY server/ server/
COPY tsconfig.base.json ./
RUN npm run build --workspace @support/server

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
  # onnxruntime-node ships prebuilt binaries for every platform it supports,
  # and this image only ever runs linux. onnxruntime-web is the browser
  # backend, which a Node process never loads. Together they are over 350MB of
  # an image that has to be pulled on every cold start.
  && rm -rf node_modules/onnxruntime-node/bin/napi-v6/win32 \
    node_modules/onnxruntime-node/bin/napi-v6/darwin \
    node_modules/onnxruntime-web

# Carries the knowledge base with it: the build copies that markdown into
# dist, so the image and a plain `node dist/index.js` deploy get it the same
# way and cannot drift apart.
COPY --from=build /app/server/dist ./server/dist

# The node user ships with the image. Running as root would mean a process
# compromise starts with full control of the container.
#
# Only the model cache is handed over. A recursive chown of /app rewrites every
# file in node_modules, and since that changes the layer, Docker stores a
# second copy of the whole tree: half a gigabyte to change an ownership bit.
# Leaving the rest root-owned and read-only to the app user is also the safer
# arrangement, since the running process cannot modify its own code.
RUN mkdir -p /app/.models && chown node:node /app/.models
USER node

EXPOSE 4000

# PID 1 in a container does not reap children or forward signals by default,
# which breaks graceful shutdown on SIGTERM.
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server/dist/index.js"]
