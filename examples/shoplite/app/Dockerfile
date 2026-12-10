FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=root:root tracing.js log.js server.js ./
RUN chown -R root:root /app && chmod -R a-w /app

USER node

ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=128

EXPOSE 8080 8081

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "const p = process.env.PORT || (process.env.SERVICE_ROLE === 'orders' ? 8081 : 8080); fetch('http://127.0.0.1:' + p + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--require", "./tracing.js", "server.js"]
