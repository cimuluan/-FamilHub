<template>
  <div class="mp-page">
    <!-- ============ 头部导航：返回 / 首页 / 影视 ============ -->
    <nav class="mp-nav">
      <button class="nav-link" @click="goBack">
        <svg viewBox="0 0 24 24"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z"/></svg>
        返回
      </button>
      <span class="sep"></span>
      <button class="nav-link" @click="router.push(isShared ? '/media-audit' : '/')">首页</button>
      <button class="nav-link" @click="router.push(isPrivacy ? '/cloud?tab=private&view=privacy&ptab=media' : isShared ? '/media-audit' : '/cloud?tab=private&view=media')">
        {{ isShared ? '审核中心' : '影视' }}
      </button>
      <div class="nav-title">{{ navTitle }}</div>
    </nav>

    <!-- ============ 两栏主体 ============ -->
    <div class="mp-main">

      <!-- ---------- 左栏 ---------- -->
      <div class="mp-left">
        <!-- 全站统一播放器：单击 显示/隐藏控制条，双击 暂停/播放 -->
        <VideoPlayer
          ref="playerRef"
          :src="currentSrc"
          :auto-reload="false"
          :show-episode-btn="true"
          :tap-hint="true"
          @loadedmetadata="onLoadedMetadata"
          @timeupdate="onTimeUpdate"
          @ended="onEnded"
          @error="onVideoError"
        >
          <template #ctrl-extra>
            <button class="txt-btn" title="上一集" @click.stop="prevEpisode">
              <svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>上一集
            </button>
            <button class="txt-btn" title="下一集" @click.stop="nextEpisode">
              <svg viewBox="0 0 24 24"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>下一集
            </button>
          </template>
          <template #popup>
            <div class="pop-title">选集</div>
            <div class="pop-grid">
              <div
                v-for="ep in episodes"
                :key="'pop-' + ep.id"
                class="pg-item"
                :class="{ active: ep.id === currentId }"
                @click="playEpisode(ep); playerRef?.closePop()"
              >{{ ep.episode }}</div>
            </div>
          </template>
        </VideoPlayer>

        <!-- 信息区：集数标签 + 标题 -->
        <div class="mp-info">
          <span class="ep-tag">第 {{ playingEp?.episode ?? '-' }} 集</span>
          <h1 class="video-title">{{ infoTitle }}</h1>
          <div class="mp-info-actions">
            <el-tag v-if="group?.missing?.length" size="small" type="warning" effect="plain">
              缺 {{ group.missing.length }} 集
            </el-tag>
            <el-tag v-if="newCount" size="small" type="success" effect="plain">
              已同步 {{ newCount }} 个新视频
            </el-tag>
            <el-button size="small" text :class="{ 'is-on': autoNext }" @click="toggleAutoNext">
              连播 {{ autoNext ? '开' : '关' }}
            </el-button>
            <el-button v-if="memoryHint" size="small" text @click="restartFromHead">从头看</el-button>
          </div>
        </div>
      </div>

      <!-- ---------- 右栏：选集 ---------- -->
      <div class="mp-aside">
        <div class="panel">
          <div class="panel-head">正片 <span class="cnt">({{ episodes.length }})</span></div>
          <div v-if="seasons.length > 1" class="season-tabs">
            <div
              v-for="s in seasons"
              :key="s.key"
              class="s-tab"
              :class="{ active: s.key === groupKey }"
              @click="switchSeason(s)"
            >{{ s.name }}</div>
          </div>
          <div class="ep-grid">
            <div
              v-for="ep in episodes"
              :key="'g-' + ep.id"
              class="ep-item"
              :class="{ active: ep.id === currentId }"
              :title="ep.file_name"
              @click="playEpisode(ep)"
            >
              {{ ep.episode }}
              <span v-if="ep.id === playedId && ep.id !== currentId" class="flag">●</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="mp-footer">© 家庭云盘 · 影视播放</div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { media as mediaApi, privacy as privacyApi, privacyToken } from '@/api'
import { useUserStore } from '@/stores/user'
import VideoPlayer from '@/components/VideoPlayer.vue'

const userStore = useUserStore()
const route = useRoute()
const router = useRouter()
const groupKey = computed(() => String(route.params.key || ''))
// prv_ 前缀 = 隐私空间的合集：接口走 /api/privacy/*，视频流要带解锁凭据
const isPrivacy = computed(() => groupKey.value.startsWith('prv_'))
// src=shared = 从「视频审核」页进来的共享合集：接口走 /media/*?shared=1
const isShared = computed(() => String(route.query.src || '') === 'shared')

const group = ref(null)
const episodes = ref([])
const seasons = ref([])
const currentId = ref(null)      // 当前在播的文件 id
const playedId = ref(null)       // 记忆中的那一集（打小圆点）
const loading = ref(true)        // 合集数据加载中
const newCount = ref(0)          // 本次会话新同步进来的视频数
const memoryHint = ref(null)     // 服务端返回的记忆点

// 播放器组件实例；videoRef 指向里面的 <video>，保持原有读写方式不变
const playerRef = ref(null)
const videoRef = computed(() => playerRef.value?.videoEl || null)

// 自动连播开关（与云盘页共用同一个偏好）
const AUTO_KEY = 'mediaAutoPlayNext'
const autoNext = ref(localStorage.getItem(AUTO_KEY) !== '0')

const playingEp = computed(() => episodes.value.find((e) => e.id === currentId.value) || null)
const token = () => localStorage.getItem('token') || ''
const currentSrc = computed(() => {
  if (!currentId.value) return ''
  const t = encodeURIComponent(token())
  // 隐私文件的视频流必须带解锁凭据，否则服务端 401
  const pt = isPrivacy.value ? `&ptoken=${encodeURIComponent(privacyToken.get())}` : ''
  return `/api/cloud/file/${currentId.value}/preview?token=${t}${pt}`
})
const infoTitle = computed(() => {
  const t = group.value?.title || '加载中…'
  return playingEp.value ? `${t} 第${playingEp.value.episode}集` : t
})
const navTitle = computed(() => infoTitle.value)

const LS_KEY = () => `mediaProg_${userStore.user?.id || 'me'}_${groupKey.value}`

// ---------- 加载合集 ----------
const loadSeries = async ({ silent = false } = {}) => {
  if (!silent) loading.value = true
  try {
    const res = isPrivacy.value
      ? await privacyApi.series(groupKey.value)
      : await mediaApi.series(groupKey.value, isShared.value ? { shared: 1 } : undefined)
    const g = res.data.group
    const prevCount = episodes.value.length
    group.value = g
    episodes.value = g.episodes || []
    if (silent && prevCount && episodes.value.length > prevCount) {
      newCount.value += episodes.value.length - prevCount
      setTimeout(() => { newCount.value = 0 }, 4000)
      ElMessage.success(`已同步 ${episodes.value.length - prevCount} 个新视频到「${g.title}」`)
    }
    if (currentId.value && !episodes.value.some((e) => e.id === currentId.value)) {
      ElMessage.warning('当前播放的这一集已不存在')
    }
    return true
  } catch (e) {
    // 隐私凭据过期：明确提示并送回解锁入口
    if (isPrivacy.value && e?.response?.status === 401) {
      privacyToken.clear()
      ElMessage.error('隐私空间已锁定，请回到云盘重新输入密码')
    } else if (!silent) {
      ElMessage.error(e?.response?.data?.message || '影视合集加载失败')
    }
    return false
  } finally {
    if (!silent) loading.value = false
  }
}

/** 同一部作品的其他季（用于右栏季切换） */
const loadSeasons = async () => {
  try {
    const res = isPrivacy.value
      ? await privacyApi.library()
      : await mediaApi.library(isShared.value ? { shared: 1 } : undefined)
    const title = group.value?.title
    if (!title) return
    seasons.value = (res.data.groups || [])
      .filter((g) => g.title === title)
      .sort((a, b) => (a.season || 0) - (b.season || 0))
      .map((g) => ({ key: g.key, season: g.season, name: `第 ${g.season} 季`, count: g.count }))
  } catch (e) { /* 拿不到就只显示当前季 */ }
}

const switchSeason = (s) => {
  if (s.key === groupKey.value) return
  router.push(`/media/${encodeURIComponent(s.key)}`)
}

// ---------- 记忆点 ----------
const readLocal = () => {
  try { return JSON.parse(localStorage.getItem(LS_KEY()) || 'null') } catch (e) { return null }
}
const writeLocal = (data) => {
  try { localStorage.setItem(LS_KEY(), JSON.stringify(data)) } catch (e) { /* ignore */ }
}

const buildPayload = () => {
  const v = videoRef.value
  return {
    groupKey: groupKey.value,
    groupTitle: group.value?.title || '',
    fileId: currentId.value,
    episodeNo: playingEp.value?.episode ?? null,
    position: Math.floor(v?.currentTime || 0),
    duration: Math.floor(v?.duration || 0)
  }
}

let lastSent = 0
/** 上报播放位置：每 5 秒一次；切集 / 离开页面时立即补一次 */
const reportProgress = (immediate = false) => {
  if (!currentId.value || !groupKey.value) return
  const payload = buildPayload()
  writeLocal(payload)
  playedId.value = currentId.value
  const now = Date.now()
  if (!immediate && now - lastSent < 5000) return
  lastSent = now
  mediaApi.progressSave(payload).catch(() => {})
}

const restartFromHead = async () => {
  try { await mediaApi.progressClear(groupKey.value) } catch (e) { /* ignore */ }
  localStorage.removeItem(LS_KEY())
  memoryHint.value = null
  playedId.value = null
  if (episodes.value.length) {
    playEpisode(episodes.value[0], 0)
    ElMessage.success('已清除记忆，从第 1 集开始')
  }
}

const fmt = (s) => {
  if (!Number.isFinite(s) || isNaN(s)) s = 0
  s = Math.max(0, Math.floor(s))
  const m = Math.floor(s / 60)
  const ss = s % 60
  return `${m < 10 ? '0' + m : m}:${ss < 10 ? '0' + ss : ss}`
}

/** 播放位置推进：本地兜底 + 每 5 秒上报一次服务端 */
const onTimeUpdate = () => {
  writeLocal(buildPayload())
  const now = Date.now()
  if (now - lastSent >= 5000) {
    lastSent = now
    reportProgress(true)
  }
}

// ---------- 播放控制 ----------
let pendingSeek = 0
let seekApplied = false

const playEpisode = (ep, at = null) => {
  if (!ep) return
  reportProgress(true)          // 切集前先把上一集的位置落盘
  currentId.value = ep.id
  pendingSeek = at
  seekApplied = false
  nextTick(() => {
    const v = videoRef.value
    if (!v) return
    v.load()
    restoreThenPlay(v, () => playerRef.value?.play(), at)
  })
}

/**
 * 恢复播放位置：优先服务端记忆点，其次本地兜底。
 * 已经播完 95% 以上就从头开始，避免每次进来都停在片尾。
 */
const restoreThenPlay = (v, tryPlay, forceAt = null) => {
  const apply = (sec) => {
    if (!Number.isFinite(sec) || sec <= 5) { tryPlay(); return }
    const target = Math.max(0, Math.min(sec, (v.duration || sec) - 3))
    try { v.currentTime = target } catch (e) { /* ignore */ }
    ElMessage.info(`已为你跳转到上次看到的位置 ${fmt(target)}`)
    tryPlay()
  }
  if (forceAt !== null) { apply(forceAt); return }

  if (memoryHint.value && Number(memoryHint.value.file_id) === Number(currentId.value)) {
    const pos = Number(memoryHint.value.position) || 0
    const dur = Number(memoryHint.value.duration) || 0
    if (dur && pos > dur * 0.95) { tryPlay(); return }
    apply(pos)
    return
  }
  const local = readLocal()
  if (local && Number(local.fileId) === Number(currentId.value) && local.position > 5) {
    apply(local.position)
    return
  }
  tryPlay()
}

const onLoadedMetadata = () => {
  const v = videoRef.value
  if (!v) return
  if (pendingSeek > 0 && !seekApplied) {
    seekApplied = true
    try { v.currentTime = Math.min(pendingSeek, (v.duration || pendingSeek) - 3) } catch (e) { /* ignore */ }
    return
  }
  // 记忆点下发晚于元数据时，这里兜底补一次
  if (!seekApplied && memoryHint.value && Number(memoryHint.value.file_id) === Number(currentId.value)) {
    const pos = Number(memoryHint.value.position) || 0
    const dur = Number(memoryHint.value.duration) || 0
    if (pos > 5 && (!dur || pos < dur * 0.95)) {
      seekApplied = true
      try { v.currentTime = Math.min(pos, (v.duration || pos) - 3) } catch (e) { /* ignore */ }
    }
  }
}

const nextEpisode = () => {
  const idx = episodes.value.findIndex((e) => e.id === currentId.value)
  if (idx >= 0 && idx < episodes.value.length - 1) playEpisode(episodes.value[idx + 1], 0)
}

const prevEpisode = () => {
  const idx = episodes.value.findIndex((e) => e.id === currentId.value)
  if (idx > 0) playEpisode(episodes.value[idx - 1], 0)
}

const onEnded = () => {
  reportProgress(true)
  if (!autoNext.value) return
  const idx = episodes.value.findIndex((e) => e.id === currentId.value)
  if (idx >= 0 && idx < episodes.value.length - 1) playEpisode(episodes.value[idx + 1], 0)
}

const onVideoError = () => {
  if (currentId.value) ElMessage.error('视频加载失败，文件可能已损坏或丢失')
}

const toggleAutoNext = () => {
  autoNext.value = !autoNext.value
  localStorage.setItem(AUTO_KEY, autoNext.value ? '1' : '0')
  ElMessage.success(autoNext.value ? '已开启自动连播' : '已关闭自动连播')
}

const goBack = () => {
  reportProgress(true)
  // 优先回到「进来时的那个 URL」，路径一致才能命中滚动位置记忆；
  // 直接拼 fallback 可能和进来时的 URL 不一致（比如少了 tab 参数）
  const back = typeof window !== 'undefined' ? window.history.state?.back : null
  const fallback = isPrivacy.value
    ? '/cloud?tab=private&view=privacy&ptab=media'
    : isShared.value ? '/media-audit' : '/cloud?tab=private&view=media'
  const backPath = typeof back === 'string' ? back.split('?')[0] : null
  const target = backPath && (backPath === '/cloud' || backPath === '/media-audit') ? back : fallback
  router.replace(target)
}

// ---------- 上传同步 ----------
// 云盘视频有增删（自己上传 / 别人上传 / 改名）时静默刷新，不打断当前播放
let versionSig = ''
let syncTimer = null
const checkVersion = async () => {
  // 隐私空间没有公开的 version 指纹接口，轮询普通接口只会一直 401，直接跳过
  // 共享合集的版本指纹是全站的，这里只关心自己的云盘，也跳过
  if (isPrivacy.value || isShared.value) return
  try {
    const res = await mediaApi.version()
    const sig = res.data?.sig
    if (sig === undefined) return
    if (versionSig && sig !== versionSig) await loadSeries({ silent: true })
    versionSig = sig
  } catch (e) { /* ignore */ }
}

const beforeUnload = () => reportProgress(true)

watch(() => route.params.key, (k) => { if (k) boot() })

const boot = async () => {
  loading.value = true
  currentId.value = null
  episodes.value = []
  seasons.value = []
  memoryHint.value = null
  playedId.value = null
  versionSig = ''

  let mem = null
  try { mem = (await mediaApi.progressGet(groupKey.value)).data } catch (e) { /* ignore */ }
  memoryHint.value = mem
  playedId.value = mem?.file_id || null

  const ok = await loadSeries()
  if (!ok) { loading.value = false; return }

  await checkVersion()
  loadSeasons()

  const remembered = mem && episodes.value.find((e) => e.id === Number(mem.file_id))
  playEpisode(remembered || episodes.value[0])
}

onMounted(() => {
  boot()
  syncTimer = setInterval(checkVersion, 15000)
  window.addEventListener('beforeunload', beforeUnload)
})

onUnmounted(() => {
  reportProgress(true)
  if (syncTimer) clearInterval(syncTimer)
  window.removeEventListener('beforeunload', beforeUnload)
})
</script>

<style scoped lang="scss">
.mp-page {
  min-height: 100vh;
  background: var(--bg-page);
  color: var(--text-1);
}

/* ============ 头部导航 ============ */
.mp-nav {
  position: sticky; top: 0; z-index: 50;
  height: 50px; background: var(--bg-elevated);
  border-bottom: 1px solid var(--bg-subtle);
  display: flex; align-items: center;
  padding: 0 12px; gap: 8px;
  .nav-link {
    background: none; border: none;
    font-size: 15px; color: var(--text-1);
    padding: 8px 12px; cursor: pointer;
    border-radius: 6px;
    display: flex; align-items: center; gap: 4px;
    &:hover { color: var(--primary); background: var(--bg-subtle); }
    svg { width: 18px; height: 18px; fill: currentColor; }
  }
  .sep { width: 1px; height: 20px; background: var(--border); margin: 0 4px; }
  .nav-title {
    flex: 1; text-align: right;
    font-size: 13px; color: var(--text-3);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
}

/* ============ 两栏主体 ============ */
.mp-main {
  max-width: 1300px; margin: 0 auto;
  display: flex; gap: 16px;
  padding: 16px; align-items: flex-start;
}
.mp-left { flex: 1; min-width: 0; background: var(--bg-elevated); border-radius: var(--radius-sm); overflow: hidden; }
.mp-aside { width: 320px; flex: 0 0 320px; }

/* ============ 播放器 ============ */
/* 外壳 + 控制条 + 单击/双击交互由 VideoPlayer 组件统一提供；
   这里只负责「塞进插槽里的内容」的样式（全屏时的上一集/下一集、选集浮层） */
.txt-btn {
  background: none; border: none; color: #fff; font-size: 13px;
  cursor: pointer; padding: 5px 8px; border-radius: 4px;
  display: flex; align-items: center; gap: 4px; white-space: nowrap;
  &:hover { background: rgba(255, 255, 255, .15); }
  svg { width: 14px; height: 14px; fill: currentColor; }
}

/* 选集浮层内容（浮层容器在组件内，这里只管放进插槽的部分） */
.pop-title { color: var(--text-3); font-size: 12px; margin-bottom: 8px; }
.pop-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.pg-item {
  width: 44px; height: 44px; border-radius: 6px;
  background: rgba(255, 255, 255, .12); color: #fff;
  display: flex; align-items: center; justify-content: center;
  font-size: 14px; cursor: pointer;
  &.active { background: var(--primary-fill); }
}

/* ============ 左栏信息区 ============ */
.mp-info {
  padding: 12px 16px 16px;
  .ep-tag {
    display: inline-block; background: var(--primary-fill); color: #fff;
    font-size: 12px; border-radius: 4px; padding: 1px 8px; margin-bottom: 8px;
  }
  .video-title { font-size: 18px; font-weight: 600; line-height: 1.5; }
  .mp-info-actions {
    display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap;
    .is-on { color: var(--primary); }
  }
}

/* ============ 右栏：选集 ============ */
.panel { background: var(--bg-elevated); border-radius: var(--radius-sm); overflow: hidden; }
.panel-head {
  padding: 12px 14px 0; font-size: 15px; font-weight: 600;
  display: flex; align-items: center; gap: 8px;
  .cnt { font-size: 12px; color: var(--text-3); font-weight: 400; }
}
.season-tabs { display: flex; gap: 6px; padding: 10px 14px 0; flex-wrap: wrap; }
.s-tab {
  font-size: 12px; color: var(--text-2); padding: 4px 10px;
  border-radius: 4px; cursor: pointer; background: var(--bg-subtle);
  &.active { color: var(--primary); background: var(--primary-soft); font-weight: 600; }
}
.ep-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; padding: 12px 14px 14px; }
.ep-item {
  position: relative;
  height: 42px; border-radius: 6px;
  background: var(--bg-subtle); color: var(--text-1);
  display: flex; align-items: center; justify-content: center;
  font-size: 14px; font-weight: 600; cursor: pointer; user-select: none;
  &:active { background: var(--border); }
  &.active { background: var(--primary-fill); color: #fff; }
  .flag { position: absolute; top: -1px; right: 2px; font-size: 9px; color: var(--success); font-weight: 400; }
  &.active .flag { color: #fff; }
}

.mp-footer {
  max-width: 1300px; margin: 0 auto;
  padding: 0 16px 24px; color: var(--text-3); font-size: 12px; text-align: center;
}

/* 缓冲转圈 / 自动播放被拦截时的「点击播放」兜底：已内置在 VideoPlayer 组件中 */

@media (max-width: 900px) {
  .mp-main { flex-direction: column; padding: 10px; }
  .mp-aside { width: 100%; flex: none; }
}
@media (max-width: 600px) {
  .nav-title { font-size: 12px; }
}
</style>
