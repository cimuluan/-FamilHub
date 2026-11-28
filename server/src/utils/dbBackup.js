/**
 * 数据库备份核心（2026-11-27）
 * - 备份用 better-sqlite3 的 db.backup()（SQLite 在线备份 API）：WAL 模式下也是一致快照，
 *   绝不允许直接复制 .db 文件（-wal 里可能有未合并数据）
 * - 清单 index.json 与备份文件同目录（数据库同级的 backups/），写盘用「临时文件 + rename」防半截 JSON
 * - 备份完成后用独立只读连接做 integrity_check，坏文件直接丢弃
 * - 恢复采用 marker（restore-pending.json）+ boot.js 在开库前换库，由进程守护负责重启
 * - 保留策略：超过 1 年的备份由调度器自动清除（甲方 2026-11-27 口径），同时保留手动删除接口
 */
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const BACKUP_INTERVALS = ['off', '1d', '3d', '7d', '15d', '1m', '6m', '1y'];
const INTERVAL_DAYS = { '1d': 1, '3d': 3, '7d': 7, '15d': 15, '1m': 30, '6m': 180, '1y': 365 };
export const RETENTION_MS = 365 * 86400000; // 超过 1 年自动清除

const httpErr = (status, message) => {
  const e = new Error(message);
  e.status = status;
  return e;
};

const pad = (n) => String(n).padStart(2, '0');
export function fmtDateTime(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function fmtStamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
export function fmtSize(n) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = Number(n) || 0;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/** 备份目录：数据库同级 backups/，不进 uploads、不做静态托管 */
export function getBackupDir(db) {
  const dir = path.join(path.dirname(db.name), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function hashFile(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

// ---------- manifest ----------
function manifestPath(dir) { return path.join(dir, 'index.json'); }

export function readManifest(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(manifestPath(dir), 'utf8'));
    if (m && Array.isArray(m.records)) return m;
  } catch { /* 清单丢失/损坏时从空开始；目录里的孤儿文件由 purge/兜底处理 */ }
  return { version: 1, records: [] };
}

export function writeManifest(dir, manifest) {
  const tmp = manifestPath(dir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, manifestPath(dir));
}

export function findRecord(db, id) {
  return readManifest(getBackupDir(db)).records.find((r) => r.id === id) || null;
}

// ---------- 备份 ----------
let backupRunning = false;
export function isBackupRunning() { return backupRunning; }

export async function createBackup(db, type = 'manual', note = '') {
  if (backupRunning) throw httpErr(409, '已有备份任务正在执行，请稍后再试');
  backupRunning = true;
  try {
    const dir = getBackupDir(db);
    const dbFile = db.name;

    // 磁盘剩余空间 < 数据库大小 × 2 时拒绝，不生成半截文件
    try {
      const st = fs.statfsSync(dir);
      const need = fs.statSync(dbFile).size * 2;
      if (st.bavail * st.bsize < need) {
        throw httpErr(500, `磁盘剩余空间不足（需要约 ${fmtSize(need)}），已取消备份`);
      }
    } catch (e) {
      if (e.status) throw e; // statfs 不可用（老 Node）时跳过检查，不阻塞备份
    }

    const id = `bk_${fmtStamp()}_${type}_${crypto.randomBytes(2).toString('hex')}`;
    const dest = path.join(dir, id + '.db');
    await db.backup(dest); // 在线备份：服务继续读写，不锁库

    // 独立只读连接做完整性检查
    const chk = new Database(dest, { readonly: true });
    const integrity = chk.pragma('integrity_check', { simple: true });
    chk.close();
    if (integrity !== 'ok') {
      try { fs.unlinkSync(dest); } catch { /* ignore */ }
      throw httpErr(500, '备份文件完整性检查未通过，已丢弃该文件');
    }

    const manifest = readManifest(dir);
    const rec = {
      id,
      filename: id + '.db',
      type, // manual | auto | pre-restore
      size: fs.statSync(dest).size,
      sha256: hashFile(dest),
      created_at: fmtDateTime(),
      status: 'ok',
      note: note || (type === 'auto' ? '自动备份' : type === 'pre-restore' ? '恢复前安全备份' : '管理员手动备份')
    };
    manifest.records.push(rec);
    writeManifest(dir, manifest);
    return rec;
  } finally {
    backupRunning = false;
  }
}

// ---------- 删除 / 保留策略 ----------
export function deleteBackup(db, id) {
  const dir = getBackupDir(db);
  const manifest = readManifest(dir);
  const idx = manifest.records.findIndex((r) => r.id === id);
  if (idx === -1) throw httpErr(404, '备份记录不存在');
  const [rec] = manifest.records.splice(idx, 1);
  try { fs.unlinkSync(path.join(dir, rec.filename)); } catch { /* 文件已不在，记录仍移除 */ }
  writeManifest(dir, manifest);
  return rec;
}

/** 清除超过保留期的备份文件与清单项（调度器每次 tick 顺带执行） */
export function purgeExpiredBackups(db, retentionMs = RETENTION_MS) {
  const dir = getBackupDir(db);
  const manifest = readManifest(dir);
  if (!manifest.records.length) return { removed: [] };
  const cutoff = Date.now() - retentionMs;
  const removed = [];
  const kept = [];
  for (const r of manifest.records) {
    const t = new Date(String(r.created_at).replace(' ', 'T')).getTime();
    if (Number.isFinite(t) && t >= cutoff) { kept.push(r); continue; }
    try { fs.unlinkSync(path.join(dir, r.filename)); } catch { /* ignore */ }
    removed.push(r.id);
  }
  if (removed.length) writeManifest(dir, { ...manifest, records: kept });
  return { removed };
}

// ---------- 调度 ----------
export function getIntervalDays(interval) { return INTERVAL_DAYS[interval] || null; }
export function calcNextRun(interval, fromMs) {
  const days = INTERVAL_DAYS[interval];
  return days ? fromMs + days * 86400000 : null;
}

/** 上一次成功备份的记录（按 created_at 字典序 = 时间序取最大） */
export function getLastSuccess(db) {
  const ok = readManifest(getBackupDir(db)).records
    .filter((r) => r.status === 'ok')
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  return ok.length ? ok[ok.length - 1] : null;
}

/**
 * 自动备份调度器：60 秒轮询一次。
 * - 按「上次成功备份时间 + 周期」计算，不按固定时刻；
 * - 服务停机期间错过的周期，启动后只补一次（补完后按本次成功时间算下一次）；
 * - 顺带执行超 1 年的过期清除。
 */
export function startBackupScheduler(db) {
  let checking = false;
  const tick = async () => {
    if (checking || backupRunning) return;
    checking = true;
    try {
      const row = db.prepare('SELECT interval FROM db_backup_config WHERE id = 1').get();
      const interval = row?.interval;
      if (!interval || !INTERVAL_DAYS[interval]) return; // off 或非法值
      const last = getLastSuccess(db);
      const lastMs = last ? new Date(String(last.created_at).replace(' ', 'T')).getTime() : 0;
      const nextAt = calcNextRun(interval, lastMs);
      if (nextAt === null || Date.now() < nextAt) return;
      await createBackup(db, 'auto', '自动备份');
      purgeExpiredBackups(db);
    } catch (e) {
      console.error('[Backup] 自动备份失败:', e.message);
    } finally {
      checking = false;
    }
  };
  tick(); // 启动即检查一次
  const timer = setInterval(tick, 60000);
  if (timer.unref) timer.unref();
  console.log('[Backup] 自动备份调度器已启动（60s 轮询）');
}

// ---------- 恢复 ----------
/**
 * 恢复准备：校验备份 → pre-restore 安全备份 → 写 marker，返回后由路由延迟退出进程，
 * 进程守护自动拉起 boot.js，在开库前完成真正的换库。
 */
export async function stageRestore(db, id, operator) {
  const dir = getBackupDir(db);
  const rec = findRecord(db, id);
  if (!rec) throw httpErr(404, '备份记录不存在');
  const file = path.join(dir, rec.filename);
  if (!fs.existsSync(file)) throw httpErr(404, '备份文件已丢失');

  const size = fs.statSync(file).size;
  if (size !== rec.size) throw httpErr(400, '备份文件校验失败（大小不一致）');
  if (hashFile(file) !== rec.sha256) throw httpErr(400, '备份文件校验失败（哈希不一致）');

  // 只读连接验证完整性 + 核心表存在
  const chk = new Database(file, { readonly: true });
  const integrity = chk.pragma('integrity_check', { simple: true });
  const hasTable = (name) => !!chk.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(name);
  const coreOk = (() => { try { return hasTable('sys_user') && hasTable('sys_config'); } catch { return false; } })();
  chk.close();
  if (integrity !== 'ok' || !coreOk) throw httpErr(400, '备份文件校验不通过，已中止恢复');

  // 先给当前库做安全备份；失败即中止恢复（绝不无备份换库）
  const pre = await createBackup(db, 'pre-restore', `恢复到 ${rec.created_at} 前的安全备份`);

  const marker = {
    version: 1,
    db_path: db.name,
    backup_path: file,
    backup_id: rec.id,
    pre_restore_id: pre.id,
    operator,
    created_at: fmtDateTime()
  };
  const markerFile = path.join(path.dirname(db.name), 'restore-pending.json');
  const tmp = markerFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(marker, null, 2), 'utf8');
  fs.renameSync(tmp, markerFile);
  return { marker, pre };
}
