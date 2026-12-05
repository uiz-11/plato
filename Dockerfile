# syntax=docker/dockerfile:1

# Plato runs as one standalone Node server (§12.2).
FROM node:24-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# better-sqlite3 ships prebuilt binaries and loads them without compiling, but
# npm still runs `node-gyp rebuild` for its binding.gyp, which needs Python and
# a toolchain the slim image lacks. The other install scripts (esbuild's binary
# check, macOS-only fsevents) are not needed either.
RUN npm ci --ignore-scripts

FROM base AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    PLATO_DB_PATH=/data/plato.db \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PLATO_CHROMIUM_PATH=/usr/local/bin/plato-chromium
# The display check of in-app builds runs headless Chromium (plan: In-app
# publication). Install the shell build and its system libraries with the
# playwright-core the app bundles, so the versions match. The wrapper runs
# the browser at low CPU priority, so the server keeps answering the learner
# on a one-CPU host.
RUN --mount=from=deps,source=/app/node_modules/playwright-core,target=/tmp/playwright-core \
    node /tmp/playwright-core/cli.js install --with-deps --only-shell chromium \
    && rm -rf /var/lib/apt/lists/* \
    && shell=$(ls /ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux*/chrome-headless-shell) \
    && printf '#!/bin/sh\nexec nice -n 15 %s "$@"\n' "$shell" > "$PLATO_CHROMIUM_PATH" \
    && chmod 755 "$PLATO_CHROMIUM_PATH"
# The SQLite file lives on a persistent volume mounted at /data.
RUN mkdir -p /data && chown node:node /data
# `npm run build` has already copied public/ and .next/static/ beside server.js.
COPY --from=build --chown=node:node /app/.next/standalone ./
# `db:backup` and `db:restore` run in the container with plain `node` (§12.2).
COPY --from=build --chown=node:node /app/lib/db/files.ts ./lib/db/files.ts
COPY --from=build --chown=node:node /app/scripts/db-backup.ts /app/scripts/db-restore.ts ./scripts/
USER node
VOLUME ["/data"]
# The commit the image is built from, which status reports (v1.2 plan: Running
# commit). A `git archive` context has no .git, so the build passes it:
# `--build-arg PLATO_COMMIT=<sha>`. Last, so a new commit rebuilds no layer.
ARG PLATO_COMMIT
LABEL org.opencontainers.image.revision=$PLATO_COMMIT
EXPOSE 3000
CMD ["node", "server.js"]
