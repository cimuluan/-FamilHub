<script setup>
// 与「吾家」主站同款的注册页：同一套账号库，注册成功直接登录进影院。
// 新账号一律是普通成员（role=1）；视频审核等权限只能由超管在「吾家 → 用户管理」里授予，
// 注册流程不存在也无法自选审核角色。
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { api, setToken, setUser } from '../api'
import { toast } from '../utils/toast'
import { saveAccount } from '../utils/accountBook'

const router = useRouter()
const loading = ref(false)
const err = ref('')

const username = ref('')
const phone = ref('')
const password = ref('')
const confirmPassword = ref('')

const submit = async () => {
  err.value = ''
  if (!username.value.trim()) { err.value = '请输入姓名'; return }
  if (!/^1[3-9]\d{9}$/.test(phone.value.trim())) { err.value = '请输入正确的手机号'; return }
  if (password.value.length < 6) { err.value = '密码至少6位'; return }
  if (password.value !== confirmPassword.value) { err.value = '两次输入的密码不一致'; return }

  loading.value = true
  try {
    const data = await api('/auth/register', {
      method: 'POST',
      body: {
        username: username.value.trim(),
        phone: phone.value.trim(),
        password: password.value
      }
    })
    // 注册接口直接返回 token + user，注册即登录
    setToken(data.token)
    setUser(data.user)
    saveAccount({ phone: phone.value.trim(), username: data.user?.username, avatar: data.user?.avatar, pwd: '' })
    toast('注册成功，欢迎使用！')
    router.replace('/')
  } catch (e) {
    err.value = e.message
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="register-page">
    <form class="register-card" @submit.prevent="submit">
      <div class="register-header">
        <svg class="brand-ic" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="#FB7299" />
          <path d="M13 10l10 6-10 6z" fill="#fff" />
        </svg>
        <h1>注册账号</h1>
        <p>加入吾家影院 · 全家共享片库</p>
      </div>

      <input v-model="username" type="text" autocomplete="name" placeholder="姓名" @keyup.enter="submit" />
      <input v-model="phone" type="text" inputmode="numeric" autocomplete="tel" placeholder="手机号" @keyup.enter="submit" />
      <input v-model="password" type="password" autocomplete="new-password" placeholder="设置登录密码（至少6位）" @keyup.enter="submit" />
      <input v-model="confirmPassword" type="password" autocomplete="new-password" placeholder="确认密码" @keyup.enter="submit" />

      <p v-if="err" class="err">{{ err }}</p>
      <button class="btn-primary" type="submit" :disabled="loading">
        {{ loading ? '注册中…' : '注 册' }}
      </button>

      <p class="role-note">新注册的账号为普通账户：可以观看共享片库；投稿与「审核员」第二身份由超管在「吾家 → 用户管理 → 修改角色」里设置</p>
      <div class="register-footer">
        已有账号？<router-link to="/login">去登录</router-link>
      </div>
    </form>
  </div>
</template>

<style scoped>
.register-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  padding-top: calc(20px + env(safe-area-inset-top));
  background:
    radial-gradient(1100px 560px at 82% -8%, rgba(251, 114, 153, 0.14), transparent 62%),
    radial-gradient(900px 520px at -8% 108%, rgba(0, 161, 214, 0.12), transparent 58%),
    var(--bg-page);
}
.register-card {
  width: 400px;
  max-width: 100%;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 40px 36px;
  box-shadow: var(--shadow-3);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.register-header { text-align: center; margin-bottom: 14px; }
.brand-ic { width: 44px; height: 44px; border-radius: 10px; }
.register-header h1 { margin: 10px 0 4px; font-size: 24px; letter-spacing: 2px; }
.register-header p { margin: 0; color: var(--text-3); font-size: 14px; }

.register-card input {
  width: 100%;
  height: 44px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--text-1);
  padding: 0 14px;
  font-size: 15px;
  transition: border-color var(--dur-fast);
}
.register-card input:focus { outline: none; border-color: var(--primary); }

.err { margin: 0; color: var(--danger); font-size: 13px; text-align: center; }
.btn-primary {
  height: 46px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--primary-fill);
  color: var(--on-primary);
  font-size: 16px;
  letter-spacing: 6px;
  transition: background var(--dur-fast);
}
.btn-primary:hover { background: var(--primary-fill-hover); }
.btn-primary:disabled { opacity: 0.6; }

.role-note {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-3);
  text-align: center;
  line-height: 1.6;
}
.register-footer { text-align: center; font-size: 14px; color: var(--text-3); }
.register-footer a { color: var(--primary); font-weight: 600; }

@media (max-width: 768px) {
  .register-page { padding: 12px; }
  .register-card { padding: 30px 20px; }
  .register-header h1 { font-size: 20px; }
}
</style>
