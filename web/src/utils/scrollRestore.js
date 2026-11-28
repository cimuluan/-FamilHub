/**
 * 列表页滚动位置记忆
 *
 * 场景：影视列表滑到中间 → 点开一部 → 返回（返回按钮 / 安卓返回键 / 侧滑返回）→ 回到原位而不是顶部。
 *
 * 原因：滚动容器是 MainLayout 里的 .main-content（el-main，overflow-y:auto）。
 * 路由切走时组件销毁、容器内容清空，浏览器会把 scrollTop 归零；
 * 从播放页回来时 MainLayout 整个重建，更是全新的一块 DOM。
 * 所以只能「离开前记下、回来后写回」。
 */

const CONTAINER = '.main-content'

// fullPath -> scrollTop
const memory = new Map()

// 浏览器前进/后退（安卓物理返回键、iOS 侧滑、桌面 Alt+←）走 popstate。
// 这个监听必须早于 vue-router 自己的 popstate 监听注册，
// 所以本模块要在 router/index.js 的 import 区顶部引入（早于 createRouter 执行）。
let popped = false
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => { popped = true })
}

// 「详情页 → 列表页」也算返回，哪怕是用 router.replace 回来的（播放页的返回按钮）
const BACK_RULES = [
  { from: /^\/media\/./, to: '/cloud' }
]

let pending = null   // 待写回的滚动位置，null = 这次导航不需要恢复
let timer = null
let tries = 0
let cancelBound = false

const getEl = () => document.querySelector(CONTAINER)

const stopTimer = () => {
  if (timer) { clearTimeout(timer); timer = null }
}

const cancelPending = () => {
  pending = null
  stopTimer()
}

function isBackNav(to, from) {
  if (popped) return true
  return BACK_RULES.some(r => r.from.test(from.path) && r.to === to.path)
}

/**
 * 路由守卫里调用：离开前记录滚动位置，并判断这次进入是否需要恢复。
 * @returns {number|null} 需要在进入后写回的 scrollTop
 */
export function beforeRouteChange(to, from) {
  const el = getEl()
  if (el && from.fullPath) memory.set(from.fullPath, el.scrollTop)

  const back = isBackNav(to, from)
  popped = false

  // fullPath 精确匹配优先；URL 上的 tab/view 参数可能变过，再退一步按 path 找
  pending = back ? (memory.get(to.fullPath) ?? memory.get(to.path) ?? null) : null
  if (pending == null) stopTimer()
  return pending
}

/** 用户自己动了页面就放弃恢复，别跟手指抢 */
function bindCancelOnce() {
  if (cancelBound || typeof window === 'undefined') return
  cancelBound = true
  const cancel = () => { if (pending != null) cancelPending() }
  window.addEventListener('wheel', cancel, { passive: true })
  window.addEventListener('touchstart', cancel, { passive: true })
  window.addEventListener('keydown', cancel)
}

/**
 * 进入页面后调用（MainLayout 的 onMounted / 路由变化）。
 * 列表数据是异步拉的，容器一开始不够高、scrollTop 写不进去，
 * 所以要重试到内容撑开为止。
 */
export function scheduleRestore() {
  bindCancelOnce()
  if (pending == null) return
  tries = 0
  stopTimer()

  const run = () => {
    if (pending == null) return
    tries++
    const el = getEl()

    if (el) {
      el.scrollTop = pending
      // 写进去了（或已经试够久）就收工
      if (el.scrollTop >= pending - 2 || tries >= 50) {
        pending = null
        stopTimer()
        return
      }
    } else if (tries >= 50) {
      pending = null
      stopTimer()
      return
    }
    timer = setTimeout(run, 60)
  }
  run()
}

/** 主动清掉某个路径的记忆（比如列表被清空/重置筛选时用） */
export function forgetScroll(fullPath) {
  memory.delete(fullPath)
}
