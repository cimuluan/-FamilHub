<script setup>
import { ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../api'
import VideoCard from '../components/VideoCard.vue'

const route = useRoute()
const router = useRouter()
const q = ref(String(route.query.q || ''))
const loading = ref(false)
const err = ref('')
const sharedGroups = ref([])
const mineGroups = ref([])
const progressMap = ref({})

/** 模糊匹配：包含即中；否则按「所有字符按顺序出现」子序列匹配（忘了完整片名也能搜到） */
function fuzzyMatch(hay, kw) {
  const h = String(hay || '').toLowerCase()
  const k = kw.toLowerCase()
  if (!k) return false
  if (h.includes(k)) return true
  let i = 0
  for (const ch of h) {
    if (ch === k[i]) i++
    if (i === k.length) return true
  }
  return false
}

const matchGroup = (g, kw) =>
  fuzzyMatch(g.title, kw)
  || (g.uploaders || []).some((u) => fuzzyMatch(u, kw))
  || (g.episodes || []).some((e) => fuzzyMatch(e.file_name, kw))

const filteredShared = () => sharedGroups.value.filter((g) => matchGroup(g, q.value.trim()))
const filteredMine = () => mineGroups.value.filter((g) => matchGroup(g, q.value.trim()))

async function loadAll() {
  loading.value = true
  err.value = ''
  try {
    const [s, m, p] = await Promise.all([
      api('/media/library?shared=1', { quiet: true }),
      api('/media/library', { quiet: true }),
      api('/media/progress', { quiet: true })
    ])
    sharedGroups.value = s?.groups || []
    mineGroups.value = m?.groups || []
    progressMap.value = p || {}
  } catch (e) {
    err.value = e.message
  } finally {
    loading.value = false
    nextTick(restoreScroll)
  }
}

// 从播放页返回搜索结果：回到原来的滚动位置，不要跳回顶部
const SCROLL_KEY = 'cinema_search_scroll'
const scrollKey = () => `q:${String(route.query.q || '')}`
const saveScroll = () => {
  if (route.path !== '/search') return
  try {
    const mem = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || '{}')
    mem[scrollKey()] = window.scrollY || 0
    sessionStorage.setItem(SCROLL_KEY, JSON.stringify(mem))
  } catch { /* ignore */ }
}
const restoreScroll = () => {
  try {
    const mem = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || '{}')
    const y = Number(mem[scrollKey()] || 0)
    if (y > 0) window.scrollTo(0, y)
  } catch { /* ignore */ }
}

watch(() => route.query.q, (v) => { q.value = String(v || ''); if (route.path === '/search') loadAll() })

onMounted(loadAll)
onBeforeUnmount(saveScroll)
window.addEventListener('scroll', saveScroll, { passive: true })
onBeforeUnmount(() => window.removeEventListener('scroll', saveScroll))

const resubmit = () => {
  const kw = q.value.trim()
  if (kw) router.push({ path: '/search', query: { q: kw } })
}
</script>

<template>
  <main class="search-page">
    <div class="s-head">
      <input
        v-model="q" class="s-input" type="search"
        placeholder="搜影片 / 合集 / 投稿人（支持只记得部分字）"
        @keyup.enter="resubmit"
      />
      <button class="s-btn" @click="resubmit">搜索</button>
    </div>

    <p v-if="loading" class="state">搜索中…</p>
    <p v-else-if="err" class="state err">{{ err }}</p>

    <template v-else>
      <section class="s-sec">
        <h3>共享片库 · 共 {{ filteredShared().length }} 个结果</h3>
        <div v-if="filteredShared().length" class="grid">
          <VideoCard
            v-for="g in filteredShared()" :key="'s' + g.key"
            :group="g" src="shared" :progress="progressMap[g.key]"
            :to="`/watch/${encodeURIComponent(g.key)}?src=shared`"
          />
        </div>
        <p v-else class="none">共享片库没有找到相关影片</p>
      </section>

      <section class="s-sec">
        <h3>我的片库 · 共 {{ filteredMine().length }} 个结果</h3>
        <div v-if="filteredMine().length" class="grid">
          <VideoCard
            v-for="g in filteredMine()" :key="'m' + g.key"
            :group="g" src="mine" :progress="progressMap[g.key]"
            :to="`/watch/${encodeURIComponent(g.key)}?src=mine`"
          />
        </div>
        <p v-else class="none">我的片库没有找到相关影片</p>
      </section>
    </template>
  </main>
</template>

<style scoped>
.search-page {
  max-width: 1400px;
  margin: 0 auto;
  padding: var(--sp-5);
  padding-bottom: calc(var(--sp-8) + env(safe-area-inset-bottom));
}
.s-head { display: flex; gap: var(--sp-2); max-width: 640px; margin-bottom: var(--sp-5); }
.s-input {
  flex: 1;
  height: 42px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--text-1);
  padding: 0 14px;
  font-size: 15px;
}
.s-input:focus { outline: none; border-color: var(--primary); }
.s-btn {
  height: 42px;
  padding: 0 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--primary-fill);
  color: var(--on-primary);
  font-size: 15px;
  font-weight: 600;
}
.s-btn:hover { background: var(--primary-fill-hover); }

.s-sec { margin-bottom: var(--sp-6); }
.s-sec h3 { margin: 0 0 var(--sp-3); font-size: 15px; font-weight: 700; color: var(--text-2); }
.none { color: var(--text-3); font-size: 13px; margin: 0; }

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: var(--sp-4) var(--sp-3);
}
@media (min-width: 1600px) {
  .grid { grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
}
@media (max-width: 640px) {
  .search-page { padding: 12px 16px calc(var(--sp-7) + env(safe-area-inset-bottom)); }
  .s-head { margin-bottom: var(--sp-4); }
  .s-input { height: 40px; font-size: 14px; }
  .s-btn { height: 40px; padding: 0 18px; font-size: 14px; }
  .s-sec { margin-bottom: var(--sp-5); }
  .s-sec h3 { font-size: 14px; margin-bottom: var(--sp-2); }
  .grid { grid-template-columns: repeat(2, 1fr); gap: var(--sp-3); }
}

.state { color: var(--text-3); text-align: center; padding: var(--sp-8) 0; }
.state.err { color: var(--danger); }
</style>
