# All build stages run on TARGETPLATFORM, including the native SQLite binding.
FROM node:24-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 npm_config_jobs=1 MAKEFLAGS=-j1 RAYON_NUM_THREADS=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && apt-get clean
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build \
    && pnpm test:standalone \
    && pnpm exec esbuild src/core/config.ts --bundle --platform=node --format=esm --outfile=docker/config.mjs

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 HOSTNAME=0.0.0.0 MIGRATIONS_DIR=/app/drizzle
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/drizzle ./drizzle
COPY --chown=node:node docker/healthcheck.mjs docker/start.mjs ./docker/
COPY --from=builder --chown=node:node /app/docker/config.mjs ./docker/config.mjs
COPY --chown=node:node catalog/package/ ./catalog/package/
COPY --chown=node:node catalog/keys/ ./catalog/keys/
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=4s --start-period=10s --retries=3 CMD ["node", "/app/docker/healthcheck.mjs"]
CMD ["node", "docker/start.mjs"]
