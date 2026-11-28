<script setup>
import { ref, computed, onMounted } from 'vue'
import { api, uploadFiles, getPToken } from '../api'

// upload = 上传本地视频 | importGroup = 投稿整个合集 | importFiles = 投稿单个视频
const mode = ref('upload')
const title = ref('')
const files = ref([])
const uploading = ref(false)
const percent = ref(0)
const doneMsg = ref('')
const err = ref('')

// —— 投稿整个合集：我的片库按作品自动归组，一键勾选整组 ——
const myGroups = ref([])
const selGroups = ref([]) // group key 数组
// —— 投稿单个视频：逐个文件勾选（含隐私片）——
const myFiles = ref([])
const selFiles = ref([])

const myLoading = ref(false)

const VIDEO_RE = /\.(mp4|mkv|avi|mov|wmv|flv|webm|ts|m2ts|rmvb|rm|3gp|m4v|ogv)$/i

const pick = (e) => {
  err.value = ''
  doneMsg.value = ''
  const list = Array.from(e.target.files || [])
  const bad = list.filter((f) => !VIDEO_RE.test(f.name))
  if (bad.length) err.value = `以下不是视频文件，已忽略：${bad.map((f) => f.name).join('、')}`
  files.value = list.filter((f) => VIDEO_RE.test(f.name))
}

const loadImportData = async () => {
  myLoading.value = true
  err.value = ''
  try {
    // 普通片库（按作品归组）；已解锁隐私片库时把隐私合集也并入
    const data = await api('/media/library')
    let groups = (data.groups || []).slice()
    if (getPToken()) {
      try {
        const prv = await api('/privacy/library')
        groups = groups.concat(prv.groups || [])
      } catch { /* 隐私库加载失败不影响普通合集 */ }
    }
    myGroups.value = groups
    myFiles.value = await api('/media/my-files')
  } catch (e) {
    err.value = e.message
  } finally {
    myLoading.value = false
  }
}

onMounted(() => { if (mode.value !== 'upload') loadImportData() })
const switchMode = (m) => {
  mode.value = m
  err.value = ''
  doneMsg.value = ''
  if (m !== 'upload' && !myGroups.value.length) loadImportData()
}

const toggleGroup = (g) => {
  const i = selGroups.value.indexOf(g.key)
  if (i >= 0) selGroups.value.splice(i, 1)
  else selGroups.value.push(g.key)
}
const toggleFile = (f) => {
  const i = selFiles.value.indexOf(f.id)
  if (i >= 0) selFiles.value.splice(i, 1)
  else selFiles.value.push(f.id)
}

const shareStatusText = (st) =>
  st === 1 ? '已上架' : st === 2 ? '未通过审核' : st === 0 ? '审核中' : ''
const shareStatusClass = (st) =>
  st === 1 ? 'ok' : st === 2 ? 'bad' : 'pending'

const totalSize = computed(() =>
  files.value.reduce((s, f) => s + f.size, 0))
const selGroupRows = computed(() =>
  myGroups.value.filter((g) => selGroups.value.includes(g.key)))
const selGroupCount = computed(() =>
  selGroupRows.value.reduce((s, g) => s + (g.count || g.episodes?.length || 0), 0))
const selGroupSize = computed(() =>
  selGroupRows.value.reduce((s, g) => s + Number(g.total_size || 0), 0))
const selFileRows = computed(() =>
  myFiles.value.filter((f) => selFiles.value.includes(f.id)))
const selFileTotal = computed(() =>
  selFileRows.value.reduce((s, f) => s + Number(f.file_size || 0), 0))
const fmtSize = (n) => {
  n = Number(n || 0)
  if (n > 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GB'
  if (n > 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MB'
  return Math.max(1, Math.round(n / 1024)) + ' KB'
}

const submitUpload = async () => {
  if (!files.value.length) { err.value = '请先选择要上传的视频文件'; return }
  uploading.value = true
  err.value = ''
  doneMsg.value = ''
  percent.value = 0
  try {
    // 1) 上传到自己的私有云盘（is_privacy=0，不是加密片）
    const uploaded = await uploadFiles(files.value, '', (p) => { percent.value = p })
    const fileIds = uploaded.map((f) => f.id)
    // 2) 共享给全站：所有人都能在共享片库看到
    await api('/media/share', {
      method: 'POST',
      body: { fileIds, title: title.value.trim() || undefined }
    })
    doneMsg.value = `已提交 ${fileIds.length} 个视频${title.value.trim() ? `（合集「${title.value.trim()}」）` : ''}，等待审核通过后上架`
    files.value = []
    title.value = ''
  } catch (e) {
    err.value = e.message
  } finally {
    uploading.value = false
  }
}

// 整组合集一键投稿：不用一个一个点
const submitGroups = async () => {
  if (!selGroups.value.length) { err.value = '请先勾选要投稿的合集'; return }
  uploading.value = true
  err.value = ''
  doneMsg.value = ''
  try {
    const ids = selGroupRows.value.flatMap((g) => (g.episodes || []).map((e) => e.id))
    const res = await api('/media/share', { method: 'POST', body: { fileIds: ids } })
    doneMsg.value = `已投稿 ${selGroups.value.length} 个合集（共 ${res.shared || ids.length} 个视频），等待审核通过后上架`
    selGroups.value = []
  } catch (e) {
    err.value = e.message
  } finally {
    uploading.value = false
  }
}

const submitFiles = async () => {
  if (!selFiles.value.length) { err.value = '请先勾选要投稿的视频'; return }
  uploading.value = true
  err.value = ''
  doneMsg.value = ''
  try {
    const res = await api('/media/share', {
      method: 'POST',
      body: { fileIds: selFiles.value, title: title.value.trim() || undefined }
    })
    doneMsg.value = `已投稿 ${res.shared || selFiles.value.length} 个视频${title.value.trim() ? `（合集「${title.value.trim()}」）` : ''}，等待审核通过后上架`
    selFiles.value = []
    title.value = ''
  } catch (e) {
    err.value = e.message
  } finally {
    uploading.value = false
  }
}

const submit = () =>
  mode.value === 'upload' ? submitUpload()
  : mode.value === 'importGroup' ? submitGroups()
  : submitFiles()

const canSubmit = computed(() =>
  uploading.value ||
  (mode.value === 'upload' && !files.value.length) ||
  (mode.value === 'importGroup' && !selGroups.value.length) ||
  (mode.value === 'importFiles' && !selFiles.value.length))
const submitText = computed(() => {
  if (uploading.value) return mode.value === 'upload' ? '上传中…' : '提交中…'
  return mode.value === 'upload' ? '投稿并提交审核'
    : mode.value === 'importGroup' ? '合集投稿并提交审核'
    : '投稿并提交审核'
})
</script>

<template>
  <main class="upload-page">
    <section class="up-card">
      <h1>视频投稿 · 分享给全家</h1>
      <p class="desc">
        视频存在<strong>你自己的私有云盘</strong>并标记为共享，审核通过后所有家庭成员都能在「共享片库」观看，但只有你能管理这些文件；随时可以在「个人空间 → 我的投稿」下架。
      </p>

      <div class="mode-tabs">
        <button :class="{ on: mode === 'upload' }" @click="switchMode('upload')">上传本地视频</button>
        <button :class="{ on: mode === 'importGroup' }" @click="switchMode('importGroup')">投稿整个合集</button>
        <button :class="{ on: mode === 'importFiles' }" @click="switchMode('importFiles')">投稿单个视频</button>
      </div>

      <label v-if="mode !== 'importGroup'" class="field">
        <span>合集名（可选）</span>
        <input v-model="title" type="text" placeholder="如：妈妈收藏的老电影" />
        <small>填写后这些视频会归到同一部合集；不填则按文件名自动识别作品名和集号</small>
      </label>
      <p v-else class="group-hint">
        直接勾选私有云盘里<strong>已经归好合集</strong>的作品，整组一键投稿，不用一个一个点。
      </p>

      <template v-if="mode === 'upload'">
        <label class="dropzone" :class="{ 'has-files': files.length }">
          <input type="file" multiple accept="video/*,.mp4,.mkv,.avi,.mov,.webm,.ts,.wmv,.flv" @change="pick" />
          <template v-if="!files.length">
            <p class="dz-icon">⬆</p>
            <p>点击选择视频文件（可多选）</p>
            <small>文件名带集号更容易自动分集，如「老电影 第01集.mp4」「老电影 S01E02.mp4」</small>
          </template>
          <template v-else>
            <p class="dz-icon">✓</p>
            <p>已选 {{ files.length }} 个文件，共 {{ fmtSize(totalSize) }}</p>
            <small>点击可重新选择</small>
          </template>
        </label>

        <ul v-if="files.length" class="file-list">
          <li v-for="f in files" :key="f.name + f.size">{{ f.name }} <em>{{ fmtSize(f.size) }}</em></li>
        </ul>

        <div v-if="uploading && mode === 'upload'" class="bar">
          <div class="bar-fill" :style="{ width: percent + '%' }"></div>
        </div>
        <p v-if="uploading && mode === 'upload'" class="bar-text">上传中… {{ percent }}%</p>
      </template>

      <template v-else-if="mode === 'importGroup'">
        <p v-if="myLoading" class="state">片库加载中…</p>
        <template v-else>
          <p v-if="!myGroups.length" class="state">你的片库还没有合集，先切到「上传本地视频」传几个吧</p>
          <div v-else class="my-list">
            <label
              v-for="g in myGroups" :key="g.key"
              class="my-item group-item" :class="{ sel: selGroups.includes(g.key) }"
            >
              <input type="checkbox" :checked="selGroups.includes(g.key)" @change="toggleGroup(g)" />
              <span class="g-main">
                <span class="my-name" :title="g.title">{{ g.title }}<i v-if="g.key.startsWith('prv_')" class="prv-dot">🔒</i></span>
                <small class="g-sub">{{ g.count }} 集 · {{ fmtSize(g.total_size) }}<template v-if="g.uploaders?.length"> · 来自 {{ g.uploaders.join('、') }}</template></small>
              </span>
              <span v-if="shareStatusText(g.sharedStatus)" class="tag" :class="shareStatusClass(g.sharedStatus)">{{ shareStatusText(g.sharedStatus) }}</span>
            </label>
          </div>
          <p v-if="selGroups.length" class="sel-count">
            已选 {{ selGroups.length }} 个合集、共 {{ selGroupCount }} 个视频（{{ fmtSize(selGroupSize) }}）
          </p>
          <small class="privacy-note">🔒 隐私片也能投稿：解锁私有片库后这里的隐私合集也会出现；审核通过后对全家开放，下架后自动恢复加密</small>
        </template>
      </template>

      <template v-else>
        <p v-if="myLoading" class="state">片库加载中…</p>
        <template v-else>
          <p v-if="!myFiles.length" class="state">你的片库还没有视频，先切到「上传本地视频」传几个吧</p>
          <div v-else class="my-list">
            <label
              v-for="f in myFiles" :key="f.id"
              class="my-item" :class="{ sel: selFiles.includes(f.id) }"
            >
              <input type="checkbox" :checked="selFiles.includes(f.id)" @change="toggleFile(f)" />
              <span class="my-name" :title="f.file_name">{{ f.file_name }}</span>
              <span v-if="f.is_privacy" class="tag privacy">🔒 隐私</span>
              <span v-if="shareStatusText(f.is_shared ? Number(f.share_status) : (Number(f.share_status) === 2 ? 2 : -1))" class="tag" :class="shareStatusClass(f.is_shared ? Number(f.share_status) : (Number(f.share_status) === 2 ? 2 : -1))">{{ shareStatusText(f.is_shared ? Number(f.share_status) : (Number(f.share_status) === 2 ? 2 : -1)) }}</span>
              <em class="my-size">{{ fmtSize(Number(f.file_size || 0)) }}</em>
            </label>
          </div>
          <p v-if="selFiles.length" class="sel-count">已选 {{ selFiles.length }} 个视频，共 {{ fmtSize(selFileTotal) }}</p>
          <small class="privacy-note">🔒 隐私片也能投稿：审核通过后会在共享片库上架并对全家开放，属主下架后自动恢复加密</small>
        </template>
      </template>

      <p v-if="err" class="err">{{ err }}</p>
      <p v-if="doneMsg" class="done">{{ doneMsg }} <router-link to="/">去看看 →</router-link></p>

      <button class="btn-primary" :disabled="canSubmit" @click="submit">{{ submitText }}</button>
    </section>
  </main>
</template>

<style scoped>
.upload-page {
  min-height: calc(100vh - 60px);
  display: grid;
  place-items: start center;
  padding: var(--sp-6) var(--sp-4);
  padding-top: calc(var(--sp-6) + env(safe-area-inset-top));
}
.up-card {
  width: min(560px, 94vw);
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-2);
  padding: var(--sp-5);
  display: flex;
  flex-direction: column;
  gap: var(--sp-4);
}
h1 { margin: 0; font-size: 20px; }
.desc { margin: 0; color: var(--text-2); font-size: 14px; }
.desc strong { color: var(--primary); }

.mode-tabs {
  display: flex;
  gap: var(--sp-2);
  flex-wrap: wrap;
}
.mode-tabs button {
  padding: 7px 16px;
  border-radius: 18px;
  background: var(--bg-subtle);
  color: var(--text-2);
  border: 1px solid var(--border);
  font-size: 14px;
}
.mode-tabs button.on {
  background: var(--primary-fill);
  border-color: var(--primary-fill);
  color: var(--on-primary);
  font-weight: 700;
}

.group-hint { margin: 0; color: var(--text-2); font-size: 13px; }
.group-hint strong { color: var(--primary); }

.field { display: flex; flex-direction: column; gap: 6px; }
.field span { font-size: 14px; color: var(--text-2); }
.field input {
  height: 42px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--text-1);
  padding: 0 14px;
  font-size: 15px;
}
.field input:focus { outline: none; border-color: var(--primary); }
.field small { color: var(--text-3); font-size: 12px; }

.dropzone {
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--radius-md);
  padding: var(--sp-5);
  text-align: center;
  cursor: pointer;
  transition: border-color var(--dur-fast), background var(--dur-fast);
}
.dropzone:hover { border-color: var(--primary); background: var(--primary-soft); }
.dropzone.has-files { border-color: var(--success); }
.dropzone input { display: none; }
.dropzone p { margin: 6px 0; }
.dz-icon { font-size: 28px; color: var(--primary); }
.dropzone small { color: var(--text-3); font-size: 12px; }

.file-list {
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 180px;
  overflow-y: auto;
  font-size: 13px;
  color: var(--text-2);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.file-list em { color: var(--text-3); font-style: normal; margin-left: 8px; }

.my-list {
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  display: flex;
  flex-direction: column;
}
.my-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
  font-size: 13px;
  min-width: 0;
}
.my-item:last-child { border-bottom: none; }
.my-item:hover { background: var(--primary-soft); }
.my-item.sel { background: var(--primary-soft); }
.my-item input { accent-color: var(--primary-fill); flex: none; }
.group-item { padding: 10px 12px; }
.g-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.g-sub { color: var(--text-3); font-size: 12px; }
.prv-dot { font-style: normal; margin-left: 6px; font-size: 12px; }
.my-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--text-1);
}
.group-item .my-name { font-weight: 600; }
.tag {
  flex: none;
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 10px;
}
.tag.privacy { color: var(--warning); background: var(--warning-soft, rgba(255, 140, 0, 0.14)); }
.tag.ok { color: var(--success); background: rgba(2, 179, 64, 0.12); }
.tag.pending { color: var(--info); background: rgba(0, 161, 214, 0.12); }
.tag.bad { color: var(--danger); background: rgba(228, 87, 61, 0.12); }
.my-size { color: var(--text-3); font-style: normal; flex: none; }
.sel-count { margin: 0; color: var(--primary); font-size: 13px; }
.privacy-note { color: var(--text-3); font-size: 12px; }
.state { margin: 0; color: var(--text-3); text-align: center; padding: var(--sp-4) 0; }

.err { margin: 0; color: var(--danger); font-size: 13px; word-break: break-all; }
.done { margin: 0; color: var(--success); font-size: 14px; }

.bar {
  height: 8px;
  border-radius: 4px;
  background: var(--bg-subtle);
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  background: var(--primary-fill);
  transition: width var(--dur-base);
}
.bar-text { margin: -8px 0 0; text-align: center; color: var(--text-3); font-size: 13px; }

.btn-primary {
  height: 46px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--primary-fill);
  color: var(--on-primary);
  font-size: 16px;
}
.btn-primary:hover { background: var(--primary-fill-hover); }
.btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }

@media (max-width: 640px) {
  .upload-page { padding: 12px 12px calc(var(--sp-6) + env(safe-area-inset-bottom)); padding-top: calc(12px + env(safe-area-inset-top)); }
  /* 94vw 在窄屏会超出容器，改成实打实全宽 */
  .up-card { width: 100%; padding: var(--sp-4); border-radius: var(--radius-md); gap: var(--sp-3); }
  h1 { font-size: 18px; }
  .desc { font-size: 13px; line-height: 1.65; }
  /* 三个模式按钮等分一行，不再 2+1 换行 */
  .mode-tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .mode-tabs button { padding: 9px 4px; font-size: 12.5px; border-radius: 10px; white-space: nowrap; }
  .dropzone { padding: var(--sp-4) var(--sp-3); }
  .btn-primary { height: 44px; font-size: 15px; }
}
</style>
