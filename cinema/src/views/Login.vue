<script setup>
// 与「吾家」主站同款的登录页：历史账号下拉（头像/昵称/已记密码）、记住密码、默认带出上次账号。
// 历史账号只存本机浏览器 localStorage（accountBook.js 与主站同一套实现），服务端账号本来就是同一个库。
import { ref, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, setToken, setUser } from '../api'
import { toast } from '../utils/toast'
import {
  loadAccounts, saveAccount, removeAccount, clearAccounts, deobfPassword
} from '../utils/accountBook'

const route = useRoute()
const router = useRouter()
const loading = ref(false)
const err = ref('')

const phone = ref('')
const password = ref('')
const showPwd = ref(false)
const remember = ref(false)
const accounts = ref([])
const dropOpen = ref(false)
const activeIdx = ref(-1) // 键盘上下键选择

const refresh = () => { accounts.value = loadAccounts() }

const filtered = (kw) => {
  const k = (kw || '').trim().toLowerCase()
  return accounts.value
    .filter(a => !k || a.phone.toLowerCase().includes(k) || (a.username || '').toLowerCase().includes(k))
}

// 输入/聚焦时展示历史账号下拉
const onInput = () => { dropOpen.value = true; activeIdx.value = -1 }
const onFocus = () => { if (accounts.value.length) { dropOpen.value = true; activeIdx.value = -1 } }
const onBlur = () => { setTimeout(() => { dropOpen.value = false }, 150) }

const pick = (a) => {
  phone.value = a.phone
  const pwd = deobfPassword(a.pwd)
  if (pwd) {
    password.value = pwd
    remember.value = true
  } else {
    password.value = ''
    remember.value = false
  }
  dropOpen.value = false
}

const onRemoveAccount = (p) => {
  removeAccount(p)
  refresh()
  if (phone.value === p) { password.value = ''; remember.value = false }
  toast('已从历史账号中移除')
}

const onClearAccounts = () => {
  if (!window.confirm('将清除本机保存的所有历史账号和已记住的密码，确定吗？')) return
  clearAccounts()
  refresh()
  toast('已清除')
}

const submit = async () => {
  if (!phone.value.trim() || !password.value) { err.value = '请填写账号和密码'; return }
  loading.value = true
  err.value = ''
  try {
    const data = await api('/auth/login', {
      method: 'POST',
      body: { phone: phone.value.trim(), password: password.value }
    })
    setToken(data.token)
    setUser(data.user)
    // 无论是否记住密码，都记下账号本身，方便下次下拉选择（与吾家登录页一致）
    saveAccount({
      phone: phone.value.trim(),
      username: data.user?.username,
      avatar: data.user?.avatar,
      pwd: remember.value ? password.value : ''
    })
    refresh()
    toast('登录成功')
    router.replace(route.query.redirect || '/')
  } catch (e) {
    err.value = e.message
  } finally {
    loading.value = false
  }
}

// 下拉框开着时支持 ↑↓ 选择 + 回车登录
const onKeydown = (e) => {
  if (!dropOpen.value) return
  const list = filtered(phone.value)
  if (!list.length) return
  if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx.value = (activeIdx.value + 1) % list.length }
  else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx.value = (activeIdx.value - 1 + list.length) % list.length }
  else if (e.key === 'Enter' && activeIdx.value >= 0) { e.preventDefault(); pick(list[activeIdx.value]) }
  else if (e.key === 'Escape') { dropOpen.value = false }
}

const fmtPhone = (p) => (String(p).length >= 7 ? String(p).slice(0, 3) + '····' + String(p).slice(-4) : p)

onMounted(() => {
  refresh()
  // 默认带出最近登录过的账号，记住过密码就一并填好
  const last = accounts.value[0]
  if (last) pick({ ...last })
})
onBeforeUnmount(() => { dropOpen.value = false })
</script>

<template>
  <div class="login-page">
    <form class="login-card" @submit.prevent="submit">
      <div class="login-header">
        <svg class="brand-ic" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="#FB7299" />
          <path d="M13 10l10 6-10 6z" fill="#fff" />
        </svg>
        <h1>吾家影院</h1>
        <p>家庭内网影院 · 与吾家同账号</p>
      </div>

      <!-- 历史账号下拉 -->
      <div class="acct-wrap">
        <input
          v-model="phone" type="text" autocomplete="username"
          placeholder="手机号 / 吾家登录账号"
          @input="onInput" @focus="onFocus" @blur="onBlur" @keydown="onKeydown"
        />
        <div v-if="dropOpen && filtered(phone).length" class="acct-drop">
          <div
            v-for="(a, i) in filtered(phone)" :key="a.phone"
            class="acct-item" :class="{ on: i === activeIdx }"
            @mousedown.prevent="pick(a)"
          >
            <span class="acct-avatar">
              <img v-if="a.avatar" :src="a.avatar" alt="" referrerpolicy="no-referrer" />
              <template v-else>{{ (a.username || a.phone).slice(0, 1) }}</template>
            </span>
            <span class="acct-text">
              <b>{{ a.username || a.phone }}</b>
              <i>{{ fmtPhone(a.phone) }}</i>
            </span>
            <span v-if="a.pwd" class="acct-tag">已记密码</span>
            <button class="acct-del" type="button" aria-label="删除该历史账号" @mousedown.prevent.stop="onRemoveAccount(a.phone)">✕</button>
          </div>
        </div>
      </div>

      <div class="pwd-wrap">
        <input
          v-model="password" :type="showPwd ? 'text' : 'password'"
          autocomplete="current-password" placeholder="登录密码"
          @keyup.enter="submit"
        />
        <button class="pwd-eye" type="button" :aria-label="showPwd ? '隐藏密码' : '显示密码'" @click="showPwd = !showPwd">
          <svg v-if="!showPwd" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></svg>
          <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.5-7 10-7c2.1 0 3.9.7 5.4 1.7M22 12s-3.5 7-10 7c-2.1 0-3.9-.7-5.4-1.7" /><path d="M4 20L20 4" /></svg>
        </button>
      </div>

      <div class="login-extra">
        <label class="remember"><input v-model="remember" type="checkbox" />记住密码</label>
        <button v-if="accounts.length" class="clear-btn" type="button" @click="onClearAccounts">
          清除历史账号（{{ accounts.length }}）
        </button>
      </div>

      <p v-if="err" class="err">{{ err }}</p>
      <button class="btn-primary" type="submit" :disabled="loading">
        {{ loading ? '登录中…' : '登 录' }}
      </button>

      <p class="local-tip">历史账号与密码只保存在这台设备的浏览器里，公共设备请勿勾选记住密码</p>
      <div class="login-footer">
        <router-link to="/register">注册账号</router-link>
        <span class="foot-dim">片单同步 · 全家共享</span>
      </div>
    </form>
  </div>
</template>

<style scoped>
.login-page {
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
.login-card {
  width: 400px;
  max-width: 100%;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 48px 40px;
  box-shadow: var(--shadow-3);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.login-header { text-align: center; margin-bottom: 18px; }
.brand-ic { width: 44px; height: 44px; border-radius: 10px; }
.login-header h1 { margin: 10px 0 4px; font-size: 24px; letter-spacing: 2px; }
.login-header p { margin: 0; color: var(--text-3); font-size: 14px; }

.acct-wrap { position: relative; }
.login-card input[type="text"], .acct-wrap > input, .pwd-wrap > input {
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
.login-card input:focus { outline: none; border-color: var(--primary); }

.acct-drop {
  position: absolute;
  left: 0;
  right: 0;
  top: 48px;
  z-index: 30;
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: var(--shadow-2);
  overflow: hidden;
  max-height: 264px;
  overflow-y: auto;
}
.acct-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  cursor: pointer;
}
.acct-item:hover, .acct-item.on { background: var(--bg-subtle); }
.acct-avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--primary-fill);
  color: var(--on-primary);
  display: grid;
  place-items: center;
  font-size: 13px;
  font-weight: 700;
  flex: none;
  overflow: hidden;
}
.acct-avatar img { width: 100%; height: 100%; object-fit: cover; }
.acct-text { display: flex; flex-direction: column; line-height: 1.3; min-width: 0; flex: 1; }
.acct-text b { font-size: 13px; font-weight: 600; color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acct-text i { font-style: normal; font-size: 12px; color: var(--text-3); }
.acct-tag {
  flex: none;
  font-size: 11px;
  color: var(--success);
  background: rgba(2, 179, 64, 0.12);
  border-radius: 999px;
  padding: 1px 8px;
}
.acct-del {
  flex: none;
  width: 24px;
  height: 24px;
  border: none;
  background: transparent;
  color: var(--text-3);
  border-radius: 6px;
  font-size: 13px;
}
.acct-del:hover { color: var(--danger); background: var(--bg-subtle); }

.pwd-wrap { position: relative; }
.pwd-wrap > input { padding-right: 42px; }
.pwd-eye {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  color: var(--text-3);
  border-radius: 8px;
  display: grid;
  place-items: center;
}
.pwd-eye:hover { color: var(--primary); }

.login-extra { display: flex; align-items: center; justify-content: space-between; margin-top: -4px; }
.remember { display: flex; align-items: center; gap: 6px; color: var(--text-2); font-size: 13px; user-select: none; }
.remember input { accent-color: var(--primary-fill); }
.clear-btn {
  border: none;
  background: transparent;
  color: var(--text-3);
  font-size: 13px;
}
.clear-btn:hover { color: var(--danger); }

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

.local-tip { margin: 2px 0 0; font-size: 12px; color: var(--text-3); text-align: center; line-height: 1.5; }
.login-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
  font-size: 14px;
}
.login-footer a { color: var(--primary); font-weight: 600; }
.foot-dim { color: var(--text-3); font-size: 12px; }

@media (max-width: 768px) {
  .login-page { padding: 12px; }
  .login-card { padding: 32px 20px; }
  .login-header h1 { font-size: 20px; }
}
</style>
