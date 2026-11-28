<template>
  <div class="page-container">
    <div class="page-header">
      <h2>任务大厅</h2>
    </div>

    <div v-loading="loading" class="task-grid">
      <div v-for="item in list" :key="item.id" class="task-card">
        <div class="task-top">
          <el-tag :type="item.type === 1 ? '' : 'success'" size="small">{{ item.type === 1 ? '一次性' : '日常' }}</el-tag>
        </div>
        <h3 class="task-title">{{ item.title }}</h3>
        <p class="task-desc">{{ item.description }}</p>
        <div class="task-meta">
          <span><el-icon><User /></el-icon> {{ item.publisher_name }}</span>
          <span v-if="item.deadline"><el-icon><Clock /></el-icon> {{ formatTime(item.deadline) }}</span>
        </div>
        <el-button type="primary" style="width: 100%; margin-top: 12px" @click="handleClaim(item)">领取任务</el-button>
      </div>
      <el-empty v-if="!loading && list.length === 0" description="暂无可领取的任务" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { task } from '@/api'
import { useRealtime } from '@/composables/useRealtime'
import { ElMessage } from 'element-plus'
import dayjs from 'dayjs'

const { onEvent } = useRealtime()

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(12)
const total = ref(0)

const formatTime = (t) => dayjs(t).format('MM-DD HH:mm')

const loadData = async () => {
  loading.value = true
  try {
    const res = await task.hallList({ page: page.value, pageSize: pageSize.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

const handleClaim = async (item) => {
  await task.claim(item.id)
  ElMessage.success('领取成功')
  loadData()
}

onMounted(() => {
  loadData()
  onEvent('task', () => loadData())
})
</script>

<style scoped lang="scss">
.task-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
}

.task-card {
  background: var(--bg-elevated);
  border-radius: var(--radius-md);
  padding: 20px;
  box-shadow: var(--shadow-2);

  .task-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 12px;

    .task-reward {
      display: flex;
      align-items: center;
      gap: 4px;
      color: var(--accent-warm);
      font-weight: 600;
    }
  }

  .task-title {
    font-size: 16px;
    font-weight: 600;
    margin-bottom: 8px;
  }

  .task-desc {
    font-size: 13px;
    color: var(--text-3);
    line-height: 1.5;
    margin-bottom: 12px;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .task-meta {
    display: flex;
    gap: 16px;
    font-size: 12px;
    color: var(--text-3);

    span {
      display: flex;
      align-items: center;
      gap: 4px;
    }
  }
}

.pagination { display: flex; justify-content: center; margin-top: 20px; }

@media (max-width: 768px) {
  .task-grid { grid-template-columns: 1fr; }
  .task-card { padding: 14px; }
  .task-meta { flex-wrap: wrap; gap: 8px; }
}
</style>
