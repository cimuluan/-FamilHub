#!/usr/bin/env node
/**
 * 启动前清理占用端口的进程（跨平台）
 *
 * 用法:
 *   node kill-port.cjs            # 默认清理 8765
 *   node kill-port.cjs 8765 8766 8767
 *
 * Windows: netstat + taskkill   |   Linux/macOS: ss/lsof/fuser + SIGTERM/SIGKILL
 * 具体实现见 server/src/utils/portTools.cjs
 */
'use strict';

const { clearPort } = require('./server/src/utils/portTools.cjs');

const args = process.argv.slice(2).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 65535);
const ports = args.length ? args : [8765];

for (const port of ports) {
  const killed = clearPort(port);
  if (killed.length) {
    for (const pid of killed) {
      console.log(`[kill-port] 已结束占用 ${port} 端口的进程 PID ${pid}`);
    }
  } else {
    console.log(`[kill-port] 端口 ${port} 无残留进程`);
  }
}
console.log(`[kill-port] 端口检查完成: ${ports.join(', ')}`);
