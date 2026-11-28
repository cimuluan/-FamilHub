<template>
  <div class="page-container">
    <div class="page-header">
      <h2>任务管理</h2>
      <el-button type="primary" @click="showDialog = true"><el-icon><Plus /></el-icon> 发布任务</el-button>
    </div>

    <div class="card-box" style="padding: 16px 24px; margin-bottom: 16px;">
      <el-row :gutter="16">
        <el-col :span="6"><el-input v-model="keyword" placeholder="搜索任务标题" clearable @input="handleSearch" /></el-col>
        <el-col :span="6">
          <el-select v-model="statusFilter" placeholder="筛选状态" clearable @change="loadData">
            <el-option label="待领取" :value="0" />
            <el-option label="进行中" :value="1" />
            <el-option label="待审核" :value="2" />
            <el-option label="已完成" :value="3" />
            <el-option label="已驳回" :value="4" />
          </el-select>
        </el-col>
      </el-row>
    </div>

    <div v-loading="loading">
      <el-table :data="list" stripe>
        <el-table-column prop="title" label="任务标题" min-width="160" />
        <el-table-column label="类型" width="80">
          <template #default="{ row }">{{ row.type === 1 ? '一次性' : '日常' }}</template>
        </el-table-column>
        <el-table-column prop="publisher_name" label="发布人" width="90" />
        <el-table-column prop="receiver_name" label="领取人" width="90">
          <template #default="{ row }">{{ row.receiver_name || '-' }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }"><el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="finish_desc" label="完成说明" min-width="120" show-overflow-tooltip />
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button v-if="row.status === 2" text type="success" @click="handleAudit(row, 3)">通过</el-button>
            <el-button v-if="row.status === 2" text type="danger" @click="handleAudit(row, 4)">驳回</el-button>
            <el-button text @click="handleEdit(row)">编辑</el-button>
            <el-button text type="danger" @click="handleDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && list.length === 0" description="暂无任务" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>

    <!-- Create/Edit Dialog -->
    <el-dialog v-model="showDialog" :title="editId ? '编辑任务' : '发布任务'" width="550">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="100px">
        <el-form-item label="任务标题" prop="title">
          <el-input v-model="form.title" placeholder="请输入任务标题" />
        </el-form-item>
        <el-form-item label="任务描述">
          <el-input v-model="form.description" type="textarea" :rows="3" />
        </el-form-item>
        <el-form-item label="任务类型">
          <el-radio-group v-model="form.type">
            <el-radio :value="1">一次性</el-radio>
            <el-radio :value="2">日常重复</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="form.type === 2" label="重复周期">
          <el-select v-model="form.cycle" style="width: 100%">
            <el-option label="每日" value="daily" />
            <el-option label="每周" value="weekly" />
            <el-option label="每月" value="monthly" />
          </el-select>
        </el-form-item>
        <el-form-item label="截止时间">
          <el-date-picker v-model="form.deadline" type="datetime" placeholder="选择截止时间" style="width: 100%" value-format="YYYY-MM-DD HH:mm:ss" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showDialog = false">取消</el-button>
        <el-button type="primary" :loading="submitLoading" @click="handleSubmit">{{ editId ? '保存' : '发布' }}</el-button>
      </template>
    </el-dialog>

    <!-- Audit Dialog -->
    <el-dialog v-model="auditDialog" title="审核任务" width="450">
      <p><strong>任务：</strong>{{ currentRow?.title }}</p>
      <p><strong>完成说明：</strong>{{ currentRow?.finish_desc || '无' }}</p>
      <el-input v-model="auditRemark" type="textarea" :rows="2" placeholder="审核备注（可选）" style="margin-top: 12px" />
      <template #footer>
        <el-button @click="auditDialog = false">取消</el-button>
        <el-button :type="auditStatus === 3 ? 'success' : 'danger'" @click="confirmAudit">
          {{ auditStatus === 3 ? '确认通过' : '确认驳回' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { task } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import dayjs from 'dayjs'

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const keyword = ref('')
const statusFilter = ref('')

const showDialog = ref(false)
const submitLoading = ref(false)
const editId = ref(null)
const formRef = ref()

const form = reactive({ title: '', description: '', type: 1, cycle: '', deadline: '' })
const rules = {
  title: [{ required: true, message: '请输入任务标题', trigger: 'blur' }]
}

const auditDialog = ref(false)
const currentRow = ref(null)
const auditStatus = ref(3)
const auditRemark = ref('')

const statusText = (s) => ({ 0: '待领取', 1: '进行中', 2: '待审核', 3: '已完成', 4: '已驳回' }[s])
const statusType = (s) => ({ 0: 'info', 1: '', 2: 'warning', 3: 'success', 4: 'danger' }[s])

const loadData = async () => {
  loading.value = true
  try {
    const res = await task.manageList({ page: page.value, pageSize: pageSize.value, status: statusFilter.value, keyword: keyword.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

let searchTimer
const handleSearch = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { page.value = 1; loadData() }, 300) }

const handleEdit = (row) => {
  editId.value = row.id
  Object.assign(form, { title: row.title, description: row.description, type: row.type, cycle: row.cycle, deadline: row.deadline })
  showDialog.value = true
}

const handleSubmit = async () => {
  await formRef.value.validate()
  submitLoading.value = true
  try {
    if (editId.value) {
      await task.update(editId.value, form)
      ElMessage.success('修改成功')
    } else {
      await task.create(form)
      ElMessage.success('发布成功')
    }
    showDialog.value = false
    editId.value = null
    Object.assign(form, { title: '', description: '', type: 1, cycle: '', deadline: '' })
    loadData()
  } finally {
    submitLoading.value = false
  }
}

const handleDelete = async (row) => {
  await ElMessageBox.confirm(`确定删除任务「${row.title}」吗？`, '警告', { type: 'warning' })
  await task.delete(row.id)
  ElMessage.success('已删除')
  loadData()
}

const handleAudit = (row, status) => {
  currentRow.value = row
  auditStatus.value = status
  auditRemark.value = ''
  auditDialog.value = true
}

const confirmAudit = async () => {
  await task.audit(currentRow.value.id, { status: auditStatus.value, audit_remark: auditRemark.value })
  ElMessage.success(auditStatus.value === 3 ? '审核通过' : '已驳回')
  auditDialog.value = false
  loadData()
}

onMounted(loadData)
</script>

<style scoped>
.pagination { display: flex; justify-content: center; margin-top: 20px; }
</style>
