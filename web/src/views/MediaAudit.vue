<template>
  <div class="page-container">
    <div class="page-header">
      <h2>视频审核</h2>
      <el-button :icon="Refresh" @click="loadAll">刷新</el-button>
    </div>

    <el-alert
      v-if="!canAudit"
      title="当前账号没有视频审核权限"
      description="视频审核对超管开放（权限最大可直接审）；其他账号需在「用户管理 → 管理 → 修改角色」中把第二身份设为「审核员」，授予后刷新即可进入本页。"
      type="warning"
      :closable="false"
      show-icon
      style="margin-bottom: 16px"
    />

    <template v-else>
      <el-alert
        type="info"
        :closable="false"
        style="margin-bottom: 16px"
      >
        家庭成员投稿的共享合集，审核通过后才会出现在「吾家影院」的共享片库。
        「已通过」里的合集可以直接点击封面观看，也可以随时下架；下架或被拒的合集会从本页清除，投稿人可在「我的投稿」中重新投稿。
      </el-alert>

      <div class="card-box">
        <el-tabs v-model="activeTab">
          <el-tab-pane name="0">
            <template #label>待审核 ({{ pendingList.length }})</template>
          </el-tab-pane>
          <el-tab-pane name="1">
            <template #label>已通过 ({{ approvedList.length }})</template>
          </el-tab-pane>
        </el-tabs>

        <p class="tab-hint">{{ tabHint }}</p>

        <div v-loading="loading">
          <div v-if="currentList.length" class="audit-grid">
            <div v-for="g in currentList" :key="g.key" class="audit-card">
              <!-- 封面：点击在「已通过」tab 内直接进播放页，其它 tab 提示不可看 -->
              <div class="cover" :class="{ clickable: activeTab === '1' }" @click="openGroup(g)">
                <img v-if="g.has_thumb && !failedCovers.has(g.key)" :src="coverUrl(g)" alt="" @error="failedCovers.add(g.key)" />
                <div v-else class="cover-fallback">{{ (g.title || '?').slice(0, 1) }}</div>
                <span v-if="activeTab === '0'" class="corner pending">待审核</span>
                <span v-else class="corner ok">已上架</span>
              </div>

              <div class="info">
                <div class="title" :title="g.title">{{ g.title }}</div>
                <div class="meta">
                  <span>{{ (g.uploaders || []).join('、') || '未知投稿人' }}</span>
                  <span>{{ g.count }} 集 · {{ fmtSize(g.total_size) }}</span>
                </div>
                <div class="meta time">{{ g.create_time || '' }}</div>

                <div class="ops">
                  <template v-if="activeTab === '0'">
                    <el-button type="success" size="small" @click="review(g, 'approve')">通过</el-button>
                    <el-button type="danger" size="small" plain @click="review(g, 'reject')">拒绝</el-button>
                  </template>
                  <template v-else>
                    <el-tag type="success" size="small" effect="plain">已上架</el-tag>
                    <el-button type="warning" size="small" plain @click="review(g, 'takedown')">下架</el-button>
                  </template>
                  <el-button text size="small" @click="toggleEpisodes(g.key)">
                    集清单 ({{ g.count }})
                  </el-button>
                </div>
              </div>

              <!-- 逐集清单：展开看每一集的状态 -->
              <div v-if="expanded.has(g.key)" class="ep-list">
                <div v-for="ep in g.episodes" :key="ep.id" class="ep-row">
                  <span class="ep-name" :title="ep.file_name">{{ ep.file_name }}</span>
                  <span class="ep-meta">{{ ep.uploader_name || '—' }} · {{ fmtSize(ep.file_size) }} · {{ ep.create_time || '' }}</span>
                  <el-tag
                    size="small"
                    :type="ep.share_status === 1 ? 'success' : 'warning'"
                    effect="plain"
                  >
                    {{ ep.share_status === 1 ? '上架中' : '审核中' }}
                  </el-tag>
                </div>
              </div>
            </div>
          </div>
          <el-empty v-else-if="!loading" :description="emptyText" :image-size="90" />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { shareAudit } from '@/api'
import { useUserStore } from '@/stores/user'

const router = useRouter()
const userStore = useUserStore()

// 审核权限：超管权限最大可直接审；其余角色需挂第二身份「审核员」（is_auditor）
const canAudit = computed(() =>
  Number(userStore.role) >= 4 || Number(userStore.user?.is_auditor) === 1
)

const loading = ref(false)
const groups = ref([])
const activeTab = ref('0')
const expanded = reactive(new Set())
const failedCovers = reactive(new Set())

const filterBy = (st) => groups.value.filter((g) => g.share_status === st)
const pendingList = computed(() => filterBy(0))
const approvedList = computed(() => filterBy(1))
const currentList = computed(() =>
  ({ '0': pendingList, '1': approvedList }[activeTab.value]?.value || []))

const tabHint = computed(() => ({
  '0': '待审核的合集还不会出现在共享片库，通过后全家可见',
  '1': '已上架的合集，点击封面即可像普通详情页一样观看；下架后会从本页清除，投稿人可在「我的投稿」重新投稿'
}[activeTab.value]))
const emptyText = computed(() => ({
  '0': '没有待审核的投稿',
  '1': '还没有审核通过的合集'
}[activeTab.value]))

const fmtSize = (b) => {
  const n = Number(b) || 0
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GB'
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MB'
  return Math.round(n / 1024) + ' KB'
}

const coverUrl = (g) => {
  const t = encodeURIComponent(localStorage.getItem('token') || '')
  return `/api/cloud/file/${g.first_file_id}/thumb?token=${t}`
}

const loadAll = async () => {
  if (!canAudit.value) return
  loading.value = true
  try {
    const res = await shareAudit.list()
    groups.value = res.data || []
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '审核列表加载失败')
  } finally {
    loading.value = false
  }
}

const toggleEpisodes = (key) => {
  if (expanded.has(key)) expanded.delete(key)
  else expanded.add(key)
}

/** 已通过 tab 的合集都在上架中 → 影视播放页（与普通详情页同一套播放器） */
const openGroup = (g) => {
  if (activeTab.value !== '1') {
    ElMessage.info('通过审核后才可观看')
    return
  }
  router.push(`/media/${encodeURIComponent(g.key)}?src=shared`)
}

const review = async (g, action) => {
  const tips = {
    approve: `通过「${g.title}」？通过后立即出现在共享片库`,
    reject: `拒绝「${g.title}」？合集将下架并从本页清除，投稿人可在「我的投稿」看到未通过后重新投稿`,
    takedown: `下架「${g.title}」？合集将立即从共享片库和本页清除，投稿人可重新投稿`
  }
  try {
    await ElMessageBox.confirm(tips[action], '视频审核', { type: 'warning' })
  } catch { return }
  try {
    await shareAudit.review({ key: g.key, action })
    ElMessage.success({
      approve: '已通过并上架',
      reject: '已拒绝并下架',
      takedown: '已下架'
    }[action])
    await loadAll()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '操作失败')
  }
}

onMounted(loadAll)
</script>

<style scoped>
.tab-hint {
  margin: 0 0 14px;
  color: var(--text-3, #909399);
  font-size: 13px;
}

.audit-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
}

.audit-card {
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.cover {
  position: relative;
  aspect-ratio: 16 / 9;
  background: var(--el-fill-color-light);
  overflow: hidden;
}
.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.cover.clickable { cursor: pointer; }
.cover.clickable:hover img { transform: scale(1.04); transition: transform 0.25s; }
.cover-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 40px;
  font-weight: 700;
  color: #fff;
  background: linear-gradient(135deg, var(--el-color-primary-light-3), var(--el-color-primary));
}
.corner {
  position: absolute;
  top: 8px;
  left: 8px;
  font-size: 12px;
  padding: 2px 10px;
  border-radius: 999px;
  color: #fff;
}
.corner.pending { background: var(--el-color-warning); }
.corner.ok { background: var(--el-color-success); }

.info { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
.title {
  font-size: 15px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.meta { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--text-2, #606266); }
.meta.time { color: var(--text-3, #909399); }

.ops { display: flex; align-items: center; gap: 8px; margin-top: auto; flex-wrap: wrap; }

.ep-list {
  border-top: 1px dashed var(--el-border-color-lighter);
  background: var(--el-fill-color-lighter);
  padding: 8px 12px;
  max-height: 220px;
  overflow-y: auto;
}
.ep-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  font-size: 12px;
}
.ep-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ep-meta { flex: none; color: var(--text-3, #909399); }
</style>
