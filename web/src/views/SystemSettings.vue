<template>
  <div class="page-container">
    <div class="page-header"><h2>系统设置</h2></div>

    <!-- 服务器电源控制（超管 / 第二身份「服务器管理员」可见） -->
    <div v-if="canManageServer" class="card-box power-card">
      <h3 style="margin-bottom: 16px">服务器关机重启</h3>
      <el-alert type="warning" :closable="false" style="margin-bottom: 16px">
        直接控制运行吾家服务器（网站、影院、数据库）的这台电脑。关机后整个内网平台会下线，直到有人手动开机；
        倒计时未结束前可在本页点「取消」撤回。0 秒为立即执行，来不及取消。
      </el-alert>

      <el-form inline style="margin-bottom: 12px">
        <el-form-item label="延迟">
          <el-radio-group v-model="powerDelay">
            <el-radio-button :value="0">立即</el-radio-button>
            <el-radio-button :value="60">1 分钟</el-radio-button>
            <el-radio-button :value="300">5 分钟</el-radio-button>
            <el-radio-button :value="600">10 分钟</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item>
          <el-button type="danger" :loading="powerLoading" @click="handlePower('shutdown')">关机</el-button>
          <el-button type="warning" :loading="powerLoading" @click="handlePower('restart')">重启</el-button>
          <el-button :disabled="!pendingPower" @click="handleCancelPower">取消排定的操作</el-button>
        </el-form-item>
      </el-form>

      <div v-if="pendingPower" class="power-pending">
        <el-icon><AlarmClock /></el-icon>
        已排定：{{ pendingPower.type === 'shutdown' ? '关机' : '重启' }}，排定于 {{ formatPendingTime(pendingPower.at) }}
        （延迟 {{ pendingPower.delay >= 60 ? Math.floor(pendingPower.delay / 60) + ' 分钟' : pendingPower.delay + ' 秒' }}）
      </div>
    </div>

    <div class="card-box">
      <el-form :model="form" label-width="140px" style="max-width: 600px">
        <el-form-item label="站点名称">
          <el-input v-model="form.site_name" />
        </el-form-item>
        <el-form-item label="允许注册">
          <el-switch v-model="form.allow_register" :active-value="'1'" :inactive-value="'0'" active-text="开启" inactive-text="关闭" />
          <span style="margin-left: 12px; color: var(--text-3); font-size: 13px">关闭后新用户无法自行注册</span>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="loading" @click="handleSave">保存设置</el-button>
        </el-form-item>
      </el-form>
    </div>

    <div class="card-box">
      <h3 style="margin-bottom: 16px">APP 更新推送</h3>
      <el-alert type="info" :closable="false" style="margin-bottom: 16px">
        上传 APK 安装包并推送到安卓端，安卓 APP 下次打开时会自动检测并提示更新。
        当前安卓端版本：v1.0 (versionCode 1)
      </el-alert>

      <el-form :model="updateForm" label-width="100px" style="max-width: 600px; margin-bottom: 20px">
        <el-form-item label="版本号">
          <el-input-number v-model="updateForm.version_code" :min="1" :step="1" />
          <span style="margin-left: 12px; color: var(--text-3); font-size: 13px">整数递增，需大于当前版本</span>
        </el-form-item>
        <el-form-item label="版本名称">
          <el-input v-model="updateForm.version_name" placeholder="如 1.1" />
        </el-form-item>
        <el-form-item label="更新说明">
          <el-input v-model="updateForm.update_notes" type="textarea" :rows="3" placeholder="本次更新内容..." />
        </el-form-item>
        <el-form-item label="APK文件">
          <el-upload
            ref="uploadRef"
            :auto-upload="false"
            :limit="1"
            accept=".apk"
            :on-change="handleFileChange"
            :on-remove="handleFileRemove"
          >
            <el-button type="primary" plain>选择 APK 文件</el-button>
          </el-upload>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="uploading" @click="handleUpload">上传版本</el-button>
        </el-form-item>
      </el-form>

      <el-table :data="versionList" v-loading="listLoading" style="width: 100%">
        <el-table-column prop="version_code" label="版本号" width="80" />
        <el-table-column prop="version_name" label="版本名称" width="100" />
        <el-table-column prop="update_notes" label="更新说明" show-overflow-tooltip />
        <el-table-column label="文件大小" width="100">
          <template #default="{ row }">
            {{ (row.file_size / 1024 / 1024).toFixed(1) }} MB
          </template>
        </el-table-column>
        <el-table-column label="状态" width="80">
          <template #default="{ row }">
            <el-tag v-if="row.is_pushed" type="success">已推送</el-tag>
            <el-tag v-else type="info">未推送</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="create_time" label="上传时间" width="160" />
        <el-table-column label="操作" width="150" fixed="right">
          <template #default="{ row }">
            <el-button v-if="!row.is_pushed" size="small" type="primary" link @click="handlePush(row)">推送</el-button>
            <el-button size="small" type="danger" link @click="handleDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div class="card-box">
      <h3 style="margin-bottom: 16px">吾家影院更新推送（TV端 / 移动端）</h3>
      <el-alert type="info" :closable="false" style="margin-bottom: 16px">
        影院是网页应用，改动即时生效；这里发布版本号用于让电视盒子 / 手机端的影院壳感知更新。
        推送后在线影院页面立即弹提示，离线设备下次打开影院时自查提示。
      </el-alert>

      <el-form :model="cinemaForm" label-width="100px" style="max-width: 600px; margin-bottom: 20px">
        <el-form-item label="平台">
          <el-radio-group v-model="cinemaForm.platform">
            <el-radio value="tv">TV端</el-radio>
            <el-radio value="mobile">移动端</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="版本序号">
          <el-input-number v-model="cinemaForm.version_code" :min="1" :step="1" />
        </el-form-item>
        <el-form-item label="版本名称">
          <el-input v-model="cinemaForm.version_name" placeholder="如 1.1" style="width: 200px" />
        </el-form-item>
        <el-form-item label="更新说明">
          <el-input v-model="cinemaForm.update_notes" type="textarea" :rows="3" placeholder="本次更新内容..." />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :loading="cinemaUploading" @click="handleCinemaCreate">发布版本</el-button>
        </el-form-item>
      </el-form>

      <el-table :data="cinemaList" v-loading="cinemaLoading" style="width: 100%">
        <el-table-column label="平台" width="110">
          <template #default="{ row }">
            <el-tag :type="row.platform === 'tv' ? 'warning' : 'primary'" size="small">
              {{ row.platform === 'tv' ? 'TV端' : '移动端' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="version_code" label="版本序号" width="90" />
        <el-table-column prop="version_name" label="版本名称" width="100" />
        <el-table-column prop="update_notes" label="更新说明" show-overflow-tooltip />
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag v-if="row.is_pushed" type="success">已推送</el-tag>
            <el-tag v-else type="info">未推送</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="create_time" label="发布时间" width="160" />
        <el-table-column label="操作" width="130" fixed="right">
          <template #default="{ row }">
            <el-button v-if="!row.is_pushed" size="small" type="primary" link @click="handleCinemaPush(row)">推送</el-button>
            <el-button size="small" type="danger" link @click="handleCinemaDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 共享视频审核入口：仅超管可见（服务器管理员无审核权，审核中心也不放行） -->
    <div v-if="userStore.user?.role >= 4" class="card-box">
      <h3 style="margin-bottom: 16px">共享视频审核</h3>
      <el-alert type="info" :closable="false" style="margin-bottom: 16px">
        家庭成员投稿的共享合集，审核通过后才会出现在「吾家影院」的共享片库；拒绝则同步下架。
        <br />封面卡片、逐集清单、点击观看、下架 / 恢复上架等完整审核功能已独立到
        <router-link to="/media-audit" style="color: var(--el-color-primary)">「视频审核」页面</router-link>
        （第二身份为「审核员」的账号可进，侧边栏同样有入口）。
      </el-alert>
      <el-button type="primary" @click="$router.push('/media-audit')">前往视频审核</el-button>
    </div>

    <!-- 数据库备份与项目空壳备份：仅严格超管可见（后端 auth(4)，服务器管理员不可见不可用） -->
    <div v-if="userStore.user?.role >= 4" class="card-box">
      <div class="backup-header">
        <h3>数据库备份</h3>
        <div class="backup-actions">
          <el-button type="primary" :loading="backupRunning" :disabled="projRunning" @click="runBackup">立即备份</el-button>
          <el-button type="success" plain :loading="projRunning" :disabled="backupRunning" @click="runProjectBackup">备份项目代码</el-button>
        </div>
      </div>
      <div class="backup-info-row">
        <span>当前数据库：<b>{{ fmtSize(backupOverview.db_size) }}</b></span>
        <span>最近备份：<b>{{ backupOverview.last_backup_at || '暂无' }}</b></span>
        <span>下次自动备份：<b>{{ backupOverview.next_backup_at || '—' }}</b></span>
        <span>备份总占用：<b>{{ fmtSize(backupOverview.total_size) }}</b></span>
      </div>
      <div class="backup-config-row">
        <span>备份周期：</span>
        <el-select v-model="backupInterval" style="width: 150px">
          <el-option v-for="o in INTERVAL_OPTIONS" :key="o.value" :label="o.label" :value="o.value" />
        </el-select>
        <el-button type="primary" plain :loading="backupSaving" @click="saveBackupInterval">保存周期</el-button>
      </div>
      <el-alert type="warning" :closable="false" style="margin: 12px 0">
        只备份 SQLite 数据库，不含照片 / 视频 / 云盘文件；备份与本机同盘，重要备份请导出到另一块盘或另一台机器。
        项目代码备份为源码 zip（不含 node_modules / 上传文件 / 运行数据），恢复项目代码请导出 zip 后人工解包。
      </el-alert>
      <h4 style="margin: 8px 0">历史备份</h4>
      <el-table :data="backupOverview.records" size="small" empty-text="还没有备份记录，点右上角「立即备份」生成第一份">
        <el-table-column prop="filename" label="文件名" min-width="200" show-overflow-tooltip />
        <el-table-column label="类型" width="90" align="center">
          <template #default="{ row }">
            <el-tag size="small" :type="row.type === 'auto' ? 'success' : row.type === 'pre-restore' ? 'info' : 'primary'">{{ typeCn(row.type) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="大小" width="90" align="right">
          <template #default="{ row }">{{ fmtSize(row.size) }}</template>
        </el-table-column>
        <el-table-column prop="created_at" label="时间" width="165" />
        <el-table-column prop="note" label="备注" min-width="130" show-overflow-tooltip />
        <el-table-column label="操作" width="150" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="downloadBackup(row)">导出</el-button>
            <el-button link type="warning" @click="restoreBackup(row)">恢复</el-button>
            <el-button link type="danger" @click="removeBackup(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
      <h4 style="margin: 16px 0 8px">项目代码备份（项目空壳）</h4>
      <el-table :data="projList" size="small" empty-text="还没有项目备份，点右上角「备份项目代码」保存一份源码快照">
        <el-table-column prop="filename" label="文件名" min-width="200" show-overflow-tooltip />
        <el-table-column label="大小" width="90" align="right">
          <template #default="{ row }">{{ fmtSize(row.size) }}</template>
        </el-table-column>
        <el-table-column prop="created_at" label="时间" width="165" />
        <el-table-column prop="note" label="备注" min-width="130" show-overflow-tooltip />
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="downloadProjectBackup(row)">导出</el-button>
            <el-button link type="danger" @click="removeProjectBackup(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <div class="card-box">
      <h3 style="margin-bottom: 16px">系统信息</h3>
      <el-descriptions :column="1" border>
        <el-descriptions-item label="系统名称">吾家 · FamilyHub</el-descriptions-item>
        <el-descriptions-item label="版本">{{ APP_VERSION }}</el-descriptions-item>
        <el-descriptions-item label="部署模式">内网私有化部署</el-descriptions-item>
        <el-descriptions-item label="数据库">SQLite</el-descriptions-item>
        <el-descriptions-item label="初始管理员">admin（密码已自定义，不在此展示）</el-descriptions-item>
      </el-descriptions>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted, computed } from 'vue'
import { useRouter } from 'vue-router'
import { config, appupdate, cinemaVersion, system } from '@/api'
import { useUserStore } from '@/stores/user'
import { ElMessage, ElMessageBox } from 'element-plus'
import { AlarmClock } from '@element-plus/icons-vue'

const router = useRouter()

// 网站系统版本：每合入一个模块或修复一个 BUG 递增 0.1（版本约定见交接文档）
const APP_VERSION = 'V2.0'

const userStore = useUserStore()
// 服务器管理权：超管或挂第二身份「服务器管理员」（与后端 authSysAdmin 对齐）
const canManageServer = computed(() => userStore.user?.role >= 4 || userStore.isServerAdmin)

// ---------- 数据库备份与项目空壳备份（仅超管） ----------
const INTERVAL_OPTIONS = [
  { value: 'off', label: '关闭自动备份' },
  { value: '1d', label: '1 天' },
  { value: '3d', label: '3 天' },
  { value: '7d', label: '7 天' },
  { value: '15d', label: '半个月' },
  { value: '1m', label: '1 个月' },
  { value: '6m', label: '半年' },
  { value: '1y', label: '1 年' }
]
const backupOverview = ref({ interval: '1d', db_size: 0, last_backup_at: null, next_backup_at: null, total_size: 0, records: [] })
const projList = ref([])
const backupInterval = ref('1d')
const backupSaving = ref(false)
const backupRunning = ref(false)
const projRunning = ref(false)

const fmtSize = (n) => {
  const units = ['B', 'KB', 'MB', 'GB']
  let v = Number(n) || 0
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`
}
const typeCn = (t) => (t === 'auto' ? '自动' : t === 'pre-restore' ? '安全备份' : '手动')

const loadBackup = async () => {
  try {
    const { data } = await system.backup.overview()
    backupOverview.value = { ...backupOverview.value, ...data }
    backupInterval.value = data.interval || '1d'
    const p = await system.backup.projectList()
    projList.value = p.data?.records || []
  } catch { /* 非超管或接口异常不阻塞页面其余卡片 */ }
}

const saveBackupInterval = async () => {
  backupSaving.value = true
  try {
    await system.backup.saveConfig(backupInterval.value)
    ElMessage.success('备份周期已保存')
    await loadBackup()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '保存失败')
  } finally { backupSaving.value = false }
}

const runBackup = async () => {
  // 备份是只读操作，直接执行不弹确认；loading + 禁用防连点
  backupRunning.value = true
  try {
    await system.backup.run()
    ElMessage.success('备份完成')
    await loadBackup()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '备份失败')
  } finally { backupRunning.value = false }
}

const runProjectBackup = async () => {
  projRunning.value = true
  try {
    await system.backup.projectRun()
    ElMessage.success('项目备份完成')
    await loadBackup()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '项目备份失败')
  } finally { projRunning.value = false }
}

const saveBlob = (blob, filename) => {
  if (!(blob instanceof Blob)) { ElMessage.error('导出失败'); return }
  const url = window.URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  window.URL.revokeObjectURL(url)
}

const downloadBackup = async (row) => {
  try {
    saveBlob(await system.backup.download(row.id), `familyhub_${row.id}.db`)
    ElMessage.success('已导出')
  } catch { ElMessage.error('导出失败') }
}

const downloadProjectBackup = async (row) => {
  try {
    saveBlob(await system.backup.projectDownload(row.id), `${row.id}.zip`)
    ElMessage.success('已导出')
  } catch { ElMessage.error('导出失败') }
}

const removeBackup = async (row) => {
  try {
    await ElMessageBox.confirm(`删除备份「${row.filename}」？备份文件将一并删除，不可恢复。`, '删除备份', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch { return }
  try {
    await system.backup.remove(row.id)
    ElMessage.success('已删除')
    await loadBackup()
  } catch (e) { ElMessage.error(e?.response?.data?.message || '删除失败') }
}

const removeProjectBackup = async (row) => {
  try {
    await ElMessageBox.confirm(`删除项目备份「${row.filename}」？文件将一并删除，不可恢复。`, '删除项目备份', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' })
  } catch { return }
  try {
    await system.backup.projectRemove(row.id)
    ElMessage.success('已删除')
    await loadBackup()
  } catch (e) { ElMessage.error(e?.response?.data?.message || '删除失败') }
}

// 恢复：输入 RESTORE 二次确认 → 202 → 轮询 /api/health 到服务回来 → 强制重新登录
const restoreBackup = async (row) => {
  try {
    await ElMessageBox.prompt(
      '恢复会覆盖当前数据库，备份时间点之后的数据会丢失；服务器将重启（约 5–15 秒不可用），恢复完成后需要重新登录。\n输入 RESTORE 确认执行。',
      '恢复数据库',
      {
        type: 'warning',
        confirmButtonText: '恢复',
        cancelButtonText: '再想想',
        inputPattern: /^RESTORE$/,
        inputErrorMessage: '必须输入 RESTORE 才会执行',
        inputPlaceholder: 'RESTORE'
      }
    )
  } catch { return }
  try {
    await system.backup.restore(row.id, 'RESTORE')
    ElMessage.success('恢复已排队，服务器正在重启…')
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '恢复失败')
    return
  }
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000))
    try {
      const r = await fetch('/api/health')
      if (r.ok) {
        ElMessage.success('服务已恢复，请重新登录')
        userStore.logout()
        router.push('/login')
        return
      }
    } catch { /* 服务重启中，继续等 */ }
  }
  ElMessage.error('服务未在 60 秒内恢复，请手动刷新页面')
}

// ---------- 服务器电源控制 ----------
const powerDelay = ref(60)
const powerLoading = ref(false)
const pendingPower = ref(null)

const loadPowerStatus = async () => {
  try {
    const res = await system.status()
    pendingPower.value = res.data?.pending || null
  } catch { /* 忽略 */ }
}

const formatPendingTime = (ts) => {
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

const handlePower = async (type) => {
  const label = type === 'shutdown' ? '关机' : '重启'
  if (powerDelay.value === 0) {
    await ElMessageBox.confirm(
      `确认立即${label}服务器？整站将立刻下线且无法远程取消！`,
      `${label}确认`,
      { type: 'error', confirmButtonText: `立即${label}`, cancelButtonText: '再想想' }
    )
  } else {
    await ElMessageBox.confirm(
      `服务器将在 ${powerDelay.value >= 60 ? powerDelay.value / 60 + ' 分钟' : powerDelay.value + ' 秒'}后${label}，期间可在本页取消。`,
      `${label}确认`,
      { type: 'warning', confirmButtonText: `${label}`, cancelButtonText: '再想想' }
    )
  }
  powerLoading.value = true
  try {
    const res = type === 'shutdown' ? await system.shutdown(powerDelay.value) : await system.restart(powerDelay.value)
    ElMessage.success(res.message || '指令已执行')
    await loadPowerStatus()
  } catch (e) {
    if (e !== 'cancel') ElMessage.error(e?.response?.data?.message || '指令执行失败')
  } finally {
    powerLoading.value = false
  }
}

const handleCancelPower = async () => {
  powerLoading.value = true
  try {
    await system.cancel()
    ElMessage.success('已取消排定的操作')
    await loadPowerStatus()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '取消失败')
  } finally {
    powerLoading.value = false
  }
}

const loading = ref(false)
const form = reactive({
  site_name: '',
  allow_register: '1'
})

const loadData = async () => {
  const res = await config.list()
  for (const item of res.data) {
    if (form.hasOwnProperty(item.config_key)) {
      form[item.config_key] = item.config_value
    }
  }
}

const handleSave = async () => {
  loading.value = true
  try {
    await config.update({ configs: form })
    ElMessage.success('设置保存成功')
  } finally {
    loading.value = false
  }
}

const uploading = ref(false)
const listLoading = ref(false)
const versionList = ref([])
const uploadRef = ref()
const selectedFile = ref(null)
const updateForm = reactive({
  version_code: 2,
  version_name: '',
  update_notes: ''
})

const handleFileChange = (file) => {
  selectedFile.value = file.raw
  if (!updateForm.version_name && file.name) {
    updateForm.version_name = file.name.replace(/\.apk$/i, '').replace(/^.*_/, '')
  }
}

const handleFileRemove = () => {
  selectedFile.value = null
}

const loadVersions = async () => {
  listLoading.value = true
  try {
    const res = await appupdate.list()
    versionList.value = res.data
  } finally {
    listLoading.value = false
  }
}

const handleUpload = async () => {
  if (!selectedFile.value) {
    ElMessage.warning('请选择 APK 文件')
    return
  }
  if (!updateForm.version_code || !updateForm.version_name) {
    ElMessage.warning('请填写版本号和版本名称')
    return
  }
  uploading.value = true
  try {
    const formData = new FormData()
    formData.append('file', selectedFile.value)
    formData.append('version_code', updateForm.version_code)
    formData.append('version_name', updateForm.version_name)
    formData.append('update_notes', updateForm.update_notes)
    await appupdate.upload(formData)
    ElMessage.success('上传成功')
    selectedFile.value = null
    updateForm.version_name = ''
    updateForm.update_notes = ''
    updateForm.version_code = updateForm.version_code + 1
    uploadRef.value?.clearFiles()
    await loadVersions()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '上传失败')
  } finally {
    uploading.value = false
  }
}

const handlePush = async (row) => {
  await ElMessageBox.confirm(
    `确认推送版本 v${row.version_name} (versionCode ${row.version_code})？\n推送后安卓端将在下次打开时收到更新提示。`,
    '推送确认',
    { type: 'warning' }
  )
  await appupdate.push(row.id)
  ElMessage.success('已推送')
  await loadVersions()
}

const handleDelete = async (row) => {
  await ElMessageBox.confirm(`确认删除版本 v${row.version_name}？`, '删除确认', { type: 'warning' })
  await appupdate.remove(row.id)
  ElMessage.success('已删除')
  await loadVersions()
}

// ---------- 吾家影院更新推送 ----------
const cinemaLoading = ref(false)
const cinemaUploading = ref(false)
const cinemaList = ref([])
const cinemaForm = reactive({
  platform: 'tv',
  version_code: 1,
  version_name: '',
  update_notes: ''
})

const loadCinemaVersions = async () => {
  cinemaLoading.value = true
  try {
    const res = await cinemaVersion.list()
    cinemaList.value = res.data
  } finally {
    cinemaLoading.value = false
  }
}

const handleCinemaCreate = async () => {
  if (!cinemaForm.version_name.trim()) return ElMessage.warning('请填写版本名称')
  cinemaUploading.value = true
  try {
    await cinemaVersion.create({ ...cinemaForm, version_name: cinemaForm.version_name.trim() })
    ElMessage.success('版本已发布')
    cinemaForm.version_name = ''
    cinemaForm.update_notes = ''
    cinemaForm.version_code += 1
    await loadCinemaVersions()
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || '发布失败')
  } finally {
    cinemaUploading.value = false
  }
}

const handleCinemaPush = async (row) => {
  await ElMessageBox.confirm(
    `确认推送 ${row.platform === 'tv' ? 'TV端' : '移动端'} v${row.version_name}？在线的影院页面会立即收到更新提示。`,
    '推送确认',
    { type: 'warning' }
  )
  await cinemaVersion.push(row.id)
  ElMessage.success('已推送')
  await loadCinemaVersions()
}

const handleCinemaDelete = async (row) => {
  await ElMessageBox.confirm(`确认删除 v${row.version_name}？`, '删除确认', { type: 'warning' })
  await cinemaVersion.remove(row.id)
  ElMessage.success('已删除')
  await loadCinemaVersions()
}

// ---------- 共享视频审核 ----------
// 完整审核功能已独立到「视频审核」页面（/media-audit），这里只留入口指引

onMounted(() => {
  loadData()
  loadVersions()
  loadCinemaVersions()
  if (canManageServer.value) loadPowerStatus()
  // 备份卡片仅超管可见，接口也是 auth(4)，非超管调用只会 403，静默跳过
  if (userStore.user?.role >= 4) loadBackup()
})
</script>

<style scoped>
.power-card {
  border-left: 3px solid var(--el-color-danger);
}
.power-pending {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--el-color-danger);
  font-size: 13px;
}

.backup-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.backup-header h3 { margin: 0; }
.backup-actions { display: flex; gap: 10px; }
.backup-info-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 24px;
  font-size: 13px;
  color: var(--el-text-color-regular);
  margin-bottom: 12px;
}
.backup-info-row b { color: var(--el-color-primary); }
.backup-config-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
</style>
