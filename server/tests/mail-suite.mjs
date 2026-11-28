/**
 * 邮箱通知自动化测试（2026-11-25）
 * 本地假 SMTP + 生产库只读快照的隔离实例：不连真实 QQ SMTP，不写生产库。
 */
import net from 'node:net';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { startIsolated } from './lib/isolated-server.mjs';

const MAIL_SECRET = 'm'.repeat(64);
const SIGN_OPTIONS = {
  algorithm: 'HS256',
  issuer: 'familyhub',
  audience: 'familyhub-client',
  expiresIn: '7d'
};

process.env.MAIL_SECRET = MAIL_SECRET;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createFakeSmtp() {
  const messages = [];
  const server = net.createServer((socket) => {
    socket.write('220 fake-smtp ESMTP ready\r\n');
    let lineBuf = '';
    let mode = 'cmd';
    let current = [];
    let authState = null;

    const send = (line) => socket.write(`${line}\r\n`);

    const handleLine = (line) => {
      if (mode === 'data') {
        if (line === '.') {
          messages.push(current.join('\n'));
          current = [];
          mode = 'cmd';
          send('250 2.0.0 Ok: queued');
        } else {
          current.push(line.startsWith('..') ? line.slice(1) : line);
        }
        return;
      }

      if (authState === 'user') {
        authState = 'pass';
        send('334 UGFzc3dvcmQ6');
        return;
      }
      if (authState === 'pass' || authState === 'plain') {
        authState = null;
        send('235 2.7.0 Authentication successful');
        return;
      }

      const [rawCmd, ...rest] = line.split(' ');
      const cmd = String(rawCmd || '').toUpperCase();
      const arg = rest.join(' ');
      if (cmd === 'EHLO') {
        send('250-fake-smtp');
        send('250-AUTH PLAIN LOGIN');
        send('250 OK');
      } else if (cmd === 'HELO') {
        send('250 fake-smtp');
      } else if (cmd === 'AUTH') {
        const mech = String(arg || '').toUpperCase();
        if (mech.startsWith('PLAIN')) {
          if (arg.length > 6) send('235 2.7.0 Authentication successful');
          else { authState = 'plain'; send('334 '); }
        } else if (mech.startsWith('LOGIN')) {
          authState = 'user';
          send('334 VXNlcm5hbWU6');
        } else {
          send('504 Unsupported auth mechanism');
        }
      } else if (cmd === 'MAIL' || cmd === 'RCPT' || cmd === 'RSET' || cmd === 'NOOP') {
        send('250 OK');
      } else if (cmd === 'DATA') {
        mode = 'data';
        current = [];
        send('354 End data with <CR><LF>.<CR><LF>');
      } else if (cmd === 'QUIT') {
        send('221 Bye');
        socket.end();
      } else {
        send('250 OK');
      }
    };

    socket.on('data', (chunk) => {
      lineBuf += chunk.toString('utf8');
      let idx;
      while ((idx = lineBuf.indexOf('\r\n')) >= 0) {
        const line = lineBuf.slice(0, idx);
        lineBuf = lineBuf.slice(idx + 2);
        try { handleLine(line); } catch { /* 假 SMTP 不因客户端异常中断 */ }
      }
    });
    socket.on('error', () => {});
  });

  return {
    server,
    messages,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return server.address().port;
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

const fake = createFakeSmtp();
const fakePort = await fake.start();

let iso;
let results = [];
let DB_PATH;
let JWT_SECRET;

function must(cond, expected, actual) {
  if (!cond) throw new Error(`期望：${expected}；实际：${actual}`);
}

function dbQuery(sql, params = []) {
  const db = new Database(DB_PATH, { readonly: true });
  try { return db.prepare(sql).get(...params); }
  finally { db.close(); }
}

function dbAll(sql, params = []) {
  const db = new Database(DB_PATH, { readonly: true });
  try { return db.prepare(sql).all(...params); }
  finally { db.close(); }
}

function dbWrite(sql, params = []) {
  const db = new Database(DB_PATH);
  try { return db.prepare(sql).run(...params); }
  finally { db.close(); }
}

async function api(method, p, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(iso.base + p, { method, headers, body: payload, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON 响应 */ }
  return { status: res.status, json, text };
}

function tokenFor(id, secret = JWT_SECRET) {
  return jwt.sign({ id, phone: `u${id}`, role: 4 }, secret, SIGN_OPTIONS);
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

async function waitMessages(count, timeout = 6000) {
  const t0 = Date.now();
  while (fake.messages.length < count && Date.now() - t0 < timeout) await sleep(100);
  return fake.messages.length;
}

async function waitOutbox(policyId, status, timeout = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const row = dbQuery("SELECT status FROM mail_outbox WHERE policy_id = ? ORDER BY id DESC LIMIT 1", [policyId]);
    if (row && (status === 'any' ? ['sent', 'dead'].includes(row.status) : row.status === status)) return row.status;
    await sleep(100);
  }
  return dbQuery("SELECT status FROM mail_outbox WHERE policy_id = ? ORDER BY id DESC LIMIT 1", [policyId])?.status || 'none';
}

try {
  iso = await startIsolated({ suite: 'mail', port: 8801 });
  JWT_SECRET = iso.secret;
  DB_PATH = path.join(iso.runtimeDir, 'data', 'familyhub.db');

  const admin = dbQuery("SELECT id FROM sys_user WHERE phone = 'admin'").id;
  const adminToken = tokenFor(admin);

  const hash = bcrypt.hashSync('Test@1234', 4);

  // 隔离库副本内清空历史邮箱，保证发信名单只由本套件控制（生产库零写入）
  dbWrite('UPDATE sys_user SET email = NULL');

  const tempUsers = [
    { phone: '13911110001', username: '邮件测试成员', role: 1, status: 1 },
    { phone: '13911110002', username: '邮件测试停用', role: 1, status: 0 },
    { phone: '13911110003', username: '邮件测试正常', role: 3, status: 1 },
    { phone: '13911110004', username: '邮件测试服务器管理员', role: 3, status: 1, is_server_admin: 1 }
  ];
  for (const u of tempUsers) {
    dbWrite("DELETE FROM sys_user WHERE phone = ?", [u.phone]);
    dbWrite(
      `INSERT INTO sys_user (username, phone, password, role, status, is_server_admin)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [u.username, u.phone, hash, u.role, u.status, u.is_server_admin || 0]
    );
  }
  const member = dbQuery("SELECT id FROM sys_user WHERE phone = '13911110001'").id;
  const disabled = dbQuery("SELECT id FROM sys_user WHERE phone = '13911110002'").id;
  const normal = dbQuery("SELECT id FROM sys_user WHERE phone = '13911110003'").id;
  const serverAdmin = dbQuery("SELECT id FROM sys_user WHERE phone = '13911110004'").id;
  const memberToken = tokenFor(member);
  const normalToken = tokenFor(normal);
  const serverAdminToken = tokenFor(serverAdmin);

  const baseConfig = {
    enabled: 1,
    host: '127.0.0.1',
    port: fakePort,
    secure: 0,
    user: 'sender@example.com',
    auth_code: 'test-auth-code-123',
    from_name: '吾家测试'
  };

  console.log('\n== 邮箱通知测试（本地假 SMTP，隔离库零生产写入） ==');

  await run('MAIL-01', '邮箱管理仅超管可进（正常账号 / 服务器管理员 403）', async () => {
    const r1 = await api('GET', '/api/mail/settings', { token: normalToken });
    must(r1.status === 403, 403, r1.status);
    const r2 = await api('GET', '/api/mail/settings', { token: serverAdminToken });
    must(r2.status === 403, 403, r2.status);
    const r3 = await api('GET', '/api/mail/settings', { token: adminToken });
    must(r3.status === 200 && r3.json?.code === 0, 200, r3.status);
    return 'role=3 与服务器管理员均 403，超管 200';
  });

  await run('MAIL-02', 'SMTP 配置持久化且授权码不明文回显 / 不入库 / 不进审计', async () => {
    const saved = await api('PUT', '/api/mail/settings', { token: adminToken, body: baseConfig });
    must(saved.status === 200, 200, saved.status);
    const got = await api('GET', '/api/mail/settings', { token: adminToken });
    must(got.status === 200, 200, got.status);
    must(got.json.data.auth_code_set === true, 'auth_code_set=true', got.json.data.auth_code_set);
    must(got.json.data.auth_code === undefined, '无 auth_code 字段', JSON.stringify(got.json.data));
    must(got.json.data.auth_code_enc === undefined, '无 auth_code_enc 字段', JSON.stringify(got.json.data));
    const enc = dbQuery('SELECT auth_code_enc FROM mail_settings WHERE id = 1').auth_code_enc || '';
    must(!enc.includes('test-auth-code-123'), '授权码密文存储', enc.slice(0, 12));
    await sleep(800);
    const audit = dbAll(
      "SELECT detail FROM sys_audit_log WHERE path = ? AND detail LIKE ? ORDER BY id DESC LIMIT 5",
      ['/api/mail/settings', '%test-auth%']
    );
    must(audit.length === 0, '审计日志不含授权码明文', `${audit.length} 条命中`);
    return '配置可回读，授权码仅密文，审计日志脱敏';
  });

  await run('MAIL-03', '测试邮件发送成功且正文送达', async () => {
    fake.messages.length = 0;
    const before = fake.messages.length;
    const r = await api('POST', '/api/mail/settings/test', {
      token: adminToken,
      body: { to: 'tester@example.com' }
    });
    must(r.status === 200, 200, `${r.status} ${r.text}`);
    await waitMessages(before + 1);
    must(fake.messages.length === before + 1, `${before + 1} 封`, fake.messages.length);
    const msg = fake.messages.at(-1);
    const encodedTitle = Buffer.from('邮箱通知测试', 'utf8').toString('base64');
    must(msg.includes('Subject:') && (msg.includes('邮箱通知测试') || msg.includes(encodedTitle)),
      '邮件含测试标题', msg.slice(0, 120));
    return '本地假 SMTP 收到 1 封测试邮件';
  });

  await run('MAIL-04', '管理员批量绑定：合法写入、非法整批拒绝', async () => {
    const ok = await api('PUT', '/api/mail/settings/bindings', {
      token: adminToken,
      body: { bindings: [
        { id: member, email: 'member1@example.com' },
        { id: disabled, email: 'disabled@example.com' }
      ] }
    });
    must(ok.status === 200, 200, `${ok.status} ${ok.text}`);
    const bad = await api('PUT', '/api/mail/settings/bindings', {
      token: adminToken,
      body: { bindings: [
        { id: member, email: 'bad-email' },
        { id: disabled, email: 'changed@example.com' }
      ] }
    });
    must(bad.status === 400, 400, bad.status);
    const row = dbQuery('SELECT email FROM sys_user WHERE id = ?', [disabled]);
    must(row.email === 'disabled@example.com', '非法整批不落库', row.email);
    return '合法批量写入；一条非法整批 400 且不落库';
  });

  await run('MAIL-05', '用户自助绑定只改自己，非法格式 400', async () => {
    const bad = await api('PUT', '/api/user/email', { token: memberToken, body: { email: 'not-an-email' } });
    must(bad.status === 400, 400, bad.status);
    const self = await api('PUT', '/api/user/email', {
      token: memberToken,
      body: { id: disabled, email: 'self@example.com' }
    });
    must(self.status === 200, 200, self.status);
    const m = dbQuery('SELECT email FROM sys_user WHERE id = ?', [member]);
    const d = dbQuery('SELECT email FROM sys_user WHERE id = ?', [disabled]);
    must(m.email === 'self@example.com', '仅改本人邮箱', m.email);
    must(d.email === 'disabled@example.com', '未改他人邮箱', d.email);
    await api('PUT', '/api/user/email', { token: memberToken, body: { email: 'member1@example.com' } });
    return '忽略传入 id，只改本人；非法格式 400';
  });

  let mailPolicyId;
  await run('MAIL-06', '公告发信主链路：只发给已绑定且启用成员，正文净化', async () => {
    fake.messages.length = 0;
    const r = await api('POST', '/api/policy', {
      token: adminToken,
      body: {
        title: '邮箱通知测试公告',
        content: '<p>公告正文</p><script>alert(1)</script><iframe src="http://evil.example"></iframe>',
        is_public: 0,
        is_top: 0,
        send_mail: 1,
        request_id: 'mail-suite-policy-001'
      }
    });
    must(r.status === 200 && r.json?.code === 0, 200, `${r.status} ${r.text}`);
    mailPolicyId = r.json.data.id;
    const status = await waitOutbox(mailPolicyId, 'sent');
    must(status === 'sent', 'outbox sent', status);
    await waitMessages(1);
    must(fake.messages.length === 1, '1 封通知邮件', fake.messages.length);
    const msg = fake.messages[0];
    must(msg.includes('member1@example.com'), '收件人为已绑定启用成员', msg.slice(0, 120));
    must(!msg.includes('<script'), '邮件正文已净化 script', msg.slice(0, 200));
    must(!msg.includes('<iframe'), '邮件正文已净化 iframe', msg.slice(0, 200));
    must(!msg.includes('disabled@example.com'), '停用成员未收信', msg.slice(0, 120));
    return `公告 #${mailPolicyId} 发信成功，正文净化通过`;
  });

  await run('MAIL-07', 'request_id 幂等：重复发布不建新公告、不重复发信', async () => {
    fake.messages.length = 0;
    const before = dbQuery('SELECT COUNT(*) AS n FROM family_policy').n;
    const r = await api('POST', '/api/policy', {
      token: adminToken,
      body: {
        title: '重复提交不应生效',
        content: '<p>重复内容</p>',
        send_mail: 1,
        request_id: 'mail-suite-policy-001'
      }
    });
    must(r.status === 200 && r.json?.data?.duplicate === true, 'duplicate=true', `${r.status} ${r.text}`);
    const after = dbQuery('SELECT COUNT(*) AS n FROM family_policy').n;
    must(after === before, '公告数未增加', `${before} -> ${after}`);
    must(fake.messages.length === 0, '未重复发信', fake.messages.length);
    return '同 request_id 返回已发布公告，无新增公告与邮件';
  });

  await run('MAIL-08', 'SMTP 失败隔离：发信失败不影响公告发布', async () => {
    const cfg = await api('PUT', '/api/mail/settings', {
      token: adminToken,
      body: { ...baseConfig, auth_code: '', port: 1 }
    });
    must(cfg.status === 200, 200, `${cfg.status} ${cfg.text}`);
    fake.messages.length = 0;
    const r = await api('POST', '/api/policy', {
      token: adminToken,
      body: {
        title: 'SMTP 不通时的公告',
        content: '<p>公告仍应发布成功</p>',
        send_mail: 1,
        request_id: 'mail-suite-policy-fail'
      }
    });
    must(r.status === 200 && r.json?.code === 0, 200, `${r.status} ${r.text}`);
    const failedId = r.json.data.id;
    const status = await waitOutbox(failedId, 'any');
    must(['failed', 'dead'].includes(status), 'outbox 记录失败', status);
    must(fake.messages.length === 0, '未送达邮件', fake.messages.length);
    const policy = dbQuery('SELECT title FROM family_policy WHERE id = ?', [failedId]);
    must(policy?.title === 'SMTP 不通时的公告', '公告仍落库', policy?.title);
    await api('PUT', '/api/mail/settings', { token: adminToken, body: { ...baseConfig, auth_code: '' } });
    return '公告发布成功，失败只记录在发信队列';
  });

  await run('MAIL-10', '站内信同步外部邮件：只发给已绑定邮箱的启用成员', async () => {
    // 清掉前面失败重试留下的队列，避免干扰本用例计数（隔离库内操作）
    dbWrite('DELETE FROM mail_outbox');
    fake.messages.length = 0;
    const r = await api('POST', '/api/mail', {
      token: adminToken,
      body: { receiver_ids: [member, disabled], title: '站内信外部邮件测试', content: '这条站内信也应同步到邮箱' }
    });
    must(r.status === 200 && r.json?.code === 0, 200, `${r.status} ${r.text}`);
    must(r.json.data.external === 1, 'external=1', r.json.data.external);
    await waitMessages(1);
    must(fake.messages.length === 1, '1 封外部邮件', fake.messages.length);
    const msg = fake.messages[0];
    must(msg.includes('member1@example.com'), '只发给已绑定启用成员', msg.slice(0, 120));
    must(msg.includes('Subject:'), '邮件含 Subject 头', msg.slice(0, 120));
    return '站内信入站内箱 + 外部邮件 1 封';
  });

  delete process.env.MAIL_SECRET;
  const isoNoKey = await startIsolated({ suite: 'mail-nokey', port: 8802 });
  try {
    await run('MAIL-09', 'MAIL_SECRET 缺失降级：邮件 503，公告发布照常', async () => {
      const dbPath2 = path.join(isoNoKey.runtimeDir, 'data', 'familyhub.db');
      const db2 = new Database(dbPath2, { readonly: true });
      const adminId = db2.prepare("SELECT id FROM sys_user WHERE phone = 'admin'").get().id;
      db2.close();
      const token = tokenFor(adminId, isoNoKey.secret);
      const settings = await fetch(`${isoNoKey.base}/api/mail/settings`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      must(settings.status === 200, 200, settings.status);
      const info = await settings.json();
      must(info.data.key_missing === true, 'key_missing=true', info.data.key_missing);
      const save = await fetch(`${isoNoKey.base}/api/mail/settings`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...baseConfig, auth_code: 'another-secret' })
      });
      must(save.status === 503, 503, save.status);
      const policy = await fetch(`${isoNoKey.base}/api/policy`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '无密钥公告', content: '<p>照常发布</p>', send_mail: 1, request_id: 'mail-nokey-policy' })
      });
      must(policy.status === 200, 200, policy.status);
      return '邮件接口 503，公告仍 200';
    });
  } finally {
    process.env.MAIL_SECRET = MAIL_SECRET;
    await isoNoKey.stop();
  }
} catch (err) {
  results.push({ id: 'MAIL-SETUP', title: '测试环境准备', status: 'FAIL', detail: err.message });
  console.error('  FAIL MAIL-SETUP ->', err.message);
} finally {
  if (iso) await iso.stop();
  await fake.stop();
}

const passed = results.filter((r) => r.status === 'PASS').length;
const failed = results.length - passed;
if (iso) {
  const fs = await import('node:fs');
  fs.writeFileSync(
    path.join(iso.runtimeDir, 'mail-results.json'),
    JSON.stringify({ passed, failed, results }, null, 2),
    'utf8'
  );
}
console.log(`\n邮箱通知测试：${passed}/${results.length} PASS，${failed} FAIL`);
process.exit(failed === 0 && results.length > 0 ? 0 : 1);
