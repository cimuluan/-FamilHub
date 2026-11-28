<template>
  <div class="page-container">
    <div class="page-header">
      <h2>采购管理</h2>
    </div>

    <div class="card-box" style="padding: 16px 24px; margin-bottom: 16px;">
      <el-row :gutter="16">
        <el-col :span="6">
          <el-input v-model="keyword" placeholder="搜索物品名称" clearable @input="handleSearch" />
        </el-col>
        <el-col :span="6">
          <el-select v-model="statusFilter" placeholder="筛选状态" clearable @change="loadData">
            <el-option label="待审核" :value="0" />
            <el-option label="已批准" :value="1" />
            <el-option label="已拒绝" :value="2" />
            <el-option label="已购买" :value="3" />
            <el-option label="已取消" :value="4" />
          </el-select>
        </el-col>
      </el-row>
    </div>

    <div v-loading="loading">
      <el-table :data="list" stripe>
        <el-table-column prop="goods_name" label="物品名称" min-width="150" />
        <el-table-column prop="category" label="分类" width="100" />
        <el-table-column prop="price" label="总价" width="100">
          <template #default="{ row }">¥{{ Number(row.price).toFixed(2) }}</template>
        </el-table-column>
        <el-table-column prop="quantity" label="数量" width="70" />
        <el-table-column prop="applicant_name" label="申请人" width="90" />
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="audit_remark" label="审核备注" min-width="120" show-overflow-tooltip />
        <el-table-column prop="create_time" label="申请时间" width="160">
          <template #default="{ row }">{{ formatTime(row.create_time) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <template v-if="row.status === 0">
              <el-button text type="success" @click="handleAudit(row, 1)">批准</el-button>
              <el-button text type="danger" @click="handleAudit(row, 2)">拒绝</el-button>
            </template>
            <el-button v-if="row.status === 1" text type="primary" @click="handlePurchased(row)">已购买</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && list.length === 0" description="暂无申请" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>

    <!-- Audit Dialog -->
    <el-dialog v-model="auditDialog" title="审核申请" width="450">
      <el-form label-width="80px">
        <el-form-item label="物品">
          <span>{{ currentRow?.goods_name }}</span>
        </el-form-item>
        <el-form-item label="总价">
          <span>¥{{ currentRow ? Number(currentRow.price).toFixed(2) : '' }}</span>
        </el-form-item>
        <el-form-item label="数量">
          <span>{{ currentRow?.quantity || 1 }}</span>
        </el-form-item>
        <el-form-item label="理由">
          <span>{{ currentRow?.reason }}</span>
        </el-form-item>
        <el-form-item label="审核备注">
          <el-input v-model="auditRemark" type="textarea" :rows="2" placeholder="审核说明（可选）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="auditDialog = false">取消</el-button>
        <el-button v-if="auditStatus === 1" type="success" @click="confirmAudit">确认批准</el-button>
        <el-button v-if="auditStatus === 2" type="danger" @click="confirmAudit">确认拒绝</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { purchase } from '@/api'
import { ElMessage } from 'element-plus'
import dayjs from 'dayjs'

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const keyword = ref('')
const statusFilter = ref('')

const auditDialog = ref(false)
const currentRow = ref(null)
const auditStatus = ref(1)
const auditRemark = ref('')

const statusText = (s) => ({ 0: '待审核', 1: '已批准', 2: '已拒绝', 3: '已购买', 4: '已取消' }[s])
const statusType = (s) => ({ 0: 'warning', 1: 'success', 2: 'danger', 3: 'info', 4: 'info' }[s])
const formatTime = (t) => dayjs(t).format('YYYY-MM-DD HH:mm')

const loadData = async () => {
  loading.value = true
  try {
    const res = await purchase.list({ page: page.value, pageSize: pageSize.value, status: statusFilter.value, keyword: keyword.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

let searchTimer
const handleSearch = () => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { page.value = 1; loadData() }, 300)
}

const handleAudit = (row, status) => {
  currentRow.value = row
  auditStatus.value = status
  auditRemark.value = ''
  auditDialog.value = true
}

const confirmAudit = async () => {
  await purchase.audit(currentRow.value.id, { status: auditStatus.value, audit_remark: auditRemark.value })
  ElMessage.success(auditStatus.value === 1 ? '已批准' : '已拒绝')
  auditDialog.value = false
  loadData()
}

const handlePurchased = async (row) => {
  await purchase.purchased(row.id)
  ElMessage.success('已标记为已购买')
  loadData()
}

onMounted(loadData)
</script>

<style scoped>
.pagination { display: flex; justify-content: center; margin-top: 20px; }
</style>
