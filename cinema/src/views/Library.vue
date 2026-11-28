<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, getPToken, setPToken, lockPToken, setPrivacyActive } from '../api'
import { toast } from '../utils/toast'
import VideoCard from '../components/VideoCard.vue'

const route = useRoute()
const router = useRouter()

const tab = computed(() => ['shared', 'mine', 'private'].includes(route.query.tab) ? route.query.tab : 'shared')

const keyword = ref('')
const loading = ref(false)
const err = ref('')
const groups = ref([])
const progressMap = ref({})

// 隐私片库解锁
const unlocked = ref(false)
const pwd = ref('')
const unlocking = ref(false)
const unlockErr = ref('')

// 每日随机种子：同一天内轮播/推荐稳定，跨天自动换
const todayStr = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const refreshN = ref(0)
const hashStr = (s) => {
  let h = 1779033703
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  return h >>> 0
}
const mulberry32 = (a) => () => {
  a |= 0; a = (a + 0x6D2B79F5) | 0
  let t = Math.imul(a ^ (a >>> 15), 1 | a)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
/** 稳定洗牌：seed 相同结果相同 */
const seededPick = (list, n, seed) => {
  const rand = mulberry32(hashStr(seed))
  const arr = list.map((v) => ({ v, r: rand() })).sort((a, b) => a.r - b.r)
  return arr.slice(0, n).map((x) => x.v)
}

const bannerItems = computed(() =>
  tab.value === 'shared'
    ? seededPick(groups.value, Math.min(3, groups.value.length), 'banner#' + todayStr())
    : [])

const recommendItems = computed(() =>
  tab.value === 'shared'
    ? seededPick(groups.value, Math.min(8, groups.value.length), `rec#${todayStr()}#${refreshN.value}`)
    : [])

const shuffleRecommend = () => { refreshN.value += 1 }

async function loadProgress() {
  try {
    progressMap.value = (await api('/media/progress', { quiet: true })) || {}
  } catch { progressMap.value = {} }
}

async function load() {
  loading.value = true
  err.value = ''
  try {
    if (tab.value === 'shared') {
      const data = await api('/media/library?shared=1')
      groups.value = data.groups || []
    } else if (tab.value === 'mine') {
      const data = await api('/media/library')
      groups.value = data.groups || []
    } else {
      if (!getPToken()) { unlocked.value = false; groups.value = []; return }
      const data = await api('/privacy/library')
      groups.value = (data.groups || []).map((g) => ({ ...g, key: g.key }))
      unlocked.value = true
    }
  } catch (e) {
    err.value = e.message
    if (tab.value === 'private') unlocked.value = false
    groups.value = []
  } finally {
    loading.value = false
    nextTick(restoreScroll)
  }
}

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase()
  if (!k) return groups.value
  return groups.value.filter((g) => String(g.title).toLowerCase().includes(k))
})

const watchTo = (g) => `/watch/${encodeURIComponent(g.key)}?src=${tab.value === 'private' ? 'private' : tab.value}`

// ---------- 解锁 / 锁定 ----------
const unlock = async () => {
  unlockErr.value = ''
  if (!/^\d{6}$/.test(pwd.value)) { unlockErr.value = '请输入 6 位数字隐私密码'; return }
  unlocking.value = true
  try {
    const data = await api('/privacy/unlock', { method: 'POST', body: { password: pwd.value } })
    setPToken(data.ptoken, data.expiresAt)
    pwd.value = ''
    toast('已解锁，离开私有片库 10 分钟后自动锁定')
    await load()
  } catch (e) {
    unlockErr.value = e.message
  } finally {
    unlocking.value = false
  }
}

const manualLock = () => {
  lockPToken()
  unlocked.value = false
  groups.value = []
  toast('私有片库已锁定')
}

// ---------- 轮播 ----------
const bannerIdx = ref(0)
let bannerTimer = null
const bannerGo = (i) => {
  if (!bannerItems.value.length) return
  bannerIdx.value = (i + bannerItems.value.length) % bannerItems.value.length
}
watch(bannerItems, () => { bannerIdx.value = 0 })
watch([tab, () => groups.value.length], () => { bannerIdx.value = 0 })

// ---------- 隐私区活动标记：离开 10 分钟自动锁 ----------
watch(tab, (t) => {
  keyword.value = ''
  setPrivacyActive(t === 'private')
  load()
}, { immediate: false })

let idleTimer = null
onMounted(async () => {
  setPrivacyActive(tab.value === 'private')
  // 每 30 秒检查一次隐私凭据：在隐私区内会顺带刷新闲置计时；一旦被自动锁定立即回到解锁面板
  idleTimer = setInterval(() => {
    if (tab.value !== 'private') return
    if (getPToken()) return
    if (unlocked.value) {
      unlocked.value = false
      groups.value = []
      toast('已离开私有片库超过 10 分钟，已自动锁定')
    }
  }, 30 * 1000)
  await load()
  loadProgress()
  bannerTimer = setInterval(() => bannerGo(bannerIdx.value + 1), 4500)
})
onBeforeUnmount(() => {
  clearInterval(idleTimer)
  clearInterval(bannerTimer)
  setPrivacyActive(false)
  saveScroll()
})

// ---------- 滚动位置记忆：从播放页返回时留在原地 ----------
const SCROLL_KEY = 'cinema_scroll_mem'
const readScrollMem = () => { try { return JSON.parse(sessionStorage.getItem(SCROLL_KEY) || '{}') } catch { return {} } }
const saveScroll = () => {
  if (route.path !== '/') return
  const mem = readScrollMem()
  mem[tab.value] = window.scrollY || 0
  try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify(mem)) } catch { /* ignore */ }
}
const restoreScroll = () => {
  const mem = readScrollMem()
  const y = Number(mem[tab.value] || 0)
  if (y > 0) window.scrollTo(0, y)
}
const switchTab = (t) => {
  // 重复点当前「共享片库」= 刷新推荐（对应「点击推荐就能刷新」）
  if (t === tab.value) {
    if (t === 'shared') { shuffleRecommend(); window.scrollTo({ top: 0, behavior: 'smooth' }) }
    return
  }
  saveScroll()
  // 主动点击切换 = 新一次浏览，目标 tab 回到顶部；返回场景不清零，留在原地
  const mem = readScrollMem()
  mem[t] = 0
  try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify(mem)) } catch { /* ignore */ }
  router.push({ path: '/', query: t === 'shared' ? {} : { tab: t } })
}

window.addEventListener('scroll', saveScroll, { passive: true })
onBeforeUnmount(() => window.removeEventListener('scroll', saveScroll))
</script>

<template>
  <main class="library-page">
    <!-- 轮播：每日随机 3 部共享影片 -->
    <section v-if="tab === 'shared' && bannerItems.length" class="banner" aria-label="今日推荐轮播">
      <div class="banner-track" :style="{ transform: `translateX(-${bannerIdx * 100}%)` }">
        <div v-for="b in bannerItems" :key="b.key" class="banner-slide" :class="'bh' + Math.abs(b.key.length * 7) % 4">
          <div class="banner-inner">
            <h2>{{ b.title }}</h2>
            <p>{{ b.uploaders?.length ? '来自 ' + b.uploaders.join('、') : '家庭共享' }} · 共 {{ b.count }} 集</p>
            <router-link class="banner-go" :to="watchTo(b)">立即观看</router-link>
          </div>
        </div>
      </div>
      <button class="banner-arrow prev" aria-label="上一张" @click="bannerGo(bannerIdx - 1)">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M15 6l-6 6 6 6z" /></svg>
      </button>
      <button class="banner-arrow next" aria-label="下一张" @click="bannerGo(bannerIdx + 1)">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M9 6l6 6-6 6z" /></svg>
      </button>
      <div class="banner-dots">
        <button
          v-for="(b, i) in bannerItems" :key="'d' + i"
          :class="{ on: i === bannerIdx }" :aria-label="`第${i + 1}张`"
          @click="bannerGo(i)"
        ></button>
      </div>
    </section>

    <!-- 片库切换 -->
    <nav class="tabs" role="tablist">
      <button
        v-for="t in [['shared', '共享片库'], ['mine', '我的片库'], ['private', '私有片库']]" :key="t[0]"
        class="tab" :class="{ active: tab === t[0] }" role="tab"
        :aria-selected="tab === t[0]"
        @click="switchTab(t[0])"
      >{{ t[1] }}</button>
      <input
        v-model="keyword" class="search"
        type="search" placeholder="本页筛选…"
      />
    </nav>

    <p class="tab-title">
      <template v-if="tab === 'shared'">共享片库 · 全家都能看（投稿需审核通过后上架）</template>
      <template v-else-if="tab === 'mine'">我的片库 · 私有云盘（含投稿审核状态）</template>
      <template v-else>有锁片库 · 已加密</template>
    </p>

    <!-- 每日推荐（共享片库） -->
    <section v-if="tab === 'shared' && recommendItems.length" class="reco">
      <div class="reco-head">
        <h3>每日推荐</h3>
        <span class="reco-sub">每天更新 · 也可以点右边换一批</span>
        <button class="reco-refresh" @click="shuffleRecommend">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 11A8 8 0 105.6 5.6" /><path d="M4 4v5h5" /></svg>
          换一批
        </button>
      </div>
      <div class="grid reco-grid">
        <VideoCard
          v-for="g in recommendItems" :key="'r' + g.key"
          :group="g" src="shared" :progress="progressMap[g.key]"
          :to="watchTo(g)"
        />
      </div>
    </section>

    <!-- 私有片库未解锁 -->
    <div v-if="tab === 'private' && !unlocked && !loading" class="unlock-panel">
      <div class="lock-icon">🔒</div>
      <p>输入 6 位隐私密码解锁你的加密片库</p>
      <input
        v-model="pwd" class="pwd" type="password" inputmode="numeric" maxlength="6"
        placeholder="••••••" @keyup.enter="unlock"
      />
      <p v-if="unlockErr" class="err">{{ unlockErr }}</p>
      <button class="btn-primary" :disabled="unlocking" @click="unlock">
        {{ unlocking ? '解锁中…' : '解 锁' }}
      </button>
      <small class="lock-note">解锁后离开私有片库 10 分钟自动锁定，也可随时手动锁定</small>
    </div>

    <p v-else-if="loading" class="state">加载中…</p>
    <p v-else-if="err" class="state err">{{ err }}</p>
    <p v-else-if="!filtered.length" class="state">
      {{ keyword ? '没有匹配的影片' : (tab === 'shared' ? '还没有审核通过的共享合集，点右上角「投稿」做第一个吧' : '这里还没有影片') }}
    </p>

    <template v-else-if="tab !== 'private' || unlocked">
      <!-- 私有片库已解锁：锁定操作 -->
      <div v-if="tab === 'private'" class="lock-bar">
        <span class="lock-dot">🔓 已解锁</span>
        <span class="lock-hint">离开本页 10 分钟后自动锁定</span>
        <button class="lock-btn" @click="manualLock">🔒 立即锁定</button>
      </div>
      <div class="grid">
        <VideoCard
          v-for="g in filtered" :key="g.key"
          :group="g" :src="tab" :progress="progressMap[g.key]"
          :to="watchTo(g)"
        />
      </div>
    </template>
  </main>
</template>

<style scoped>
.library-page {
  max-width: 1400px;
  margin: 0 auto;
  padding: var(--sp-4) var(--sp-5) var(--sp-8);
  padding-bottom: calc(var(--sp-8) + env(safe-area-inset-bottom));
}

/* ---------- 轮播 ---------- */
.banner {
  position: relative;
  border-radius: var(--radius-md);
  overflow: hidden;
  height: 240px;
  margin-bottom: var(--sp-5);
}
.banner-track { display: flex; height: 100%; transition: transform 0.5s ease; }
.banner-slide {
  min-width: 100%;
  height: 100%;
  position: relative;
  display: flex;
  align-items: center;
  padding: 0 var(--sp-7);
  color: #fff;
}
.banner-slide.bh0 { background: linear-gradient(120deg, #FB7299, #B23B62); }
.banner-slide.bh1 { background: linear-gradient(120deg, #00A1D6, #16648A); }
.banner-slide.bh2 { background: linear-gradient(120deg, #4E6EB1, #2C3E71); }
.banner-slide.bh3 { background: linear-gradient(120deg, #FF8C42, #C05A1E); }
.banner-slide::before {
  content: "";
  position: absolute;
  inset: 0;
  background:
    radial-gradient(circle at 85% 20%, rgba(255, 255, 255, 0.18), transparent 45%),
    radial-gradient(circle at 70% 90%, rgba(255, 255, 255, 0.1), transparent 40%);
}
.banner-inner { position: relative; z-index: 1; max-width: 62%; }
.banner-inner h2 {
  font-size: 28px;
  margin: 0 0 10px;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.banner-inner p { font-size: 14px; opacity: 0.9; margin: 0 0 16px; }
.banner-go {
  background: #fff;
  color: #F04E7E;
  font-weight: 700;
  padding: 8px 22px;
  border-radius: 20px;
  font-size: 14px;
}
.banner-go:hover { opacity: 0.9; color: #F04E7E; }
.banner-arrow {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 2;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.3);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
}
.banner-arrow:hover { background: rgba(0, 0, 0, 0.5); }
.banner-arrow.prev { left: 12px; }
.banner-arrow.next { right: 12px; }
.banner-dots {
  position: absolute;
  bottom: 12px;
  left: 0;
  right: 0;
  display: flex;
  justify-content: center;
  gap: 8px;
  z-index: 2;
}
.banner-dots button {
  width: 8px;
  height: 8px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.5);
  border: none;
  padding: 0;
  transition: width var(--dur-fast);
}
.banner-dots button.on { background: #fff; width: 20px; }

/* ---------- 片库 tab ---------- */
.tabs {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.tab {
  border: none;
  background: transparent;
  color: var(--text-2);
  font-size: 15px;
  padding: 8px 16px;
  border-radius: 18px;
  transition: background var(--dur-fast), color var(--dur-fast);
}
.tab:hover { color: var(--text-1); background: var(--bg-subtle); }
.tab.active { background: var(--primary-fill); color: var(--on-primary); font-weight: 600; }
/* 推到行尾：审核中心选项卡固定在最右；无审核 tab 时由搜索框补位 */
.push { margin-left: auto; }
.search {
  height: 36px;
  min-width: 180px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--text-1);
  padding: 0 12px;
  font-size: 14px;
}
.search:focus { outline: none; border-color: var(--primary); }

.tab-title { color: var(--text-3); font-size: 13px; margin: var(--sp-3) 0 var(--sp-4); }

/* ---------- 每日推荐 ---------- */
.reco { margin-bottom: var(--sp-6); }
.reco-head { display: flex; align-items: baseline; gap: var(--sp-3); margin-bottom: var(--sp-3); }
.reco-head h3 { margin: 0; font-size: 17px; font-weight: 700; }
.reco-sub { color: var(--text-3); font-size: 12px; }
.reco-refresh {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 5px;
  background: transparent;
  border: 1px solid var(--border-strong);
  color: var(--text-2);
  border-radius: 18px;
  padding: 5px 14px;
  font-size: 13px;
}
.reco-refresh:hover { border-color: var(--primary); color: var(--primary); }
.reco-grid { grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); }

.state { color: var(--text-3); text-align: center; padding: var(--sp-8) 0; }
.state.err { color: var(--danger); }

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: var(--sp-4) var(--sp-3);
}
/* 电视/大屏：更大卡片 */
@media (min-width: 1600px) {
  .grid { grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--sp-5); }
}
@media (max-width: 640px) {
  .library-page { padding: 12px 16px calc(var(--sp-7) + env(safe-area-inset-bottom)); }

  /* 轮播：手机按 16:9 偏矮的比例，避免首屏被吃掉 */
  .banner { height: 172px; margin-bottom: var(--sp-4); }
  .banner-slide { padding: 0 var(--sp-5); }
  .banner-inner { max-width: 82%; }
  .banner-inner h2 { font-size: 20px; margin-bottom: 4px; }
  .banner-inner p { font-size: 12.5px; margin-bottom: 12px; }
  .banner-go { padding: 7px 18px; font-size: 13px; }
  .banner-arrow { display: none; }

  /* tab 一行放得下；筛选框独占第二行，不跟 tab 抢位置 */
  .tabs { gap: 6px; }
  .tab { padding: 7px 13px; font-size: 14px; border-radius: 16px; }
  .search { flex: 1 1 100%; min-width: 0; height: 34px; margin-top: 2px; }
  .tab-title { margin: var(--sp-2) 0 var(--sp-3); font-size: 12px; }

  /* 每日推荐标题栏：标题不折行、副标题隐藏、按钮不折行 */
  .reco-head { align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-2); }
  .reco-head h3 { font-size: 16px; white-space: nowrap; }
  .reco-sub { display: none; }
  .reco-refresh { padding: 5px 12px; font-size: 12.5px; white-space: nowrap; flex: none; }
  .reco { margin-bottom: var(--sp-5); }

  .grid, .reco-grid { grid-template-columns: repeat(2, 1fr); gap: var(--sp-3); }

  .lock-bar { flex-wrap: wrap; gap: 6px var(--sp-2); font-size: 12.5px; }
  .lock-btn { margin-left: 0; }
}

/* ---------- 解锁面板 ---------- */
.unlock-panel {
  max-width: 360px;
  margin: var(--sp-8) auto;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  align-items: center;
}
.lock-icon { font-size: 40px; }
.unlock-panel p { margin: 0; color: var(--text-2); }
.lock-note { color: var(--text-3); font-size: 12px; }
.pwd {
  width: 160px;
  height: 44px;
  text-align: center;
  letter-spacing: 8px;
  font-size: 18px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--text-1);
}
.pwd:focus { outline: none; border-color: var(--primary); }
.err { color: var(--danger); font-size: 13px; }
.btn-primary {
  height: 42px;
  padding: 0 32px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--primary-fill);
  color: var(--on-primary);
  font-size: 15px;
}
.btn-primary:hover { background: var(--primary-fill-hover); }
.btn-primary:disabled { opacity: 0.6; }

/* ---------- 锁定条 ---------- */
.lock-bar {
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  margin-bottom: var(--sp-4);
  padding: 10px 14px;
  background: var(--primary-soft);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font-size: 13px;
}
.lock-dot { color: var(--primary); font-weight: 600; }
.lock-hint { color: var(--text-3); }
.lock-btn {
  margin-left: auto;
  background: transparent;
  border: 1px solid var(--border-strong);
  color: var(--text-1);
  border-radius: var(--radius-sm);
  padding: 6px 14px;
  font-size: 13px;
}
.lock-btn:hover { border-color: var(--danger); color: var(--danger); }
</style>
