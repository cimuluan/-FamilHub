<template>
  <div class="page-container">
    <div class="page-header">
      <h2>购买征集大厅</h2>
      <el-button type="primary" @click="showDialog = true">
        <el-icon><Plus /></el-icon> 提交申请
      </el-button>
    </div>

    <div v-loading="loading">
      <el-table :data="list" stripe>
        <el-table-column prop="goods_name" label="物品名称" min-width="150" />
        <el-table-column prop="category" label="分类" width="100" />
        <el-table-column prop="price" label="总价" width="100">
          <template #default="{ row }">¥{{ Number(row.price).toFixed(2) }}</template>
        </el-table-column>
        <el-table-column prop="quantity" label="数量" width="70" />
        <el-table-column prop="applicant_name" label="申请人" width="100" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="create_time" label="申请时间" width="170">
          <template #default="{ row }">{{ formatTime(row.create_time) }}</template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && list.length === 0" description="暂无征集申请" />
    </div>

    <div class="pagination" v-if="total > 0">
      <el-pagination v-model:current-page="page" :page-size="pageSize" :total="total" layout="prev, pager, next" @current-change="loadData" />
    </div>

    <!-- Apply Dialog -->
    <el-dialog v-model="showDialog" title="提交采购申请" width="500">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="100px">
        <el-form-item label="物品名称" prop="goods_name">
          <el-input v-model="form.goods_name" placeholder="请输入物品名称" />
        </el-form-item>
        <el-form-item label="物品分类">
          <el-select v-model="form.category" placeholder="选择分类" style="width: 100%">
            <el-option label="日用品" value="日用品" />
            <el-option label="食品" value="食品" />
            <el-option label="文具" value="文具" />
            <el-option label="电子产品" value="电子产品" />
            <el-option label="服饰" value="服饰" />
            <el-option label="其他" value="其他" />
          </el-select>
        </el-form-item>
        <el-form-item label="预估价格" prop="price">
          <el-input-number v-model="form.price" :min="0" :precision="2" style="width: 100%" />
        </el-form-item>
        <el-form-item label="数量" prop="quantity">
          <el-input-number v-model="form.quantity" :min="1" :max="999" style="width: 100%" />
        </el-form-item>
        <el-form-item label="购买理由">
          <el-input v-model="form.reason" type="textarea" :rows="3" />
        </el-form-item>
        <el-form-item label="购买链接">
          <el-input v-model="form.link" placeholder="可选" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showDialog = false">取消</el-button>
        <el-button type="primary" :loading="submitLoading" @click="handleSubmit">提交申请</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { useUserStore } from '@/stores/user'
import { useRealtime } from '@/composables/useRealtime'
import { purchase } from '@/api'
import { ElMessage } from 'element-plus'
import dayjs from 'dayjs'

const userStore = useUserStore()
const { onEvent } = useRealtime()

const list = ref([])
const loading = ref(false)
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const showDialog = ref(false)
const submitLoading = ref(false)
const formRef = ref()

const form = reactive({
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
    const res = await purchase.hallList({ page: page.value, pageSize: pageSize.value })
    list.value = res.data.list
    total.value = res.data.total
  } finally {
    loading.value = false
  }
}

const handleSubmit = async () => {
  await formRef.value.validate()
  submitLoading.value = true
  try {
    await purchase.create(form)
    ElMessage.success('申请提交成功')
    showDialog.value = false
    Object.assign(form, { goods_name: '', category: '', price: 0, quantity: 1, reason: '', link: '' })
    loadData()
  } finally {
    submitLoading.value = false
  }
}

onMounted(() => {
  loadData()
  onEvent('purchase', () => loadData())
})
</script>

<style scoped>
.form-tip { font-size: 12px; color: var(--text-3); }
.pagination { display: flex; justify-content: center; margin-top: 20px; }
</style>
