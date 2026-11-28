<template>
  <div class="page-container">
    <div class="page-header">
      <h2>政策投票</h2>
      <el-button v-if="userStore.isParent" type="primary" @click="router.push('/vote/publish')"><el-icon><Plus /></el-icon> 发起投票</el-button>
    </div>

    <div v-loading="loading" class="vote-grid">
      <div v-for="item in list" :key="item.id" class="vote-card" @click="router.push(`/vote/${item.id}`)">
        <div class="vote-top">
          <el-tag :type="item.status === 0 ? 'success' : 'info'" size="small">{{ item.status === 0 ? '进行中' : '已结束' }}</el-tag>
          <el-tag size="small">{{ item.vote_type === 1 ? '单选' : '多选' }}</el-tag>
        </div>
        <h3>{{ item.title }}</h3>
        <p class="vote-desc">{{ item.description }}</p>
        <div class="vote-meta">
          <span><el-icon><User /></el-icon> {{ item.sponsor_name }}</span>
          <span><el-icon><UserFilled /></el-icon> {{ item.total_voters }}人参与</span>
          <span><el-icon><Clock /></el-icon> {{ formatTime(item.end_time) }}</span>
        </div>
      </div>
      <el-empty v-if="!loading && list.length === 0" description="暂无投票" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useRealtime } from '@/composables/useRealtime'
import { vote } from '@/api'
import dayjs from 'dayjs'

const router = useRouter()
const userStore = useUserStore()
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
    const res = await vote.list({ page: page.value, pageSize: pageSize.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  loadData()
  onEvent('vote', () => loadData())
})
</script>

<style scoped lang="scss">
.vote-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
.vote-card {
  background: var(--bg-elevated); border-radius: var(--radius-md); padding: 20px; box-shadow: var(--shadow-2); cursor: pointer;
  transition: all 0.2s; &:hover { box-shadow: var(--shadow-2); transform: translateY(-2px); }
  .vote-top { display: flex; gap: 8px; margin-bottom: 12px; }
  h3 { font-size: 16px; margin-bottom: 8px; }
  .vote-desc { font-size: 13px; color: var(--text-3); margin-bottom: 12px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .vote-meta { display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; color: var(--text-3); span { display: flex; align-items: center; gap: 4px; } }
}
.pagination { display: flex; justify-content: center; margin-top: 20px; }

@media (max-width: 768px) {
  .vote-grid { grid-template-columns: 1fr; }
}
</style>
