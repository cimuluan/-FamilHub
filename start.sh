#!/usr/bin/env bash
# ==============================================================================
# 吾家 · FamilyHub —— 一次性启动脚本（Ubuntu / Linux）
#
#   ./start.sh                 后台启动（默认，推荐）
#   ./start.sh --foreground    前台启动，Ctrl+C 停止，适合调试
#   ./start.sh stop            停止全部服务
#   ./start.sh restart         重启（后台）
#   ./start.sh status          查看运行状态与端口
#   ./start.sh logs            查看最近 50 行守护日志
#   ./start.sh help            显示帮助
#
# 首次运行会自动完成：生成 server/.env（随机 JWT_SECRET）→ 安装三个子项目依赖
# → 构建 web / cinema 前端 → 初始化 SQLite → 启动进程守护器。
# 后续运行只做检查，不会重复安装和构建。
#
# 本脚本不注册任何开机自启（无 systemd / 计划任务）。需要开机自启请自行配置，
# 日常使用就是「执行一次 ./start.sh」。
# ==============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$ROOT/logs"
RUN_DIR="$ROOT/run"
PID_FILE="$RUN_DIR/familyhub.pid"
PM_LOG="$LOG_DIR/process-manager.log"
START_LOG="$LOG_DIR/start.log"
DB_FILE="$ROOT/server/data/familyhub.db"
PORTS=(8765 8766 8767)

cd "$ROOT"

info()  { printf '[INFO ] %s\n' "$*"; }
warn()  { printf '[WARN ] %s\n' "$*"; }
error() { printf '[ERROR] %s\n' "$*" >&2; }
die()   { error "$*"; exit 1; }

usage() {
  sed -n '3,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

check_node() {
  command -v node >/dev/null 2>&1 || die "未找到 node。Ubuntu 安装示例：
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs"
  NODE_BIN="$(command -v node)"
  local major
  major="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  [ "$major" -ge 18 ] || die "Node 版本过低（当前 $("$NODE_BIN" -v)），本项目需要 Node >= 18"
  command -v npm >/dev/null 2>&1 || die "未找到 npm，请安装 Node.js 自带的 npm"
}

is_running() {
  [ -f "$PID_FILE" ] || return 1
  local pid
  pid="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
    rm -f "$PID_FILE"
    return 1
  fi
  return 0
}

# ------------------------------------------------------------------------------
# 首次运行准备：目录 / 密钥 / 依赖 / 构建产物 / 数据库
# ------------------------------------------------------------------------------
prepare() {
  mkdir -p "$LOG_DIR" "$RUN_DIR" \
           "$ROOT/server/data" "$ROOT/server/uploads" "$ROOT/server/cloud-storage"

  # 1) JWT 密钥：env.js 强制要求 >= 32 字节且不能是内置默认值，缺了服务起不来
  if [ ! -f "$ROOT/server/.env" ]; then
    local secret
    if command -v openssl >/dev/null 2>&1; then
      secret="$(openssl rand -hex 32)"
    else
      secret="$("$NODE_BIN" -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')"
    fi
    cat > "$ROOT/server/.env" <<EOF
# 由 start.sh 首次运行自动生成，请勿提交到版本库
JWT_SECRET=$secret

# 可选：显式声明局域网 IP 或完整 origin，会自动加入 CORS 白名单
# FH_LAN_IP=192.168.1.10
# 可选：CORS 模式 report(默认，只记录) / enforce(严格拒绝)
# FH_CORS_MODE=report
# 可选：需要额外加入子进程 PATH 的目录（多目录用冒号分隔）
# FAMILYHUB_EXTRA_PATH=/opt/node/bin
EOF
    chmod 600 "$ROOT/server/.env"
    info "已生成 server/.env（随机 JWT_SECRET，权限 600）"
  fi

  # 2) 依赖。注意：Windows 上编译的 better-sqlite3 原生模块不能带到 Linux，
  #    压缩包里不含 node_modules，必须在 Ubuntu 上重新 npm install。
  if ! command -v gcc >/dev/null 2>&1 || ! command -v make >/dev/null 2>&1; then
    warn "未检测到编译工具；若 better-sqlite3 安装失败，请执行：sudo apt-get install -y build-essential python3 pkg-config 后重试"
  fi
  for d in server web cinema; do
    if [ ! -d "$ROOT/$d/node_modules" ]; then
      info "安装 $d 依赖（首次运行，需要联网）..."
      (cd "$ROOT/$d" && npm install --no-audit --no-fund) \
        || die "$d 依赖安装失败。若为 node-gyp 编译错误，先装 build-essential / python3 后重试"
    fi
  done

  # 3) 前端构建产物（process-manager 用 vite preview 托管 dist/）
  for d in web cinema; do
    if [ ! -f "$ROOT/$d/dist/index.html" ]; then
      info "构建 $d 前端..."
      (cd "$ROOT/$d" && npm run build) || die "$d 构建失败，请查看上方错误输出"
    fi
  done

  # 4) 数据库（database.js 幂等：建表 + 结构迁移）
  if [ ! -f "$DB_FILE" ]; then
    info "初始化 SQLite 数据库..."
    (cd "$ROOT/server" && "$NODE_BIN" src/database.js) || die "数据库初始化失败"
  fi
}

port_open() {
  (echo > /dev/tcp/127.0.0.1/"$1") >/dev/null 2>&1
}

wait_ready() {
  local i
  for i in $(seq 1 30); do
    if port_open 8765 && port_open 8766 && port_open 8767; then
      info "三个服务均已就绪"
      return 0
    fi
    sleep 2
  done
  return 1
}

show_urls() {
  local ip
  ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [ -z "${ip:-}" ] && ip="127.0.0.1"
  echo ""
  echo "=========================================="
  echo "  吾家 · FamilyHub 已启动"
  echo "------------------------------------------"
  echo "  本机:     http://localhost:8765/"
  echo "  局域网:   http://$ip:8765/"
  echo "  影院站:   http://$ip:8767/"
  echo "  后端 API: http://$ip:8766/api/config"
  echo "  日志:     $PM_LOG"
  echo "  停止:     ./start.sh stop"
  echo "=========================================="
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    echo "  [提示] 检测到 ufw 已启用，局域网设备无法访问时请放行端口："
    echo "         sudo ufw allow 8765/tcp && sudo ufw allow 8766/tcp && sudo ufw allow 8767/tcp"
  fi
}

start_services() {
  local mode="${1:-background}"
  if is_running; then
    warn "服务已在运行（PID $(cat "$PID_FILE")），如需重启请执行 ./start.sh restart"
    return 0
  fi

  prepare

  if [ "$mode" = "foreground" ]; then
    info "前台启动进程管理器，按 Ctrl+C 停止"
    # exec 不改变 PID，写 $$ 后 stop 子命令仍能定位到该进程
    echo $$ > "$PID_FILE"
    exec "$NODE_BIN" "$ROOT/process-manager.cjs"
  fi

  info "后台启动进程管理器..."
  nohup "$NODE_BIN" "$ROOT/process-manager.cjs" >> "$START_LOG" 2>&1 &
  echo $! > "$PID_FILE"
  info "PID $(cat "$PID_FILE")，守护日志：$PM_LOG"
  if wait_ready; then
    show_urls
  else
    warn "部分服务未在 60 秒内就绪，请查看日志：$PM_LOG"
    show_urls
  fi
}

stop_services() {
  local stopped=0
  if [ -f "$PID_FILE" ]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
      info "正在停止进程管理器 PID $pid ..."
      kill -TERM "$pid" 2>/dev/null || true
      local i
      for i in $(seq 1 10); do
        kill -0 "$pid" 2>/dev/null || break
        sleep 1
      done
      if kill -0 "$pid" 2>/dev/null; then
        warn "未优雅退出，强制结束 PID $pid"
        kill -KILL "$pid" 2>/dev/null || true
      fi
      stopped=1
    fi
    rm -f "$PID_FILE"
  fi

  # 兜底：清掉仍占用业务端口的残留进程（跨平台实现见 portTools.cjs）
  "$NODE_BIN" "$ROOT/kill-port.cjs" "${PORTS[@]}" >/dev/null 2>&1 || true

  if [ "$stopped" -eq 1 ]; then
    info "已停止"
  else
    info "当前没有由本脚本启动的服务（残留端口已清理）"
  fi
}

status_services() {
  if is_running; then
    info "运行中，进程管理器 PID $(cat "$PID_FILE")"
  else
    info "未运行"
  fi
  for p in "${PORTS[@]}"; do
    if port_open "$p"; then
      printf '  端口 %s : 监听中\n' "$p"
    else
      printf '  端口 %s : 未监听\n' "$p"
    fi
  done
}

check_node

case "${1:-start}" in
  start|"")            start_services background ;;
  --foreground|-f|fg) start_services foreground ;;
  --background|-b|bg) start_services background ;;
  stop)               stop_services ;;
  restart)            stop_services; start_services background ;;
  status)             status_services ;;
  logs)               [ -f "$PM_LOG" ] && tail -n 50 "$PM_LOG" || warn "暂无日志：$PM_LOG" ;;
  help|-h|--help)     usage ;;
  *)                  die "未知命令: $1（可用: start / --foreground / stop / restart / status / logs / help）" ;;
esac
