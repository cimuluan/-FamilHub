/**
 * 项目空壳备份（2026-11-27，甲方新增需求）
 * - 把项目源码与配置打包成 zip 存 server/data/project-backups/，代码写崩后可导出回退
 * - 排除 node_modules / dist / data（数据库与备份产物）/ uploads / 云盘 / 日志等运行产物
 * - 清单 project-index.json 与数据库备份的 index.json 分离，互不干扰
 * - 一期只手动触发；超过 1 年的清除由调度器顺带执行；恢复方式=导出 zip 人工解包（不做一键覆盖）
 */
import { ZipArchive } from 'archiver'; // v8 为 ESM 类导出，无工厂函数 default
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fmtDateTime, fmtStamp, RETENTION_MS } from './dbBackup.js';

const httpErr = (status, message) => {
  const e = new Error(message);
  e.status = status;
  return e;
};

const pad = (n) => String(n).padStart(2, '0');
export function fmtSize(n) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = Number(n) || 0;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function hashFile(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

/** 打包排除规则（任意层匹配，集中一处便于调整）。DEF-BAK-01/02 + 测试组真实根探针（2026-11-27）后增补 */
const EXCLUDE_GLOBS = [
  '**/node_modules/**', '**/node_modules', // 内部文件与目录条目本身都要拦（junction 也会生成空目录条目）
  '**/dist*/**', '**/dist*',     // dist 与一切变体（dist-new 等，测试组探针发现）
  '**/shots/**', '**/shots',     // cinema 测试截图（36 张 ~3.8MB）
  '**/.uploads/**', '**/.uploads', // .uploads 变体（填充后会被整包带走）
  '**/.fstest*',                 // 测试凭据/临时文件（曾漏网 role=4 JWT）
  '**/.git/**',
  '**/logs/**',
  '**/data/**',          // 数据库、备份产物、运行数据，由数据库备份负责
  '**/uploads/**',
  '**/cloud-storage/**',
  '**/thumbs/**',
  '**/.workbuddy/**',
  '**/.buildtmp*/**',
  '**/tmp*/**',
  '**/out/**',           // desktop-app 发布产物
  '**/software-downloads/**', // 软件下载站的分发文件（运行产物，约 100MB 级）
  '**/app-updates/**',        // APP 更新包（运行产物）
  '**/.cdp*/**',              // CDP 调试临时 profile（可能含浏览器会话数据）
  '**/.env',                  // 密钥与连接串，绝不进备份（DEF-BAK-01）
  '**/.env.*',
  '**/*.pem', '**/*.key', '**/*.jks', '**/*.p12', '**/*.pfx', '**/*.crt', '**/*.cer',
  '**/*.zip',
  '**/*.db', '**/*.db-wal', '**/*.db-shm',
  '**/restore-pending.json',
  '**/*.apk',
  '**/*.exe',
  '**/*.log',
  '**/package-lock.json' // 锁文件随 npm install 再生，体积大价值低
];

/** 体积上限：默认 500MB，超限 413（DEF-BAK-02）。隔离测试用环境变量调小以便自动化 */
export const DEFAULT_MAX_BYTES = 500 * 1024 * 1024;

// 预估体积用的目录黑名单（目录名级，需与 EXCLUDE_GLOBS 的核心目录保持同步）
const EXCLUDE_DIR_NAMES = new Set([
  'node_modules', 'dist', 'data', 'uploads', 'cloud-storage', 'thumbs',
  'logs', '.git', '.workbuddy', 'software-downloads', 'app-updates', 'out'
]);
function isExcludedDirName(name) {
  if (EXCLUDE_DIR_NAMES.has(name)) return true;
  if (name.startsWith('dist')) return true; // dist / dist-new 等变体
  if (name === 'shots' || name === '.uploads' || name.startsWith('.fstest')) return true;
  return name.startsWith('.buildtmp') || name.startsWith('tmp') || name.startsWith('.cdp');
}
const EXCLUDED_FILE_RE = /\.(zip|apk|exe|db|db-wal|db-shm|pem|key|jks|p12|pfx|crt|cer|log)$/i;

/** 打包前预估体积（提前终止：一旦超过上限立即返回，不做全量统计） */
export function estimateProjectSize(rootDir, maxBytes = DEFAULT_MAX_BYTES) {
  let total = 0;
  const walk = (dir) => {
    if (total > maxBytes) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (total > maxBytes) return;
      if (e.isSymbolicLink()) continue; // junction（如测试环境的 node_modules）不深入
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (isExcludedDirName(e.name)) continue;
        walk(p);
      } else if (e.isFile()) {
        if (EXCLUDED_FILE_RE.test(e.name) || /^\.env/.test(e.name)) continue;
        try { total += fs.statSync(p).size; } catch { /* 文件刚好被删，跳过 */ }
      }
    }
  };
  walk(rootDir);
  return total;
}

/** 项目备份存储目录：数据目录（server/data）下的 project-backups/，与数据库备份同级 */
export function getProjectBackupDir(dataDir) {
  const dir = path.join(dataDir, 'project-backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function manifestPath(dir) { return path.join(dir, 'project-index.json'); }

export function readProjectManifest(dir) {
  try {
    const m = JSON.parse(fs.readFileSync(manifestPath(dir), 'utf8'));
    if (m && Array.isArray(m.records)) return m;
  } catch { /* 从空开始 */ }
  return { version: 1, records: [] };
}

export function writeProjectManifest(dir, manifest) {
  const tmp = manifestPath(dir) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, manifestPath(dir));
}

let projectRunning = false;
export function isProjectBackupRunning() { return projectRunning; }

export function createProjectBackup(dataDir, projectRoot, note = '') {
  return new Promise((resolve, reject) => {
    if (projectRunning) return reject(httpErr(409, '已有备份任务正在执行，请稍后再试'));
    projectRunning = true;
    const done = (err, rec) => {
      projectRunning = false;
      err ? reject(err) : resolve(rec);
    };

    // DEF-BAK-02：打包前先预估体积，超过上限直接 413，不生成半截 zip
    const maxBytes = (Number(process.env.FH_PROJECT_BACKUP_MAX_MB) || 0) * 1024 * 1024 || DEFAULT_MAX_BYTES;
    const estimated = estimateProjectSize(projectRoot, maxBytes);
    if (estimated > maxBytes) {
      return done(httpErr(413, `项目源码体积约 ${fmtSize(estimated)}，超过备份上限 ${fmtSize(maxBytes)}；请检查是否有大文件混入源码目录，或清理运行产物后重试`));
    }

    const dir = getProjectBackupDir(dataDir);
    const id = `proj_${fmtStamp()}_${crypto.randomBytes(2).toString('hex')}`;
    const dest = path.join(dir, id + '.zip');
    const tmp = dest + '.tmp'; // 临时文件 + rename，防半截 zip

    const output = fs.createWriteStream(tmp);
    const archive = new ZipArchive({ zlib: { level: 6 } });

    output.on('close', () => {
      try {
        fs.renameSync(tmp, dest);
        const manifest = readProjectManifest(dir);
        const rec = {
          id,
          filename: id + '.zip',
          type: 'project',
          size: fs.statSync(dest).size,
          sha256: hashFile(dest),
          created_at: fmtDateTime(),
          status: 'ok',
          note: note || '项目代码备份'
        };
        manifest.records.push(rec);
        writeProjectManifest(dir, manifest);
        done(null, rec);
      } catch (e) {
        try { fs.unlinkSync(dest); } catch { /* ignore */ }
        done(httpErr(500, '项目备份清单写入失败: ' + e.message));
      }
    });
    output.on('error', (e) => {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      done(httpErr(500, '项目备份写入失败: ' + e.message));
    });
    archive.on('error', (e) => {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
      done(httpErr(500, '项目备份打包失败: ' + e.message));
    });

    archive.pipe(output);
    archive.glob('**/*', { cwd: projectRoot, ignore: EXCLUDE_GLOBS, dot: true });
    archive.finalize();
  });
}

export function deleteProjectBackup(dataDir, id) {
  const dir = getProjectBackupDir(dataDir);
  const manifest = readProjectManifest(dir);
  const idx = manifest.records.findIndex((r) => r.id === id);
  if (idx === -1) throw httpErr(404, '项目备份记录不存在');
  const [rec] = manifest.records.splice(idx, 1);
  try { fs.unlinkSync(path.join(dir, rec.filename)); } catch { /* ignore */ }
  writeProjectManifest(dir, manifest);
  return rec;
}

export function findProjectRecord(dataDir, id) {
  return readProjectManifest(getProjectBackupDir(dataDir)).records.find((r) => r.id === id) || null;
}

/** 清除超过保留期的项目备份（调度器顺带执行） */
export function purgeExpiredProjectBackups(dataDir, retentionMs = RETENTION_MS) {
  const dir = getProjectBackupDir(dataDir);
  const manifest = readProjectManifest(dir);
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
  if (removed.length) writeProjectManifest(dir, { ...manifest, records: kept });
  return { removed };
}
