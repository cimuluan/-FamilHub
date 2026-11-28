<template>
  <div ref="rootEl" class="cloud-video-thumb">
    <!-- 服务端已有缩略图：直接显示小图，不触碰视频本体 -->
    <img v-if="phase === 'done' && thumbSrc" :src="thumbSrc" class="vt-img" alt="" @error="onThumbImgError" />
    <!-- 首次浏览：滚动到可见才加载视频元数据并抓一帧 -->
    <video
      v-else-if="phase === 'loading'"
      ref="videoEl"
      class="vt-video"
      muted
      playsinline
      preload="metadata"
      :src="srcUrl"
      @loadedmetadata="onLoadedMetadata"
      @loadeddata="onLoadedData"
      @seeked="onSeeked"
      @error="onFail"
    />
    <!-- 未激活或失败：静态占位，零网络请求 -->
    <div v-else class="vt-placeholder">
      <el-icon size="40" color="var(--primary)"><VideoPlay /></el-icon>
      <span v-if="phase === 'failed'" class="vt-hint">缩略图生成失败</span>
    </div>
  </div>
</template>

<script>
// 模块级并发限制：所有卡片共享，同时最多 2 个视频在抓帧
const thumbQueue = []
let thumbActive = 0
function thumbAcquire(run) {
  if (thumbActive < 2) { thumbActive++; run() } else thumbQueue.push(run)
}
function thumbRelease() {
  thumbActive--
  const next = thumbQueue.shift()
  if (next) { thumbActive++; next() }
}
</script>

<script setup>
import { ref, onMounted, onBeforeUnmount, computed, nextTick, watch } from 'vue'
import { VideoPlay } from '@element-plus/icons-vue'

const props = defineProps({
  file: { type: Object, required: true },
  // 隐私空间的文件需要带解锁凭据，否则 preview/thumb 一律 401
  ptoken: { type: String, default: '' }
})

const phase = ref(props.file.has_thumb ? 'init' : 'idle') // idle -> loading -> done | failed
const thumbSrc = ref('')
const videoEl = ref(null)
const rootEl = ref(null)

const token = () => encodeURIComponent(localStorage.getItem('token') || '')
const pqs = () => (props.ptoken ? `&ptoken=${encodeURIComponent(props.ptoken)}` : '')
const srcUrl = computed(() => `/api/cloud/file/${props.file.id}/preview?token=${token()}${pqs()}`)

// 服务端已有缩略图：直接用，全程不加载视频
const buildThumbSrc = () => `/api/cloud/file/${props.file.id}/thumb?token=${token()}${pqs()}`
if (props.file.has_thumb) {
  thumbSrc.value = buildThumbSrc()
  phase.value = 'done'
}

// 隐私空间的凭据可能比组件挂载更晚就绪（解锁后同步 ptoken）。
// 凭据到位后补上 ptoken 重新取图，否则第一次取得的是 401，卡片会一直空着。
watch(
  () => props.ptoken,
  () => {
    if (captured || !props.file.has_thumb) return
    thumbSrc.value = buildThumbSrc()
    phase.value = 'done'
  }
)

// ---- 并发限制：通过模块级 thumbAcquire / thumbRelease 控制 ----

let observer = null
let planned = false          // 是否已计算出候选时间点
let captured = false
let disposed = false
let seekCandidates = []      // 依次尝试的时间点（秒）
let seekIdx = 0
let fallbackTimer = null     // 超时兜底：再怎么卡住也要出一张图

// 抓帧时间点：优先 2 秒处，若该帧几乎全黑则依次往后尝试
function planSeekTimes(duration) {
  const list = []
  const d = Number.isFinite(duration) && duration > 0 ? duration : null
  if (!d) {
    list.push(2, 0)
  } else {
    list.push(Math.min(2, d * 0.5))
    if (d > 4) list.push(Math.min(5, d - 0.2))
    if (d > 8) list.push(Math.min(10, d - 0.2))
    if (d > 15) list.push(Math.min(d * 0.35, d - 0.2))
    if (d > 30) list.push(Math.min(d * 0.6, d - 0.2))
    list.push(Math.max(0, d - 0.2))
    list.push(0)
  }
  // 去重并过滤无效值
  const seen = new Set()
  return list.filter((t) => {
    if (!Number.isFinite(t) || t < 0) return false
    const k = Math.round(t * 10)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

// 采样判断这张抓帧是不是几乎全黑（片头黑场 / 纯色卡）
function isBlackFrame(canvas) {
  try {
    const ctx = canvas.getContext('2d')
    const { width: w, height: h } = canvas
    if (!w || !h) return false
    const data = ctx.getImageData(0, 0, w, h).data
    let sum = 0
    let n = 0
    let bright = 0
    const step = 4 * 17 // 稀疏采样，约每 17 个像素取一个
    for (let i = 0; i < data.length; i += step) {
      const lum = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
      sum += lum
      if (lum > 40) bright++
      n++
    }
    if (!n) return false
    const avg = sum / n
    // 平均亮度很低 且 几乎没有亮像素 -> 判定为黑帧
    return avg < 14 && bright / n < 0.02
  } catch (e) {
    return false // getImageData 失败（跨域等）时不拦截
  }
}

function seekToNext() {
  const v = videoEl.value
  if (!v) return
  if (seekIdx >= seekCandidates.length) {
    capture(true) // 所有候选都黑，就用最后一帧，总比没有强
    return
  }
  const t = seekCandidates[seekIdx++]
  if (Math.abs(v.currentTime - t) < 0.05) {
    capture() // 已经在目标位置，不会再触发 seeked
    return
  }
  try {
    v.currentTime = t
  } catch (e) {
    capture()
  }
}

onMounted(() => {
  if (phase.value === 'done') return
  observer = new IntersectionObserver((entries) => {
    if (entries.some(e => e.isIntersecting)) {
      observer.disconnect()
      observer = null
      thumbAcquire(startCapture)
    }
  }, { rootMargin: '100px' })
  observer.observe(rootEl.value)
})

onBeforeUnmount(() => {
  disposed = true
  if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null }
  if (observer) { observer.disconnect(); observer = null }
  destroyVideo()
})

function destroyVideo() {
  const v = videoEl.value
  if (v) {
    try { v.pause(); v.removeAttribute('src'); v.load() } catch (e) { /* ignore */ }
  }
}

function startCapture() {
  if (disposed) { thumbRelease(); return }
  phase.value = 'loading'
  // 兜底：元数据/seek 事件迟迟不来时，直接抓当前帧，避免卡片永远停在占位图
  fallbackTimer = setTimeout(() => {
    if (!captured) capture(true)
  }, 8000)
}

function onLoadedMetadata() {
  const v = videoEl.value
  if (!v || planned) return
  planned = true
  seekCandidates = planSeekTimes(v.duration)
  seekIdx = 0
  seekToNext()
}

function onLoadedData() {
  const v = videoEl.value
  if (!v) return
  if (!planned) {
    planned = true
    seekCandidates = planSeekTimes(v.duration)
    seekIdx = 0
  }
  // seek 事件可能永远不来（某些编码/浏览器），数据够了就直接抓
  if (seekIdx === 0 || !v.seekable || v.seekable.length === 0) capture()
}

function onSeeked() {
  capture()
}

function capture(force = false) {
  if (captured) return
  const v = videoEl.value
  if (!v || !v.videoWidth || !v.videoHeight) return
  const W = 240
  const H = Math.round(v.videoHeight * (W / v.videoWidth))
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  canvas.getContext('2d').drawImage(v, 0, 0, W, H)

  // 抓到黑场就往后换一帧，最多试完所有候选点
  if (!force && isBlackFrame(canvas) && seekIdx < seekCandidates.length) {
    seekToNext()
    return
  }

  captured = true
  if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null }
  canvas.toBlob((blob) => {
    if (!blob) { fail(); return }
    thumbSrc.value = URL.createObjectURL(blob)
    phase.value = 'done'   // 立即切换为静态图并销毁 video，停止一切下载
    destroyVideo()
    thumbRelease()
    uploadThumb(blob)
  }, 'image/jpeg', 0.72)
}

function uploadThumb(blob) {
  fetch(`/api/cloud/file/${props.file.id}/thumb`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${localStorage.getItem('token') || ''}`,
      'Content-Type': 'image/jpeg',
      ...(props.ptoken ? { 'x-privacy-token': props.ptoken } : {})
    },
    body: blob
  }).then(r => {
    if (r.ok) props.file.has_thumb = 1
  }).catch(() => { /* 静默失败：下次浏览再生成 */ })
}

function onFail() {
  fail()
}

// 服务端缩略图丢失/损坏时回退到重新抓帧流程
let thumbRetried = false
function onThumbImgError() {
  // 隐私凭据晚到导致的 401：先带上 ptoken 重试一次，别急着退回抓帧（抓帧对隐私视频更慢）
  if (!thumbRetried && props.ptoken && !String(thumbSrc.value).includes('ptoken=')) {
    thumbRetried = true
    thumbSrc.value = buildThumbSrc()
    return
  }
  if (props.file.has_thumb) {
    props.file.has_thumb = 0
    thumbSrc.value = ''
    phase.value = 'idle'
    planned = false
    captured = false
    seekCandidates = []
    seekIdx = 0
    nextTick(() => {
      observer = new IntersectionObserver((entries) => {
        if (entries.some(e => e.isIntersecting)) {
          observer.disconnect()
          observer = null
          thumbAcquire(startCapture)
        }
      }, { rootMargin: '100px' })
      if (rootEl.value) observer.observe(rootEl.value)
    })
  }
}

function fail() {
  if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null }
  phase.value = 'failed'
  destroyVideo()
  thumbRelease()
}
</script>

<style scoped>
.cloud-video-thumb {
  width: 100%;
  height: 100%;
  position: relative;
}
.vt-img, .vt-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.vt-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: linear-gradient(135deg, var(--primary-soft) 0%, var(--primary-soft) 100%);
}
.vt-hint {
  font-size: 12px;
  color: var(--text-3);
}
</style>
