FROM node:24-bookworm-slim AS ui
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY contracts ./contracts
COPY tests/*.ts ./tests/
COPY public ./public
RUN npm run build:identity

FROM caddy:2.11.9-alpine AS web
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=ui /app/dist-identity /srv

FROM node:24-bookworm-slim AS api
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/src ./src
COPY server/sql ./sql
COPY src/domain/permissions.ts /app/src/domain/
COPY src/ui/tour/paths.ts src/ui/tour/outlines.ts src/ui/tour/tenants.ts /app/src/ui/tour/
USER node
CMD ["node","src/main.ts"]

# Operator commands. pg_dump must be at least as new as the database server.
FROM postgres:18-bookworm AS tools
COPY --from=api /usr/local/bin/node /usr/local/bin/node
COPY --from=api /app /app
WORKDIR /app/server
ENTRYPOINT []
CMD ["node","--version"]
