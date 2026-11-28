import request from './request'

export const auth = {
  login: (data) => request.post('/auth/login', data),
  register: (data) => request.post('/auth/register', data),
  getMe: () => request.get('/auth/me'),
  changePassword: (data) => request.post('/auth/change-password', data),
  updateProfile: (data) => request.post('/auth/profile', data),
  uploadAvatar: (formData) => request.post('/auth/avatar', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  setBirthday: (data) => request.post('/auth/set-birthday', data)
}

export const policy = {
  list: (params) => request.get('/policy', { params }),
  publicList: () => request.get('/policy/public'),
  detail: (id) => request.get(`/policy/${id}`),
  create: (data) => request.post('/policy', data),
  update: (id, data) => request.put(`/policy/${id}`, data),
  delete: (id) => request.delete(`/policy/${id}`)
}

export const purchase = {
  hallList: (params) => request.get('/purchase/hall/list', { params }),
  myList: (params) => request.get('/purchase/my/list', { params }),
  list: (params) => request.get('/purchase', { params }),
  create: (data) => request.post('/purchase', data),
  audit: (id, data) => request.put(`/purchase/${id}/audit`, data),
  purchased: (id) => request.put(`/purchase/${id}/purchased`),
  cancel: (id) => request.put(`/purchase/${id}/cancel`),
  update: (id, data) => request.put(`/purchase/${id}`, data),
  delete: (id) => request.delete(`/purchase/${id}`)
}

export const task = {
  hallList: (params) => request.get('/task/hall/list', { params }),
  myList: (params) => request.get('/task/my/list', { params }),
  manageList: (params) => request.get('/task/manage/list', { params }),
  create: (data) => request.post('/task', data),
  update: (id, data) => request.put(`/task/${id}`, data),
  delete: (id) => request.delete(`/task/${id}`),
  claim: (id) => request.put(`/task/${id}/claim`),
  submit: (id, data) => request.put(`/task/${id}/submit`, data),
  audit: (id, data) => request.put(`/task/${id}/audit`, data)
}

export const vote = {
  list: (params) => request.get('/vote', { params }),
  detail: (id) => request.get(`/vote/${id}`),
  create: (data) => request.post('/vote', data),
  castVote: (id, data) => request.post(`/vote/${id}/vote`, data),
  end: (id) => request.put(`/vote/${id}/end`),
  delete: (id) => request.delete(`/vote/${id}`)
}

export const album = {
  list: () => request.get('/album'),
  photos: (id, params) => request.get(`/album/${id}/photos`, { params }),
  create: (data) => request.post('/album', data),
  upload: (id, formData) => request.post(`/album/${id}/upload`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  deletePhoto: (photoId) => request.delete(`/album/photo/${photoId}`),
  delete: (id) => request.delete(`/album/${id}`)
}

export const schedule = {
  list: (params) => request.get('/schedule', { params }),
  create: (data) => request.post('/schedule', data),
  update: (id, data) => request.put(`/schedule/${id}`, data),
  delete: (id) => request.delete(`/schedule/${id}`)
}

export const accounting = {
  list: (params) => request.get('/accounting', { params }),
  summary: (params) => request.get('/accounting/summary', { params }),
  // 年月维度统计总览（year / month，month=all 表示整年）
  stats: (params) => request.get('/accounting/stats', { params }),
  // 导出 CSV，返回 blob（request 拦截器对 blob 直接透传）
  exportCsv: (params) => request.get('/accounting/export', { params, responseType: 'blob' }),
  create: (data) => request.post('/accounting', data),
  update: (id, data) => request.put(`/accounting/${id}`, data),
  delete: (id) => request.delete(`/accounting/${id}`)
}

// 个人经济分配（工资分配表）
export const budget = {
  plans: () => request.get('/budget/plans'),
  detail: (id) => request.get(`/budget/plans/${id}`),
  create: (data) => request.post('/budget/plans', data),
  update: (id, data) => request.put(`/budget/plans/${id}`, data),
  remove: (id) => request.delete(`/budget/plans/${id}`),
  copy: (id, data) => request.post(`/budget/plans/${id}/copy`, data)
}

export const housework = {
  list: (params) => request.get('/housework', { params }),
  config: () => request.get('/housework/config'),
  setConfig: (data) => request.post('/housework/config', data),
  generateWeek: (data) => request.post('/housework/generate-week', data),
  done: (id) => request.put(`/housework/${id}/done`),
  // Task APIs
  taskList: () => request.get('/housework/task/list'),
  taskMy: () => request.get('/housework/task/my'),
  taskManage: () => request.get('/housework/task/manage'),
  taskPublish: (data) => request.post('/housework/task', data),
  taskAccept: (id) => request.put(`/housework/task/${id}/accept`),
  taskDone: (id) => request.put(`/housework/task/${id}/done`),
  taskConfirm: (id) => request.put(`/housework/task/${id}/confirm`),
  taskCancel: (id) => request.put(`/housework/task/${id}/cancel`)
}

export const message = {
  list: (params) => request.get('/message', { params }),
  summary: () => request.get('/message/summary'),
  read: (id) => request.put(`/message/${id}/read`),
  readAll: () => request.put('/message/read-all'),
  delete: (id) => request.delete(`/message/${id}`)
}

export const user = {
  list: (params) => request.get('/user', { params }),
  updateRole: (id, data) => request.put(`/user/${id}/role`, data),
  setAuditor: (id, data) => request.put(`/user/${id}/auditor`, data),
  setSecondIdentity: (id, data) => request.put(`/user/${id}/second-identity`, data),
  updateBirthday: (id, data) => request.put(`/user/${id}/birthday`, data),
  updateStatus: (id, data) => request.put(`/user/${id}/status`, data),
  resetPassword: (id, data) => request.put(`/user/${id}/reset-password`, data),
  changePhone: (id, data) => request.put(`/user/${id}/phone`, data),
  changeMyPhone: (data) => request.put('/user/self/phone', data),
  regenerateCode: (id) => request.put(`/user/${id}/regenerate-code`),
  updateRemark: (id, data) => request.put(`/user/${id}/remark`, data),
  setCloudQuota: (id, data) => request.put(`/user/${id}/cloud-quota`, data),
  checkAdult: () => request.post('/user/check-adult')
}

export const config = {
  list: () => request.get('/config'),
  publicConfig: () => request.get('/config/public'),
  update: (data) => request.put('/config', data)
}

export const feedback = {
  submit: (data) => request.post('/feedback', data),
  myList: (params) => request.get('/feedback/my', { params }),
  list: (params) => request.get('/feedback', { params }),
  stats: () => request.get('/feedback/stats'),
  detail: (id) => request.get(`/feedback/${id}`),
  reply: (id, data) => request.put(`/feedback/${id}/reply`, data),
  confirm: (id) => request.put(`/feedback/${id}/confirm`),
  resolve: (id) => request.put(`/feedback/${id}/resolve`),
  close: (id) => request.put(`/feedback/${id}/close`),
  reopen: (id) => request.put(`/feedback/${id}/reopen`)
}

export const cloud = {
  usage: () => request.get('/cloud/usage'),
  privateList: (params) => request.get('/cloud/private', { params }),
  familyList: (params) => request.get('/cloud/family', { params }),
  uploadPrivate: (formData) => request.post('/cloud/private/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  uploadFamily: (formData) => request.post('/cloud/family/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  download: (id) => request.get(`/cloud/file/${id}/download`, { responseType: 'blob' }),
  remove: (id) => request.delete(`/cloud/file/${id}`),
  scan: () => request.post('/cloud/scan'),
  // Folders
  listFolders: (params) => request.get('/cloud/folders', { params }),
  createFolder: (data) => request.post('/cloud/folders', data),
  deleteFolder: (id) => request.delete(`/cloud/folders/${id}`),
  moveFile: (id, folderId) => request.put(`/cloud/file/${id}/move`, { folder_id: folderId }),
  // 重命名（只改展示名，扩展名由服务端沿用原文件的）
  renameFile: (id, name) => request.put(`/cloud/file/${id}/rename`, { name })
}

// 私有云盘 · 影视模块（自动分集）
export const media = {
  library: (params) => request.get('/media/library', { params }),
  foldersTree: (params) => request.get('/media/folders-tree', { params }),
  // 轻量指纹：用于判断云盘视频是否有增删（前端自动同步用）
  version: (params) => request.get('/media/version', { params }),
  // 服务端预打包：先把包打好落盘，前端轮询进度，打完再下载（不依赖浏览器的边下边存能力）
  prepareZip: (data) => request.post('/media/prepare-zip', data),
  zipProgress: (jobId) => request.get('/media/zip-progress', { params: { jobId } }),
  // 中断下载时通知服务端停手并删掉临时包（keepalive 保证关页面也能发出去）
  cancelZip: (jobId) => request.post('/media/cancel-zip', { jobId }, { timeout: 3000 }),
  // 单个合集详情（影视播放页按 key 直达）
  series: (key, params) => request.get('/media/series', { params: { key, ...params } }),
  // 播放记忆点
  progressList: () => request.get('/media/progress'),
  progressGet: (key) => request.get('/media/progress', { params: { key } }),
  progressSave: (data) => request.post('/media/progress', data),
  progressClear: (key) => request.delete('/media/progress', { params: { key } }),
  // 手动合集 / 手动分集（ptoken：隐私空间合集需要）
  renameGroup: (key, title, ptoken) =>
    request.put('/media/group/rename', { key, title }, { headers: ptoken ? { 'x-privacy-token': ptoken } : {} }),
  createCollection: (data, ptoken) =>
    request.post('/media/collection', data, { headers: ptoken ? { 'x-privacy-token': ptoken } : {} }),
  setEpisode: (id, data, ptoken) =>
    request.put(`/media/file/${id}/episode`, data, { headers: ptoken ? { 'x-privacy-token': ptoken } : {} })
}

// ---------- 隐私云盘 ----------
// 解锁凭据存 sessionStorage：关闭/重开网站或 App 就自动锁定；
// 服务端 token 本身 24 小时过期，也可手动「锁定」提前失效
export const privacyToken = {
  get: () => sessionStorage.getItem('privacy_token') || '',
  set: (t, expiresAt) => {
    try {
      sessionStorage.setItem('privacy_token', t || '')
      sessionStorage.setItem('privacy_expires', String(expiresAt || 0))
    } catch (e) { /* ignore */ }
  },
  clear: () => {
    try {
      sessionStorage.removeItem('privacy_token')
      sessionStorage.removeItem('privacy_expires')
    } catch (e) { /* ignore */ }
  },
  // 是否仍在有效期（留 60 秒余量）
  alive: () => {
    const t = sessionStorage.getItem('privacy_token')
    const exp = Number(sessionStorage.getItem('privacy_expires') || 0)
    return !!t && Date.now() < exp - 60000
  }
}

const privacyHeaders = () => ({ 'x-privacy-token': privacyToken.get() })

export const privacy = {
  status: () => request.get('/privacy/status'),
  setup: (data) => request.post('/privacy/setup', data),
  unlock: (data) => request.post('/privacy/unlock', data),
  change: (data) => request.post('/privacy/change', data),
  library: () => request.get('/privacy/library', { headers: privacyHeaders() }),
  series: (key) => request.get('/privacy/series', { params: { key }, headers: privacyHeaders() }),
  files: (params) => request.get('/privacy/files', { params, headers: privacyHeaders() }),
  import: (data) => request.post('/privacy/import', data, { headers: privacyHeaders() }),
  export: (data) => request.post('/privacy/export', data, { headers: privacyHeaders() }),
  cloudOverview: () => request.get('/privacy/cloud-overview', { headers: privacyHeaders() })
}

export const appupdate = {
  upload: (formData) => request.post('/appupdate/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  list: () => request.get('/appupdate/list'),
  latest: () => request.get('/appupdate/latest'),
  push: (id) => request.put(`/appupdate/${id}/push`),
  remove: (id) => request.delete(`/appupdate/${id}`)
}

// 软件下载：管理员上传安卓 / Windows 安装包，家庭成员下载最新版
export const software = {
  platforms: () => request.get('/software/platforms'),
  list: () => request.get('/software/list'),
  latest: (platform) => request.get('/software/latest', { params: { platform } }),
  upload: (formData, onProgress) => request.post('/software/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 0, // 安装包较大，不设超时
    onUploadProgress: onProgress
  }),
  publish: (id, published) => request.put(`/software/${id}/publish`, { published }),
  remove: (id) => request.delete(`/software/${id}`),
  // 下载直链：原生下载器不发 Authorization 头，必须把 token 拼进 query
  downloadUrl: (id) => `/api/software/download/${id}?token=${encodeURIComponent(localStorage.getItem('token') || '')}`
}

export const audit = {
  list: (params) => request.get('/audit', { params }),
  stats: () => request.get('/audit/stats'),
  filters: () => request.get('/audit/filters'),
  files: () => request.get('/audit/files'),
  logins: (params) => request.get('/audit/logins', { params }),
  clean: (days) => request.delete('/audit/clean', { params: { days } })
}

// 站内邮箱：管理员写信，所有人收信；含系统生日信与生日查询
export const mail = {
  list: (params) => request.get('/mail/list', { params }),
  unreadCount: () => request.get('/mail/unread-count'),
  read: (id) => request.put(`/mail/${id}/read`),
  readAll: () => request.put('/mail/read-all'),
  remove: (id) => request.delete(`/mail/${id}`),
  receivers: () => request.get('/mail/receivers'),
  sent: (params) => request.get('/mail/sent', { params }),
  send: (data) => request.post('/mail', data),
  birthdays: (params) => request.get('/mail/birthdays', { params })
}

// 外部邮箱通知：配置、绑定、队列均为超管权限（独立于站内邮箱）
export const mailSettings = {
  get: () => request.get('/mail/settings'),
  save: (data) => request.put('/mail/settings', data),
  test: (data) => request.post('/mail/settings/test', data),
  bindings: () => request.get('/mail/settings/bindings'),
  saveBindings: (bindings) => request.put('/mail/settings/bindings', { bindings }),
  outbox: (params) => request.get('/mail/settings/outbox', { params })
}

// 用户自助绑定邮箱：只改自己，不接受 user id
export const userEmail = {
  bind: (email) => request.put('/user/email', { email }),
  setEmailNotify: (email_notify) => request.put('/user/email-notify', { email_notify })
}

// AI 自动发公告：设置/任务/审核/运行记录均为严格超管，generate 为发布权限（auth 3）
export const aiPolicy = {
  getSettings: () => request.get('/ai/policy/settings'),
  saveSettings: (data) => request.put('/ai/policy/settings', data),
  testSettings: (data) => request.post('/ai/policy/settings/test', data),
  overview: () => request.get('/ai/policy/overview'),
  tasks: () => request.get('/ai/policy/tasks'),
  createTask: (data) => request.post('/ai/policy/tasks', data),
  updateTask: (id, data) => request.put(`/ai/policy/tasks/${id}`, data),
  removeTask: (id) => request.delete(`/ai/policy/tasks/${id}`),
  runTask: (id) => request.post(`/ai/policy/tasks/${id}/run`),
  runs: (params) => request.get('/ai/policy/runs', { params }),
  drafts: (params) => request.get('/ai/policy/drafts', { params }),
  approveDraft: (id, data) => request.post(`/ai/policy/drafts/${id}/approve`, data),
  rejectDraft: (id) => request.post(`/ai/policy/drafts/${id}/reject`),
  generate: (data) => request.post('/ai/policy/generate', data)
}

// 共享视频审核（管理员）：审核通过后才会出现在影院共享片库
export const shareAudit = {
  list: (params) => request.get('/media/share-audit', { params }),
  review: (data) => request.post('/media/share-audit/review', data)
}

// 吾家影院 TV/移动端版本推送
export const cinemaVersion = {
  latest: (platform) => request.get('/cinema-version/latest', { params: { platform } }),
  list: () => request.get('/cinema-version/list'),
  create: (data) => request.post('/cinema-version', data),
  push: (id) => request.put(`/cinema-version/${id}/push`),
  remove: (id) => request.delete(`/cinema-version/${id}`)
}

// 家庭计工本（每账户独立）：班次/时薪设置 + 每日出工记录
export const worklog = {
  list: (params) => request.get('/worklog', { params }),
  setting: () => request.get('/worklog/setting'),
  saveSetting: (data) => request.put('/worklog/setting', data),
  create: (data) => request.post('/worklog', data),
  update: (id, data) => request.put(`/worklog/${id}`, data),
  remove: (id) => request.delete(`/worklog/${id}`)
}

// 服务器电源控制（仅超管）
export const system = {
  status: () => request.get('/system/status'),
  shutdown: (delay) => request.post('/system/shutdown', { delay }),
  restart: (delay) => request.post('/system/restart', { delay }),
  cancel: () => request.post('/system/cancel'),
  // 数据库备份与项目空壳备份（全组仅超管）
  backup: {
    overview: () => request.get('/system/backup'),
    saveConfig: (interval) => request.put('/system/backup/config', { interval }),
    run: () => request.post('/system/backup/run'),
    download: (id) => request.get(`/system/backup/${id}/download`, { responseType: 'blob' }),
    restore: (id, confirm) => request.post(`/system/backup/${id}/restore`, { confirm }),
    remove: (id) => request.delete(`/system/backup/${id}`),
    projectList: () => request.get('/system/backup/project'),
    projectRun: () => request.post('/system/backup/project/run'),
    projectDownload: (id) => request.get(`/system/backup/project/${id}/download`, { responseType: 'blob' }),
    projectRemove: (id) => request.delete(`/system/backup/project/${id}`)
  }
}

// 个人购物车（每账户独立）
export const cart = {
  list: (params) => request.get('/cart', { params }),
  create: (data) => request.post('/cart', data),
  update: (id, data) => request.put(`/cart/${id}`, data),
  remove: (id) => request.delete(`/cart/${id}`),
  export: (params) => request.get('/cart/export', { params, responseType: 'blob' }),
  getFilters: () => request.get('/cart/filters'),
  saveFilters: (data) => request.put('/cart/filters', data)
}
