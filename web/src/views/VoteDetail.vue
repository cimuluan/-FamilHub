<template>
  <div class="page-container">
    <el-page-header @back="router.back()" style="margin-bottom: 20px" />

    <div v-loading="loading">
      <div v-if="data" class="card-box">
        <div class="vote-header">
          <div>
            <el-tag :type="data.status === 0 ? 'success' : 'info'" size="small">{{ data.status === 0 ? '进行中' : '已结束' }}</el-tag>
            <el-tag size="small">{{ data.vote_type === 1 ? '单选' : '多选' }}</el-tag>
          </div>
          <h1>{{ data.title }}</h1>
          <p class="vote-desc">{{ data.description }}</p>
          <div class="vote-meta">
            <span>发起人：{{ data.sponsor_name }}</span>
            <span>截止时间：{{ formatTime(data.end_time) }}</span>
          </div>
        </div>

        <el-divider />

        <div class="vote-options">
          <div v-for="opt in data.options" :key="opt.id"
            class="option-item"
            :class="{ selected: selectedIds.includes(opt.id), voted: data.hasVoted || !canVote }"
            @click="toggleOption(opt.id)">
            <el-checkbox v-if="!data.hasVoted && canVote" :model-value="selectedIds.includes(opt.id)" />
            <el-icon v-if="data.hasVoted" class="check-icon"><Check v-if="myOptionIds?.includes(String(opt.id))" /></el-icon>
            <span class="option-text">{{ opt.option_content }}</span>
            <div v-if="data.hasVoted || !canHideResult" class="option-bar">
              <div class="bar-fill" :style="{ width: barWidth(opt.vote_count) }"></div>
              <span class="bar-count">{{ opt.vote_count }}票</span>
            </div>
          </div>
        </div>

        <div class="vote-actions" v-if="!data.hasVoted && data.status === 0">
          <el-button v-if="canVote" type="primary" :loading="voting" @click="handleVote">提交投票</el-button>
          <el-alert v-else title="未成年账号无投票权" type="warning" :closable="false" />
        </div>

        <div v-if="data.hasVoted" class="voted-tip">
          <el-alert title="您已参与此投票" type="success" :closable="false" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { vote } from '@/api'
import { ElMessage } from 'element-plus'
import dayjs from 'dayjs'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

const data = ref(null)
const loading = ref(false)
const selectedIds = ref([])
const voting = ref(false)

const canVote = computed(() => userStore.canVote)
const canHideResult = computed(() => data.value?.result_public === 0 && !userStore.isParent && !data.value?.hasVoted)
const myOptionIds = computed(() => data.value?.myOptionIds?.split(','))

const formatTime = (t) => dayjs(t).format('YYYY-MM-DD HH:mm')

const totalVotes = computed(() => {
  if (!data.value?.options) return 0
  return data.value.options.reduce((sum, o) => sum + (typeof o.vote_count === 'number' ? o.vote_count : 0), 0)
})

const barWidth = (count) => {
  if (totalVotes.value === 0) return '0%'
  return `${(count / totalVotes.value * 100).toFixed(1)}%`
}

const toggleOption = (id) => {
  if (data.value.hasVoted || !canVote.value || data.value.status !== 0) return
  if (data.value.vote_type === 1) {
    selectedIds.value = [id]
  } else {
    const idx = selectedIds.value.indexOf(id)
    if (idx >= 0) selectedIds.value.splice(idx, 1)
    else selectedIds.value.push(id)
  }
}

const loadData = async () => {
  loading.value = true
  try {
    const res = await vote.detail(route.params.id)
    data.value = res.data
  } finally {
    loading.value = false
  }
}

const handleVote = async () => {
  if (selectedIds.value.length === 0) {
    ElMessage.warning('请选择投票选项')
    return
  }
  voting.value = true
  try {
    await vote.castVote(route.params.id, { option_ids: selectedIds.value })
    ElMessage.success('投票成功')
    loadData()
  } finally {
    voting.value = false
  }
}

onMounted(loadData)
</script>

<style scoped lang="scss">
.vote-header {
  h1 { font-size: 22px; margin: 12px 0 8px; }
  .vote-desc { color: var(--text-2); margin-bottom: 8px; }
  .vote-meta { display: flex; gap: 20px; font-size: 13px; color: var(--text-3); }
}

.vote-options { display: flex; flex-direction: column; gap: 12px; }

.option-item {
  display: flex; align-items: center; gap: 12px; padding: 16px; border-radius: var(--radius-sm);
  border: 2px solid var(--bg-subtle); cursor: pointer; transition: all 0.2s;
  &:hover { border-color: var(--primary); background: var(--primary-soft); }
  &.selected { border-color: var(--family-primary); background: var(--primary-soft); }
  // 已投票 / 无投票权：去掉可点击的视觉暗示，避免看起来还能点
  &.voted { cursor: default; &:hover { border-color: var(--bg-subtle); background: var(--bg-elevated); } }

  .option-text { flex: 1; font-size: 15px; }
  .option-bar {
    position: relative; width: 200px; height: 24px; background: var(--bg-page); border-radius: var(--radius-md); overflow: hidden;
    .bar-fill { position: absolute; left: 0; top: 0; height: 100%; background: linear-gradient(90deg, var(--family-primary), var(--primary-hover)); border-radius: var(--radius-md); transition: width 0.5s; }
    .bar-count { position: relative; z-index: 1; font-size: 12px; line-height: 24px; text-align: center; display: block; color: var(--text-2); }
  }
}

.vote-actions, .voted-tip { margin-top: 24px; }

@media (max-width: 768px) {
  .vote-header {
    h1 { font-size: 18px; }
    .vote-meta { flex-direction: column; gap: 6px; }
  }
  .option-item {
    flex-wrap: wrap;
    gap: 8px;
    padding: 12px;
    .option-text { flex: 1 1 100%; font-size: 14px; }
    .option-bar { width: 100%; max-width: 100%; }
  }
}
</style>
