<template>
  <div class="page-container">
    <div class="page-header">
      <h2>家务排班表</h2>
      <el-button v-if="userStore.isParent" type="primary" @click="router.push('/housework/setting')">家务设置</el-button>
    </div>

    <div class="card-box">
      <div class="week-nav">
        <span>第 {{ currentWeek }} 周家务安排</span>
      </div>

      <el-table :data="tableData" stripe style="margin-top: 16px">
        <el-table-column prop="weekday" label="星期" width="100">
          <template #default="{ row }">{{ weekDayText(row.weekday) }}</template>
        </el-table-column>
        <el-table-column prop="housework_name" label="家务项" min-width="180" />
        <el-table-column prop="assignee_name" label="负责人" width="120" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.is_done ? 'success' : 'warning'" size="small">{{ row.is_done ? '已完成' : '待完成' }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="done_time" label="完成时间" width="160">
          <template #default="{ row }">{{ row.done_time ? formatTime(row.done_time) : '-' }}</template>
        </el-table-column>
        <el-table-column label="操作" width="100" fixed="right">
          <template #default="{ row }">
            <el-button v-if="!row.is_done && (row.assignee_id === userStore.user?.id || userStore.isParent)" text type="success" @click="handleDone(row)">打卡</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="list.length === 0" description="本周暂无排班" />
    </div>

    <!-- Completion Rate -->
    <div class="card-box" v-if="list.length > 0">
      <h3 style="margin-bottom: 16px">本周完成率</h3>
      <el-progress :percentage="completionRate" :color="completionRate >= 80 ? 'var(--success)' : 'var(--accent-warm)'" />
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useRealtime } from '@/composables/useRealtime'
import { housework } from '@/api'
import { ElMessage } from 'element-plus'
import dayjs from 'dayjs'

const router = useRouter()
const userStore = useUserStore()
const { onEvent } = useRealtime()
const list = ref([])

const currentWeek = computed(() => {
  const now = new Date()
  const start = new Date(now.getFullYear(), 0, 1)
  return Math.ceil(((now - start) / 86400000 + start.getDay() + 1) / 7)
})

const tableData = computed(() => list.value.sort((a, b) => a.weekday - b.weekday))
const completionRate = computed(() => {
  if (list.value.length === 0) return 0
  const done = list.value.filter(i => i.is_done).length
  return Math.round(done / list.value.length * 100)
})

const weekDayText = (d) => ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'][d]
const formatTime = (t) => dayjs(t).format('MM-DD HH:mm')

const loadData = async () => {
  const res = await housework.list({})
  list.value = res.data
}

const handleDone = async (row) => {
  await housework.done(row.id)
  ElMessage.success('打卡成功')
  loadData()
}

onMounted(() => {
  loadData()
  onEvent('housework', () => loadData())
})
</script>

<style scoped>
.week-nav { display: flex; justify-content: space-between; align-items: center; font-size: 16px; font-weight: 600; }
</style>
