FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/backend/package.json packages/backend/package.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
COPY packages/web/package.json packages/web/package.json

RUN npm ci

COPY packages/backend packages/backend
COPY packages/web packages/web

RUN npm --workspace=packages/backend run build && npm --workspace=packages/web run build

FROM node:22-alpine AS runtime
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/backend/package.json packages/backend/package.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
COPY packages/web/package.json packages/web/package.json

RUN npm ci --omit=dev --workspace=packages/backend --include-workspace-root=false && npm cache clean --force

COPY --from=builder --chown=root:root /app/packages/backend/dist /app/packages/backend/dist
# Vendored opentelemetry-proto definitions, loaded at startup for OTLP/HTTP protobuf ingest
COPY --from=builder --chown=root:root /app/packages/backend/proto /app/packages/backend/proto
COPY --from=builder --chown=root:root /app/packages/web/dist /app/packages/web/dist

RUN mkdir -p /data && chown -R root:root /app && chmod -R a-w /app && chown -R node:node /data

ENV NODE_ENV=production \
    PORT=4101 \
    DATA_DIR=/data \
    WEB_DIST_DIR=/app/packages/web/dist \
    NODE_OPTIONS=--max-old-space-size=256

USER node
EXPOSE 4101

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4101) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "packages/backend/dist/index.js"]
