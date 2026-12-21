# Build stage compiles the Next app; runtime stage keeps node_modules, the
# built output, and the source workers (node 24 type-stripping runs them
# directly, same as bare-metal). scripts/launch.mjs supervises the web server
# and the parse-worker pool; the per-user actual-workers are spawned by the
# web pool.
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
# Copy the whole build stage minus the ignored/generated dirs: lib/, scripts/,
# and any other top-level source the workers import from (db.ts, parseCommon.ts
# are imported by the workers at runtime). Copying individual paths here broke
# whenever a path was gitignored; the .dockerignore keeps node_modules/.next/data
# out of the build context, so COPY . . is the robust form.
COPY --from=build /app /app
RUN rm -rf /app/node_modules/next/dist/docs /app/.next/cache
# No supervisord: this build network blocks apt; scripts/launch.mjs is the
# supervisor (respawn on crash, single-instance lock) and needs no extra deps.
# All mutable state (SQLite, uploads, per-user Actual caches) lives under /app/data.
# Create the data dir owned by the node user (uid 1000) so the first run does
# not hit EACCES when Docker creates a fresh bind-mount source as root:root.
# If the host dir pre-exists with other ownership, chown it on the host:
#   sudo chown -R 1000:1000 next-app/data
RUN mkdir -p /app/data && chown -R node:node /app/data
VOLUME ["/app/data"]
ENV PORT=8231
EXPOSE 8231
USER node
CMD ["node", "scripts/launch.mjs", "start"]