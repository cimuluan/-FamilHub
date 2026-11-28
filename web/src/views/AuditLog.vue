<template>
  <div class="page-container">
    <div class="page-header">
      <div>
        <h2>操作日志</h2>
        <p class="sub">记录全家在服务器上的操作痕迹：接口请求 + 页面浏览 + 按钮点击</p>
      </div>
      <div class="header-actions">
        <el-button @click="toggleLogins" :type="loginsVisible ? 'primary' : 'default'">
          <el-icon><User /></el-icon> 登录记录
        </el-button>
        <el-button @click="toggleFiles">
          <el-icon><FolderOpened /></el-icon> 日志文件
        </el-button>
        <el-button :loading="loading" @click="loadAll">
          <el-icon><Refresh /></el-icon> 刷新
        </el-button>
        <el-button type="danger" plain @click="onClean">
          <el-icon><Delete /></el-icon> 清理旧记录
        </el-button>
      </div>
    </div>

    <!-- 概览 -->
    <div class="stat-row">
      <div class="stat-card">
        <span class="stat-num">{{ stats.today || 0 }}</span>
        <span class="stat-label">今日操作</span>
      </div>
      <div class="stat-card">
        <span class="stat-num">{{ stats.total || 0 }}</span>
        <span class="stat-label">累计记录</span>
      </div>
      <div class="stat-card danger">
        <span class="stat-num">{{ stats.failed || 0 }}</span>
        <span class="stat-label">失败请求</span>
      </div>
      <div class="stat-card wide">
        <div class="mod-bars">
          <div v-for="m in stats.byModule?.slice(0, 5)" :key="m.name" class="mod-bar">
            <span class="mod-name">{{ moduleLabel(m.name) }}</span>
            <span class="mod-count">{{ m.count }}</span>
          </div>
          <span v-if="!stats.byModule?.length" class="mod-empty">暂无数据</span>
        </div>
      </div>
    </div>

    <!-- 筛选 -->
    <el-card shadow="never" class="filter-card">
      <div class="filter-row">
        <el-select v-model="query.userId" placeholder="全部成员" clearable class="f-item">
          <el-option v-for="u in filters.users" :key="u.id" :label="u.username" :value="u.id" />
        </el-select>
        <el-select v-model="query.module" placeholder="全部模块" clearable class="f-item">
          <el-option v-for="m in filters.modules" :key="m.value" :label="m.label" :value="m.value" />
        </el-select>
        <el-select v-model="query.action" placeholder="全部动作" clearable filterable class="f-item wide">
          <el-option v-for="a in filters.actions" :key="a.value" :label="a.value" :value="a.value" />
        </el-select>
        <el-select v-model="query.source" placeholder="全部来源" clearable class="f-item">
          <el-option label="接口请求" value="api" />
          <el-option label="页面行为" value="web" />
        </el-select>
        <el-select v-model="query.status" placeholder="全部结果" clearable class="f-item">
          <el-option label="成功" value="ok" />
          <el-option label="失败" value="fail" />
        </el-select>
        <el-date-picker
          v-model="range" type="daterange" value-format="YYYY-MM-DD"
          start-placeholder="开始日期" end-placeholder="结束日期"
          class="f-item wide" clearable
        />
        <el-input v-model="query.keyword" placeholder="搜用户 / 路径 / 动作 / IP" clearable class="f-item wide" @keyup.enter="onSearch" />
        <div class="f-btns">
          <el-button type="primary" @click="onSearch">查询</el-button>
          <el-button @click="onReset">重置</el-button>
        </div>
      </div>
    </el-card>

    <!-- 表格 -->
    <el-table
      v-loading="loading" :data="list" stripe class="log-table"
      :row-class-name="rowClass" @row-click="openDetail"
    >
      <el-table-column prop="create_time" label="时间" width="150" />
      <el-table-column label="成员" width="130">
        <template #default="{ row }">
          <span v-if="row.username">{{ row.username }}</span>
          <span v-else class="muted">未登录</span>
          <span v-if="row.role" class="role-tag">Lv{{ row.role }}</span>
        </template>
      </el-table-column>
      <el-table-column label="动作" min-width="160">
        <template #default="{ row }">
          <span class="action-text">{{ row.action }}</span>
        </template>
      </el-table-column>
      <el-table-column label="来源" width="90">
        <template #default="{ row }">
          <el-tag size="small" :type="row.source === 'web' ? 'warning' : 'info'" effect="plain">
            {{ row.source === 'web' ? '页面' : '接口' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="path" label="路径" min-width="180" show-overflow-tooltip />
      <el-table-column label="结果" width="90">
        <template #default="{ row }">
          <el-tag v-if="row.source === 'web'" size="small" type="success" effect="plain">—</el-tag>
          <el-tag v-else size="small" :type="row.status >= 400 ? 'danger' : 'success'" effect="plain">
            {{ row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="耗时" width="80">
        <template #default="{ row }">
          <span v-if="row.duration != null">{{ row.duration }}ms</span>
          <span v-else class="muted">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="ip" label="IP" width="130" show-overflow-tooltip />
      <el-table-column label="操作" width="70" fixed="right">
        <template #default="{ row }">
          <el-button size="small" text type="primary" @click.stop="openDetail(row)">详情</el-button>
        </template>
      </el-table-column>
      <template #empty>
        <span class="muted">这段时间没有记录</span>
      </template>
    </el-table>

    <div class="pager">
      <el-pagination
        v-model:current-page="page" v-model:page-size="pageSize"
        :total="total" :page-sizes="[20, 50, 100]" layout="total, sizes, prev, pager, next"
        @current-change="loadList" @size-change="loadList"
      />
    </div>

    <!-- 登录记录：谁在什么时间段在线 -->
    <el-card v-if="loginsVisible" v-loading="loginsLoading" shadow="never" class="logins-card">
      <template #header>
        <div class="files-head">
          <span class="files-title">登录记录</span>
          <span class="muted">
            近 {{ loginInfo.days }} 天 · {{ loginInfo.list.length }} 次登录
            <span v-if="loginInfo.failed?.length" class="fail-tip">
              · {{ loginInfo.failed.length }} 次失败尝试
            </span>
          </span>
        </div>
      </template>

      <el-table :data="loginInfo.list" size="small" max-height="360">
        <el-table-column label="成员" width="140">
          <template #default="{ row }">
            <span class="login-who">{{ row.username || '—' }}</span>
            <span v-if="row.role" class="role-tag">Lv{{ row.role }}</span>
          </template>
        </el-table-column>
        <el-table-column label="登录时间" width="160">
          <template #default="{ row }">
            <span class="login-time">{{ row.loginTime }}</span>
          </template>
        </el-table-column>
        <el-table-column label="在线时间段" min-width="180">
          <template #default="{ row }">
            <span class="login-range">{{ timeRange(row) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="时长" width="110">
          <template #default="{ row }">
            <span class="login-dur">{{ fmtDuration(row.durationMin) }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="ip" label="IP" width="130" show-overflow-tooltip />
        <el-table-column prop="ua" label="设备" min-width="160" show-overflow-tooltip />
      </el-table>

      <template v-if="loginInfo.failed?.length">
        <div class="fail-title">失败尝试（最近 {{ loginInfo.failed.length }} 次）</div>
        <el-table :data="loginInfo.failed" size="small" max-height="200">
          <el-table-column label="时间" width="160">
            <template #default="{ row }"><span class="login-time">{{ row.create_time }}</span></template>
          </el-table-column>
          <el-table-column label="账号" width="140">
            <template #default="{ row }">
              <span class="login-who">{{ row.username || '未知账号' }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="ip" label="IP" width="130" show-overflow-tooltip />
          <el-table-column label="状态码" width="90">
            <template #default="{ row }">
              <el-tag size="small" type="danger" effect="plain">{{ row.status }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="ua" label="设备" min-width="160" show-overflow-tooltip />
        </el-table>
      </template>

      <p class="muted files-tip">
        「在线时间段」= 本次登录 → 该用户下一次登录之前的最后一次操作；
        只有一次登录记录时，右边界取到最后一次活动为止。日志列表里所有登录相关行都用红色标出。
      </p>
    </el-card>

    <!-- 日志文件（按天分片） -->
    <el-card v-if="filesVisible" v-loading="filesLoading" shadow="never" class="files-card">
      <template #header>
        <div class="files-head">
          <span class="files-title">日志文件</span>
          <span class="muted">
            目录 {{ fileInfo.logDir }} · 单片上限 {{ fileInfo.maxMb }}MB ·
            {{ fileInfo.count }} 个文件 · 共 {{ totalSizeText }}
          </span>
        </div>
      </template>
      <el-table :data="fileInfo.files" size="small" max-height="320">
        <el-table-column prop="name" label="文件名" min-width="210" />
        <el-table-column prop="day" label="日期" width="110" />
        <el-table-column label="分片" width="70">
          <template #default="{ row }">{{ row.shard }}</template>
        </el-table-column>
        <el-table-column label="大小" width="100">
          <template #default="{ row }">{{ fmtSize(row.size) }}</template>
        </el-table-column>
        <el-table-column prop="mtime" label="最后写入" width="160" />
      </el-table>
      <p class="muted files-tip">
        单个文件写满 {{ fileInfo.maxMb }}MB 就自动开下一个分片，所以同一天可能出现 _001 / _002 …
        多个文件，每个都能秒开。想删旧日志，直接删对应文件即可，跟数据库互不影响。
      </p>
    </el-card>

    <!-- 详情 -->
    <el-drawer v-model="detailVisible" :title="detailTitle" size="440px">
      <el-descriptions :column="1" border size="small" class="detail-desc">
        <el-descriptions-item label="时间">{{ cur.create_time }}</el-descriptions-item>
        <el-descriptions-item label="成员">{{ cur.username || '未登录' }}<span v-if="cur.role">（Lv{{ cur.role }}）</span></el-descriptions-item>
        <el-descriptions-item label="动作">{{ cur.action }}</el-descriptions-item>
        <el-descriptions-item label="来源">{{ cur.source === 'web' ? '页面行为' : '接口请求' }}</el-descriptions-item>
        <el-descriptions-item label="方法">{{ cur.method }}</el-descriptions-item>
        <el-descriptions-item label="路径">{{ cur.path }}</el-descriptions-item>
        <el-descriptions-item v-if="cur.source !== 'web'" label="状态码">{{ cur.status }}</el-descriptions-item>
        <el-descriptions-item v-if="cur.duration != null" label="耗时">{{ cur.duration }}ms</el-descriptions-item>
        <el-descriptions-item label="IP">{{ cur.ip || '—' }}</el-descriptions-item>
        <el-descriptions-item label="设备">{{ cur.ua || '—' }}</el-descriptions-item>
      </el-descriptions>
      <div v-if="cur.detail" class="detail-json">
        <div class="json-title">参数</div>
        <pre>{{ prettyDetail }}</pre>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { audit } from '@/api'

const MODULE_CN = {
  auth: '登录认证', policy: '政策公告', purchase: '购买征集', task: '任务中心',
  vote: '政策投票', album: '家庭相册', schedule: '家庭日程',
  accounting: '家庭记账', housework: '家务分工', message: '消息通知', user: '用户管理',
  config: '系统设置', feedback: '意见反馈', cloud: '家庭云盘', media: '影视模块',
  appupdate: '应用更新', audit: '操作日志'
}
const moduleLabel = (m) => MODULE_CN[m] || m || '其他'

const loading = ref(false)
const list = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const range = ref(null)
const stats = reactive({ total: 0, today: 0, failed: 0, byModule: [] })
const filters = reactive({ users: [], modules: [], actions: [] })

const query = reactive({ userId: '', module: '', action: '', source: '', status: '', keyword: '' })

const detailVisible = ref(false)
const cur = ref({})
const detailTitle = computed(() => `操作详情 #${cur.value.id || ''}`)
const prettyDetail = computed(() => {
  try { return JSON.stringify(JSON.parse(cur.value.detail), null, 2) } catch { return cur.value.detail || '' }
})

const buildParams = () => {
  const p = { page: page.value, pageSize: pageSize.value }
  for (const k of Object.keys(query)) {
    if (query[k] !== '' && query[k] != null) p[k] = query[k]
  }
  if (range.value?.length === 2) {
    p.start = `${range.value[0]} 00:00:00`
    p.end = `${range.value[1]} 23:59:59`
  }
  return p
}

const loadList = async () => {
  loading.value = true
  try {
    const res = await audit.list(buildParams())
    list.value = res.data.list || []
    total.value = res.data.total || 0
  } catch (e) {
    ElMessage.error('加载日志失败')
  } finally {
    loading.value = false
  }
}

const loadStats = async () => {
  try {
    const res = await audit.stats()
    Object.assign(stats, res.data)
  } catch {}
}

const loadFilters = async () => {
  try {
    const res = await audit.filters()
    Object.assign(filters, res.data)
  } catch {}
}

const loadAll = () => Promise.all([loadList(), loadStats(), loadFilters()])

const onSearch = () => { page.value = 1; loadList() }
const onReset = () => {
  Object.keys(query).forEach(k => { query[k] = '' })
  range.value = null
  page.value = 1
  loadList()
}

const openDetail = (row) => { cur.value = row; detailVisible.value = true }

// 登录相关（登录成功 / 登录失败 / 退出登录）一律标红，扫一眼就知道谁什么时候登的
const isLoginRow = (row) =>
  row?.module === 'auth' && /登录|退出/.test(String(row.action || ''))
const rowClass = ({ row }) => (isLoginRow(row) ? 'row-login' : '')

// ---------- 日志文件列表 ----------
const filesVisible = ref(false)
const filesLoading = ref(false)
const fileInfo = reactive({ files: [], logDir: '', maxMb: 8, totalSize: 0, count: 0 })

const fmtSize = (b) => {
  const n = Number(b) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}
const totalSizeText = computed(() => fmtSize(fileInfo.totalSize))

const loadFiles = async () => {
  filesLoading.value = true
  try {
    const res = await audit.files()
    Object.assign(fileInfo, res.data)
  } catch {
    ElMessage.error('加载日志文件列表失败')
  } finally {
    filesLoading.value = false
  }
}

// ---------- 登录记录 ----------
const loginsVisible = ref(false)
const loginsLoading = ref(false)
const loginInfo = reactive({ list: [], failed: [], days: 30 })

const timeRange = (row) => {
  const a = String(row.loginTime || '').slice(11, 16)
  const b = String(row.lastActive || '').slice(11, 16)
  const dayA = String(row.loginTime || '').slice(0, 10)
  const dayB = String(row.lastActive || '').slice(0, 10)
  const sameDay = dayA === dayB
  return `${dayA} ${a} → ${sameDay ? b : dayB + ' ' + b}`
}

const fmtDuration = (min) => {
  const m = Number(min) || 0
  if (m < 1) return '不到 1 分钟'
  if (m < 60) return `${m} 分钟`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} 小时 ${r} 分` : `${h} 小时`
}

const loadLogins = async () => {
  loginsLoading.value = true
  try {
    const res = await audit.logins({ days: 30, limit: 100 })
    Object.assign(loginInfo, res.data)
  } catch {
    ElMessage.error('加载登录记录失败')
  } finally {
    loginsLoading.value = false
  }
}

const toggleLogins = async () => {
  if (loginsVisible.value) { loginsVisible.value = false; return }
  loginsVisible.value = true
  await loadLogins()
}

const toggleFiles = async () => {
  if (filesVisible.value) { filesVisible.value = false; return }
  filesVisible.value = true
  await loadFiles()
}

const onClean = async () => {
  try {
    const { value } = await ElMessageBox.prompt(
      '清理多少天之前的数据库记录？文件日志（logs/audit-日期_序号.log）不会被删除。',
      '清理旧记录',
      {
        inputValue: '30',
        inputPattern: /^\d+$/,
        inputErrorMessage: '请填一个正整数天数',
        confirmButtonText: '确认清理',
        cancelButtonText: '取消'
      }
    )
    const res = await audit.clean(value)
    ElMessage.success(res.message || '已清理')
    loadAll()
  } catch (e) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message)
  }
}

onMounted(loadAll)
</script>

<style scoped lang="scss">
.page-container { padding: 20px 24px; max-width: 1200px; margin: 0 auto; }
.page-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px;
  h2 { margin: 0 0 4px; font-size: 22px; }
  .sub { margin: 0; font-size: 13px; color: var(--text-3); }
  .header-actions { display: flex; gap: 10px; flex-shrink: 0; }
}

.stat-row { display: flex; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
.stat-card {
  background: var(--bg-elevated); border-radius: var(--radius-md); padding: 14px 18px; min-width: 110px;
  box-shadow: var(--shadow-1); display: flex; flex-direction: column; gap: 2px;
  .stat-num { font-size: 22px; font-weight: 600; color: var(--text-1); }
  .stat-label { font-size: 12px; color: var(--text-3); }
  &.danger .stat-num { color: var(--danger); }
  &.wide { flex: 1; min-width: 260px; }
}
.mod-bars { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; }
.mod-bar { display: flex; align-items: baseline; gap: 4px; font-size: 12px; }
.mod-name { color: var(--text-2); }
.mod-count { font-weight: 600; color: var(--text-1); }
.mod-empty { font-size: 12px; color: var(--text-3); }

.filter-card { margin-bottom: 14px; }
.filter-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.f-item { width: 150px; }
.f-item.wide { width: 220px; }
.f-btns { display: flex; gap: 8px; margin-left: auto; }

.log-table { border-radius: var(--radius-md); overflow: hidden; }
.action-text { font-weight: 500; color: var(--text-1); }
.role-tag { margin-left: 6px; font-size: 11px; color: var(--text-3); }
.muted { color: var(--text-3); }
.pager { display: flex; justify-content: flex-end; margin-top: 14px; }

.detail-desc { margin-bottom: 14px; }
.detail-json {
  .json-title { font-size: 13px; color: var(--text-2); margin-bottom: 6px; }
  pre {
    margin: 0; padding: 12px; background: var(--bg-page); border-radius: var(--radius-sm);
    font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; max-height: 320px; overflow: auto;
  }
}

/* 登录行整行标红（stripe 条纹会盖掉行背景，所以直接给单元格上色） */
:deep(.el-table__row.row-login) {
  .el-table__cell { color: var(--danger) !important; }
  .action-text { font-weight: 600; }
}

.logins-card, .files-card { margin-top: 14px;
  .files-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 10px; }
  .files-title { font-size: 15px; font-weight: 600; }
  .files-tip { margin: 10px 0 0; font-size: 12px; line-height: 1.7; }
}

.logins-card {
  .fail-tip { color: var(--danger); }
  .fail-title { margin: 14px 0 8px; font-size: 13px; color: var(--danger); font-weight: 600; }
  .login-who { color: var(--danger); font-weight: 600; }
  .login-time { color: var(--danger); }
  .login-range { color: var(--accent-warm); }
  .login-dur { color: var(--text-3); }
}

@media (max-width: 768px) {
  .page-container { padding: 14px 12px; }
  .page-header { flex-direction: column; gap: 10px; }
  .files-card .files-head, .logins-card .files-head { flex-direction: column; gap: 4px; font-size: 12px; }
  .logins-card { :deep(.el-table) { font-size: 12px; } }
  .stat-card { flex: 1; min-width: 88px; padding: 12px; }
  .stat-card.wide { min-width: 100%; }
  .f-item, .f-item.wide { width: calc(50% - 5px); }
  .f-btns { margin-left: 0; width: 100%; justify-content: flex-end; }
  :deep(.el-table) { font-size: 12px; }
}
</style>
