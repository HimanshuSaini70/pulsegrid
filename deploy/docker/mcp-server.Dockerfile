FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/backend/package.json packages/backend/package.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
COPY packages/web/package.json packages/web/package.json

RUN npm ci

COPY packages/mcp-server packages/mcp-server

RUN npm --workspace=packages/mcp-server run build

FROM node:22-alpine AS runtime
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/backend/package.json packages/backend/package.json
COPY packages/mcp-server/package.json packages/mcp-server/package.json
COPY packages/web/package.json packages/web/package.json

RUN npm ci --omit=dev --workspace=packages/mcp-server --include-workspace-root=false && npm cache clean --force

COPY --from=builder /app/packages/mcp-server/dist /app/packages/mcp-server/dist

RUN chown -R node:node /app

ENV NODE_ENV=production \
    MCP_PORT=4102

USER node
EXPOSE 4102

CMD ["node", "packages/mcp-server/dist/index.js", "--http"]
