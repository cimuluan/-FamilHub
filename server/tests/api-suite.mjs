/**
 * FamilyHub 后端接口自动化测试套件（DEF-21 入库版）
 * 运行：npm run test:api
 * 由 lib/isolated-server.mjs 自动准备「生产库只读快照」的隔离实例（默认 8799），
 * 不写生产库、不写生产云盘、不打印密钥；路径不依赖 C:\Temp 或个人 Temp。
 */
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { startIsolated } from './lib/isolated-server.mjs';

const iso = await startIsolated({ suite: 'api' });
const BASE = iso.base;
const ROOT = iso.runtimeDir;
const DB_PATH = path.join(ROOT, 'data', 'familyhub.db');
const OUT = path.join(ROOT, 'api-results.json');

// 环境适配：生产快照的 admin 口令与测试基线口令不同。
// 只在「隔离库副本」内重置为已知测试口令，生产库零写入；不打印哈希。
{
  const db = new Database(DB_PATH);
  const row = db.prepare("SELECT password FROM sys_user WHERE phone = 'admin'").get();
  if (!row || !bcrypt.compareSync('Family@2026', row.password)) {
    db.prepare("UPDATE sys_user SET password = ? WHERE phone = 'admin'")
      .run(bcrypt.hashSync('Family@2026', 10));
    console.log('  [setup] 隔离库副本内重置管理员测试口令（生产库零写入）');
  }
  db.close();
}

const results = [];
const tokens = {};
const users = {};
const ids = {};

let currentCase = null;

function must(cond, expected, actual) {
  if (!cond) throw new Error(`期望：${expected}；实际：${actual}`);
}

async function api(method, p, opt = {}) {
  const headers = { ...(opt.headers || {}) };
  if (opt.token) headers.Authorization = `Bearer ${opt.token}`;
  let body;
  if (opt.form) body = opt.form;
  else if (opt.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opt.body);
  }
  const res = await fetch(BASE + p, { method, headers, body, redirect: 'manual' });
  const ct = res.headers.get('content-type') || '';
  let json = null; let text = null; let buf = null;
  if (opt.binary) {
    buf = Buffer.from(await res.arrayBuffer());
  } else if (ct.includes('application/json')) {
    try { json = await res.json(); } catch { json = null; }
  } else {
    text = await res.text();
  }
  return { status: res.status, json, text, buf, headers: res.headers, ct };
}

function formData(field, buf, filename, type = 'application/octet-stream', extra = {}) {
  const fd = new FormData();
  fd.append(field, new Blob([buf], { type }), filename);
  for (const [k, v] of Object.entries(extra)) fd.append(k, String(v));
  return fd;
}

async function run(id, module, title, opts, fn) {
  currentCase = id;
  const t0 = Date.now();
  const meta = {
    id, module, title,
    pre: opts.pre || '',
    steps: opts.steps || '',
    expected: opts.expected || '',
    severity: opts.severity || '中'
  };
  try {
    const actual = await fn();
    results.push({ ...meta, actual: actual || '符合预期', status: '通过', ms: Date.now() - t0 });
    console.log(`  PASS ${id} ${title}`);
  } catch (e) {
    results.push({ ...meta, actual: e.message, status: '失败', ms: Date.now() - t0 });
    console.log(`  FAIL ${id} ${title} -> ${e.message}`);
  }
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

async function login(phone, password = 'Test@1234') {
  const r = await api('POST', '/api/auth/login', { body: { phone, password } });
  if (r.status !== 200 || r.json?.code !== 0) throw new Error(`${phone} 登录失败: ${r.status} ${r.json?.message || r.text}`);
  return r.json.data.token;
}

async function registerUser(username, phone, password = 'Test@1234') {
  let r = await api('POST', '/api/auth/register', { body: { username, phone, password } });
  if (r.status === 409) {
    r = await api('POST', '/api/auth/login', { body: { phone, password } });
  }
  if (r.status !== 200 || r.json?.code !== 0) throw new Error(`注册 ${username} 失败: ${r.status} ${r.json?.message || r.text}`);
  return { token: r.json.data.token, id: r.json.data.user.id };
}

async function setup() {
  console.log('\n== 0. 测试账号准备 ==');
  const adminLogin = await api('POST', '/api/auth/login', { body: { phone: 'admin', password: 'Family@2026' } });
  if (adminLogin.status !== 200) throw new Error('管理员登录失败，测试中止');
  tokens.admin = adminLogin.json.data.token;
  users.admin = adminLogin.json.data.user;

  const specs = [
    ['parent', '家长测试', '19900000001', 3],
    ['childA', '成年孩子', '19900000002', 2],
    ['childB', '未成年孩子', '19900000003', 2],
    ['normal', '普通成员', '19900000004', 1],
    ['disabled', '停用账号', '19900000005', 1],
    ['srvadmin', '服务器管理员', '19900000006', 3],
    ['auditor', '审核员账号', '19900000007', 1]
  ];
  for (const [key, username, phone, role] of specs) {
    const u = await registerUser(username, phone);
    users[key] = { ...u, phone, role };
    tokens[key] = u.token;
  }
  // 角色/生日/第二身份
  for (const key of ['parent', 'childA', 'childB', 'normal', 'disabled', 'srvadmin', 'auditor']) {
    if (users[key].role !== 1) {
      await api('PUT', `/api/user/${users[key].id}/role`, { token: tokens.admin, body: { role: users[key].role } });
    }
  }
  await api('PUT', `/api/user/${users.childA.id}/birthday`, { token: tokens.admin, body: { birthday: '2000-05-01' } });
  await api('PUT', `/api/user/${users.srvadmin.id}/second-identity`, { token: tokens.admin, body: { identity: 2 } });
  await api('PUT', `/api/user/${users.auditor.id}/second-identity`, { token: tokens.admin, body: { identity: 1 } });
  await api('PUT', `/api/user/${users.disabled.id}/status`, { token: tokens.admin, body: { status: 0 } });

  // 刷新 token 对应的最新用户信息
  for (const key of Object.keys(users)) {
    if (key === 'admin') continue;
    const r = await api('GET', '/api/auth/me', { token: tokens[key] });
    if (r.status === 200) users[key].me = r.json.data;
  }

  console.log(`  账号就绪: ${Object.keys(users).join(', ')}`);
}

// ============ 1. 认证 ============
async function testAuth() {
  console.log('\n== 1. 认证与会话 ==');
  await run('ENV-01', '环境', '服务健康检查', { pre: '测试实例已启动', steps: 'GET /api/health', expected: 'HTTP 200，status=ok' }, async () => {
    const r = await api('GET', '/api/health');
    must(r.status === 200 && r.json?.status === 'ok', 'HTTP 200 且 status=ok', `${r.status} ${r.text}`);
    return 'HTTP 200，status=ok';
  });

  await run('AUTH-01', '认证', '管理员正确凭证登录', { pre: 'admin/Family@2026', steps: 'POST /api/auth/login', expected: '返回token与用户信息' }, async () => {
    const r = await api('POST', '/api/auth/login', { body: { phone: 'admin', password: 'Family@2026' } });
    must(r.status === 200 && r.json.code === 0 && r.json.data.token, '登录成功并返回token', `${r.status} ${r.json?.message || r.text}`);
    return '登录成功，token 长度 ' + r.json.data.token.length;
  });

  await run('AUTH-02', '认证', '密码错误登录', { pre: 'admin账号', steps: '使用错误密码登录', expected: 'HTTP 401' }, async () => {
    const r = await api('POST', '/api/auth/login', { body: { phone: 'admin', password: 'WrongPass123' } });
    must(r.status === 401 && r.json?.code === 401, 'HTTP 401 密码错误', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 401 密码错误';
  });

  await run('AUTH-03', '认证', '不存在的账号登录', { pre: '无', steps: '使用不存在的手机号登录', expected: '统一返回401，不暴露账号是否存在', severity: '低' }, async () => {
    const r = await api('POST', '/api/auth/login', { body: { phone: '18888888888', password: 'Whatever1' } });
    must(r.status === 401, 'HTTP 401 统一提示', `HTTP ${r.status}：${r.json?.message || r.text}`);
    return 'HTTP 401';
  });

  await run('AUTH-04', '认证', '登录缺少参数', { pre: '无', steps: 'POST /api/auth/login {}', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/auth/login', { body: {} });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('AUTH-05', '认证', '无token访问受保护接口', { pre: '无', steps: 'GET /api/auth/me 不带token', expected: 'HTTP 401' }, async () => {
    const r = await api('GET', '/api/auth/me');
    must(r.status === 401, 'HTTP 401', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 401';
  });

  await run('AUTH-06', '认证', '伪造随机token', { pre: '无', steps: '携带 Bearer fake-token 访问 /me', expected: 'HTTP 401' }, async () => {
    const r = await api('GET', '/api/auth/me', { token: 'fake.token.value' });
    must(r.status === 401, 'HTTP 401', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 401';
  });

  await run('AUTH-07', '认证', '错误签名JWT', { pre: '无', steps: '用错误密钥签发token后访问', expected: 'HTTP 401' }, async () => {
    const bad = jwt.sign({ id: 1, phone: 'admin', role: 4 }, 'wrong-secret', { expiresIn: '1h' });
    const r = await api('GET', '/api/auth/me', { token: bad });
    must(r.status === 401, 'HTTP 401', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 401';
  });

  await run('AUTH-08', '认证', '当前用户信息不含密码', { pre: '已登录', steps: 'GET /api/auth/me', expected: '不返回password字段' }, async () => {
    const r = await api('GET', '/api/auth/me', { token: tokens.admin });
    must(r.status === 200 && r.json.data && !('password' in r.json.data), '不包含password字段', JSON.stringify(Object.keys(r.json.data || {})));
    return '字段列表：' + Object.keys(r.json.data).join(',');
  });

  await run('AUTH-09', '认证', '禁用账号登录', { pre: '账号status=0', steps: '禁用账号尝试登录', expected: 'HTTP 403 账号已禁用' }, async () => {
    const r = await api('POST', '/api/auth/login', { body: { phone: users.disabled.phone, password: 'Test@1234' } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403 账号已被禁用';
  });

  await run('AUTH-10', '认证', '账号禁用后旧token失效', { pre: '禁用前已登录', steps: '用禁用前token访问 /me', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/auth/me', { token: tokens.disabled });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403 账号已被禁用';
  });

  await run('AUTH-11', '认证', '重复手机号注册', { pre: '手机号已存在', steps: '用已存在手机号注册', expected: 'HTTP 409' }, async () => {
    const r = await api('POST', '/api/auth/register', { body: { username: '重复测试', phone: users.parent.phone, password: 'Test@1234' } });
    must(r.status === 409, 'HTTP 409 已注册', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 409';
  });

  await run('AUTH-12', '认证', '注册缺少必填字段', { pre: '无', steps: '提交缺少password的注册', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/auth/register', { body: { username: '缺字段', phone: '19900000099' } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('AUTH-13', '认证', '注册手机号格式校验', { pre: '无', steps: '使用非法手机号 abc 注册', expected: 'HTTP 400 手机号格式错误', severity: '中' }, async () => {
    const r = await api('POST', '/api/auth/register', { body: { username: '非法手机号', phone: 'abc', password: 'Test@1234' } });
    must(r.status === 400, 'HTTP 400 手机号格式错误', `HTTP ${r.status}：${r.json?.message || r.text}`);
    return 'HTTP ' + r.status;
  });

  await run('AUTH-14', '认证', '注册密码强度校验', { pre: '无', steps: '使用密码 123 注册', expected: 'HTTP 400 密码强度不足', severity: '中' }, async () => {
    const r = await api('POST', '/api/auth/register', { body: { username: '弱密码', phone: '19900000098', password: '123' } });
    must(r.status === 400, 'HTTP 400 密码强度不足', `HTTP ${r.status}：${r.json?.message || r.text}`);
    return 'HTTP ' + r.status;
  });

  await run('AUTH-15', '认证', '修改密码旧密码错误', { pre: '已登录', steps: 'POST /change-password 旧密码错误', expected: 'HTTP 401' }, async () => {
    const r = await api('POST', '/api/auth/change-password', { token: tokens.normal, body: { oldPassword: 'Wrong123', newPassword: 'NewPass123' } });
    must(r.status === 401, 'HTTP 401 旧密码错误', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 401';
  });

  await run('AUTH-16', '认证', '修改密码成功并用新密码登录', { pre: '已登录', steps: '修改密码后重新登录', expected: '修改成功且新密码可登录' }, async () => {
    const r = await api('POST', '/api/auth/change-password', { token: tokens.normal, body: { oldPassword: 'Test@1234', newPassword: 'NewPass123' } });
    must(r.status === 200 && r.json.code === 0, '修改成功', `${r.status} ${r.json?.message || r.text}`);
    const l = await api('POST', '/api/auth/login', { body: { phone: users.normal.phone, password: 'NewPass123' } });
    must(l.status === 200, '新密码登录成功', `${l.status} ${l.json?.message || l.text}`);
    tokens.normal = l.json.data.token;
    return '修改成功，新密码登录成功';
  });

  await run('AUTH-17', '认证', '头像上传非法扩展名', { pre: '已登录', steps: '上传 exe 文件作为头像', expected: 'HTTP 400 拒绝' }, async () => {
    const fd = formData('avatar', Buffer.from('MZ fake'), 'virus.exe', 'application/octet-stream');
    const r = await api('POST', '/api/auth/avatar', { token: tokens.childA, form: fd });
    must(r.status === 400, 'HTTP 400 请选择头像图片', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('AUTH-18', '认证', '头像上传合法图片', { pre: '已登录', steps: '上传 1x1 PNG', expected: 'HTTP 200 返回头像URL' }, async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const fd = formData('avatar', png, 'avatar.png', 'image/png');
    const r = await api('POST', '/api/auth/avatar', { token: tokens.childA, form: fd });
    must(r.status === 200 && r.json.data?.avatar, '200 且返回avatar', `${r.status} ${r.json?.message || r.text}`);
    return '上传成功：' + r.json.data.avatar;
  });

  await run('AUTH-19', '认证', '设置生日非法日期', { pre: '使用未设置生日的账号', steps: '提交 2020-02-30', expected: 'HTTP 400 日期无效' }, async () => {
    const r = await api('POST', '/api/auth/set-birthday', { token: tokens.childB, body: { birthday: '2020-02-30' } });
    must(r.status === 400, 'HTTP 400 日期无效', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('AUTH-20', '认证', '关闭注册开关后注册被拒', { pre: '管理员已登录', steps: '关闭 allow_register 后注册新账号，再恢复', expected: 'HTTP 403 系统已关闭注册' }, async () => {
    await api('PUT', '/api/config', { token: tokens.admin, body: { configs: { allow_register: '0' } } });
    let r;
    try {
      r = await api('POST', '/api/auth/register', { body: { username: '关闭注册测试', phone: '19900000090', password: 'Test@1234' } });
    } finally {
      await api('PUT', '/api/config', { token: tokens.admin, body: { configs: { allow_register: '1' } } });
    }
    must(r.status === 403, 'HTTP 403 系统已关闭注册', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403，开关已恢复';
  });

  await run('AUTH-21', '认证', '登录失败限流', { pre: '无', steps: '连续10次错误密码登录', expected: '应触发限流（HTTP 429）', severity: '中' }, async () => {
    const statuses = [];
    for (let i = 0; i < 10; i++) {
      const r = await api('POST', '/api/auth/login', { body: { phone: 'admin', password: `Wrong${i}` } });
      statuses.push(r.status);
    }
    must(statuses.includes(429), '出现 429 限流', '10次均返回 ' + [...new Set(statuses)].join('/'));
    return statuses.join(',');
  });
}

// ============ 2. 权限矩阵 ============
async function testRBAC() {
  console.log('\n== 2. 权限矩阵 ==');
  const proxy = (name, method, p, token, expected, body) => async () => {
    const r = await api(method, p, { token, body });
    must(r.status === expected, `HTTP ${expected}`, `HTTP ${r.status}：${r.json?.message || r.text}`);
    return `HTTP ${r.status}`;
  };

  await run('RBAC-01', '权限', '未登录访问公告列表', { pre: '无token', steps: 'GET /api/policy', expected: 'HTTP 401' }, proxy('x', 'GET', '/api/policy', null, 401));
  await run('RBAC-02', '权限', '普通账号访问用户管理', { pre: 'role=1', steps: 'GET /api/user', expected: 'HTTP 403' }, proxy('x', 'GET', '/api/user', tokens.normal, 403));
  await run('RBAC-03', '权限', '孩子账号发布公告', { pre: 'role=2', steps: 'POST /api/policy', expected: 'HTTP 403' }, proxy('x', 'POST', '/api/policy', tokens.childA, 403, { title: '越权', content: 'test' }));
  await run('RBAC-04', '权限', '孩子账号查看家庭记账', { pre: 'role=2', steps: 'GET /api/accounting', expected: 'HTTP 403' }, proxy('x', 'GET', '/api/accounting', tokens.childA, 403));
  await run('RBAC-05', '权限', '家长账号查看操作日志', { pre: 'role=3', steps: 'GET /api/audit', expected: 'HTTP 403' }, proxy('x', 'GET', '/api/audit', tokens.parent, 403));
  await run('RBAC-06', '权限', '家长账号访问系统配置', { pre: 'role=3 无第二身份', steps: 'GET /api/config', expected: 'HTTP 403' }, proxy('x', 'GET', '/api/config', tokens.parent, 403));
  await run('RBAC-07', '权限', '超管访问系统配置', { pre: 'role=4', steps: 'GET /api/config', expected: 'HTTP 200' }, proxy('x', 'GET', '/api/config', tokens.admin, 200));
  await run('RBAC-08', '权限', '普通账号访问家庭云盘', { pre: 'role=1', steps: 'GET /api/cloud/family', expected: 'HTTP 403' }, proxy('x', 'GET', '/api/cloud/family', tokens.normal, 403));
  await run('RBAC-09', '权限', '服务器管理员访问系统配置', { pre: 'role=3 + is_server_admin=1', steps: 'GET /api/config', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', '/api/config', { token: tokens.srvadmin });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });
  await run('RBAC-10', '权限', '服务器管理员无视频审核权', { pre: 'is_server_admin=1', steps: 'GET /api/media/share-audit', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/media/share-audit', { token: tokens.srvadmin });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });
  await run('RBAC-11', '权限', '审核员可访问视频审核列表', { pre: 'is_auditor=1', steps: 'GET /api/media/share-audit', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', '/api/media/share-audit', { token: tokens.auditor });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });
}

// ============ 3. 公告 ============
async function testPolicy() {
  console.log('\n== 3. 家庭公告 ==');
  await run('POL-01', '公告', '缺少标题发布公告', { pre: 'role=3', steps: 'POST /api/policy 仅content', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/policy', { token: tokens.parent, body: { content: '无标题' } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('POL-02', '公告', '发布公开公告', { pre: 'role=3', steps: 'POST /api/policy is_public=1', expected: '返回公告ID' }, async () => {
    const r = await api('POST', '/api/policy', { token: tokens.parent, body: { title: '测试公开公告', content: '<p>公开内容</p>', is_public: 1, is_top: 0 } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.publicPolicy = r.json.data.id;
    return 'id=' + r.json.data.id;
  });

  await run('POL-03', '公告', '发布内部公告', { pre: 'role=3', steps: 'POST /api/policy is_public=0', expected: '返回公告ID' }, async () => {
    const r = await api('POST', '/api/policy', { token: tokens.parent, body: { title: '测试内部公告', content: '<p>内部内容</p>', is_public: 0 } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.privatePolicy = r.json.data.id;
    return 'id=' + r.json.data.id;
  });

  await run('POL-04', '公告', '普通账号列表隐藏内部公告', { pre: 'role=1', steps: 'GET /api/policy', expected: '列表不含 is_public=0 的公告' }, async () => {
    const r = await api('GET', '/api/policy?page=1&pageSize=50', { token: tokens.normal });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    const hasPrivate = r.json.data.list.some((p) => p.id === ids.privatePolicy);
    must(!hasPrivate, '列表不含内部公告', '列表包含内部公告 id=' + ids.privatePolicy);
    return `共 ${r.json.data.total} 条，均公开`;
  });

  await run('POL-05', '公告', '普通账号查看内部公告详情', { pre: 'role=1', steps: 'GET /api/policy/:id（内部）', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', `/api/policy/${ids.privatePolicy}`, { token: tokens.normal });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('POL-06', '公告', '公告关键词SQL注入探测', { pre: 'role=3', steps: "keyword=' OR 1=1 --", expected: '按普通关键词处理，不返回全部数据' }, async () => {
    const r = await api('GET', `/api/policy?keyword=${encodeURIComponent("' OR 1=1 --")}&pageSize=50`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    must(r.json.data.total === 0, '匹配数为 0', '匹配数 ' + r.json.data.total);
    return '查询正常，匹配 0 条';
  });

  await run('POL-07', '公告', '非法分页参数', { pre: 'role=3', steps: 'GET /api/policy?page=abc&pageSize=-1', expected: 'HTTP 400 参数校验失败', severity: '中' }, async () => {
    const r = await api('GET', '/api/policy?page=abc&pageSize=-1', { token: tokens.parent });
    must(r.status === 400, 'HTTP 400', `HTTP ${r.status}：${r.json?.message || r.text}`);
    return 'HTTP ' + r.status;
  });

  await run('POL-08', '公告', '公开公告接口免登录', { pre: '无token', steps: 'GET /api/policy/public', expected: 'HTTP 200 且仅公开公告' }, async () => {
    const r = await api('GET', '/api/policy/public');
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    must(r.json.data.every((p) => p.is_public === 1), '仅返回公开公告', '存在非公开数据');
    return `返回 ${r.json.data.length} 条公开公告`;
  });

  await run('POL-09', '公告', '修改公告', { pre: 'role=3', steps: 'PUT /api/policy/:id', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/policy/${ids.publicPolicy}`, { token: tokens.parent, body: { title: '测试公开公告-已修改' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('POL-10', '公告', '删除不存在公告', { pre: 'role=3', steps: 'DELETE /api/policy/999999', expected: 'HTTP 404' }, async () => {
    const r = await api('DELETE', '/api/policy/999999', { token: tokens.parent });
    must(r.status === 404, 'HTTP 404', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 404';
  });

  await run('POL-11', '公告', '删除公告', { pre: 'role=3', steps: 'DELETE /api/policy/:id', expected: 'HTTP 200' }, async () => {
    const r = await api('DELETE', `/api/policy/${ids.publicPolicy}`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('POL-12', '公告', '公告正文危险标签过滤', { pre: 'role=3 富文本正文', steps: '发布含<script>/onerror 的公告并读取详情', expected: 'script/onerror 被过滤或转义', severity: '高' }, async () => {
    const payload = '<p>正文</p><img src=x onerror=alert(1)><script>alert(2)</script>';
    const c = await api('POST', '/api/policy', { token: tokens.parent, body: { title: 'XSS检测', content: payload, is_public: 1 } });
    const pid = c.json.data.id;
    const d = await api('GET', `/api/policy/${pid}`, { token: tokens.parent });
    const content = d.json.data.content;
    await api('DELETE', `/api/policy/${pid}`, { token: tokens.parent });
    must(!/<script/i.test(content) && !/onerror\s*=/i.test(content), '危险标签被过滤', '正文原样返回：' + content);
    return '危险标签已过滤';
  });
}

// ============ 4. 任务 ============
async function testTask() {
  console.log('\n== 4. 任务中心 ==');
  await run('TSK-01', '任务', '孩子账号发布任务', { pre: 'role=2', steps: 'POST /api/task', expected: 'HTTP 403' }, async () => {
    const r = await api('POST', '/api/task', { token: tokens.childA, body: { title: '越权任务' } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('TSK-02', '任务', '家长发布任务', { pre: 'role=3', steps: 'POST /api/task', expected: '返回任务ID' }, async () => {
    const r = await api('POST', '/api/task', { token: tokens.parent, body: { title: '测试任务-流程', description: '自动化测试', type: 1, deadline: '2026-12-31 23:59:59' } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.task = r.json.data.id;
    return 'id=' + ids.task;
  });

  await run('TSK-03', '任务', '孩子领取任务', { pre: '任务status=0', steps: 'PUT /api/task/:id/claim', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/task/${ids.task}/claim`, { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('TSK-04', '任务', '重复领取已被领取任务', { pre: '任务status=1', steps: '另一账号再领取', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/task/${ids.task}/claim`, { token: tokens.childB });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('TSK-05', '任务', '非领取人提交完成报告', { pre: '任务被childA领取', steps: 'childB提交', expected: 'HTTP 403' }, async () => {
    const r = await api('PUT', `/api/task/${ids.task}/submit`, { token: tokens.childB, body: { finish_desc: '不是我的任务' } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('TSK-06', '任务', '领取人提交完成报告', { pre: 'status=1', steps: 'PUT /submit', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/task/${ids.task}/submit`, { token: tokens.childA, body: { finish_desc: '已完成' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('TSK-07', '任务', '审核传入非法状态', { pre: 'role=3', steps: 'PUT /audit status=9', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/task/${ids.task}/audit`, { token: tokens.parent, body: { status: 9 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('TSK-08', '任务', '审核通过任务', { pre: 'status=2', steps: 'PUT /audit status=3', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/task/${ids.task}/audit`, { token: tokens.parent, body: { status: 3, audit_remark: '通过' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('TSK-09', '任务', '重复审核已完成任务', { pre: 'status=3', steps: '再次审核', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/task/${ids.task}/audit`, { token: tokens.parent, body: { status: 3 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('TSK-10', '任务', '并发领取同一任务', { pre: '新建任务status=0', steps: '两个孩子同时claim', expected: '仅一个成功，另一个HTTP 400', severity: '中' }, async () => {
    const c = await api('POST', '/api/task', { token: tokens.parent, body: { title: '并发领取测试' } });
    const tid = c.json.data.id;
    const [a, b] = await Promise.all([
      api('PUT', `/api/task/${tid}/claim`, { token: tokens.childA }),
      api('PUT', `/api/task/${tid}/claim`, { token: tokens.childB })
    ]);
    const codes = [a.status, b.status].sort();
    must(codes[0] === 200 && codes[1] === 400, '一成一败(200/400)', codes.join('/'));
    await api('DELETE', `/api/task/${tid}`, { token: tokens.parent });
    return codes.join('/');
  });

  await run('TSK-11', '任务', '删除任务', { pre: 'role=3', steps: 'DELETE /api/task/:id', expected: 'HTTP 200' }, async () => {
    const r = await api('DELETE', `/api/task/${ids.task}`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });
}

// ============ 5. 采购 ============
async function testPurchase() {
  console.log('\n== 5. 购买征集 ==');
  await run('PUR-01', '采购', '普通账号提交采购申请', { pre: 'role=1', steps: 'POST /api/purchase', expected: 'HTTP 403' }, async () => {
    const r = await api('POST', '/api/purchase', { token: tokens.normal, body: { goods_name: '越权商品', price: 10 } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('PUR-02', '采购', '缺少价格提交申请', { pre: 'role=2', steps: 'POST 不传price', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/purchase', { token: tokens.childA, body: { goods_name: '缺价格' } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('PUR-03', '采购', '正常提交采购申请', { pre: 'role=2', steps: 'POST /api/purchase', expected: '返回申请ID' }, async () => {
    const r = await api('POST', '/api/purchase', { token: tokens.childA, body: { goods_name: '测试商品', category: '日用品', price: 99.5, quantity: 2, reason: '测试' } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.purchase = r.json.data.id;
    return 'id=' + ids.purchase;
  });

  await run('PUR-04', '采购', '提交负数价格', { pre: 'role=2', steps: 'price=-100', expected: 'HTTP 400 价格非法', severity: '中' }, async () => {
    const r = await api('POST', '/api/purchase', { token: tokens.childA, body: { goods_name: '负价格', price: -100 } });
    must(r.status === 400, 'HTTP 400', `HTTP ${r.status}：${r.json?.message || r.text}`);
    return 'HTTP ' + r.status;
  });

  await run('PUR-05', '采购', '提交数量为0', { pre: 'role=2', steps: 'quantity=0', expected: 'HTTP 400 数量非法', severity: '中' }, async () => {
    const r = await api('POST', '/api/purchase', { token: tokens.childA, body: { goods_name: '零数量', price: 10, quantity: 0 } });
    must(r.status === 400, 'HTTP 400', `HTTP ${r.status}：${r.json?.message || r.text}`);
    return 'HTTP ' + r.status;
  });

  await run('PUR-06', '采购', '审核非法状态', { pre: 'role=3', steps: 'PUT /audit status=9', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/purchase/${ids.purchase}/audit`, { token: tokens.parent, body: { status: 9 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('PUR-07', '采购', '审核通过采购申请', { pre: 'status=0', steps: 'PUT /audit status=1', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/purchase/${ids.purchase}/audit`, { token: tokens.parent, body: { status: 1, audit_remark: '同意' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('PUR-08', '采购', '标记已购买', { pre: 'status=1', steps: 'PUT /purchased', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/purchase/${ids.purchase}/purchased`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('PUR-09', '采购', '非申请人取消申请', { pre: 'role=2 另一个账号', steps: 'childB取消childA申请', expected: 'HTTP 403' }, async () => {
    const c = await api('POST', '/api/purchase', { token: tokens.childA, body: { goods_name: '取消测试', price: 1 } });
    ids.purchase2 = c.json.data.id;
    const r = await api('PUT', `/api/purchase/${ids.purchase2}/cancel`, { token: tokens.childB });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('PUR-10', '采购', '申请人取消待审核申请', { pre: 'status=0', steps: '本人PUT /cancel', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/purchase/${ids.purchase2}/cancel`, { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('PUR-11', '采购', '删除待审核申请', { pre: '新建status=0申请', steps: 'DELETE /api/purchase/:id', expected: 'HTTP 400 仅拒绝/取消可删' }, async () => {
    const c = await api('POST', '/api/purchase', { token: tokens.childA, body: { goods_name: '删除测试', price: 2 } });
    const r = await api('DELETE', `/api/purchase/${c.json.data.id}`, { token: tokens.childA });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    await api('PUT', `/api/purchase/${c.json.data.id}/cancel`, { token: tokens.childA });
    await api('DELETE', `/api/purchase/${c.json.data.id}`, { token: tokens.childA });
    return 'HTTP 400';
  });

  await run('PUR-12', '采购', '普通账号采购列表隔离', { pre: 'role=1', steps: 'GET /api/purchase', expected: '只看到自己的申请' }, async () => {
    const r = await api('GET', '/api/purchase?pageSize=50', { token: tokens.normal });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    const others = r.json.data.list.filter((x) => x.applicant_id !== users.normal.id);
    must(others.length === 0, '无他人申请', `出现 ${others.length} 条他人申请`);
    return '仅本人数据';
  });
}

// ============ 6. 投票 ============
async function testVote() {
  console.log('\n== 6. 政策投票 ==');
  await run('VOT-01', '投票', '创建投票缺少选项', { pre: 'role=3', steps: 'POST /api/vote 无options', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/vote', { token: tokens.parent, body: { title: '无选项投票', end_time: '2026-12-31 23:59:59' } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('VOT-02', '投票', '创建单选投票', { pre: 'role=3', steps: 'POST /api/vote', expected: '返回投票ID' }, async () => {
    const r = await api('POST', '/api/vote', { token: tokens.parent, body: { title: '测试单选投票', description: '自动化', vote_type: 1, end_time: '2026-12-31 23:59:59', result_public: 0, options: ['选项A', '选项B'] } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.vote = r.json.data.id;
    const d = await api('GET', `/api/vote/${ids.vote}`, { token: tokens.parent });
    ids.voteOptionA = d.json.data.options[0].id;
    return 'id=' + ids.vote;
  });

  await run('VOT-03', '投票', '未成年账号投票', { pre: 'role=2 is_adult=0', steps: 'POST /:id/vote', expected: 'HTTP 403 无投票权' }, async () => {
    const r = await api('POST', `/api/vote/${ids.vote}/vote`, { token: tokens.childB, body: { option_ids: [ids.voteOptionA] } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('VOT-04', '投票', '成年孩子投票', { pre: 'role=2 is_adult=1', steps: 'POST /:id/vote', expected: 'HTTP 200' }, async () => {
    const r = await api('POST', `/api/vote/${ids.vote}/vote`, { token: tokens.childA, body: { option_ids: [ids.voteOptionA] } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('VOT-05', '投票', '重复投票', { pre: '已投过票', steps: '再次提交', expected: 'HTTP 400 已参与' }, async () => {
    const r = await api('POST', `/api/vote/${ids.vote}/vote`, { token: tokens.childA, body: { option_ids: [ids.voteOptionA] } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('VOT-06', '投票', '单选投票提交多个选项', { pre: 'vote_type=1', steps: 'option_ids 传两个', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', `/api/vote/${ids.vote}/vote`, { token: tokens.parent, body: { option_ids: [ids.voteOptionA, ids.voteOptionA + 1] } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('VOT-07', '投票', '使用其他投票的选项ID', { pre: '存在另一个投票', steps: '在本投票提交另一投票的option_id', expected: 'HTTP 400 选项不属于该投票', severity: '高' }, async () => {
    const other = await api('POST', '/api/vote', { token: tokens.parent, body: { title: '另一个投票', vote_type: 1, end_time: '2026-12-31 23:59:59', options: ['X', 'Y'] } });
    const otherId = other.json.data.id;
    const d = await api('GET', `/api/vote/${otherId}`, { token: tokens.parent });
    const foreignOption = d.json.data.options[0].id;
    const r = await api('POST', `/api/vote/${ids.vote}/vote`, { token: tokens.parent, body: { option_ids: [foreignOption] } });
    // 无论成败都清理另一个投票
    await api('DELETE', `/api/vote/${otherId}`, { token: tokens.parent });
    must(r.status === 400, 'HTTP 400 选项不属于该投票', `HTTP ${r.status}：${r.json?.message || '投票被接受，选项计数污染'}`);
    return 'HTTP ' + r.status;
  });

  await run('VOT-08', '投票', '投票结束后再投票', { pre: 'status=1', steps: '结束投票后提交', expected: 'HTTP 400' }, async () => {
    await api('PUT', `/api/vote/${ids.vote}/end`, { token: tokens.parent });
    const r = await api('POST', `/api/vote/${ids.vote}/vote`, { token: tokens.parent, body: { option_ids: [ids.voteOptionA] } });
    must(r.status === 400, 'HTTP 400 投票已结束', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('VOT-09', '投票', '未公开结果对未投票者隐藏', { pre: 'result_public=0', steps: '未投票账号查看详情', expected: 'vote_count 显示 ***' }, async () => {
    const v = await api('POST', '/api/vote', { token: tokens.parent, body: { title: '隐藏结果投票', vote_type: 1, end_time: '2026-12-31 23:59:59', result_public: 0, options: ['A', 'B'] } });
    ids.voteHidden = v.json.data.id;
    const d = await api('GET', `/api/vote/${ids.voteHidden}`, { token: tokens.childB });
    must(d.status === 200, 'HTTP 200', `${d.status}`);
    must(d.json.data.options.every((o) => o.vote_count === '***'), '结果被隐藏', JSON.stringify(d.json.data.options.map((o) => o.vote_count)));
    return '结果已隐藏';
  });

  await run('VOT-10', '投票', '删除投票后选项记录清理', { pre: '存在带选项的投票', steps: '删除投票后查数据库', expected: 'vote_option 无孤儿记录', severity: '中' }, async () => {
    const v = await api('POST', '/api/vote', { token: tokens.parent, body: { title: '删除清理测试', vote_type: 1, end_time: '2026-12-31 23:59:59', options: ['C1', 'C2'] } });
    const vid = v.json.data.id;
    const before = dbQuery('SELECT COUNT(*) c FROM vote_option WHERE vote_id=?', [vid]).c;
    must(before === 2, '删除前有2个选项', `删除前 ${before} 个`);
    await api('DELETE', `/api/vote/${vid}`, { token: tokens.parent });
    const after = dbQuery('SELECT COUNT(*) c FROM vote_option WHERE vote_id=?', [vid]).c;
    must(after === 0, '无孤儿选项记录', `残留 ${after} 条孤儿 vote_option`);
    return '清理正常';
  });

  await run('VOT-11', '投票', '多选投票重复提交同一选项', { pre: 'vote_type=2', steps: 'option_ids=[x,x]', expected: 'HTTP 400 选项重复', severity: '中' }, async () => {
    const v = await api('POST', '/api/vote', { token: tokens.parent, body: { title: '重复选项测试', vote_type: 2, end_time: '2026-12-31 23:59:59', options: ['D1', 'D2'] } });
    const vid = v.json.data.id;
    const d = await api('GET', `/api/vote/${vid}`, { token: tokens.parent });
    const oid = d.json.data.options[0].id;
    const r = await api('POST', `/api/vote/${vid}/vote`, { token: tokens.parent, body: { option_ids: [oid, oid] } });
    await api('DELETE', `/api/vote/${vid}`, { token: tokens.parent });
    must(r.status === 400, 'HTTP 400 拒绝重复选项', `HTTP ${r.status}：重复选项被计入两次`);
    return 'HTTP ' + r.status;
  });
}

// ============ 7. 相册 ============
async function testAlbum() {
  console.log('\n== 7. 家庭相册 ==');
  await run('ALB-01', '相册', '普通账号创建相册', { pre: 'role=1', steps: 'POST /api/album', expected: 'HTTP 403' }, async () => {
    const r = await api('POST', '/api/album', { token: tokens.normal, body: { name: '越权相册' } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('ALB-02', '相册', '创建相册', { pre: 'role=2', steps: 'POST /api/album', expected: '返回相册ID' }, async () => {
    const r = await api('POST', '/api/album', { token: tokens.childA, body: { name: '测试相册', description: '自动化' } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.album = r.json.data.id;
    return 'id=' + ids.album;
  });

  await run('ALB-03', '相册', '上传JPG照片', { pre: '相册已创建', steps: 'POST /:id/upload', expected: '200 且返回照片URL' }, async () => {
    const jpg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9]);
    const fd = formData('photos', jpg, '测试照片.jpg', 'image/jpeg');
    const r = await api('POST', `/api/album/${ids.album}/upload?category=${encodeURIComponent('测试分类')}`, { token: tokens.childA, form: fd });
    must(r.status === 200 && r.json.data.length === 1, '上传成功1张', `${r.status} ${r.json?.message || r.text}`);
    ids.photo = r.json.data[0].id;
    ids.photoUrl = r.json.data[0].url;
    return '照片id=' + ids.photo;
  });

  await run('ALB-04', '相册', '上传不允许的文件类型', { pre: '相册已创建', steps: '上传txt', expected: 'HTTP 400 拒绝' }, async () => {
    const fd = formData('photos', Buffer.from('hello'), 'note.txt', 'text/plain');
    const r = await api('POST', `/api/album/${ids.album}/upload`, { token: tokens.childA, form: fd });
    must(r.status === 400, 'HTTP 400 请选择照片', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('ALB-05', '相册', '分类名路径穿越', { pre: 'role=2', steps: 'category=../../evil 上传', expected: '分类被净化，文件不写出相册目录' }, async () => {
    const fd = formData('photos', Buffer.from([0xFF, 0xD8, 0xFF, 0xD9]), 'traversal.jpg', 'image/jpeg');
    const r = await api('POST', `/api/album/${ids.album}/upload?category=${encodeURIComponent('../../evil')}`, { token: tokens.childA, form: fd });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    const url = r.json.data[0].url;
    must(!url.includes('%2F') && !url.includes('%5C'), 'URL 中不含路径分隔符', url);
    const abs = path.join(ROOT, decodeURIComponent(url.replace(/^\//, '')));
    const albumRoot = path.join(ROOT, 'uploads', 'album');
    must(fs.existsSync(abs), '文件落在相册目录内', '文件不存在：' + abs);
    must(path.resolve(abs).startsWith(path.resolve(albumRoot) + path.sep), '文件未写出 album 根目录', abs);
    const outside = path.join(ROOT, 'uploads', 'evil');
    must(!fs.existsSync(outside), '未写出相册目录', '出现越界目录 ' + outside);
    ids.photo2 = r.json.data[0].id;
    return `分类被净化为「${r.json.data[0].category}」，文件仍在 album 目录内`;
  });

  await run('ALB-06', '相册', '照片列表与分类筛选', { pre: '已上传照片', steps: 'GET /:id/photos?category=', expected: '返回照片与分类' }, async () => {
    const r = await api('GET', `/api/album/${ids.album}/photos?category=${encodeURIComponent('测试分类')}`, { token: tokens.childA });
    must(r.status === 200 && r.json.data.list.length >= 1, '返回该分类照片', `${r.status} 数量 ${r.json.data?.list?.length}`);
    return `共 ${r.json.data.list.length} 张`;
  });

  await run('ALB-07', '相册', '非上传者删除照片', { pre: 'role=2 另一账号', steps: 'childB删除childA照片', expected: 'HTTP 403' }, async () => {
    const r = await api('DELETE', `/api/album/photo/${ids.photo}`, { token: tokens.childB });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('ALB-08', '相册', '上传者删除照片', { pre: '本人上传', steps: 'DELETE /photo/:id', expected: 'HTTP 200 且文件删除' }, async () => {
    const abs = path.join(ROOT, decodeURIComponent(ids.photoUrl.replace(/^\//, '')));
    const r = await api('DELETE', `/api/album/photo/${ids.photo}`, { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    must(!fs.existsSync(abs), '磁盘文件已删除', '文件仍存在 ' + abs);
    return 'HTTP 200，文件已清理';
  });

  await run('ALB-09', '相册', '孩子账号删除相册', { pre: 'role=2', steps: 'DELETE /api/album/:id', expected: 'HTTP 403' }, async () => {
    const r = await api('DELETE', `/api/album/${ids.album}`, { token: tokens.childA });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('ALB-10', '相册', '家长删除相册并清理照片', { pre: 'role=3', steps: 'DELETE /api/album/:id', expected: 'HTTP 200' }, async () => {
    const r = await api('DELETE', `/api/album/${ids.album}`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });
}

// ============ 8. 云盘 ============
async function testCloud() {
  console.log('\n== 8. 家庭云盘 ==');
  await run('CLD-01', '云盘', '创建文件夹缺少名称', { pre: 'role=2', steps: 'POST /folders name=""', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/cloud/folders', { token: tokens.childA, body: { drive_type: 'private', name: '  ' } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('CLD-02', '云盘', '创建私有文件夹', { pre: 'role=2', steps: 'POST /folders private', expected: '返回文件夹ID' }, async () => {
    const r = await api('POST', '/api/cloud/folders', { token: tokens.childA, body: { drive_type: 'private', name: '测试私有文件夹' } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.privateFolder = r.json.data.id;
    return 'id=' + ids.privateFolder;
  });

  await run('CLD-03', '云盘', '创建家庭文件夹', { pre: 'role=2', steps: 'POST /folders family', expected: '返回文件夹ID' }, async () => {
    const r = await api('POST', '/api/cloud/folders', { token: tokens.childA, body: { drive_type: 'family', name: '测试家庭文件夹' } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.familyFolder = r.json.data.id;
    return 'id=' + ids.familyFolder;
  });

  await run('CLD-04', '云盘', '上传中文名文件到私有云', { pre: '私有文件夹存在', steps: 'POST /private/upload', expected: '200 且文件名正确解码' }, async () => {
    const fd = formData('files', Buffer.from('私有云测试内容'), '测试文件.txt', 'text/plain');
    const r = await api('POST', '/api/cloud/private/upload', { token: tokens.childA, form: fd });
    must(r.status === 200 && r.json.data.length === 1, '上传成功', `${r.status} ${r.json?.message || r.text}`);
    ids.privateFile = r.json.data[0].id;
    must(r.json.data[0].file_name === '测试文件.txt', '中文文件名正确', r.json.data[0].file_name);
    return 'id=' + ids.privateFile + '，文件名正常';
  });

  await run('CLD-05', '云盘', '私有云盘用户隔离', { pre: 'childB访问childA私有盘', steps: 'GET /private', expected: '看不到他人文件' }, async () => {
    const r = await api('GET', '/api/cloud/private', { token: tokens.childB });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    must(!r.json.data.some((f) => f.id === ids.privateFile), '不含他人私有文件', '出现他人文件');
    return '隔离正常';
  });

  await run('CLD-06', '云盘', '越权下载他人私有文件', { pre: 'role=2 非属主', steps: 'GET /file/:id/download', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', `/api/cloud/file/${ids.privateFile}/download`, { token: tokens.childB });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('CLD-07', '云盘', '家长查看他人私有云盘', { pre: 'role=3', steps: 'GET /private?userId=childA', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', `/api/cloud/private?userId=${users.childA.id}`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('CLD-08', '云盘', '上传文件到家庭文件夹', { pre: '家庭文件夹存在', steps: 'POST /family/upload folder_id', expected: 'HTTP 200' }, async () => {
    const fd = formData('files', Buffer.from('家庭云测试'), '家庭文件.txt', 'text/plain');
    fd.append('folder_id', String(ids.familyFolder));
    const r = await api('POST', '/api/cloud/family/upload', { token: tokens.childA, form: fd });
    must(r.status === 200 && r.json.data.length === 1, '上传成功', `${r.status} ${r.json?.message || r.text}`);
    ids.familyFile = r.json.data[0].id;
    return 'id=' + ids.familyFile;
  });

  await run('CLD-09', '云盘', '文件夹上传后根目录过滤', { pre: '文件已上传到文件夹', steps: 'GET /family 与 /family?folderId=', expected: '根目录不含该文件' }, async () => {
    const root = await api('GET', '/api/cloud/family', { token: tokens.childA });
    must(root.status === 200 && !root.json.data.some((f) => f.id === ids.familyFile), '根目录不含文件', '根目录出现文件夹内文件');
    const folder = await api('GET', `/api/cloud/family?folderId=${ids.familyFolder}`, { token: tokens.childA });
    must(folder.json.data.some((f) => f.id === ids.familyFile), '文件夹内可见', '文件夹内不可见');
    return '根目录/文件夹过滤正确';
  });

  await run('CLD-10', '云盘', '移动文件到目标文件夹', { pre: '文件在根目录', steps: 'PUT /file/:id/move', expected: 'HTTP 200 且列表归属变化' }, async () => {
    const fd = formData('files', Buffer.from('移动测试'), '待移动.txt', 'text/plain');
    const up = await api('POST', '/api/cloud/family/upload', { token: tokens.childA, form: fd });
    const fid = up.json.data[0].id;
    const r = await api('PUT', `/api/cloud/file/${fid}/move`, { token: tokens.childA, body: { folder_id: ids.familyFolder } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    const root = await api('GET', '/api/cloud/family', { token: tokens.childA });
    must(!root.json.data.some((f) => f.id === fid), '移动后根目录不再显示', '根目录仍显示');
    ids.movedFile = fid;
    return '移动成功';
  });

  await run('CLD-11', '云盘', '移动到不存在的文件夹', { pre: 'role=2', steps: 'PUT /move folder_id=999999', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/cloud/file/${ids.movedFile}/move`, { token: tokens.childA, body: { folder_id: 999999 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('CLD-12', '云盘', '上传到不存在的folder_id', { pre: 'role=2', steps: '家庭云上传 folder_id=999999', expected: 'HTTP 400 文件夹不存在', severity: '中' }, async () => {
    const fd = formData('files', Buffer.from('孤儿文件'), '孤儿.txt', 'text/plain');
    fd.append('folder_id', '999999');
    const r = await api('POST', '/api/cloud/family/upload', { token: tokens.childA, form: fd });
    if (r.status === 200 && r.json.data?.[0]?.id) await api('DELETE', `/api/cloud/file/${r.json.data[0].id}`, { token: tokens.parent });
    must(r.status === 400, 'HTTP 400', `HTTP ${r.status}：文件已入库但任何目录都看不到`);
    return 'HTTP ' + r.status;
  });

  await run('CLD-13', '云盘', '重命名文件含非法字符', { pre: '文件存在', steps: 'PUT /rename name=../../hack.txt', expected: '名称被净化，无路径分隔符' }, async () => {
    const r = await api('PUT', `/api/cloud/file/${ids.privateFile}/rename`, { token: tokens.childA, body: { name: '../../hack.txt' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    must(!/[\\/]/.test(r.json.data.file_name), '文件名不含 / \\', r.json.data.file_name);
    return r.json.data.file_name;
  });

  await run('CLD-14', '云盘', '删除非空文件夹', { pre: '文件夹内有文件', steps: 'DELETE /folders/:id', expected: 'HTTP 400 请先移出文件' }, async () => {
    const r = await api('DELETE', `/api/cloud/folders/${ids.familyFolder}`, { token: tokens.parent });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('CLD-15', '云盘', '删除空文件夹', { pre: '新建空文件夹', steps: 'DELETE /folders/:id', expected: 'HTTP 200' }, async () => {
    const c = await api('POST', '/api/cloud/folders', { token: tokens.childA, body: { drive_type: 'family', name: '空文件夹' } });
    const r = await api('DELETE', `/api/cloud/folders/${c.json.data.id}`, { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('CLD-16', '云盘', '视频/文件预览Range请求', { pre: '私有文件存在', steps: 'GET /file/:id/preview Range: bytes=0-9', expected: 'HTTP 206 部分内容' }, async () => {
    const r = await api('GET', `/api/cloud/file/${ids.privateFile}/preview`, { token: tokens.childA, headers: { Range: 'bytes=0-9' } });
    must(r.status === 206, 'HTTP 206', `${r.status} ${r.text?.slice(0, 40)}`);
    return 'HTTP 206 支持断点';
  });

  await run('CLD-17', '云盘', '未登录下载文件', { pre: '无token', steps: 'GET /file/:id/download', expected: 'HTTP 401' }, async () => {
    const r = await api('GET', `/api/cloud/file/${ids.privateFile}/download`);
    must(r.status === 401, 'HTTP 401', `${r.status}`);
    return 'HTTP 401';
  });

  await run('CLD-18', '云盘', 'token查询参数下载', { pre: '原生端场景', steps: 'GET /download?token=...', expected: 'HTTP 200 附件' }, async () => {
    const r = await api('GET', `/api/cloud/file/${ids.privateFile}/download?token=${tokens.childA}`, { binary: true });
    must(r.status === 200 && r.buf.length > 0, 'HTTP 200 有内容', `${r.status} 长度${r.buf?.length}`);
    return `下载 ${r.buf.length} 字节`;
  });

  await run('CLD-19', '云盘', '删除文件并清理磁盘', { pre: '文件存在', steps: 'DELETE /file/:id', expected: 'HTTP 200' }, async () => {
    const r = await api('DELETE', `/api/cloud/file/${ids.movedFile}`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('CLD-20', '云盘', '上传到他人的私有文件夹', { pre: 'childB持有childA私有folder_id', steps: 'childB上传并指定folder_id', expected: 'HTTP 400/403 文件夹不属于本人', severity: '中' }, async () => {
    const fd = formData('files', Buffer.from('越权归档'), '越权.txt', 'text/plain');
    fd.append('folder_id', String(ids.privateFolder));
    const r = await api('POST', '/api/cloud/private/upload', { token: tokens.childB, form: fd });
    if (r.status === 200 && r.json.data?.[0]?.id) await api('DELETE', `/api/cloud/file/${r.json.data[0].id}`, { token: tokens.childB });
    must(r.status === 400 || r.status === 403, '拒绝跨用户归档', `HTTP ${r.status}：文件被写入他人文件夹归属`);
    return 'HTTP ' + r.status;
  });
}

// ============ 9. 日程 ============
async function testSchedule() {
  console.log('\n== 9. 家庭日程 ==');
  await run('SCH-01', '日程', '普通账号创建日程', { pre: 'role=1', steps: 'POST /api/schedule', expected: 'HTTP 403' }, async () => {
    const r = await api('POST', '/api/schedule', { token: tokens.normal, body: { title: '越权日程', start_time: '2026-11-24 10:00:00' } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('SCH-02', '日程', '孩子创建日程被强制为个人', { pre: 'role=2', steps: 'POST is_personal=0', expected: '落库 is_personal=1' }, async () => {
    const r = await api('POST', '/api/schedule', { token: tokens.childA, body: { title: '孩子的日程', start_time: '2026-11-24 10:00:00', is_personal: 0 } });
    must(r.status === 200 && r.json.data.id, '创建成功', `${r.status} ${r.json?.message || r.text}`);
    ids.childSchedule = r.json.data.id;
    const list = await api('GET', '/api/schedule', { token: tokens.childA });
    const item = list.json.data.find((s) => s.id === ids.childSchedule);
    must(item && item.is_personal === 1, 'is_personal=1', `is_personal=${item?.is_personal}`);
    return '强制为个人日程';
  });

  await run('SCH-03', '日程', '家长创建家庭日程', { pre: 'role=3', steps: 'POST /api/schedule', expected: '创建成功且 is_personal=0' }, async () => {
    const r = await api('POST', '/api/schedule', { token: tokens.parent, body: { title: '家庭聚餐', start_time: '2026-11-25 18:00:00', end_time: '2026-11-25 20:00:00', category: '家庭' } });
    must(r.status === 200 && r.json.data.id, '创建成功', `${r.status} ${r.json?.message || r.text}`);
    ids.familySchedule = r.json.data.id;
    return 'id=' + ids.familySchedule;
  });

  await run('SCH-04', '日程', '孩子查看家庭共享日程', { pre: 'role=2', steps: 'GET /api/schedule', expected: '能看到家庭日程，看不到他人个人日程' }, async () => {
    const r = await api('GET', '/api/schedule', { token: tokens.childB });
    const hasFamily = r.json.data.some((s) => s.id === ids.familySchedule);
    must(hasFamily, '能看到家庭日程', '未看到家庭日程');
    const otherPersonal = r.json.data.some((s) => s.id === ids.childSchedule);
    must(!otherPersonal, '看不到他人个人日程', '泄漏了他人个人日程');
    return '可见家庭日程，个人日程隔离';
  });

  await run('SCH-05', '日程', '孩子修改他人家庭日程', { pre: 'role=2', steps: 'PUT /:id', expected: 'HTTP 403' }, async () => {
    const r = await api('PUT', `/api/schedule/${ids.familySchedule}`, { token: tokens.childA, body: { title: '篡改' } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('SCH-06', '日程', '修改自己的个人日程', { pre: 'role=2 本人', steps: 'PUT /:id', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/schedule/${ids.childSchedule}`, { token: tokens.childA, body: { title: '孩子的日程-修改' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('SCH-07', '日程', '创建非法时间格式日程', { pre: 'role=3', steps: 'start_time=not-a-date', expected: 'HTTP 400 时间格式非法', severity: '低' }, async () => {
    const r = await api('POST', '/api/schedule', { token: tokens.parent, body: { title: '非法时间', start_time: 'not-a-date' } });
    must(r.status === 400, 'HTTP 400', `HTTP ${r.status}：数据被接受`);
    return 'HTTP ' + r.status;
  });
}

// ============ 10. 记账 ============
async function testAccounting() {
  console.log('\n== 10. 家庭记账 ==');
  await run('ACC-01', '记账', '孩子查看记账列表', { pre: 'role=2', steps: 'GET /api/accounting', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/accounting', { token: tokens.childA });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('ACC-02', '记账', '孩子查看汇总', { pre: 'role=2', steps: 'GET /api/accounting/summary', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', '/api/accounting/summary', { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('ACC-03', '记账', '新增收入记录', { pre: 'role=3', steps: 'POST /api/accounting', expected: '返回记录ID' }, async () => {
    const base = await api('GET', '/api/accounting/summary?year=2026&month=11', { token: tokens.parent });
    must(base.status === 200, '基线汇总 HTTP 200', `${base.status} ${base.json?.message || base.text}`);
    ids.accSummaryBefore = {
      income: Number(base.json.data.summary.total_income) || 0,
      expense: Number(base.json.data.summary.total_expense) || 0
    };
    const r = await api('POST', '/api/accounting', { token: tokens.parent, body: { type: 1, category: '工资', amount: 5000, remark: '测试收入', record_date: '2026-11-20' } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.income = r.json.data.id;
    return 'id=' + ids.income;
  });

  await run('ACC-04', '记账', '新增支出记录', { pre: 'role=3', steps: 'POST /api/accounting', expected: '返回记录ID' }, async () => {
    const r = await api('POST', '/api/accounting', { token: tokens.parent, body: { type: 2, category: '餐饮', amount: 200, remark: '测试支出', record_date: '2026-11-20' } });
    must(r.status === 200 && r.json.data.id, '200 且返回id', `${r.status} ${r.json?.message || r.text}`);
    ids.expense = r.json.data.id;
    return 'id=' + ids.expense;
  });

  await run('ACC-05', '记账', '提交负数金额', { pre: 'role=3', steps: 'amount=-50', expected: 'HTTP 400 金额非法', severity: '中' }, async () => {
    const r = await api('POST', '/api/accounting', { token: tokens.parent, body: { type: 2, category: '测试', amount: -50, record_date: '2026-11-20' } });
    if (r.status === 200 && r.json.data?.id) await api('DELETE', `/api/accounting/${r.json.data.id}`, { token: tokens.parent });
    must(r.status === 400, 'HTTP 400', `HTTP ${r.status}：负数被接受`);
    return 'HTTP ' + r.status;
  });

  await run('ACC-06', '记账', '提交非数字金额', { pre: 'role=3', steps: 'amount=abc', expected: 'HTTP 400 金额非法', severity: '中' }, async () => {
    const r = await api('POST', '/api/accounting', { token: tokens.parent, body: { type: 2, category: '测试', amount: 'abc', record_date: '2026-11-20' } });
    if (r.status === 200 && r.json.data?.id) await api('DELETE', `/api/accounting/${r.json.data.id}`, { token: tokens.parent });
    must(r.status === 400, 'HTTP 400', `HTTP ${r.status}：文本金额被接受`);
    return 'HTTP ' + r.status;
  });

  await run('ACC-07', '记账', '提交非法收支类型', { pre: 'role=3', steps: 'type=3', expected: 'HTTP 400 类型非法', severity: '低' }, async () => {
    const r = await api('POST', '/api/accounting', { token: tokens.parent, body: { type: 3, category: '测试', amount: 10, record_date: '2026-11-20' } });
    if (r.status === 200 && r.json.data?.id) await api('DELETE', `/api/accounting/${r.json.data.id}`, { token: tokens.parent });
    must(r.status === 400, 'HTTP 400', `HTTP ${r.status}：type=3 被接受`);
    return 'HTTP ' + r.status;
  });

  await run('ACC-08', '记账', '月度汇总金额', { pre: '本月已有数据，新增收入5000、支出200', steps: 'GET /summary?year=2026&month=11', expected: '收入=基线+5000、支出=基线+200' }, async () => {
    const base = ids.accSummaryBefore || { income: 0, expense: 0 };
    const expectedIncome = base.income + 5000;
    const expectedExpense = base.expense + 200;
    const r = await api('GET', '/api/accounting/summary?year=2026&month=11', { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    must(Number(r.json.data.summary.total_income) === expectedIncome, `收入合计${expectedIncome}（基线${base.income}+5000）`, r.json.data.summary.total_income);
    must(Number(r.json.data.summary.total_expense) === expectedExpense, `支出合计${expectedExpense}（基线${base.expense}+200）`, r.json.data.summary.total_expense);
    return `收入 ${r.json.data.summary.total_income} / 支出 ${r.json.data.summary.total_expense}`;
  });

  await run('ACC-09', '记账', '修改与删除记录', { pre: '记录存在', steps: 'PUT 后 DELETE', expected: '均 HTTP 200' }, async () => {
    const u = await api('PUT', `/api/accounting/${ids.expense}`, { token: tokens.parent, body: { amount: 150 } });
    must(u.status === 200, '修改 200', `${u.status} ${u.json?.message || u.text}`);
    const d = await api('DELETE', `/api/accounting/${ids.expense}`, { token: tokens.parent });
    must(d.status === 200, '删除 200', `${d.status} ${d.json?.message || d.text}`);
    ids.expense = null;
    return '修改、删除成功';
  });

  await run('ACC-10', '记账', 'CSV导出', { pre: 'role=3', steps: 'GET /export', expected: 'HTTP 200 且带 UTF-8 BOM' }, async () => {
    const r = await api('GET', '/api/accounting/export', { token: tokens.parent, binary: true });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    const bom = r.buf[0] === 0xEF && r.buf[1] === 0xBB && r.buf[2] === 0xBF;
    must(bom, 'CSV 首字节为 UTF-8 BOM', '缺少 BOM');
    return `CSV 导出正常（${r.buf.length} 字节，含 BOM）`;
  });

  await run('ACC-11', '记账', 'CSV公式注入防护', { pre: '备注以=开头', steps: '写入 remark=="=1+1" 后导出', expected: '以=开头的单元格被转义（前置单引号）', severity: '中' }, async () => {
    const c = await api('POST', '/api/accounting', { token: tokens.parent, body: { type: 2, category: '=cmd', amount: 1, remark: '=1+1', record_date: '2026-11-21' } });
    const rid = c.json?.data?.id;
    const r = await api('GET', '/api/accounting/export', { token: tokens.parent, binary: true });
    const csv = r.buf.toString('utf8');
    if (rid) await api('DELETE', `/api/accounting/${rid}`, { token: tokens.parent });
    must(!/[,;]=1\+1/.test(csv) && !/,=cmd,/.test(csv), '公式单元格已转义', '导出内容存在未转义的 = 开头单元格');
    return 'CSV 公式注入已防护';
  });
}

// ============ 11. 家务 ============
async function testHousework() {
  console.log('\n== 11. 家务分工 ==');
  await run('HSW-01', '家务', '孩子查看家务配置', { pre: 'role=2', steps: 'GET /housework/config', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/housework/config', { token: tokens.childA });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('HSW-02', '家务', '设置家务排班配置', { pre: 'role=3', steps: 'POST /housework/config', expected: 'HTTP 200' }, async () => {
    const r = await api('POST', '/api/housework/config', { token: tokens.parent, body: { items: [
      { weekday: 1, housework_name: '扫地', assignee_id: users.childA.id },
      { weekday: 3, housework_name: '洗碗', assignee_id: users.childB.id }
    ] } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('HSW-03', '家务', '生成指定周排班', { pre: '已配置', steps: 'POST /generate-week week_number=999', expected: 'HTTP 200 并落库' }, async () => {
    const r = await api('POST', '/api/housework/generate-week', { token: tokens.parent, body: { week_number: 999 } });
    must(r.status === 200, '生成成功', `${r.status} ${r.json?.message || r.text}`);
    const list = await api('GET', '/api/housework?week=999', { token: tokens.parent });
    must(list.json.data.length === 2, '生成2条', `实际 ${list.json.data.length}`);
    ids.houseworkChildA = list.json.data.find((h) => h.assignee_id === users.childA.id)?.id;
    return '生成2条';
  });

  await run('HSW-04', '家务', '重复生成同一周', { pre: '第999周已生成', steps: '再次 generate-week', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/housework/generate-week', { token: tokens.parent, body: { week_number: 999 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('HSW-05', '家务', '他人打卡自己的家务', { pre: 'role=2 非负责人', steps: 'PUT /:id/done', expected: 'HTTP 403' }, async () => {
    const r = await api('PUT', `/api/housework/${ids.houseworkChildA}/done`, { token: tokens.childB });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('HSW-06', '家务', '本人完成打卡', { pre: '负责人本人', steps: 'PUT /:id/done', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/housework/${ids.houseworkChildA}/done`, { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('HSW-07', '家务', '发布家务任务', { pre: 'role=3', steps: 'POST /housework/task', expected: 'HTTP 200' }, async () => {
    const r = await api('POST', '/api/housework/task', { token: tokens.parent, body: { title: '擦窗户', description: '客厅', deadline: '2026-11-30' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    const list = await api('GET', '/api/housework/task/list', { token: tokens.childA });
    ids.houseworkTask = list.json.data.find((t) => t.title === '擦窗户')?.id;
    must(ids.houseworkTask, '任务出现在列表', '未找到任务');
    return 'id=' + ids.houseworkTask;
  });

  await run('HSW-08', '家务', '领取-完成-确认任务流程', { pre: '家务任务status=0', steps: 'accept → done → confirm', expected: '三步均 HTTP 200' }, async () => {
    const acc = await api('PUT', `/api/housework/task/${ids.houseworkTask}/accept`, { token: tokens.childA });
    must(acc.status === 200, '领取 200', `${acc.status} ${acc.json?.message || acc.text}`);
    const done = await api('PUT', `/api/housework/task/${ids.houseworkTask}/done`, { token: tokens.childA });
    must(done.status === 200, '完成 200', `${done.status} ${done.json?.message || done.text}`);
    const confirm = await api('PUT', `/api/housework/task/${ids.houseworkTask}/confirm`, { token: tokens.parent });
    must(confirm.status === 200, '确认 200', `${confirm.status} ${confirm.json?.message || confirm.text}`);
    return '流程完成';
  });
}

// ============ 12. 反馈/消息 ============
async function testFeedbackMessage() {
  console.log('\n== 12. 意见反馈与消息 ==');
  await run('FB-01', '反馈', '提交缺少字段', { pre: 'role=2', steps: 'POST /feedback {}', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/feedback', { token: tokens.childA, body: { title: '只有标题' } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('FB-02', '反馈', '提交反馈', { pre: 'role=2', steps: 'POST /feedback', expected: 'HTTP 200' }, async () => {
    const r = await api('POST', '/api/feedback', { token: tokens.childA, body: { type: 1, title: '测试反馈', content: '界面有个按钮点不动' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    const mine = await api('GET', '/api/feedback/my', { token: tokens.childA });
    ids.feedback = mine.json.data.list.find((f) => f.title === '测试反馈')?.id;
    must(ids.feedback, '出现在我的反馈列表', '未找到反馈');
    return 'id=' + ids.feedback;
  });

  await run('FB-03', '反馈', '孩子查看全部反馈', { pre: 'role=2', steps: 'GET /api/feedback', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/feedback', { token: tokens.childA });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('FB-04', '反馈', '查看他人反馈详情', { pre: 'role=2', steps: 'GET /feedback/:id', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', `/api/feedback/${ids.feedback}`, { token: tokens.childB });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('FB-05', '反馈', '家长回复反馈', { pre: 'role=3', steps: 'PUT /:id/reply', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', `/api/feedback/${ids.feedback}/reply`, { token: tokens.parent, body: { reply: '收到，今天修复' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('FB-06', '反馈', '提交人确认解决并关闭', { pre: 'status=1', steps: 'confirm → resolve → close', expected: '均 HTTP 200' }, async () => {
    const c = await api('PUT', `/api/feedback/${ids.feedback}/confirm`, { token: tokens.childA });
    must(c.status === 200, '确认 200', `${c.status} ${c.json?.message || c.text}`);
    const rv = await api('PUT', `/api/feedback/${ids.feedback}/resolve`, { token: tokens.parent });
    must(rv.status === 200, '解决 200', `${rv.status} ${rv.json?.message || rv.text}`);
    const cl = await api('PUT', `/api/feedback/${ids.feedback}/close`, { token: tokens.parent });
    must(cl.status === 200, '关闭 200', `${cl.status} ${cl.json?.message || cl.text}`);
    return '状态流转完成';
  });

  await run('MSG-01', '消息', '消息列表与未读数', { pre: 'childA已获得系统消息', steps: 'GET /api/message', expected: 'HTTP 200 含未读数' }, async () => {
    const r = await api('GET', '/api/message', { token: tokens.childA });
    must(r.status === 200 && typeof r.json.data.unreadCount === 'number', 'HTTP 200 含 unreadCount', `${r.status}`);
    ids.message = r.json.data.list[0]?.id;
    return `共 ${r.json.data.total} 条，未读 ${r.json.data.unreadCount}`;
  });

  await run('MSG-02', '消息', '分类未读统计', { pre: 'childA账号', steps: 'GET /api/message/summary', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', '/api/message/summary', { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    return '汇总正常';
  });

  await run('MSG-03', '消息', '标记单条已读', { pre: '有未读消息', steps: 'PUT /:id/read', expected: 'HTTP 200 且未读数减少' }, async () => {
    const before = await api('GET', '/api/message', { token: tokens.childA });
    const unread = before.json.data.list.find((m) => m.is_read === 0);
    if (!unread) return '无未读消息，跳过';
    const r = await api('PUT', `/api/message/${unread.id}/read`, { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    const after = await api('GET', '/api/message', { token: tokens.childA });
    must(after.json.data.unreadCount === before.json.data.unreadCount - 1, '未读数-1', `${before.json.data.unreadCount} -> ${after.json.data.unreadCount}`);
    return '已读成功';
  });

  await run('MSG-04', '消息', '全部标记已读', { pre: '存在未读', steps: 'PUT /read-all', expected: 'HTTP 200 且未读为0' }, async () => {
    const r = await api('PUT', '/api/message/read-all', { token: tokens.childA });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    const after = await api('GET', '/api/message', { token: tokens.childA });
    must(after.json.data.unreadCount === 0, '未读为0', after.json.data.unreadCount);
    return '全部已读';
  });
}

// ============ 13. 用户管理 ============
async function testUser() {
  console.log('\n== 13. 用户管理 ==');
  await run('USR-01', '用户', '孩子查看用户列表', { pre: 'role=2', steps: 'GET /api/user', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/user', { token: tokens.childA });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('USR-02', '用户', '家长查看用户列表且无管理员备注', { pre: 'role=3', steps: 'GET /api/user', expected: 'HTTP 200，无 admin_remark 字段' }, async () => {
    const r = await api('GET', '/api/user?pageSize=100', { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    must(r.json.data.list.every((u) => !('admin_remark' in u)), '不返回 admin_remark', '存在 admin_remark 字段');
    return `共 ${r.json.data.total} 个账号`;
  });

  await run('USR-03', '用户', '设置非法角色', { pre: 'role=4', steps: 'PUT /:id/role role=5', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/user/${users.normal.id}/role`, { token: tokens.admin, body: { role: 5 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('USR-04', '用户', '管理员修改自己的角色', { pre: 'role=4', steps: 'PUT /1/role', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/user/${users.admin.id}/role`, { token: tokens.admin, body: { role: 3 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('USR-05', '用户', '管理员禁用自己的账号', { pre: 'role=4', steps: 'PUT /1/status 0', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/user/${users.admin.id}/status`, { token: tokens.admin, body: { status: 0 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('USR-06', '用户', '修改手机号格式非法', { pre: 'role=4', steps: 'PUT /:id/phone phone=123', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/user/${users.normal.id}/phone`, { token: tokens.admin, body: { phone: '123', uniqueCode: 'FH-XXXX-XXXX' } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('USR-07', '用户', '修改手机号唯一码错误', { pre: 'role=4', steps: '传错误 uniqueCode', expected: 'HTTP 403' }, async () => {
    const r = await api('PUT', `/api/user/${users.normal.id}/phone`, { token: tokens.admin, body: { phone: '19900000088', uniqueCode: 'FH-WRONG-CODE' } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('USR-08', '用户', '云盘配额超出范围', { pre: 'role=4', steps: 'PUT /cloud-quota quotaGb=3000', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/user/${users.childA.id}/cloud-quota`, { token: tokens.admin, body: { quotaGb: 3000 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('USR-09', '用户', '管理员备注超长', { pre: 'role=4', steps: 'remark 600 字', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/user/${users.normal.id}/remark`, { token: tokens.admin, body: { remark: 'x'.repeat(600) } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('USR-10', '用户', '重置密码缺少新密码', { pre: 'role=4', steps: 'PUT /reset-password {}', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', `/api/user/${users.normal.id}/reset-password`, { token: tokens.admin, body: {} });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('USR-11', '用户', '禁用与启用账号', { pre: '测试账号', steps: 'status=0 再 status=1', expected: '均 HTTP 200' }, async () => {
    const d = await api('PUT', `/api/user/${users.normal.id}/status`, { token: tokens.admin, body: { status: 0 } });
    must(d.status === 200, '禁用 200', `${d.status} ${d.json?.message || d.text}`);
    const e = await api('PUT', `/api/user/${users.normal.id}/status`, { token: tokens.admin, body: { status: 1 } });
    must(e.status === 200, '启用 200', `${e.status} ${e.json?.message || e.text}`);
    return '禁用/启用成功';
  });
}

// ============ 14. 预算/购物车/计工/邮箱 ============
async function testSideModules() {
  console.log('\n== 14. 预算 / 购物车 / 计工 / 邮箱 ==');
  await run('BUD-01', '预算', '孩子查看分配方案', { pre: 'role=2', steps: 'GET /budget/plans', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/budget/plans', { token: tokens.childA });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('BUD-02', '预算', '创建预算方案与分配项', { pre: 'role=3', steps: 'POST /budget/plans', expected: '已分配700，剩余300' }, async () => {
    const r = await api('POST', '/api/budget/plans', { token: tokens.parent, body: { name: '11月预算', total_amount: 1000, period: '2026-11', items: [{ name: '餐饮', amount: 500 }, { name: '交通', amount: 200 }] } });
    must(r.status === 200, '创建成功', `${r.status} ${r.json?.message || r.text}`);
    must(r.json.data.allocated === 700, 'allocated=700', r.json.data.allocated);
    must(r.json.data.remaining === 300, 'remaining=300', r.json.data.remaining);
    ids.budget = r.json.data.id;
    return 'allocated=700 remaining=300';
  });

  await run('BUD-03', '预算', '更新方案同步分配项', { pre: '方案存在', steps: 'PUT /budget/plans/:id', expected: 'HTTP 200 且分配更新' }, async () => {
    const r = await api('PUT', `/api/budget/plans/${ids.budget}`, { token: tokens.parent, body: { total_amount: 2000, items: [{ name: '餐饮', amount: 800 }] } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    must(r.json.data.allocated === 800, 'allocated=800', r.json.data.allocated);
    return '同步成功';
  });

  await run('BUD-04', '预算', '删除预算方案', { pre: '方案存在', steps: 'DELETE /budget/plans/:id', expected: 'HTTP 200' }, async () => {
    const r = await api('DELETE', `/api/budget/plans/${ids.budget}`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('CRT-01', '购物车', '新增缺少物品名称', { pre: '已登录', steps: 'POST /cart {}', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/cart', { token: tokens.childA, body: {} });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('CRT-02', '购物车', '新增购物车物品', { pre: '已登录', steps: 'POST /cart quantity=0', expected: '数量被钳制为1' }, async () => {
    const r = await api('POST', '/api/cart', { token: tokens.childA, body: { item_name: '测试商品', price: 39.9, quantity: 0, category: '日用' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    const list = await api('GET', '/api/cart', { token: tokens.childA });
    const item = list.json.data.list.find((x) => x.id === r.json.data.id);
    must(item && item.quantity === 1, 'quantity=1', item?.quantity);
    ids.cartItem = r.json.data.id;
    return 'quantity=1';
  });

  await run('CRT-03', '购物车', '购物车用户隔离', { pre: 'childB账号', steps: 'GET /cart', expected: '看不到childA物品' }, async () => {
    const r = await api('GET', '/api/cart', { token: tokens.childB });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    must(!r.json.data.list.some((x) => x.id === ids.cartItem), '不含他人购物车', '出现他人商品');
    return '隔离正常';
  });

  await run('CRT-04', '购物车', '修改他人购物车物品', { pre: 'childB操作childA记录', steps: 'PUT /cart/:id', expected: 'HTTP 404' }, async () => {
    const r = await api('PUT', `/api/cart/${ids.cartItem}`, { token: tokens.childB, body: { item_name: '篡改' } });
    must(r.status === 404, 'HTTP 404', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 404';
  });

  await run('CRT-05', '购物车', '筛选条件记忆', { pre: '已登录', steps: 'PUT 后 GET /cart/filters', expected: '保存并读回' }, async () => {
    const s = await api('PUT', '/api/cart/filters', { token: tokens.childA, body: { keyword: '充电器', category: ['数码'], sort: 'price_desc' } });
    must(s.status === 200, '保存 200', `${s.status}`);
    const g = await api('GET', '/api/cart/filters', { token: tokens.childA });
    must(g.json.data.keyword === '充电器' && g.json.data.sort === 'price_desc', '读回一致', JSON.stringify(g.json.data));
    return '记忆正常';
  });

  await run('CRT-06', '购物车', '导出Excel', { pre: '有购物车数据', steps: 'GET /cart/export', expected: 'HTTP 200 xlsx二进制' }, async () => {
    const r = await api('GET', '/api/cart/export', { token: tokens.childA, binary: true });
    must(r.status === 200 && r.buf.length > 0, 'HTTP 200 且非空', `${r.status} ${r.buf?.length}`);
    must((r.ct || '').includes('spreadsheet') || (r.ct || '').includes('octet-stream'), '返回Excel类型', r.ct);
    return `${r.buf.length} 字节，${r.ct}`;
  });

  await run('WLG-01', '计工', '设置非法班次时长', { pre: '已登录', steps: 'PUT /worklog/setting shift_hours=25', expected: 'HTTP 400' }, async () => {
    const r = await api('PUT', '/api/worklog/setting', { token: tokens.parent, body: { shift_hours: 25 } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('WLG-02', '计工', '保存计工配置', { pre: '已登录', steps: 'PUT /setting 8h/20/30/60', expected: 'HTTP 200' }, async () => {
    const r = await api('PUT', '/api/worklog/setting', { token: tokens.parent, body: { shift_hours: 8, normal_rate: 20, overtime_rate: 30, break_minutes: 60 } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return '时薪 20/30，休息 60 分钟';
  });

  await run('WLG-03', '计工', '跨夜班工时结算', { pre: '配置已保存', steps: '22:00-06:00 休息60', expected: '正常7小时，加班0' }, async () => {
    const r = await api('POST', '/api/worklog', { token: tokens.parent, body: { work_date: '2026-11-01', clock_in: '22:00', clock_out: '06:00', break_minutes: 60 } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    must(r.json.data.settled.normal_hours === 7 && r.json.data.settled.overtime_hours === 0, '7h/0h', JSON.stringify(r.json.data.settled));
    ids.worklog1 = r.json.data.id;
    return `正常${r.json.data.settled.normal_hours}h 加班${r.json.data.settled.overtime_hours}h`;
  });

  await run('WLG-04', '计工', '加班工时结算', { pre: '配置已保存', steps: '08:00-22:00 休息60', expected: '正常8h 加班5h，工资310' }, async () => {
    const r = await api('POST', '/api/worklog', { token: tokens.parent, body: { work_date: '2026-11-02', clock_in: '08:00', clock_out: '22:00', break_minutes: 60 } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    must(r.json.data.settled.normal_hours === 8 && r.json.data.settled.overtime_hours === 5, '8h/5h', JSON.stringify(r.json.data.settled));
    must(r.json.data.total_pay === 310, '总工资310', r.json.data.total_pay);
    ids.worklog2 = r.json.data.id;
    return '正常8h 加班5h 工资310';
  });

  await run('WLG-05', '计工', '同一天重复记录', { pre: '2026-11-02 已有记录', steps: '再次 POST', expected: 'HTTP 409' }, async () => {
    const r = await api('POST', '/api/worklog', { token: tokens.parent, body: { work_date: '2026-11-02', clock_in: '09:00', clock_out: '18:00' } });
    must(r.status === 409, 'HTTP 409', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 409';
  });

  await run('WLG-06', '计工', '删除计工记录', { pre: '2026-11-02 记录存在', steps: 'DELETE /worklog/:id', expected: 'HTTP 200' }, async () => {
    const list = await api('GET', '/api/worklog?year=2026&month=11', { token: tokens.parent });
    const rec = list.json.data.list.find((x) => x.work_date === '2026-11-02');
    must(rec, '列表中存在该记录', '未找到 2026-11-02 记录');
    const r = await api('DELETE', `/api/worklog/${rec.id}`, { token: tokens.parent });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('MAIL-01', '邮箱', '家长发送站内信', { pre: 'role=3', steps: 'POST /mail', expected: 'HTTP 403' }, async () => {
    const r = await api('POST', '/api/mail', { token: tokens.parent, body: { receiver_ids: [users.childA.id], title: 't', content: 'c' } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('MAIL-02', '邮箱', '发送邮件缺少收件人', { pre: 'role=4', steps: 'POST /mail 无收件人', expected: 'HTTP 400' }, async () => {
    const r = await api('POST', '/api/mail', { token: tokens.admin, body: { title: '无收件人', content: '内容' } });
    must(r.status === 400, 'HTTP 400', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 400';
  });

  await run('MAIL-03', '邮箱', '管理员发送站内信', { pre: 'role=4', steps: 'POST /mail', expected: 'HTTP 200' }, async () => {
    const r = await api('POST', '/api/mail', { token: tokens.admin, body: { receiver_ids: [users.childA.id], title: '自动化测试邮件', content: '测试正文' } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return '发送成功';
  });

  await run('MAIL-04', '邮箱', '收件箱查看与已读', { pre: 'childA收到邮件', steps: 'GET /mail/list 后标记已读', expected: '列表包含邮件且可标记已读' }, async () => {
    const list = await api('GET', '/api/mail/list', { token: tokens.childA });
    must(list.status === 200, 'HTTP 200', `${list.status}`);
    const mail = list.json.data.list.find((m) => m.title === '自动化测试邮件');
    must(mail, '收件箱包含邮件', '未找到邮件');
    const rd = await api('PUT', `/api/mail/${mail.id}/read`, { token: tokens.childA });
    must(rd.status === 200, '标记已读 200', `${rd.status}`);
    return '邮件已读';
  });
}

// ============ 15. 软件/应用更新/配置/审计/系统 ============
async function testSystemModules() {
  console.log('\n== 15. 软件下载 / 应用更新 / 配置 / 审计 / 系统 ==');
  await run('SFT-01', '软件', '平台列表免登录', { pre: '无token', steps: 'GET /software/platforms', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', '/api/software/platforms');
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    return 'HTTP 200';
  });

  await run('SFT-02', '软件', '软件列表需登录', { pre: '无token', steps: 'GET /software/list', expected: 'HTTP 401' }, async () => {
    const r = await api('GET', '/api/software/list');
    must(r.status === 401, 'HTTP 401', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 401';
  });

  await run('APP-01', '应用更新', '最新版本接口免登录', { pre: '无token', steps: 'GET /appupdate/latest', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', '/api/appupdate/latest');
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    return 'HTTP 200';
  });

  await run('APP-02', '应用更新', '下载不存在的版本', { pre: '无token', steps: 'GET /download/999999', expected: 'HTTP 404' }, async () => {
    const r = await api('GET', '/api/appupdate/download/999999');
    must(r.status === 404, 'HTTP 404', `${r.status}`);
    return 'HTTP 404';
  });

  await run('CFG-01', '配置', '公开配置免登录', { pre: '无token', steps: 'GET /config/public', expected: 'HTTP 200 含 site_name' }, async () => {
    const r = await api('GET', '/api/config/public');
    must(r.status === 200 && r.json.data.site_name, 'HTTP 200 含 site_name', JSON.stringify(r.json?.data));
    return 'site_name=' + r.json.data.site_name;
  });

  await run('CFG-02', '配置', '家长更新系统配置', { pre: 'role=3', steps: 'PUT /config', expected: 'HTTP 403' }, async () => {
    const r = await api('PUT', '/api/config', { token: tokens.parent, body: { configs: { site_name: '越权改名' } } });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('CFG-03', '配置', '管理员读取并更新配置', { pre: 'role=4', steps: 'GET 后 PUT 再恢复', expected: '均 HTTP 200' }, async () => {
    const g = await api('GET', '/api/config', { token: tokens.admin });
    must(g.status === 200, '读取 200', `${g.status}`);
    const u = await api('PUT', '/api/config', { token: tokens.admin, body: { configs: { site_name: '吾家测试站' } } });
    must(u.status === 200, '更新 200', `${u.status} ${u.json?.message || u.text}`);
    const pub = await api('GET', '/api/config/public');
    must(pub.json.data.site_name === '吾家测试站', '公开配置已更新', pub.json.data.site_name);
    await api('PUT', '/api/config', { token: tokens.admin, body: { configs: { site_name: '吾家 · FamilyHub' } } });
    return '更新并已恢复默认';
  });

  await run('AUD-01', '审计', '家长查看操作日志', { pre: 'role=3', steps: 'GET /audit', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/audit', { token: tokens.parent });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('AUD-02', '审计', '管理员查看操作日志', { pre: 'role=4', steps: 'GET /audit?pageSize=10', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', '/api/audit?page=1&pageSize=10', { token: tokens.admin });
    must(r.status === 200 && r.json.data, 'HTTP 200 有数据', `${r.status} ${r.json?.message || r.text}`);
    return `返回 ${r.json.data.list?.length ?? 0} 条`;
  });

  await run('AUD-03', '审计', '日志敏感字段脱敏', { pre: '刚执行登录', steps: '查询登录日志内容', expected: '不包含明文密码', severity: '高' }, async () => {
    const r = await api('GET', '/api/audit?page=1&pageSize=50', { token: tokens.admin });
    must(r.status === 200, 'HTTP 200', `${r.status}`);
    const raw = JSON.stringify(r.json);
    must(!raw.includes('Test@1234') && !raw.includes('Family@2026'), '不含明文密码', '日志中出现明文密码');
    return '未发现明文密码';
  });

  await run('AUD-04', '审计', '前端埋点上报', { pre: '已登录', steps: 'POST /audit/track', expected: 'HTTP 200' }, async () => {
    const r = await api('POST', '/api/audit/track', { token: tokens.childA, body: { events: [{ type: 'view', path: '/home', label: '首页' }] } });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('SYS-01', '系统', '家长查询系统状态', { pre: 'role=3', steps: 'GET /system/status', expected: 'HTTP 403' }, async () => {
    const r = await api('GET', '/api/system/status', { token: tokens.parent });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });

  await run('SYS-02', '系统', '服务器管理员查询系统状态', { pre: 'is_server_admin=1', steps: 'GET /system/status', expected: 'HTTP 200' }, async () => {
    const r = await api('GET', '/api/system/status', { token: tokens.srvadmin });
    must(r.status === 200, 'HTTP 200', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 200';
  });

  await run('SYS-03', '系统', '非管理员调用关机接口', { pre: 'role=3', steps: 'POST /system/shutdown', expected: 'HTTP 403（不实际执行）' }, async () => {
    const r = await api('POST', '/api/system/shutdown', { token: tokens.parent, body: {} });
    must(r.status === 403, 'HTTP 403', `${r.status} ${r.json?.message || r.text}`);
    return 'HTTP 403';
  });
}

// ============ 16. 安全 ============
async function testSecurity() {
  console.log('\n== 16. 安全专项 ==');
  await run('SEC-01', '安全', '登录SQL注入', { pre: '无', steps: "phone=' OR 1=1 --", expected: '不登录成功', severity: '高' }, async () => {
    const r = await api('POST', '/api/auth/login', { body: { phone: "' OR 1=1 --", password: 'x' } });
    must(r.status !== 200, '非200', `HTTP ${r.status} 登录被绕过`);
    return 'HTTP ' + r.status;
  });

  await run('SEC-02', '安全', 'JWT alg=none 绕过', { pre: '无', steps: '构造 alg=none 的JWT', expected: 'HTTP 401', severity: '高' }, async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ id: 1, phone: 'admin', role: 4 })).toString('base64url');
    const r = await api('GET', '/api/auth/me', { token: `${header}.${payload}.` });
    must(r.status === 401, 'HTTP 401', `HTTP ${r.status} 绕过成功`);
    return 'HTTP 401';
  });

  await run('SEC-03', '安全', '静态目录路径穿越', { pre: '无', steps: 'GET /uploads/%2e%2e/data/familyhub.db', expected: '404 或 403，不能下载数据库', severity: '高' }, async () => {
    const r = await api('GET', '/uploads/%2e%2e/data/familyhub.db', { binary: true });
    must(r.status === 404 || r.status === 403 || r.status === 400, '拒绝访问', `HTTP ${r.status}，返回 ${r.buf?.length} 字节`);
    return 'HTTP ' + r.status;
  });

  await run('SEC-04', '安全', 'CORS来源限制', { pre: '任意来源', steps: '带 Origin: http://evil.com 请求', expected: '不允许任意来源（ACAO 应为具体域名）', severity: '中' }, async () => {
    const r = await api('GET', '/api/health', { headers: { Origin: 'http://evil.com' } });
    const acao = r.headers.get('access-control-allow-origin');
    must(!acao || acao !== '*', '未返回 ACAO:*', 'ACAO=' + acao);
    return 'ACAO=' + acao;
  });

  await run('SEC-05', '安全', '畸形JSON请求', { pre: '无', steps: '发送 {bad json', expected: 'HTTP 400' }, async () => {
    const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"phone":' });
    must(r.status === 400, 'HTTP 400', 'HTTP ' + r.status);
    return 'HTTP 400';
  });

  await run('SEC-06', '安全', '未知API路由响应格式', { pre: '已登录', steps: 'GET /api/not-exist', expected: 'HTTP 404 且 JSON 格式', severity: '低' }, async () => {
    const r = await api('GET', '/api/not-exist', { token: tokens.admin });
    must(r.status === 404, 'HTTP 404', 'HTTP ' + r.status);
    must(r.ct.includes('json'), 'JSON 响应', r.ct + '：' + (r.text || '').slice(0, 60));
    return 'HTTP 404 JSON';
  });

  await run('SEC-07', '安全', '安全响应头', { pre: '无', steps: '检查响应头', expected: '包含 X-Content-Type-Options 等基础安全头', severity: '低' }, async () => {
    const r = await api('GET', '/api/health');
    const xcto = r.headers.get('x-content-type-options');
    must(xcto === 'nosniff', 'X-Content-Type-Options: nosniff', '缺失该响应头');
    return 'x-content-type-options=' + xcto;
  });

  await run('SEC-08', '安全', '密码以哈希形式存储', { pre: '账号已注册', steps: '查询 sys_user.password', expected: 'bcrypt 哈希（$2 开头），非明文', severity: '高' }, async () => {
    const row = dbQuery('SELECT password FROM sys_user WHERE id = ?', [users.childA.id]);
    must(row && /^\$2[aby]\$/.test(row.password), 'bcrypt 哈希', '存储值：' + row?.password);
    must(!row.password.includes('Test@1234'), '不含明文密码', '存在明文');
    return 'bcrypt 哈希存储';
  });

  await run('SEC-09', '安全', '默认JWT密钥可伪造管理员令牌', { pre: '服务未配置 JWT_SECRET', steps: '用默认密钥签发 role=4 令牌访问 /me', expected: '默认密钥不被接受（HTTP 401）', severity: '高' }, async () => {
    const forged = jwt.sign({ id: users.admin.id, phone: 'admin', role: 4 }, 'familyhub-secret-key-2026', { expiresIn: '1h' });
    const r = await api('GET', '/api/auth/me', { token: forged });
    must(r.status === 401, 'HTTP 401', `HTTP ${r.status}：默认密钥签发的管理员令牌被接受`);
    return 'HTTP 401';
  });
}

// ============ 17. 实时推送 ============
async function testRealtime() {
  console.log('\n== 17. SSE 实时推送 ==');
  await run('RTC-01', '实时', '无token连接SSE', { pre: '无', steps: 'GET /realtime/events', expected: 'HTTP 401' }, async () => {
    const r = await api('GET', '/api/realtime/events');
    must(r.status === 401, 'HTTP 401', 'HTTP ' + r.status);
    return 'HTTP 401';
  });

  await run('RTC-02', '实时', '登录后接收公告广播', { pre: '管理员已登录', steps: '建立SSE后发布公告', expected: '3秒内收到 event: policy' }, async () => {
    const ctrl = new AbortController();
    const res = await fetch(`${BASE}/api/realtime/events?token=${tokens.admin}`, { signal: ctrl.signal });
    must(res.status === 200, 'SSE 200', 'HTTP ' + res.status);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let text = '';
    const waitFor = (async () => {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        if (text.includes('event: policy')) break;
      }
    })();
    await new Promise((r) => setTimeout(r, 200));
    await api('POST', '/api/policy', { token: tokens.parent, body: { title: 'SSE测试公告', content: '<p>x</p>', is_public: 1 } });
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('3秒内未收到 policy 事件')), 3000));
    await Promise.race([waitFor, timeout]);
    ctrl.abort();
    return '收到 policy 广播';
  });

  await run('RTC-03', '实时', '禁用账号连接SSE', { pre: '账号已禁用', steps: '用禁用账号token连接', expected: 'HTTP 401' }, async () => {
    const r = await api('GET', `/api/realtime/events?token=${tokens.disabled}`);
    must(r.status === 401, 'HTTP 401', 'HTTP ' + r.status);
    return 'HTTP 401';
  });
}

// ============ 18. 性能 ============
async function testPerf() {
  console.log('\n== 18. 基础性能 ==');
  await run('PERF-01', '性能', '公告列表响应时间', { pre: '约100条内数据', steps: '连续5次 GET /api/policy', expected: '平均响应 < 200ms', severity: '低' }, async () => {
    const times = [];
    for (let i = 0; i < 5; i++) {
      const t = Date.now();
      const r = await api('GET', '/api/policy?page=1&pageSize=20', { token: tokens.parent });
      must(r.status === 200, 'HTTP 200', `${r.status}`);
      times.push(Date.now() - t);
    }
    const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
    must(avg < 200, '平均 < 200ms', `平均 ${avg}ms`);
    return `平均 ${avg}ms（样本 ${times.join('/')}）`;
  });

  await run('PERF-02', '性能', '云盘列表响应时间', { pre: '家庭云盘数据', steps: '连续5次 GET /api/cloud/family', expected: '平均响应 < 300ms', severity: '低' }, async () => {
    const times = [];
    for (let i = 0; i < 5; i++) {
      const t = Date.now();
      const r = await api('GET', '/api/cloud/family', { token: tokens.childA });
      must(r.status === 200, 'HTTP 200', `${r.status}`);
      times.push(Date.now() - t);
    }
    const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
    must(avg < 300, '平均 < 300ms', `平均 ${avg}ms`);
    return `平均 ${avg}ms`;
  });
}

// ============ 汇总 ============
function summarize() {
  const total = results.length;
  const pass = results.filter((r) => r.status === '通过').length;
  const fail = total - pass;
  const byModule = {};
  for (const r of results) {
    byModule[r.module] ||= { total: 0, pass: 0, fail: 0 };
    byModule[r.module].total++;
    if (r.status === '通过') byModule[r.module].pass++; else byModule[r.module].fail++;
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    base: BASE,
    total, pass, fail,
    passRate: total ? +(pass / total * 100).toFixed(1) : 0,
    byModule
  };
  fs.writeFileSync(OUT, JSON.stringify({ summary, results }, null, 2), 'utf8');
  console.log('\n================ 测试结果 ================');
  console.log(`用例 ${total} 个，通过 ${pass}，失败 ${fail}，通过率 ${summary.passRate}%`);
  for (const [m, v] of Object.entries(byModule)) console.log(`  ${m}: ${v.pass}/${v.total}`);
  if (fail) {
    console.log('\n失败用例：');
    for (const r of results.filter((x) => x.status === '失败')) console.log(`  [${r.id}] ${r.title} -> ${r.actual}`);
  }
  console.log('\n结果文件：' + OUT);
}

async function main() {
  console.log(`测试目标：${BASE}`);
  await setup();
  await testAuth();
  await testRBAC();
  await testPolicy();
  await testTask();
  await testPurchase();
  await testVote();
  await testAlbum();
  await testCloud();
  await testSchedule();
  await testAccounting();
  await testHousework();
  await testFeedbackMessage();
  await testUser();
  await testSideModules();
  await testSystemModules();
  await testSecurity();
  await testRealtime();
  await testPerf();
  summarize();
  if (results.some((r) => r.status === '失败')) process.exitCode = 1;
}

main()
  .catch((e) => {
    console.error('测试执行异常：', e);
    if (currentCase) console.error('最后用例：', currentCase);
    process.exitCode = 2;
  })
  .finally(() => iso.stop());
