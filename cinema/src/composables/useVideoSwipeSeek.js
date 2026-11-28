import { ref } from 'vue'

/**
 * 视频触摸滑动快进 / 快退
 *
 * 用法：
 *   const { seekHint, seekPercent, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel } =
 *     useVideoSwipeSeek(videoRef)
 * 然后把这些事件绑定到 <video> 元素上（touchstart/touchmove/touchend/touchcancel）。
 *
 * 行为：
 *   - 单指在视频上左右滑动 = 快进/快退（向右快进、向左快退）
 *   - 纵向滑动不拦截，交给浏览器默认行为（避免影响弹窗滚动）
 *   - 通过 seekHint / seekPercent 提供可视化反馈
 *
 * getRotated：可选，返回播放器是否处于「CSS 旋转假横屏」状态。
 * 旋转 90° 后内容坐标轴与屏幕坐标轴互换：内容的"横向"在屏幕上是纵向，
 * 所以滑动轴向要做交换（屏幕上下滑 = 内容左右滑）。
 */
export function useVideoSwipeSeek(videoRef, getRotated) {
  const seekHint = ref('') // 提示文案，如 "+15 秒" / "-8 秒"
  const seekPercent = ref(0) // 目标进度百分比（0-100），用于提示条

  // 每滑动 1px 对应多少秒（可调）
  const SECONDS_PER_PX = 0.2

  let tracking = false
  let horizontal = false
  let startX = 0
  let startY = 0
  let startTime = 0
  let hideTimer = null

  const clearHint = () => {
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = setTimeout(() => {
      seekHint.value = ''
      seekPercent.value = 0
    }, 700)
  }

  const onTouchStart = (e) => {
    const v = videoRef.value
    if (!v || !e.touches || e.touches.length !== 1) return
    const t = e.touches[0]
    startX = t.clientX
    startY = t.clientY
    startTime = v.currentTime
    horizontal = false
    tracking = true
  }

  const onTouchMove = (e) => {
    if (!tracking || !e.touches || e.touches.length !== 1) return
    const v = videoRef.value
    if (!v) return
    const t = e.touches[0]
    const rotated = typeof getRotated === 'function' && getRotated()
    // 旋转模式下内容 x 轴 = 屏幕 y 轴（顺时针转 90°，内容向右 = 屏幕向下）
    const dx = rotated ? (t.clientY - startY) : (t.clientX - startX)
    const dy = rotated ? -(t.clientX - startX) : (t.clientY - startY)

    // 第一次移动时判断方向：横向才接管，纵向交给默认行为
    if (!horizontal) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
      horizontal = Math.abs(dx) > Math.abs(dy)
      if (!horizontal) {
        tracking = false
        return
      }
    }

    // 横向滑动：阻止默认行为（防止页面滚动 / 手势冲突）
    e.preventDefault()

    const delta = dx * SECONDS_PER_PX
    const duration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null
    let target = startTime + delta
    if (target < 0) target = 0
    if (duration !== null && target > duration) target = duration

    v.currentTime = target

    seekHint.value = `${delta >= 0 ? '+' : ''}${Math.round(delta)} 秒`
    if (duration && duration > 0) {
      seekPercent.value = Math.min(100, Math.round((target / duration) * 100))
    }
  }

  const onTouchEnd = () => {
    if (!tracking) return
    tracking = false
    if (horizontal) clearHint()
    horizontal = false
  }

  const onTouchCancel = () => {
    tracking = false
    horizontal = false
    seekHint.value = ''
    seekPercent.value = 0
  }

  return { seekHint, seekPercent, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }
}
