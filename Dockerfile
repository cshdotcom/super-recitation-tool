# syntax=docker/dockerfile:1

# ---------- deps + build (bun, debian/glibc base) ----------
# The project is managed with bun (bun.lock). Prisma generates glibc query
# engines on this image, so the runtime stage MUST also be glibc-based —
# that's why we use node:22-slim below instead of alpine.
FROM oven/bun:1 AS builder

WORKDIR /app

# Install dependencies first (cached layer). Prisma schema is needed for the
# client codegen; a dummy DATABASE_URL is enough since generate never connects.
COPY package.json bun.lock ./
COPY prisma/schema.prisma ./prisma/schema.prisma
ENV DATABASE_URL=file:/app/data/beishuba.db
RUN bun install --frozen-lockfile

# Generate the Prisma client, then build the Next.js standalone bundle.
# The "build" script runs `next build` and copies .next/static + public into
# .next/standalone (self-contained server output).
COPY . .
RUN bun run db:generate
ENV NEXT_TELEMETRY_DISABLED=1
RUN bun run build

# ---------- runtime (node, glibc — matches Prisma engines) ----------
FROM node:22-slim AS runner

WORKDIR /app

# openssl: required by the Prisma query engine on Debian slim images.
# gosu: entrypoint 以 root 修正 /app/data 属主后降权到 node 运行。
RUN apt-get update -y \
  && apt-get install -y --no-install-recommends openssl ca-certificates gosu \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_URL=file:/app/data/beishuba.db

# /app/data holds the SQLite database (bind-mounted volume).
RUN mkdir -p /app/data \
  && chown -R node:node /app/data \
  && chown -R node:node /app
VOLUME /app/data

# Next.js standalone output: server.js + .next + node_modules subset (nft-traced).
COPY --from=builder --chown=node:node /app/.next/standalone ./

# serverExternalPackages (pdf-parse/pdfjs-dist/mammoth) are NOT bundled into the
# server bundle — they stay as runtime require(). nft tracing copies them into
# standalone/node_modules, but mammoth's complex dep tree (@xmldom/xmldom, jszip,
# lop, underscore, xmlbuilder …) and pdf-parse's worker files are frequently
# MISSED by nft, causing `Cannot find module 'mammoth'` at runtime → /api/parse
# returns 500 before even reaching the session check. Copy the FULL node_modules
# to guarantee every external package + its deps are resolvable at runtime.
COPY --from=builder --chown=node:node /app/node_modules ./node_modules

# Prisma schema（启动时 db push 自动迁移需要）
COPY --from=builder --chown=node:node /app/prisma ./prisma

# 入口脚本：root 启动 → chown 数据卷 → gosu 降权为 node → db push（失败可见）
# → node server.js。修复「宿主机 ./data 被 Docker 以 root 创建导致 node 无写
# 权限、SQLite 打不开、/api/auth/* 全 500、无法登录」的部署问题。
COPY --chown=node:node docker-entrypoint.sh /app/docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

EXPOSE 3000

# 注意：不设 USER node —— 默认以 root 启动以便入口脚本能修正挂载卷属主，
# 随后立即降权为 node 运行应用（比固定 node 用户多一步自愈，少一类 500）。
ENTRYPOINT ["/app/docker-entrypoint.sh"]
