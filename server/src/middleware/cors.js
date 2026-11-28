/**
 * CORS 白名单（SEC-04）
 *
 * 行为：
 * - 无 Origin（curl / 原生 App / 同源导航）：放行
 * - Origin: null：report 与 enforce 都拒
 * - 命中 allowlist：回显该 Origin
 * - 未命中：report 只记日志并放行；enforce 拒绝且不返回 ACAO
 *
 * 配置采用惰性读取：app.js 的 dotenv.config() 先于本模块的函数调用执行，
 * 因此 .env 与进程环境变量（FH_CORS_MODE / FH_CORS_ALLOWLIST）都能正确读取。
 */
import cors from 'cors';
import os from 'os';

// 前后端会用到的端口（dev / preview 两套）
const CORS_PORTS = [3000, 3001, 8765, 8767];

/**
 * 默认白名单：localhost + 127.0.0.1 + 本机所有非回环 IPv4 × 端口集合。
 * 原实现把 192.168.10.3 写死在代码里，Ubuntu 换台机器/换网段就会在
 * enforce 模式下被 CORS 拒绝。这里改成运行时枚举，并支持 FH_LAN_IP
 * 显式补充（可写主机名/IP，也可写完整 origin）。
 *
 * 注意：必须在 getConfig() 里惰性调用 —— app.js 的 dotenv.config() 是模块体
 * 语句，静态 import 阶段还没执行，模块顶层读 process.env 会漏掉 .env。
 */
function buildDefaultOrigins() {
  const hosts = new Set(['localhost', '127.0.0.1']);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) hosts.add(ni.address);
    }
  }
  const origins = new Set();
  for (const h of hosts) {
    for (const p of CORS_PORTS) origins.add(`http://${h}:${p}`);
  }
  for (const raw of (process.env.FH_LAN_IP || '').split(',')) {
    const v = raw.trim();
    if (!v) continue;
    if (/^https?:\/\//i.test(v)) { origins.add(v.replace(/\/$/, '')); continue; }
    const host = v.replace(/:\d+$/, '');
    for (const p of CORS_PORTS) origins.add(`http://${host}:${p}`);
  }
  return [...origins];
}

let cached = null;

function getConfig() {
  if (cached) return cached;

  // 显式 undefined 判断：未设置才用默认；设成 '' 表示空集合，不回落默认。
  const rawAllow = process.env.FH_CORS_ALLOWLIST;
  const allowlist = new Set(
    (rawAllow === undefined ? buildDefaultOrigins().join(',') : rawAllow)
      .split(',').map((s) => s.trim()).filter(Boolean)
  );

  const rawMode = String(process.env.FH_CORS_MODE ?? 'report').trim().toLowerCase();
  const mode = rawMode === 'enforce' ? 'enforce' : 'report';
  if (rawMode !== 'report' && rawMode !== 'enforce') {
    console.warn('[CORS] FH_CORS_MODE 非法值，回退 report：', rawMode);
  }

  cached = { allowlist, mode };
  return cached;
}

export function corsMiddleware() {
  const { allowlist, mode } = getConfig();
  return cors({
    origin(origin, cb) {
      // 1. null 显式拒：report 与 enforce 都不放行
      if (origin === 'null') return cb(null, false);
      // 2. 无 Origin：curl / 原生 App / 同源导航
      if (!origin) return cb(null, true);
      // 3. 命中：回显该 Origin
      if (allowlist.has(origin)) return cb(null, true);
      // 4. 未命中：report 放行、enforce 拒绝；日志交给下面的 middleware（这里没有 req）
      return cb(null, mode === 'report');
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'x-privacy-token'],
    exposedHeaders: ['Content-Disposition'],
    credentials: false,
    maxAge: 600,
    optionsSuccessStatus: 204
  });
}

// 只记未命中的 Origin + method + path。
// 只用 req.path：SSE 的 token 在 query 里，originalUrl 会把它写进日志。
// 注：预检 OPTIONS 默认由 cors 包短路，不经过此 middleware；若要记录预检需 preflightContinue:true。
export function corsLoggingMiddleware() {
  return (req, res, next) => {
    const { allowlist, mode } = getConfig();
    const origin = req.headers.origin;
    if (origin && origin !== 'null' && !allowlist.has(origin)) {
      console.warn(`[CORS][${mode}] 未命中 origin=${origin} method=${req.method} path=${req.path}`);
    }
    next();
  };
}
