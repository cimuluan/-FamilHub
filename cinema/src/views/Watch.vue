<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, getToken, getPToken, setPrivacyActive, lockPToken } from '../api'
import { toast } from '../utils/toast'
import VideoPlayer from '../components/VideoPlayer.vue'

const route = useRoute()
const router = useRouter()

const groupKey = computed(() => decodeURIComponent(String(route.params.key || '')))
const isPrivacy = computed(() => groupKey.value.startsWith('prv_'))

const group = ref(null)
const episodes = computed(() => group.value?.episodes || [])
const loading = ref(true)
const err = ref('')

const currentId = ref(0)
const playingEp = computed(() => episodes.value.find((e) => e.id === currentId.value) || null)
const memoryHint = ref(null)
const playedId = ref(null)
const playerRef = ref(null)
const video = computed(() => playerRef.value?.videoEl || null)

const currentSrc = computed(() => {
  if (!currentId.value) return ''
  const q = `token=${encodeURIComponent(getToken())}`
    + (isPrivacy.value && getPToken() ? `&ptoken=${encodeURIComponent(getPToken())}` : '')
  return `/api/cloud/file/${currentId.value}/preview?${q}`
})

const infoTitle = computed(() =>
  episodes.value.length > 1 && playingEp.value
    ? `${group.value?.title} · 第${playingEp.value.episode}集`
    : (group.value?.title || ''))

async function fetchGroup() {
  const k = encodeURIComponent(groupKey.value)
  if (isPrivacy.value) {
    return (await api(`/privacy/series?key=${k}`)).group
  }
  if (String(route.query.src) === 'mine') {
    return (await api(`/media/series?key=${k}`)).group
  }
  // 共享片库进来：优先共享库，找不到再退回自己的库（自己上传的也在自己库里）
  try {
    return (await api(`/media/series?key=${k}&shared=1`)).group
  } catch (e) {
    return (await api(`/media/series?key=${k}`)).group
  }
}

// ---------- 记忆点 ----------
const LS_KEY = () => `cinema_pos_${groupKey.value}`
const readLocal = () => { try { return JSON.parse(localStorage.getItem(LS_KEY()) || 'null') } catch { return null } }
const writeLocal = (d) => { try { localStorage.setItem(LS_KEY(), JSON.stringify(d)) } catch { /* ignore */ } }

const buildPayload = () => ({
  groupKey: groupKey.value,
  groupTitle: group.value?.title || '',
  fileId: currentId.value,
  episodeNo: playingEp.value?.episode ?? null,
  position: Math.floor(video.value?.currentTime || 0),
  duration: Math.floor(video.value?.duration || 0)
})

let lastSent = 0
const reportProgress = (immediate = false) => {
  if (!currentId.value || !groupKey.value) return
  const payload = buildPayload()
  writeLocal(payload)
  playedId.value = currentId.value
  const now = Date.now()
  if (!immediate && now - lastSent < 5000) return
  lastSent = now
  api('/media/progress', { method: 'POST', body: payload, quiet: true }).catch(() => {})
}

const restartFromHead = async () => {
  try { await api(`/media/progress?key=${encodeURIComponent(groupKey.value)}`, { method: 'DELETE' }) } catch { /* ignore */ }
  localStorage.removeItem(LS_KEY())
  memoryHint.value = null
  playedId.value = null
  if (episodes.value.length) playEpisode(episodes.value[0], 0)
}

const onTimeUpdate = () => {
  const now = Date.now()
  if (now - lastSent >= 5000) { lastSent = now; reportProgress(true) }
}

// ---------- 播放控制 ----------
let pendingSeek = 0
let seekApplied = false

const playEpisode = (ep, at = null) => {
  if (!ep) return
  reportProgress(true)
  currentId.value = ep.id
  pendingSeek = at
  seekApplied = false
  nextTick(() => {
    const v = video.value
    if (!v) return
    v.load()
    v.play().catch(() => {})
  })
}

const step = (dir) => {
  if (!episodes.value.length) return
  const idx = episodes.value.findIndex((e) => e.id === currentId.value)
  const next = episodes.value[Math.min(Math.max((idx < 0 ? 0 : idx) + dir, 0), episodes.value.length - 1)]
  if (next && next.id !== currentId.value) playEpisode(next)
}
const prevEpisode = () => step(-1)
const nextEpisode = () => step(1)

const onEnded = () => {
  reportProgress(true)
  // 播完自动下一集
  const idx = episodes.value.findIndex((e) => e.id === currentId.value)
  if (idx >= 0 && idx < episodes.value.length - 1) playEpisode(episodes.value[idx + 1], 0)
}

const onLoadedMetadata = () => {
  const v = video.value
  if (!v || seekApplied) return
  seekApplied = true
  const hint = memoryHint.value
  if (pendingSeek > 0) {
    try { v.currentTime = Math.min(pendingSeek, (v.duration || pendingSeek) - 3) } catch { /* ignore */ }
    return
  }
  if (hint && Number(hint.file_id) === Number(currentId.value)) {
    const pos = Number(hint.position) || 0
    const dur = Number(hint.duration) || 0
    if (dur && pos > dur * 0.95) return  // 看完了，从头播
    if (pos > 5) { try { v.currentTime = Math.min(pos, (v.duration || pos) - 3) } catch { /* ignore */ } }
  }
}

const goBack = () => {
  reportProgress(true)
  const back = window.history.state?.back
  if (typeof back === 'string') router.replace(back)
  else router.replace('/')
}

// 有锁隐私片：观看期间标记「在隐私区活动」（不触发 10 分钟闲置锁）；离开播放页恢复计时
const lockNow = () => {
  reportProgress(true)
  lockPToken()
  toast('私有片库已锁定')
  router.replace({ path: '/', query: { tab: 'private' } })
}

// ---------- 收藏（个人空间「我的收藏」） ----------
const faved = ref(false)
const favBusy = ref(false)
const checkFav = async () => {
  if (!episodes.value.length) return
  try {
    const ids = episodes.value.map((e) => e.id).join(',')
    const data = await api(`/media/fav-check?file_ids=${ids}`, { quiet: true })
    faved.value = !!data?.faved
  } catch { /* 静默 */ }
}
const toggleFav = async () => {
  if (!episodes.value.length || favBusy.value) return
  favBusy.value = true
  try {
    const data = await api('/media/favorite', {
      method: 'POST',
      body: { fileIds: episodes.value.map((e) => e.id) }
    })
    faved.value = !!data.faved
    toast(faved.value ? '已加入收藏，可在个人空间查看' : '已取消收藏')
  } catch (e) {
    toast(e.message || '操作失败')
  } finally {
    favBusy.value = false
  }
}

// 续播提示（记忆锚点）
const resumeNote = ref('')
let resumeTimer = null
const showResumeNote = (ep) => {
  const hint = memoryHint.value
  if (!hint || Number(hint.position) <= 5) return
  if (ep && Number(hint.file_id) !== Number(ep.id)) return
  const m = Math.floor(Number(hint.position) / 60)
  const s = String(Math.floor(Number(hint.position) % 60)).padStart(2, '0')
  resumeNote.value = `已定位到上次观看${hint.episode_no ? `：第${hint.episode_no}集 ${m}:${s}` : `：${m}:${s}`}`
  clearTimeout(resumeTimer)
  resumeTimer = setTimeout(() => { resumeNote.value = '' }, 5000)
}

const onBeforeUnload = () => reportProgress(true)

onMounted(async () => {
  setPrivacyActive(isPrivacy.value)
  try {
    group.value = await fetchGroup()
    if (!group.value || !episodes.value.length) throw new Error('该合集暂无视频')
    try {
      memoryHint.value = await api(`/media/progress?key=${encodeURIComponent(groupKey.value)}`, { quiet: true })
    } catch { memoryHint.value = null }
    // 默认播记忆点那一集，否则第 1 集
    const start = memoryHint.value
      ? episodes.value.find((e) => e.id === Number(memoryHint.value.file_id))
      : null
    playEpisode(start || episodes.value[0])
    if (start) showResumeNote(start)
    checkFav()
  } catch (e) {
    err.value = e.message || '加载失败'
  } finally {
    loading.value = false
  }
})

onUnmounted(() => {
  reportProgress(true)
  setPrivacyActive(false)
  clearTimeout(resumeTimer)
})
window.addEventListener('beforeunload', onBeforeUnload)
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))
</script>

<template>
  <div class="watch-page">
    <nav class="w-nav">
      <button class="w-btn" @click="goBack">‹ 返回</button>
      <button class="w-btn" @click="router.replace('/')">首页</button>
      <button v-if="isPrivacy" class="w-btn lock" title="立即锁定隐私片库" @click="lockNow">🔒 锁定</button>
      <div class="w-title">{{ infoTitle }}</div>
      <span v-if="group?.uploaders?.length" class="w-from">来自 {{ group.uploaders.join('、') }}</span>
    </nav>

    <transition name="fade">
      <div v-if="resumeNote" class="resume-note">{{ resumeNote }}</div>
    </transition>

    <p v-if="loading" class="w-state">加载中…</p>
    <p v-else-if="err" class="w-state w-err">{{ err }}</p>

    <div v-else class="w-main">
      <div class="w-left">
        <VideoPlayer
          ref="playerRef"
          :src="currentSrc"
          :auto-reload="false"
          :show-episode-btn="true"
          :tap-hint="true"
          @loadedmetadata="onLoadedMetadata"
          @timeupdate="onTimeUpdate"
          @ended="onEnded"
        >
          <template #ctrl-extra>
            <button class="txt-btn" title="上一集" @click.stop="prevEpisode">上一集</button>
            <button class="txt-btn" title="下一集" @click.stop="nextEpisode">下一集</button>
          </template>
          <template #popup>
            <div class="pop-title">选集</div>
            <div class="pop-grid">
              <button
                v-for="ep in episodes" :key="'p' + ep.id"
                class="pg-item" :class="{ active: ep.id === currentId }"
                @click="playEpisode(ep); playerRef?.closePop()"
              >{{ ep.episode }}</button>
            </div>
          </template>
        </VideoPlayer>

        <div class="w-info">
          <h1>{{ group.title }}<span v-if="group.season > 1" class="season">第{{ group.season }}季</span></h1>
          <div class="w-ops">
            <span class="cnt">共 {{ episodes.length }} 集</span>
            <button class="mini-btn" @click="restartFromHead">从头看</button>
            <button class="mini-btn" @click="nextEpisode">下一集</button>
            <button
              class="mini-btn fav" :class="{ on: faved }" :disabled="favBusy"
              :title="faved ? '取消收藏' : '加入收藏'"
              @click="toggleFav"
            >★ {{ faved ? '已收藏' : '收藏' }}</button>
          </div>
        </div>

        <!-- 手机端选集：右侧选集栏在窄屏隐藏，这里补一份网格，避免下方整片空白 -->
        <section class="w-eps-m" aria-label="选集">
          <div class="panel">选集（共 {{ episodes.length }} 集）</div>
          <div class="ep-grid">
            <button
              v-for="ep in episodes" :key="'m' + ep.id"
              class="ep-item" :class="{ active: ep.id === currentId }"
              :title="ep.file_name"
              @click="playEpisode(ep)"
            >{{ ep.episode }}<span v-if="ep.id === playedId && ep.id !== currentId" class="flag">●</span></button>
          </div>
        </section>
      </div>

      <aside class="w-aside">
        <div class="panel">正片（{{ episodes.length }}）</div>
        <div class="ep-grid">
          <button
            v-for="ep in episodes" :key="ep.id"
            class="ep-item" :class="{ active: ep.id === currentId }"
            :title="ep.file_name"
            @click="playEpisode(ep)"
          >{{ ep.episode }}<span v-if="ep.id === playedId && ep.id !== currentId" class="flag">●</span></button>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.watch-page { min-height: 100vh; display: flex; flex-direction: column; }
.w-nav {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: var(--sp-3) var(--sp-5);
  padding-top: calc(var(--sp-3) + env(safe-area-inset-top));
  border-bottom: 1px solid var(--border);
  background: rgba(255, 255, 255, 0.94);
}
.w-btn {
  background: transparent;
  border: 1px solid var(--border-strong);
  color: var(--text-1);
  border-radius: var(--radius-sm);
  padding: 6px 16px;
  font-size: 14px;
  min-height: 34px;
}
.w-btn:hover { border-color: var(--primary); color: var(--primary); }
.w-btn.lock { color: var(--accent-warm); border-color: rgba(196, 126, 76, 0.5); }
.w-btn.lock:hover { border-color: var(--accent-warm); color: var(--accent-warm); }

.resume-note {
  position: fixed;
  left: 50%;
  top: calc(64px + env(safe-area-inset-top));
  transform: translateX(-50%);
  z-index: 200;
  background: rgba(0, 0, 0, 0.8);
  color: #fff;
  font-size: 13px;
  padding: 8px 18px;
  border-radius: var(--radius-sm);
  pointer-events: none;
}
.fade-enter-active, .fade-leave-active { transition: opacity var(--dur-base); }
.fade-enter-from, .fade-leave-to { opacity: 0; }
.w-title {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 600;
}
.w-from { color: var(--text-3); font-size: 13px; flex-shrink: 0; }

.w-state { text-align: center; color: var(--text-3); padding: var(--sp-8) 0; }
.w-err { color: var(--danger); }

.w-main {
  flex: 1;
  display: grid;
  grid-template-columns: 1fr 300px;
  gap: var(--sp-4);
  padding: var(--sp-4) var(--sp-5);
  align-items: start;
}
.w-left { min-width: 0; }
.w-info { padding: var(--sp-3) var(--sp-2) 0; }
.w-info h1 { margin: 0; font-size: 18px; font-weight: 600; }
.season { margin-left: 10px; font-size: 13px; color: var(--text-3); font-weight: 400; }
.w-ops { display: flex; align-items: center; gap: var(--sp-3); margin-top: var(--sp-2); }
.cnt { color: var(--text-3); font-size: 13px; }
.mini-btn {
  background: transparent;
  border: 1px solid var(--border-strong);
  color: var(--text-2);
  border-radius: var(--radius-sm);
  padding: 4px 12px;
  font-size: 13px;
  min-height: 32px;
}
.mini-btn:hover { border-color: var(--primary); color: var(--primary); }
.mini-btn.fav.on {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-soft);
  font-weight: 600;
}

.w-aside {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: var(--sp-3);
  max-height: 70vh;
  overflow-y: auto;
}
/* 手机端选集区：桌面隐藏，右侧选集栏够用 */
.w-eps-m { display: none; }
.panel { font-weight: 600; margin-bottom: var(--sp-3); font-size: 14px; }
.ep-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(52px, 1fr)); gap: var(--sp-2); }
.ep-item {
  position: relative;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  color: var(--text-2);
  border-radius: var(--radius-sm);
  padding: 8px 0;
  font-size: 14px;
  text-align: center;
  min-height: 36px;
}
.ep-item:hover { border-color: var(--primary); color: var(--text-1); }
.ep-item.active {
  background: var(--primary-fill);
  border-color: var(--primary-fill);
  color: var(--on-primary);
}
.flag { position: absolute; top: 2px; right: 5px; font-size: 9px; color: var(--accent-warm); }

.pop-title { font-weight: 600; margin-bottom: 8px; }.pop-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(48px, 1fr)); gap: 6px; }
.pg-item {
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  color: var(--text-2);
  border-radius: var(--radius-sm);
  padding: 6px 0;
  font-size: 13px;
  min-height: 32px;
}
.pg-item.active { background: var(--primary-fill); color: var(--on-primary); border-color: var(--primary-fill); }

.txt-btn {
  background: transparent;
  border: none;
  color: #fff;
  font-size: 13px;
  padding: 4px 10px;
  opacity: 0.85;
}
.txt-btn:hover { opacity: 1; }

@media (max-width: 900px) {
  .w-main { grid-template-columns: 1fr; padding: 0; gap: 0; }
  .w-aside { display: none; }   /* 手机/电视窄屏：选集走播放器控制条上的「选集」 */

  /* 手机上播放器铺满整行，比两侧留 24px 边更像正经播放器 */
  .w-left { margin: 0; }
  .w-info { padding: 12px 16px 0; }

  .w-nav { gap: 8px; padding: 8px 12px; padding-top: calc(8px + env(safe-area-inset-top)); }
  .w-btn { padding: 5px 10px; font-size: 13px; min-height: 32px; }
  .w-title { font-size: 14px; }
  .w-from { display: none; }      /* 手机上把标题空间让出来，来源在标题下方无关紧要 */

  .w-info h1 { font-size: 17px; }
  .w-ops { gap: 8px; flex-wrap: wrap; }
  .mini-btn { padding: 4px 10px; font-size: 12.5px; min-height: 30px; }
  .cnt { font-size: 12px; }

  /* 选集网格上屏，补上被隐藏的右侧栏 */
  .w-eps-m {
    display: block;
    margin: var(--sp-4) 16px 0;
    padding: var(--sp-3);
    padding-bottom: 32px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }
  .w-eps-m .panel { margin-bottom: var(--sp-2); font-size: 13.5px; }
  .w-eps-m .ep-grid { grid-template-columns: repeat(auto-fill, minmax(56px, 1fr)); }
}
</style>
