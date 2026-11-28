<template>
  <div
    ref="wrapRef"
    class="vp-wrap"
    :class="{ fullscreen: isFullscreen, 'fs-rotated': rotated, 'fs-fake': fakeFs, 'fs-app': appFs }"
    :style="{ aspectRatio: isFullscreen ? 'auto' : ratio }"
    @mousemove="showCtrl"
  >
    <!-- 内层容器：真全屏时 UA 样式锁死 :fullscreen 元素自身的 transform/尺寸，
         但不锁子元素 —— 旋转这层而不是 wrap，就能"真全屏 + 横屏画面" -->
    <div class="vp-inner">
    <video
      ref="videoRef"
      class="vp-video"
      playsinline
      webkit-playsinline
      x5-playsinline
      x5-video-player-type="h5-page"
      preload="metadata"
      :src="src"
      :style="{ objectFit }"
      @loadedmetadata="onLoadedMetadata"
      @timeupdate="onTimeUpdate"
      @durationchange="updateProgress"
      @progress="updateProgress"
      @play="onPlayState"
      @pause="onPlayState"
      @waiting="loading = true"
      @playing="loading = false"
      @canplay="loading = false"
      @ended="onEnded"
      @error="onError"
    ></video>

    <!--
      手势层：点击 / 双击 / 滑动都收在这一层，不依赖 <video> 自己冒泡。
      安卓 WebView、X5 内核会拦截 video 元素上的 touch/pointer 事件（用于自己的手势），
      绑在 video 上会出现「单击没反应」，所以单独铺一层透明 div 盖在视频上方。
    -->
    <div
      class="vp-gesture"
      @click="onVideoClick"
      @pointerdown="onStageDown"
      @pointermove="onStageMove"
      @pointerup="onStageUp"
      @pointercancel="onStageCancel"
      @touchstart="onVideoTouchStart"
      @touchmove="onTouchMove"
      @touchend="onTouchEnd"
      @touchcancel="onTouchCancel"
    ></div>

    <!-- 首次进入的交互提示（只提示一次） -->
    <transition name="vp-fade">
      <div v-if="hintOn" class="vp-hint">单击 显示/隐藏 控制条　·　双击 暂停/播放</div>
    </transition>

    <!-- 调用方自定义覆盖层（连播倒计时等） -->
    <slot name="overlay" />

    <!-- 控制条（自定义，替代原生 controls） -->
    <div class="controls" :class="{ show: ctrlShow }" @mousemove="keepCtrl">
      <div
        ref="progressRef"
        class="progress"
        @pointerdown="onProgDown"
        @pointermove="onProgMove"
        @pointerup="onProgUp"
        @pointercancel="onProgUp"
        @click.stop
      >
        <div class="p-buffered" :style="{ width: bufPct + '%' }"></div>
        <div class="p-current" :style="{ width: curPct + '%' }"></div>
        <div class="p-handle" :style="{ left: curPct + '%' }"></div>
      </div>

      <div class="ctrl-row">
        <button class="cbtn" title="播放/暂停" @click.stop="togglePlay">
          <svg v-if="paused" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          <svg v-else viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>
        </button>
        <span class="time">{{ timeText }}</span>
        <span class="spacer"></span>

        <select v-model="speed" class="speed" @change="onSpeed" @click.stop>
          <option value="0.5">0.5x</option>
          <option value="0.75">0.75x</option>
          <option value="1">1.0x</option>
          <option value="1.25">1.25x</option>
          <option value="1.5">1.5x</option>
          <option value="2">2.0x</option>
        </select>
        <input v-model="volume" class="volume" type="range" min="0" max="1" step="0.05" @input="onVolume" @click.stop>

        <!-- 全屏（放大）播放器才显示的按钮组 -->
        <span class="enh-btns">
          <slot name="ctrl-extra" />
        </span>
        <!-- 选集：桌面有右侧选集栏，手机没有，所以手机上常显在控制条 -->
        <button v-if="showEpisodeBtn" class="txt-btn ep-toggle" title="选集" @click.stop="togglePop">选集</button>

        <button class="cbtn" title="全屏" @click.stop="toggleFullscreen">
          <svg viewBox="0 0 24 24"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>
        </button>
      </div>
    </div>

    <!-- 选集浮层（只有传了 showEpisodeBtn 才存在） -->
    <div v-if="showEpisodeBtn" class="ep-pop" :class="{ open: popOpen }" @click.stop>
      <slot name="popup" />
    </div>

    <!-- 滑动快进提示（触摸滑动 / 遥控器方向键共用样式） -->
    <transition name="vp-fade">
      <div v-if="seekHint || kbSeekHint" class="vp-seek-hint">
        <span class="vp-seek-text">{{ seekHint || kbSeekHint }}</span>
        <div class="vp-seek-bar">
          <div class="vp-seek-fill" :style="{ width: (seekHint ? seekPercent : kbSeekPercent) + '%' }"></div>
        </div>
      </div>
    </transition>

    <!-- 自动播放被拦截时的兜底 -->
    <div v-if="needTap" class="vp-tap-mask" @click="resumePlay">
      <div class="vp-tap-circle">
        <svg viewBox="0 0 24 24" width="34" height="34" fill="#fff"><path d="M8 5v14l11-7z"/></svg>
      </div>
      <div class="vp-tap-text">点击播放</div>
    </div>

    <div v-if="loading" class="vp-loading"><span class="vp-spinner"></span></div>
    </div>
  </div>
</template>

<script setup>
import { ref, watch, onMounted, onUnmounted, nextTick } from 'vue'
import { useVideoSwipeSeek } from '@/composables/useVideoSwipeSeek'
import { registerBackInterceptor } from '@/composables/useRemoteNav'
import { detectPlatform } from '@/utils/platform'

/**
 * 通用播放器：全站（影视播放页 / 私有云盘 / 家庭云盘 / 家庭相册）共用同一套交互
 *
 * 交互约定：
 *   - 单击画面：显示 / 收起控制条（不会误触暂停）
 *   - 双击画面：暂停 / 播放
 *   - 左右滑动：快进 / 快退
 *   - 控制条 2.5 秒无操作自动隐藏
 */
const props = defineProps({
  src: { type: String, default: '' },
  autoplay: { type: Boolean, default: true },
  /** src 变化后自动 load() + play()；需要精确控制 seek（如播放记忆点）时传 false */
  autoReload: { type: Boolean, default: true },
  /** 控制条上是否出现「选集」按钮 + 右下角浮层 */
  showEpisodeBtn: { type: Boolean, default: false },
  /** 首次进入是否提示交互方式（只提示一次，写 localStorage） */
  tapHint: { type: Boolean, default: false },
  ratio: { type: String, default: '16 / 9' },
  objectFit: { type: String, default: 'contain' }
})

const emit = defineEmits(['ended', 'timeupdate', 'loadedmetadata', 'durationchange', 'error', 'play', 'pause'])

const videoRef = ref(null)
const wrapRef = ref(null)
const progressRef = ref(null)

const paused = ref(true)
const ctrlShow = ref(false)
const curPct = ref(0)
const bufPct = ref(0)
const timeText = ref('00:00 / 00:00')
const speed = ref('1')
const volume = ref(1)
const isFullscreen = ref(false)
const rotated = ref(false)   // 全屏中系统仍竖屏 → CSS 旋转 90° 模拟横屏
const fakeFs = ref(false)    // 元素全屏 API 不可用（微信/X5 等）→ fixed 覆盖层假全屏
const appFs = ref(false)     // App 原生壳全屏 → 原生锁横屏/藏状态栏，网页用 fixed 覆盖层铺满
const popOpen = ref(false)
const needTap = ref(false)
const loading = ref(false)
const hintOn = ref(false)

const { seekHint, seekPercent, onTouchStart, onTouchMove, onTouchEnd, onTouchCancel } =
  useVideoSwipeSeek(videoRef, () => rotated.value)

let ctrlTimer = null
// 触摸 tap 后浏览器会补发一串模拟鼠标事件（mousemove→mousedown→mouseup→click），
// 合成 mousemove 会把刚收起的控制条又弹出来（表现为「手指点不掉、鼠标可以」）。
// 收起控制条后的短时间内忽略 mousemove 来源的 showCtrl。
let mouseSuppressedUntil = 0
const showCtrl = (e) => {
  if (e && e.type === 'mousemove' && Date.now() < mouseSuppressedUntil) return
  ctrlShow.value = true
  if (ctrlTimer) clearTimeout(ctrlTimer)
  ctrlTimer = setTimeout(() => { ctrlShow.value = false }, 2500)
}
const keepCtrl = () => {
  ctrlShow.value = true
  if (ctrlTimer) clearTimeout(ctrlTimer)
}

const fmt = (s) => {
  if (!Number.isFinite(s) || isNaN(s)) s = 0
  s = Math.max(0, Math.floor(s))
  const m = Math.floor(s / 60)
  const ss = s % 60
  return `${m < 10 ? '0' + m : m}:${ss < 10 ? '0' + ss : ss}`
}

const updateProgress = () => {
  const v = videoRef.value
  if (!v || !Number.isFinite(v.duration) || !v.duration) return
  curPct.value = Math.min(100, (v.currentTime / v.duration) * 100)
  const b = v.buffered
  if (b && b.length) bufPct.value = Math.min(100, (b.end(b.length - 1) / v.duration) * 100)
  timeText.value = `${fmt(v.currentTime)} / ${fmt(v.duration)}`
}

const onTimeUpdate = () => {
  updateProgress()
  emit('timeupdate', videoRef.value)
}

const onPlayState = () => {
  const v = videoRef.value
  paused.value = !!v?.paused
  if (v?.paused) emit('pause', v)
  else emit('play', v)
}

const togglePlay = () => {
  const v = videoRef.value
  if (!v) return
  if (v.paused || v.ended) v.play().catch(() => { needTap.value = true })
  else v.pause()
}

const play = () => videoRef.value?.play().catch(() => { needTap.value = true })
const pause = () => videoRef.value?.pause()
const load = () => { try { videoRef.value?.load() } catch (e) { /* ignore */ } }

/**
 * 换源后重新加载并尝试播放（改 src 不会自动 load）
 * 同一个 src 短时间内只加载一次 —— 父组件显式 reload 和内部 watch 可能撞在一起，
 * 不去重的话大视频会被重复拉两遍。
 */
let lastReloadSrc = ''
let lastReloadAt = 0
const reload = async () => {
  await nextTick()
  const v = videoRef.value
  if (!v) return
  const now = Date.now()
  if (props.src && props.src === lastReloadSrc && now - lastReloadAt < 1000) return
  lastReloadSrc = props.src
  lastReloadAt = now
  load()
  if (props.autoplay) await play()
}

const resumePlay = () => {
  needTap.value = false
  play()
}

const resetProgressUi = () => {
  curPct.value = 0
  bufPct.value = 0
  timeText.value = '00:00 / 00:00'
  needTap.value = false
  popOpen.value = false
}

// ---------- 点击容错：单击开关控制条，双击才切换播放 ----------
const DBL_INTERVAL = 320    // 两次点击的最大间隔（ms）
const DBL_DISTANCE = 36     // 两次点击之间的最大位移（px）
const TAP_SLOP = 12         // 按下到抬起的位移超过它就当滑动，不算点击
const TAP_MAX_HOLD = 500    // 按住超过它就当长按，不算点击
const TOGGLE_GAP = 260      // 播放/暂停切换的最小间隔，防止连点来回横跳

let lastTapAt = 0
let lastTapX = 0
let lastTapY = 0
let downX = 0
let downY = 0
let downAt = 0
let downMoved = 0
let lastSeekAt = 0          // 刚滑动快进过，短时间内忽略点击
let lastToggleAt = 0
let ctrlBeforeTouch = false // 触摸按下前控制条的可见状态（touchstart 会先把它显示出来）

const distOf = (x1, y1, x2, y2) => Math.hypot(x1 - x2, y1 - y2)

function registerTap(x, y, touch = false) {
  const now = Date.now()
  // 刚刚滑动快进过：这次抬手多半是滑动的尾巴，不算点击
  if (now - lastSeekAt < 400) return

  const isDouble =
    lastTapAt &&
    now - lastTapAt <= DBL_INTERVAL &&
    distOf(x, y, lastTapX, lastTapY) <= DBL_DISTANCE

  if (isDouble) {
    lastTapAt = 0                 // 三连击不要连着触发两次
    if (now - lastToggleAt >= TOGGLE_GAP) {
      lastToggleAt = now
      togglePlay()
    }
    showCtrl()
    return
  }

  // 单击：只切换控制条，绝不碰播放状态
  lastTapAt = now
  lastTapX = x
  lastTapY = y
  // 触摸时 touchstart 已经把控制条显示出来了，要按「按下之前」的状态判断是否该收起
  const visible = touch ? ctrlBeforeTouch : ctrlShow.value
  if (visible) {
    ctrlShow.value = false
    if (ctrlTimer) clearTimeout(ctrlTimer)
    popOpen.value = false
    if (touch) mouseSuppressedUntil = Date.now() + 700
  } else {
    showCtrl()
  }
}

// 本次点击是否已由 pointer 事件处理过（决定 click 要不要兜底）
let pointerHandled = false

const onStageDown = (e) => {
  pointerHandled = false
  if (e.button != null && e.button !== 0) return        // 右键 / 中键不参与
  if (e.isPrimary === false) { downAt = 0; return }     // 多指触摸的第二根手指忽略
  downX = e.clientX
  downY = e.clientY
  downAt = Date.now()
  downMoved = 0
}
const onStageMove = (e) => {
  if (!downAt) return
  downMoved = Math.max(downMoved, distOf(e.clientX, e.clientY, downX, downY))
}
const onStageUp = (e) => {
  if (!downAt) return
  const hold = Date.now() - downAt
  const moved = Math.max(downMoved, distOf(e.clientX, e.clientY, downX, downY))
  downAt = 0
  pointerHandled = true                                 // 无论算不算点击，都别再走 click 兜底
  if (hold > TAP_MAX_HOLD || moved > TAP_SLOP) return   // 长按 / 拖动，忽略
  registerTap(e.clientX, e.clientY, e.pointerType === 'touch')
}
const onStageCancel = () => { downAt = 0 }

// 兜底：pointer 事件没接住时（老 WebView / 事件被系统拦掉），用 click 补一刀
const onVideoClick = (e) => {
  if (pointerHandled) { pointerHandled = false; return }
  registerTap(e.clientX || 0, e.clientY || 0)
}

// 滑动快进进行中 / 刚结束时，禁止点击判定为双击
watch(seekHint, (v) => { if (v) lastSeekAt = Date.now() })

// 触摸开始：先记下控制条原本的状态，再显示它（pointerup 里据此决定该不该收起）
const onVideoTouchStart = (e) => {
  ctrlBeforeTouch = ctrlShow.value
  showCtrl()
  onTouchStart(e)
}

const onSpeed = () => {
  const v = videoRef.value
  if (v) v.playbackRate = parseFloat(speed.value) || 1
}
const onVolume = () => {
  const v = videoRef.value
  if (!v) return
  v.volume = parseFloat(volume.value)
  v.muted = v.volume === 0
}

// ---- 进度条拖动 / 点击定位 ----
let dragging = false
const seekFromEvent = (e) => {
  const el = progressRef.value
  const v = videoRef.value
  if (!el || !v || !Number.isFinite(v.duration)) return
  const rect = el.getBoundingClientRect()
  // 旋转假横屏时内容 x 轴 = 屏幕 y 轴（内容左端在屏幕上方）
  const ratio = rotated.value
    ? Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    : Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
  v.currentTime = ratio * v.duration
  updateProgress()
}
const onProgDown = (e) => {
  dragging = true
  try { e.currentTarget.setPointerCapture(e.pointerId) } catch (_) { /* ignore */ }
  seekFromEvent(e)
  e.stopPropagation()
  e.preventDefault()
}
const onProgMove = (e) => { if (dragging) seekFromEvent(e) }
const onProgUp = () => { dragging = false }

// ---- 全屏 ----
const lockLandscape = async () => {
  try {
    if (screen.orientation && typeof screen.orientation.lock === 'function') {
      await screen.orientation.lock('landscape')
    }
  } catch (e) { /* 不支持 / 非全屏状态，忽略 */ }
}
const unlockOrientation = () => {
  try {
    if (screen.orientation && typeof screen.orientation.unlock === 'function') {
      screen.orientation.unlock()
    }
  } catch (e) { /* ignore */ }
}

// APP 原生壳：安卓 WebView 不支持容器 div 的 requestFullscreen（无声失败），
// 所以「锁横屏 + 隐藏状态栏」交给原生做；网页这边必须自己把播放器铺满视口
// （不能只切 isFullscreen 的 100% 高度——播放器父容器高度是自适应的，会塌成 0，视频直接消失）。
const isAppShell = () =>
  typeof window !== 'undefined' && window.__FAMILYHUB_APP__ === 1 && !!window.Android?.enterFullscreen

// ---- 手机端假横屏：系统锁竖屏、orientation.lock 被拒时，
// 保持真全屏不动，旋转内层 .vp-inner 90°——UA 样式只锁 :fullscreen 元素
// 本身的 transform/尺寸，子元素随便转，所以真全屏也能横屏画面。
// fakeFs（无全屏 API 的内核）同样转内层。仅移动端生效；桌面 / 电视不参与。
// App 壳内不参与：原生已经锁了横屏，再 CSS 旋转就成双重旋转（画面歪 90°）。
const isPortraitViewport = () => window.innerHeight > window.innerWidth
const updateRotated = () => {
  if (isAppShell()) { rotated.value = false; return }
  rotated.value = isFullscreen.value
    && detectPlatform() === 'mobile'
    && isPortraitViewport()
}
const onViewportChange = () => { if (isFullscreen.value) updateRotated() }

// 假全屏（受限内核 / 竖屏锁横失败降级）：fixed 覆盖层 + 锁 body 滚动
const startFakeFs = () => {
  fakeFs.value = true
  isFullscreen.value = true
  document.body.style.overflow = 'hidden'
  updateRotated()
}
const endFakeFs = () => {
  fakeFs.value = false
  isFullscreen.value = false
  rotated.value = false
  popOpen.value = false
  document.body.style.overflow = ''
  unlockOrientation()
}

const enterFullscreen = async () => {
  const wrap = wrapRef.value
  const v = videoRef.value
  if (isAppShell()) {
    // ① 播放器先铺满视口（fixed 覆盖层），② 原生锁横屏 + 沉浸式隐藏状态栏
    appFs.value = true
    isFullscreen.value = true
    rotated.value = false
    document.body.style.overflow = 'hidden'
    try { window.Android.enterFullscreen() } catch (e) { lockLandscape() }
    if (v?.paused) await play()
    return
  }
  if (fakeFs.value) return
  if (document.fullscreenElement || document.webkitFullscreenElement) return
  // ① 标准元素全屏（Android Chrome / 桌面）
  const canElFs = !!(wrap?.requestFullscreen || wrap?.webkitRequestFullscreen || wrap?.msRequestFullscreen)
  if (canElFs) {
    try {
      if (wrap.requestFullscreen) await wrap.requestFullscreen()
      else if (wrap.webkitRequestFullscreen) wrap.webkitRequestFullscreen()
      else wrap.msRequestFullscreen()
      await lockLandscape()
      if (v?.paused) await play()
      // 竖屏没锁成（系统旋转锁定 / lock 被拒）：真全屏保持不动，
      // 旋转内层 .vp-inner 出横屏画面（onFsChange / resize 会重判）
      updateRotated()
      return
    } catch (e) { /* 继续降级 */ }
  }
  // ② iOS Safari / 部分安卓浏览器：只有 video 原生全屏（系统自带旋转）
  if (v?.webkitEnterFullscreen) {
    try {
      v.webkitEnterFullscreen()
      if (v?.paused) await play()
      return
    } catch (e) { /* 继续降级 */ }
  }
  // ③ 全都没有：CSS 假全屏
  startFakeFs()
  if (v?.paused) await play()
}
const exitFullscreen = () => {
  if (isAppShell()) {
    appFs.value = false
    isFullscreen.value = false
    rotated.value = false
    popOpen.value = false
    document.body.style.overflow = ''
    try { window.Android.exitFullscreen() } catch (e) { unlockOrientation() }
    return
  }
  if (fakeFs.value) { endFakeFs(); return }
  rotated.value = false
  if (document.exitFullscreen) document.exitFullscreen().catch(() => {})
  else if (document.webkitExitFullscreen) document.webkitExitFullscreen()
}
const toggleFullscreen = () => {
  // 原生全屏时 document.fullscreenElement 为 null，不能用它判断
  if (isAppShell()) {
    if (isFullscreen.value) exitFullscreen()
    else enterFullscreen()
    return
  }
  if (fakeFs.value) { exitFullscreen(); return }
  if (document.fullscreenElement || document.webkitFullscreenElement) exitFullscreen()
  else enterFullscreen()
}

const onFsChange = () => {
  // 假全屏（无全屏 API 内核）期间没有 fullscreenchange 事件，此守卫只为防串扰
  if (fakeFs.value) return
  // App 壳走原生全屏，document.fullscreenElement 始终为 null，不能被它清掉状态
  if (isAppShell() && appFs.value) return
  const el = document.fullscreenElement || document.webkitFullscreenElement
  isFullscreen.value = el === wrapRef.value
  if (!isFullscreen.value) {
    popOpen.value = false
    unlockOrientation()
    rotated.value = false
  } else {
    updateRotated()
  }
}

const togglePop = () => { popOpen.value = !popOpen.value }

// ---- 遥控器 / 键盘媒体键 ----
// 约定：焦点空闲（没有聚焦到任何控件）时才接管方向键/OK；
// 焦点落在控制条按钮上时，按键归全局空间导航（useRemoteNav）。
const kbSeekHint = ref('')
const kbSeekPercent = ref(0)
let kbSeekTimer = null
const kbSeek = (dir) => {
  const v = videoRef.value
  if (!v || !Number.isFinite(v.duration)) return
  v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + dir * 10))
  kbSeekHint.value = dir > 0 ? '快进 10 秒' : '快退 10 秒'
  kbSeekPercent.value = v.duration ? (v.currentTime / v.duration) * 100 : 0
  showCtrl()
  if (kbSeekTimer) clearTimeout(kbSeekTimer)
  kbSeekTimer = setTimeout(() => { kbSeekHint.value = '' }, 900)
}
const kbVolume = (dir) => {
  const v = videoRef.value
  if (!v) return
  volume.value = Math.max(0, Math.min(1, parseFloat(volume.value) + dir * 0.05))
  onVolume()
  showCtrl()
}

const MEDIA_KEYS = new Set([179, 415, 19])   // 播放暂停 / 播放 / 暂停（遥控器媒体键）
const onKeydown = (e) => {
  const ae = document.activeElement
  if (ae && ae !== document.body && ae !== document.documentElement) return
  const c = e.keyCode || e.which
  const key = e.key
  if (key === ' ' || key === 'Enter' || c === 32 || c === 13 || MEDIA_KEYS.has(c)) {
    e.preventDefault()
    showCtrl()
    togglePlay()
    return
  }
  if (key === 'ArrowLeft' || c === 37) { e.preventDefault(); kbSeek(-1); return }
  if (key === 'ArrowRight' || c === 39) { e.preventDefault(); kbSeek(1); return }
  if (key === 'ArrowUp' || c === 38) { e.preventDefault(); kbVolume(1); return }
  if (key === 'ArrowDown' || c === 40) { e.preventDefault(); kbVolume(-1); return }
  // Esc（浏览器全屏）由浏览器原生退出，这里不拦；
  // TV 返回键（461/10009/Backspace）在下面的返回拦截器里处理
}
const unregisterBack = registerBackInterceptor(() => {
  // 播放页返回键：先关选集浮层，再退全屏，最后才放行 history.back()
  if (popOpen.value) { popOpen.value = false; return true }
  if (isFullscreen.value) { exitFullscreen(); return true }
  return false
})

// ---- 媒体事件透传 ----
const onLoadedMetadata = () => {
  updateProgress()
  emit('loadedmetadata', videoRef.value)
}
const onEnded = () => {
  paused.value = true
  emit('ended', videoRef.value)
}
const onError = () => {
  loading.value = false
  emit('error', videoRef.value)
}

// src 变化：换视频
watch(() => props.src, () => {
  resetProgressUi()
  if (props.autoReload && props.src) reload()
})

onMounted(() => {
  document.addEventListener('fullscreenchange', onFsChange)
  document.addEventListener('webkitfullscreenchange', onFsChange)
  window.addEventListener('keydown', onKeydown)
  // 旋转 / 退出旋转：系统转屏或视口变化时重新判定
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('orientationchange', onViewportChange)
  // 原生壳按返回键退出全屏时回调这里，保持播放器状态同步
  if (typeof window !== 'undefined') {
    window.__fhFullscreenChanged = (on) => {
      isFullscreen.value = !!on
      if (!on) {
        appFs.value = false
        rotated.value = false
        popOpen.value = false
        document.body.style.overflow = ''
        unlockOrientation()
      }
    }
  }
  if (props.tapHint) {
    try {
      if (!localStorage.getItem('vpTapHint')) {
        hintOn.value = true
        setTimeout(() => {
          hintOn.value = false
          localStorage.setItem('vpTapHint', '1')
        }, 3200)
      }
    } catch (e) { /* 隐私模式下 localStorage 不可用，忽略 */ }
  }
  if (props.src && props.autoplay) play()
})

onUnmounted(() => {
  if (ctrlTimer) clearTimeout(ctrlTimer)
  if (kbSeekTimer) clearTimeout(kbSeekTimer)
  document.removeEventListener('fullscreenchange', onFsChange)
  document.removeEventListener('webkitfullscreenchange', onFsChange)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('orientationchange', onViewportChange)
  if (fakeFs.value) endFakeFs()
  if (appFs.value) {
    appFs.value = false
    document.body.style.overflow = ''
    try { window.Android?.exitFullscreen() } catch (e) { /* ignore */ }
  }
  unregisterBack()
  if (typeof window !== 'undefined' && window.__fhFullscreenChanged) {
    delete window.__fhFullscreenChanged
  }
  try { videoRef.value?.pause() } catch (e) { /* ignore */ }
})

defineExpose({
  videoEl: videoRef,
  play, pause, load, reload, togglePlay,
  enterFullscreen, exitFullscreen, toggleFullscreen,
  closePop: () => { popOpen.value = false },
  isFullscreen
})
</script>

<style scoped lang="scss">
.vp-wrap {
  position: relative;
  width: 100%;
  background: #000;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  user-select: none;

  .vp-video {
    width: 100%; height: 100%;
    background: #000; display: block;
  }

  /* 手势层：盖在视频上方收点击/滑动，位于控制条之下 */
  .vp-gesture {
    position: absolute; inset: 0; z-index: 10;
    touch-action: manipulation;   /* 关掉移动端双击缩放，让双击暂停生效 */
  }

  &.fullscreen { aspect-ratio: auto; width: 100%; height: 100%; }

  /* 铺满视口的全屏覆盖层：受限内核假全屏 / App 原生壳全屏 */
  &.fs-fake, &.fs-app {
    position: fixed; inset: 0; z-index: 3000;
    width: 100% !important; height: 100% !important;
    aspect-ratio: auto;
  }

  /* 内层容器：正常时铺满 wrap，所有子元素的定位基准 */
  .vp-inner {
    position: absolute;
    inset: 0;
  }

  /* 手机竖屏锁横失败：旋转内层 90° 模拟横屏（内容右端 = 屏幕下端）。
     真全屏与假全屏两种容器下都成立：宽用视口高、高用视口宽 */
  &.fs-rotated .vp-inner {
    width: 100vh;
    height: 100vw;
    top: 50%; left: 50%;
    transform: translate(-50%, -50%) rotate(90deg);
    transform-origin: center center;
  }
}

.vp-hint {
  position: absolute; left: 50%; top: 14px; transform: translateX(-50%);
  z-index: 25; padding: 5px 14px; border-radius: var(--radius-lg);
  background: rgba(0, 0, 0, .62); color: #fff; font-size: 12px;
  pointer-events: none; white-space: nowrap;
}

/* ---- 控制条 ---- */
.controls {
  position: absolute; left: 0; right: 0; bottom: 0;
  z-index: 15;                    /* 高于手势层，否则拖不动进度条、点不到按钮 */
  background: linear-gradient(to top, rgba(0, 0, 0, .8), rgba(0, 0, 0, 0));
  padding: 26px 14px 10px;
  opacity: 0; transition: opacity .25s;
  pointer-events: none;
  &.show { opacity: 1; pointer-events: auto; }
}

.progress {
  position: relative; height: 5px; margin-bottom: 10px;
  background: rgba(255, 255, 255, .3); border-radius: 3px; cursor: pointer;
  touch-action: none;
  .p-buffered { position: absolute; left: 0; top: 0; bottom: 0; background: rgba(255, 255, 255, .4); border-radius: 3px; }
  .p-current { position: absolute; left: 0; top: 0; bottom: 0; background: var(--primary-fill); border-radius: 3px; }
  .p-handle {
    position: absolute; top: 50%; width: 13px; height: 13px;
    background: var(--primary-fill); border-radius: 50%;
    transform: translate(-50%, -50%);
    box-shadow: 0 0 0 3px rgba(255, 255, 255, .25);
  }
}

.ctrl-row { display: flex; align-items: center; gap: 12px; color: #fff; }
.cbtn { background: none; border: none; color: #fff; padding: 4px; cursor: pointer; display: flex; align-items: center; }
.cbtn svg { width: 20px; height: 20px; fill: currentColor; }
.time { font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.spacer { flex: 1; }

.txt-btn {
  background: none; border: none; color: #fff; font-size: 13px;
  cursor: pointer; padding: 5px 8px; border-radius: 4px;
  display: flex; align-items: center; gap: 4px; white-space: nowrap;
  &:hover { background: rgba(255, 255, 255, .15); }
  svg { width: 14px; height: 14px; fill: currentColor; }
}
.speed {
  background: rgba(255, 255, 255, .15); color: #fff; border: none;
  border-radius: 4px; padding: 3px 6px; font-size: 12px; cursor: pointer;
  option { color: var(--text-1); }
}
.volume { width: 64px; accent-color: var(--primary); }

/* 放大（全屏）播放器才显示的额外按钮组 */
.enh-btns { display: none; align-items: center; gap: 4px; }
.vp-wrap.fullscreen .enh-btns { display: flex; }

/* 选集按钮：桌面隐藏（右侧已有选集栏），手机显示 */
.ep-toggle { display: none; }

/* 选集浮层 */
.ep-pop {
  position: absolute; right: 10px; bottom: 52px; z-index: 20;
  width: 290px; max-height: 70%;
  background: rgba(20, 22, 28, .95); border-radius: var(--radius-sm);
  padding: 12px; overflow-y: auto;
  display: none;
  &.open { display: block; }
}

/* ---- 兜底 / 提示 ---- */
.vp-tap-mask {
  position: absolute; inset: 0; z-index: 30;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px;
  background: rgba(0, 0, 0, .45); cursor: pointer;
  .vp-tap-circle {
    width: 68px; height: 68px; border-radius: 50%;
    background: var(--primary-fill);
    box-shadow: 0 6px 20px rgba(240, 78, 126, .35);
    display: flex; align-items: center; justify-content: center;
  }
  .vp-tap-text { font-size: 13px; color: #fff; }
}
.vp-loading {
  position: absolute; inset: 0; z-index: 25;
  display: flex; align-items: center; justify-content: center;
  pointer-events: none;
  .vp-spinner {
    width: 30px; height: 30px; border-radius: 50%;
    border: 3px solid rgba(255, 255, 255, .25);
    border-top-color: var(--primary);
    animation: vp-rotating 1s linear infinite;
  }
}
@keyframes vp-rotating { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

.vp-seek-hint {
  position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%);
  z-index: 28; pointer-events: none; text-align: center;
  .vp-seek-text { font-size: 15px; color: #fff; text-shadow: 0 1px 4px rgba(0, 0, 0, .8); }
  .vp-seek-bar {
    width: 140px; height: 4px; margin: 8px auto 0;
    background: rgba(255, 255, 255, .25); border-radius: 2px; overflow: hidden;
    .vp-seek-fill { height: 100%; background: var(--primary-fill); border-radius: 2px; }
  }
}
.vp-fade-enter-active, .vp-fade-leave-active { transition: opacity .25s; }
.vp-fade-enter-from, .vp-fade-leave-to { opacity: 0; }

@media (max-width: 760px) {
  .ep-toggle { display: flex; }
  /* 手机：浮层贴边，不被挤到屏幕外 */
  .ep-pop { width: auto; left: 10px; right: 10px; bottom: 56px; max-height: 62%; }
  .controls { padding: 22px 12px 8px; }
}
@media (max-width: 600px) {
  .volume { display: none; }
}
</style>
