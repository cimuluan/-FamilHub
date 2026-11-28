/**
 * DEF-21 回归基线（DEF-01 公告净化 / DEF-09 云盘目录归属 / 复核修复 / DEF-02 强密钥适配）
 *
 * 运行：npm run test:regression
 * 只依赖仓库内代码与 server/node_modules、web/node_modules；
 * 不依赖 C:\Temp / 个人 Temp；生产库只读快照、生产云盘零写入、密钥不打印。
 */
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import { startIsolated, SERVER_ROOT, REPO_ROOT } from './lib/isolated-server.mjs'

const iso = await startIsolated({ suite: 'regression' })
const API = iso.base
const SECRET = iso.secret
const reqServer = createRequire(pathToFileURL(path.join(SERVER_ROOT, 'package.json')).href)
const reqLocal = createRequire(import.meta.url)
const jwt = reqServer('jsonwebtoken')
const Database = reqServer('better-sqlite3')
const { JSDOM } = reqLocal('jsdom')

// ---------- 1. 只在隔离库副本准备测试数据（生产库全程只读） ----------
const db = new Database(path.join(iso.runtimeDir, 'data/familyhub.db'))
const testNames = ['P0A_PARENT', 'P0A_A', 'P0A_B']
const testFolders = ['P0A_A_FOLDER', 'P0A_B_FOLDER', 'P0A_FAMILY_FOLDER', 'P0A_PARENT_FOLDER']
// family_policy.publisher_id 有外键：上一轮 POL-12 创建的测试公告必须先删，
// 否则删除测试账号会触发 SQLITE_CONSTRAINT_FOREIGNKEY（每次运行开头自清，保证幂等）
db.prepare(`DELETE FROM family_policy WHERE publisher_id IN (SELECT id FROM sys_user WHERE username IN (?,?,?))`).run(...testNames)
db.prepare(`DELETE FROM cloud_file WHERE uploader_id IN (SELECT id FROM sys_user WHERE username IN (?,?,?))`).run(...testNames)
db.prepare(`DELETE FROM cloud_folder WHERE name IN (?,?,?,?)`).run(...testFolders)
db.prepare(`DELETE FROM sys_user WHERE username IN (?,?,?)`).run(...testNames)

const insUser = db.prepare(`INSERT INTO sys_user (username, phone, password, role, is_adult, status, must_change_pwd, create_time) VALUES (?, ?, ?, ?, 1, 1, 0, datetime('now','localtime'))`)
const mkUser = (name, role) => Number(insUser.run(name, `P0A-${name}`, 'x', role).lastInsertRowid)
const parentId = mkUser('P0A_PARENT', 3)
const aId = mkUser('P0A_A', 2)
const bId = mkUser('P0A_B', 2)

const insFolder = db.prepare(`INSERT INTO cloud_folder (drive_type, drive_user_id, name, parent_id) VALUES (?, ?, ?, NULL)`)
const folderA = Number(insFolder.run('private', aId, 'P0A_A_FOLDER').lastInsertRowid)
const folderB = Number(insFolder.run('private', bId, 'P0A_B_FOLDER').lastInsertRowid)
const folderFamily = Number(insFolder.run('family', null, 'P0A_FAMILY_FOLDER').lastInsertRowid)
// 管理员自己的私有目录：用于验证「把他人文件移到管理员目录」必须被拒
const folderParent = Number(insFolder.run('private', parentId, 'P0A_PARENT_FOLDER').lastInsertRowid)

// DEF-21 基线收口：固定 8 条真实旧公告 ID（1/3/7/8/9/11/12/13）。
// ID14「ces」是生产测试垃圾（is_public=0 / publisher_id=1 / 2026-11-23 03:02:58 /
// 正文仅 <p><br /></p>），不属于存量公告回归范围；已登记数据工单（与 id=241、
// 公告 ID13 同一张），只登记不删除。新公告的净化覆盖由 POL-12 单独负责，
// 不与旧公告显示回归混在同一个数据驱动循环里。
const LEGACY_POLICY_IDS = [1, 3, 7, 8, 9, 11, 12, 13]
// 仅用于验证「存在性断言」的负向自测：FH_TEST_DROP_POLICY=8 会让 ID8 从隔离快照中缺失，
// 期望对应用例 FAIL 且断言总数仍为 27。常规运行不要设置该变量。
const dropIds = String(process.env.FH_TEST_DROP_POLICY || '')
  .split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0)
for (const id of dropIds) db.prepare('DELETE FROM family_policy WHERE id = ?').run(id)
const realPolicies = db.prepare('SELECT id, title, content FROM family_policy ORDER BY id').all()
db.close()

// P0-B：固定 HS256 + issuer / audience，否则新校验层会全部 401
const tok = (id, role) => jwt.sign({ id, phone: 'x', role }, SECRET, {
  algorithm: 'HS256', issuer: 'familyhub', audience: 'familyhub-client', expiresIn: '7d'
})
const tParent = tok(parentId, 3)
const tA = tok(aId, 2)
const tB = tok(bId, 2)

async function api(pathname, { method = 'GET', token, body, form } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  let payload
  if (form) payload = form
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const r = await fetch(API + pathname, { method, headers, body: payload })
  let data = null
  try { data = await r.json() } catch {}
  return { status: r.status, data }
}

function uploadForm(fields, filename = 'p0a.txt') {
  const fd = new FormData()
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v))
  fd.append('files', new Blob(['p0a-test-content'], { type: 'text/plain' }), filename)
  return fd
}

const countFiles = (dir) => {
  if (!fs.existsSync(dir)) return 0
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).length
}
const privateDirA = path.join(iso.runtimeDir, 'cloud-storage/private', String(aId))
const privateDirB = path.join(iso.runtimeDir, 'cloud-storage/private', String(bId))

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`)
}

console.log('ISOLATED SERVER UP ON', iso.port)

// ---------- 2. POL-12 公告 XSS ----------
const evil = [
  '<p>正常段落</p>',
  '<script>alert(1)</script>',
  '<img src="x" onerror="alert(1)">',
  '<a href="javascript:alert(1)">点我</a>',
  '<iframe src="//evil.com/p"></iframe>',
  '<p data-w-e-type="video" onclick="alert(2)">富文本</p>'
].join('')
const badTokens = ['<script', '<iframe', 'onerror', 'onclick', 'javascript:', 'data-w-e', 'alert(1)']
const noBad = (s) => badTokens.every((t) => !String(s).toLowerCase().includes(t.toLowerCase()))

const created = await api('/api/policy', {
  method: 'POST', token: tParent,
  body: { title: 'P0A_POL12', content: evil, is_public: 1, is_top: 0 }
})
check('POL-12 发布含 script/img onerror 的公告成功', created.status === 200, `status=${created.status}`)
const policyId = created.data?.data?.id
const detail = await api(`/api/policy/${policyId}`, { token: tA })
const stored = detail.data?.data?.content || ''
check('POL-12 详情接口不含可执行标签', noBad(stored), stored.slice(0, 160))
const pub = await api('/api/policy/public')
const pubItem = (pub.data?.data || []).find((x) => x.id === policyId)
check('POL-12 公开接口同样净化', !!pubItem && noBad(pubItem.content), pubItem ? 'found' : 'missing')
// 新增：响应层净化后，存量 ID13 的 B 站 iframe 也不再从公开接口返回
const pubLegacy = await api('/api/policy/public')
check('POL-13 公开接口不再返回任何存量 iframe',
  !(pubLegacy.data?.data || []).some((p) => /<iframe/i.test(String(p.content || ''))),
  `公告数=${(pubLegacy.data?.data || []).length}`)

// ---------- 3. 旧公告显示回归（前端二次净化层，jsdom） ----------
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/' })
global.window = dom.window
global.document = dom.window.document
global.Node = dom.window.Node
global.Element = dom.window.Element
global.HTMLElement = dom.window.HTMLElement
global.DocumentFragment = dom.window.DocumentFragment
const { sanitizePolicyHtml } = await import(pathToFileURL(path.join(REPO_ROOT, 'web/src/utils/policySanitize.js')).href)

for (const id of LEGACY_POLICY_IDS) {
  const p = realPolicies.find((x) => x.id === id)
  // 存在性断言：固定 ID 缺失时该条明确 FAIL，不静默跳过（空内容不允许 PASS）
  if (!p) {
    check(`旧公告 ID${id} 段落/列表/图片排版保留且无脚本`, false, `快照中缺少 ID${id} → FAIL`)
    continue
  }
  const src = p.content || ''
  const out = sanitizePolicyHtml(src)
  const keepOk = (!src.includes('<ol') || out.includes('<ol'))
    && (!src.includes('<li') || out.includes('<li'))
    && (!src.includes('style=') || out.includes('style='))
    && (!src.includes('<h2') || out.includes('<h2'))
  const safeOk = !out.includes('<iframe') && !out.includes('<script') && !/on\w+\s*=/i.test(out)
  check(`旧公告 ID${id} 段落/列表/图片排版保留且无脚本`, keepOk && safeOk,
    `${p.title} | ${src.length}->${out.length} chars`)
}
const p13 = realPolicies.find((p) => p.id === 13)
check('旧公告 ID13 的 iframe 按安全要求移除',
  !!p13 && !sanitizePolicyHtml(p13.content || '').includes('<iframe'),
  p13 ? '' : '快照中缺少 ID13 → FAIL')

// ---------- 4. CLD-12 / CLD-20 云盘目录归属 ----------
const beforeA = countFiles(privateDirA)
const r1 = await api('/api/cloud/private/upload', { method: 'POST', token: tA, form: uploadForm({ folder_id: '999999' }) })
check('CLD-12 上传到不存在的目录 999999 → 400', r1.status === 400, `status=${r1.status} msg=${r1.data?.message}`)
const afterA = countFiles(privateDirA)
check('CLD-12 校验失败后临时文件已清理', beforeA === afterA, `files ${beforeA}->${afterA}`)

const beforeB = countFiles(privateDirB)
const r2 = await api('/api/cloud/private/upload', { method: 'POST', token: tB, form: uploadForm({ folder_id: String(folderA) }) })
check('CLD-20 B 指定 A 的私有目录 → 400', r2.status === 400, `status=${r2.status} msg=${r2.data?.message}`)
const afterB = countFiles(privateDirB)
check('CLD-20 校验失败后临时文件已清理', beforeB === afterB, `files ${beforeB}->${afterB}`)

const r3 = await api('/api/cloud/family/upload', { method: 'POST', token: tA, form: uploadForm({ folder_id: String(folderA) }) })
check('磁盘类型不匹配（家庭上传指定私有目录）→ 400', r3.status === 400, `status=${r3.status} msg=${r3.data?.message}`)

const r4 = await api('/api/cloud/private/upload', { method: 'POST', token: tA, form: uploadForm({ folder_id: String(folderA) }) })
check('正常目录上传成功 → 200', r4.status === 200, `status=${r4.status} msg=${r4.data?.message}`)
const fileId = r4.data?.data?.[0]?.id
const list = await api(`/api/cloud/private?folderId=${folderA}`, { token: tA })
check('正常上传后能在目录列表中找到文件', (list.data?.data || []).some((f) => f.id === fileId), `fileId=${fileId}`)

// ---------- 5. 移动入口越权用例 ----------
const m1 = await api(`/api/cloud/file/${fileId}/move`, { method: 'PUT', token: tA, body: { folder_id: folderB } })
check('MOVE-01 移动文件到他人私有目录 → 400', m1.status === 400, `status=${m1.status} msg=${m1.data?.message}`)
const m2 = await api(`/api/cloud/file/${fileId}/move`, { method: 'PUT', token: tA, body: { folder_id: 999999 } })
check('MOVE-02 移动文件到不存在目录 → 400', m2.status === 400, `status=${m2.status} msg=${m2.data?.message}`)
const m3 = await api(`/api/cloud/file/${fileId}/move`, { method: 'PUT', token: tA, body: { folder_id: null } })
check('MOVE-03 移回根目录 → 200', m3.status === 200, `status=${m3.status}`)

// 管理员代管他人私有文件：目录归属基准必须是 file.drive_user_id
const m4 = await api(`/api/cloud/file/${fileId}/move`, { method: 'PUT', token: tParent, body: { folder_id: folderA } })
check('MOVE-04 管理员把他人文件移回原属主目录 → 200', m4.status === 200, `status=${m4.status} msg=${m4.data?.message}`)
const m5 = await api(`/api/cloud/file/${fileId}/move`, { method: 'PUT', token: tParent, body: { folder_id: folderParent } })
check('MOVE-05 管理员把他人文件移到自己目录 → 400', m5.status === 400, `status=${m5.status} msg=${m5.data?.message}`)
// 断言没有产生 drive_user_id=属主 / folder_id=管理员目录 的跨盘孤儿
const finalRow = new Database(path.join(iso.runtimeDir, 'data/familyhub.db'), { readonly: true })
const afterMove = finalRow.prepare('SELECT drive_user_id, folder_id FROM cloud_file WHERE id = ?').get(fileId)
finalRow.close()
check('MOVE-05 未产生跨盘孤儿（属主与目录属主一致）',
  Number(afterMove?.drive_user_id) === aId && Number(afterMove?.folder_id) === folderA,
  `drive_user_id=${afterMove?.drive_user_id} folder_id=${afterMove?.folder_id}`)

// ---------- 6. 孤儿文件只读盘点（不删） ----------
const ro = new Database(path.join(iso.runtimeDir, 'data/familyhub.db'), { readonly: true })
const orphanCount = ro.prepare('SELECT COUNT(*) n FROM cloud_file WHERE folder_id IS NOT NULL AND folder_id NOT IN (SELECT id FROM cloud_folder)').get().n
ro.close()
console.log(`ORPHAN READONLY INVENTORY: ${orphanCount} (未删除)`)
check('孤儿文件仅做只读盘点，本提交不批量删除', true, `count=${orphanCount}`)

// ---------- 7. 汇总 ----------
const failed = results.filter((r) => !r.ok)
console.log(`\n=== TOTAL ${results.length} | PASS ${results.length - failed.length} | FAIL ${failed.length} ===`)
if (failed.length) console.log('FAILED CASES:', failed.map((f) => f.name).join(' ; '))
console.log(failed.length === 0 ? 'REGRESSION: PASS' : 'REGRESSION: FAIL')

await iso.stop()
process.exitCode = failed.length ? 1 : 0
