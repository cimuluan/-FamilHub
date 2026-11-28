// 登录页「历史账号 / 记住密码」的本地账本
// 数据只存在浏览器 localStorage，不上传服务器。
// 密码必须可逆还原（登录接口要明文密码），所以这里做的是「混淆」而非加密，
// 只能防止一眼看穿，防不住有心人 —— 公共设备上别勾「记住密码」。
const STORE_KEY = 'fh_login_accounts';
const MAX_ACCOUNTS = 5;
const OBF_KEY = 'familyhub-2026';

function encode(str) {
  const enc = new TextEncoder();
  const key = enc.encode(OBF_KEY);
  const data = enc.encode(str);
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ key[i % key.length];
  let bin = '';
  for (let i = 0; i < out.length; i++) bin += String.fromCharCode(out[i]);
  return btoa(bin);
}

function decode(b64) {
  const bin = atob(b64);
  const enc = new TextEncoder();
  const key = enc.encode(OBF_KEY);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) ^ key[i % key.length];
  return new TextDecoder().decode(out);
}

export function obfPassword(pwd) {
  if (!pwd) return '';
  try { return encode(pwd); } catch { return ''; }
}

export function deobfPassword(obf) {
  if (!obf) return '';
  try { return decode(obf); } catch { return ''; }
}

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function write(list) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(list)); } catch (e) { console.warn('[accountBook] 写入失败', e); }
}

// 最近登录的排最前
export function loadAccounts() {
  return read().sort((a, b) => (b.lastTime || 0) - (a.lastTime || 0));
}

export function findAccount(phone) {
  if (!phone) return null;
  return read().find(a => a.phone === phone) || null;
}

// pwd 传空字符串表示「不记住 / 清除密码」；传 undefined 表示保持原样
export function saveAccount({ phone, username, avatar, pwd }) {
  if (!phone) return;
  const list = read();
  const idx = list.findIndex(a => a.phone === phone);
  const old = idx >= 0 ? list[idx] : null;
  // 严格递增：Date.now() 在同一毫秒内会重复，靠 max+1 保证「最近登录」顺序永远正确
  const maxTime = list.reduce((m, a) => Math.max(m, a.lastTime || 0), 0);
  const next = {
    phone,
    username: username || old?.username || '',
    avatar: avatar || old?.avatar || '',
    pwd: pwd === undefined ? (old?.pwd || '') : obfPassword(pwd),
    lastTime: Math.max(Date.now(), maxTime + 1)
  };
  if (idx >= 0) list[idx] = next;
  else list.push(next);
  // 超出的老账号直接丢掉，避免列表无限增长
  list.sort((a, b) => b.lastTime - a.lastTime);
  write(list.slice(0, MAX_ACCOUNTS));
}

export function removeAccount(phone) {
  write(read().filter(a => a.phone !== phone));
}

export function clearAccounts() {
  write([]);
}
