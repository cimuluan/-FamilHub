/**
 * 全局遥控器（键盘）空间导航 —— 模块级单例，App.vue onMounted 调 installRemoteNav() 安装
 *
 * 键位约定：
 *   方向键          空间导航：从当前焦点元素出发，选「指定方向上最近」的可交互元素
 *   Enter / OK      激活当前焦点元素（没有焦点时聚焦页面第一个元素）
 *   返回键          history.back()（可被拦截器拦截，比如播放页先退全屏）
 *                   Esc(27) / 461(WebOS) / 10009(Tizen) / Backspace(非输入态)
 *
 * 设计边界：
 *   - 焦点在输入框/下拉框时，方向键/Backspace 交还原生行为（移动光标、删字、换选项）
 *   - 播放页（#/watch）且焦点在 body 时，方向键/OK 让给播放器的媒体键（快进/音量/暂停）
 *   - 任何遥控器按键都会给 <html> 加 remote-mode class（焦点环样式只在 TV 上出现，
 *     鼠标用户看到的界面不变）
 */

let installed = false
const backInterceptors = new Set()

const SELECTOR =
  'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])'

// ---------------- 焦点候选 ----------------

function visible(el) {
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return false
  const st = getComputedStyle(el)
  if (st.visibility === 'hidden' || st.display === 'none') return false
  return true
}

function candidates() {
  const els = document.querySelectorAll(SELECTOR)
  const out = []
  for (const el of els) {
    if (el.disabled || el.hasAttribute('readonly')) continue
    if (el.getAttribute('aria-hidden') === 'true') continue
    if (el.closest('[aria-hidden="true"]')) continue
    if (!visible(el)) continue
    // input[type=range] 用方向键调值是原生体验，不参与导航（避免抢走）
    if (el.tagName === 'INPUT' && (el.type || '').toLowerCase() === 'range') continue
    out.push(el)
  }
  return out
}

function isTypingContext(el) {
  if (!el || el === document.body || el === document.documentElement) return false
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') {
    const t = (el.type || 'text').toLowerCase()
    if (t === 'range' || t === 'radio' || t === 'checkbox' || t === 'button' || t === 'submit') return false
    return true
  }
  return !!el.isContentEditable
}

function isBodyIdle(el) {
  return !el || el === document.body || el === document.documentElement
}

// ---------------- 空间导航 ----------------

/** 当前起点矩形：有焦点用焦点的，没焦点用视口中心的一个虚拟点 */
function originRect() {
  const cur = document.activeElement
  if (!isBodyIdle(cur)) return cur.getBoundingClientRect()
  const w = window.innerWidth
  const h = window.innerHeight
  return { left: w / 2 - 1, top: h / 2 - 1, width: 2, height: 2 }
}

const DIRS = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  ArrowUp: [0, -1], ArrowDown: [0, 1],
}
// 老 TV 内核只给 keyCode 不给标准 key 名
const CODE_TO_DIR = { 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' }
const dirKeyOf = (e) => DIRS[e.key] ? e.key : CODE_TO_DIR[e.keyCode || e.which]

function moveFocus(dirKey) {
  const dir = DIRS[dirKey]
  if (!dir) return false
  const or = originRect()
  const ox = or.left + or.width / 2
  const oy = or.top + or.height / 2
  const [ax, ay] = dir

  let best = null
  let bestScore = Infinity
  for (const el of candidates()) {
    if (el === document.activeElement) continue
    const r = el.getBoundingClientRect()
    const ex = r.left + r.width / 2
    const ey = r.top + r.height / 2
    const dx = ex - ox
    const dy = ey - oy
    const along = ax ? dx * ax : dy * ay          // 沿移动轴的投影，必须 > 0 才在方向上
    if (along <= 1) continue
    const orth = ax ? Math.abs(dy) : Math.abs(dx) // 偏离轴的距离，惩罚斜偏元素
    const score = along + orth * 2.5
    if (score < bestScore) { bestScore = score; best = el }
  }
  if (!best) return false
  best.focus()
  try { best.scrollIntoView({ block: 'nearest', inline: 'nearest' }) } catch { /* ignore */ }
  return true
}

/** 聚焦页面左上角第一个可交互元素（路由切换 / 无焦点时按 OK 用） */
export function focusFirst() {
  const els = candidates()
  if (!els.length) return
  els.sort((a, b) => {
    const ra = a.getBoundingClientRect()
    const rb = b.getBoundingClientRect()
    return (ra.top - rb.top) || (ra.left - rb.left)
  })
  els[0].focus()
  els[0].scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

// ---------------- 返回键拦截器 ----------------

/**
 * 注册返回键拦截器：fn() 返回 true 表示本次返回已被处理（导航不再 history.back）
 * 返回注销函数。播放页用它实现「返回键先退全屏 / 关选集浮层」。
 */
export function registerBackInterceptor(fn) {
  backInterceptors.add(fn)
  return () => backInterceptors.delete(fn)
}

// ---------------- remote-mode 标记 ----------------

export function isRemoteMode() {
  try { return document.documentElement.classList.contains('remote-mode') } catch { return false }
}
function markRemote() {
  try { document.documentElement.classList.add('remote-mode') } catch { /* ignore */ }
}

// ---------------- 全局 keydown（capture，最先于页面自己的监听器） ----------------

// 返回键：Esc / WebOS 461 / Tizen 10009；Backspace(8) 仅在非输入态算返回
function isBackKey(e, typing) {
  const c = e.keyCode || e.which
  if (e.key === 'Escape' || c === 461 || c === 10009) return true
  if ((e.key === 'Backspace' || c === 8) && !typing) return true
  return false
}

function handler(e) {
  const c = e.keyCode || e.which
  const key = e.key
  const ae = document.activeElement
  const typing = isTypingContext(ae)

  // hash 路由：播放页且焦点空闲 → 方向键/OK 交给播放器媒体键
  const hash = window.location.hash || '#/'
  if (hash.startsWith('#/watch') && isBodyIdle(ae)) {
    const isArrow = !!dirKeyOf(e)
    const isOk = key === 'Enter' || key === ' ' || c === 13 || c === 32
    if (isArrow || isOk) { markRemote(); return }  // 不 preventDefault，播放器自己处理
  }

  // ---- 返回键 ----
  if (isBackKey(e, typing)) {
    markRemote()
    for (const fn of backInterceptors) {
      try { if (fn() === true) return } catch { /* ignore */ }
    }
    // 防止在首次进入时把历史退没了：没有上一页就不动
    if (window.history.length <= 1) { e.preventDefault(); return }
    e.preventDefault()
    history.back()
    return
  }

  // ---- 方向键 ----
  const dirKey = dirKeyOf(e)
  if (!dirKey) return
  markRemote()
  if (typing) return  // 输入态：移动光标 / 换下拉选项，原生行为
  e.preventDefault()
  moveFocus(dirKey)  // 该方向没有候选时保持现状（标准空间导航行为）
}

// ---- OK / Enter ----
function okHandler(e) {
  const c = e.keyCode || e.which
  const isOk = e.key === 'Enter' || c === 13
  if (!isOk) return
  const ae = document.activeElement
  // 播放页且焦点空闲：Enter 让给播放器媒体键（暂停/播放）
  const hash = window.location.hash || '#/'
  if (hash.startsWith('#/watch') && isBodyIdle(ae)) return
  const typing = isTypingContext(ae)
  if (typing) return  // 输入框里 Enter 是确认/换行，原生
  markRemote()
  if (isBodyIdle(ae)) { focusFirst(); e.preventDefault(); return }
  // 统一 preventDefault + click()：防止部分元素（tabindex 自定义节点）原生不响应，
  // 同时避免按钮被原生 click + 手动 click 双触发
  e.preventDefault()
  if (typeof ae.click === 'function') ae.click()
}

export function installRemoteNav() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('keydown', handler, true)
  window.addEventListener('keydown', okHandler, true)
}
