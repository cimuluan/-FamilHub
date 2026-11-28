<template>
  <div class="page-container">
    <el-page-header @back="router.back()" style="margin-bottom: 20px">
      <template #content>政策详情</template>
    </el-page-header>

    <div v-loading="loading">
      <div v-if="data" class="card-box">
        <h1 class="detail-title">
          <el-tag v-if="data.is_top" type="danger" size="small">置顶</el-tag>
          <el-tag v-if="data.is_public" type="success" size="small">公开</el-tag>
          <el-tag v-if="data.ai_generated" size="small" effect="plain">AI</el-tag>
          {{ data.title }}
        </h1>
        <div class="detail-meta">
          <span><el-icon><User /></el-icon> {{ data.publisher_name }}</span>
          <span><el-icon><Clock /></el-icon> {{ formatTime(data.create_time) }}</span>
          <span v-if="data.update_time !== data.create_time">
            <el-icon><EditPen /></el-icon> 更新于 {{ formatTime(data.update_time) }}
          </span>
        </div>
        <el-divider />
        <el-alert v-if="data.ai_generated" type="warning" :closable="false" style="margin-bottom: 12px"
          :title="aiSources.degraded ? '本文由 AI 生成（未联网检索），请核对内容' : '本文由 AI 生成，请核对来源与信息'" />
        <div v-if="data.ai_generated && aiSources.links.length" style="margin-bottom: 12px">
          <div style="font-size: 13px; color: var(--text-3); margin-bottom: 4px">参考来源：</div>
          <el-link v-for="(s, i) in aiSources.links" :key="i" :href="s" target="_blank"
            style="display: block; word-break: break-all; font-size: 13px">{{ s }}</el-link>
        </div>
        <!-- DEF-01：渲染前二次净化，兜底存量公告里的旧数据，不直接 v-html 原始正文 -->
        <div class="detail-content" v-html="safeContent"></div>

        <div v-if="userStore.isParent" class="detail-actions">
          <el-button @click="router.push(`/policy/publish?id=${data.id}`)">编辑</el-button>
          <el-button type="danger" @click="handleDelete">删除</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { policy } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import dayjs from 'dayjs'
import { sanitizePolicyHtml } from '@/utils/policySanitize'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

const data = ref(null)
const loading = ref(false)

const safeContent = computed(() => sanitizePolicyHtml(data.value?.content || ''))

// ai_sources 兼容两种历史形态：纯数组（旧）与 {links, degraded}（2026-11-28 起）
const aiSources = computed(() => {
  let raw = null
  try { raw = JSON.parse(data.value?.ai_sources || 'null') } catch { raw = null }
  if (Array.isArray(raw)) return { links: raw.filter(Boolean), degraded: false }
  if (raw && typeof raw === 'object') return { links: (raw.links || []).filter(Boolean), degraded: !!raw.degraded }
  return { links: [], degraded: false }
})

const formatTime = (t) => dayjs(t).format('YYYY-MM-DD HH:mm')

const loadData = async () => {
  loading.value = true
  try {
    const res = await policy.detail(route.params.id)
    data.value = res.data
  } finally {
    loading.value = false
  }
}

const handleDelete = async () => {
  await ElMessageBox.confirm('确定要删除这篇政策吗？', '警告', { type: 'warning' })
  await policy.delete(route.params.id)
  ElMessage.success('删除成功')
  router.push('/policy')
}

onMounted(loadData)
</script>

<style scoped lang="scss">
/* 家庭公告详情：标题与正文禁止鼠标选中 */
.detail-title,
.detail-content {
  user-select: none;
}

.detail-title {
  font-size: 24px;
  font-weight: 600;
  color: var(--text-1);
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.detail-meta {
  display: flex;
  gap: 20px;
  font-size: 13px;
  color: var(--text-3);

  span {
    display: flex;
    align-items: center;
    gap: 4px;
  }
}

.detail-content {
  font-size: 15px;
  line-height: 1.8;
  color: var(--text-1);
  min-height: 200px;

  :deep(img) {
    max-width: 100%;
    border-radius: var(--radius-sm);
  }

  :deep(p) {
    margin-bottom: 12px;
  }
}

.detail-actions {
  margin-top: 24px;
  padding-top: 20px;
  border-top: 1px solid var(--bg-subtle);
}

@media (max-width: 768px) {
  .detail-title { font-size: 18px; flex-wrap: wrap; gap: 6px; }
  .detail-meta { flex-direction: column; gap: 6px; }
}
</style>
