#!/bin/sh
# ---------------------------------------------------------------------------
# 容器入口：权限自愈 + 迁移可见化 + 降权运行
#
# 解决「部署后无法登录」的典型根因：
#   宿主机 ./data 目录被 Docker 以 root 创建（或历史镜像以 root 运行过留下
#   root 属主数据），node 用户(uid 1000) 无写权限 → SQLite 打不开 →
#   /api/auth/* 全部 500 → 登录页探测失败，用户被锁在门外。
#
# 处理策略：
#   1. 以 root 启动（compose 默认）：先修正 /app/data 属主，再降权到 node 运行。
#   2. 以 node 启动（docker run --user node）：跳过 chown，直接运行。
#   3. db push 失败不再静默（2>/dev/null 已移除）：打印完整错误与修复指引，
#      便于一眼定位；但不阻断启动（静态页面与登录页仍可访问）。
# ---------------------------------------------------------------------------
set -e

DATA_DIR=/app/data

if [ "$(id -u)" = "0" ]; then
  echo "[entrypoint] 以 root 启动：修正 ${DATA_DIR} 属主 → node(uid 1000)"
  chown -R node:node "${DATA_DIR}" 2>/dev/null || echo "[entrypoint] ⚠️ chown ${DATA_DIR} 失败（可能只读挂载）"
  echo "[entrypoint] 降权为 node 用户运行"
  exec gosu node:node "$0" "$@"
fi

echo "[entrypoint] 运行用户: $(id -un) (uid=$(id -u))  数据库: ${DATABASE_URL}"

# 数据目录可写性预检：直接给出可操作提示，而不是等 API 层 500
if [ ! -w "${DATA_DIR}" ]; then
  echo "[entrypoint] ⚠️ 数据目录不可写: ${DATA_DIR}"
  echo "[entrypoint]    宿主机修复: chown -R 1000:1000 <data 挂载目录>"
fi

# 启动前自动迁移（SQLite 加列为非破坏性）。失败可见、可诊断，但不阻断启动。
echo "[entrypoint] 运行 prisma db push ..."
if ! ./node_modules/.bin/prisma db push --skip-generate --accept-data-loss; then
  echo "[entrypoint] ⚠️ db push 失败 —— 常见原因："
  echo "  1) ${DATA_DIR} 无写权限（宿主机执行: chown -R 1000:1000 ./data）"
  echo "  2) 数据库文件被其他容器实例占用（SQLite 单写者，请勿多容器共用同一 data 卷）"
  echo "  3) 磁盘已满或数据库文件损坏"
fi

echo "[entrypoint] 启动 server.js (PORT=${PORT})"
exec node server.js
