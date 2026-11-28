<template>
  <div class="register-page">
    <div class="register-card">
      <div class="register-header">
        <el-icon size="40" color="var(--family-primary)"><HomeFilled /></el-icon>
        <h1>注册账号</h1>
        <p>加入吾家 · FamilyHub</p>
      </div>
      <el-form ref="formRef" :model="form" :rules="rules" label-width="0" size="large">
        <el-form-item prop="username">
          <el-input v-model="form.username" placeholder="姓名" prefix-icon="User" />
        </el-form-item>
        <el-form-item prop="phone">
          <el-input v-model="form.phone" placeholder="手机号" prefix-icon="Phone" />
        </el-form-item>
        <el-form-item prop="password">
          <el-input v-model="form.password" type="password" placeholder="设置登录密码" prefix-icon="Lock" show-password />
        </el-form-item>
        <el-form-item prop="confirmPassword">
          <el-input v-model="form.confirmPassword" type="password" placeholder="确认密码" prefix-icon="Lock" show-password />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="loading" style="width: 100%" @click="handleRegister">注 册</el-button>
        </el-form-item>
      </el-form>
      <div class="register-footer">
        已有账号？<router-link to="/login">去登录</router-link>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { ElMessage } from 'element-plus'

const router = useRouter()
const userStore = useUserStore()
const formRef = ref()
const loading = ref(false)

const form = reactive({
  username: '',
  phone: '',
  password: '',
  confirmPassword: ''
})

const validateConfirm = (rule, value, callback) => {
  if (value !== form.password) {
    callback(new Error('两次输入的密码不一致'))
  } else {
    callback()
  }
}

const rules = {
  username: [{ required: true, message: '请输入姓名', trigger: 'blur' }],
  phone: [
    { required: true, message: '请输入手机号', trigger: 'blur' },
    { pattern: /^1[3-9]\d{9}$/, message: '请输入正确的手机号', trigger: 'blur' }
  ],
  password: [
    { required: true, message: '请设置密码', trigger: 'blur' },
    { min: 6, message: '密码至少6位', trigger: 'blur' }
  ],
  confirmPassword: [
    { required: true, message: '请确认密码', trigger: 'blur' },
    { validator: validateConfirm, trigger: 'blur' }
  ]
}

const handleRegister = async () => {
  await formRef.value.validate()
  loading.value = true
  try {
    await userStore.register({
      username: form.username,
      phone: form.phone,
      password: form.password
    })
    ElMessage.success('注册成功，欢迎使用！')
    router.push('/')
  } catch (e) {
    // handled by interceptor
  } finally {
    loading.value = false
  }
}
</script>

<style scoped lang="scss">
.register-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(1100px 560px at 82% -8%, var(--primary-soft), transparent 62%),
    radial-gradient(900px 520px at -8% 108%, var(--accent-soft), transparent 58%),
    var(--bg-page);
  padding: 20px;
}

.register-card {
  width: 400px;
  max-width: 100%;
  background: var(--bg-elevated);
  border-radius: var(--radius-lg);
  padding: 40px 32px;
  box-shadow: var(--shadow-3);

  .register-header {
    text-align: center;
    margin-bottom: 32px;

    h1 {
      font-size: 24px;
      color: var(--text-1);
      margin: 12px 0 4px;
    }

    p {
      color: var(--text-3);
      font-size: 14px;
    }
  }

  .register-footer {
    text-align: center;
    margin-top: 16px;
    font-size: 14px;
    color: var(--text-3);

    a {
      color: var(--family-primary);
    }
  }
}

@media (max-width: 768px) {
  .register-page { padding: 12px; }
  .register-card {
    padding: 30px 20px;
    width: 100%;
    .register-header { margin-bottom: 24px; h1 { font-size: 20px; } }
  }
}
</style>
