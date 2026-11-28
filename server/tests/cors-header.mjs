/**
 * SEC-04b：CORS header 强化门禁（P1，测试组 2026-11-24 合并复核要求）
 * 运行：npm run test:cors
 *
 * 补 SEC-04 断言过弱的问题：SEC-04 只查 `ACAO !== '*'`，无法区分
 * 「回显任意 Origin」与「严格白名单」。本套件直接断言 header 值。
 *
 * 覆盖（report / enforce 各一遍，共 10 条）：
 *   H01/H06 未命中：report 回显 evil.com + Vary；enforce 无 ACAO、无 Vary
 *   H02/H07 Origin: null：两模式均无 ACAO
 *   H03/H08 命中：ACAO 为白名单 Origin + Vary
 *   H04/H09 预检命中：204 + Allow-Methods / Allow-Headers / ACAO / Expose / Max-Age / Vary
 *   H05/H10 无 Origin：无 ACAO
 *
 * 使用生产库只读快照的隔离实例，不写生产库；FH_CORS_MODE 通过进程环境变量传入，
 * 与隔离实例启动器 env: { ...process.env } 的继承机制一致。
 */
import { startIsolated } from './lib/isolated-server.mjs';

const basePort = Number(process.env.FH_TEST_PORT || 8799);
const PORTS = { report: basePort, enforce: basePort - 1 };
const ALLOWED = 'http://192.168.10.3:8767';
const EVIL = 'http://evil.com';

const results = [];
function check(id, desc, cond, actual) {
  results.push({ id, ok: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'} | ${id} ${desc} | ${actual}`);
}

async function req(base, opts = {}) {
  const r = await fetch(base + (opts.path || '/api/health'), {
    method: opts.method || 'GET',
    headers: opts.headers || {}
  });
  return {
    status: r.status,
    acao: r.headers.get('access-control-allow-origin'),
    vary: r.headers.get('vary'),
    methods: r.headers.get('access-control-allow-methods'),
    allowHeaders: r.headers.get('access-control-allow-headers'),
    expose: r.headers.get('access-control-expose-headers'),
    maxAge: r.headers.get('access-control-max-age')
  };
}

const hasOrigin = (v) => !!v && v.toLowerCase().includes('origin');

for (const mode of ['report', 'enforce']) {
  process.env.FH_CORS_MODE = mode;
  const iso = await startIsolated({ suite: 'cors-' + mode, port: PORTS[mode] });
  const base = iso.base;
  const offset = mode === 'report' ? 0 : 5;
  const cid = (n) => `CORS-H${String(offset + n).padStart(2, '0')}`;

  try {
    // 未命中：report 回显具体 Origin，enforce 不返回 ACAO
    const miss = await req(base, { headers: { Origin: EVIL } });
    if (mode === 'report') {
      check(cid(1), 'report 未命中回显 evil.com 且 Vary 含 Origin',
        miss.acao === EVIL && hasOrigin(miss.vary), `ACAO=${miss.acao} Vary=${miss.vary}`);
    } else {
      check(cid(1), 'enforce 未命中无 ACAO 且无 Vary',
        miss.acao === null && miss.vary === null, `ACAO=${miss.acao} Vary=${miss.vary}`);
    }

    // Origin: null 两种模式都拒
    const nul = await req(base, { headers: { Origin: 'null' } });
    check(cid(2), `${mode} 下 Origin:null 无 ACAO`,
      nul.acao === null, `ACAO=${nul.acao}`);

    // 命中 allowlist：回显 + Vary
    const hit = await req(base, { headers: { Origin: ALLOWED } });
    check(cid(3), `${mode} 命中回显白名单 Origin 且 Vary 含 Origin`,
      hit.acao === ALLOWED && hasOrigin(hit.vary), `ACAO=${hit.acao} Vary=${hit.vary}`);

    // 预检命中：204 + 完整允许头
    const pre = await req(base, {
      method: 'OPTIONS',
      path: '/api/policy',
      headers: {
        Origin: ALLOWED,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type,x-privacy-token'
      }
    });
    check(cid(4), `${mode} 预检命中 204 + 允许头齐全`,
      pre.status === 204 && pre.acao === ALLOWED && hasOrigin(pre.vary) &&
      /GET/.test(pre.methods || '') && /POST/.test(pre.methods || '') &&
      /Authorization/i.test(pre.allowHeaders || '') &&
      /Content-Type/i.test(pre.allowHeaders || '') &&
      /x-privacy-token/i.test(pre.allowHeaders || '') &&
      pre.expose === 'Content-Disposition' && pre.maxAge === '600',
      `status=${pre.status} ACAO=${pre.acao} Methods=${pre.methods} Headers=${pre.allowHeaders} Expose=${pre.expose} MaxAge=${pre.maxAge} Vary=${pre.vary}`);

    // 无 Origin（curl / 原生 App）不放 ACAO
    const none = await req(base);
    check(cid(5), `${mode} 下无 Origin 请求无 ACAO`,
      none.acao === null, `ACAO=${none.acao}`);
  } finally {
    await iso.stop();
  }
}

const pass = results.filter((r) => r.ok).length;
const fail = results.length - pass;
console.log(`\n=== TOTAL ${results.length} | PASS ${pass} | FAIL ${fail} ===`);
if (fail) {
  console.log('FAILED CASES: ' + results.filter((r) => !r.ok).map((r) => r.id).join(', '));
  process.exitCode = 1;
} else {
  console.log('CORS-HEADER: PASS');
}
