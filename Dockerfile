# One container: builds the client, then Express serves the site + API on one port.
# All data (ingest/, library/, config/, library.db) lives in /data: mount a volume or NAS folder there.

# ---- 1. Build the client ----
# Static files, the same for every platform: build once on the build machine's own platform instead of
# again under ARM emulation (slow, and npm ci there can stall).
FROM --platform=$BUILDPLATFORM node:22-alpine AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY client/ ./
# --mode docker uses client/.env.docker: relative /api paths (same server)
RUN npx vite build --mode docker

# ---- 2. Server + core + importer ----
FROM node:22-alpine
# su-exec: drop from root to PUID/PGID after fixing /data ownership (see docker-entrypoint.sh)
RUN apk add --no-cache su-exec
ENV NODE_ENV=production

# core: parsing/comparison. Optional deps skipped: pdf.js only needs its native canvas to render pages.
WORKDIR /app/core
COPY core/package.json core/package-lock.json ./
RUN npm ci --omit=dev --omit=optional --no-audit --no-fund
COPY core/ ./

WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server/ ./
COPY scripts/ /app/scripts/
COPY --from=client /app/client/build /app/client-dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data /manuscripts

ENV PORT=5000 \
    CLIENT_DIST=/app/client-dist \
    DATA_DIR=/data \
    MANUSCRIPTS_DIR=/manuscripts \
    PUID=1000 \
    PGID=1000

VOLUME /data
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD wget -qO- http://127.0.0.1:5000/api/health || exit 1

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "index.js"]
