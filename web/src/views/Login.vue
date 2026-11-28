<template>
  <div class="login-page">
    <div class="login-card">
      <div class="login-header">
        <el-icon size="40" color="var(--family-primary)"><HomeFilled /></el-icon>
        <h1>吾家 · FamilyHub</h1>
        <p>家庭内网协作平台</p>
      </div>
      <el-form ref="formRef" :model="form" :rules="rules" label-width="0" size="large">
        <el-form-item prop="phone">
          <el-autocomplete
            v-model="form.phone"
            :fetch-suggestions="queryAccounts"
            :trigger-on-focus="true"
            placeholder="手机号 / admin"
            clearable
            style="width: 100%"
            @select="onSelectAccount"
          >
            <template #prefix>
              <el-icon><User /></el-icon>
            </template>
            <template #default="{ item }">
              <div class="acct-item">
                <el-avatar v-if="item.avatar" :size="26" :src="item.avatar" />
                <el-avatar v-else :size="26" class="acct-avatar">{{ (item.username || item.value).slice(0, 1) }}</el-avatar>
                <div class="acct-text">
                  <span class="acct-name">{{ item.username || item.value }}</span>
                  <span class="acct-phone">{{ item.value }}</span>
                </div>
                <el-tag v-if="item.pwd" size="small" type="success" round>已记密码</el-tag>
                <span class="acct-del" @click.stop="onRemoveAccount(item.value)">
                  <el-icon><Close /></el-icon>
                </span>
              </div>
            </template>
          </el-autocomplete>
        </el-form-item>
        <el-form-item prop="password">
          <el-input v-model="form.password" type="password" placeholder="登录密码" prefix-icon="Lock" show-password @keyup.enter="handleLogin" />
        </el-form-item>
        <div class="login-extra">
          <el-checkbox v-model="remember">记住密码</el-checkbox>
          <el-link v-if="accounts.length" type="info" :underline="false" @click="onClearAccounts">
            清除历史账号（{{ accounts.length }}）
          </el-link>
        </div>
        <el-form-item>
          <el-button type="primary" :loading="loading" style="width: 100%" @click="handleLogin">登 录</el-button>
        </el-form-item>
      </el-form>
      <p class="local-tip">历史账号与密码只保存在这台设备的浏览器里，公共设备请勿勾选记住密码</p>
      <div class="login-footer">
        <router-link to="/policy/public">公开政策</router-link>
        <router-link to="/register">注册账号</router-link>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useUserStore } from '@/stores/user'
import { ElMessage, ElMessageBox } from 'element-plus'
import { User, Close } from '@element-plus/icons-vue'
import {
  loadAccounts, saveAccount, removeAccount, clearAccounts, deobfPassword
} from '@/utils/accountBook'

const router = useRouter()
const userStore = useUserStore()
const formRef = ref()
const loading = ref(false)
const remember = ref(false)
const accounts = ref([])

const form = reactive({
  phone: '',
  password: ''
})

const rules = {
  phone: [{ required: true, message: '请输入手机号', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }]
}

const refresh = () => { accounts.value = loadAccounts() }

// 输入时过滤历史账号；trigger-on-focus 时 queryString 为空 → 全量展示
const queryAccounts = (queryString, cb) => {
  const kw = (queryString || '').trim().toLowerCase()
  const list = accounts.value
    .filter(a => !kw || a.phone.toLowerCase().includes(kw) || (a.username || '').toLowerCase().includes(kw))
    .map(a => ({ value: a.phone, username: a.username, avatar: a.avatar, pwd: a.pwd }))
  cb(list)
}

// 选中历史账号：记住过密码就一并回填
const onSelectAccount = (item) => {
  if (!item) return
  form.phone = item.value
  const pwd = deobfPassword(item.pwd)
  if (pwd) {
    form.password = pwd
    remember.value = true
  } else {
    form.password = ''
    remember.value = false
  }
}

const onRemoveAccount = (phone) => {
  removeAccount(phone)
  refresh()
  if (form.phone === phone) {
    form.password = ''
    remember.value = false
  }
  ElMessage.success('已从历史账号中移除')
}

const onClearAccounts = async () => {
  try {
    await ElMessageBox.confirm('将清除本机保存的所有历史账号和已记住的密码，确定吗？', '清除历史账号', {
      type: 'warning',
      confirmButtonText: '清除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  clearAccounts()
  refresh()
  ElMessage.success('已清除')
}

const handleLogin = async () => {
  await formRef.value.validate()
  loading.value = true
  try {
    const res = await userStore.login(form)
    // 无论是否记住密码，都记下账号本身，方便下次下拉选择
    saveAccount({
      phone: form.phone,
      username: res?.data?.user?.username,
      avatar: res?.data?.user?.avatar,
      pwd: remember.value ? form.password : ''
    })
    refresh()
    ElMessage.success('登录成功')
    router.push('/')
  } catch (e) {
    // error handled by interceptor
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  refresh()
  // 默认带出最近登录过的账号，记住过密码就一并填好
  const last = accounts.value[0]
  if (last) onSelectAccount({ ...last, value: last.phone })
})
</script>

<style scoped lang="scss">
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  /* 宣纸底 + 青黛/柿赭的轻晕染，不用高饱和渐变 */
  background:
    radial-gradient(1100px 560px at 82% -8%, var(--primary-soft), transparent 62%),
    radial-gradient(900px 520px at -8% 108%, var(--accent-soft), transparent 58%),
    var(--bg-page);
}

.login-card {
  width: 400px;
  max-width: 100%;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 48px 40px;
  box-shadow: var(--shadow-3);

  .login-header {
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

  .login-footer {
    display: flex;
    justify-content: space-between;
    margin-top: 16px;

    a {
      font-size: 14px;
      color: var(--family-primary);
    }
  }

  .login-tip {
    margin-top: 20px;
    padding: 12px;
    background: var(--bg-page);
    border-radius: var(--radius-sm);
    text-align: center;

    p {
      font-size: 12px;
      color: var(--text-3);
    }
  }
}

.login-extra {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: -8px 0 12px;
}

.local-tip {
  margin: 0 0 4px;
  font-size: 12px;
  color: var(--text-3);
  text-align: center;
  line-height: 1.5;
}

// 历史账号下拉项
.acct-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 0;
  width: 100%;
}

.acct-avatar {
  background: var(--family-primary);
  font-size: 12px;
  flex-shrink: 0;
}

.acct-text {
  display: flex;
  flex-direction: column;
  line-height: 1.3;
  min-width: 0;
  flex: 1;
}

.acct-name {
  font-size: 13px;
  color: var(--text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acct-phone {
  font-size: 12px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acct-del {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  color: var(--text-3);
  padding: 4px;

  &:hover {
    color: var(--danger);
  }
}

@media (max-width: 768px) {
  .login-page { padding: 12px; }
  .login-card {
    padding: 32px 20px;
    width: 100%;
    .login-header { margin-bottom: 24px; h1 { font-size: 20px; } }
  }
}
</style>
