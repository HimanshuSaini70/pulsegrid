FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY tracing.js log.js server.js ./
RUN chown -R node:node /app

USER node

ENV NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=128

EXPOSE 8080 8081

CMD ["node", "--require", "./tracing.js", "server.js"]
