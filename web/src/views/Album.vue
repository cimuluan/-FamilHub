<template>
  <div class="page-container">
    <div class="page-header">
      <h2>家庭相册</h2>
      <el-button type="primary" @click="createDialog = true"><el-icon><Plus /></el-icon> 创建相册</el-button>
    </div>

    <div v-loading="loading" class="album-grid">
      <div v-for="item in list" :key="item.id" class="album-card" @click="openAlbum(item)">
        <div class="album-cover">
          <img v-if="item.cover" :src="item.cover" />
          <img v-else-if="item.photo_count > 0" :src="defaultCover" />
          <el-icon v-else size="48" color="var(--text-3)"><Picture /></el-icon>
          <el-button
            v-if="userStore.isParent"
            class="album-del-btn"
            type="danger"
            circle
            size="small"
            title="删除相册"
            @click.stop="handleDeleteAlbum(item)"
          >
            <el-icon><Delete /></el-icon>
          </el-button>
        </div>
        <div class="album-info">
          <h3>{{ item.name }}</h3>
          <p>{{ item.photo_count }} 张照片 · {{ item.creator_name }}</p>
        </div>
      </div>
      <el-empty v-if="!loading && list.length === 0" description="暂无相册" />
    </div>

    <!-- Create Dialog -->
    <el-dialog v-model="createDialog" title="创建相册" width="450">
      <el-form label-width="80px">
        <el-form-item label="相册名称"><el-input v-model="albumForm.name" /></el-form-item>
        <el-form-item label="描述"><el-input v-model="albumForm.description" type="textarea" :rows="2" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createDialog = false">取消</el-button>
        <el-button type="primary" @click="handleCreate">创建</el-button>
      </template>
    </el-dialog>

    <!-- Photos Dialog -->
    <el-dialog v-model="photoDialog" :title="currentAlbum?.name" width="900" @closed="photos = []">
      <div class="upload-bar">
        <el-select v-model="uploadCategory" filterable allow-create default-first-option placeholder="选择或输入分类" style="width: 220px">
          <el-option v-for="c in categories" :key="c" :label="c" :value="c" />
        </el-select>
        <el-upload
          :action="uploadAction"
          :headers="uploadHeaders"
          name="photos"
          :show-file-list="false"
          multiple
          :on-success="onUploadSuccess"
          :on-error="onUploadError"
          :before-upload="beforeUpload"
          :on-progress="onUploadProgress"
          accept="image/*,video/*"
          :http-request="queuedUploadRequest"
        >
          <el-button type="primary"><el-icon><Upload /></el-icon> 上传照片/视频</el-button>
        </el-upload>
        <span class="upload-hint">支持图片 / 视频，单个最大 2GB</span>
      </div>

      <div class="filter-bar" v-if="categories.length > 1">
        <el-tag
          v-for="c in categories"
          :key="c"
          :type="activeCategory === c ? 'primary' : 'info'"
          :effect="activeCategory === c ? 'dark' : 'plain'"
          class="filter-tag"
          @click="switchCategory(c)"
        >{{ c }}</el-tag>
      </div>

      <div class="photo-grid">
        <div v-for="p in photos" :key="p.id" class="photo-item">
          <div class="photo-thumb">
            <el-image v-if="isImage(p.url)" :src="p.url" :preview-src-list="imageList" :initial-index="imageIndex(p.url)" fit="cover" class="thumb-img" preview-teleported />
            <div v-else-if="isVideo(p.url)" class="video-thumb" @click="openVideoPreview(p)">
              <video :src="p.url + '#t=0.1'" preload="metadata" class="thumb-video" />
              <div class="play-overlay"><el-icon size="32"><VideoPlay /></el-icon></div>
            </div>
          </div>
          <div class="photo-meta">
            <span>{{ p.uploader_name }}</span>
            <el-tag size="small" type="info" effect="plain">{{ p.category }}</el-tag>
            <span class="meta-actions">
              <el-button text type="primary" size="small" title="下载" @click.stop="handleDownloadPhoto(p)"><el-icon><Download /></el-icon></el-button>
              <el-button v-if="userStore.isParent || p.uploader_id === userStore.user?.id" text type="danger" size="small" @click="handleDeletePhoto(p)">删除</el-button>
            </span>
          </div>
        </div>
      </div>
      <el-empty v-if="photos.length === 0" description="暂无照片" />
    </el-dialog>

    <!-- 视频预览弹窗 -->
    <el-dialog v-model="videoDialog" :title="videoFile?.name || '视频预览'" width="800" @closed="videoFile = null" append-to-body>
      <div class="video-preview-wrap">
        <!-- 全站统一播放器：单击 显示/隐藏控制条，双击 暂停/播放，左右滑动快进 -->
        <VideoPlayer v-if="videoFile" ref="videoPlayerRef" :src="videoFile.url" :tap-hint="true" />
        <div class="video-fullscreen-actions">
          <el-button type="primary" @click="enterVideoFullscreen">
            <el-icon><FullScreen /></el-icon>&nbsp;全屏播放（横屏放大）
          </el-button>
          <el-button @click="handleDownloadUrl(videoFile.url, videoFile.name)">
            <el-icon><Download /></el-icon>&nbsp;下载视频
          </el-button>
        </div>
      </div>
    </el-dialog>

    <!-- 传输进度面板（上传 + 下载） -->
    <TransferPanel
      :tasks="transfer.tasks.value"
      :is-busy="transfer.isBusy.value"
      :has-failed="transfer.hasFailed.value"
      :overall-percentage="transfer.overallPercentage.value"
      :uploading-count="transfer.uploadingCount.value"
      :downloading-count="transfer.downloadingCount.value"
      @clear="transfer.clearTasks"
    />
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import { useUserStore } from '@/stores/user'
import { useRealtime } from '@/composables/useRealtime'
import { useTransferCenter, queuedUploadRequest } from '@/composables/useTransferCenter'
import { album } from '@/api'
import { ElMessage, ElMessageBox } from 'element-plus'
import { VideoPlay, FullScreen, Download } from '@element-plus/icons-vue'
import dayjs from 'dayjs'
import VideoPlayer from '@/components/VideoPlayer.vue'
import TransferPanel from '@/components/TransferPanel.vue'

const userStore = useUserStore()
const { onEvent } = useRealtime()

// ---- 传输中心（上传 + 下载任务统一管理） ----
const transfer = useTransferCenter()
const beforeUpload = transfer.beforeUpload
const onUploadProgress = transfer.onUploadProgress
const list = ref([])
const loading = ref(false)
const createDialog = ref(false)
const photoDialog = ref(false)
const currentAlbum = ref(null)
const photos = ref([])
const categories = ref([])
const activeCategory = ref('')
const uploadCategory = ref('未分类')
const videoDialog = ref(false)
const videoFile = ref(null)
const videoPlayerRef = ref(null)   // 统一播放器实例（VideoPlayer）

// ---- 全屏（横屏）由 VideoPlayer 组件负责，这里只保留按钮入口 ----
const enterVideoFullscreen = async () => {
  if (!videoPlayerRef.value) return
  await videoPlayerRef.value.enterFullscreen()
}

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'ico', 'tiff']
const VIDEO_EXTS = ['mp4', 'mov', 'avi', 'mkv', 'webm', 'flv', 'wmv', 'm4v', '3gp', 'mpeg', 'mpg']

const getExt = (url = '') => {
  const clean = url.split('?')[0].split('#')[0]
  const parts = clean.split('.')
  return parts.length > 1 ? parts.pop().toLowerCase() : ''
}
const isImage = (url) => IMAGE_EXTS.includes(getExt(url))
const isVideo = (url) => VIDEO_EXTS.includes(getExt(url))

const imageList = computed(() => photos.value.filter(p => isImage(p.url)).map(p => p.url))
const imageIndex = (url) => {
  const idx = imageList.value.indexOf(url)
  return idx >= 0 ? idx : 0
}

const openVideoPreview = (p) => {
  videoFile.value = { url: p.url, name: p.uploader_name ? `${p.uploader_name}的视频` : '视频预览' }
  videoDialog.value = true
}

const albumForm = reactive({ name: '', description: '' })
const uploadHeaders = computed(() => ({ Authorization: `Bearer ${localStorage.getItem('token')}` }))
const uploadAction = computed(() => {
  const id = currentAlbum.value?.id
  if (!id) return ''
  return `/api/album/${id}/upload?category=${encodeURIComponent(uploadCategory.value || '未分类')}`
})

const defaultCover = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect fill="#f5f7fa" width="200" height="150"/></svg>')

const loadData = async () => {
  loading.value = true
  try {
    const res = await album.list()
    list.value = res.data
  } finally {
    loading.value = false
  }
}

const handleCreate = async () => {
  if (!albumForm.name) { ElMessage.warning('请输入相册名称'); return }
  await album.create(albumForm)
  ElMessage.success('创建成功')
  createDialog.value = false
  albumForm.name = ''
  albumForm.description = ''
  loadData()
}

const handleDeleteAlbum = async (item) => {
  try {
    await ElMessageBox.confirm(
      `确定删除相册「${item.name}」吗？该相册内的 ${item.photo_count} 张照片将一并删除，且不可恢复。`,
      '删除相册',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消', confirmButtonClass: 'el-button--danger' }
    )
  } catch {
    return
  }
  await album.delete(item.id)
  ElMessage.success('相册已删除')
  loadData()
}

const openAlbum = async (item) => {
  currentAlbum.value = item
  activeCategory.value = ''
  photoDialog.value = true
  await loadPhotos()
}

const loadPhotos = async () => {
  if (!currentAlbum.value) return
  const params = { pageSize: 200 }
  if (activeCategory.value) params.category = activeCategory.value
  const res = await album.photos(currentAlbum.value.id, params)
  photos.value = res.data.list
  categories.value = res.data.categories || []
  if (!uploadCategory.value || !categories.value.includes(uploadCategory.value)) {
    uploadCategory.value = activeCategory.value || '未分类'
  }
}

const switchCategory = async (c) => {
  activeCategory.value = activeCategory.value === c ? '' : c
  await loadPhotos()
}

const onUploadSuccess = (response, uploadFile) => {
  transfer.markUploadSuccess(uploadFile)
  // 全部上传任务结束后才提示并刷新（避免多文件时反复刷新）
  if (transfer.uploadingCount.value === 0) {
    if (transfer.hasFailed.value) {
      ElMessage.warning('上传结束，部分文件上传失败，请重试失败的文件')
    } else {
      ElMessage.success('全部上传完成')
    }
    loadPhotos()
    loadData()
  }
}

const onUploadError = (err, uploadFile) => {
  transfer.markUploadError(uploadFile)
  let msg = '上传失败，请检查网络后重试'
  try {
    const data = err && err.response ? err.response.data : null
    if (data && data.message) msg = data.message
    else if (err && err.status === 413) msg = '文件过大，单个请控制在 2GB 以内'
  } catch (e) {}
  ElMessage.error(`「${uploadFile?.name || '文件'}」${msg}`)
  if (transfer.uploadingCount.value === 0) {
    loadPhotos()
    loadData()
  }
}

// ---- 下载（网页端带进度；安卓端走原生系统下载） ----
const handleDownloadUrl = async (url, name) => {
  if (!url) return
  let filename = name ? String(name) : ''
  const urlName = decodeURIComponent(url.split('/').pop() || '')
  // 名称没有扩展名时（如"某某的视频"），从 URL 补上，保证可打开
  if (filename && !/\.[a-z0-9]{1,6}$/i.test(filename)) {
    const ext = urlName.match(/\.[a-z0-9]{1,6}$/i)
    if (ext) filename += ext[0]
  }
  if (!filename) filename = urlName || '文件'
  if (window.Android && window.Android.download) {
    window.Android.download(`${window.location.origin}${url}`, filename)
    return
  }
  const ok = await transfer.downloadFile({ url, filename })
  if (!ok) ElMessage.error(`「${filename}」下载失败，请重试`)
}

const handleDownloadPhoto = (p) => {
  handleDownloadUrl(p.url, null)
}

// 上传/下载进行中关闭页面时给出浏览器级警告
const beforeUnloadHandler = (e) => {
  if (transfer.isBusy.value) {
    e.preventDefault()
    e.returnValue = ''
  }
}

const handleDeletePhoto = async (p) => {
  await ElMessageBox.confirm('确定删除这张照片吗？', '提示', { type: 'warning' })
  await album.deletePhoto(p.id)
  ElMessage.success('已删除')
  if (currentAlbum.value) openAlbum(currentAlbum.value)
  loadData()
}

onMounted(() => {
  loadData()
  onEvent('album', () => {
    loadData()
    if (currentAlbum.value) loadPhotos()
  })
  window.addEventListener('beforeunload', beforeUnloadHandler)
})

onUnmounted(() => {
  window.removeEventListener('beforeunload', beforeUnloadHandler)
})
</script>

<style scoped lang="scss">
.album-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px; }
.album-card {
  position: relative;
  background: var(--bg-elevated); border-radius: var(--radius-md); overflow: hidden; box-shadow: var(--shadow-2); cursor: pointer;
  transition: all 0.2s; &:hover { box-shadow: var(--shadow-2); transform: translateY(-2px); }
  .album-cover { position: relative; height: 160px; background: var(--bg-page); display: flex; align-items: center; justify-content: center; overflow: hidden;
    img { width: 100%; height: 100%; object-fit: cover; }
  }
  .album-info { padding: 12px 16px; h3 { font-size: 15px; margin-bottom: 4px; } p { font-size: 12px; color: var(--text-3); } }
}
.album-del-btn {
  position: absolute; top: 8px; right: 8px; z-index: 2;
  opacity: 0; transition: opacity 0.2s;
  box-shadow: var(--shadow-2);
}
.album-card:hover .album-del-btn { opacity: 1; }
.photo-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; max-height: 500px; overflow-y: auto; }
.photo-item {
  .photo-thumb { width: 100%; height: 150px; border-radius: var(--radius-sm); overflow: hidden; background: var(--bg-page); }
  .thumb-img { width: 100%; height: 150px; border-radius: var(--radius-sm); display: block; }
  .video-thumb { position: relative; width: 100%; height: 150px; cursor: pointer;
    .thumb-video { width: 100%; height: 100%; object-fit: cover; display: block; }
    .play-overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      background: rgba(0,0,0,0.3); color: #fff; transition: background 0.2s;
      &:hover { background: rgba(0,0,0,0.45); }
    }
  }
  .photo-meta { display: flex; justify-content: space-between; align-items: center; margin-top: 4px; font-size: 12px; color: var(--text-3); gap: 4px;
    .meta-actions { display: inline-flex; align-items: center; gap: 0; margin-left: auto; flex-shrink: 0; }
  }
}
.video-preview-wrap { display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 12px; min-height: 200px;
  position: relative;
  /* 播放器本体（VideoPlayer 根元素）：限制高度，圆角沿用原样式 */
  .vp-wrap { width: 100%; max-height: 70vh; border-radius: var(--radius-sm); overflow: hidden; }
  .video-fullscreen-actions { display: flex; justify-content: center; }
}
/* 滑动快进/快退提示 */
.seek-hint {
  position: absolute; left: 50%; top: 42%; transform: translate(-50%, -50%);
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  pointer-events: none; z-index: 10;
  .seek-hint-text {
    font-size: 20px; font-weight: 700; color: #fff;
    background: rgba(0, 0, 0, 0.62); padding: 6px 16px; border-radius: 999px;
    white-space: nowrap;
  }
  .seek-hint-bar {
    width: 200px; height: 5px; border-radius: 999px; background: rgba(255, 255, 255, 0.28); overflow: hidden;
    .seek-hint-fill { height: 100%; background: var(--family-primary); border-radius: 999px; transition: width 0.08s linear; }
  }
}
.seek-fade-enter-active, .seek-fade-leave-active { transition: opacity 0.15s ease; }
.seek-fade-enter-from, .seek-fade-leave-to { opacity: 0; }
.upload-bar { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; flex-wrap: wrap;
  .upload-hint { font-size: 12px; color: var(--text-3); }
}
.filter-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
.filter-tag { cursor: pointer; user-select: none; }

@media (max-width: 768px) {
  .album-grid { grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .album-card .album-cover { height: 120px; }
  .photo-grid { grid-template-columns: repeat(2, 1fr); gap: 8px; }
  .upload-bar { flex-direction: column; align-items: stretch; }
  .album-del-btn { opacity: 1; }
}
</style>
