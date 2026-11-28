<script setup>
import { computed, ref, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getUser, setUser, setToken, getToken, api } from './api'
import { detectPlatform } from './utils/platform'
import { installRemoteNav, focusFirst, isRemoteMode } from './composables/useRemoteNav'

const route = useRoute()
const router = useRouter()
const user = computed(() => getUser())
const kw = ref('')
const menuOpen = ref(false)

// 头像同步：登录后静默拉一次 /auth/me，头像/昵称在吾家改过也能带过来
const avatarUrl = computed(() => user.value?.avatar || '')
const displayName = computed(() => user.value?.username || user.value?.name || '家')
onMounted(async () => {
  if (!getToken()) return
  try {
    const me = await api('/auth/me', { quiet: true })
    if (me) setUser(me)
  } catch { /* 静默 */ }
})

// 登录/注册页与播放页不显示全局顶栏（播放页有自己的极简返回栏）
const showBar = computed(() => !(route.path === '/login' || route.path === '/register' || route.path.startsWith('/watch')))

const logout = () => {
  menuOpen.value = false
  setToken(''); setUser(null)
  router.replace('/login')
}

// 点头像 = 进个人空间（和 demo / B 站一致）；悬停出菜单
const goSpace = () => {
  menuOpen.value = false
  router.push('/space')
}

const doSearch = () => {
  const q = kw.value.trim()
  if (!q) return
  router.push({ path: '/search', query: { q } })
}

// ---------- toast ----------
const toastMsg = ref({ show: false, text: '' })
let toastTimer = null
const onToast = (e) => {
  toastMsg.value = { show: true, text: e.detail?.text || '' }
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toastMsg.value.show = false }, e.detail?.ms || 2400)
}
window.addEventListener('cinema-toast', onToast)
onUnmounted(() => window.removeEventListener('cinema-toast', onToast))

// ---------- 影院版本推送（TV端 / 移动端） ----------
const platform = detectPlatform()

const updateInfo = ref(null)

const dismissUpdate = () => { updateInfo.value = null }
const applyUpdate = () => {
  if (updateInfo.value) {
    localStorage.setItem(`cinema_seen_v_${updateInfo.value.platform}`, String(updateInfo.value.version_code))
  }
  location.reload()
}

const notifyVersion = (v) => {
  if (!v || v.version_code === undefined) return
  const seen = Number(localStorage.getItem(`cinema_seen_v_${v.platform}`) || 0)
  if (v.version_code <= seen) return
  updateInfo.value = v
}

const checkVersion = async () => {
  if (platform === 'pc' || !getToken()) return
  try {
    const v = await api(`/cinema-version/latest?platform=${platform}`, { quiet: true })
    notifyVersion(v)
  } catch { /* 静默 */ }
}

// ---------- SSE：实时收到推送事件 ----------
let es = null
const connectSSE = () => {
  if (es || !getToken()) return
  try {
    es = new EventSource(`/api/realtime/events?token=${encodeURIComponent(getToken())}`)
    es.addEventListener('cinema_update', (e) => {
      try { notifyVersion(JSON.parse(e.data)) } catch { /* ignore */ }
    })
  } catch { es = null }
}
const closeSSE = () => { if (es) { es.close(); es = null } }

watch(() => route.path, (p) => {
  menuOpen.value = false
  if (p === '/login' || p === '/register') { closeSSE(); return }
  connectSSE()
  checkVersion()   // 登录后首次进入也补一次版本自检
  // 遥控器模式（用过方向键后）：路由切换自动把焦点落到页面第一个可交互元素，
  // 播放页除外 —— 那里的方向键是快进/音量，不该抢焦点
  nextTick(() => {
    if (!isRemoteMode()) return
    if (p.startsWith('/watch') || p === '/login' || p === '/register') return
    focusFirst()
  })
})

onMounted(() => {
  connectSSE()
  checkVersion()
  installRemoteNav()
})
onUnmounted(() => closeSSE())
</script>

<template>
  <header v-if="showBar" class="topbar">
    <router-link to="/" class="brand">
      <svg class="brand-ic" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#FB7299" />
        <path d="M13 10l10 6-10 6z" fill="#fff" />
      </svg>
      <span class="brand-name">吾家影院</span>
    </router-link>

    <nav class="top-nav">
      <router-link to="/" :class="{ active: route.path === '/' && (route.query.tab || 'shared') === 'shared' }">首页</router-link>
      <router-link :to="{ path: '/', query: { tab: 'mine' } }" :class="{ active: route.path === '/' && route.query.tab === 'mine' }">我的片库</router-link>
      <router-link :to="{ path: '/', query: { tab: 'private' } }" :class="{ active: route.path === '/' && route.query.tab === 'private' }">私有片库</router-link>
    </nav>

    <div class="search-box">
      <input
        v-model="kw" type="text" placeholder="搜索影片、合集、投稿人"
        aria-label="搜索" @keyup.enter="doSearch"
      />
      <button aria-label="搜索按钮" @click="doSearch">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
      </button>
    </div>

    <router-link to="/upload" class="btn-upload">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
      <span>投稿</span>
    </router-link>

    <div v-if="user" class="user-menu" @mouseenter="menuOpen = true" @mouseleave="menuOpen = false">
      <span class="avatar" :title="displayName + ' · 个人空间'" @click="goSpace">
        <img v-if="avatarUrl" :src="avatarUrl" alt="头像" referrerpolicy="no-referrer" />
        <template v-else>{{ displayName.slice(0, 1) }}</template>
      </span>
      <div v-if="menuOpen" class="menu-pop">
        <p class="menu-name">{{ displayName }}</p>
        <button class="menu-item space" @click="goSpace">个人空间</button>
        <button class="menu-item" @click="logout">退出登录</button>
      </div>
    </div>
  </header>

  <!-- 版本更新提示（TV端 / 移动端） -->
  <div v-if="updateInfo" class="update-banner" role="alert">
    <span class="up-ic">⬆</span>
    <span class="up-text">
      吾家影院有新版本 v{{ updateInfo.version_name }}（{{ updateInfo.platform === 'tv' ? 'TV端' : '移动端' }}）
      <em v-if="updateInfo.update_notes">{{ updateInfo.update_notes }}</em>
    </span>
    <button class="up-btn primary" @click="applyUpdate">立即更新</button>
    <button class="up-btn" @click="dismissUpdate">稍后</button>
  </div>

  <router-view />

  <div class="toast" :class="{ show: toastMsg.show }">{{ toastMsg.text }}</div>
</template>

<style scoped>
.topbar {
  position: sticky;
  top: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  gap: var(--sp-4);
  padding: 0 var(--sp-5);
  padding-top: env(safe-area-inset-top);
  height: calc(56px + env(safe-area-inset-top));
  background: rgba(255, 255, 255, 0.94);
  border-bottom: 1px solid var(--border);
  backdrop-filter: blur(8px);
}
.brand {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  color: var(--text-1);
  white-space: nowrap;
}
.brand-ic { width: 30px; height: 30px; border-radius: 8px; }
.brand-name { font-size: 17px; font-weight: 700; letter-spacing: 1px; }

.top-nav { display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; }
.top-nav::-webkit-scrollbar { display: none; }
.top-nav a {
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  color: var(--text-2);
  font-size: 15px;
  white-space: nowrap;
}
.top-nav a:hover { color: var(--primary); }
.top-nav a.active {
  color: var(--primary);
  font-weight: 600;
  background: var(--primary-soft);
}

.search-box {
  margin-left: auto;
  display: flex;
  align-items: center;
  height: 38px;
  width: 260px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 0 6px 0 12px;
  gap: 4px;
}
.search-box:focus-within { border-color: var(--primary); background: var(--bg-elevated); }
.search-box input {
  border: none;
  background: transparent;
  flex: 1;
  min-width: 0;
  height: 100%;
  color: var(--text-1);
  font-size: 14px;
}
.search-box input:focus { outline: none; }
.search-box button { padding: 6px; border-radius: 6px; color: var(--text-2); background: transparent; border: none; }
.search-box button:hover { color: var(--primary); }

.btn-upload {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--primary-fill);
  color: var(--on-primary);
  height: 36px;
  padding: 0 16px;
  border-radius: var(--radius-sm);
  font-size: 14px;
  white-space: nowrap;
}
.btn-upload:hover { background: var(--primary-fill-hover); color: var(--on-primary); }

.avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: linear-gradient(135deg, #FB7299, #00a1d6);
  display: grid;
  place-items: center;
  color: #fff;
  font-weight: 700;
  flex: none;
  cursor: pointer;
  user-select: none;
  overflow: hidden;
}
.avatar img { width: 100%; height: 100%; object-fit: cover; }
.user-menu { position: relative; flex: none; }
.menu-pop {
  position: absolute;
  right: 0;
  top: 46px;
  min-width: 130px;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow-2);
  padding: 6px;
  z-index: 120;
}
/* 头像与浮层之间的隐形桥：鼠标移过去不会触发 mouseleave 闪没 */
.menu-pop::before {
  content: "";
  position: absolute;
  top: -12px;
  left: 0;
  right: 0;
  height: 12px;
}
.menu-name {
  margin: 0;
  padding: 6px 10px;
  font-size: 13px;
  color: var(--text-3);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.menu-item {
  width: 100%;
  text-align: left;
  background: transparent;
  border: none;
  color: var(--text-1);
  font-size: 14px;
  padding: 8px 10px;
  border-radius: 6px;
}
.menu-item:hover { background: var(--bg-subtle); color: var(--danger); }
.menu-item.space:hover { color: var(--primary); }

.update-banner {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 300;
  display: flex;
  align-items: center;
  gap: var(--sp-3);
  padding: 10px var(--sp-5);
  background: var(--primary-fill);
  color: var(--on-primary);
  font-size: 14px;
}
.up-ic { font-size: 16px; }
.up-text { flex: 1; min-width: 0; }
.up-text em { font-style: normal; opacity: 0.85; margin-left: 8px; font-size: 13px; }
.up-btn {
  border: 1px solid rgba(255, 255, 255, 0.5);
  background: transparent;
  color: #fff;
  border-radius: var(--radius-sm);
  padding: 5px 14px;
  font-size: 13px;
  white-space: nowrap;
}
.up-btn.primary { background: #fff; color: #f04e7e; font-weight: 700; border-color: #fff; }

.toast {
  position: fixed;
  left: 50%;
  bottom: 48px;
  transform: translateX(-50%) translateY(16px);
  background: rgba(0, 0, 0, 0.85);
  color: #fff;
  padding: 10px 22px;
  border-radius: var(--radius-sm);
  font-size: 14px;
  opacity: 0;
  pointer-events: none;
  transition: all var(--dur-base);
  z-index: 999;
  max-width: 80vw;
}
.toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }

@media (max-width: 760px) {
  .topbar { gap: 8px; padding: 0 12px; }
  .top-nav { display: none; }
  /* 手机上品牌只留图标：把宽度让给搜索框，否则 placeholder 被截成「搜索影片、…」 */
  .brand-name { display: none; }
  .brand { gap: 0; }
  .search-box { flex: 1; width: auto; min-width: 0; height: 36px; padding: 0 4px 0 10px; }
  .search-box input { font-size: 13.5px; }
  .btn-upload { padding: 0 10px; }
  .btn-upload span { display: none; }
  .avatar { width: 34px; height: 34px; font-size: 14px; }
}
/* 极小屏（<380）再省出图标的位置 */
@media (max-width: 380px) {
  .brand { display: none; }
}
</style>
