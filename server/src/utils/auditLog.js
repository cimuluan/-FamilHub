import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db } from '../middleware/auth.js';

/**
 * 操作日志核心：写库 + 写文件双份留存
 * - 数据库 sys_audit_log：便于按用户/模块/时间筛选查询、分页
 * - 文件 logs/audit-YYYY-MM-DD_NNN.log：按天一个分片序列，单片超过阈值自动开下一个
 *   纯文本，可长期归档、可 grep、数据库清了也还在
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LOG_DIR = path.join(__dirname, '..', '..', 'logs');

// 运行时建表（幂等）：老库不用重跑 init-db，直接启动就有
db.exec(`
CREATE TABLE IF NOT EXISTS sys_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NULL,
  username VARCHAR(50) NULL,
  role INTEGER NULL,
  module VARCHAR(32) NULL,
  action VARCHAR(64) NULL,
  method VARCHAR(10) NULL,
  path VARCHAR(255) NULL,
  status INTEGER NULL,
  duration INTEGER NULL,
  ip VARCHAR(64) NULL,
  ua VARCHAR(255) NULL,
  source VARCHAR(10) NOT NULL DEFAULT 'api',
  detail TEXT NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_audit_user   ON sys_audit_log(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_module ON sys_audit_log(module);
CREATE INDEX IF NOT EXISTS idx_audit_time   ON sys_audit_log(create_time);
`);

const COLUMNS = [
  'user_id', 'username', 'role', 'module', 'action',
  'method', 'path', 'status', 'duration', 'ip', 'ua', 'source', 'detail'
];

let insertStmt = null;
function getStmt() {
  if (!insertStmt) {
    insertStmt = db.prepare(
      `INSERT INTO sys_audit_log (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`
    );
  }
  return insertStmt;
}

// ---------------- 缓冲写盘 ----------------
const buf = [];
const BATCH_MAX = 30;      // 攒够就写
const FLUSH_MS = 400;      // 或最多等这么久
let timer = null;

function pad(n) { return String(n).padStart(2, '0'); }
function pad3(n) { return String(n).padStart(3, '0'); }

// 单个分片的大小上限：写满就开一个新文件。
// 目的是任何一天都不会攒成一个几十上百 MB、记事本打开要卡半天的巨文件。
// 用环境变量 AUDIT_FILE_MAX_MB 调整（默认 8MB，约 5 万行）。
export const FILE_MAX_MB = Math.max(1, Number(process.env.AUDIT_FILE_MAX_MB || 8));
const MAX_FILE_BYTES = FILE_MAX_MB * 1024 * 1024;

function dayKey(d) {
  return `audit-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 分片文件名：audit-2026-10-10_003.log */
function shardPath(day, idx) {
  return path.join(LOG_DIR, `${day}_${pad3(idx)}.log`);
}

function sizeOf(p) { try { return fs.statSync(p).size; } catch { return 0; } }

/** 当天已写到第几个分片 —— 进程重启后接着写，不覆盖已有的 */
function lastShardIndex(day) {
  let max = 0;
  try {
    for (const f of fs.readdirSync(LOG_DIR)) {
      const m = /^(audit-\d{4}-\d{2}-\d{2})_(\d{3})\.log$/.exec(f);
      if (m && m[1] === day) max = Math.max(max, Number(m[2]));
    }
  } catch {}
  return max;
}

/**
 * 一次性迁移：老版本是按天单文件 audit-YYYY-MM-DD.log，
 * 统一补上分片号，免得新旧两种命名混在一个目录里。
 */
function migrateLegacy() {
  try {
    if (!fs.existsSync(LOG_DIR)) return;
    for (const f of fs.readdirSync(LOG_DIR)) {
      const m = /^(audit-\d{4}-\d{2}-\d{2})\.log$/.exec(f);
      if (!m) continue;
      const target = shardPath(m[1], 1);
      if (!fs.existsSync(target)) fs.renameSync(path.join(LOG_DIR, f), target);
    }
  } catch {}
}
migrateLegacy();

// 当前正在写的分片；跨天或写满时置空，下次重新挑
let cur = { day: '', file: null, size: 0 };

function resolveTarget() {
  const day = dayKey(new Date());
  if (cur.file && cur.day === day) return cur.file;

  fs.mkdirSync(LOG_DIR, { recursive: true });
  let idx = lastShardIndex(day) || 1;
  let file = shardPath(day, idx);
  let size = sizeOf(file);
  // 最后一个分片已经满了（比如上次退出前刚写满），开新的
  if (size >= MAX_FILE_BYTES) { idx += 1; file = shardPath(day, idx); size = 0; }
  cur = { day, file, size };
  return file;
}

function stamp(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 一行纯文本：给人看的，字段用竖线分隔，方便 grep / awk */
function toLine(e) {
  const who = e.username ? `${e.username}(id=${e.user_id ?? '-'},Lv${e.role ?? '-'})` : '未登录';
  const dur = e.duration == null ? '-' : `${e.duration}ms`;
  return [
    stamp(e._d), e.source, who, e.ip || '-',
    `${e.method} ${e.path}`, e.status ?? '-', dur, e.action || '-', e.detail || ''
  ].join(' | ');
}

function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!buf.length) return;
  const batch = buf.splice(0, buf.length);

  try {
    const st = getStmt();
    const tx = db.transaction((rows) => {
      for (const r of rows) st.run(COLUMNS.map(c => r[c] ?? null));
    });
    tx(batch);
  } catch (err) {
    console.error('[audit] 写库失败:', err.message);
  }

  try {
    const text = batch.map(toLine).join('\n') + '\n';
    fs.appendFileSync(resolveTarget(), text, 'utf8');
    cur.size += Buffer.byteLength(text, 'utf8');
    // 写满了就把 file 置空，下一条进来时自动开下一个分片
    if (cur.file && cur.size >= MAX_FILE_BYTES) cur.file = null;
  } catch (err) {
    console.error('[audit] 写文件失败:', err.message);
  }
}

/**
 * 记一条操作日志。内部缓冲，不会阻塞请求。
 * @param {object} e 字段见 COLUMNS
 */
export function record(e) {
  if (!e) return;
  buf.push({ ...e, _d: new Date() });
  if (buf.length >= BATCH_MAX) flush();
  else if (!timer) timer = setTimeout(flush, FLUSH_MS);
  if (timer && typeof timer.unref === 'function') timer.unref();
}

// 进程退出前把缓冲区吐干净，别丢最后几条
const onExit = () => { try { flush(); } catch {} };
process.on('exit', onExit);
process.on('SIGINT', () => { onExit(); process.exit(0); });
process.on('SIGTERM', () => { onExit(); process.exit(0); });

// ---------------- 过期清理 ----------------
/**
 * 数据库里的日志按天清理（默认留 90 天，可用环境变量 AUDIT_DB_TTL_DAYS 改）。
 * 文件日志不自动删 —— 那是长期归档用的；想删自己删 logs/audit-*.log。
 */
export function startRetention() {
  const days = Number(process.env.AUDIT_DB_TTL_DAYS || 90);
  if (!Number.isFinite(days) || days <= 0) return;

  const sweep = () => {
    try {
      const r = db.prepare(
        `DELETE FROM sys_audit_log WHERE create_time < datetime('now','localtime',?)`
      ).run(`-${days} days`);
      if (r.changes) console.log(`[audit] 已清理 ${r.changes} 条 ${days} 天前的记录`);
    } catch (err) {
      console.error('[audit] 清理失败:', err.message);
    }
  };

  sweep();
  const t = setInterval(sweep, 6 * 60 * 60 * 1000);
  if (typeof t.unref === 'function') t.unref();
}

/** 手动清理（管理端按钮） */
export function cleanBefore(days) {
  const d = Number(days);
  if (!Number.isFinite(d) || d <= 0) return 0;
  return db.prepare(
    `DELETE FROM sys_audit_log WHERE create_time < datetime('now','localtime',?)`
  ).run(`-${d} days`).changes;
}

/**
 * 列出 logs/ 下的日志文件（管理端展示用）
 * 按天倒序、同天按分片号倒序
 */
export function listLogFiles() {
  const out = [];
  try {
    if (!fs.existsSync(LOG_DIR)) return out;
    for (const f of fs.readdirSync(LOG_DIR)) {
      const m = /^audit-(\d{4}-\d{2}-\d{2})(?:_(\d{3}))?\.log$/.exec(f);
      if (!m) continue;
      const st = fs.statSync(path.join(LOG_DIR, f));
      out.push({
        name: f,
        day: m[1],
        shard: m[2] ? Number(m[2]) : 1,
        size: st.size,
        mtime: new Date(st.mtimeMs).toISOString().slice(0, 19).replace('T', ' ')
      });
    }
  } catch {}
  out.sort((a, b) => (a.day === b.day ? b.shard - a.shard : (a.day < b.day ? 1 : -1)));
  return out;
}

export { flush as flushAudit };
