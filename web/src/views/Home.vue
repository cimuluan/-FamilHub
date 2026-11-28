<template>
  <div class="page-container">
    <!-- Welcome Banner -->
    <div class="welcome-banner">
      <div class="welcome-text">
        <h2>{{ greeting }}，{{ userStore.displayName }} 👋</h2>
        <p>今天是 {{ todayStr }}，{{ weekDayStr }}</p>
      </div>
      <div class="welcome-avatar">
        <el-avatar :size="64" :src="userStore.user?.avatar">
          {{ userStore.displayName.charAt(0) }}
        </el-avatar>
      </div>
    </div>

    <!-- Quick Stats：无权限的卡片不渲染 -->
    <el-row :gutter="16" class="stat-row mobile-grid-2">
      <el-col v-if="canVisit('/task/my')" :xs="12" :sm="8">
        <div class="stat-card task" @click="router.push('/task/my')">
          <el-icon size="24"><List /></el-icon>
          <div class="stat-info">
            <span class="stat-value">{{ myTaskCount }}</span>
            <span class="stat-label">我的任务</span>
          </div>
        </div>
      </el-col>
      <el-col v-if="canVisit('/purchase/my')" :xs="12" :sm="8">
        <div class="stat-card purchase" @click="router.push('/purchase/my')">
          <el-icon size="24"><ShoppingCart /></el-icon>
          <div class="stat-info">
            <span class="stat-value">{{ myPurchaseCount }}</span>
            <span class="stat-label">采购申请</span>
          </div>
        </div>
      </el-col>
      <el-col :xs="12" :sm="8">
        <div class="stat-card message" @click="router.push('/message')">
          <el-icon size="24"><Bell /></el-icon>
          <div class="stat-info">
            <span class="stat-value">{{ messageStore.unreadCount }}</span>
            <span class="stat-label">未读消息</span>
          </div>
        </div>
      </el-col>
    </el-row>

    <!-- Quick Actions -->
    <el-row :gutter="16">
      <el-col :xs="24" :sm="16">
        <div class="card-box">
          <div class="card-header">
            <h3>快捷入口</h3>
          </div>
          <!-- 快捷入口：统一按路由 minRole 过滤，没权限的不显示 -->
          <div class="quick-actions">
            <div
              v-for="item in quickEntries"
              :key="item.path"
              class="action-item"
              @click="goEntry(item)"
            >
              <el-icon size="32" :color="item.color"><component :is="item.icon" /></el-icon>
              <span>{{ item.title }}</span>
            </div>
          </div>
        </div>
      </el-col>

      <el-col :xs="24" :sm="8">
        <div class="card-box">
          <div class="card-header">
            <h3>最新消息</h3>
            <el-button text @click="router.push('/message')">查看全部</el-button>
          </div>
          <div class="message-list">
            <div v-for="msg in recentMessages" :key="msg.id" class="message-item" @click="goMessage(msg)">
              <el-icon :color="msgColor(msg.type)" size="16">
                <Bell v-if="msg.type === 1" />
                <ShoppingCart v-else-if="msg.type === 2" />
                <List v-else-if="msg.type === 3" />
                <Calendar v-else-if="msg.type === 4" />
                <GoldMedal v-else />
              </el-icon>
              <div class="msg-content">
                <span class="msg-title">{{ msg.title }}</span>
                <span class="msg-time">{{ formatTime(msg.create_time) }}</span>
              </div>
              <el-tag v-if="msg.is_read === 0" type="danger" size="small" round>新</el-tag>
            </div>
            <el-empty v-if="recentMessages.length === 0" description="暂无消息" :image-size="60" />
          </div>
        </div>
      </el-col>
    </el-row>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { useMessageStore } from '@/stores/message'
import { useRealtime } from '@/composables/useRealtime'
import { usePermission } from '@/composables/usePermission'
import { message, task, purchase } from '@/api'
import dayjs from 'dayjs'

const router = useRouter()
const userStore = useUserStore()
const messageStore = useMessageStore()
const { onEvent } = useRealtime()
const { canVisit, quickEntries } = usePermission()

const recentMessages = ref([])
const myTaskCount = ref(0)
const myPurchaseCount = ref(0)

const greeting = computed(() => {
  const h = new Date().getHours()
  if (h < 6) return '夜深了'
  if (h < 12) return '早上好'
  if (h < 14) return '中午好'
  if (h < 18) return '下午好'
  return '晚上好'
})

const todayStr = computed(() => dayjs().format('YYYY年MM月DD日'))
const weekDayStr = computed(() => {
  const days = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
  return days[new Date().getDay()]
})

const formatTime = (t) => dayjs(t).format('MM-DD HH:mm')

const msgColor = (type) => {
  const colors = { 1: 'var(--primary)', 2: 'var(--success)', 3: 'var(--accent-warm)', 4: 'var(--info)', 5: 'var(--warning)' }
  return colors[type] || 'var(--text-3)'
}

const goMessage = (msg) => {
  router.push('/message')
}

const goEntry = (item) => {
  router.push(item.query ? { path: item.path, query: item.query } : item.path)
}

const loadData = async () => {
  try {
    // 无权限的模块不发请求，省掉必然失败/无意义的调用
    const [msgRes, taskRes, purchaseRes] = await Promise.all([
      message.list({ pageSize: 5 }),
      // 我的任务计数排除已完成（status=3）：0 待领取 / 1 进行中 / 2 待审核 / 4 已驳回
      canVisit('/task/my') ? task.myList({ pageSize: 1, status: '0,1,2,4' }) : Promise.resolve(null),
      canVisit('/purchase/my') ? purchase.myList({ pageSize: 1, status: '0,1' }) : Promise.resolve(null)
    ])
    recentMessages.value = msgRes.data.list || []
    if (taskRes) myTaskCount.value = taskRes.data.total || 0
    if (purchaseRes) myPurchaseCount.value = purchaseRes.data.total || 0
  } catch (e) {
    // silent
  }
}

onMounted(() => {
  loadData()
  messageStore.fetchUnreadCount()
  onEvent('policy', () => loadData())
  onEvent('task', () => loadData())
  onEvent('purchase', () => loadData())
  onEvent('message', () => loadData())
})
</script>

<style scoped lang="scss">
.welcome-banner {
  background: linear-gradient(135deg, var(--hero-from) 0%, var(--hero-to) 100%);
  border-radius: var(--radius-md);
  padding: 20px 24px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  color: var(--hero-text);
  margin-bottom: var(--sp-5);

  .welcome-text {
    h2 {
      font-size: 22px;
      margin-bottom: 8px;
    }
    p {
      opacity: 0.9;
      font-size: 13px;
    }
  }

  .welcome-avatar {
    flex-shrink: 0;
  }
}

.stat-row {
  margin-bottom: 20px;
}

.stat-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  box-shadow: var(--shadow-1);
  cursor: pointer;
  transition: transform 0.2s;
  margin-bottom: 8px;

  &:hover {
    transform: translateY(-2px);
  }

  &.task { border-left: 4px solid var(--accent-warm); }
  &.purchase { border-left: 4px solid var(--success); }
  &.message { border-left: 4px solid var(--danger); }

  .stat-info {
    display: flex;
    flex-direction: column;

    .stat-value {
      font-size: 24px;
      font-weight: 600;
      color: var(--text-1);
    }

    .stat-label {
      font-size: 12px;
      color: var(--text-3);
    }
  }
}

.card-box {
  .card-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 16px;

    h3 {
      font-size: 16px;
      font-weight: 600;
    }
  }
}

.quick-actions {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;

  .action-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 16px 8px;
    border-radius: var(--radius-md);
    background: var(--bg-subtle);
    cursor: pointer;
    transition: all 0.2s;

    &:hover {
      background: var(--primary-soft);
      transform: translateY(-2px);
    }

    span {
      font-size: 12px;
      color: var(--text-2);
    }
  }
}

.message-list {
  .message-item {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--border);
    cursor: pointer;

    &:last-child {
      border-bottom: none;
    }

    .msg-content {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 2px;

      .msg-title {
        font-size: 13px;
        color: var(--text-1);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .msg-time {
        font-size: 11px;
        color: var(--text-3);
      }
    }
  }
}

@media (max-width: 768px) {
  /* 三张统计卡在窄屏并排一行，避免第三张半宽悬空 */
  .stat-row :deep(.el-col) {
    max-width: 33.3333% !important;
    flex: 0 0 33.3333% !important;
  }

  .welcome-banner {
    padding: 16px 18px;

    .welcome-text h2 {
      font-size: 18px;
    }
  }

  .stat-card {
    padding: 10px 8px;
    gap: 6px;

    .stat-info .stat-value {
      font-size: 18px;
    }

    .stat-info .stat-label {
      font-size: 11px;
      white-space: nowrap;
    }
  }

  .quick-actions {
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;

    .action-item {
      padding: 14px 6px;
      min-height: 72px;
    }
  }
}
</style>
