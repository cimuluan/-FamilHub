<template>
  <div class="page-container">
    <div class="page-header">
      <h2>反馈管理</h2>
    </div>

    <!-- Stats cards -->
    <el-row :gutter="16" class="stats-row">
      <el-col :span="4">
        <div class="stat-card stat-total">
          <div class="stat-num">{{ stats.total || 0 }}</div>
          <div class="stat-label">全部反馈</div>
        </div>
      </el-col>
      <el-col :span="4">
        <div class="stat-card stat-pending">
          <div class="stat-num">{{ stats.pending || 0 }}</div>
          <div class="stat-label">待处理</div>
        </div>
      </el-col>
      <el-col :span="4">
        <div class="stat-card stat-processing">
          <div class="stat-num">{{ stats.processing || 0 }}</div>
          <div class="stat-label">处理中</div>
        </div>
      </el-col>
      <el-col :span="4">
        <div class="stat-card stat-resolved">
          <div class="stat-num">{{ stats.resolved || 0 }}</div>
          <div class="stat-label">已解决</div>
        </div>
      </el-col>
      <el-col :span="4">
        <div class="stat-card stat-closed">
          <div class="stat-num">{{ stats.closed || 0 }}</div>
          <div class="stat-label">已关闭</div>
        </div>
      </el-col>
    </el-row>

    <!-- Filters -->
    <div class="card-box filter-bar">
      <el-select v-model="filters.status" placeholder="全部状态" clearable style="width: 140px" @change="loadData">
        <el-option label="待处理" :value="0" />
        <el-option label="处理中" :value="1" />
        <el-option label="已解决" :value="2" />
        <el-option label="已关闭" :value="3" />
      </el-select>
      <el-select v-model="filters.type" placeholder="全部类型" clearable style="width: 140px; margin-left: 12px" @change="loadData">
        <el-option label="功能异常" value="功能异常" />
        <el-option label="功能建议" value="功能建议" />
        <el-option label="内容反馈" value="内容反馈" />
        <el-option label="账号问题" value="账号问题" />
        <el-option label="其他" value="其他" />
      </el-select>
    </div>

    <!-- Feedback list -->
    <div v-loading="loading">
      <div v-for="item in list" :key="item.id" class="feedback-card">
        <div class="feedback-top">
          <div class="feedback-left">
            <el-tag :type="typeColor(item.type)" size="small">{{ item.type }}</el-tag>
            <span class="feedback-title">{{ item.title }}</span>
            <el-tag :type="statusType(item.status)" size="small" effect="dark">{{ statusText(item.status) }}</el-tag>
          </div>
          <span class="feedback-time">{{ formatTime(item.create_time) }}</span>
        </div>

        <div class="feedback-meta">
          <el-avatar :size="24" :src="item.user_avatar ? item.user_avatar : ''">{{ (item.user_name || '?').charAt(0) }}</el-avatar>
          <span class="user-name">{{ item.user_name }}</span>
        </div>

        <div class="feedback-content">{{ item.content }}</div>

        <!-- Reply section -->
        <div v-if="item.reply" class="reply-box">
          <div class="reply-header">
            <el-icon><ChatDotRound /></el-icon>
            <span>{{ item.replier_name }} 的回复</span>
            <span class="reply-time">{{ formatTime(item.reply_time) }}</span>
          </div>
          <div class="reply-content">{{ item.reply }}</div>
        </div>

        <!-- Resolve time -->
        <div v-if="item.resolve_time" class="resolve-info">
          <el-icon color="var(--success)"><CircleCheckFilled /></el-icon>
          <span>解决时间：{{ formatTime(item.resolve_time) }}</span>
        </div>

        <!-- Actions -->
        <div class="feedback-actions">
          <el-button size="small" type="primary" @click="openReplyDialog(item)">
            <el-icon><EditPen /></el-icon> {{ item.reply ? '追加回复' : '回复' }}
          </el-button>
          <el-button v-if="item.status === 0 || item.status === 1" size="small" type="success" @click="handleResolve(item)">
            <el-icon><CircleCheck /></el-icon> 标记已解决
          </el-button>
          <el-button v-if="item.status === 0 || item.status === 1" size="small" type="warning" @click="handleClose(item)">
            <el-icon><CircleClose /></el-icon> 关闭
          </el-button>
          <el-button v-if="item.status === 2 || item.status === 3" size="small" @click="handleReopen(item)">
            <el-icon><RefreshLeft /></el-icon> 重新打开
          </el-button>
        </div>
      </div>

      <el-empty v-if="!loading && list.length === 0" description="暂无反馈" />
    </div>

    <!-- Pagination -->
    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>

    <!-- Reply dialog -->
    <el-dialog v-model="replyDialogVisible" title="回复反馈" width="560px">
      <div v-if="currentFeedback" class="reply-dialog-info">
        <p><strong>反馈人：</strong>{{ currentFeedback.user_name }}</p>
        <p><strong>标题：</strong>{{ currentFeedback.title }}</p>
        <p><strong>内容：</strong>{{ currentFeedback.content }}</p>
      </div>
      <el-input v-model="replyContent" type="textarea" :rows="5" placeholder="请输入回复内容" />
      <template #footer>
        <el-button @click="replyDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="replyLoading" @click="handleSubmitReply">发送回复</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { feedback } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import dayjs from 'dayjs'

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const stats = ref({})

const filters = reactive({ status: '', type: '' })

const replyDialogVisible = ref(false)
const replyContent = ref('')
const replyLoading = ref(false)
const currentFeedback = ref(null)

const statusText = (s) => ({ 0: '待处理', 1: '处理中', 2: '已解决', 3: '已关闭' }[s])
const statusType = (s) => ({ 0: 'warning', 1: 'primary', 2: 'success', 3: 'info' }[s])
const typeColor = (t) => {
  const map = { '功能异常': 'danger', '功能建议': 'primary', '内容反馈': 'warning', '账号问题': 'danger', '其他': 'info' }
  return map[t] || 'info'
}
const formatTime = (t) => t ? dayjs(t).format('YYYY-MM-DD HH:mm') : ''

const loadData = async () => {
  loading.value = true
  try {
    const res = await feedback.list({ page: page.value, pageSize: pageSize.value, status: filters.status, type: filters.type })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

const loadStats = async () => {
  try {
    const res = await feedback.stats()
    stats.value = res.data
  } catch {}
}

const openReplyDialog = (item) => {
  currentFeedback.value = item
  replyContent.value = item.reply || ''
  replyDialogVisible.value = true
}

const handleSubmitReply = async () => {
  if (!replyContent.value.trim()) {
    ElMessage.warning('请输入回复内容')
    return
  }
  replyLoading.value = true
  try {
    await feedback.reply(currentFeedback.value.id, { reply: replyContent.value })
    ElMessage.success('回复成功')
    replyDialogVisible.value = false
    loadData()
    loadStats()
  } finally {
    replyLoading.value = false
  }
}

const handleResolve = async (item) => {
  await ElMessageBox.confirm(`确认将反馈"${item.title}"标记为已解决？`, '提示', { type: 'success' })
  await feedback.resolve(item.id)
  ElMessage.success('已标记为已解决')
  loadData()
  loadStats()
}

const handleClose = async (item) => {
  await ElMessageBox.confirm(`确认关闭反馈"${item.title}"？`, '提示', { type: 'warning' })
  await feedback.close(item.id)
  ElMessage.success('已关闭')
  loadData()
  loadStats()
}

const handleReopen = async (item) => {
  await ElMessageBox.confirm(`确认重新打开反馈"${item.title}"？`, '提示', { type: 'info' })
  await feedback.reopen(item.id)
  ElMessage.success('已重新打开')
  loadData()
  loadStats()
}

onMounted(() => {
  loadData()
  loadStats()
})
</script>

<style scoped lang="scss">
.stats-row {
  margin-bottom: 16px;

  /* 统计卡：纸白底 + 语义色数字，克制不抢内容 */
  .stat-card {
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 20px;
    text-align: center;
    color: var(--text-1);
    box-shadow: var(--shadow-1);

    .stat-num { font-size: 30px; font-weight: 600; font-variant-numeric: tabular-nums; }
    .stat-label { font-size: 13px; margin-top: 4px; color: var(--text-3); }
  }

  .stat-total .stat-num { color: var(--primary); }
  .stat-pending .stat-num { color: var(--accent-warm); }
  .stat-processing .stat-num { color: var(--info); }
  .stat-resolved .stat-num { color: var(--success); }
  .stat-closed .stat-num { color: var(--text-3); }
}

.filter-bar {
  display: flex;
  align-items: center;
  margin-bottom: 16px;
  padding: 16px 20px;
}

.feedback-card {
  background: var(--bg-elevated);
  border-radius: var(--radius-md);
  padding: 20px 24px;
  margin-bottom: 12px;
  box-shadow: var(--shadow-1);

  .feedback-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;

    .feedback-left {
      display: flex;
      align-items: center;
      gap: 8px;

      .feedback-title { font-weight: 600; font-size: 15px; }
    }

    .feedback-time { color: var(--text-3); font-size: 12px; }
  }

  .feedback-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;

    .user-name { font-size: 13px; color: var(--text-2); }
  }

  .feedback-content {
    color: var(--text-2);
    font-size: 14px;
    line-height: 1.6;
    white-space: pre-wrap;
    margin-bottom: 12px;
  }

  .reply-box {
    background: var(--primary-soft);
    border-radius: var(--radius-sm);
    padding: 12px 16px;
    margin-bottom: 12px;

    .reply-header {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      font-weight: 600;
      color: var(--family-primary);
      margin-bottom: 6px;

      .reply-time { color: var(--text-3); font-size: 12px; margin-left: auto; font-weight: 400; }
    }

    .reply-content {
      font-size: 14px;
      color: var(--text-1);
      white-space: pre-wrap;
    }
  }

  .resolve-info {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--success);
    margin-bottom: 12px;
  }

  .feedback-actions {
    display: flex;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
  }
}

.reply-dialog-info {
  background: var(--bg-page);
  border-radius: var(--radius-sm);
  padding: 16px;
  margin-bottom: 16px;

  p { margin-bottom: 8px; font-size: 14px; }
  strong { color: var(--text-1); }
}

.pagination { display: flex; justify-content: center; margin-top: 20px; }

@media (max-width: 768px) {
  .stats-row {
    .el-col { max-width: 50%; flex: 0 0 50%; margin-bottom: 8px; }
    .stat-card { padding: 14px; .stat-num { font-size: 22px; } }
  }
  .filter-bar {
    flex-direction: column;
    align-items: stretch;
    .el-select { width: 100% !important; margin-left: 0 !important; margin-bottom: 8px; }
  }
  .feedback-card {
    padding: 14px;
    .feedback-top { flex-direction: column; align-items: flex-start; gap: 6px; }
    .feedback-actions { flex-wrap: wrap; }
  }
}
</style>
