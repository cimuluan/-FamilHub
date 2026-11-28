/**
 * DEF-21 共享隔离测试实例启动器
 *
 * 约束（工单要求）：
 * - 路径只依赖仓库内相对位置，或 FAMILYHUB_TEST_HOME / FH_TEST_PORT 环境变量；
 * - 生产库仅以 readonly 打开做 backup 快照，绝不写生产库 / 生产云盘；
 * - 隔离实例使用随机 JWT_SECRET（只写入隔离目录的 .env，不打印、不读生产 .env）；
 * - 后端所有数据目录（data / logs / cloud-storage / uploads）都基于 __dirname 定位，
 *   因此整套 src 复制到隔离目录后，写入全部落在隔离目录内。
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const TESTS_ROOT = path.resolve(HERE, '..')          // <repo>/server/tests
export const SERVER_ROOT = path.resolve(HERE, '..', '..')   // <repo>/server
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..')    // <repo>
export const DEFAULT_PORT = 8799

const reqServer = createRequire(pathToFileURL(path.join(SERVER_ROOT, 'package.json')).href)
const Database = reqServer('better-sqlite3')

/** 隔离运行根目录：环境变量优先，否则仓库内 server/tests/.runtime */
export function testHome() {
  return process.env.FAMILYHUB_TEST_HOME || path.join(TESTS_ROOT, '.runtime')
}

async function snapshotProductionDb(dest) {
  const src = new Database(path.join(SERVER_ROOT, 'data', 'familyhub.db'), {
    readonly: true,
    fileMustExist: true
  })
  try {
    await src.backup(dest)
  } finally {
    src.close()
  }
}

// 手写递归复制：Node 22 的 fs.cpSync 在本机中文路径下会原生崩溃（exit 127），
// readdir + copyFileSync 稳定。
function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name)
    const to = path.join(dest, entry.name)
    if (entry.isDirectory()) copyTree(from, to)
    else if (entry.isFile()) fs.copyFileSync(from, to)
  }
}

/**
 * 准备并启动一个隔离后端实例。
 * 每次运行都会重建 src / data / cloud-storage / logs / uploads，
 * node_modules 用 junction 指向 server/node_modules（重建时不删除该 junction，避免误删真实依赖）。
 */
export async function startIsolated({ suite = 'default', port = Number(process.env.FH_TEST_PORT || DEFAULT_PORT) } = {}) {
  const runtimeDir = path.join(testHome(), suite)
  fs.mkdirSync(runtimeDir, { recursive: true })

  for (const sub of ['src', 'data', 'cloud-storage', 'logs', 'uploads']) {
    fs.rmSync(path.join(runtimeDir, sub), { recursive: true, force: true })
  }
  copyTree(path.join(SERVER_ROOT, 'src'), path.join(runtimeDir, 'src'))
  const nm = path.join(runtimeDir, 'node_modules')
  if (!fs.existsSync(nm)) {
    fs.symlinkSync(path.join(SERVER_ROOT, 'node_modules'), nm, 'junction')
  }

  fs.mkdirSync(path.join(runtimeDir, 'data'), { recursive: true })
  await snapshotProductionDb(path.join(runtimeDir, 'data', 'familyhub.db'))

  // 随机强密钥：只写隔离目录，不打印、不进日志、不读生产 server/.env
  const secret = crypto.randomBytes(48).toString('hex')
  fs.writeFileSync(path.join(runtimeDir, '.env'), `JWT_SECRET=${secret}\n`, 'utf8')

  const child = spawn(process.execPath, [path.join(runtimeDir, 'src', 'app.js')], {
    cwd: runtimeDir,
    env: {
      ...process.env,
      PORT: String(port),
      JWT_SECRET: secret,
      FH_DB_PATH: path.join(runtimeDir, 'data', 'familyhub.db')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let serverLog = ''
  child.stdout.on('data', (d) => { serverLog += d.toString() })
  child.stderr.on('data', (d) => { serverLog += d.toString() })

  // BASE 固定由 port 派生，不提供外部地址覆盖，杜绝误连生产 8766
  const base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${base}/api/health`)
      if (r.ok) {
        return { child, base, port, runtimeDir, secret, serverLog, stop }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 300))
  }
  console.error('隔离实例启动失败，日志尾部：\n' + serverLog.slice(-2000))
  child.kill()
  throw new Error('isolated server failed to start')

  async function stop() {
    if (child.exitCode !== null) return
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 2000)
      child.once('exit', () => { clearTimeout(timer); resolve() })
      child.kill()
    })
  }
}
