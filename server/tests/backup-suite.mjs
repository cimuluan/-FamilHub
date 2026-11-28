/**
 * 数据库备份与恢复 + 项目空壳备份自动化测试（2026-11-27）
 * 隔离实例（生产库零写入）。恢复演练真的走一次 boot.js 重启流程。
 * 覆盖：权限矩阵 / 周期保存 / 立即备份 / 列表 / 导出 / 路径安全 / 恢复主链路与启动恢复 /
 *       恢复失败保护 / 保留策略 / 项目备份。并发 409（BAK-09）时序不稳定，留给手工验收。
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { startIsolated } from './lib/isolated-server.mjs';

const SIGN_OPTIONS = { algorithm: 'HS256', issuer: 'familyhub', audience: 'familyhub-client', expiresIn: '7d' };

let iso = null;
let JWT_SECRET = '';
let DB_PATH = '';
let child = null; // 当前存活的隔离实例进程（恢复演练会换）

const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function dbQuery(sql, params = []) {
  const db = new Database(DB_PATH, { readonly: true });
  try { return db.prepare(sql).get(...params); } finally { db.close(); }
}
function dbWrite(sql, params = []) {
  const db = new Database(DB_PATH);
  try { return db.prepare(sql).run(...params); } finally { db.close(); }
}

async function api(method, p, { token, body, raw } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(iso.base + p, { method, headers, body: payload });
  if (raw) return res;
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

function tokenFor(id, role = 4) {
  return jwt.sign({ id, phone: `u${id}`, role }, JWT_SECRET, SIGN_OPTIONS);
}

async function run(id, title, fn) {
  try {
    const detail = await fn();
    results.push({ id, title, status: 'PASS', detail: detail || '' });
    console.log(`  PASS ${id} ${title}`);
  } catch (err) {
    results.push({ id, title, status: 'FAIL', detail: err.message });
    console.log(`  FAIL ${id} ${title} -> ${err.message}`);
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

/** 解析 zip central directory，返回全部条目名（无第三方依赖） */
function listZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  assert(eocd >= 0, 'zip 缺少 EOCD，不是合法 zip');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    assert(buf.readUInt32LE(off) === 0x02014b50, 'zip central directory 损坏');
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    names.push(buf.slice(off + 46, off + 46 + nameLen).toString('utf8'));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

/** spawn boot.js 入口的隔离实例并等待就绪 */
async function spawnBoot() {
  const c = spawn(process.execPath, [path.join(iso.runtimeDir, 'src', 'boot.js')], {
    cwd: iso.runtimeDir,
    env: { ...process.env, PORT: String(iso.port), JWT_SECRET: JWT_SECRET, FH_DB_PATH: DB_PATH, FH_PROJECT_ROOT: iso.runtimeDir, FH_PROJECT_BACKUP_MAX_MB: '2' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  c.on('error', () => {});
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${iso.base}/api/health`);
      if (r.ok) { child = c; return c; }
    } catch { /* 重启中 */ }
    await sleep(500);
  }
  throw new Error('boot.js 启动的实例未在 30s 内就绪');
}

async function waitExit(c, timeout = 8000) {
  const t0 = Date.now();
  while (c.exitCode === null && Date.now() - t0 < timeout) await sleep(200);
  return c.exitCode;
}

const BACKUP_DIR = () => path.join(path.dirname(DB_PATH), 'backups');

try {
  iso = await startIsolated({ suite: 'backup', port: 8802 });
  JWT_SECRET = iso.secret;
  DB_PATH = path.join(iso.runtimeDir, 'data', 'familyhub.db');
  child = iso.child;

  const admin = dbQuery("SELECT id FROM sys_user WHERE phone = 'admin'").id;
  const adminToken = tokenFor(admin);

  const hash = bcrypt.hashSync('Test@1234', 4);
  const tempUsers = [
    { phone: '13811110003', username: '备份测试普通', role: 1, status: 1 },
    { phone: '13811110004', username: '备份测试家长', role: 3, status: 1 },
    { phone: '13811110005', username: '备份测试服务器管理员', role: 3, status: 1, is_server_admin: 1 }
  ];
  for (const u of tempUsers) {
    dbWrite('DELETE FROM sys_user WHERE phone = ?', [u.phone]);
    dbWrite(
      'INSERT INTO sys_user (username, phone, password, role, status, is_server_admin) VALUES (?, ?, ?, ?, ?, ?)',
      [u.username, u.phone, hash, u.role, u.status, u.is_server_admin || 0]
    );
  }
  const normalId = dbQuery("SELECT id FROM sys_user WHERE phone = '13811110003'").id;
  const parent3 = dbQuery("SELECT id FROM sys_user WHERE phone = '13811110004'").id;
  const serverAdminId = dbQuery("SELECT id FROM sys_user WHERE phone = '13811110005'").id;
  const normalToken = tokenFor(normalId, 1);
  const parentToken = tokenFor(parent3, 3);
  const serverAdminToken = tokenFor(serverAdminId, 3);

  console.log('--- 邮箱通知之外：数据库备份与项目备份 ---');

  await run('BAK-01a', '未登录访问备份接口 401', async () => {
    const r = await api('GET', '/api/system/backup');
    assert(r.status === 401, `期望 401，实际 ${r.status}`);
  });

  await run('BAK-01b', '普通账户/家长访问备份接口 403', async () => {
    const r1 = await api('GET', '/api/system/backup', { token: normalToken });
    const r2 = await api('GET', '/api/system/backup', { token: parentToken });
    assert(r1.status === 403, `普通账户期望 403，实际 ${r1.status}`);
    assert(r2.status === 403, `家长期望 403，实际 ${r2.status}`);
  });

  await run('BAK-01c', '服务器管理员（第二身份）403，严格超管 200', async () => {
    const r1 = await api('GET', '/api/system/backup', { token: serverAdminToken });
    assert(r1.status === 403, `服务器管理员期望 403，实际 ${r1.status}`);
    const r2 = await api('GET', '/api/system/backup', { token: adminToken });
    assert(r2.status === 200 && r2.json?.code === 0, `超管期望 200，实际 ${r2.status}`);
  });

  await run('BAK-02', '周期保存：合法值生效、非法值 400', async () => {
    for (const v of ['off', '3d', '15d', '1y']) {
      const r = await api('PUT', '/api/system/backup/config', { token: adminToken, body: { interval: v } });
      assert(r.status === 200, `保存 ${v} 期望 200，实际 ${r.status}`);
      const g = await api('GET', '/api/system/backup', { token: adminToken });
      assert(g.json.data.interval === v, `保存 ${v} 后读取不匹配`);
    }
    const bad = await api('PUT', '/api/system/backup/config', { token: adminToken, body: { interval: '2h' } });
    assert(bad.status === 400, `非法周期期望 400，实际 ${bad.status}`);
    await api('PUT', '/api/system/backup/config', { token: adminToken, body: { interval: '1d' } });
  });

  await run('BAK-03pre', 'DEF-BAK-03：无历史备份时 next_backup_at 为 null（不显示 1970）', async () => {
    // 调度器启动即「无历史=立即补第一次」，HTTP 层几乎看不到无历史状态；
    // 因此直改清单模拟无历史，验证路由分支本身
    const manifestPath = path.join(BACKUP_DIR(), 'index.json');
    fs.writeFileSync(manifestPath, JSON.stringify({ version: 1, records: [] }), 'utf8');
    const r = await api('GET', '/api/system/backup', { token: adminToken });
    assert(r.json.data.next_backup_at === null, `无历史时期望 null，实际 ${r.json.data.next_backup_at}`);
    assert(r.json.data.last_backup_at === null, '无历史时 last_backup_at 应为 null');
  });

  let firstBackupId = '';
  await run('BAK-03', '立即备份：记录生成、文件存在、integrity_check=ok', async () => {
    const r = await api('POST', '/api/system/backup/run', { token: adminToken });
    assert(r.status === 200 && r.json?.data?.id, `期望 200，实际 ${r.status}: ${r.text?.slice(0, 120)}`);
    firstBackupId = r.json.data.id;
    assert(r.json.data.type === 'manual', `类型应为 manual，实际 ${r.json.data.type}`);
    const file = path.join(BACKUP_DIR(), r.json.data.filename);
    assert(fs.existsSync(file), '备份文件不存在');
    assert(fs.statSync(file).size > 0, '备份文件大小为 0');
    const chk = new Database(file, { readonly: true });
    const integrity = chk.pragma('integrity_check', { simple: true });
    const n = chk.prepare('SELECT COUNT(*) AS n FROM sys_user').get().n;
    chk.close();
    assert(integrity === 'ok', `integrity_check=${integrity}`);
    assert(n > 0, '备份内没有用户数据');
  });

  await run('BAK-05', '历史列表：倒序、字段齐全、库大小正确', async () => {
    const r = await api('GET', '/api/system/backup', { token: adminToken });
    const d = r.json.data;
    assert(d.records.length >= 1, '历史记录为空');
    const times = d.records.map((x) => x.created_at);
    for (let i = 1; i < times.length; i++) assert(times[i - 1] >= times[i], '列表不是时间倒序');
    const rec = d.records[0];
    for (const k of ['id', 'filename', 'type', 'size', 'sha256', 'created_at', 'status']) {
      assert(rec[k] !== undefined && rec[k] !== null, `缺少字段 ${k}`);
    }
    assert(d.db_size > 0, 'db_size 应大于 0');
    assert(d.next_backup_at, 'next_backup_at 应有值（1d 周期）');
  });

  await run('BAK-06', '导出：二进制 + Content-Disposition，内容是合法 SQLite', async () => {
    const res = await api('GET', `/api/system/backup/${firstBackupId}/download`, { token: adminToken, raw: true });
    assert(res.status === 200, `期望 200，实际 ${res.status}`);
    assert((res.headers.get('content-disposition') || '').includes('.db'), '缺少 Content-Disposition 附件头');
    const buf = Buffer.from(await res.arrayBuffer());
    assert(buf.slice(0, 15).toString('utf8') === 'SQLite format 3', '导出内容不是 SQLite 文件');
  });

  await run('BAK-10', '路径安全：未知 id 404，穿越 id 404', async () => {
    const r1 = await api('GET', '/api/system/backup/does_not_exist/download', { token: adminToken });
    assert(r1.status === 404, `未知 id 期望 404，实际 ${r1.status}`);
    const r2 = await api('GET', '/api/system/backup/..%2f..%2fetc%2fpasswd/download', { token: adminToken });
    assert(r2.status === 404 || r2.status === 400, `穿越 id 期望 404/400，实际 ${r2.status}`);
    const r3 = await api('DELETE', '/api/system/backup/..%2fbackups%2findex.json', { token: adminToken });
    assert(r3.status === 404 || r3.status === 400, `删除穿越 id 期望 404/400，实际 ${r3.status}`);
  });

  // ---- 恢复主链路 + 启动恢复（真实 boot.js 重启） ----
  await run('BAK-07+11', '恢复主链路：标记数据消失、pre-restore 存在、boot.js 换库成功', async () => {
    // 备份 → 写入备份点之后的标记数据
    const rb = await api('POST', '/api/system/backup/run', { token: adminToken });
    const backupId = rb.json.data.id;
    dbWrite("INSERT OR REPLACE INTO sys_config (config_key, config_value) VALUES ('backup_test_marker', 'SHOULD_DISAPPEAR')");

    // 确认字符串错误 → 400
    const wrong = await api('POST', `/api/system/backup/${backupId}/restore`, { token: adminToken, body: { confirm: 'restore' } });
    assert(wrong.status === 400, `错误确认串期望 400，实际 ${wrong.status}`);

    // 正确确认 → 202
    const r = await api('POST', `/api/system/backup/${backupId}/restore`, { token: adminToken, body: { confirm: 'RESTORE' } });
    assert(r.status === 202, `恢复期望 202，实际 ${r.status}: ${r.text?.slice(0, 120)}`);
    assert(r.json.data?.pre_restore_id, '响应缺少 pre_restore_id');

    // 进程延迟退出，进程守护（此处为测试）用 boot.js 重新拉起
    const code = await waitExit(child, 10000);
    assert(code === 0, `恢复后进程应主动退出，实际 exit=${code}`);
    await spawnBoot();

    // 标记数据消失 = 数据库确实回到了备份点
    const marker = dbQuery("SELECT config_value FROM sys_config WHERE config_key = 'backup_test_marker'");
    assert(!marker, '恢复后标记数据仍存在，换库失败');

    // pre-restore 记录在清单里
    const g = await api('GET', '/api/system/backup', { token: adminToken });
    const pre = g.json.data.records.find((x) => x.id === r.json.data.pre_restore_id);
    assert(pre && pre.type === 'pre-restore', 'pre-restore 记录不存在');
    firstBackupId = backupId;
  });

  await run('BAK-08', '恢复失败保护：备份被篡改时 400，当前库不受影响', async () => {
    const rb = await api('POST', '/api/system/backup/run', { token: adminToken });
    const id = rb.json.data.id;
    const file = path.join(BACKUP_DIR(), rb.json.data.filename);
    fs.appendFileSync(file, 'tampered'); // 破坏大小与哈希
    const r = await api('POST', `/api/system/backup/${id}/restore`, { token: adminToken, body: { confirm: 'RESTORE' } });
    assert(r.status === 400, `篡改备份期望 400，实际 ${r.status}`);
    // 服务仍可用、当前库未被覆盖
    const h = await api('GET', '/api/health');
    assert(h.status === 200, '服务不可用');
    const marker = dbQuery("SELECT config_value FROM sys_config WHERE config_key = 'backup_test_marker'");
    assert(!marker, '当前库被意外覆盖');
    // 清理被篡改的记录，避免影响后续用例
    await api('DELETE', `/api/system/backup/${id}`, { token: adminToken });
  });

  await run('BAK-09', '并发 409：同一进程内并发备份只有一次成功，另一次 409', async () => {
    // 直调隔离实例同一份 dbBackup 模块：HTTP 并发请求落在同一进程同一模块，锁语义等价
    const { createBackup } = await import(
      'file:///' + path.join(iso.runtimeDir, 'src', 'utils', 'dbBackup.js').replace(/\\/g, '/')
    );
    const db = new Database(DB_PATH);
    try {
      const p1 = createBackup(db, 'manual', '并发测试-应成功');
      const p2 = createBackup(db, 'manual', '并发测试-应409');
      let p2Err = null;
      p2.catch((e) => { p2Err = e; }); // 先挂 catch 防 unhandled rejection
      const rec1 = await p1;
      await sleep(100);
      assert(rec1?.id, '第一次备份未成功');
      assert(p2Err && p2Err.status === 409, `并发第二次期望 409，实际 ${p2Err ? p2Err.status + ':' + p2Err.message : '成功了'}`);
    } finally {
      db.close();
    }
    // 清理并发测试产生的记录，避免撑大历史列表
    const g = await api('GET', '/api/system/backup', { token: adminToken });
    for (const rec of g.json.data.records.filter((x) => x.note === '并发测试-应成功')) {
      await api('DELETE', `/api/system/backup/${rec.id}`, { token: adminToken });
    }
  });

  await run('BAK-16', '保留策略：超过 1 年的备份被清除，1 年内保留', async () => {
    const dir = BACKUP_DIR();
    const manifestPath = path.join(dir, 'index.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    // 伪造两条记录：2 年前（应清除）与 1 个月前（应保留），各配一个真实文件
    const mk = (id, ageMs) => {
      const file = path.join(dir, id + '.db');
      fs.writeFileSync(file, 'SQLite format 3\x00fake');
      manifest.records.push({
        id, filename: id + '.db', type: 'auto', size: fs.statSync(file).size,
        sha256: 'fake', created_at: new Date(Date.now() - ageMs).toISOString().slice(0, 19).replace('T', ' '),
        status: 'ok', note: '过期测试'
      });
    };
    const oldId = `bk_2024_expired_0000_auto_0000`;
    const freshId = `bk_2026_fresh_0000_auto_0000`;
    mk(oldId, 2 * 365 * 86400000);
    mk(freshId, 30 * 86400000);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest), 'utf8');

    // 直接调隔离实例的 purge 实现（与调度器同一函数）
    const { purgeExpiredBackups } = await import(
      'file:///' + path.join(iso.runtimeDir, 'src', 'utils', 'dbBackup.js').replace(/\\/g, '/')
    );
    const db = new Database(DB_PATH);
    const { removed } = purgeExpiredBackups(db);
    db.close();

    assert(removed.includes(oldId), `过期备份未被清除: ${JSON.stringify(removed)}`);
    assert(!removed.includes(freshId), '未过期备份被误删');
    assert(!fs.existsSync(path.join(dir, oldId + '.db')), '过期备份文件仍存在');
    assert(fs.existsSync(path.join(dir, freshId + '.db')), '未过期备份文件被误删');
    const after = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert(!after.records.some((x) => x.id === oldId), '过期记录仍在清单');
    assert(after.records.some((x) => x.id === freshId), '未过期记录被误删');
  });

  await run('BAK-17c', 'DEF-BAK-02：项目体积超过上限时 413，不生成半截 zip', async () => {
    // 实例以 FH_PROJECT_BACKUP_MAX_MB=2 启动：放一个 4MB 的非排除文件即超限
    const fatFile = path.join(iso.runtimeDir, 'fat-file-test.bin');
    fs.writeFileSync(fatFile, Buffer.alloc(4 * 1024 * 1024, 1));
    try {
      const r = await api('POST', '/api/system/backup/project/run', { token: adminToken });
      assert(r.status === 413, `超限期望 413，实际 ${r.status}: ${r.text?.slice(0, 120)}`);
      await api('GET', '/api/system/backup/project', { token: adminToken }); // 列表仍可读
    } finally {
      fs.unlinkSync(fatFile);
    }
    const ok = await api('POST', '/api/system/backup/project/run', { token: adminToken });
    assert(ok.status === 200, `清理大文件后期望 200，实际 ${ok.status}`);
  });

  await run('BAK-17a', 'DEF-BAK-01：项目 zip 解包断言——无 .env/密钥/数据/依赖/变体目录条目', async () => {
    // 夹具：测试组真实根探针（2026-11-27）发现曾漏网的四类条目，逐一在夹具重现
    fs.mkdirSync(path.join(iso.runtimeDir, 'shots'), { recursive: true });
    fs.writeFileSync(path.join(iso.runtimeDir, 'shots', 'dummy-shot.png'), 'fake screenshot');
    fs.writeFileSync(path.join(iso.runtimeDir, '.fstest_token.txt'), 'eyJhbGciOiJIUzI1NiJ9.fake');
    fs.mkdirSync(path.join(iso.runtimeDir, 'dist-new'), { recursive: true });
    fs.writeFileSync(path.join(iso.runtimeDir, 'dist-new', 'placeholder.txt'), '');
    fs.mkdirSync(path.join(iso.runtimeDir, '.uploads'), { recursive: true });

    const r = await api('POST', '/api/system/backup/project/run', { token: adminToken });
    assert(r.status === 200 && r.json?.data?.id, `期望 200，实际 ${r.status}: ${r.text?.slice(0, 120)}`);
    const id = r.json.data.id;
    const zipFile = path.join(iso.runtimeDir, 'data', 'project-backups', r.json.data.filename);
    assert(fs.existsSync(zipFile) && fs.statSync(zipFile).size > 0, '项目备份 zip 不存在或为空');
    assert(fs.statSync(zipFile).size < 2 * 1024 * 1024, 'zip 超过 2MB 上限，疑似打进运行产物');

    // 解包核对条目（DEF-BAK-01 的关键断言：15/15 全绿却漏掉 .env，就是因为没看条目）
    const entries = listZipEntries(fs.readFileSync(zipFile));
    assert(entries.length > 0, 'zip 没有条目');
    assert(entries.some((n) => n.startsWith('src/') || n.includes('/src/')), 'zip 里应有源码目录');
    const bad = entries.filter((n) =>
      /(^|\/)\.env($|\.)/.test(n) ||
      /\.(pem|key|jks|p12|pfx)$/i.test(n) ||
      /(^|\/)(node_modules|dist[\w.-]*|\.uploads|shots|\.fstest[\w.-]*|logs|data|uploads|thumbs|\.workbuddy|\.git)(\/|$)/.test(n)
    );
    assert(bad.length === 0, `zip 中出现被排除条目: ${JSON.stringify(bad.slice(0, 10))}`);

    const res = await api('GET', `/api/system/backup/project/${id}/download`, { token: adminToken, raw: true });
    assert(res.status === 200, `项目导出期望 200，实际 ${res.status}`);
    const list = await api('GET', '/api/system/backup/project', { token: adminToken });
    assert(list.json.data.records.some((x) => x.id === id), '项目列表缺少新记录');
  });

  await run('BAK-18', '项目备份接口权限一致性：普通/家长/服务器管理员 403', async () => {
    const r1 = await api('GET', '/api/system/backup/project', { token: normalToken });
    const r2 = await api('POST', '/api/system/backup/project/run', { token: parentToken });
    const r3 = await api('GET', '/api/system/backup/project', { token: serverAdminToken });
    assert(r1.status === 403, `普通账户期望 403，实际 ${r1.status}`);
    assert(r2.status === 403, `家长期望 403，实际 ${r2.status}`);
    assert(r3.status === 403, `服务器管理员期望 403，实际 ${r3.status}`);
  });

  await run('BAK-17b', '项目备份删除：二次确认后删除，记录与文件消失', async () => {
    const list = await api('GET', '/api/system/backup/project', { token: adminToken });
    const id = list.json.data.records[0].id;
    const d = await api('DELETE', `/api/system/backup/project/${id}`, { token: adminToken });
    assert(d.status === 200, `删除期望 200，实际 ${d.status}`);
    const after = await api('GET', '/api/system/backup/project', { token: adminToken });
    assert(!after.json.data.records.some((x) => x.id === id), '记录未删除');
    const again = await api('DELETE', `/api/system/backup/project/${id}`, { token: adminToken });
    assert(again.status === 404, `重复删除期望 404，实际 ${again.status}`);
  });

  await run('BAK-13', '审计：备份/恢复动作进操作日志且不含文件内容', async () => {
    const r = await api('POST', '/api/system/backup/run', { token: adminToken });
    assert(r.status === 200, `立即备份期望 200，实际 ${r.status}`);
    await sleep(300);
    const row = dbQuery("SELECT action, detail FROM sys_audit_log WHERE path = '/api/system/backup/run' ORDER BY id DESC LIMIT 1");
    assert(row && row.action === '立即备份数据库', `审计动作名异常: ${row?.action || '(无)'}`);
    assert(!JSON.stringify(row).includes('SQLite format'), '审计日志不应包含文件内容');
  });

} catch (e) {
  results.push({ id: 'SUITE', title: '套件级异常', status: 'FAIL', detail: e.message });
  console.error('套件异常:', e);
} finally {
  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\n备份套件: ${pass}/${results.length} PASS, ${fail} FAIL`);
  fs.mkdirSync(path.join('logs'), { recursive: true });
  fs.writeFileSync('logs/backup-suite-result.json', JSON.stringify(results, null, 2), 'utf8');
  if (child && child.exitCode === null) {
    child.kill();
    await sleep(500);
  }
  if (iso && iso.child !== child && iso.child.exitCode === null) {
    iso.child.kill();
  }
  process.exit(fail ? 1 : 0);
}
