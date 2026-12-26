# syntax=docker/dockerfile:1.7
# FeexSystems Enterprise Production Dockerfile
# Multi-target build for self-hosted / orchestrated deployments (Nomad, plain
# Docker, docker-compose). Google Cloud Run remains supported via --target
# api-runtime (single container, PORT env respected).
#
# Targets:
#   spa-build     — static SPA bundle only (dist/spa) for edge/Caddy serving
#   api-runtime   — Express 5 API + SPA fallback server (default CMD)
#   worker-runtime— Bull queue workers only, no HTTP listener
#
# BuildKit features used (require BuildKit, default in Docker 23+):
#   --mount=type=cache   npm download cache across builds
#   --mount=type=secret  npm registry token — never persisted to a layer
#
# Example:
#   docker buildx build --target api-runtime \
#     --secret id=npm_token,env=NPM_TOKEN \
#     --provenance=mode=max --sbom=true -t feex-api .

# ==========================================
# Stage 1: Dependencies (full, incl. dev)
# ==========================================
FROM node:22-alpine AS deps

WORKDIR /app

# Native build tools for node-gyp (prisma engines, bcrypt, etc.)
RUN apk add --no-cache \
    python3 \
    make \
    g++ \
    openssl

# Package descriptors only — maximizes layer cache hits.
# .npmrc is committed and contains no secrets (legacy-peer-deps).
COPY package*.json ./
COPY .npmrc ./
COPY prisma ./prisma/

# Reproducible install locked to package-lock.json.
# Optional private-registry auth: pass --secret id=npm_token,env=NPM_TOKEN;
# the token is exposed to THIS RUN only and is never written to a layer.
RUN --mount=type=cache,target=/root/.npm \
    --mount=type=secret,id=npm_token,required=false \
    sh -c 'NPM_TOKEN="$(cat /run/secrets/npm_token 2>/dev/null || true)"; \
    npm ci ${NPM_TOKEN:+--//registry.npmjs.org/:_authToken=$NPM_TOKEN}'

# Generate Prisma Client against the schema copied above
RUN npx prisma generate

# ==========================================
# Stage 2a: SPA build (client only → dist/spa)
# ==========================================
FROM deps AS spa-build

COPY . .

# Firebase web config is public (browser-visible) but must be baked into the
# bundle at build time — Vite inlines import.meta.env.VITE_* statically.
# Pass via `--build-arg` / compose `build.args`; empty = guest-only SPA.
ARG VITE_FIREBASE_API_KEY=""
ARG VITE_FIREBASE_AUTH_DOMAIN=""
ARG VITE_FIREBASE_DATABASE_URL=""
ARG VITE_FIREBASE_PROJECT_ID=""
ARG VITE_FIREBASE_STORAGE_BUCKET=""
ARG VITE_FIREBASE_MESSAGING_SENDER_ID=""
ARG VITE_FIREBASE_APP_ID=""
ARG VITE_FIREBASE_MEASUREMENT_ID=""
ARG VITE_FIRESTORE_DATABASE_ID=""
ARG VITE_SOURCEMAP="false"
ENV VITE_FIREBASE_API_KEY=$VITE_FIREBASE_API_KEY \
    VITE_FIREBASE_AUTH_DOMAIN=$VITE_FIREBASE_AUTH_DOMAIN \
    VITE_FIREBASE_DATABASE_URL=$VITE_FIREBASE_DATABASE_URL \
    VITE_FIREBASE_PROJECT_ID=$VITE_FIREBASE_PROJECT_ID \
    VITE_FIREBASE_STORAGE_BUCKET=$VITE_FIREBASE_STORAGE_BUCKET \
    VITE_FIREBASE_MESSAGING_SENDER_ID=$VITE_FIREBASE_MESSAGING_SENDER_ID \
    VITE_FIREBASE_APP_ID=$VITE_FIREBASE_APP_ID \
    VITE_FIREBASE_MEASUREMENT_ID=$VITE_FIREBASE_MEASUREMENT_ID \
    VITE_FIRESTORE_DATABASE_ID=$VITE_FIRESTORE_DATABASE_ID \
    VITE_SOURCEMAP=$VITE_SOURCEMAP

# Client bundle only — no server compile, no devDependency pruning.
# Output: /app/dist/spa — export with `docker build --target spa-build`
# and copy the artifact out, or serve via a follow-on nginx/caddy stage.
RUN npm run build:client

# ==========================================
# Stage 2b: Server build (API + worker bundles → dist/server)
# ==========================================
FROM deps AS server-build

COPY . .

# Server bundle only (node-build.mjs + worker.mjs)
RUN npm run build:server

# Prune devDependencies for the runtime images
RUN npm prune --production

# ==========================================
# Stage 3: Runtime base — shared hardened runtime
# ==========================================
FROM node:22-alpine AS runtime-base

WORKDIR /app

# Lightweight runtime utilities and CA certs
RUN apk add --no-cache \
    dumb-init \
    openssl \
    ca-certificates

ENV NODE_ENV=production
ENV PORT=8080

# `node` is the image's built-in unprivileged user (uid 1000).
# /app must be writable by it for uploads/temp and any runtime state.
RUN mkdir -p /app/uploads /app/temp && chown -R node:node /app

# Read-only root filesystem compatibility: all writable paths are explicit
# (/app/uploads, /app/temp, plus tmpfs mounts for /tmp at runtime).
# No secrets are written into any layer — credentials arrive via
# environment at container start (Nomad/Vault vars, Cloud Run env, etc.).

# ==========================================
# Stage 4a: API runtime (default target)
# ==========================================
FROM runtime-base AS api-runtime

COPY --from=server-build --chown=node:node /app/dist ./dist
COPY --from=server-build --chown=node:node /app/node_modules ./node_modules
COPY --from=server-build --chown=node:node /app/package.json ./package.json
COPY --from=server-build --chown=node:node /app/prisma ./prisma
COPY --from=server-build --chown=node:node /app/public ./public

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1

# Signal-aware entrypoint
ENTRYPOINT ["dumb-init", "--"]

# Express 5 API + bundled SPA fallback
CMD ["node", "dist/server/node-build.mjs"]

# ==========================================
# Stage 4a-ii: Full runtime (SPA + API in one image)
# ==========================================
# api-runtime intentionally ships only dist/server — the Nomad/Caddy design
# serves dist/spa statically at the edge. Single-host docker-compose has no
# separate SPA container, so this target merges both bundles; Express then
# serves the SPA fallback itself (server/index.ts → dist/spa).
FROM runtime-base AS full-runtime

COPY --from=spa-build --chown=node:node /app/dist/spa ./dist/spa
COPY --from=server-build --chown=node:node /app/dist/server ./dist/server
COPY --from=server-build --chown=node:node /app/node_modules ./node_modules
COPY --from=server-build --chown=node:node /app/package.json ./package.json
COPY --from=server-build --chown=node:node /app/prisma ./prisma
COPY --from=server-build --chown=node:node /app/public ./public

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/server/node-build.mjs"]

# ==========================================
# Stage 4b: Worker runtime (Bull queue processors, no HTTP)
# ==========================================
FROM api-runtime AS worker-runtime

# Same filesystem, different entrypoint: initializes infrastructure
# (DB, Redis, AI + security queue processors) without binding a port.
# The inherited api-runtime HEALTHCHECK (wget :8080/health) can never pass
# here — override with a /proc scan for the worker process instead.
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD node -e "const fs=require('fs');const ok=fs.readdirSync('/proc').filter(d=>/^\d+$/.test(d)).some(d=>{try{return fs.readFileSync('/proc/'+d+'/cmdline','latin1').includes('worker.mjs')}catch(e){return false}});process.exit(ok?0:1)"

CMD ["node", "dist/server/worker.mjs"]
