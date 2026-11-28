<template>
  <div class="page-container">
    <div class="page-header">
      <h2>家庭公告</h2>
      <el-button v-if="userStore.isParent" type="primary" @click="router.push('/policy/publish')">
        <el-icon><Plus /></el-icon> 发布公告
      </el-button>
    </div>

    <div class="card-box" style="padding: 16px 24px;">
      <el-input v-model="keyword" placeholder="搜索政策标题..." prefix-icon="Search" clearable style="max-width: 300px" @input="handleSearch" />
    </div>

    <div v-loading="loading">
      <div v-for="item in list" :key="item.id" class="policy-item" @click="router.push(`/policy/${item.id}`)">
        <div class="policy-main">
          <div class="policy-title-row">
            <el-tag v-if="item.is_top" type="danger" size="small">置顶</el-tag>
            <el-tag v-if="item.is_public" type="success" size="small">公开</el-tag>
            <el-tag v-if="item.ai_generated" size="small" effect="plain">AI</el-tag>
            <span class="policy-title">{{ item.title }}</span>
          </div>
          <div class="policy-meta">
            <span><el-icon><User /></el-icon> {{ item.publisher_name }}</span>
            <span><el-icon><Clock /></el-icon> {{ formatTime(item.create_time) }}</span>
          </div>
        </div>
        <el-icon class="arrow"><ArrowRight /></el-icon>
      </div>
      <el-empty v-if="!loading && list.length === 0" description="暂无家庭公告" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination
        v-model:current-page="page"
        :page-size="pageSize"
        :total="total"
        layout="prev, pager, next"
        @current-change="loadData"
      />
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useRealtime } from '@/composables/useRealtime'
import { policy } from '@/api'
import dayjs from 'dayjs'

const router = useRouter()
const userStore = useUserStore()
const { onEvent } = useRealtime()

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const keyword = ref('')

const formatTime = (t) => dayjs(t).format('YYYY-MM-DD HH:mm')

const loadData = async () => {
  loading.value = true
  try {
    const res = await policy.list({ page: page.value, pageSize: pageSize.value, keyword: keyword.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

let searchTimer
const handleSearch = () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    page.value = 1
    loadData()
  }, 300)
}

onMounted(() => {
  loadData()
  onEvent('policy', () => loadData())
})
</script>

<style scoped lang="scss">
/* 家庭公告文本禁止鼠标选中（列表），其他页面不受影响 */
.policy-item {
  user-select: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--bg-elevated);
  border-radius: var(--radius-md);
  padding: 16px 24px;
  margin-bottom: 12px;
  box-shadow: var(--shadow-2);
  cursor: pointer;
  transition: all 0.2s;

  &:hover {
    box-shadow: var(--shadow-2);
    transform: translateX(4px);
  }

  .policy-main {
    flex: 1;

    .policy-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 8px;

      .policy-title {
        font-size: 16px;
        font-weight: 500;
        color: var(--text-1);
      }
    }

    .policy-meta {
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
  }

  .arrow {
    color: var(--text-3);
  }
}

.pagination {
  display: flex;
  justify-content: center;
  margin-top: 20px;
}

@media (max-width: 768px) {
  .policy-item {
    padding: 12px 16px;
    .policy-title-row { flex-wrap: wrap; gap: 6px; .policy-title { font-size: 15px; } }
    .policy-meta { flex-wrap: wrap; gap: 8px; }
  }
}
</style>
