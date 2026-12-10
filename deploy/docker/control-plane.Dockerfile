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

COPY --from=builder /app/packages/backend/dist /app/packages/backend/dist
COPY --from=builder /app/packages/web/dist /app/packages/web/dist

RUN mkdir -p /data && chown -R node:node /data /app

ENV NODE_ENV=production \
    PORT=4101 \
    DATA_DIR=/data \
    WEB_DIST_DIR=/app/packages/web/dist \
    NODE_OPTIONS=--max-old-space-size=256

USER node
EXPOSE 4101

CMD ["node", "packages/backend/dist/index.js"]
