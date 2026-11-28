// 吾家影院 API：复用吾家后端（8766，经 vite 代理），数据完全互通
const TOKEN_KEY = 'cinema_token'
const USER_KEY = 'cinema_user'
const PTOKEN_KEY = 'cinema_ptoken'   // sessionStorage：重开浏览器即锁回隐私片库

/** 有锁隐私片库：离开隐私区 10 分钟后自动锁定 */
const PRIVACY_IDLE_MS = 10 * 60 * 1000

export const getUser = () => {
  try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null') } catch { return null }
}
export const setUser = (u) => u ? localStorage.setItem(USER_KEY, JSON.stringify(u)) : localStorage.removeItem(USER_KEY)

export const getToken = () => localStorage.getItem(TOKEN_KEY) || ''
export const setToken = (t) => t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY)

/** 读原始凭据（含 lastActive 时间戳），过期/闲置超时都视为已锁 */
const readPTokenRaw = () => {
  try {
    const raw = JSON.parse(sessionStorage.getItem(PTOKEN_KEY) || 'null')
    if (raw && raw.expiresAt > Date.now()) return raw
    sessionStorage.removeItem(PTOKEN_KEY)
  } catch { /* ignore */ }
  return null
}

/** 当前是否处于隐私区活动状态（Library 私有 tab / 播放 prv_ 视频） */
let privacyActive = false

export const setPrivacyActive = (on) => {
  privacyActive = !!on
  touchPrivacy()
}

/** 标记「正在隐私区活动」：刷新闲置计时，10 分钟倒计时从头算 */
export const touchPrivacy = () => {
  const raw = readPTokenRaw()
  if (!raw) return
  raw.lastActive = Date.now()
  try { sessionStorage.setItem(PTOKEN_KEY, JSON.stringify(raw)) } catch { /* ignore */ }
}

export const getPToken = () => {
  const raw = readPTokenRaw()
  if (!raw) return ''
  if (privacyActive) {
    // 在隐私区内活动：持续刷新计时点，永不自动锁定
    if (Date.now() - (raw.lastActive || 0) > 60 * 1000) {
      raw.lastActive = Date.now()
      try { sessionStorage.setItem(PTOKEN_KEY, JSON.stringify(raw)) } catch { /* ignore */ }
    }
    return raw.ptoken
  }
  // 闲置锁：离开隐私区超过 10 分钟自动锁定
  if (Date.now() - (raw.lastActive || 0) > PRIVACY_IDLE_MS) {
    sessionStorage.removeItem(PTOKEN_KEY)
    return ''
  }
  return raw.ptoken
}

export const setPToken = (ptoken, expiresAt) => {
  if (ptoken) {
    sessionStorage.setItem(PTOKEN_KEY, JSON.stringify({ ptoken, expiresAt, lastActive: Date.now() }))
  } else sessionStorage.removeItem(PTOKEN_KEY)
}

/** 手动锁定隐私片库：立即清除凭据 */
export const lockPToken = () => {
  sessionStorage.removeItem(PTOKEN_KEY)
  privacyActive = false
}

/** 统一请求：{code:0,data} 协议；401 自动回登录页 */
export async function api(path, { method = 'GET', body, quiet } = {}) {
  const headers = {}
  const t = getToken()
  if (t) headers.Authorization = `Bearer ${t}`
  const pt = getPToken()
  if (pt) headers['x-privacy-token'] = pt
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  })
  if (res.status === 401 && !quiet) {
    setToken(''); setUser(null)
    location.hash = '#/login'
    throw new Error('登录已过期，请重新登录')
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok || (json.code && json.code !== 0)) {
    throw new Error(json.message || `请求失败（${res.status}）`)
  }
  return json.data
}

/** 上传（XHR 以拿到进度）：files 字段，folder_id 可选 */
export function uploadFiles(files, folderId, onProgress) {
  return new Promise((resolve, reject) => {
    const fd = new FormData()
    for (const f of files) fd.append('files', f, f.name)
    if (folderId) fd.append('folder_id', folderId)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/cloud/private/upload')
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText)
        if (xhr.status === 401) { setToken(''); location.hash = '#/login'; return reject(new Error('登录已过期')) }
        if (json.code && json.code !== 0) return reject(new Error(json.message || '上传失败'))
        resolve(json.data)
      } catch { reject(new Error('上传响应解析失败')) }
    }
    xhr.onerror = () => reject(new Error('网络错误，上传失败'))
    xhr.send(fd)
  })
}
