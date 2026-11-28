<template>
  <div class="public-page">
    <div class="public-header">
      <el-icon size="32" color="var(--family-primary)"><HomeFilled /></el-icon>
      <h1>吾家 · 公开政策</h1>
      <p>家庭公开公告与政策</p>
    </div>
    <div class="public-list">
      <div v-for="item in list" :key="item.id" class="policy-card" @click="showDetail(item)">
        <div class="card-top">
          <el-tag v-if="item.is_top" type="danger" size="small">置顶</el-tag>
          <el-tag v-if="item.ai_generated" size="small" effect="plain">AI</el-tag>
          <h3>{{ item.title }}</h3>
        </div>
        <div class="card-meta">
          <span>{{ item.publisher_name }}</span>
          <span>{{ formatTime(item.create_time) }}</span>
        </div>
      </div>
      <el-empty v-if="list.length === 0" description="暂无公开政策" />
    </div>
    <div class="public-footer">
      <router-link to="/login">登录查看更多</router-link>
    </div>

    <el-dialog v-model="dialogVisible" :title="current?.title" width="700">
      <div v-if="current" class="detail-meta">
        <span>发布人：{{ current.publisher_name }}</span>
        <span>时间：{{ formatTime(current.create_time) }}</span>
      </div>
      <el-divider />
      <el-alert v-if="current?.ai_generated" type="warning" :closable="false" style="margin-bottom: 12px"
        title="本文由 AI 生成，请核对信息" />
      <!-- DEF-01：公开公告同样先净化再渲染 -->
      <div v-if="current" class="detail-content" v-html="safeCurrentContent"></div>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { policy } from '@/api'
import dayjs from 'dayjs'
import { sanitizePolicyHtml } from '@/utils/policySanitize'

const list = ref([])
const dialogVisible = ref(false)
const current = ref(null)

const safeCurrentContent = computed(() => sanitizePolicyHtml(current.value?.content || ''))

const formatTime = (t) => dayjs(t).format('YYYY-MM-DD HH:mm')

const showDetail = (item) => {
  current.value = item
  dialogVisible.value = true
}

onMounted(async () => {
  const res = await policy.publicList()
  list.value = res.data
})
</script>

<style scoped lang="scss">
.public-page {
  min-height: 100vh;
  background: var(--bg-page);
  padding: 40px 20px;
}

.public-header {
  text-align: center;
  margin-bottom: 32px;

  h1 {
    font-size: 28px;
    color: var(--text-1);
    margin: 12px 0 4px;
  }

  p {
    color: var(--text-3);
  }
}

.public-list {
  max-width: 800px;
  margin: 0 auto;
}

.policy-card {
  background: var(--bg-elevated);
  border-radius: var(--radius-md);
  padding: 20px 24px;
  margin-bottom: 12px;
  box-shadow: var(--shadow-2);
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    box-shadow: var(--shadow-2);
  }

  .card-top {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;

    h3 {
      font-size: 16px;
      color: var(--text-1);
    }
  }

  .card-meta {
    display: flex;
    gap: 20px;
    font-size: 13px;
    color: var(--text-3);
  }
}

.public-footer {
  text-align: center;
  margin-top: 32px;

  a {
    color: var(--family-primary);
    font-size: 14px;
  }
}

.detail-meta {
  display: flex;
  gap: 20px;
  font-size: 13px;
  color: var(--text-3);
}

.detail-content {
  font-size: 15px;
  line-height: 1.8;

  :deep(img) {
    max-width: 100%;
    border-radius: var(--radius-sm);
  }
}

@media (max-width: 768px) {
  .public-page { padding: 20px 12px; }
  .public-header { margin-bottom: 20px; h1 { font-size: 20px; } }
  .policy-card { padding: 14px 16px; .card-meta { flex-direction: column; gap: 4px; } }
  .detail-meta { flex-direction: column; gap: 4px; }
}
</style>
