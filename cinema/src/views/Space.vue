<script setup>
import { ref, computed, onMounted } from 'vue'
import { api, getUser, getPToken } from '../api'
import { toast } from '../utils/toast'
import VideoCard from '../components/VideoCard.vue'

const user = computed(() => getUser() || {})
const avatarUrl = computed(() => user.value?.avatar || '')
const displayName = computed(() => user.value?.username || user.value?.name || '家')

// 影院角色命名（与权限层级对应，与吾家主站一致）：4 超管 / 3 正常 / 2 限制 / 1 普通账户；
// 第二身份「审核员」（is_auditor=1）额外挂「审核员」标签，基础角色不变
const ROLE_NAMES = { 4: '超管', 3: '正常', 2: '限制', 1: '普通账户' }
const roleName = computed(() => ROLE_NAMES[Number(user.value?.role)] || '普通账户')
const isAuditor = computed(() => Number(user.value?.is_auditor) === 1)
const maskedPhone = computed(() => {
  const p = String(user.value?.phone || '')
  return p.length >= 7 ? p.slice(0, 3) + '····' + p.slice(-4) : (p || '未绑定手机')
})

const loading = ref(true)
const err = ref('')
const myGroups = ref([])     // 我的投稿（自己私有云盘的普通片 + 已解锁的隐私片）
const favGroups = ref([])    // 我的收藏
const progressMap = ref({})
const lockedPrivacyCount = ref(0)   // 隐私盘锁定时看不到的投稿视频数（提示用）

// 我的投稿数据源：普通片库 + 隐私片库（解锁时）。
// 投稿的合集可能在隐私盘里——只拉 /media/library 会一条都看不到
const loadMine = async () => {
  const data = await api('/media/library').catch(() => ({ groups: [] }))
  let groups = data.groups || []
  lockedPrivacyCount.value = 0
  if (getPToken()) {
    try {
      const prv = await api('/privacy/library')
      groups = groups.concat(prv.groups || [])
    } catch { /* 隐私库加载失败不影响普通组 */ }
  } else {
    // 未解锁：用 my-files 统计被锁住的隐私投稿数量（不打扰，只提示）
    try {
      const files = await api('/media/my-files')
      lockedPrivacyCount.value = (files || []).filter((f) =>
        Number(f.is_privacy) === 1 &&
        (Number(f.is_shared) === 1 || [1, 2].includes(Number(f.share_status)))
      ).length
    } catch { /* Lv.1 无投稿权限时忽略 */ }
  }
  myGroups.value = groups
}

const loadProgress = async () => {
  try { progressMap.value = (await api('/media/progress', { quiet: true })) || {} } catch { /* ignore */ }
}

// 收藏卡片的播放链接：隐私片 key 已带 prv_ 前缀走隐私接口；普通片不传 src，
// 播放页会先查共享库再退回自己的库，两种来源都能解析
const favTo = (g) => `/watch/${encodeURIComponent(g.key)}`
const mineTo = (g) => `/watch/${encodeURIComponent(g.key)}?src=mine`

// ---------- 投稿管理：下架 / 重新投稿 ----------
const busyKey = ref('')

// 按集的实时状态决定操作（服务端的 sharedStatus 把「审核通过后被下架」算成未共享，这里纠正）：
// 还有上架中的集（含待审）→ 可下架；审核过但全部下架/被拒 → 可重新投稿；从没投过 → 未共享
// 注意：buildLibrary 的集字段是 shared（共享片库）/share_status；审核列表才是 is_shared
const groupOps = (g) => {
  const eps = g.episodes || []
  const onShelf = (e) => Number(e.shared ?? e.is_shared) === 1
  if (eps.some(onShelf)) return 'takedown'
  if (eps.some((e) => [1, 2].includes(Number(e.share_status)))) return 'resubmit'
  return 'none'
}
// 我的投稿 = 真正投过稿的合集（待审/已上架/被下架/被拒），不是整个片库
const submittedGroups = computed(() => myGroups.value.filter((g) => groupOps(g) !== 'none'))

// 已投稿（上架或审核中）→ 可下架；被拒 → 可重新投稿
const takedown = async (g) => {
  if (!window.confirm(`确定下架「${g.title}」吗？共享片库中将不再显示，之后可以重新投稿。`)) return
  busyKey.value = g.key
  try {
    await api('/media/unshare', { method: 'POST', body: { fileIds: g.episodes.map((e) => e.id) } })
    toast(`已下架「${g.title}」`)
    await loadMine()
  } catch (e) {
    toast(e.message || '下架失败')
  } finally {
    busyKey.value = ''
  }
}
const resubmit = async (g) => {
  if (!window.confirm(`重新投稿「${g.title}」？将再次进入审核队列。`)) return
  busyKey.value = g.key
  try {
    await api('/media/share', { method: 'POST', body: { fileIds: g.episodes.map((e) => e.id) } })
    toast(`「${g.title}」已重新提交审核`)
    await loadMine()
  } catch (e) {
    toast(e.message || '操作失败')
  } finally {
    busyKey.value = ''
  }
}

// ---------- 删除投稿：仅删除投稿（云盘保留）/ 彻底删除（连云盘文件一起删） ----------
const deleteTarget = ref(null)   // 待删除的合集
const deleteBusy = ref(false)
const askDelete = (g) => { deleteTarget.value = g }
const doDelete = async (mode) => {
  const g = deleteTarget.value
  if (!g || deleteBusy.value) return
  deleteBusy.value = true
  try {
    const res = await api('/media/share-delete', {
      method: 'POST',
      body: { fileIds: g.episodes.map((e) => e.id), mode }
    })
    toast(res?.message || (mode === 'all' ? '已彻底删除' : '已删除投稿'))
    deleteTarget.value = null
    await loadMine()
  } catch (e) {
    toast(e.message || '删除失败')
  } finally {
    deleteBusy.value = false
  }
}

onMounted(async () => {
  try {
    const [, favs] = await Promise.all([
      loadMine(),
      api('/media/favorites').catch(() => ({ groups: [] }))
    ])
    favGroups.value = favs.groups || []
    loadProgress()
  } catch (e) {
    err.value = e.message || '加载失败'
  } finally {
    loading.value = false
  }
})

const editProfile = () => toast('请在「吾家」主站的个人中心里修改资料')
</script>

<template>
  <main class="space-page">
    <!-- 个人资料卡片 -->
    <section class="profile-card">
      <div class="profile-head">
        <span class="avatar big">
          <img v-if="avatarUrl" :src="avatarUrl" alt="头像" referrerpolicy="no-referrer" />
          <template v-else>{{ displayName.slice(0, 1) }}</template>
        </span>
        <div class="profile-info">
          <h2>{{ displayName }}<span class="role-tag">{{ roleName }}</span><span v-if="isAuditor" class="role-tag auditor">审核员</span></h2>
          <p class="muted">{{ maskedPhone }} · 这个人很懒，什么都没留下</p>
        </div>
        <button class="btn-edit" @click="editProfile">编辑资料</button>
      </div>
      <div class="stat-row">
        <div class="stat"><b>{{ submittedGroups.length }}</b><span>投稿</span></div>
        <div class="stat"><b>{{ favGroups.length }}</b><span>收藏</span></div>
      </div>
    </section>

    <p v-if="loading" class="state">加载中…</p>
    <p v-else-if="err" class="state err">{{ err }}</p>

    <template v-else>
      <!-- 我的投稿 -->
      <h3 class="sec-title">我的投稿</h3>
      <p v-if="lockedPrivacyCount" class="privacy-hint">
        🔒 有 {{ lockedPrivacyCount }} 个投稿视频在私有片库里，解锁后才会出现在这里
      </p>
      <div v-if="submittedGroups.length" class="grid">
        <div v-for="g in submittedGroups" :key="g.key" class="mine-wrap">
          <VideoCard
            :group="g" src="mine" :progress="progressMap[g.key]" :to="mineTo(g)"
          />
          <div class="mine-ops">
            <button
              v-if="groupOps(g) === 'takedown'"
              class="td-btn" :disabled="busyKey === g.key" @click="takedown(g)"
            >下架</button>
            <button
              v-else-if="groupOps(g) === 'resubmit'"
              class="td-btn re" :disabled="busyKey === g.key" @click="resubmit(g)"
            >重新投稿</button>
            <button class="td-btn del" :disabled="deleteBusy" @click="askDelete(g)">删除</button>
          </div>
        </div>
      </div>
      <p v-else-if="!lockedPrivacyCount" class="empty-mini">
        还没有投稿，<router-link to="/upload" class="link">去投一个</router-link>
      </p>

      <!-- 我的收藏 -->
      <h3 class="sec-title">我的收藏</h3>
      <div v-if="favGroups.length" class="grid">
        <VideoCard
          v-for="g in favGroups" :key="'f' + g.key"
          :group="g" src="shared" :progress="progressMap[g.key]" :to="favTo(g)"
        />
      </div>
      <p v-else class="empty-mini">还没有收藏任何视频，看到喜欢的视频点一下「收藏」吧</p>
    </template>

    <!-- 删除投稿弹窗：仅删除投稿 / 彻底删除 -->
    <div v-if="deleteTarget" class="dlg-mask" @click.self="!deleteBusy && (deleteTarget = null)">
      <div class="dlg">
        <h4>删除「{{ deleteTarget.title }}」</h4>
        <p class="dlg-tip">请选择删除方式：</p>
        <div class="dlg-opts">
          <button class="dlg-btn main" :disabled="deleteBusy" @click="doDelete('submission')">
            仅删除投稿
            <small>卡片从「我的投稿」消失，云盘里的视频文件保留</small>
          </button>
          <button class="dlg-btn danger" :disabled="deleteBusy" @click="doDelete('all')">
            彻底删除
            <small>连云盘里的视频文件一起删除，不可恢复</small>
          </button>
        </div>
        <button class="dlg-cancel" :disabled="deleteBusy" @click="deleteTarget = null">取消</button>
      </div>
    </div>
  </main>
</template>

<style scoped>
.space-page {
  max-width: 1400px;
  margin: 0 auto;
  padding: var(--sp-4) var(--sp-5) var(--sp-8);
  padding-bottom: calc(var(--sp-8) + env(safe-area-inset-bottom));
}

/* ---------- 资料卡片 ---------- */
.profile-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: var(--sp-5);
  margin-bottom: var(--sp-5);
}
.profile-head {
  display: flex;
  align-items: center;
  gap: var(--sp-4);
}
.avatar {
  width: 72px;
  height: 72px;
  border-radius: 50%;
  background: linear-gradient(135deg, #FB7299, #00a1d6);
  display: grid;
  place-items: center;
  color: #fff;
  font-size: 26px;
  font-weight: 700;
  flex: none;
  overflow: hidden;
}
.avatar img { width: 100%; height: 100%; object-fit: cover; }
.profile-info { flex: 1; min-width: 0; }
.profile-info h2 {
  margin: 0;
  font-size: 20px;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
}
.role-tag {
  flex: none;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary);
  background: var(--primary-soft);
  border-radius: 999px;
  padding: 2px 10px;
}
.role-tag.auditor {
  color: var(--accent-warm);
  background: var(--accent-soft);
  border: 1px solid rgba(196, 126, 76, 0.4);
}
.muted { margin: 6px 0 0; color: var(--text-3); font-size: 13px; }
.btn-edit {
  flex: none;
  background: transparent;
  border: 1px solid var(--border-strong);
  color: var(--text-2);
  border-radius: var(--radius-sm);
  padding: 6px 16px;
  font-size: 13px;
  min-height: 34px;
}
.btn-edit:hover { border-color: var(--primary); color: var(--primary); }

.stat-row {
  display: flex;
  gap: var(--sp-6);
  margin-top: var(--sp-4);
  padding-top: var(--sp-4);
  border-top: 1px solid var(--border);
}
.stat { display: flex; flex-direction: column; align-items: center; min-width: 64px; }
.stat b { font-size: 18px; }
.stat span { font-size: 12px; color: var(--text-3); margin-top: 2px; }

/* ---------- 区块 ---------- */
.sec-title {
  margin: var(--sp-5) 0 var(--sp-3);
  font-size: 16px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.sec-title::before {
  content: "";
  width: 4px;
  height: 16px;
  border-radius: 2px;
  background: var(--primary);
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: var(--sp-4) var(--sp-3);
}
@media (min-width: 1600px) {
  .grid { grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--sp-5); }
}
@media (max-width: 640px) {
  .space-page { padding: 12px 16px calc(var(--sp-7) + env(safe-area-inset-bottom)); }

  .profile-card { padding: var(--sp-4); margin-bottom: var(--sp-4); border-radius: var(--radius-sm); }
  .profile-head { gap: var(--sp-3); align-items: flex-start; }
  .avatar { width: 56px; height: 56px; font-size: 22px; }
  .profile-info h2 { font-size: 17px; flex-wrap: wrap; gap: 6px; }
  .muted {
    font-size: 12px;
    line-height: 1.5;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .btn-edit { padding: 5px 10px; font-size: 12px; min-height: 30px; }
  .stat-row { gap: var(--sp-5); margin-top: var(--sp-3); padding-top: var(--sp-3); }
  .stat b { font-size: 17px; }

  .sec-title { margin: var(--sp-4) 0 var(--sp-3); font-size: 15px; }
  .grid { grid-template-columns: repeat(2, 1fr); gap: var(--sp-3); }
}

/* 我的投稿：卡片下方的投稿管理操作 */
.privacy-hint {
  margin: 0 0 var(--sp-3);
  padding: 10px 14px;
  font-size: 13px;
  color: var(--accent-warm, #c47e4c);
  background: var(--accent-soft, rgba(196, 126, 76, 0.08));
  border: 1px dashed rgba(196, 126, 76, 0.4);
  border-radius: var(--radius-md);
}
.mine-wrap { min-width: 0; }
.mine-ops {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}
.st-tag {
  flex: none;
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 10px;
}
.st-tag.st1 { color: var(--success); background: rgba(2, 179, 64, 0.12); }
.st-tag.st0 { color: var(--info); background: rgba(0, 161, 214, 0.12); }
.st-tag.st2 { color: var(--danger); background: rgba(228, 87, 61, 0.12); }
.ops-spacer { flex: 1; }
.st-none { color: var(--text-3); font-size: 11px; }
.td-btn {
  margin-left: auto;
  background: transparent;
  border: 1px solid var(--border-strong);
  color: var(--text-2);
  border-radius: var(--radius-sm);
  padding: 3px 12px;
  font-size: 12px;
  min-height: 26px;
}
.td-btn:hover { border-color: var(--danger); color: var(--danger); }
.td-btn.re:hover { border-color: var(--primary); color: var(--primary); }
.td-btn.del:hover { border-color: var(--danger); color: var(--danger); }
.td-btn:disabled { opacity: 0.5; cursor: not-allowed; }

/* ---------- 删除投稿弹窗 ---------- */
.dlg-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  display: grid;
  place-items: center;
  z-index: 100;
  padding: var(--sp-4);
}
.dlg {
  width: min(420px, 100%);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: var(--sp-5);
}
.dlg h4 { margin: 0 0 var(--sp-2); font-size: 17px; }
.dlg-tip { margin: 0 0 var(--sp-4); color: var(--text-3); font-size: 13px; }
.dlg-opts { display: flex; flex-direction: column; gap: var(--sp-3); }
.dlg-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  background: var(--bg-subtle);
  color: var(--text-1);
  font-size: 14px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.dlg-btn small { font-weight: 400; font-size: 12px; color: var(--text-3); }
.dlg-btn.main:hover { border-color: var(--primary); color: var(--primary); }
.dlg-btn.danger:hover { border-color: var(--danger); color: var(--danger); }
.dlg-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.dlg-cancel {
  margin-top: var(--sp-4);
  width: 100%;
  background: transparent;
  border: none;
  color: var(--text-3);
  font-size: 13px;
  cursor: pointer;
}
.dlg-cancel:hover { color: var(--text-1); }

.state { text-align: center; color: var(--text-3); padding: var(--sp-8) 0; }
.state.err { color: var(--danger); }
.empty-mini {
  color: var(--text-3);
  font-size: 14px;
  padding: var(--sp-4);
  background: var(--bg-subtle);
  border: 1px dashed var(--border);
  border-radius: var(--radius-md);
  text-align: center;
}
.link { color: var(--primary); font-weight: 600; }
.link:hover { text-decoration: underline; }
</style>
