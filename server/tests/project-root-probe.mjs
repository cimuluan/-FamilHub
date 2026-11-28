/**
 * 真实项目根打包探针（2026-11-27，测试组要求）
 * 用真实仓库根做一次项目空壳打包，输出条目统计并检查泄漏条目。
 * - 不写生产任何目录：zip 产物放 OS 临时目录，跑完自删
 * - 泄漏检查与 backup-suite.mjs 的 BAK-17a 同口径
 * 用法：cd server && npm run test:backup-probe
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createProjectBackup } from '../src/utils/projectBackup.js';

const TESTS_ROOT = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ROOT = path.resolve(TESTS_ROOT, '..');
const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

const DATA_DIR = path.join(os.tmpdir(), `fh-probe-${Date.now()}`);
fs.mkdirSync(DATA_DIR, { recursive: true });

function listZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip 缺少 EOCD');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('central directory 损坏');
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    names.push(buf.slice(off + 46, off + 46 + nameLen).toString('utf8'));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

let exitCode = 0;
try {
  console.log(`探针打包：${PROJECT_ROOT}`);
  const rec = await createProjectBackup(DATA_DIR, PROJECT_ROOT);
  const zipFile = path.join(DATA_DIR, 'project-backups', rec.filename);
  const buf = fs.readFileSync(zipFile);
  const names = listZipEntries(buf);
  console.log(`条目：${names.length}  zip 体积：${(buf.length / 1048576).toFixed(1)} MB`);

  const leaks = names.filter((n) =>
    /(^|\/)\.env($|\.)/.test(n) ||
    /\.(pem|key|jks|p12|pfx)$/i.test(n) ||
    /(^|\/)(node_modules|dist[\w.-]*|\.uploads|shots|\.fstest[\w.-]*|logs|data|uploads|thumbs|\.workbuddy|\.git|\.cdp[\w.-]*|software-downloads|app-updates)(\/|$)/.test(n) ||
    n.endsWith('.zip') || n.endsWith('.apk') || n.endsWith('.exe') || n.endsWith('.db')
  );
  if (leaks.length) {
    console.log(`FAIL 发现泄漏条目 ${leaks.length} 个：`);
    for (const n of leaks.slice(0, 20)) console.log('  ' + n);
    if (leaks.length > 20) console.log(`  ...（其余 ${leaks.length - 20} 个）`);
    exitCode = 1;
  } else {
    console.log('PASS 无泄漏条目（.env/密钥/数据/运行产物均被排除）');
  }
} catch (e) {
  console.error('探针异常:', e.message);
  exitCode = 1;
} finally {
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(exitCode);
