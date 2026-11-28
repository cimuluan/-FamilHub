/**
 * FamilyHub Process Manager
 * 守护进程 - 监控前后端，崩溃自动重启 + HTTP健康检查
 *
 * 用法: node process-manager.cjs
 * 日志: logs/process-manager.log
 *
 * 跨平台（Windows / Linux / macOS）：
 * - 端口清理与进程树终止统一走 server/src/utils/portTools.cjs
 * - 不再写死 C:\Users\chenl\nodejs，也不再写死 PATH 分隔符
 * - Linux 不支持 fs.watch({recursive:true})，自动降级为「内容哈希轮询」
 */

const { spawn, execFileSync } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  IS_WIN,
  clearPort,
  killProcessTree,
  childEnv,
} = require('./server/src/utils/portTools.cjs');

// ======================== 配置 ========================
const ROOT_DIR = __dirname;
const NODE_BIN = process.execPath; // 当前 node 路径
const LOG_DIR = path.join(ROOT_DIR, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'process-manager.log');

const SERVICES = [
  {
    name: 'Backend',
    cwd: path.join(ROOT_DIR, 'server'),
    command: NODE_BIN,
    // 2026-11-27 起入口改为 boot.js：启动前先处理 restore-pending.json（数据库恢复），再加载 app.js
    args: ['src/boot.js'],
    healthUrl: 'http://localhost:8766/api/config',
    healthPort: 8766,
    startupGrace: 15000,   // 启动后 15s 内不检查健康
  },
  {
    name: 'Frontend',
    cwd: path.join(ROOT_DIR, 'web'),
    command: NODE_BIN,
    // 打包运行：vite preview 托管 dist/（静态+API代理），端口保持 8765
    // （开发服务器在 3000，npm run dev 手动起，不经这里）
    args: ['node_modules/vite/bin/vite.js', 'preview', '--host', '0.0.0.0', '--port', '8765', '--strictPort'],
    distDir: path.join(ROOT_DIR, 'web', 'dist'),
    healthUrl: 'http://localhost:8765/',
    healthPort: 8765,
    startupGrace: 20000,   // Vite 启动较慢，给 20s
  },
  {
    name: 'Cinema',
    cwd: path.join(ROOT_DIR, 'cinema'),
    command: NODE_BIN,
    // 打包运行：vite preview 托管 dist/，端口保持 8767（开发服务器在 3001）
    args: ['node_modules/vite/bin/vite.js', 'preview', '--host', '0.0.0.0', '--port', '8767', '--strictPort'],
    distDir: path.join(ROOT_DIR, 'cinema', 'dist'),
    healthUrl: 'http://localhost:8767/',
    healthPort: 8767,
    startupGrace: 20000,
  },
];

const HEALTH_CHECK_INTERVAL = 30000;  // 健康检查间隔 30s
const HEALTH_FAIL_THRESHOLD = 3;      // 连续失败 3 次才重启
const BACKOFF_MIN = 3000;             // 最小重启间隔 3s
const BACKOFF_MAX = 60000;            // 最大重启间隔 60s
const BACKOFF_RESET_TIME = 300000;    // 运行 5 分钟后重置退避计数

// ======================== 日志 ========================
if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

/**
 * 日志脱敏：子进程（vite 代理）会把 SSE 的 ?token= 完整 JWT 和手机号
 * 打进 stderr，这里统一洗一遍再落盘；console 同步脱敏，避免泄到终端回显。
 */
function redactLog(msg) {
  let s = String(msg);
  // query 里的 token（SSE / 隐私盘 ptoken 同理）
  s = s.replace(/([?&](?:token|ptoken)=)[^\s&"']+/gi, '$1<redacted>');
  // Authorization: Bearer ...
  s = s.replace(/(Bearer\s+)[A-Za-z0-9._\-]+/gi, '$1<redacted>');
  // 裸 JWT（eyJ 开头的三段式）
  s = s.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '<jwt-redacted>');
  // 大陆手机号 11 位，保留首位做掩码
  s = s.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '1**********');
  return s;
}

function log(msg) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const line = `[${ts}] ${redactLog(msg)}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch {}
}

// ======================== 端口清理 ========================
function cleanupPort(port) {
  try {
    for (const pid of clearPort(port)) {
      log(`[PortManager] 清理端口 ${port} 上的进程 PID ${pid}`);
    }
  } catch (e) {
    log(`[PortManager] 端口 ${port} 清理跳过：${e.message}`);
  }
}

// ======================== HTTP 健康检查 ========================
function httpCheck(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 5000 }, (res) => {
      resolve(res.statusCode >= 200 && res.statusCode < 500);
      res.resume(); // 释放资源
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

// ======================== 构建检查 ========================
/**
 * preview 托管的是 dist/ 构建产物：缺失时先构建，否则服务起来也是 404。
 * 构建失败直接退出（打出明确日志），避免 preview 反复崩溃重启。
 */
function ensureBuild(svc) {
  if (!svc.distDir) return;
  const marker = path.join(svc.distDir, 'index.html');
  if (fs.existsSync(marker)) return;
  log(`[${svc.name}] dist 缺失，正在构建（vite build）...`);
  try {
    // execFileSync + 参数数组：不经过 shell，Windows / Linux 行为一致
    execFileSync(NODE_BIN, ['node_modules/vite/bin/vite.js', 'build'], {
      cwd: svc.cwd,
      stdio: 'inherit',
    });
    log(`[${svc.name}] 构建完成`);
  } catch (e) {
    log(`[${svc.name}] 构建失败：${e.message}`);
    throw e;
  }
}

// ======================== 服务管理器 ========================
class ServiceManager {
  constructor(config) {
    this.config = config;
    this.process = null;
    this.isStopping = false;          // 主动停止标志（不触发重启）
    this.failCount = 0;               // 健康检查连续失败次数
    this.restartCount = 0;            // 重启次数（用于退避）
    this.lastStartTime = 0;           // 上次启动时间
    this.healthTimer = null;          // 健康检查定时器
  }

  start() {
    if (this.isStopping) return;

    log(`[${this.config.name}] 正在启动...`);
    this.process = spawn(this.config.command, this.config.args, {
      cwd: this.config.cwd,
      env: childEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      // POSIX：子进程成为进程组组长，stop/forceRestart 可用负 PID 一次杀掉整棵树
      detached: !IS_WIN,
    });

    this.lastStartTime = Date.now();

    // 转发 stdout
    this.process.stdout.on('data', (data) => {
      const lines = data.toString().trim().split('\n');
      for (const line of lines) {
        if (line.trim()) log(`[${this.config.name}] ${line}`);
      }
    });

    // 转发 stderr
    this.process.stderr.on('data', (data) => {
      const lines = data.toString().trim().split('\n');
      for (const line of lines) {
        if (line.trim()) log(`[${this.config.name}] [ERR] ${line}`);
      }
    });

    // 进程退出处理
    this.process.on('exit', (code, signal) => {
      log(`[${this.config.name}] 进程退出 (code=${code}, signal=${signal})`);

      // 清除健康检查
      if (this.healthTimer) {
        clearInterval(this.healthTimer);
        this.healthTimer = null;
      }

      if (this.isStopping) {
        log(`[${this.config.name}] 主动停止，不再重启`);
        return;
      }

      // 崩溃后自动重启
      this.scheduleRestart();
    });

    // 启动健康检查
    this.failCount = 0;
    setTimeout(() => this.startHealthCheck(), this.config.startupGrace);

    log(`[${this.config.name}] 已启动 PID=${this.process.pid}`);
  }

  startHealthCheck() {
    if (this.healthTimer || this.isStopping || !this.process) return;

    this.healthTimer = setInterval(async () => {
      // 进程已死，不检查
      if (!this.process || this.process.exitCode !== null) return;

      // 退避期内的重启还没到重置时间，不检查
      // 实际上只要进程在运行就检查
      const ok = await httpCheck(this.config.healthUrl);
      if (ok) {
        this.failCount = 0;
      } else {
        this.failCount++;
        log(`[${this.config.name}] 健康检查失败 (${this.failCount}/${HEALTH_FAIL_THRESHOLD})`);

        if (this.failCount >= HEALTH_FAIL_THRESHOLD) {
          log(`[${this.config.name}] 连续 ${HEALTH_FAIL_THRESHOLD} 次健康检查失败，强制重启`);
          this.forceRestart();
        }
      }
    }, HEALTH_CHECK_INTERVAL);
  }

  scheduleRestart() {
    // 指数退避
    const delay = Math.min(BACKOFF_MIN * Math.pow(2, this.restartCount), BACKOFF_MAX);
    this.restartCount++;

    log(`[${this.config.name}] ${delay / 1000}s 后重启 (第 ${this.restartCount} 次)`);

    setTimeout(() => {
      if (this.isStopping) return;

      // 如果运行超过 BACKOFF_RESET_TIME，重置退避
      if (Date.now() - this.lastStartTime > BACKOFF_RESET_TIME) {
        this.restartCount = 0;
        log(`[${this.config.name}] 上次运行超过 5 分钟，重置退避计数`);
      }

      this.start();
    }, delay);
  }

  forceRestart() {
    if (!this.process || this.process.exitCode !== null) return;

    log(`[${this.config.name}] 强制终止进程以触发重启`);
    killProcessTree(this.process.pid, { force: true });
    // exit 事件会触发 scheduleRestart
  }

  /**
   * 源码变更触发的热重启
   * 跟崩溃重启的区别：不累计退避计数，否则改几轮文件后重启间隔会被拉到 60s
   */
  reload(reason) {
    if (this.isStopping) return;
    if (!this.process || this.process.exitCode !== null) return;
    log(`[${this.config.name}] 源码热重启：${reason}`);
    this.restartCount = 0;
    this.forceRestart();
  }

  async stop() {
    this.isStopping = true;

    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }

    if (this.process && this.process.exitCode === null) {
      log(`[${this.config.name}] 正在停止...`);
      killProcessTree(this.process.pid, { force: true });

      // 等待退出
      await new Promise((resolve) => {
        const timeout = setTimeout(resolve, 5000);
        this.process.on('exit', () => { clearTimeout(timeout); resolve(); });
      });
      log(`[${this.config.name}] 已停止`);
    }
  }
}

// ======================== 源码变更自动重启 ========================
/**
 * 后端改完代码自己就重启了，不用再手动结束进程。
 * 前端跑的是 preview（构建产物）：改 src 需要重新 `npm run build` 后再重启；
 * 这里只监听它覆盖不到的配置文件（vite.config / package.json / index.html），改动即重启。
 *
 * Windows  : fs.watch(dir, {recursive:true}) 原生递归监听
 * Linux    : Node 不支持 recursive watch，降级为「定时遍历 + 内容哈希比对」
 *            （fs.watch 单文件在两个平台都可用，仍保留配置文件监听）
 *
 * 不想用的话：设置环境变量 FAMILYHUB_NO_WATCH=1
 */
const WATCH_DEBOUNCE_MS = 1500;      // 防抖：连续保存只重启一次
const WATCH_POLL_INTERVAL_MS = 2000; // Linux 轮询间隔
const WATCH_IGNORE_RE = /(^|[\\/])(node_modules|\.git|logs|data|uploads|cloud-storage|dist|\.workbuddy|tmp-zip|thumbs)([\\/]|$)/;

const WATCH_RULES = [
  {
    service: 'Backend',
    dirs: [path.join(ROOT_DIR, 'server', 'src')],
    files: [path.join(ROOT_DIR, 'server', 'package.json')],
    exts: ['.js', '.cjs', '.mjs', '.json'],
  },
  {
    service: 'Frontend',
    dirs: [],
    files: [
      path.join(ROOT_DIR, 'web', 'vite.config.js'),
      path.join(ROOT_DIR, 'web', 'package.json'),
      path.join(ROOT_DIR, 'web', 'index.html'),
    ],
    exts: [],   // 单文件监听，不过滤扩展名
  },
  {
    service: 'Cinema',
    dirs: [],
    files: [
      path.join(ROOT_DIR, 'cinema', 'vite.config.js'),
      path.join(ROOT_DIR, 'cinema', 'package.json'),
      path.join(ROOT_DIR, 'cinema', 'index.html'),
    ],
    exts: [],
  },
];

function shouldReload(rel, exts) {
  if (!rel) return false;
  if (WATCH_IGNORE_RE.test(rel)) return false;
  if (exts.length && !exts.some(e => rel.toLowerCase().endsWith(e))) return false;
  return true;
}

/**
 * 文件内容哈希快照：Windows 的 fs.watch(recursive) 会对「目录被枚举、
 * 文件被读取、杀毒扫描」等无关事件误报，直接 reload 会把服务白白掐掉
 * 半分钟。这里缓存每个监听目标的字节哈希，只有内容真变了才放行。
 * Linux 的轮询同样依赖这层去重。
 */
const watchHashes = new Map();

function hashOf(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null; // 读取失败（临时占用/已删除）视为无变化
  }
}

function contentChanged(file) {
  const now = hashOf(file);
  if (now === null) return false;
  const prev = watchHashes.get(file);
  if (prev === now) return false;
  watchHashes.set(file, now);
  return true;
}

/** 收集某条规则当前需要监听的全部文件（供 Linux 轮询使用） */
function collectWatchTargets(rule) {
  const out = [];
  for (const f of rule.files || []) {
    if (fs.existsSync(f)) out.push(f);
  }
  for (const dir of rule.dirs || []) {
    if (!fs.existsSync(dir)) continue;
    const walk = (d) => {
      let entries = [];
      try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = path.join(d, e.name);
        const rel = path.relative(ROOT_DIR, full).split(path.sep).join('/');
        if (WATCH_IGNORE_RE.test(rel)) continue;
        if (e.isDirectory()) walk(full);
        else if (shouldReload(e.name, rule.exts)) out.push(full);
      }
    };
    walk(dir);
  }
  return out;
}

function initWatchSnapshot(rule) {
  for (const f of rule.files || []) {
    if (fs.existsSync(f)) watchHashes.set(f, hashOf(f));
  }
  for (const dir of rule.dirs || []) {
    if (!fs.existsSync(dir)) continue;
    // 递归收集符合扩展名的文件，建立初始快照
    const walk = (d) => {
      let entries = [];
      try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const full = path.join(d, e.name);
        const rel = path.relative(ROOT_DIR, full).split(path.sep).join('/');
        if (WATCH_IGNORE_RE.test(rel)) continue;
        if (e.isDirectory()) walk(full);
        else if (shouldReload(e.name, rule.exts)) watchHashes.set(full, hashOf(full));
      }
    };
    walk(dir);
  }
}

function setupWatchers(list) {
  if (process.env.FAMILYHUB_NO_WATCH === '1') {
    log('[Watcher] 已通过 FAMILYHUB_NO_WATCH 禁用');
    return;
  }

  for (const rule of WATCH_RULES) {
    const mgr = list.find(m => m.config.name === rule.service);
    if (!mgr) continue;

    initWatchSnapshot(rule);

    let timer = null;
    const trigger = (file, what) => {
      if (mgr.isStopping) return;
      // 只认内容真的变化；同一文件的重复/误报事件在这里被吃掉
      if (!contentChanged(file)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        mgr.reload(String(what));
      }, WATCH_DEBOUNCE_MS);
    };

    if (!IS_WIN) {
      // Linux / macOS：Node 的 fs.watch 不支持 recursive，改用哈希轮询
      const poll = setInterval(() => {
        if (mgr.isStopping) return;
        for (const f of collectWatchTargets(rule)) trigger(f, path.basename(f));
      }, WATCH_POLL_INTERVAL_MS);
      if (poll.unref) poll.unref();
      log(`[Watcher] ${rule.service} 轮询监听（Linux 无 recursive watch，间隔 ${WATCH_POLL_INTERVAL_MS / 1000}s）`);
    } else {
      for (const dir of rule.dirs || []) {
        if (!fs.existsSync(dir)) continue;
        try {
          fs.watch(dir, { recursive: true }, (_event, filename) => {
            if (!filename || !shouldReload(filename, rule.exts)) return;
            // filename 相对 dir，但也可能因为递归给出相对 ROOT 的路径，两种都试
            const direct = path.join(dir, filename);
            const target = fs.existsSync(direct) ? direct : path.join(ROOT_DIR, filename);
            trigger(target, filename);
          });
          log(`[Watcher] 监听目录: ${dir}（内容哈希校验）`);
        } catch (e) {
          log(`[Watcher] 监听目录失败 ${dir}: ${e.message}`);
        }
      }
    }

    // 单文件监听两个平台都支持
    for (const f of rule.files || []) {
      if (!fs.existsSync(f)) continue;
      try {
        fs.watch(f, () => trigger(f, path.basename(f)));
        log(`[Watcher] 监听文件: ${f}（内容哈希校验）`);
      } catch (e) {
        log(`[Watcher] 监听文件失败 ${f}: ${e.message}`);
      }
    }
  }
}

// ======================== 主入口 ========================
const managers = SERVICES.map(config => new ServiceManager(config));

// 优雅退出
let isShuttingDown = false;
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  log(`\n收到 ${signal} 信号，正在优雅退出...`);

  await Promise.all(managers.map(m => m.stop()));

  log('所有服务已停止，进程管理器退出');
  process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

// 终端挂断（Linux 后台运行）/ Windows 关机事件
process.on('SIGHUP', () => gracefulShutdown('SIGHUP'));

// ======================== 启动流程 ========================
async function bootstrap() {
  log('========================================');
  log('  FamilyHub Process Manager 启动');
  log(`  平台: ${process.platform} / Node ${process.version}`);
  log('========================================');

  // 1. 清理端口
  log('[PortManager] 清理残留端口...');
  for (const svc of SERVICES) {
    cleanupPort(svc.healthPort);
  }
  await sleep(2000);

  // 2. 顺序启动：先 Backend，等它就绪后再启动 Frontend
  for (let i = 0; i < managers.length; i++) {
    const m = managers[i];
    ensureBuild(m.config);
    log(`[PortManager] 启动 ${m.config.name}...`);
    m.start();

    // 等待服务就绪（最多等 30 秒）
    if (i < managers.length - 1) {
      log(`[PortManager] 等待 ${m.config.name} 就绪后再启动下一个...`);
      await waitForHealth(m.config.healthUrl, 30000);
    }
  }

  log(`\n监控 ${managers.length} 个服务，健康检查间隔 ${HEALTH_CHECK_INTERVAL / 1000}s`);
  log(`日志文件: ${LOG_FILE}`);

  // 3. 源码变更自动重启（后端改完不用手动重启）
  setupWatchers(managers);

  // 保持事件循环活跃
  setInterval(() => {}, 1000);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForHealth(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await httpCheck(url);
    if (ok) {
      log(`[PortManager] ${url} 已就绪`);
      return true;
    }
    await sleep(2000);
  }
  log(`[PortManager] ${url} 在 ${timeoutMs / 1000}s 内未就绪，继续启动下一个服务`);
  return false;
}

bootstrap();
