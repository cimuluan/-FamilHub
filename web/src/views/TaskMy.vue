<template>
  <div class="page-container">
    <div class="page-header">
      <h2>我的任务</h2>
      <el-radio-group v-model="statusFilter" @change="loadData">
        <el-radio-button value="">全部</el-radio-button>
        <el-radio-button :value="1">进行中</el-radio-button>
        <el-radio-button :value="2">待审核</el-radio-button>
        <el-radio-button :value="3">已完成</el-radio-button>
        <el-radio-button :value="4">已驳回</el-radio-button>
      </el-radio-group>
    </div>

    <div v-loading="loading">
      <el-table :data="list" stripe>
        <el-table-column prop="title" label="任务标题" min-width="180" />
        <el-table-column prop="publisher_name" label="发布人" width="100" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="deadline" label="截止时间" width="160">
          <template #default="{ row }">{{ row.deadline ? formatTime(row.deadline) : '-' }}</template>
        </el-table-column>
        <el-table-column prop="audit_remark" label="审核备注" min-width="120" show-overflow-tooltip />
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button v-if="row.status === 1" text type="primary" @click="handleSubmit(row)">提交完成</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && list.length === 0" description="暂无任务" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>

    <el-dialog v-model="submitDialog" title="提交任务完成报告" width="500">
      <el-form label-width="80px">
        <el-form-item label="任务">{{ currentRow?.title }}</el-form-item>
        <el-form-item label="完成说明">
          <el-input v-model="finishDesc" type="textarea" :rows="4" placeholder="请描述完成情况" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="submitDialog = false">取消</el-button>
        <el-button type="primary" @click="confirmSubmit">确认提交</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { task } from '@/api'
import { ElMessage } from 'element-plus'
import dayjs from 'dayjs'

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const statusFilter = ref('')

const submitDialog = ref(false)
const currentRow = ref(null)
const finishDesc = ref('')

const statusText = (s) => ({ 0: '待领取', 1: '进行中', 2: '待审核', 3: '已完成', 4: '已驳回' }[s])
const statusType = (s) => ({ 0: 'info', 1: '', 2: 'warning', 3: 'success', 4: 'danger' }[s])
const formatTime = (t) => dayjs(t).format('YYYY-MM-DD HH:mm')

const loadData = async () => {
  loading.value = true
  try {
    const res = await task.myList({ page: page.value, pageSize: pageSize.value, status: statusFilter.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

const handleSubmit = (row) => {
  currentRow.value = row
  finishDesc.value = ''
  submitDialog.value = true
}

const confirmSubmit = async () => {
  await task.submit(currentRow.value.id, { finish_desc: finishDesc.value })
  ElMessage.success('提交成功，等待审核')
  submitDialog.value = false
  loadData()
}

onMounted(loadData)
</script>

<style scoped>
.pagination { display: flex; justify-content: center; margin-top: 20px; }

@media (max-width: 768px) {
  .page-header {
    .el-radio-group { display: flex; flex-wrap: wrap; gap: 4px; .el-radio-button { margin-bottom: 4px; } }
  }
}
</style>
