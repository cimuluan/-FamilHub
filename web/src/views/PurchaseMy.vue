<template>
  <div class="page-container">
    <div class="page-header">
      <h2>我的采购申请</h2>
      <el-button type="primary" @click="router.push('/purchase/hall')">提交新申请</el-button>
    </div>

    <div v-loading="loading">
      <el-table :data="list" stripe>
        <el-table-column prop="goods_name" label="物品名称" min-width="150" />
        <el-table-column prop="category" label="分类" width="100" />
        <el-table-column prop="price" label="总价" width="100">
          <template #default="{ row }">¥{{ Number(row.price).toFixed(2) }}</template>
        </el-table-column>
        <el-table-column prop="quantity" label="数量" width="70" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="audit_remark" label="审核备注" min-width="150" show-overflow-tooltip />
        <el-table-column prop="create_time" label="申请时间" width="170">
          <template #default="{ row }">{{ formatTime(row.create_time) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="130" fixed="right">
          <template #default="{ row }">
            <el-button v-if="row.status === 0" text type="primary" @click="handleEdit(row)">编辑</el-button>
            <el-button v-if="row.status === 0" text type="danger" @click="handleCancel(row)">取消</el-button>
            <el-button v-if="row.status === 2 || row.status === 4" text type="danger" @click="handleDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && list.length === 0" description="暂无申请记录" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>

    <!-- Edit Dialog -->
    <el-dialog v-model="showEditDialog" title="编辑采购申请" width="500">
      <el-form ref="editFormRef" :model="editForm" :rules="rules" label-width="100px">
        <el-form-item label="物品名称" prop="goods_name">
          <el-input v-model="editForm.goods_name" placeholder="请输入物品名称" />
        </el-form-item>
        <el-form-item label="物品分类">
          <el-select v-model="editForm.category" placeholder="选择分类" style="width: 100%">
            <el-option label="日用品" value="日用品" />
            <el-option label="食品" value="食品" />
            <el-option label="文具" value="文具" />
            <el-option label="电子产品" value="电子产品" />
            <el-option label="服饰" value="服饰" />
            <el-option label="其他" value="其他" />
          </el-select>
        </el-form-item>
        <el-form-item label="预估价格" prop="price">
          <el-input-number v-model="editForm.price" :min="0" :precision="2" style="width: 100%" />
        </el-form-item>
        <el-form-item label="数量" prop="quantity">
          <el-input-number v-model="editForm.quantity" :min="1" :max="999" style="width: 100%" />
        </el-form-item>
        <el-form-item label="购买理由">
          <el-input v-model="editForm.reason" type="textarea" :rows="3" />
        </el-form-item>
        <el-form-item label="购买链接">
          <el-input v-model="editForm.link" placeholder="可选" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showEditDialog = false">取消</el-button>
        <el-button type="primary" :loading="editLoading" @click="handleUpdate">保存修改</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { purchase } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import dayjs from 'dayjs'

const router = useRouter()
const userStore = useUserStore()

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)

const showEditDialog = ref(false)
const editLoading = ref(false)
const editFormRef = ref()
const editingId = ref(null)

const editForm = reactive({
  goods_name: '',
  category: '',
  price: 0,
  quantity: 1,
  reason: '',
  link: ''
})

const rules = {
  goods_name: [{ required: true, message: '请输入物品名称', trigger: 'blur' }],
  price: [{ required: true, message: '请输入预估价格', trigger: 'blur' }]
}

const statusText = (s) => ({ 0: '待审核', 1: '已批准', 2: '已拒绝', 3: '已购买', 4: '已取消' }[s])
const statusType = (s) => ({ 0: 'warning', 1: 'success', 2: 'danger', 3: 'info', 4: 'info' }[s])
const formatTime = (t) => dayjs(t).format('YYYY-MM-DD HH:mm')

const loadData = async () => {
  loading.value = true
  try {
    const res = await purchase.myList({ page: page.value, pageSize: pageSize.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

const handleEdit = (row) => {
  editingId.value = row.id
  Object.assign(editForm, {
    goods_name: row.goods_name,
    category: row.category || '',
    price: Number(row.price) || 0,
    quantity: row.quantity || 1,
    reason: row.reason || '',
    link: row.link || ''
  })
  showEditDialog.value = true
}

const handleUpdate = async () => {
  await editFormRef.value.validate()
  editLoading.value = true
  try {
    await purchase.update(editingId.value, editForm)
    ElMessage.success('修改成功')
    showEditDialog.value = false
    loadData()
  } finally {
    editLoading.value = false
  }
}

const handleCancel = async (row) => {
  await ElMessageBox.confirm(`确定取消申请「${row.goods_name}」吗？`, '提示', { type: 'warning' })
  await purchase.cancel(row.id)
  ElMessage.success('已取消')
  loadData()
}

const handleDelete = async (row) => {
  await ElMessageBox.confirm(`确定删除申请「${row.goods_name}」吗？此操作不可恢复。`, '提示', { type: 'warning' })
  await purchase.delete(row.id)
  ElMessage.success('已删除')
  loadData()
}

onMounted(loadData)
</script>

<style scoped>
.form-tip { font-size: 12px; color: var(--text-3); }
.pagination { display: flex; justify-content: center; margin-top: 20px; }
</style>
