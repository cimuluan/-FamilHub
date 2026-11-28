/** 轻量 toast：App.vue 监听 cinema-toast 事件统一渲染 */
export function toast(text, ms = 2400) {
  window.dispatchEvent(new CustomEvent('cinema-toast', { detail: { text, ms } }))
}
