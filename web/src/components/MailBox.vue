<template>
  <el-drawer v-model="visible" title="站内邮箱" :size="drawerSize" class="mail-drawer" :append-to-body="true">
    <div class="mail-toolbar">
      <el-radio-group v-model="curTab" size="small">
        <el-radio-button value="inbox">收件箱</el-radio-button>
        <el-radio-button v-if="isAdmin" value="sent">已发送</el-radio-button>
      </el-radio-group>
      <div class="toolbar-actions">
        <el-button v-if="isAdmin" type="primary" size="small" @click="openCompose">写邮件</el-button>
        <el-button size="small" :disabled="curTab !== 'inbox' || mailStore.unreadCount === 0" @click="readAll">
          全部已读
        </el-button>
      </div>
    </div>

    <el-scrollbar class="mail-list">
      <el-empty v-if="!loading && list.length === 0" description="暂无邮件" :image-size="80" />
      <div
        v-for="m in list"
        :key="m.id"
        class="mail-item"
        :class="{ unread: curTab === 'inbox' && !m.is_read, open: openedId === m.id }"
        @click="toggleMail(m)"
      >
        <div class="mail-head">
          <span class="mail-from">
            <el-icon v-if="m.kind === 'birthday'" class="kind-icon"><MagicStick /></el-icon>
            {{ curTab === 'inbox' ? m.sender_name : '致：' + receiverName(m) }}
          </span>
          <span class="mail-time">{{ fmtTime(m.create_time) }}</span>
        </div>
        <div class="mail-title">
          <span class="dot" v-if="curTab === 'inbox' && !m.is_read"></span>{{ m.title }}
        </div>
        <div v-if="openedId === m.id" class="mail-content">{{ m.content }}</div>
        <div v-if="openedId === m.id" class="mail-ops">
          <el-button v-if="curTab === 'inbox'" link type="primary" size="small" @click.stop="markRead(m)">
            标记已读
          </el-button>
          <el-button link type="danger" size="small" @click.stop="removeMail(m)">删除</el-button>
        </div>
      </div>
    </el-scrollbar>

    <!-- 写邮件（仅管理员） -->
    <el-dialog v-model="composeOpen" title="写邮件" width="min(480px, 92vw)" :append-to-body="true" @closed="resetCompose">
      <el-form label-position="top">
        <el-form-item label="收件人" required>
          <el-select v-model="form.receiver_ids" multiple filterable placeholder="选择成员（可多选）" style="width: 100%">
            <el-option v-for="u in receivers" :key="u.id" :value="u.id" :label="u.username" />
          </el-select>
        </el-form-item>
        <el-form-item label="标题" required>
          <el-input v-model="form.title" maxlength="100" show-word-limit placeholder="邮件标题" />
        </el-form-item>
        <el-form-item label="内容" required>
          <el-input v-model="form.content" type="textarea" :rows="6" maxlength="2000" show-word-limit placeholder="写下想对家人说的话…" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="composeOpen = false">取消</el-button>
        <el-button type="primary" :loading="sending" @click="sendMail">发送</el-button>
      </template>
    </el-dialog>
  </el-drawer>
</template>

<script setup>
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { MagicStick } from '@element-plus/icons-vue'
import { mail } from '@/api'
import { useMailStore } from '@/stores/mail'
import { useUserStore } from '@/stores/user'
import { useRealtime } from '@/composables/useRealtime'
import dayjs from 'dayjs'

const props = defineProps({
  modelValue: { type: Boolean, default: false }
})
const emit = defineEmits(['update:modelValue'])

const visible = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v)
})

// 移动端抽屉全屏宽，桌面固定 420px（跟随窗口变化实时切换）
const isNarrow = ref(window.innerWidth < 480)
const onResize = () => { isNarrow.value = window.innerWidth < 480 }
window.addEventListener('resize', onResize, { passive: true })
onBeforeUnmount(() => window.removeEventListener('resize', onResize))
const drawerSize = computed(() => (isNarrow.value ? '100%' : '420px'))

const mailStore = useMailStore()
const userStore = useUserStore()
const isAdmin = computed(() => Number(userStore.user?.role) >= 4)

const curTab = ref('inbox')
const loading = ref(false)
const list = ref([])
const openedId = ref(null)
const sentMap = ref({})

watch(visible, (v) => {
  // 同步到 store：抽屉打开时不弹桌面通知，避免打扰
  mailStore.drawerOpen = v
  if (v) {
    load()
    mailStore.fetchUnreadCount()
  }
})
watch(curTab, () => load())

const load = async () => {
  loading.value = true
  try {
    const res = curTab.value === 'sent' ? await mail.sent({ pageSize: 50 }) : await mail.list({ pageSize: 50 })
    list.value = res.data.list || []
    if (curTab.value === 'sent') {
      // 已发送视图需要显示收件人名：逐封查不划算，直接用收件箱缓存补
      // 简化处理：后端 sent 接口没带 receiver_name，这里用 receivers 里查
      if (!receivers.value.length) await loadReceivers()
    }
  } finally {
    loading.value = false
  }
}

const receiverName = (m) => sentMap.value[m.receiver_id] || `成员#${m.receiver_id}`

const loadReceivers = async () => {
  try {
    const res = await mail.receivers()
    receivers.value = res.data || []
    sentMap.value = Object.fromEntries(receivers.value.map((u) => [u.id, u.username]))
  } catch (e) { /* 管理员才可见 */ }
}

const receivers = ref([])

const fmtTime = (t) => {
  const d = dayjs(t)
  if (d.isSame(dayjs(), 'day')) return d.format('HH:mm')
  if (d.isSame(dayjs(), 'year')) return d.format('MM-DD HH:mm')
  return d.format('YYYY-MM-DD')
}

const toggleMail = async (m) => {
  openedId.value = openedId.value === m.id ? null : m.id
  if (curTab.value === 'inbox' && !m.is_read) {
    m.is_read = 1
    await mailStore.decrement()
    mail.read(m.id)
  }
}

const markRead = async (m) => {
  if (!m.is_read) {
    m.is_read = 1
    await mailStore.decrement()
    await mail.read(m.id)
  }
}

const readAll = async () => {
  await mail.readAll()
  mailStore.fetchUnreadCount()
  list.value = list.value.map((m) => ({ ...m, is_read: 1 }))
  ElMessage.success('已全部标记为已读')
}

const removeMail = (m) => {
  ElMessageBox.confirm('确定删除这封邮件吗？', '提示', { type: 'warning' }).then(async () => {
    await mail.remove(m.id)
    if (!m.is_read) await mailStore.decrement()
    list.value = list.value.filter((x) => x.id !== m.id)
    ElMessage.success('已删除')
  }).catch(() => {})
}

/* ---------- 写邮件 ---------- */
const composeOpen = ref(false)
const sending = ref(false)
const form = ref({ receiver_ids: [], title: '', content: '' })

const openCompose = async () => {
  composeOpen.value = true
  if (!receivers.value.length) await loadReceivers()
}
const resetCompose = () => {
  form.value = { receiver_ids: [], title: '', content: '' }
}

const sendMail = async () => {
  if (!form.value.receiver_ids.length) return ElMessage.warning('请选择收件人')
  if (!form.value.title.trim()) return ElMessage.warning('请填写标题')
  if (!form.value.content.trim()) return ElMessage.warning('请填写内容')
  sending.value = true
  try {
    const res = await mail.send(form.value)
    ElMessage.success(res.message || '发送成功')
    composeOpen.value = false
    if (curTab.value === 'sent') load()
  } finally {
    sending.value = false
  }
}

/* 实时：收到新邮件刷新（抽屉开着时） */
const { onEvent } = useRealtime()
onEvent('mail', () => {
  mailStore.fetchUnreadCount()
  if (visible.value && curTab.value === 'inbox') load()
})

defineExpose({ loadReceivers })
</script>

<style scoped lang="scss">
.mail-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--sp-3);

  .toolbar-actions { display: flex; gap: var(--sp-2); }
}

/* 邮箱内容禁止鼠标选中（抽屉内全部文本），其他页面不受影响 */
.mail-toolbar,
.mail-list {
  user-select: none;
}

.mail-list { height: calc(100% - 56px); }

.mail-item {
  padding: var(--sp-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  margin-bottom: var(--sp-2);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard);

  &:hover { background: var(--bg-subtle); }
  &.unread { border-left: 3px solid var(--primary); background: var(--primary-soft); }
  &.open { border-color: var(--primary); }

  .mail-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 2px;

    .mail-from {
      font-size: 12px;
      color: var(--text-2);
      display: inline-flex;
      align-items: center;
      gap: 4px;
      .kind-icon { color: var(--accent-warm); }
    }
    .mail-time { font-size: 12px; color: var(--text-3); }
  }

  .mail-title {
    font-size: 14px;
    font-weight: 500;
    color: var(--text-1);
    display: flex;
    align-items: center;
    gap: 6px;

    .dot {
      width: 7px; height: 7px;
      border-radius: 50%;
      background: var(--danger);
      flex: none;
    }
  }

  .mail-content {
    margin-top: var(--sp-2);
    font-size: 13px;
    line-height: 1.7;
    color: var(--text-2);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .mail-ops { margin-top: var(--sp-2); }
}

/* 窄屏（手机）适配：工具栏允许换行，收件列表占满剩余高度 */
@media (max-width: 480px) {
  .mail-toolbar {
    flex-wrap: wrap;
    gap: var(--sp-2);
  }
  .mail-list {
    height: calc(100% - 96px);
  }
}
</style>
