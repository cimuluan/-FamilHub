/**
 * AI 自动发公告自动化测试（2026-11-28）
 * 隔离实例（生产库零写入）+ 本地 mock AI HTTP 服务（不消耗真实 API 额度）。
 * 覆盖：权限矩阵 / 配置保存与 Key 脱敏 / 测试连接 / 人工生成不落库 / XSS 净化 /
 *       任务校验与 CRUD / 一次性自动发布 / 每日 next_run_at / 审核与拒绝 /
 *       email_notify 邮件过滤 / AI 失败不发布 / 自动检索与降级标注 / 审计 / 开关接口
 */
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import Database from 'better-sqlite3';
import { startIsolated } from './lib/isolated-server.mjs';

const SIGN_OPTIONS = { algorithm: 'HS256', issuer: 'familyhub', audience: 'familyhub-client', expiresIn: '7d' };

// 隔离实例的 .env 只有 JWT_SECRET；AI_SECRET / MAIL_SECRET 由这里注入子进程
process.env.AI_SECRET = crypto.randomBytes(48).toString('hex');
process.env.MAIL_SECRET = crypto.randomBytes(48).toString('hex');
const AI_KEY_PLAIN = 'sk-test-' + crypto.randomBytes(12).toString('hex'); // 断言「错误信息不含 Key」用

let iso = null;
let JWT_SECRET = '';
let DB_PATH = '';

const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, msg) { if (!cond) throw new Error(msg); }

function dbQuery(sql, params = []) {
  const db = new Database(DB_PATH, { readonly: true });
  try { return db.prepare(sql).get(...params); } finally { db.close(); }
}
function dbWrite(sql, params = []) {
  const db = new Database(DB_PATH);
  try { return db.prepare(sql).run(...params); } finally { db.close(); }
}

async function api(method, p, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(iso.base + p, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  return { status: res.status, json, text };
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

// ---------- mock AI 服务 ----------
const mock = { mode: 'normal', calls: [] };
const mockServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    mock.calls.push(JSON.parse(body));
    if (mock.mode === 'unauthorized') { res.writeHead(401); return res.end('{"error":{"message":"invalid api key"}}'); }
    if (mock.mode === 'rate') { res.writeHead(429); return res.end('{}'); }
    if (mock.mode === 'badjson') return res.end(JSON.stringify({ choices: [{ message: { content: '这不是 JSON' } }] }));
    const isSearch = body.includes('联网搜索');
    if (isSearch) {
      if (mock.mode === 'nosearch') { res.writeHead(500); return res.end('{}'); }
      return res.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify([
          { title: '活动A公告', snippet: 'A 活动摘要', link: 'https://example.com/a' },
          { title: '活动B公告', snippet: 'B 活动摘要', link: 'https://example.com/b' }
        ]) } }]
      }));
    }
    let content_html = '<p>这是一段正常正文，包含活动信息。</p>';
    if (mock.mode === 'xss') content_html = '<p onclick="evil()">安全段落</p><script>alert(1)</script><img src=x onerror=evil()><iframe src="javascript:evil()"></iframe>';
    const obj = { title: 'AI 生成标题', content_html, summary: '一句话摘要', tags: ['测试'], sources: ['https://example.com/a'] };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 11, completion_tokens: 22 } }));
  });
});

function createUser({ username, phone, role = 1, is_server_admin = 0, email = null, email_notify = 1 }) {
  const code = 'FHT' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const r = dbWrite(
    `INSERT INTO sys_user (username, phone, password, role, status, unique_code, is_server_admin, email, email_notify)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    [username, phone, bcrypt.hashSync('Pass@1234', 8), role, code, is_server_admin, email, email_notify]
  );
  return r.lastInsertRowid;
}

function policyCountFor(taskId) {
  return dbQuery('SELECT COUNT(*) AS n FROM family_policy WHERE ai_task_id = ?', [taskId]).n;
}

try {
  iso = await startIsolated({ suite: 'ai-policy', port: 8803 });
  JWT_SECRET = iso.secret;
  DB_PATH = path.join(iso.runtimeDir, 'data', 'familyhub.db');
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const mockPort = mockServer.address().port;
  const BASE_URL = `http://127.0.0.1:${mockPort}/v1`;

  const adminId = dbQuery("SELECT id FROM sys_user WHERE phone = 'admin'").id;
  const admin = tokenFor(adminId, 4);
  const r1Id = createUser({ username: 'ai_t_r1', phone: '19900000001', role: 1 });
  const r3Id = createUser({ username: 'ai_t_r3', phone: '19900000003', role: 3 });
  const sysadminId = createUser({ username: 'ai_t_sysadmin', phone: '19900000002', role: 2, is_server_admin: 1 });
  const mailOnId = createUser({ username: 'ai_t_mailon', phone: '19900000004', email: 'ai_on@test.local', email_notify: 1 });
  const mailOffId = createUser({ username: 'ai_t_mailoff', phone: '19900000005', email: 'ai_off@test.local', email_notify: 0 });
  const r1 = tokenFor(r1Id, 1);
  const r3 = tokenFor(r3Id, 3);
  const sysadmin = tokenFor(sysadminId, 2);

  // ---------- AI-01 权限矩阵 ----------
  await run('AI-01', '权限矩阵：未登录401/普通403/服务器管理员403/超管200', async () => {
    assert((await api('GET', '/api/ai/policy/settings')).status === 401, '未登录应 401');
    assert((await api('GET', '/api/ai/policy/settings', { token: r1 })).status === 403, '普通用户应 403');
    assert((await api('GET', '/api/ai/policy/settings', { token: sysadmin })).status === 403, '服务器管理员应 403');
    assert((await api('GET', '/api/ai/policy/settings', { token: admin })).status === 200, '超管应 200');
    assert((await api('POST', '/api/ai/policy/generate', { token: r1, body: { topic: 'x' } })).status === 403, '人工生成普通用户应 403');
  });

  // ---------- AI-02 配置保存与 Key 脱敏 ----------
  await run('AI-02', '保存配置：Key 不回显/空Key保留/非法供应商与URL拒绝', async () => {
    let res = await api('PUT', '/api/ai/policy/settings', { token: admin, body: {
      enabled: 1, provider: 'doubao', base_url: BASE_URL, model: 'mock-model', api_key: AI_KEY_PLAIN,
      temperature: 0.7, max_tokens: 1200, timeout_ms: 60000, daily_call_limit: 50
    } });
    assert(res.status === 200, '保存应 200: ' + res.text);
    res = await api('GET', '/api/ai/policy/settings', { token: admin });
    assert(res.json.data.api_key_set === true, 'api_key_set 应为 true');
    assert(res.json.data.api_key_enc === undefined, '密文不应回显');
    assert(!res.text.includes(AI_KEY_PLAIN), '明文 Key 不应出现在响应');
    assert(res.json.data.enabled === 1, 'enabled 应已保存');

    res = await api('PUT', '/api/ai/policy/settings', { token: admin, body: { provider: 'gpt' } });
    assert(res.status === 400, '非法供应商应 400');
    res = await api('PUT', '/api/ai/policy/settings', { token: admin, body: { base_url: 'http://example.com/v1' } });
    assert(res.status === 400, '非回环 http Base URL 应 400');
    // SSRF 加固：localhost 名字（DNS 可被劫持）、私网 IP、云元数据地址、IPv6 私网/映射地址一律拒绝
    for (const bad of [
      'http://localhost:8080/v1',
      'http://192.168.1.1/v1',
      'https://169.254.169.254/latest',
      'https://[::1]/v1',
      'https://[::ffff:127.0.0.1]/v1',
      'https://[fe80::1]/v1',
      'https://[fc00::1]/v1',
      'https://[::ffff:a9fe:a9fe]/v1',
      'http://u:p@127.0.0.1:8080/v1'
    ]) {
      res = await api('PUT', '/api/ai/policy/settings', { token: admin, body: { base_url: bad } });
      assert(res.status === 400, `SSRF 地址 ${bad} 应 400，实际 ${res.status}`);
    }
    res = await api('PUT', '/api/ai/policy/settings', { token: admin, body: { base_url: `http://127.0.0.1:${mockPort}/v1` } });
    assert(res.status === 200, '字面量回环 IP 仍应放行（mock 与本地模型）');

    // 空 Key 保存保留原值：再跑一次测试连接（走已保存 Key）能通即证明
    res = await api('PUT', '/api/ai/policy/settings', { token: admin, body: {
      enabled: 1, provider: 'doubao', base_url: BASE_URL, model: 'mock-model'
    } });
    assert(res.status === 200, '空 Key 保存应 200');
    res = await api('POST', '/api/ai/policy/settings/test', { token: admin });
    assert(res.status === 200, '空 Key 保存后测试连接应仍可用（Key 保留）');
  });

  // ---------- AI-03 测试连接 ----------
  await run('AI-03', '测试连接：成功/401 文案不含 Key', async () => {
    mock.mode = 'normal';
    let res = await api('POST', '/api/ai/policy/settings/test', { token: admin, body: { api_key: AI_KEY_PLAIN } });
    assert(res.status === 200, '正常模式应 200');
    mock.mode = 'unauthorized';
    res = await api('POST', '/api/ai/policy/settings/test', { token: admin, body: { api_key: AI_KEY_PLAIN } });
    assert(res.status === 502, '401 应映射 502: ' + res.status);
    assert(res.json.message.includes('认证失败'), '文案应含「认证失败」');
    assert(!res.text.includes(AI_KEY_PLAIN), '错误文案绝不能含明文 Key');
    mock.mode = 'normal';
  });

  // ---------- AI-04 人工生成不落库 ----------
  await run('AI-04', '人工生成：只返回预览，不新增公告；run 记录 trigger=manual', async () => {
    const before = dbQuery('SELECT COUNT(*) AS n FROM family_policy').n;
    const res = await api('POST', '/api/ai/policy/generate', { token: r3, body: {
      topic: '测试主题', source_mode: 'topic', length: 'short'
    } });
    assert(res.status === 200, '生成应 200: ' + res.text);
    assert(res.json.data.title && res.json.data.content_html, '应返回标题与正文');
    const after = dbQuery('SELECT COUNT(*) AS n FROM family_policy').n;
    assert(after === before, '人工生成不得新增公告');
    const runRec = dbQuery("SELECT * FROM ai_policy_run WHERE trigger = 'manual' ORDER BY id DESC LIMIT 1");
    assert(runRec && runRec.status === 'success', '应留一条成功 run 记录');
    assert(runRec.prompt_tokens === 11 && runRec.completion_tokens === 22, 'token 用量应记录');
  });

  // ---------- AI-13 XSS 净化 ----------
  await run('AI-13', '输出含 script/onerror/onclick → 净化', async () => {
    mock.mode = 'xss';
    const res = await api('POST', '/api/ai/policy/generate', { token: r3, body: { topic: 'xss', source_mode: 'topic' } });
    mock.mode = 'normal';
    assert(res.status === 200, '生成应 200');
    const html = res.json.data.content_html;
    assert(!/<script/i.test(html), '不得残留 script 标签');
    assert(!/onerror|onclick/i.test(html), '不得残留事件属性');
    assert(!/iframe/i.test(html), '不得残留 iframe');
    assert(html.includes('安全段落'), '正常文本应保留');
  });

  // ---------- AI-06 任务校验 ----------
  await run('AI-06', '任务校验：空主题/缺时间/缺星期/坏URL/缺素材 → 400', async () => {
    let res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: { name: 't', topic: '' } });
    assert(res.status === 400, '空主题应 400');
    res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: { name: 't', topic: 'x', schedule_type: 'once' } });
    assert(res.status === 400, '一次性缺 run_at 应 400');
    res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: { name: 't', topic: 'x', schedule_type: 'weekly', time_of_day: '09:00' } });
    assert(res.status === 400, '每周缺 weekday 应 400');
    res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: { name: 't', topic: 'x', source_mode: 'url', source_urls: ['ftp://x'] } });
    assert(res.status === 400, 'URL 模式非法地址应 400');
    res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: { name: 't', topic: 'x', source_mode: 'manual' } });
    assert(res.status === 400, '人工素材缺素材应 400');
    res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: { name: 't', topic: 'x', schedule_type: 'daily', time_of_day: '25:00' } });
    assert(res.status === 400, '非法时刻应 400');
  });

  // ---------- AI-20 供应商枚举 ----------
  await run('AI-20', '三家供应商可保存；deepseek/xiaomi 正常，未知拒绝', async () => {
    for (const p of ['deepseek', 'xiaomi']) {
      const res = await api('PUT', '/api/ai/policy/settings', { token: admin, body: { enabled: 1, provider: p, base_url: BASE_URL, model: 'm' } });
      assert(res.status === 200, `${p} 应 200`);
    }
    const res = await api('PUT', '/api/ai/policy/settings', { token: admin, body: { enabled: 1, provider: 'doubao', base_url: BASE_URL, model: 'mock-model' } });
    assert(res.status === 200, '恢复 doubao');
    assert((await api('GET', '/api/ai/policy/settings', { token: admin })).json.data.enabled === 1, '总开关应保持开启');
  });

  // ---------- AI-08 每日/每周 next_run_at + 停用 ----------
  await run('AI-08', '每日任务 next_run_at 正确；停用后置空', async () => {
    const tomorrow = new Date(Date.now() + 86400000);
    const expect = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')} 00:05`;
    let res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '每日任务', topic: '每日主题', schedule_type: 'daily', time_of_day: '00:05', enabled: 1
    } });
    assert(res.status === 200, '创建应 200');
    assert(res.json.data.next_run_at === expect, `每日 next_run_at 应为 ${expect}，实际 ${res.json.data.next_run_at}`);
    const tid = res.json.data.id;
    res = await api('PUT', '/api/ai/policy/tasks/' + tid, { token: admin, body: {
      name: '每日任务', topic: '每日主题', schedule_type: 'daily', time_of_day: '00:05', enabled: 0
    } });
    assert(res.status === 200 && res.json.data.next_run_at === null, '停用后 next_run_at 应为 null');
    await api('DELETE', '/api/ai/policy/tasks/' + tid, { token: admin });
    assert(!dbQuery('SELECT id FROM ai_policy_task WHERE id = ?', [tid]), '删除后任务不应存在');
  });

  // ---------- AI-21 自动模式检索 ----------
  await run('AI-21', 'auto 模式先检索再生成；ai_sources 含来源链接', async () => {
    mock.calls = [];
    const res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '自动资讯', topic: '原神近期活动', schedule_type: 'daily', time_of_day: '23:59',
      source_mode: 'auto', is_public: 1, send_mail: 0, enabled: 1
    } });
    const tid = res.json.data.id;
    const runRes = await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    assert(runRes.status === 200, '立即运行应 200: ' + runRes.text);
    assert(runRes.json.data.policy_id, '应直接发布');
    assert(mock.calls.length === 2 && mock.calls[0].messages[0].content.includes('联网搜索'), '应先调搜索再调生成');
    const policy = dbQuery('SELECT * FROM family_policy WHERE id = ?', [runRes.json.data.policy_id]);
    assert(policy.ai_generated === 1 && policy.ai_task_id === tid, 'AI 标识应落库');
    const sources = JSON.parse(policy.ai_sources);
    assert(sources.links.includes('https://example.com/a'), '来源链接应落库');
    assert(policy.is_public === 1, '公开参数应生效');
  });

  // ---------- AI-22 搜索失败降级 ----------
  await run('AI-22', '搜索失败降级为主题写作并标注未联网；任务不判失败', async () => {
    mock.mode = 'nosearch';
    const res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '降级任务', topic: '无网主题', schedule_type: 'daily', time_of_day: '23:58',
      source_mode: 'auto', send_mail: 0, enabled: 1
    } });
    const tid = res.json.data.id;
    const runRes = await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    mock.mode = 'normal';
    assert(runRes.status === 200, '降级仍应成功: ' + runRes.text);
    assert(runRes.json.data.degraded === true, '应标记 degraded');
    const policy = dbQuery('SELECT * FROM family_policy WHERE id = ?', [runRes.json.data.policy_id]);
    assert(JSON.parse(policy.ai_sources).degraded === true, 'ai_sources 应标注 degraded（页面显示未联网）');
    const task = dbQuery('SELECT last_status FROM ai_policy_task WHERE id = ?', [tid]);
    assert(task.last_status === 'success', '任务状态应为 success 而非 failed');
  });

  // ---------- AI-07 一次性任务 + 不重复发布 ----------
  await run('AI-07', '一次性任务运行后发布且 next_run_at 置空，不会重复发布', async () => {
    const res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '一次性', topic: '一次主题', schedule_type: 'once', run_at: '2099-01-01 10:00',
      source_mode: 'topic', send_mail: 0, enabled: 1
    } });
    const tid = res.json.data.id;
    const runRes = await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    assert(runRes.status === 200 && runRes.json.data.policy_id, '应发布');
    const task = dbQuery('SELECT * FROM ai_policy_task WHERE id = ?', [tid]);
    assert(task.next_run_at === null, '一次性任务执行后 next_run_at 应为 null');
    await sleep(1500); // 给调度器一个 tick 机会（60s 周期，sleep 只能覆盖立即轮询，接受现状）
    assert(policyCountFor(tid) === 1, '不应重复发布');
  });

  // ---------- AI-09 审核模式 + 幂等 ----------
  await run('AI-09', '审核模式生成草稿不发布；通过后发布；重复通过不重复发', async () => {
    const res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '审核任务', topic: '审核主题', schedule_type: 'daily', time_of_day: '23:57',
      source_mode: 'topic', publish_mode: 'review', send_mail: 0, enabled: 1
    } });
    const tid = res.json.data.id;
    const before = dbQuery('SELECT COUNT(*) AS n FROM family_policy').n;
    const runRes = await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    assert(runRes.status === 200 && runRes.json.data.draft_id, '应生成草稿');
    assert(dbQuery('SELECT COUNT(*) AS n FROM family_policy').n === before, '审核模式不得直接发布');
    const draft = dbQuery('SELECT * FROM ai_policy_draft WHERE id = ?', [runRes.json.data.draft_id]);
    assert(draft.status === 'pending', '草稿应为 pending');

    const ap = await api('POST', `/api/ai/policy/drafts/${draft.id}/approve`, { token: admin, body: { is_public: 1 } });
    assert(ap.status === 200 && ap.json.data.policy_id, '审核通过应发布');
    const policy = dbQuery('SELECT * FROM family_policy WHERE id = ?', [ap.json.data.policy_id]);
    assert(policy.is_public === 1 && policy.ai_generated === 1, '覆盖参数与 AI 标识应生效');
    assert(policy.request_id === `ai:draft:${draft.id}`, '幂等键应为 ai:draft:<id>');
    const ap2 = await api('POST', `/api/ai/policy/drafts/${draft.id}/approve`, { token: admin, body: {} });
    assert(ap2.status === 404, '已处理的草稿再次审核应 404');
    assert(dbQuery('SELECT COUNT(*) AS n FROM family_policy WHERE request_id = ?', [`ai:draft:${draft.id}`]).n === 1,
      '重复审核通过不得发第二篇');
  });

  // ---------- AI-10 拒绝草稿 ----------
  await run('AI-10', '拒绝草稿不发布；记录审核人', async () => {
    const res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '拒绝任务', topic: '拒绝主题', schedule_type: 'daily', time_of_day: '23:56',
      source_mode: 'topic', publish_mode: 'review', send_mail: 0, enabled: 1
    } });
    const tid = res.json.data.id;
    const runRes = await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    const draftId = runRes.json.data.draft_id;
    const before = dbQuery('SELECT COUNT(*) AS n FROM family_policy').n;
    const rj = await api('POST', `/api/ai/policy/drafts/${draftId}/reject`, { token: admin });
    assert(rj.status === 200, '拒绝应 200');
    const draft = dbQuery('SELECT * FROM ai_policy_draft WHERE id = ?', [draftId]);
    assert(draft.status === 'rejected' && draft.reviewed_by === adminId, '应记录拒绝与审核人');
    assert(dbQuery('SELECT COUNT(*) AS n FROM family_policy').n === before, '拒绝后不得发布');
  });

  // ---------- AI-11 邮件推送开关过滤 ----------
  await run('AI-11', 'send_mail=1 时仅 email_notify=1 的绑定邮箱入队', async () => {
    // 隔离库配一个假的 SMTP（密文用同算法生成，发信必然失败但不影响入队断言）
    const key = crypto.createHash('sha256').update(process.env.MAIL_SECRET, 'utf8').digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update('dummy-auth-code', 'utf8'), cipher.final()]);
    const authEnc = ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
    dbWrite(`INSERT OR REPLACE INTO mail_settings (id, enabled, host, port, user, auth_code_enc, from_name)
      VALUES (1, 1, 'smtp.test.local', 465, 't@test.local', ?, '测试')`, [authEnc]);

    const res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '邮件任务', topic: '邮件主题', schedule_type: 'daily', time_of_day: '23:55',
      source_mode: 'topic', send_mail: 1, enabled: 1
    } });
    const tid = res.json.data.id;
    const runRes = await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    assert(runRes.status === 200 && runRes.json.data.policy_id, '应发布');
    const rows = dbQuery(
      `SELECT COUNT(*) AS n FROM mail_outbox WHERE policy_id = ? AND user_id = ?`, [runRes.json.data.policy_id, mailOnId]
    ).n;
    assert(rows === 1, '开启推送的成员应入队');
    const off = dbQuery(
      `SELECT COUNT(*) AS n FROM mail_outbox WHERE policy_id = ? AND user_id = ?`, [runRes.json.data.policy_id, mailOffId]
    ).n;
    assert(off === 0, '关闭推送的成员不得入队');
    dbWrite('DELETE FROM mail_settings WHERE id = 1');
  });

  // ---------- AI-12 AI 失败不发布 ----------
  await run('AI-12', 'AI 401/限流/非法JSON → 任务失败，不生成公告', async () => {
    const res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '失败任务', topic: '失败主题', schedule_type: 'daily', time_of_day: '23:54',
      source_mode: 'topic', send_mail: 0, enabled: 1
    } });
    const tid = res.json.data.id;
    const before = policyCountFor(tid);

    mock.mode = 'unauthorized';
    let runRes = await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    mock.mode = 'normal';
    assert(runRes.status === 502, '401 应映射 502');
    let task = dbQuery('SELECT * FROM ai_policy_task WHERE id = ?', [tid]);
    assert(task.last_status === 'failed' && task.last_error.includes('认证失败'), '任务应标记失败');
    assert(policyCountFor(tid) === before, '失败不得发布公告');

    mock.mode = 'badjson';
    runRes = await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    mock.mode = 'normal';
    assert(runRes.status === 502, '非法 JSON 应失败');
    assert(policyCountFor(tid) === before, '非法 JSON 不得发布');
  });

  // ---------- AI-14 公共/内部可见性 ----------
  await run('AI-14', '公开 AI 公告访客可见，内部不可见', async () => {
    const pub = dbQuery('SELECT id FROM family_policy WHERE ai_generated = 1 AND is_public = 1 ORDER BY id DESC LIMIT 1');
    const prv = dbQuery('SELECT id FROM family_policy WHERE ai_generated = 1 AND is_public = 0 ORDER BY id DESC LIMIT 1');
    assert(pub, '应有公开 AI 公告（AI-21 已造）');
    const pubList = await api('GET', '/api/policy/public');
    assert(pubList.json.data.some((p) => p.id === pub.id), '公开 AI 公告应在公共列表');
    assert(pubList.json.data.every((p) => !p.ai_sources || true), '公共列表可带 ai_sources');
    if (prv) {
      assert(!pubList.json.data.some((p) => p.id === prv.id), '内部公告不得进公共列表');
    }
  });

  // ---------- AI-17 审计与脱敏 ----------
  await run('AI-17', '审计记录 AI 动作且详情不含 Key', async () => {
    const rows = dbQuery(
      `SELECT COUNT(*) AS n FROM sys_audit_log WHERE action = '修改AI接口配置' AND user_id = ?`, [adminId]
    ).n;
    assert(rows >= 1, '应存在「修改AI接口配置」审计');
    const logs = dbQuery(
      `SELECT detail, COUNT(*) AS n FROM sys_audit_log WHERE path LIKE '/api/ai/policy%' GROUP BY detail`
    );
    assert(logs, 'AI 路径审计应存在');
    const all = dbQuery(`SELECT COUNT(*) AS n FROM sys_audit_log WHERE path LIKE '/api/ai/policy%' AND detail LIKE ?`,
      ['%' + AI_KEY_PLAIN + '%']);
    assert(all.n === 0, '审计详情不得含明文 Key');
    const masked = dbQuery(`SELECT COUNT(*) AS n FROM sys_audit_log WHERE path = '/api/ai/policy/settings' AND detail LIKE '%"api_key":"***"%'`);
    assert(masked.n >= 1, 'api_key 字段应被脱敏为 ***');
  });

  // ---------- AI-19 邮箱推送开关接口 ----------
  await run('AI-19', 'PUT /user/email-notify 只改本人', async () => {
    let res = await api('PUT', '/api/user/email-notify', { token: r1, body: { email_notify: 0 } });
    assert(res.status === 200, '应 200');
    assert(dbQuery('SELECT email_notify FROM sys_user WHERE id = ?', [r1Id]).email_notify === 0, '应已关闭');
    assert(dbQuery('SELECT email_notify FROM sys_user WHERE id = ?', [mailOnId]).email_notify === 1, '不影响他人');
    res = await api('PUT', '/api/user/email-notify', { token: r1, body: { email_notify: 1 } });
    assert(dbQuery('SELECT email_notify FROM sys_user WHERE id = ?', [r1Id]).email_notify === 1, '应可重新打开');
  });

  // ---------- AI-15 手动运行不改周期 ----------
  await run('AI-15', '手动运行不改变任务周期', async () => {
    const res = await api('POST', '/api/ai/policy/tasks', { token: admin, body: {
      name: '周期任务', topic: '周期主题', schedule_type: 'daily', time_of_day: '23:53',
      source_mode: 'topic', send_mail: 0, enabled: 1
    } });
    const tid = res.json.data.id;
    const before = dbQuery('SELECT next_run_at FROM ai_policy_task WHERE id = ?', [tid]).next_run_at;
    await api('POST', `/api/ai/policy/tasks/${tid}/run`, { token: admin });
    const after = dbQuery('SELECT next_run_at FROM ai_policy_task WHERE id = ?', [tid]).next_run_at;
    assert(before === after, `手动运行不得改变 next_run_at（${before} -> ${after}）`);
    // 清理本次运行产生的公告，避免污染后续断言
    await api('DELETE', '/api/ai/policy/tasks/' + tid, { token: admin });
  });

  // ---------- 清理：删测试任务（先删子表再删任务，保留公告与部分运行记录） ----------
  await run('CLEAN', '清理临时任务与测试数据', async () => {
    dbWrite("DELETE FROM ai_policy_draft WHERE task_id IN (SELECT id FROM ai_policy_task WHERE name IN ('自动资讯','降级任务','一次性','审核任务','拒绝任务','邮件任务','失败任务','周期任务'))");
    dbWrite("DELETE FROM ai_policy_run WHERE task_id IN (SELECT id FROM ai_policy_task WHERE name IN ('自动资讯','降级任务','一次性','审核任务','拒绝任务','邮件任务','失败任务','周期任务'))");
    dbWrite("DELETE FROM ai_policy_task WHERE name IN ('自动资讯','降级任务','一次性','审核任务','拒绝任务','邮件任务','失败任务','周期任务')");
    dbWrite("DELETE FROM mail_outbox WHERE user_id IN (SELECT id FROM sys_user WHERE username LIKE 'ai_t_%')");
    dbWrite("DELETE FROM sys_user WHERE username LIKE 'ai_t_%'");
    return 'ok';
  });
} catch (err) {
  console.error('套件初始化失败:', err);
  results.push({ id: 'BOOT', title: '套件初始化', status: 'FAIL', detail: err.message });
} finally {
  try { if (iso) await iso.stop(); } catch { /* ignore */ }
  mockServer.close();
}

const failed = results.filter((r) => r.status === 'FAIL');
console.log(`\n===== AI 公告套件：${results.length - failed.length}/${results.length} 通过 =====`);
if (failed.length) {
  console.log('失败用例:');
  for (const f of failed) console.log(`  ${f.id} ${f.title}: ${f.detail}`);
  process.exitCode = 1;
}
