import { ref, computed } from 'vue'

// 传输中心：统一管理上传 / 下载任务列表，供 TransferPanel 展示进度。
// 上传任务直接对接 el-upload 的回调（before-upload / on-progress / on-success / on-error）；
// 下载任务由 downloadFile() 用 fetch + ReadableStream 流式读取，按已接收字节计算百分比。
let uidSeq = 0

// 超过这个体积就改用「流式落盘」：边下边写磁盘，内存占用恒定。
// 低于这个体积直接内存下载，体验更好（不用弹另存为对话框）。
const STREAM_THRESHOLD = 200 * 1024 * 1024

// File System Access API：桌面 Chrome / Edge 支持，安卓 WebView 与 Safari 不支持
const canStreamToDisk = () => typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function'

// ---- 全局上传并发队列 ----
// 浏览器对同一主机的 HTTP/1.1 并发连接只有 6 条，而 el-upload 默认行为是
// 选中的每个文件立刻各发一个 XHR：批量上传几十个文件时 6 条连接全被上传
// 占满，站内其它请求（API、SSE 长连接、页面资源）只能排队——表现为
// 「带宽没占满，整站却连不上后台/卡死」。这里把上传统一排队，全局同时
// 最多 3 条在传，始终给 API/SSE 留出连接。
const UPLOAD_CONCURRENCY = 3
const uploadQueue = []
let activeUploads = 0

function pumpUploadQueue() {
  while (activeUploads < UPLOAD_CONCURRENCY && uploadQueue.length) {
    const job = uploadQueue.shift()
    activeUploads++
    job.start().finally(() => {
      activeUploads--
      pumpUploadQueue()
    })
  }
}

function doUploadRequest(options) {
  const {
    file, action, headers = {}, data = {},
    filename = 'file', onProgress, onSuccess, onError, withCredentials
  } = options
  return new Promise((resolve) => {
    const raw = file.raw || file
    const name = file.name || raw?.name || 'file'
    const xhr = new XMLHttpRequest()
    xhr.open('POST', action, true)
    if (withCredentials) xhr.withCredentials = true
    for (const [k, v] of Object.entries(headers || {})) {
      if (v != null) xhr.setRequestHeader(k, v)
    }
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.({ percent: (e.loaded / e.total) * 100 }, file)
    }
    const finish = () => resolve()
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        onError?.(new Error(`上传失败（HTTP ${xhr.status}）`), file)
      } else {
        let body = xhr.responseText
        try { body = JSON.parse(body) } catch { /* 保留原文 */ }
        onSuccess?.(body, file)
      }
      finish()
    }
    xhr.onerror = () => { onError?.(new Error('网络错误，上传中断'), file); finish() }
    xhr.onabort = () => finish()
    const fd = new FormData()
    for (const [k, v] of Object.entries(data || {})) {
      if (v != null && v !== '') fd.append(k, v)
    }
    fd.append(filename, raw, name)
    xhr.send(fd)
  })
}

/**
 * el-upload 的 :http-request —— 排队上传（全局并发 UPLOAD_CONCURRENCY）。
 * onProgress / onSuccess / onError 直接转发给 el-upload 的同名回调，
 * 原有的 before-upload / 进度面板 / 成功刷新逻辑全部不用动。
 */
export function queuedUploadRequest(options) {
  return new Promise((resolve) => {
    uploadQueue.push({ start: () => doUploadRequest(options).then(resolve) })
    pumpUploadQueue()
  })
}

export function useTransferCenter() {
  // 任务结构: { uid, name, size, percentage, status: 'uploading'|'success'|'error', kind: 'upload'|'download' }
  const tasks = ref([])

  const uploadingCount = computed(() => tasks.value.filter((t) => t.kind === 'upload' && t.status === 'uploading').length)
  const downloadingCount = computed(() => tasks.value.filter((t) => t.kind === 'download' && t.status === 'uploading').length)
  const isBusy = computed(() => uploadingCount.value > 0 || downloadingCount.value > 0)
  const hasFailed = computed(() => tasks.value.some((t) => t.status === 'error'))

  const overallPercentage = computed(() => {
    const ts = tasks.value
    if (!ts.length) return 0
    const totalSize = ts.reduce((s, t) => s + (t.size || 1), 0)
    const done = ts.reduce((s, t) => s + ((t.size || 1) * t.percentage) / 100, 0)
    // 还有任务进行中时最多显示 99%，全部结束才到 100%
    return isBusy.value ? Math.min(99, Math.round((done / totalSize) * 100)) : 100
  })

  function clearTasks() {
    if (!isBusy.value) tasks.value = []
  }

  // 必须通过 uid 从数组里取任务再改：
  // push 进去的那个对象引用是"原始对象"，直接改它 Vue 不会重新渲染，
  // 只有从响应式数组里取出来的代理对象才具备响应性。
  const findTask = (uid) => tasks.value.find((t) => t.uid === uid)

  // ---- 上传（对接 el-upload 回调） ----
  const beforeUpload = (file) => {
    tasks.value.push({
      uid: file.uid,
      name: file.name,
      size: file.size,
      percentage: 0,
      status: 'uploading',
      kind: 'upload'
    })
    return true
  }

  const onUploadProgress = (evt, uploadFile) => {
    const task = tasks.value.find((t) => t.uid === uploadFile.uid && t.kind === 'upload')
    if (task && typeof evt.percent === 'number') {
      // 单文件传完但服务器未响应前最多显示 99%
      task.percentage = Math.min(99, Math.round(evt.percent))
    }
  }

  const markUploadSuccess = (uploadFile) => {
    const task = tasks.value.find((t) => t.uid === uploadFile.uid && t.kind === 'upload')
    if (task) {
      task.percentage = 100
      task.status = 'success'
    }
  }

  const markUploadError = (uploadFile) => {
    const task = tasks.value.find((t) => t.uid === uploadFile?.uid && t.kind === 'upload')
    if (task) task.status = 'error'
  }

  // ---- 手动任务（服务端预打包等「没有 fetch 可监听」的阶段用） ----
  const addTask = ({ name, size = 0, kind = 'download' }) => {
    const uid = `job-${++uidSeq}-${Date.now()}`
    tasks.value.push({ uid, name, size, percentage: 0, status: 'uploading', kind })
    return uid
  }

  const updateTask = (uid, patch) => {
    const t = findTask(uid)
    if (t) Object.assign(t, patch)
  }

  // uid -> { controller, cleanup }：用于真正中止进行中的任务
  const controllers = new Map()

  /**
   * 取消一个任务：中断 fetch / 停止轮询，并执行清理回调（如通知服务端删除临时包）。
   * 中断后浏览器内存里的 chunk 和磁盘上的半成品都会被丢弃/回收。
   */
  const cancelTask = (uid) => {
    const t = findTask(uid)
    if (!t) return false
    const c = controllers.get(uid)
    if (c) {
      try { c.controller?.abort() } catch (e) { /* ignore */ }
      try { c.cleanup?.() } catch (e) { /* ignore */ }
      controllers.delete(uid)
    }
    // 轮询类任务没有 fetch，靠这个标志让循环自己退出
    Object.assign(t, { cancelled: true, status: 'error' })
    return true
  }

  const registerController = (uid, controller, cleanup) => {
    controllers.set(uid, { controller, cleanup })
  }

  const releaseController = (uid) => {
    controllers.delete(uid)
  }

  const isCancelled = (uid) => !!findTask(uid)?.cancelled

  // ---- 下载（fetch 流式读取，带实时进度） ----
  // options: { url, filename, headers?, expectedSize?, streamThreshold?, nativeFallback? }
  //
  // 两种落盘方式：
  //   1) 内存模式：边下边攒 chunk，最后一次性保存。进度准，但内存占用 = 文件大小。
  //   2) 流式落盘（体积 >= streamThreshold 时优先）：用 File System Access API 边下边写盘，
  //      内存几乎不占，进度照常显示 —— 大合集也能走进度面板，而不是被踢给浏览器原生下载。
  async function downloadFile({ url, filename, headers = {}, expectedSize = 0, streamThreshold = STREAM_THRESHOLD, nativeFallback = null, taskUid = null, onCancel = null }) {
    // taskUid：复用一个已存在的任务（例如「服务端打包」阶段结束后直接接着显示下载进度）
    const uid = taskUid || `dl-${++uidSeq}-${Date.now()}`
    const task = {
      uid,
      name: filename,
      size: expectedSize,
      percentage: 0,
      status: 'uploading',
      kind: 'download',
      cancelled: false,
      cancellable: true
    }
    if (taskUid) updateTask(uid, task)
    else tasks.value.push(task)
    // 用代理对象更新，保证界面实时刷新
    const update = (patch) => {
      const t = findTask(uid)
      if (t) Object.assign(t, patch)
    }
    let lastPct = -1
    const setProgress = (percent, received) => {
      const p = Math.min(99, Math.round(percent))
      // 百分比没变化时不必刷新，避免高频重绘
      if (p === lastPct) return
      lastPct = p
      update({ percentage: p, received })
    }

    // 大文件：先尝试拿到一个可写的文件流（会弹「另存为」对话框）
    let writable = null
    if (expectedSize >= streamThreshold && canStreamToDisk()) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: filename })
        writable = await handle.createWritable()
      } catch (e) {
        if (e?.name === 'AbortError') {
          // 用户在「另存为」里点了取消，不算失败，直接把这个任务撤掉
          tasks.value = tasks.value.filter((t) => t.uid !== uid)
          return false
        }
        writable = null // 权限/环境不允许，回退
      }
    }

    // 拿不到流、文件又大到不能塞进内存 -> 交给浏览器原生下载（至少不会把页面搞崩）
    if (!writable && expectedSize >= streamThreshold && typeof nativeFallback === 'function') {
      nativeFallback()
      update({ percentage: 100, status: 'success' })
      return true
    }

    // 可中断：用户点取消时直接 abort，浏览器内存里的 chunk 会随之被回收
    const controller = new AbortController()
    registerController(uid, controller, onCancel || null)

    try {
      const res = await fetch(url, { headers, signal: controller.signal })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const total = Number(res.headers.get('content-length')) || expectedSize || 0
      if (total) update({ size: total })

      // 浏览器不支持流式读取时退化为整体 blob（无进度但可用）
      if (!res.body || typeof res.body.getReader !== 'function') {
        const blob = await res.blob()
        update({ percentage: 100, status: 'success' })
        if (writable) { await writable.write(blob); await writable.close() } else saveBlob(blob, filename)
        return true
      }

      const reader = res.body.getReader()
      let received = 0
      if (writable) {
        // 边下边写盘：内存占用恒定，几个 G 的合集也不怕
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          await writable.write(value)
          received += value.length
          if (total) setProgress((received / total) * 100, received)
          else update({ size: received, received })
        }
        await writable.close()
        update({ percentage: 100, status: 'success' })
        return true
      }

      const chunks = []
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value)
        received += value.length
        if (total) setProgress((received / total) * 100, received)
        else update({ size: received, received }) // 拿不到总大小时至少显示已下载量
      }
      const blob = new Blob(chunks)
      update({ percentage: 100, status: 'success' })
      saveBlob(blob, filename)
      return true
    } catch (e) {
      // 流式写了一半出错也要把文件句柄关掉，否则磁盘上会留下残缺文件
      if (writable) { try { await writable.abort() } catch (_) {} }
      const byUser = e?.name === 'AbortError' || isCancelled(uid)
      // 用户主动取消：关掉句柄 / 丢弃内存 chunk 后再移除任务，不留残余
      if (byUser) {
        try { onCancel?.() } catch (_) {}
        tasks.value = tasks.value.filter((t) => t.uid !== uid)
        return false
      }
      update({ status: 'error' })
      return false
    } finally {
      releaseController(uid)
    }
  }

  function saveBlob(blob, filename) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }

  return {
    tasks,
    uploadingCount,
    downloadingCount,
    isBusy,
    hasFailed,
    overallPercentage,
    clearTasks,
    beforeUpload,
    onUploadProgress,
    markUploadSuccess,
    markUploadError,
    addTask,
    updateTask,
    cancelTask,
    registerController,
    releaseController,
    isCancelled,
    downloadFile,
    saveBlob,
    canStreamToDisk,
    STREAM_THRESHOLD
  }
}
