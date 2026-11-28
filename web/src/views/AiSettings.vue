<template>
  <div class="page-container">
    <div class="card-box">
      <div class="ai-header">
        <h2>AI 设置</h2>
        <el-tag v-if="overview" :type="overview.enabled ? 'success' : 'info'" size="small">
          {{ overview.enabled ? 'AI 已开启' : 'AI 已关闭' }}
        </el-tag>
        <span v-if="overview" class="ai-quota">今日调用 {{ overview.today_calls }} / {{ overview.daily_call_limit }}</span>
      </div>

      <el-alert v-if="settings && settings.ai_secret_missing" type="warning" :closable="false" style="margin-bottom: 12px"
        title="未配置 AI_SECRET 加密密钥" description="请在 server/.env 写入至少 32 字节随机值并重启后端，否则无法保存 API Key。" />

      <el-tabs v-model="tab">
        <!-- ① AI 接口 -->
        <el-tab-pane label="AI 接口" name="api">
          <el-form :model="form" label-width="130px" style="max-width: 640px">
            <el-form-item label="AI 总开关">
              <el-switch v-model="form.enabled" :active-value="1" :inactive-value="0" />
              <span class="hint">关闭后所有定时任务暂停执行，人工「AI 帮我写」仍可用</span>
            </el-form-item>
            <el-form-item label="供应商">
              <el-select v-model="form.provider" style="width: 220px">
                <el-option label="豆包" value="doubao" />
                <el-option label="小米" value="xiaomi" />
                <el-option label="DeepSeek" value="deepseek" />
              </el-select>
            </el-form-item>
            <el-form-item label="Base URL">
              <el-input v-model="form.base_url" placeholder="https://...（供应商控制台获取，必须 https）" />
            </el-form-item>
            <el-form-item label="模型名">
              <el-input v-model="form.model" placeholder="由供应商控制台获取" />
            </el-form-item>
            <el-form-item label="API Key">
              <el-input v-model="form.api_key" type="password" show-password
                :placeholder="form.api_key_set ? '已配置（留空表示保留原 Key）' : '请输入 API Key'" />
              <div class="hint">Key 加密保存，页面不回显；修改需先配置 AI_SECRET</div>
            </el-form-item>
            <el-form-item label="Temperature">
              <el-slider v-model="form.temperature" :min="0" :max="1.5" :step="0.1" style="width: 300px" />
              <span class="hint">{{ form.temperature }}</span>
            </el-form-item>
            <el-form-item label="Max Tokens">
              <el-input-number v-model="form.max_tokens" :min="256" :max="4096" :step="128" />
            </el-form-item>
            <el-form-item label="调用超时(ms)">
              <el-input-number v-model="form.timeout_ms" :min="10000" :max="120000" :step="5000" />
            </el-form-item>
            <el-form-item label="每日调用上限">
              <el-input-number v-model="form.daily_call_limit" :min="1" :max="1000" />
              <span class="hint">搜索与生成共用，防止 Key 被刷</span>
            </el-form-item>
            <el-form-item label="搜索返回条数">
              <el-input-number v-model="form.search_max_results" :min="1" :max="8" />
            </el-form-item>
            <el-form-item label="搜索超时(ms)">
              <el-input-number v-model="form.search_timeout_ms" :min="3000" :max="60000" :step="1000" />
              <span class="hint">失败自动退化为「只按主题写」</span>
            </el-form-item>
            <el-divider content-position="left">AI 公告默认参数</el-divider>
            <el-form-item label="默认可见范围">
              <el-radio-group v-model="form.default_is_public">
                <el-radio :value="0">内部（仅家庭成员）</el-radio>
                <el-radio :value="1">公开（访客可见）</el-radio>
              </el-radio-group>
            </el-form-item>
            <el-form-item label="默认发成员邮箱">
              <el-switch v-model="form.default_send_mail" :active-value="1" :inactive-value="0" />
            </el-form-item>
            <el-form-item label="默认发布方式">
              <el-radio-group v-model="form.default_publish_mode">
                <el-radio value="auto">自动发布</el-radio>
                <el-radio value="review">审核后发布</el-radio>
              </el-radio-group>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :loading="saving" @click="handleSave">保存设置</el-button>
              <el-button :loading="testing" @click="handleTest">测试连接</el-button>
            </el-form-item>
          </el-form>
        </el-tab-pane>

        <!-- ② 定时任务 -->
        <el-tab-pane :label="`定时任务${overview ? `（${overview.task_count}）` : ''}`" name="task">
          <div style="margin-bottom: 12px">
            <el-button type="primary" @click="openTaskDialog()">新建任务</el-button>
          </div>
          <el-table :data="tasks" border>
            <el-table-column prop="name" label="任务名" min-width="120" />
            <el-table-column prop="topic" label="主题" min-width="180" show-overflow-tooltip />
            <el-table-column label="频率" width="130">
              <template #default="{ row }">
                {{ scheduleText(row) }}
              </template>
            </el-table-column>
            <el-table-column prop="next_run_at" label="下次执行" width="150">
              <template #default="{ row }">{{ row.next_run_at || '—' }}</template>
            </el-table-column>
            <el-table-column label="发布方式" width="100">
              <template #default="{ row }">
                <el-tag size="small" :type="row.publish_mode === 'auto' ? 'warning' : 'primary'">
                  {{ row.publish_mode === 'auto' ? '自动' : '审核' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="110">
              <template #default="{ row }">
                <el-tag size="small" :type="statusType(row.last_status)">{{ statusText(row.last_status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="220" fixed="right">
              <template #default="{ row }">
                <el-button size="small" type="success" :loading="runningId === row.id" @click="handleRun(row)">立即运行</el-button>
                <el-button size="small" @click="openTaskDialog(row)">编辑</el-button>
                <el-button size="small" :type="row.enabled ? 'info' : 'primary'" @click="handleToggleTask(row)">
                  {{ row.enabled ? '停用' : '启用' }}
                </el-button>
                <el-button size="small" type="danger" @click="handleRemoveTask(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <!-- ③ 待审核 -->
        <el-tab-pane :label="`待审核${overview ? `（${overview.pending_drafts}）` : ''}`" name="draft">
          <el-table :data="drafts" border>
            <el-table-column prop="id" label="#" width="60" />
            <el-table-column prop="task_name" label="来源任务" width="140" />
            <el-table-column prop="title" label="标题" min-width="200" show-overflow-tooltip />
            <el-table-column prop="create_time" label="生成时间" width="160" />
            <el-table-column label="来源" width="110">
              <template #default="{ row }">
                <el-tag v-if="parseSources(row.sources).degraded" type="warning" size="small">未联网</el-tag>
                <span v-else>{{ parseSources(row.sources).links.length ? `${parseSources(row.sources).links.length} 条` : '无' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="180" fixed="right">
              <template #default="{ row }">
                <el-button size="small" @click="openDraft(row)">预览</el-button>
                <el-button size="small" type="primary" @click="handleApprove(row)">通过并发布</el-button>
                <el-button size="small" type="danger" @click="handleReject(row)">拒绝</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <!-- ④ 运行记录 -->
        <el-tab-pane label="运行记录" name="run">
          <div style="margin-bottom: 12px; display: flex; gap: 8px">
            <el-select v-model="runFilter.status" placeholder="全部状态" clearable style="width: 160px" @change="loadRuns(1)">
              <el-option label="成功" value="success" />
              <el-option label="失败" value="failed" />
              <el-option label="跳过" value="skipped" />
            </el-select>
            <el-button @click="loadRuns()">刷新</el-button>
          </div>
          <el-table :data="runs" border>
            <el-table-column prop="id" label="#" width="70" />
            <el-table-column prop="started_at" label="开始时间" width="160" />
            <el-table-column prop="task_name" label="任务" width="140">
              <template #default="{ row }">{{ row.task_name || (row.trigger === 'manual' ? '人工写作' : '—') }}</template>
            </el-table-column>
            <el-table-column label="触发" width="90">
              <template #default="{ row }">{{ triggerText(row.trigger) }}</template>
            </el-table-column>
            <el-table-column label="状态" width="90">
              <template #default="{ row }">
                <el-tag size="small" :type="statusType(row.status)">{{ statusText(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="title" label="结果标题" min-width="180" show-overflow-tooltip />
            <el-table-column label="关联" width="90">
              <template #default="{ row }">
                <router-link v-if="row.policy_id" :to="`/policy/${row.policy_id}`">公告 {{ row.policy_id }}</router-link>
                <span v-else-if="row.draft_id">草稿 {{ row.draft_id }}</span>
                <span v-else>—</span>
              </template>
            </el-table-column>
            <el-table-column prop="error" label="错误" min-width="160" show-overflow-tooltip />
          </el-table>
          <el-pagination v-if="runTotal > runFilter.pageSize" style="margin-top: 12px; justify-content: flex-end"
            layout="total, prev, pager, next" :total="runTotal" :page-size="runFilter.pageSize"
            :current-page="runFilter.page" @current-change="loadRuns" />
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- 任务编辑弹窗 -->
    <el-dialog v-model="taskDialog" :title="taskForm.id ? '编辑任务' : '新建任务'" width="640px" top="5vh">
      <el-form :model="taskForm" label-width="120px">
        <el-form-item label="任务名称" required>
          <el-input v-model="taskForm.name" placeholder="如：原神每日资讯" maxlength="100" />
        </el-form-item>
        <el-form-item label="主题提示词" required>
          <el-input v-model="taskForm.topic" type="textarea" :rows="3" maxlength="2000" show-word-limit
            placeholder="如：整理原神近期活动资讯，重点写新活动与奖励" />
        </el-form-item>
        <el-form-item label="写作风格">
          <el-select v-model="taskForm.style" style="width: 220px" @change="taskForm.style === '自定义' && ''">
            <el-option v-for="s in styleOptions" :key="s" :label="s" :value="s" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="taskForm.style === '自定义'" label="风格补充">
          <el-input v-model="taskForm.custom_style" type="textarea" :rows="2" maxlength="1000" />
        </el-form-item>
        <el-form-item label="篇幅">
          <el-radio-group v-model="taskForm.length">
            <el-radio value="short">短（约300字）</el-radio>
            <el-radio value="medium">中（600-800字）</el-radio>
            <el-radio value="long">长（约1200字）</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="内容来源">
          <el-radio-group v-model="taskForm.source_mode">
            <el-radio value="auto">自动联网</el-radio>
            <el-radio value="topic">只按主题</el-radio>
            <el-radio value="manual">人工素材</el-radio>
            <el-radio value="url">指定 URL</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="taskForm.source_mode === 'manual'" label="参考素材" required>
          <el-input v-model="taskForm.source_text" type="textarea" :rows="4" maxlength="10000" show-word-limit />
        </el-form-item>
        <el-form-item v-if="taskForm.source_mode === 'url'" label="参考 URL" required>
          <el-input v-for="(_, i) in taskForm.source_urls" :key="i" v-model="taskForm.source_urls[i]"
            style="margin-bottom: 6px" placeholder="https://...">
            <template #append>
              <el-button @click="taskForm.source_urls.splice(i, 1)" :disabled="taskForm.source_urls.length <= 1">删</el-button>
            </template>
          </el-input>
          <el-button size="small" @click="taskForm.source_urls.push('')" :disabled="taskForm.source_urls.length >= 3">
            加一个地址
          </el-button>
        </el-form-item>
        <el-divider content-position="left">发布参数</el-divider>
        <el-form-item label="可见范围">
          <el-radio-group v-model="taskForm.is_public">
            <el-radio :value="0">内部</el-radio>
            <el-radio :value="1">公开</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="置顶"><el-switch v-model="taskForm.is_top" :active-value="1" :inactive-value="0" /></el-form-item>
        <el-form-item label="发成员邮箱"><el-switch v-model="taskForm.send_mail" :active-value="1" :inactive-value="0" /></el-form-item>
        <el-form-item label="发布方式">
          <el-radio-group v-model="taskForm.publish_mode">
            <el-radio value="auto">自动发布</el-radio>
            <el-radio value="review">审核后发布</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-divider content-position="left">执行计划</el-divider>
        <el-form-item label="频率">
          <el-radio-group v-model="taskForm.schedule_type">
            <el-radio value="once">一次性</el-radio>
            <el-radio value="daily">每天</el-radio>
            <el-radio value="weekly">每周</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="taskForm.schedule_type === 'once'" label="执行时间" required>
          <el-date-picker v-model="taskForm.run_at" type="datetime" format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DD HH:mm" placeholder="选择日期时间" />
        </el-form-item>
        <el-form-item v-else label="执行时刻" required>
          <el-time-select v-model="taskForm.time_of_day" start="00:00" step="00:05" end="23:55" placeholder="选择时刻" />
        </el-form-item>
        <el-form-item v-if="taskForm.schedule_type === 'weekly'" label="星期几" required>
          <el-select v-model="taskForm.weekday" style="width: 160px">
            <el-option v-for="(n, i) in ['周日', '周一', '周二', '周三', '周四', '周五', '周六']" :key="i" :label="n" :value="i" />
          </el-select>
        </el-form-item>
        <el-form-item label="启用">
          <el-switch v-model="taskForm.enabled" :active-value="1" :inactive-value="0" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="taskDialog = false">取消</el-button>
        <el-button type="primary" :loading="taskSaving" @click="handleSaveTask">保存</el-button>
      </template>
    </el-dialog>

    <!-- 草稿预览弹窗 -->
    <el-dialog v-model="draftDialog" title="草稿预览" width="700px" top="5vh">
      <el-form label-width="110px">
        <el-form-item label="标题">
          <el-input v-model="draftEdit.title" maxlength="200" />
        </el-form-item>
        <el-form-item label="来源">
          <el-tag v-if="parseSources(draftEdit.sources).degraded" type="warning" size="small"
            style="margin-bottom: 6px">未联网，请核对内容</el-tag>
          <el-link v-for="(s, i) in parseSources(draftEdit.sources).links" :key="i" :href="s" target="_blank"
            style="display: block; word-break: break-all">{{ s }}</el-link>
          <span v-if="!parseSources(draftEdit.sources).links.length && !parseSources(draftEdit.sources).degraded"
            style="color: var(--text-3); font-size: 13px">无来源</span>
        </el-form-item>
        <el-form-item label="正文（可改）">
          <el-input v-model="draftEdit.content" type="textarea" :rows="14" />
        </el-form-item>
        <el-form-item label="可见范围">
          <el-radio-group v-model="draftEdit.is_public">
            <el-radio :value="0">内部</el-radio>
            <el-radio :value="1">公开</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="置顶"><el-switch v-model="draftEdit.is_top" :active-value="1" :inactive-value="0" /></el-form-item>
        <el-form-item label="发成员邮箱"><el-switch v-model="draftEdit.send_mail" :active-value="1" :inactive-value="0" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="draftDialog = false">取消</el-button>
        <el-button type="danger" @click="handleReject(draftEdit)">拒绝</el-button>
        <el-button type="primary" :loading="approving" @click="handleApprove(draftEdit)">通过并发布</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { aiPolicy } from '@/api'

const tab = ref('api')
const overview = ref(null)
const settings = ref(null)
const saving = ref(false)
const testing = ref(false)

// ---------- AI 接口 ----------
const form = reactive({
  enabled: 0, provider: 'doubao', base_url: '', model: '', api_key: '', api_key_set: false,
  temperature: 0.7, max_tokens: 1200, timeout_ms: 60000, daily_call_limit: 50,
  search_max_results: 5, search_timeout_ms: 15000,
  default_is_public: 0, default_send_mail: 1, default_publish_mode: 'auto'
})

const loadSettings = async () => {
  const res = await aiPolicy.getSettings()
  settings.value = res.data
  Object.keys(form).forEach((k) => {
    if (res.data[k] !== undefined && res.data[k] !== null && k !== 'api_key') form[k] = res.data[k]
  })
  form.api_key_set = !!res.data.api_key_set
}

const handleSave = async () => {
  saving.value = true
  try {
    await aiPolicy.saveSettings({ ...form, api_key: form.api_key.trim() })
    ElMessage.success('AI 设置已保存')
    form.api_key = ''
    await Promise.all([loadSettings(), loadOverview()])
  } finally {
    saving.value = false
  }
}

const handleTest = async () => {
  testing.value = true
  try {
    const res = await aiPolicy.testSettings({
      base_url: form.base_url, model: form.model,
      timeout_ms: form.timeout_ms, api_key: form.api_key.trim() || undefined
    })
    ElMessage.success(res.message || '连接成功')
  } finally {
    testing.value = false
  }
}

const loadOverview = async () => {
  const res = await aiPolicy.overview()
  overview.value = res.data
}

// ---------- 定时任务 ----------
const tasks = ref([])
const taskDialog = ref(false)
const taskSaving = ref(false)
const runningId = ref(null)
const styleOptions = ['资讯简报', '家庭通知', '轻松科普', '正式公告', '自定义']

const emptyTask = () => ({
  id: null, name: '', topic: '', enabled: 1,
  style: '资讯简报', custom_style: '', length: 'medium',
  source_mode: 'auto', source_text: '', source_urls: [''],
  is_public: 0, is_top: 0, send_mail: 1, publish_mode: 'auto',
  schedule_type: 'daily', run_at: '', time_of_day: '09:00', weekday: 1
})
const taskForm = reactive(emptyTask())

const scheduleText = (row) => {
  if (row.schedule_type === 'once') return `一次性 ${row.run_at || ''}`
  if (row.schedule_type === 'daily') return `每天 ${row.time_of_day || ''}`
  const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
  return `每周${names[row.weekday] ?? ''} ${row.time_of_day || ''}`
}
const statusText = (s) => ({
  idle: '待执行', running: '执行中', success: '成功', failed: '失败', skipped: '已跳过'
}[s] || s || '—')
const statusType = (s) => ({ idle: 'info', running: 'warning', success: 'success', failed: 'danger', skipped: 'info' }[s] || 'info')
const triggerText = (t) => ({ schedule: '定时', manual: '人工', run_now: '手动' }[t] || t)

const loadTasks = async () => {
  const res = await aiPolicy.tasks()
  tasks.value = res.data.list
}

const openTaskDialog = (row) => {
  Object.assign(taskForm, emptyTask())
  if (row) {
    Object.keys(taskForm).forEach((k) => {
      if (row[k] !== undefined && row[k] !== null) taskForm[k] = row[k]
    })
    try {
      const urls = JSON.parse(row.source_urls || '[]')
      taskForm.source_urls = urls.length ? urls : ['']
    } catch { taskForm.source_urls = [''] }
    taskForm.source_text = row.source_text || ''
    taskForm.custom_style = row.custom_style || ''
  }
  taskDialog.value = true
}

const handleSaveTask = async () => {
  taskSaving.value = true
  try {
    const payload = { ...taskForm, source_urls: taskForm.source_mode === 'url' ? taskForm.source_urls.filter(Boolean) : [] }
    if (taskForm.id) {
      await aiPolicy.updateTask(taskForm.id, payload)
      ElMessage.success('任务已保存')
    } else {
      delete payload.id
      await aiPolicy.createTask(payload)
      ElMessage.success('任务已创建')
    }
    taskDialog.value = false
    await loadTasks()
    await loadOverview()
  } finally {
    taskSaving.value = false
  }
}

const handleToggleTask = async (row) => {
  await aiPolicy.updateTask(row.id, { ...row, enabled: row.enabled ? 0 : 1 })
  ElMessage.success(row.enabled ? '任务已停用' : '任务已启用')
  await loadTasks()
  await loadOverview()
}

const handleRemoveTask = async (row) => {
  await ElMessageBox.confirm(`确定删除任务「${row.name}」？运行记录会保留。`, '删除任务', { type: 'warning' })
  await aiPolicy.removeTask(row.id)
  ElMessage.success('任务已删除')
  await loadTasks()
  await loadOverview()
}

const handleRun = async (row) => {
  runningId.value = row.id
  try {
    const res = await aiPolicy.runTask(row.id)
    ElMessage.success(res.message || '已执行')
    await Promise.all([loadTasks(), loadRuns(), loadOverview()])
  } finally {
    runningId.value = null
  }
}

// ---------- 待审核 ----------
const drafts = ref([])
const draftDialog = ref(false)
const approving = ref(false)
const draftEdit = reactive({ id: null, title: '', content: '', sources: '', is_public: 0, is_top: 0, send_mail: 1 })

const parseSources = (s) => {
  try {
    const raw = JSON.parse(s || 'null');
    if (Array.isArray(raw)) return { links: raw.filter(Boolean), degraded: false };
    if (raw && typeof raw === 'object') return { links: (raw.links || []).filter(Boolean), degraded: !!raw.degraded };
  } catch { /* 旧数据或空 */ }
  return { links: [], degraded: false };
}

const loadDrafts = async () => {
  const res = await aiPolicy.drafts({ status: 'pending' })
  drafts.value = res.data.list
}

const openDraft = (row) => {
  Object.assign(draftEdit, {
    id: row.id, title: row.title, content: row.content,
    sources: row.sources, is_public: row.is_public, is_top: row.is_top, send_mail: row.send_mail
  })
  draftDialog.value = true
}

const handleApprove = async (row) => {
  approving.value = true
  try {
    const payload = row.id === draftEdit.id
      ? { title: draftEdit.title, content: draftEdit.content, is_public: draftEdit.is_public, is_top: draftEdit.is_top, send_mail: draftEdit.send_mail }
      : {}
    const res = await aiPolicy.approveDraft(row.id, payload)
    ElMessage.success(res.message || '已发布')
    draftDialog.value = false
    await Promise.all([loadDrafts(), loadOverview()])
  } finally {
    approving.value = false
  }
}

const handleReject = async (row) => {
  await ElMessageBox.confirm('确定拒绝这篇草稿？拒绝后不会发布。', '拒绝草稿', { type: 'warning' })
  await aiPolicy.rejectDraft(row.id)
  ElMessage.success('草稿已拒绝')
  draftDialog.value = false
  await Promise.all([loadDrafts(), loadOverview()])
}

// ---------- 运行记录 ----------
const runs = ref([])
const runTotal = ref(0)
const runFilter = reactive({ page: 1, pageSize: 20, status: '' })

const loadRuns = async (page) => {
  if (page) runFilter.page = page
  const res = await aiPolicy.runs({ ...runFilter })
  runs.value = res.data.list
  runTotal.value = res.data.total
}

onMounted(async () => {
  await Promise.all([loadSettings(), loadOverview(), loadTasks(), loadDrafts(), loadRuns()])
})
</script>

<style scoped>
.ai-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}
.ai-header h2 {
  margin: 0;
  font-size: 20px;
}
.ai-quota {
  color: var(--text-3);
  font-size: 13px;
  margin-left: auto;
}
.hint {
  color: var(--text-3);
  font-size: 12px;
  margin-left: 10px;
}
a {
  color: var(--primary, #409eff);
  text-decoration: none;
}
</style>
