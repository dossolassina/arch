# --- Stage 1: Install & Build Frontend SPA ---
FROM node:22-slim AS builder
WORKDIR /app

# Prefer IPv4 to avoid TLS ECONNRESET on Docker/Proxmox hosts without IPv6 routing
ENV NODE_OPTIONS="--dns-result-order=ipv4first"

COPY package.json package-lock.json* ./

# better-sqlite3 >= 13 ships prebuilt N-API binaries (prebuilds/linux-*.node).
# --ignore-scripts prevents npm from triggering an unnecessary node-gyp rebuild
# that tries to download Node headers from nodejs.org.
RUN if [ -f package-lock.json ]; then \
      npm ci --ignore-scripts --fetch-retries=5 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000; \
    else \
      npm install --ignore-scripts --fetch-retries=5 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000; \
    fi

COPY . .
RUN npm run build
RUN npm prune --omit=dev --ignore-scripts

# --- Stage 2: Production Runtime ---
FROM node:22-slim
WORKDIR /app

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY server.ts ./
COPY server/ ./server/
COPY src/types/ ./src/types/
COPY .env.example .env

ENV PORT=3000
ENV NODE_ENV=production
ENV DATA_DIR=/app/data
ENV UPLOADS_DIR=/app/data/uploads

EXPOSE 3000

VOLUME ["/app/data"]

# Node 22 runs server.ts natively with built-in TypeScript stripping (no npx/tsx download at startup)
CMD ["node", "server.ts"]
