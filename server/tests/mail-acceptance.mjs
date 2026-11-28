/**
 * 邮箱通知模块验收补充套件（测试组）
 * 目标：覆盖开发组 10 条自测之外的需求点，不修改业务代码。
 * 环境：本地假 SMTP + 生产库只读快照隔离实例，零生产写入。
 */
import net from 'node:net'
import path from 'node:path'
import fs from 'node:fs'
import jwt from 'jsonwebtoken'
import Database from 'better-sqlite3'
import bcrypt from 'bcryptjs'
import { startIsolated } from './lib/isolated-server.mjs'

const MAIL_SECRET = 'a'.repeat(64)
const SIGN_OPTIONS = {
  algorithm: 'HS256',
  issuer: 'familyhub',
  audience: 'familyhub-client',
  expiresIn: '7d'
}

process.env.MAIL_SECRET = MAIL_SECRET

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 最小假 SMTP：支持 EHLO / AUTH LOGIN / MAIL / RCPT / DATA / QUIT */
function createFakeSmtp() {
  const messages = []
  const server = net.createServer((socket) => {
    socket.write('220 fake-smtp ESMTP ready\r\n')
    let lineBuf = ''
    let mode = 'cmd'
    let current = []
    let authState = null

    const send = (line) => socket.write(`${line}\r\n`)

    const handleLine = (line) => {
      if (mode === 'data') {
        if (line === '.') {
          messages.push(current.join('\n'))
          current = []
          mode = 'cmd'
          send('250 2.0.0 Ok: queued')
        } else {
          current.push(line.startsWith('..') ? line.slice(1) : line)
        }
        return
      }

      if (authState === 'user') {
        authState = 'pass'
        send('334 UGFzc3dvcmQ6')
        return
      }
      if (authState === 'pass' || authState === 'plain') {
        authState = null
        send('235 2.7.0 Authentication successful')
        return
      }

      const [rawCmd, ...rest] = line.split(' ')
      const cmd = String(rawCmd || '').toUpperCase()
      const arg = rest.join(' ')
      if (cmd === 'EHLO') {
        send('250-fake-smtp')
        send('250-AUTH PLAIN LOGIN')
        send('250 OK')
      } else if (cmd === 'HELO') {
        send('250 fake-smtp')
      } else if (cmd === 'AUTH') {
        const mech = String(arg || '').toUpperCase()
        if (mech.startsWith('PLAIN')) {
          if (arg.length > 6) send('235 2.7.0 Authentication successful')
          else { authState = 'plain'; send('334 ') }
        } else if (mech.startsWith('LOGIN')) {
          authState = 'user'
          send('334 VXNlcm5hbWU6')
        } else {
          send('504 Unsupported auth mechanism')
        }
      } else if (cmd === 'MAIL' || cmd === 'RCPT' || cmd === 'RSET' || cmd === 'NOOP') {
        send('250 OK')
      } else if (cmd === 'DATA') {
        mode = 'data'
        current = []
        send('354 End data with <CR><LF>.<CR><LF>')
      } else if (cmd === 'QUIT') {
        send('221 Bye')
        socket.end()
      } else {
        send('250 OK')
      }
    }

    socket.on('data', (chunk) => {
      lineBuf += chunk.toString('utf8')
      let idx
      while ((idx = lineBuf.indexOf('\r\n')) >= 0) {
        const line = lineBuf.slice(0, idx)
        lineBuf = lineBuf.slice(idx + 2)
        try { handleLine(line) } catch { /* 假 SMTP 不因客户端异常中断 */ }
      }
    })
    socket.on('error', () => {})
  })

  return {
    server,
    messages,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
      return server.address().port
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve))
    }
  }
}

const fake = createFakeSmtp()
const fakePort = await fake.start()

let iso
let DB_PATH
let JWT_SECRET
const results = []

function must(cond, expected, actual) {
  if (!cond) throw new Error(`期望：${expected}；实际：${actual}`)
}

function dbQuery(sql, params = []) {
  const db = new Database(DB_PATH, { readonly: true })
  try { return db.prepare(sql).get(...params) } finally { db.close() }
}

function dbAll(sql, params = []) {
  const db = new Database(DB_PATH, { readonly: true })
  try { return db.prepare(sql).all(...params) } finally { db.close() }
}

function dbWrite(sql, params = []) {
  const db = new Database(DB_PATH)
  try { return db.prepare(sql).run(...params) } finally { db.close() }
}

async function api(method, p, { token, body } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  let payload
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const res = await fetch(iso.base + p, { method, headers, body: payload, redirect: 'manual' })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* 非 JSON */ }
  return { status: res.status, json, text }
}

function tokenFor(id, role, secret = JWT_SECRET) {
  return jwt.sign({ id, phone: `u${id}`, role }, secret, SIGN_OPTIONS)
}

async function run(id, title, fn) {
  try {
    const detail = await fn()
    results.push({ id, title, status: 'PASS', detail: detail || '' })
    console.log(`  PASS ${id} ${title}`)
  } catch (err) {
    results.push({ id, title, status: 'FAIL', detail: err.message })
    console.log(`  FAIL ${id} ${title} -> ${err.message}`)
  }
}

async function waitMessages(count, timeout = 6000) {
  const t0 = Date.now()
  while (fake.messages.length < count && Date.now() - t0 < timeout) await sleep(100)
  return fake.messages.length
}

async function waitOutbox(policyId, timeout = 8000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    const row = dbQuery('SELECT status FROM mail_outbox WHERE policy_id = ? ORDER BY id DESC LIMIT 1', [policyId])
    if (row && ['sent', 'failed', 'dead'].includes(row.status)) return row.status
    await sleep(100)
  }
  return dbQuery('SELECT status FROM mail_outbox WHERE policy_id = ? ORDER BY id DESC LIMIT 1', [policyId])?.status || 'none'
}

try {
  iso = await startIsolated({ suite: 'mail-acceptance', port: 8803 })
  JWT_SECRET = iso.secret
  DB_PATH = path.join(iso.runtimeDir, 'data', 'familyhub.db')

  // 隔离库内清理历史邮箱/配置/队列，保证用例可控；生产库只读快照零写入
  dbWrite('UPDATE sys_user SET email = NULL')
  dbWrite('DELETE FROM mail_settings')
  dbWrite('DELETE FROM mail_outbox')

  const admin = dbQuery("SELECT id FROM sys_user WHERE phone = 'admin'").id
  const adminToken = tokenFor(admin, 4)
  const hash = bcrypt.hashSync('Test@1234', 4)

  const seed = [
    ['13922220001', '验收成员A', 1, 1, 0],
    ['13922220002', '验收成员B', 1, 1, 0],
    ['13922220003', '验收停用成员', 1, 0, 0],
    ['13922220004', '验收家长', 3, 1, 0],
    ['13922220005', '验收服务器管理员', 3, 1, 1]
  ]
  for (const [phone, username, role, status, isServerAdmin] of seed) {
    dbWrite('DELETE FROM sys_user WHERE phone = ?', [phone])
    dbWrite(
      `INSERT INTO sys_user (username, phone, password, role, status, is_server_admin)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [username, phone, hash, role, status, isServerAdmin]
    )
  }

  const member = dbQuery("SELECT id FROM sys_user WHERE phone = '13922220001'").id
  const memberB = dbQuery("SELECT id FROM sys_user WHERE phone = '13922220002'").id
  const disabled = dbQuery("SELECT id FROM sys_user WHERE phone = '13922220003'").id
  const parent = dbQuery("SELECT id FROM sys_user WHERE phone = '13922220004'").id
  const serverAdmin = dbQuery("SELECT id FROM sys_user WHERE phone = '13922220005'").id

  const memberToken = tokenFor(member, 1)
  const disabledToken = tokenFor(disabled, 1)
  const parentToken = tokenFor(parent, 3)
  const serverAdminToken = tokenFor(serverAdmin, 3)

  const baseConfig = {
    enabled: 1,
    host: '127.0.0.1',
    port: fakePort,
    secure: 0,
    user: 'sender@example.com',
    auth_code: 'acceptance-auth-code-456',
    from_name: '吾家验收'
  }

  console.log('\n== 邮箱通知验收补充用例（假 SMTP，隔离库） ==')

  await run('ACC-MAIL-01', 'F1 权限：管理员写接口也必须是 auth(4)，服务器管理员/家长 403', async () => {
    const saveAdmin = await api('PUT', '/api/mail/settings', { token: adminToken, body: baseConfig })
    must(saveAdmin.status === 200, 200, `${saveAdmin.status} ${saveAdmin.text}`)

    for (const [name, token] of [['家长', parentToken], ['服务器管理员', serverAdminToken]]) {
      const put = await api('PUT', '/api/mail/settings', { token, body: baseConfig })
      must(put.status === 403, `${name} PUT 403`, put.status)
      const bind = await api('GET', '/api/mail/settings/bindings', { token })
      must(bind.status === 403, `${name} bindings 403`, bind.status)
      const test = await api('POST', '/api/mail/settings/test', { token, body: { to: 'x@example.com' } })
      must(test.status === 403, `${name} test 403`, test.status)
      const outbox = await api('GET', '/api/mail/settings/outbox', { token })
      must(outbox.status === 403, `${name} outbox 403`, outbox.status)
    }
    return '超管 200；家长/服务器管理员所有邮箱管理接口 403'
  })

  await run('ACC-MAIL-02', 'F2 服务端校验：端口/发信邮箱/空授权码全部 400，不产生 500', async () => {
    const p0 = await api('PUT', '/api/mail/settings', { token: adminToken, body: { ...baseConfig, port: 0 } })
    must(p0.status === 400, 400, p0.status)
    const p70000 = await api('PUT', '/api/mail/settings', { token: adminToken, body: { ...baseConfig, port: 70000 } })
    must(p70000.status === 400, 400, p70000.status)
    const badUser = await api('PUT', '/api/mail/settings', { token: adminToken, body: { ...baseConfig, user: 'not-an-email' } })
    must(badUser.status === 400, 400, badUser.status)

    dbWrite('DELETE FROM mail_settings')
    const noCode = await api('PUT', '/api/mail/settings', {
      token: adminToken,
      body: { ...baseConfig, auth_code: '' }
    })
    must(noCode.status === 400, 400, `${noCode.status} ${noCode.text}`)
    return '端口 0/70000、非法发信邮箱、启用但无授权码均 400'
  })

  await run('ACC-MAIL-03', 'F2 授权码留空保留旧值，测试邮件可继续发送', async () => {
    const save = await api('PUT', '/api/mail/settings', { token: adminToken, body: baseConfig })
    must(save.status === 200, 200, save.status)
    const encBefore = dbQuery('SELECT auth_code_enc AS enc FROM mail_settings WHERE id = 1').enc
    const blank = await api('PUT', '/api/mail/settings', {
      token: adminToken,
      body: { ...baseConfig, auth_code: '' }
    })
    must(blank.status === 200, 200, blank.status)
    const encAfter = dbQuery('SELECT auth_code_enc AS enc FROM mail_settings WHERE id = 1').enc
    must(encAfter === encBefore, '密文未变（保留旧授权码）', '密文发生变化')

    fake.messages.length = 0
    const test = await api('POST', '/api/mail/settings/test', {
      token: adminToken,
      body: { to: 'acceptance@example.com' }
    })
    must(test.status === 200, 200, `${test.status} ${test.text}`)
    await waitMessages(1)
    must(fake.messages.length === 1, '1 封测试邮件', fake.messages.length)
    return '留空保留旧密文；测试邮件发送成功'
  })

  await run('ACC-MAIL-04', 'F3 绑定列表只列启用成员（停用成员不应出现在可绑定列表）', async () => {
    const bind = await api('PUT', '/api/mail/settings/bindings', {
      token: adminToken,
      body: { bindings: [
        { id: member, email: 'member-a@example.com' },
        { id: disabled, email: 'disabled@example.com' }
      ] }
    })
    must(bind.status === 200, 200, `${bind.status} ${bind.text}`)
    const list = await api('GET', '/api/mail/settings/bindings', { token: adminToken })
    must(list.status === 200, 200, list.status)
    const ids = (list.json.data || []).map((u) => u.id)
    must(!ids.includes(disabled), '停用成员不返回', `返回了停用成员 ${disabled}`)
    return `返回 ${ids.length} 个启用成员`
  })

  await run('ACC-MAIL-05', 'F3 留空解绑：成员邮箱写回 NULL', async () => {
    const bind = await api('PUT', '/api/mail/settings/bindings', {
      token: adminToken,
      body: { bindings: [{ id: member, email: 'member-a@example.com' }] }
    })
    must(bind.status === 200, 200, bind.status)
    const clear = await api('PUT', '/api/mail/settings/bindings', {
      token: adminToken,
      body: { bindings: [{ id: member, email: '' }] }
    })
    must(clear.status === 200, 200, clear.status)
    const row = dbQuery('SELECT email FROM sys_user WHERE id = ?', [member])
    must(row.email == null, 'email 为 NULL', row.email)
    return '留空后数据库为 NULL'
  })

  await run('ACC-MAIL-06', 'F4 个人自助绑定：管理端能看到同一份数据，/auth/me 也回显', async () => {
    const self = await api('PUT', '/api/user/email', {
      token: memberToken,
      body: { id: memberB, email: 'member-a@example.com' }
    })
    must(self.status === 200, 200, `${self.status} ${self.text}`)
    const rowA = dbQuery('SELECT email FROM sys_user WHERE id = ?', [member])
    const rowB = dbQuery('SELECT email FROM sys_user WHERE id = ?', [memberB])
    must(rowA.email === 'member-a@example.com', '只改本人', rowA.email)
    must(rowB.email == null, '未改 B', rowB.email)

    const adminList = await api('GET', '/api/mail/settings/bindings', { token: adminToken })
    const inAdmin = (adminList.json.data || []).find((u) => u.id === member)
    must(inAdmin?.email === 'member-a@example.com', '管理端同步', inAdmin?.email)

    const me = await api('GET', '/api/auth/me', { token: memberToken })
    must(me.status === 200, 200, me.status)
    must(me.json.data.email === 'member-a@example.com', '/me 回显邮箱', me.json.data.email)
    return '自助绑定只改本人；管理端与 /me 同步'
  })

  await run('ACC-MAIL-07', 'F5 用户管理邮箱列仅超管可见：家长 role=3 不应拿到 email 字段', async () => {
    const r = await api('GET', '/api/user?pageSize=100', { token: parentToken })
    must(r.status === 200, 200, r.status)
    const rows = r.json.data.list || []
    const leaked = rows.filter((u) => Object.prototype.hasOwnProperty.call(u, 'email'))
    must(leaked.length === 0, 'role=3 返回体无 email', `${leaked.length} 行包含 email`)
    return '家长列表无 email 字段'
  })

  await run('ACC-MAIL-08', 'F2 测试邮件收件人留空时回退到当前管理员已绑定邮箱', async () => {
    const bindAdmin = await api('PUT', '/api/user/email', {
      token: adminToken,
      body: { email: 'admin-test@example.com' }
    })
    must(bindAdmin.status === 200, 200, `${bindAdmin.status} ${bindAdmin.text}`)
    fake.messages.length = 0
    const test = await api('POST', '/api/mail/settings/test', { token: adminToken, body: { to: '' } })
    must(test.status === 200, 200, `${test.status} ${test.text}`)
    await waitMessages(1)
    must(fake.messages.length === 1, '1 封测试邮件', fake.messages.length)
    must(fake.messages[0].includes('admin-test@example.com'), '收件人为管理员绑定邮箱', fake.messages[0].slice(0, 120))
    return '空 to 回退到管理员邮箱'
  })

  await run('ACC-MAIL-09', 'F6 全局开关关闭：单条公告勾选发邮件也不入队', async () => {
    const off = await api('PUT', '/api/mail/settings', { token: adminToken, body: { ...baseConfig, enabled: 0 } })
    must(off.status === 200, 200, off.status)
    const r = await api('POST', '/api/policy', {
      token: adminToken,
      body: { title: '全局关闭公告', content: '<p>不应发邮件</p>', send_mail: 1, request_id: 'acc-mail-off' }
    })
    must(r.status === 200 && r.json.code === 0, 200, `${r.status} ${r.text}`)
    await sleep(700)
    const n = dbQuery('SELECT COUNT(*) AS n FROM mail_outbox WHERE policy_id = ?', [r.json.data.id]).n
    must(n === 0, '无 outbox 记录', n)
    const on = await api('PUT', '/api/mail/settings', { token: adminToken, body: baseConfig })
    must(on.status === 200, 200, on.status)
    return '全局关闭时未入队'
  })

  await run('ACC-MAIL-10', 'F6 失败隔离与脱敏：SMTP 失败只写队列，公告仍成功，错误不含授权码', async () => {
    const cfg = await api('PUT', '/api/mail/settings', {
      token: adminToken,
      body: { ...baseConfig, port: 1 }
    })
    must(cfg.status === 200, 200, cfg.status)
    fake.messages.length = 0
    const r = await api('POST', '/api/policy', {
      token: adminToken,
      body: { title: '验收 SMTP 失败', content: '<p>公告仍要成功</p>', send_mail: 1, request_id: 'acc-mail-fail' }
    })
    must(r.status === 200 && r.json.code === 0, 200, `${r.status} ${r.text}`)
    const policy = dbQuery('SELECT title FROM family_policy WHERE id = ?', [r.json.data.id])
    must(policy?.title === '验收 SMTP 失败', '公告落库', policy?.title)
    const status = await waitOutbox(r.json.data.id)
    must(['failed', 'dead'].includes(status), '队列记录失败', status)
    const outbox = dbAll('SELECT error FROM mail_outbox WHERE policy_id = ?', [r.json.data.id])
    for (const row of outbox) {
      must(!String(row.error || '').includes('acceptance-auth-code-456'), 'outbox 错误不含授权码', row.error)
    }
    const audit = dbAll(
      "SELECT detail FROM sys_audit_log WHERE path = '/api/mail/settings' AND detail LIKE '%acceptance-auth%' ORDER BY id DESC LIMIT 5"
    )
    must(audit.length === 0, '审计日志不含授权码', `${audit.length} 条命中`)
    await api('PUT', '/api/mail/settings', { token: adminToken, body: baseConfig })
    return '公告 200，队列 failed，错误与审计均无授权码'
  })

  await run('ACC-MAIL-11', 'F6 request_id 幂等：同一请求重复提交不新增公告/不重复入队', async () => {
    fake.messages.length = 0
    const requestId = `acc-idem-${Date.now()}`
    const first = await api('POST', '/api/policy', {
      token: adminToken,
      body: { title: '幂等验收公告', content: '<p>只发一次</p>', send_mail: 1, request_id: requestId }
    })
    must(first.status === 200 && first.json.code === 0, 200, `${first.status} ${first.text}`)
    const policyId = first.json.data.id
    const outboxAfterFirst = dbQuery('SELECT COUNT(*) AS n FROM mail_outbox WHERE policy_id = ?', [policyId]).n
    must(outboxAfterFirst >= 1, '首次发布已入队', outboxAfterFirst)
    const beforePolicy = dbQuery('SELECT COUNT(*) AS n FROM family_policy').n
    const second = await api('POST', '/api/policy', {
      token: adminToken,
      body: { title: '幂等验收公告（重复）', content: '<p>只发一次</p>', send_mail: 1, request_id: requestId }
    })
    must(second.json?.data?.duplicate === true, 'duplicate=true', second.text)
    const afterPolicy = dbQuery('SELECT COUNT(*) AS n FROM family_policy').n
    must(afterPolicy === beforePolicy, '公告数未增加', `${beforePolicy}->${afterPolicy}`)
    const outboxAfterSecond = dbQuery('SELECT COUNT(*) AS n FROM mail_outbox WHERE policy_id = ?', [policyId]).n
    must(outboxAfterSecond === outboxAfterFirst, '重复请求未新增队列记录', `${outboxAfterFirst}->${outboxAfterSecond}`)
    return `重复请求返回同一公告，队列保持 ${outboxAfterFirst} 条`
  })

  await run('ACC-MAIL-12', '前端落地静态检查：路由 minRole=4 无 sysMenu，四个入口页存在', async () => {
    const repoRoot = path.resolve(iso.runtimeDir, '..', '..', '..', '..')
    const router = fs.readFileSync(path.join(repoRoot, 'web', 'src', 'router', 'index.js'), 'utf8')
    const mailBlock = router.slice(router.indexOf("path: 'system/mail'"), router.indexOf("path: 'software'"))
    must(/minRole:\s*4/.test(mailBlock), '邮箱路由 minRole=4', mailBlock.slice(0, 120))
    must(!/sysMenu:\s*true/.test(mailBlock), '邮箱路由无 sysMenu 例外', mailBlock.slice(0, 120))
    for (const rel of ['web/src/views/MailSettings.vue', 'web/src/views/SystemUser.vue', 'web/src/views/Profile.vue', 'web/src/views/PolicyPublish.vue']) {
      must(fs.existsSync(path.join(repoRoot, rel)), `${rel} 存在`, '不存在')
    }
    return '路由权限与页面文件检查通过'
  })
} catch (err) {
  results.push({ id: 'ACC-MAIL-SETUP', title: '测试环境准备', status: 'FAIL', detail: err.message })
  console.error('  FAIL ACC-MAIL-SETUP ->', err.message)
} finally {
  if (iso) await iso.stop()
  await fake.stop()
}

const passed = results.filter((r) => r.status === 'PASS').length
const failed = results.length - passed
if (iso) {
  fs.writeFileSync(
    path.join(iso.runtimeDir, 'mail-acceptance-results.json'),
    JSON.stringify({ passed, failed, results }, null, 2),
    'utf8'
  )
}
console.log(`\n邮箱验收补充：${passed}/${results.length} PASS，${failed} FAIL`)
process.exit(failed === 0 && results.length > 0 ? 0 : 1)
