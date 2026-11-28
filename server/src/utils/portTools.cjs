/**
 * 跨平台端口占用查询 / 进程终止工具（CommonJS）
 *
 * 为什么要单独成模块：
 * - server/src/app.js 是 ESM，根目录的 process-manager.cjs / kill-port.cjs 是 CJS，
 *   两边都要用同一套逻辑。CJS 模块可被 ESM 以 default import 直接加载。
 * - 原实现把 `netstat -ano | findstr` + `taskkill /F` 写死在三个文件里，
 *   Linux 上命令不存在，端口被占用时只会静默失败并抛 EADDRINUSE。
 *
 * Windows : netstat -ano 找 LISTENING 的 PID -> taskkill /F /T /PID
 * POSIX   : ss / lsof / fuser 依次回退找 PID -> process.kill(SIGTERM) -> SIGKILL
 *           （用 execFileSync 传参数数组，不做 shell 拼接，避免命令注入）
 *
 * 所有函数都「尽力而为」：命令缺失、无权限时返回空结果，绝不阻断服务启动。
 */
'use strict';

const { execFileSync } = require('child_process');

const IS_WIN = process.platform === 'win32';

/** 执行外部命令，失败时仍尽量带回 stdout/stderr（fuser 会把 PID 写到 stderr） */
function run(cmd, args) {
  try {
    return String(execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 5000,
    }) || '');
  } catch (e) {
    return String((e && e.stdout) || '') + String((e && e.stderr) || '');
  }
}

function validPort(port) {
  const p = Number(port);
  return Number.isInteger(p) && p >= 1 && p <= 65535 ? p : null;
}

/**
 * 查询占用指定 TCP 端口、处于 LISTEN 状态的进程 PID。
 * @returns {number[]} 去重后的 PID 列表（不含本进程）
 */
function findPortPids(port) {
  const p = validPort(port);
  if (!p) return [];

  const pids = new Set();
  const add = (v) => {
    const pid = Number(v);
    if (pid > 0 && pid !== process.pid && pid !== process.ppid) pids.add(pid);
  };

  if (IS_WIN) {
    const out = run('netstat', ['-ano', '-p', 'TCP']);
    for (const line of out.split(/\r?\n/)) {
      if (!/LISTENING/i.test(line)) continue;
      const cols = line.trim().split(/\s+/);
      // 形如: TCP  0.0.0.0:8766  0.0.0.0:0  LISTENING  1234
      if (cols.length < 4 || !String(cols[1] || '').endsWith(':' + p)) continue;
      add(cols[cols.length - 1]);
    }
    return [...pids];
  }

  // 策略 1：ss（iproute2，Ubuntu 默认自带），带过滤表达式最精确
  const ssFiltered = run('ss', ['-H', '-ltnp', `sport = :${p}`]);
  for (const m of ssFiltered.matchAll(/pid=(\d+)/g)) add(m[1]);

  // 策略 2：lsof（部分精简系统没装 ss 时可用）
  if (!pids.size) {
    const lsof = run('lsof', ['-tiTCP:' + p, '-sTCP:LISTEN']);
    for (const m of lsof.matchAll(/(?:^|\s)(\d+)(?:\s|$)/gm)) add(m[1]);
  }

  // 策略 3：fuser（psmisc），PID 输出在 stderr
  if (!pids.size) {
    const fuser = run('fuser', ['-n', 'tcp', String(p)]);
    for (const m of fuser.matchAll(/(?:^|\s)(\d+)(?=\s|$)/gm)) add(m[1]);
  }

  // 策略 4：不带过滤语法的 ss 输出兜底（老版本 iproute2）
  if (!pids.size) {
    const re = new RegExp(':' + p + '\\s');
    for (const line of run('ss', ['-ltnp']).split(/\r?\n/)) {
      if (!re.test(line)) continue;
      for (const m of line.matchAll(/pid=(\d+)/g)) add(m[1]);
    }
  }

  return [...pids];
}

function signal(pid, sig) {
  try { process.kill(pid, sig); return true; } catch { return false; }
}

/** 终止单个进程：POSIX 先 TERM 再 KILL；Windows 用 taskkill /F */
function killPid(pid, { force = true } = {}) {
  if (!pid) return false;
  if (IS_WIN) {
    run('taskkill', force ? ['/F', '/PID', String(pid)] : ['/PID', String(pid)]);
    return true;
  }
  if (!force) return signal(pid, 'SIGTERM');
  signal(pid, 'SIGTERM');
  return signal(pid, 'SIGKILL') || signal(pid, 'SIGTERM');
}

/**
 * 清理端口占用，返回被终止的 PID 列表。
 * 与原 Windows 行为一致：同步执行、强杀、找不到就当端口空闲。
 */
function clearPort(port) {
  const killed = [];
  for (const pid of findPortPids(port)) {
    if (killPid(pid, { force: true })) killed.push(pid);
  }
  return killed;
}

/**
 * 终止进程及其子进程树。
 * POSIX 下 process-manager 以 detached:true 启动子进程（进程组组长），
 * 传 group:true 时用负 PID 杀整个进程组，避免 vite / node 子孙残留。
 */
function killProcessTree(pid, { force = true, group = !IS_WIN } = {}) {
  if (!pid) return;
  if (IS_WIN) {
    run('taskkill', ['/F', '/T', '/PID', String(pid)]);
    return;
  }
  if (group) {
    try { process.kill(-pid, 'SIGTERM'); } catch {}
    if (force) { try { process.kill(-pid, 'SIGKILL'); } catch {} }
  }
  signal(pid, force ? 'SIGKILL' : 'SIGTERM');
}

/**
 * 构造子进程环境：不再写死 C:\Users\chenl\nodejs。
 * 如需额外加入 PATH 目录，设 FAMILYHUB_EXTRA_PATH（多目录用系统分隔符拼接）。
 */
function childEnv(base = process.env) {
  const env = { ...base };
  const extra = env.FAMILYHUB_EXTRA_PATH;
  if (extra) {
    const path = require('path');
    env.PATH = [extra, env.PATH || ''].filter(Boolean).join(path.delimiter);
  }
  return env;
}

module.exports = {
  IS_WIN,
  findPortPids,
  killPid,
  clearPort,
  killProcessTree,
  childEnv,
};
