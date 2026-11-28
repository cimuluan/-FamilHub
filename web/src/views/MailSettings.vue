<template>
  <div class="page-container">
    <div class="page-header">
      <h2>邮箱管理</h2>
      <el-tag type="info" size="small">仅超管可见</el-tag>
    </div>

    <div class="card-box">
      <h3 style="margin-bottom: 16px">SMTP 发信配置</h3>
      <el-alert
        v-if="settings.key_missing"
        title="MAIL_SECRET 未配置或不足 32 字节，邮箱功能暂不可用；公告发布不受影响"
        type="warning" :closable="false" show-icon style="margin-bottom: 16px"
      />
      <el-form :model="form" label-width="130px" style="max-width: 680px">
        <el-form-item label="启用邮件通知">
          <el-switch v-model="form.enabled" :active-value="1" :inactive-value="0" active-text="开启" inactive-text="关闭" />
          <span style="margin-left: 12px; color: var(--text-3); font-size: 13px">总开关关闭时，公告不会发邮件</span>
        </el-form-item>
        <el-form-item label="SMTP 服务器">
          <el-input v-model="form.host" placeholder="如 smtp.qq.com" />
        </el-form-item>
        <el-form-item label="端口">
          <el-input-number v-model="form.port" :min="1" :max="65535" :step="1" />
        </el-form-item>
        <el-form-item label="使用 SSL/TLS">
          <el-switch v-model="form.secure" :active-value="1" :inactive-value="0" />
          <span style="margin-left: 12px; color: var(--text-3); font-size: 13px">QQ 邮箱 465 端口开启；本地测试服务器关闭</span>
        </el-form-item>
        <el-form-item label="发信邮箱">
          <el-input v-model="form.user" placeholder="如 xxxx@qq.com" />
        </el-form-item>
        <el-form-item label="授权码">
          <el-input v-model="authCode" type="password" show-password :placeholder="settings.auth_code_set ? '已配置，留空表示不修改' : '请输入 SMTP 授权码'" />
        </el-form-item>
        <el-form-item label="发件人名称">
          <el-input v-model="form.from_name" />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="saving" @click="handleSaveConfig">保存配置</el-button>
        </el-form-item>
      </el-form>

      <el-divider />
      <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap">
        <el-input v-model="testTo" placeholder="测试收件邮箱" style="width: 260px" />
        <el-button :loading="testing" @click="handleTest">发送测试邮件</el-button>
        <span style="color: var(--text-3); font-size: 13px">留空则发到当前管理员绑定的邮箱</span>
      </div>
    </div>

    <div class="card-box">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
        <h3>成员邮箱绑定</h3>
        <el-button type="primary" :loading="bindingSaving" @click="handleSaveBindings">保存绑定</el-button>
      </div>
      <el-alert
        title="留空表示解绑；停用成员不会收到公告邮件。一个邮箱格式错误会导致整批保存失败。"
        type="info" :closable="false" show-icon style="margin-bottom: 16px"
      />
      <el-table :data="bindings" v-loading="bindingLoading" stripe>
        <el-table-column prop="username" label="姓名" width="120" />
        <el-table-column prop="phone" label="手机号" width="150" />
        <el-table-column label="角色" width="120">
          <template #default="{ row }">{{ roleText(row.role) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="row.status === 1 ? 'success' : 'info'" size="small">
              {{ row.status === 1 ? '启用' : '停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="绑定邮箱" min-width="260">
          <template #default="{ row }">
            <el-input v-model="row.email" :disabled="row.status !== 1" placeholder="留空表示不接收邮件" />
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div class="card-box">
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px">
        <h3>发信队列</h3>
        <el-button :loading="outboxLoading" @click="loadOutbox">刷新</el-button>
      </div>
      <el-table :data="outbox" v-loading="outboxLoading" stripe>
        <el-table-column prop="id" label="ID" width="70" />
        <el-table-column prop="to_email" label="收件邮箱" min-width="190" />
        <el-table-column prop="subject" label="标题" min-width="220" show-overflow-tooltip />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)" size="small">{{ statusText(row.status) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="attempts" label="尝试次数" width="90" />
        <el-table-column prop="error" label="失败原因" min-width="220" show-overflow-tooltip />
        <el-table-column prop="sent_time" label="发送时间" width="170">
          <template #default="{ row }">{{ row.sent_time || '-' }}</template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { mailSettings } from '@/api'
import { ElMessage } from 'element-plus'

const settings = ref({ auth_code_set: false, key_missing: false })
const form = reactive({
  enabled: 0,
  host: 'smtp.qq.com',
  port: 465,
  secure: 1,
  user: '',
  from_name: '吾家 · FamilyHub'
})
const authCode = ref('')
const testTo = ref('')
const saving = ref(false)
const testing = ref(false)

const bindings = ref([])
const bindingLoading = ref(false)
const bindingSaving = ref(false)

const outbox = ref([])
const outboxLoading = ref(false)

const roleText = (role) => ({ 1: '普通账户', 2: '限制', 3: '正常', 4: '超管' }[role] || role)
const statusText = (status) => ({ queued: '等待发送', sent: '已发送', failed: '失败待重试', dead: '发送失败' }[status] || status)
const statusType = (status) => ({ sent: 'success', queued: 'warning', failed: 'danger', dead: 'info' }[status] || 'info')

const loadSettings = async () => {
  const res = await mailSettings.get()
  settings.value = res.data || {}
  Object.assign(form, {
    enabled: Number(res.data?.enabled) === 1 ? 1 : 0,
    host: res.data?.host || 'smtp.qq.com',
    port: Number(res.data?.port) || 465,
    secure: Number(res.data?.secure) === 1 ? 1 : 0,
    user: res.data?.user || '',
    from_name: res.data?.from_name || '吾家 · FamilyHub'
  })
  if (!testTo.value) testTo.value = res.data?.user || ''
}

const handleSaveConfig = async () => {
  saving.value = true
  try {
    const payload = { ...form, auth_code: authCode.value }
    const res = await mailSettings.save(payload)
    ElMessage.success(res.message || '配置已保存')
    authCode.value = ''
    await loadSettings()
  } finally {
    saving.value = false
  }
}

const handleTest = async () => {
  testing.value = true
  try {
    const res = await mailSettings.test({ to: testTo.value })
    ElMessage.success(res.message || '测试邮件已发送')
  } finally {
    testing.value = false
  }
}

const loadBindings = async () => {
  bindingLoading.value = true
  try {
    const res = await mailSettings.bindings()
    bindings.value = (res.data || []).map((row) => ({ ...row, email: row.email || '' }))
  } finally {
    bindingLoading.value = false
  }
}

const handleSaveBindings = async () => {
  bindingSaving.value = true
  try {
    const payload = bindings.value.map((row) => ({ id: row.id, email: row.email }))
    const res = await mailSettings.saveBindings(payload)
    ElMessage.success(res.message || '邮箱绑定已保存')
    await loadBindings()
  } finally {
    bindingSaving.value = false
  }
}

const loadOutbox = async () => {
  outboxLoading.value = true
  try {
    const res = await mailSettings.outbox({ limit: 100 })
    outbox.value = res.data || []
  } finally {
    outboxLoading.value = false
  }
}

onMounted(async () => {
  await Promise.all([loadSettings(), loadBindings(), loadOutbox()])
})
</script>
