/**
 * DEF-21 测试环境清理：删除隔离运行目录（默认 server/tests/.runtime）。
 * 运行：npm run test:clean
 */
import fs from 'node:fs'
import path from 'node:path'
import { testHome } from './lib/isolated-server.mjs'

const home = testHome()
if (!fs.existsSync(home)) {
  console.log('隔离运行目录不存在，无需清理：' + home)
} else {
  // node_modules 是指向 server/node_modules 的 junction，先单独摘除再递归删，
  // 避免任何递归删除误伤真实依赖目录。
  for (const name of fs.readdirSync(home)) {
    const nm = path.join(home, name, 'node_modules')
    try {
      if (fs.lstatSync(nm).isSymbolicLink()) fs.rmSync(nm, { recursive: true, force: true })
    } catch {}
  }
  fs.rmSync(home, { recursive: true, force: true })
  console.log('已清理隔离运行目录：' + home)
}
