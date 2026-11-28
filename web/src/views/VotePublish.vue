<template>
  <div class="page-container">
    <el-page-header @back="router.back()" style="margin-bottom: 20px" />

    <div class="card-box">
      <el-form ref="formRef" :model="form" :rules="rules" label-width="100px" size="large">
        <el-form-item label="投票标题" prop="title">
          <el-input v-model="form.title" placeholder="请输入投票标题" />
        </el-form-item>
        <el-form-item label="投票说明">
          <el-input v-model="form.description" type="textarea" :rows="3" />
        </el-form-item>
        <el-form-item label="关联政策">
          <el-select v-model="form.policy_id" placeholder="可选" clearable style="width: 100%">
            <el-option v-for="p in policies" :key="p.id" :label="p.title" :value="p.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="投票类型">
          <el-radio-group v-model="form.vote_type">
            <el-radio :value="1">单选</el-radio>
            <el-radio :value="2">多选</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="截止时间" prop="end_time">
          <el-date-picker v-model="form.end_time" type="datetime" placeholder="选择截止时间" style="width: 100%" value-format="YYYY-MM-DD HH:mm:ss" />
        </el-form-item>
        <el-form-item label="结果公开">
          <el-radio-group v-model="form.result_public">
            <el-radio :value="1">全部可见</el-radio>
            <el-radio :value="0">仅管理员可见</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="投票选项" prop="options">
          <div v-for="(opt, i) in form.options" :key="i" class="option-input">
            <el-input v-model="form.options[i]" :placeholder="'选项 ' + (i + 1)" />
            <el-button v-if="form.options.length > 2" text type="danger" @click="form.options.splice(i, 1)"><el-icon><Delete /></el-icon></el-button>
          </div>
          <el-button text type="primary" @click="form.options.push('')"><el-icon><Plus /></el-icon> 添加选项</el-button>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="loading" @click="handleSubmit">发起投票</el-button>
          <el-button @click="router.back()">取消</el-button>
        </el-form-item>
      </el-form>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { vote, policy } from '@/api'
import { ElMessage } from 'element-plus'

const router = useRouter()
const formRef = ref()
const loading = ref(false)
const policies = ref([])

const form = reactive({
  title: '', description: '', policy_id: null, vote_type: 1,
  end_time: '', result_public: 1, options: ['', '']
})

const rules = {
  title: [{ required: true, message: '请输入标题', trigger: 'blur' }],
  end_time: [{ required: true, message: '请选择截止时间', trigger: 'change' }]
}

const handleSubmit = async () => {
  await formRef.value.validate()
  const options = form.options.filter(o => o.trim())
  if (options.length < 2) {
    ElMessage.warning('至少需要2个选项')
    return
  }
  loading.value = true
  try {
    await vote.create({ ...form, options })
    ElMessage.success('投票创建成功')
    router.push('/vote')
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  const res = await policy.list({ pageSize: 100 })
  policies.value = res.data.list
})
</script>

<style scoped>
.option-input { display: flex; gap: 8px; margin-bottom: 8px; width: 100%; }
</style>
