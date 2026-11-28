/**
 * 主题切换（纯展示层，不涉及业务数据）
 * - 'light' / 'dark'：手动选择，写 html[data-theme] 并持久化
 * - 'auto'：清掉手动值，跟随系统 prefers-color-scheme
 */
const KEY = 'theme'

export function getTheme() {
  return localStorage.getItem(KEY) || 'auto'
}

export function applyTheme(mode) {
  try {
    if (mode === 'light' || mode === 'dark') {
      localStorage.setItem(KEY, mode)
      document.documentElement.dataset.theme = mode
    } else {
      localStorage.removeItem(KEY)
      delete document.documentElement.dataset.theme
    }
  } catch (e) { /* 忽略存储异常 */ }
}

export function toggleTheme() {
  const cur = getTheme()
  // auto 时按当前实际生效的主题取反
  const darkNow = cur === 'dark' ||
    (cur === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  applyTheme(darkNow ? 'light' : 'dark')
  return darkNow ? 'light' : 'dark'
}
