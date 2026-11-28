/**
 * 前端行为埋点：页面浏览 + 按钮点击
 *
 * 只负责「用户在界面上做了什么」，后端接口层面的记录由 server 中间件负责，
 * 两条线合起来才是完整的操作轨迹（都进同一张 sys_audit_log，source 字段区分 api / web）。
 *
 * 用法：main.js 里 `initTracker(router)`
 * 想给某个按钮起个准确的名字，加 `data-track="发布公告"` 即可，否则自动取按钮文字。
 */

const API = '/api/audit/track';
const FLUSH_MS = 5000;    // 攒 5 秒发一次
const FLUSH_MAX = 10;     // 或攒够 10 条
const DEDUPE_MS = 600;    // 同一个按钮连点只记一次

let buf = [];
let timer = null;
let lastKey = '';
let lastAt = 0;
let enabled = false;
let currentPath = '/';

const token = () => localStorage.getItem('token') || '';

function push(type, path, label, extra) {
  if (!enabled || !token()) return;
  const key = `${type}|${path}|${label}`;
  const now = Date.now();
  if (key === lastKey && now - lastAt < DEDUPE_MS) return;
  lastKey = key;
  lastAt = now;

  buf.push({ type, path, label, extra, t: now });
  if (buf.length >= FLUSH_MAX) flush();
  else if (!timer) timer = setTimeout(flush, FLUSH_MS);
}

function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!buf.length) return;
  const events = buf;
  buf = [];
  if (!token()) return;
  fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
    body: JSON.stringify({ events }),
    keepalive: true
  }).catch(() => { /* 埋点失败无所谓，不能影响正常用 */ });
}

/** 页面关掉/切后台时用 sendBeacon 补发（fetch 在卸载阶段不可靠） */
function flushBeacon() {
  if (!buf.length || !token()) return;
  const events = buf;
  buf = [];
  if (timer) { clearTimeout(timer); timer = null; }
  const payload = JSON.stringify({ token: token(), events });
  // sendBeacon 不能自定义请求头，所以 token 走 body（后端 /track 特意支持）
  if (navigator.sendBeacon) {
    navigator.sendBeacon(API, new Blob([payload], { type: 'application/json' }));
  } else {
    fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(() => {});
  }
}

/** 从被点的元素上取一个人类可读的名字 */
function labelOf(el) {
  if (!el) return '';
  const t = el.dataset?.track || el.getAttribute('aria-label') || el.title || '';
  if (t) return String(t).trim().slice(0, 60);
  const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  if (text) return text.slice(0, 60);
  return '';
}

const CLICKABLE = '[data-track],button,.el-button,a,.el-menu-item,.nav-item,[role="button"],.el-dropdown-menu__item,.el-tab-pane,.el-tabs__item';

function onClick(e) {
  // 日志页面自己的操作不记，不然翻页刷屏
  if (currentPath.startsWith('/audit')) return;
  const el = e.target instanceof Element ? e.target.closest(CLICKABLE) : null;
  if (!el) return;
  const label = labelOf(el);
  if (!label) return;
  push('click', currentPath, label);
}

export function initTracker(router) {
  if (enabled) return;

  router.afterEach((to) => {
    currentPath = to.path || '/';
    if (currentPath.startsWith('/audit')) return;
    push('view', currentPath, to.meta?.title || to.name || currentPath);
  });

  document.addEventListener('click', onClick, true);
  window.addEventListener('pagehide', flushBeacon);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushBeacon();
  });

  enabled = true;
}

/** 手动埋点：某些地方想记得更精确时用 */
export function trackEvent(label, extra) {
  push('click', currentPath, label, extra);
}
