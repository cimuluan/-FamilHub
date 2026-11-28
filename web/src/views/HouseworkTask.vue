<template>
  <div class="page-container">
    <div class="page-header">
      <h2>家务任务</h2>
      <el-button v-if="userStore.isParent" type="primary" @click="showPublish = true">发布任务</el-button>
    </div>

    <el-tabs v-model="activeTab">
      <!-- Available tasks -->
      <el-tab-pane label="可接取任务" name="available">
        <div class="card-box">
          <el-empty v-if="availableTasks.length === 0" description="暂无可接取的任务" />
          <div v-else class="task-grid">
            <div v-for="task in availableTasks" :key="task.id" class="task-card" :class="{ 'task-accepted': task.status === 1 }">
              <div class="task-card-header">
                <h3>{{ task.title }}</h3>
                <el-tag v-if="task.status === 0" type="success" size="small">待接取</el-tag>
                <el-tag v-else-if="task.status === 1" type="warning" size="small">已接取</el-tag>
              </div>
              <p class="task-desc" v-if="task.description">{{ task.description }}</p>
              <div class="task-meta">
                <span v-if="task.deadline" class="task-deadline">截止：{{ formatTime(task.deadline) }}</span>
              </div>
              <div class="task-footer">
                <span class="task-publisher">发布者：{{ task.publisher_name }}</span>
                <span v-if="task.status === 1 && task.receiver_name" class="task-receiver">接取人：{{ task.receiver_name }}</span>
              </div>
              <div class="task-actions" v-if="userStore.isChild">
                <el-button
                  v-if="task.status === 0"
                  type="primary"
                  size="small"
                  @click="handleAccept(task)"
                >接取任务</el-button>
                <el-button
                  v-if="task.status === 1 && task.receiver_id === userStore.user.id"
                  type="success"
                  size="small"
                  @click="handleDone(task)"
                >标记完成</el-button>
              </div>
              <div class="task-actions" v-if="userStore.isParent && task.status === 1">
                <el-button type="info" size="small" disabled>{{ task.receiver_name }} 已接取</el-button>
              </div>
            </div>
          </div>
        </div>
      </el-tab-pane>

      <!-- My tasks (children) -->
      <el-tab-pane v-if="userStore.isChild" label="我接取的任务" name="my">
        <div class="card-box">
          <el-empty v-if="myTasks.length === 0" description="暂未接取任何任务" />
          <el-table v-else :data="myTasks" stripe>
            <el-table-column prop="title" label="任务名称" min-width="150" />
            <el-table-column prop="status" label="状态" width="100">
              <template #default="{ row }">
                <el-tag :type="taskStatusType(row.status)" size="small">{{ taskStatusText(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="accept_time" label="接取时间" width="160">
              <template #default="{ row }">{{ formatTime(row.accept_time) }}</template>
            </el-table-column>
            <el-table-column prop="done_time" label="完成时间" width="160">
              <template #default="{ row }">{{ formatTime(row.done_time) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="120">
              <template #default="{ row }">
                <el-button v-if="row.status === 1" type="success" size="small" @click="handleDone(row)">标记完成</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>

      <!-- All tasks (parents) -->
      <el-tab-pane v-if="userStore.isParent" label="全部任务" name="all">
        <div class="card-box">
          <el-empty v-if="allTasks.length === 0" description="暂无任务" />
          <el-table v-else :data="allTasks" stripe>
            <el-table-column prop="title" label="任务名称" min-width="150" />
            <el-table-column prop="receiver_name" label="接取人" width="100">
              <template #default="{ row }">{{ row.receiver_name || '-' }}</template>
            </el-table-column>
            <el-table-column prop="status" label="状态" width="100">
              <template #default="{ row }">
                <el-tag :type="taskStatusType(row.status)" size="small">{{ taskStatusText(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="create_time" label="发布时间" width="160">
              <template #default="{ row }">{{ formatTime(row.create_time) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="160">
              <template #default="{ row }">
                <el-button v-if="row.status === 2" type="success" size="small" @click="handleConfirm(row)">确认完成</el-button>
                <el-button v-if="row.status < 3" type="danger" size="small" text @click="handleCancel(row)">取消</el-button>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- Publish dialog -->
    <el-dialog v-model="showPublish" title="发布家务任务" width="500px">
      <el-form :model="publishForm" :rules="publishRules" ref="publishFormRef" label-width="80px">
        <el-form-item label="任务标题" prop="title">
          <el-input v-model="publishForm.title" placeholder="如：打扫客厅、洗碗等" />
        </el-form-item>
        <el-form-item label="任务描述">
          <el-input v-model="publishForm.description" type="textarea" :rows="3" placeholder="详细描述任务要求" />
        </el-form-item>
        <el-form-item label="截止时间">
          <el-date-picker v-model="publishForm.deadline" type="datetime" placeholder="选择截止时间" value-format="YYYY-MM-DD HH:mm:ss" style="width: 100%" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showPublish = false">取消</el-button>
        <el-button type="primary" :loading="publishLoading" @click="handlePublish">发布</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, computed } from 'vue'
import { useUserStore } from '@/stores/user'
import { housework } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import dayjs from 'dayjs'

const userStore = useUserStore()
const activeTab = ref('available')
const showPublish = ref(false)
const publishLoading = ref(false)
const publishFormRef = ref()

const availableTasks = ref([])
const myTasks = ref([])
const allTasks = ref([])

const publishForm = reactive({
  title: '',
  description: '',
  deadline: ''
})

const publishRules = {
  title: [{ required: true, message: '请输入任务标题', trigger: 'blur' }]
}

const formatTime = (t) => t ? dayjs(t).format('YYYY-MM-DD HH:mm') : '-'
const taskStatusText = (s) => ({ 0: '待接取', 1: '已接取', 2: '待确认', 3: '已完成', 4: '已取消' }[s])
const taskStatusType = (s) => ({ 0: 'success', 1: 'warning', 2: 'primary', 3: 'info', 4: 'danger' }[s])

const loadData = async () => {
  try {
    const res = await housework.taskList()
    availableTasks.value = res.data
  } catch {}

  if (userStore.isChild) {
    try {
      const res = await housework.taskMy()
      myTasks.value = res.data
    } catch {}
  }

  if (userStore.isParent) {
    try {
      const res = await housework.taskManage()
      allTasks.value = res.data
    } catch {}
  }
}

const handleAccept = async (task) => {
  await ElMessageBox.confirm(`确定接取任务"${task.title}"吗？`, '提示', { type: 'info' })
  await housework.taskAccept(task.id)
  ElMessage.success('接取成功')
  loadData()
}

const handleDone = async (task) => {
  await ElMessageBox.confirm(`确定标记任务"${task.title}"为已完成吗？`, '提示', { type: 'info' })
  await housework.taskDone(task.id)
  ElMessage.success('已标记完成，等待确认')
  loadData()
}

const handleConfirm = async (task) => {
  await ElMessageBox.confirm(`确认任务"${task.title}"已完成吗？`, '确认', { type: 'success' })
  await housework.taskConfirm(task.id)
  ElMessage.success('已确认完成')
  loadData()
}

const handleCancel = async (task) => {
  await ElMessageBox.confirm(`确定取消任务"${task.title}"吗？`, '警告', { type: 'warning' })
  await housework.taskCancel(task.id)
  ElMessage.success('任务已取消')
  loadData()
}

const handlePublish = async () => {
  await publishFormRef.value.validate()
  publishLoading.value = true
  try {
    await housework.taskPublish(publishForm)
    ElMessage.success('任务发布成功')
    showPublish.value = false
    Object.assign(publishForm, { title: '', description: '', deadline: '' })
    loadData()
  } finally {
    publishLoading.value = false
  }
}

onMounted(() => {
  loadData()
})
</script>

<style scoped lang="scss">
.task-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 16px;
}

.task-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  padding: 20px;
  transition: box-shadow 0.2s;

  &:hover { box-shadow: var(--shadow-2); }
  &.task-accepted { border-color: var(--accent-warm); background: var(--accent-soft); }

  .task-card-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: 8px;

    h3 { font-size: 16px; margin: 0; }
  }

  .task-desc {
    color: var(--text-2);
    font-size: 13px;
    margin-bottom: 12px;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .task-meta {
    display: flex;
    gap: 16px;
    margin-bottom: 8px;
    font-size: 13px;

    .task-reward { color: var(--accent-warm); font-weight: 600; display: flex; align-items: center; gap: 4px; }
    .task-deadline { color: var(--text-3); }
  }

  .task-footer {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    color: var(--text-3);
    margin-bottom: 12px;
  }

  .task-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
}

@media (max-width: 768px) {
  .task-grid { grid-template-columns: 1fr; }
  .task-card { padding: 14px; }
  .task-meta { flex-wrap: wrap; gap: 8px; }
  .task-footer { flex-direction: column; gap: 4px; }
}
</style>
