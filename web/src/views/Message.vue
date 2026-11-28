<template>
  <div class="page-container">
    <div class="page-header">
      <h2>消息中心</h2>
      <el-button v-if="unreadCount > 0" type="primary" @click="handleReadAll">全部已读</el-button>
    </div>

    <el-tabs v-model="activeType" @tab-change="handleTabChange">
      <el-tab-pane name="">
        <template #label>全部 <el-badge :value="counts.all || 0" :max="99" type="info" class="tab-badge" /></template>
      </el-tab-pane>
      <el-tab-pane name="1">
        <template #label>系统通知 <el-badge :value="counts[1] || 0" :max="99" type="primary" class="tab-badge" /></template>
      </el-tab-pane>
      <el-tab-pane name="2">
        <template #label>采购提醒 <el-badge :value="counts[2] || 0" :max="99" type="success" class="tab-badge" /></template>
      </el-tab-pane>
      <el-tab-pane name="3">
        <template #label>任务提醒 <el-badge :value="counts[3] || 0" :max="99" type="warning" class="tab-badge" /></template>
      </el-tab-pane>
      <el-tab-pane name="4">
        <template #label>家务提醒 <el-badge :value="counts[4] || 0" :max="99" class="tab-badge" /></template>
      </el-tab-pane>
      <el-tab-pane name="6">
        <template #label>反馈通知 <el-badge :value="counts[6] || 0" :max="99" class="tab-badge" /></template>
      </el-tab-pane>
    </el-tabs>

    <div class="filter-status">
      当前显示：<b>{{ activeType ? typeName(Number(activeType)) : '全部' }}</b> · 共 <b>{{ total }}</b> 条
    </div>

    <div v-loading="loading">
      <div v-for="msg in list" :key="msg.id" class="message-item" :class="{ unread: msg.is_read === 0 }" @click="handleRead(msg)">
        <el-icon :color="typeColor(msg.type)" size="20">
          <Bell v-if="msg.type === 1" />
          <ShoppingCart v-else-if="msg.type === 2" />
          <List v-else-if="msg.type === 3" />
          <Calendar v-else-if="msg.type === 4" />
          <GoldMedal v-else-if="msg.type === 5" />
          <ChatDotRound v-else-if="msg.type === 6" />
        </el-icon>
        <div class="msg-body">
          <div class="msg-top">
            <el-tag size="small" class="type-tag" :style="{ color: typeColor(msg.type), borderColor: typeColor(msg.type) }">{{ typeName(msg.type) }}</el-tag>
            <span class="msg-title">{{ msg.title }}</span>
            <el-tag v-if="msg.is_read === 0" type="danger" size="small" round>新</el-tag>
          </div>
          <p class="msg-content">{{ msg.content }}</p>
          <span class="msg-time">{{ formatTime(msg.create_time) }}</span>
        </div>
        <el-button text type="danger" size="small" @click.stop="handleDelete(msg)"><el-icon><Delete /></el-icon></el-button>
      </div>
      <el-empty v-if="!loading && list.length === 0" description="暂无消息" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, watch, onMounted } from 'vue'
import { useMessageStore } from '@/stores/message'
import { useRealtime } from '@/composables/useRealtime'
import { message } from '@/api'
import { ElMessage } from 'element-plus'
import dayjs from 'dayjs'

const messageStore = useMessageStore()
const { onEvent } = useRealtime()
const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const unreadCount = ref(0)
const activeType = ref('')
const counts = reactive({ all: 0 })

const typeColor = (t) => ({ 1: 'var(--primary)', 2: 'var(--success)', 3: 'var(--accent-warm)', 4: 'var(--info)', 5: 'var(--warning)', 6: 'var(--danger)' }[t] || 'var(--text-3)')
const typeName = (t) => ({ 1: '系统通知', 2: '采购提醒', 3: '任务提醒', 4: '家务提醒', 6: '反馈通知' }[t] || '其他')
const formatTime = (t) => dayjs(t).format('YYYY-MM-DD HH:mm')

const handleTabChange = (name) => {
  activeType.value = name
}

// watch 确保 activeType 变化后必定刷新数据（不依赖事件名，双保险）
watch(activeType, () => {
  page.value = 1
  loadData()
})

const loadCounts = async () => {
  try {
    const res = await message.summary()
    Object.assign(counts, res.data)
  } catch (e) { /* 角标失败不影响主列表 */ }
}

const loadData = async () => {
  loading.value = true
  try {
    const res = await message.list({ page: page.value, pageSize: pageSize.value, type: activeType.value })
    list.value = res.data.list
    total.value = res.data.total
    unreadCount.value = res.data.unreadCount
  } finally {
    loading.value = false
  }
}

const handleRead = async (msg) => {
  if (msg.is_read === 0) {
    await message.read(msg.id)
    msg.is_read = 1
    messageStore.fetchUnreadCount()
  }
}

const handleReadAll = async () => {
  await message.readAll()
  ElMessage.success('全部已读')
  loadData()
  loadCounts()
  messageStore.fetchUnreadCount()
}

const handleDelete = async (msg) => {
  await message.delete(msg.id)
  ElMessage.success('已删除')
  loadData()
  loadCounts()
  messageStore.fetchUnreadCount()
}

onMounted(() => {
  loadData()
  loadCounts()
  onEvent('message', () => {
    loadData()
    loadCounts()
  })
})
</script>

<style scoped lang="scss">
.message-item {
  display: flex; align-items: flex-start; gap: 12px; background: var(--bg-elevated); border-radius: var(--radius-md); padding: 16px 20px;
  margin-bottom: 8px; box-shadow: var(--shadow-1); cursor: pointer; transition: all 0.2s;
  &:hover { box-shadow: var(--shadow-2); }
  &.unread { border-left: 3px solid var(--family-primary); }

  .msg-body { flex: 1;
    .msg-top { display: flex; align-items: center; gap: 8px; margin-bottom: 4px;
      .type-tag { background: transparent !important; font-weight: 500; }
      .msg-title { font-size: 15px; font-weight: 500; }
    }
    .msg-content { font-size: 13px; color: var(--text-2); margin-bottom: 4px; }
    .msg-time { font-size: 12px; color: var(--text-3); }
  }
}
.filter-status {
  margin: 12px 2px 16px;
  font-size: 13px;
  color: var(--text-2);
  b { color: var(--text-1); }
}

.pagination { display: flex; justify-content: center; margin-top: 20px; }

:deep(.tab-badge) { margin-left: 4px; vertical-align: middle; }
:deep(.tab-badge .el-badge__content) { border: none; }

@media (max-width: 768px) {
  .message-item {
    padding: 12px 14px;
    gap: 8px;
    .msg-body {
      .msg-title { font-size: 14px; }
      .msg-content { font-size: 12px; }
    }
  }
}
</style>
