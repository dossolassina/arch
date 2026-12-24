# --- Stage 1: Build Frontend SPA ---
FROM node:22-slim AS builder
WORKDIR /app

# Install native build tools required for better-sqlite3 and native bindings on Debian slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* bun.lock* ./
RUN npm install
COPY . .
RUN npm run build

# --- Stage 2: Production Runtime ---
FROM node:22-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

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

CMD ["npx", "tsx", "server.ts"]
