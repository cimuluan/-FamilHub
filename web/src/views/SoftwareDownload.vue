<template>
  <div class="software-page">
    <div class="page-head">
      <div class="head-text">
        <h2>软件下载</h2>
        <p class="sub">获取「吾家」与「吾家影院」各端安装包（App / Windows / 影院电脑端 / 影院移动端 / 影院 TV端）</p>
      </div>
      <el-button v-if="userStore.isAdmin" type="primary" :icon="UploadFilled" @click="openUpload">
        上传新版本
      </el-button>
    </div>

    <el-alert v-if="userStore.isAdmin" type="info" :closable="false" style="margin-bottom: 16px">
      上传后自动上架，家庭成员即可下载。这里供手动下载安装；安卓 App 的「打开即弹窗更新」
      仍走「系统设置 → APP 更新推送」，两者互不干扰。
    </el-alert>

    <el-row :gutter="16" class="platform-grid">
      <el-col v-for="card in platformCards" :key="card.key" :xs="24" :sm="12" :md="8">
        <div class="card-box platform-card">
          <div class="pc-head">
            <div class="pc-icon" :class="card.key">
              <el-icon :size="30">
                <Iphone v-if="card.key === 'android' || card.key === 'cinema_mobile'" />
                <Monitor v-else-if="card.key === 'windows' || card.key === 'cinema_pc'" />
                <Film v-else />
              </el-icon>
            </div>
            <div class="pc-meta">
              <div class="pc-title">
                {{ card.label }}
                <el-tag v-if="card.latest" type="success" size="small" round>最新 v{{ card.latest.version_name }}</el-tag>
                <el-tag v-else type="info" size="small" round>暂无版本</el-tag>
              </div>
              <div class="pc-desc">{{ card.desc }}</div>
            </div>
          </div>

          <div v-if="card.latest" class="pc-body">
            <div class="pc-notes">{{ card.latest.update_notes || '本次更新未填写说明' }}</div>
            <div class="pc-stats">
              <span>{{ card.latest.size_text || formatSize(card.latest.file_size) }}</span>
              <span>{{ card.latest.create_time }}</span>
              <span v-if="userStore.isAdmin">{{ card.latest.download_count }} 次下载</span>
            </div>
            <div v-if="userStore.isAdmin" class="pc-file">
              <el-icon><Document /></el-icon>
              <span class="filename">{{ card.latest.file_name }}</span>
            </div>
            <el-button type="primary" :icon="Download" style="width: 100%" @click="doDownload(card.latest)">
              下载最新版
            </el-button>
          </div>
          <div v-else class="pc-body">
            <div class="pc-notes empty">管理员还没有上传该平台的安装包</div>
            <el-button disabled style="width: 100%">暂无可下载版本</el-button>
          </div>
        </div>
      </el-col>
    </el-row>

    <p v-if="!userStore.isAdmin" class="member-tip">如需历史版本或安装遇到问题，请联系管理员</p>

    <!-- 历史版本只给管理员看：成员只需要下载最新版 -->
    <div v-if="userStore.isAdmin" class="card-box">
      <div class="card-header">
        <h3>历史版本</h3>
        <el-button text @click="loadList">刷新</el-button>
      </div>

      <el-table :data="list" v-loading="loading" style="width: 100%">
        <el-table-column label="平台" width="140">
          <template #default="{ row }">
            <el-tag :type="row.platform === 'android' ? 'success' : 'primary'" size="small">
              {{ platformLabel(row.platform) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="version_name" label="版本" width="100">
          <template #default="{ row }">v{{ row.version_name }}</template>
        </el-table-column>
        <el-table-column prop="update_notes" label="更新说明" min-width="160" show-overflow-tooltip>
          <template #default="{ row }">
            {{ row.update_notes || '—' }}
          </template>
        </el-table-column>
        <el-table-column prop="file_name" label="文件" min-width="180" show-overflow-tooltip />
        <el-table-column label="大小" width="100">
          <template #default="{ row }">{{ row.size_text || formatSize(row.file_size) }}</template>
        </el-table-column>
        <el-table-column label="下载次数" width="90" align="center">
          <template #default="{ row }">{{ row.download_count }}</template>
        </el-table-column>
        <el-table-column v-if="userStore.isAdmin" label="状态" width="90">
          <template #default="{ row }">
            <el-tag v-if="row.is_published" type="success" size="small">已上架</el-tag>
            <el-tag v-else type="info" size="small">已下架</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="create_time" label="上传时间" width="160" />
        <el-table-column label="操作" width="200" fixed="right">
          <template #default="{ row }">
            <el-button size="small" type="primary" link :icon="Download" @click="doDownload(row)">下载</el-button>
            <template v-if="userStore.isAdmin">
              <el-button size="small" link @click="togglePublish(row)">
                {{ row.is_published ? '下架' : '上架' }}
              </el-button>
              <el-button size="small" type="danger" link @click="handleDelete(row)">删除</el-button>
            </template>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="还没有上传任何安装包" :image-size="70" />
        </template>
      </el-table>
    </div>

    <!-- 上传新版本 -->
    <el-dialog v-model="uploadVisible" title="上传新版本" width="540px" :close-on-click-modal="false">
      <el-form :model="uploadForm" label-width="90px">
        <el-form-item label="平台">
          <el-radio-group v-model="uploadForm.platform" @change="onPlatformChange">
            <el-radio v-for="p in platforms" :key="p.key" :value="p.key">{{ p.label }}</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="版本号">
          <el-input v-model="uploadForm.version_name" placeholder="如 2.4.0" style="width: 200px" />
        </el-form-item>
        <el-form-item label="版本序号">
          <el-input-number v-model="uploadForm.version_code" :min="0" :step="1" />
          <span class="hint">纯数字，用于排序判断新旧；留 0 则按上传时间排序</span>
        </el-form-item>
        <el-form-item label="更新说明">
          <el-input v-model="uploadForm.update_notes" type="textarea" :rows="3" placeholder="本次更新内容…" />
        </el-form-item>
        <el-form-item label="安装包">
          <el-upload
            ref="uploadRef"
            :auto-upload="false"
            :limit="1"
            :accept="currentAccept"
            :on-change="onFileChange"
            :on-remove="onFileRemove"
          >
            <el-button type="primary" plain>选择文件</el-button>
            <template #tip>
              <div class="el-upload__tip">{{ currentAcceptTip }}</div>
            </template>
          </el-upload>
        </el-form-item>
        <el-form-item v-if="uploading">
          <el-progress :percentage="uploadPercent" :stroke-width="14" striped style="width: 100%" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="uploadVisible = false">取消</el-button>
        <el-button type="primary" :loading="uploading" @click="submitUpload">上传并上架</el-button>
      </template>
    </el-dialog>

    <!-- 传输进度面板（下载安装包时显示进度） -->
    <TransferPanel
      :tasks="transfer.tasks.value"
      :is-busy="transfer.isBusy.value"
      :has-failed="transfer.hasFailed.value"
      :overall-percentage="transfer.overallPercentage.value"
      :uploading-count="transfer.uploadingCount.value"
      :downloading-count="transfer.downloadingCount.value"
      @clear="transfer.clearTasks"
      @cancel="onCancelTask"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { UploadFilled, Download, Document, Iphone, Monitor, Film } from '@element-plus/icons-vue'
import { useUserStore } from '@/stores/user'
import { software } from '@/api'
import TransferPanel from '@/components/TransferPanel.vue'
import { useTransferCenter } from '@/composables/useTransferCenter'

const userStore = useUserStore()
const transfer = useTransferCenter()

const loading = ref(false)
const list = ref([])
const platforms = ref([
  { key: 'android', label: '安卓 App', accept: '.apk', exts: ['.apk'] },
  { key: 'windows', label: 'Windows 客户端', accept: '.exe,.msi,.zip,.7z,.rar', exts: ['.exe', '.msi', '.zip', '.7z', '.rar'] },
  { key: 'cinema_pc', label: '吾家影院 · 电脑端', accept: '.exe,.msi,.zip,.7z,.rar', exts: ['.exe', '.msi', '.zip', '.7z', '.rar'] },
  { key: 'cinema_mobile', label: '吾家影院 · 移动端', accept: '.apk', exts: ['.apk'] },
  { key: 'cinema_tv', label: '吾家影院 · TV端', accept: '.apk', exts: ['.apk'] }
])

const uploadVisible = ref(false)
const uploading = ref(false)
const uploadPercent = ref(0)
const uploadRef = ref()
const uploadForm = ref({ platform: 'android', version_name: '', version_code: 0, update_notes: '', file: null })

const PLATFORM_DESC = {
  android: '手机端 App，下载后按提示安装即可',
  windows: '电脑端客户端，支持压缩包与安装程序',
  cinema_pc: '吾家影院电脑端，内含影院直达方式',
  cinema_mobile: '吾家影院手机端安装包',
  cinema_tv: '吾家影院 TV端安装包，适合电视盒子'
}

const platformCards = computed(() =>
  platforms.value.map(p => ({
    key: p.key,
    label: p.label,
    desc: PLATFORM_DESC[p.key] || '',
    latest: list.value.find(r => r.platform === p.key && r.is_published === 1) || null
  }))
)

const currentPlatform = computed(() => platforms.value.find(p => p.key === uploadForm.value.platform))
const currentAccept = computed(() => currentPlatform.value?.accept || '')
const currentAcceptTip = computed(() => {
  const p = currentPlatform.value
  if (!p) return ''
  return `仅支持 ${p.exts.join(' / ')}，单个文件最大 1GB`
})

const platformLabel = (key) => platforms.value.find(p => p.key === key)?.label || key

const formatSize = (bytes) => {
  const b = Number(bytes) || 0
  if (b < 1024) return b + ' B'
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB'
  if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB'
  return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB'
}

const loadPlatforms = async () => {
  try {
    const res = await software.platforms()
    if (Array.isArray(res?.data) && res.data.length) platforms.value = res.data
  } catch {
    // 接口失败就用内置兜底配置，不影响页面
  }
}

const loadList = async () => {
  loading.value = true
  try {
    const res = await software.list()
    list.value = Array.isArray(res?.data) ? res.data : []
  } catch {
    list.value = []
  } finally {
    loading.value = false
  }
}

// 下载：App 壳内走原生下载器（能存到系统下载目录），网页端走传输面板显示实时进度
const doDownload = async (row) => {
  if (!row) return
  // 下架版本只有管理员能下
  if (!row.is_published && !userStore.isAdmin) {
    return ElMessage.warning('该版本已下架')
  }
  const url = software.downloadUrl(row.id)
  const filename = row.file_name
  if (window.Android && window.Android.download) {
    window.Android.download(`${window.location.origin}${url}`, filename)
    ElMessage.success('已开始下载，可在通知栏查看进度')
    setTimeout(loadList, 1500)
    return
  }
  // 网页端：fetch 流式下载，进度在传输面板展示；文件过大又不能流式落盘时退回原生下载
  const ok = await transfer.downloadFile({
    url,
    filename,
    expectedSize: row.file_size || 0,
    nativeFallback: () => {
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      ElMessage.success('文件较大，已交给浏览器下载，请在下载列表查看进度')
    }
  })
  if (!ok) ElMessage.error(`「${filename}」下载失败，请重试`)
  setTimeout(loadList, 1500)
}

const onCancelTask = (uid) => {
  transfer.cancelTask(uid)
  ElMessage.info('已取消下载')
}

const openUpload = () => {
  uploadForm.value = { platform: 'android', version_name: '', version_code: 0, update_notes: '', file: null }
  uploadPercent.value = 0
  uploadRef.value?.clearFiles()
  uploadVisible.value = true
}

const onPlatformChange = () => {
  // 换了平台，已选文件的格式很可能不再合法，直接清掉
  uploadForm.value.file = null
  uploadRef.value?.clearFiles()
}

const onFileChange = (file) => {
  uploadForm.value.file = file
}

const onFileRemove = () => {
  uploadForm.value.file = null
}

const submitUpload = async () => {
  const f = uploadForm.value
  if (!f.version_name.trim()) return ElMessage.warning('请填写版本号')
  if (!f.file?.raw) return ElMessage.warning('请选择安装包文件')

  const name = f.file.name || ''
  const ext = name.slice(name.lastIndexOf('.')).toLowerCase()
  const allowed = currentPlatform.value?.exts || []
  if (allowed.length && !allowed.includes(ext)) {
    return ElMessage.error(`${currentPlatform.value.label}只支持 ${allowed.join(' / ')} 格式`)
  }

  const fd = new FormData()
  fd.append('platform', f.platform)
  fd.append('version_name', f.version_name.trim())
  fd.append('version_code', String(f.version_code || 0))
  fd.append('update_notes', f.update_notes || '')
  fd.append('file', f.file.raw)

  uploading.value = true
  uploadPercent.value = 0
  try {
    await software.upload(fd, (e) => {
      if (e?.total) uploadPercent.value = Math.round((e.loaded / e.total) * 100)
    })
    ElMessage.success('上传成功，已上架')
    uploadVisible.value = false
    await loadList()
  } finally {
    uploading.value = false
  }
}

const togglePublish = async (row) => {
  await software.publish(row.id, row.is_published ? 0 : 1)
  ElMessage.success(row.is_published ? '已下架' : '已上架')
  loadList()
}

const handleDelete = async (row) => {
  try {
    await ElMessageBox.confirm(`确定删除 v${row.version_name}（${row.file_name}）？文件会一并删除。`, '删除确认', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  await software.remove(row.id)
  ElMessage.success('已删除')
  loadList()
}

onMounted(async () => {
  await loadPlatforms()
  loadList()
})
</script>

<style scoped>
.software-page {
  padding: 4px;
}

.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.page-head h2 {
  margin: 0 0 4px;
  font-size: 20px;
  color: var(--text-1);
}

.sub {
  margin: 0;
  font-size: 13px;
  color: var(--text-3);
}

.platform-grid {
  margin-bottom: 16px;
}

.platform-card {
  height: 100%;
}

.pc-head {
  display: flex;
  gap: 14px;
  align-items: center;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border);
}

.pc-icon {
  width: 54px;
  height: 54px;
  border-radius: var(--radius-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  flex-shrink: 0;
}

.pc-icon.android {
  background: linear-gradient(135deg, var(--success), #3aa01f);
}

.pc-icon.windows {
  background: linear-gradient(135deg, #2e86de, #1b5fa8);
}

/* 吾家影院三端：青黛色系 */
.pc-icon.cinema_pc,
.pc-icon.cinema_mobile,
.pc-icon.cinema_tv {
  background: linear-gradient(135deg, #5fa9b8, #2f6d7a);
}

.pc-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-1);
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pc-desc {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 4px;
}

.pc-body {
  padding-top: 14px;
}

.pc-notes {
  font-size: 13px;
  color: var(--text-2);
  line-height: 1.6;
  min-height: 42px;
  white-space: pre-wrap;
  word-break: break-word;
}

.pc-notes.empty {
  color: var(--text-3);
}

.pc-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 12px;
  color: var(--text-3);
  margin: 10px 0;
}

.pc-file {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
  background: var(--bg-page);
  border-radius: 6px;
  padding: 7px 10px;
  margin-bottom: 12px;
  overflow: hidden;
}

.pc-file .filename {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}

.card-header h3 {
  margin: 0;
  font-size: 16px;
  color: var(--text-1);
}

.hint {
  margin-left: 12px;
  font-size: 12px;
  color: var(--text-3);
}

.member-tip {
  margin: 0;
  font-size: 12px;
  color: var(--text-3);
  text-align: center;
}
</style>
