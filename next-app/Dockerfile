# Build stage compiles the Next app; runtime stage keeps node_modules, the
# built output, and the .ts worker scripts (node 24 type-stripping runs them
# directly, same as bare-metal). supervisord runs the web server and the
# parse-worker pool; the per-user actual-workers are spawned by the web pool.
# Full node image (not slim): better-sqlite3/sharp compile natively during npm ci.
FROM node:24 AS build
WORKDIR /app
# Page-data collection spawns several workers that all open the build-time
# SQLite file; overlay I/O is slow enough to exceed the default busy timeout.
ENV DB_BUSY_TIMEOUT=60000
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/package.json ./package.json
COPY lib ./lib
COPY scripts ./scripts
# No supervisord: this build network blocks apt; scripts/launch.mjs is the
# supervisor (respawn on crash, single-instance lock) and needs no extra deps.
# All mutable state (SQLite, uploads, per-user Actual caches) lives under /app/data.
VOLUME ["/app/data"]
EXPOSE 3000
USER node
CMD ["node", "scripts/launch.mjs", "start"]