FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app ./
USER node
EXPOSE 8787
# Updates the schema and dataset first. Both steps are safe to repeat on every start.
CMD ["sh", "-c", "node --import tsx scripts/db-setup.ts && exec node --import tsx src/index.ts"]
