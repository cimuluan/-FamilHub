/**
 * 隐私影视空间
 *
 * 每个用户一个独立的隐私空间：
 *   - 进入需要 6 位数字密码（首次使用时创建，需输入两次一致）
 *   - 解锁后签发短期 privacy token（payload 带 scope:'privacy'），后续隐私接口必须携带
 *   - cloud_file.is_privacy = 1 的文件从普通云盘 / 影视库消失，只出现在这里
 *   - 导入：把云盘里已有的影视合集（整组同步）或任意文件收进隐私空间；也可直接上传
 *   - 导出：把隐私文件还原回云盘（is_privacy = 0）；下载到外部走现有流接口 + ptoken
 *
 * 隐私 token 传递方式：
 *   - header:  x-privacy-token
 *   - query:   ptoken（video / download / zip 等无法带自定义 header 的场景）
 */
import express from 'express';
import fs from 'fs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { db, auth, JWT_SECRET, JWT_ISSUER, JWT_AUDIENCE } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';
import { isVideo } from '../utils/videoMeta.js';
import { thumbPath } from '../utils/thumb.js';

const router = express.Router();

const PRIVACY_TTL_HOURS = 24; // 解锁一次管 24 小时；重开网站/App 或手动锁定会提前失效
const PRIVACY_SECRET = JWT_SECRET + ':privacy';
// 与主令牌同口径：固定 HS256 + issuer / audience，只是密钥由主密钥加盐派生
const PRIVACY_SIGN_OPTIONS = {
  algorithm: 'HS256',
  issuer: JWT_ISSUER,
  audience: JWT_AUDIENCE
};
const PRIVACY_VERIFY_OPTIONS = {
  algorithms: ['HS256'],
  issuer: JWT_ISSUER,
  audience: JWT_AUDIENCE
};

// ---------------- 密码存取 ----------------
const getVault = (userId) =>
  db.prepare('SELECT * FROM privacy_vault WHERE user_id = ?').get(userId);

const hashPassword = (password, salt) =>
  crypto.scryptSync(String(password), salt, 32).toString('hex');

/** 校验隐私 token（query ptoken 或 header x-privacy-token），成功返回 { ok, userId } */
export function verifyPrivacyToken(req) {
  const raw = req.query.ptoken || req.headers['x-privacy-token'] || '';
  const s = String(raw || '').trim();
  if (!s) return { ok: false };
  try {
    const payload = jwt.verify(s, PRIVACY_SECRET, PRIVACY_VERIFY_OPTIONS);
    if (payload?.scope !== 'privacy' || !payload?.id) return { ok: false };
    return { ok: true, userId: payload.id };
  } catch (e) {
    return { ok: false };
  }
}

/** 隐私接口统一守卫：登录 + 已解锁 + token 属主一致 */
function requireUnlock(req, res, next) {
  const v = verifyPrivacyToken(req);
  if (!v.ok) {
    return res.status(401).json({ code: 401, message: '隐私空间已锁定，请重新输入密码' });
  }
  if (Number(v.userId) !== Number(req.user.id)) {
    return res.status(403).json({ code: 403, message: '隐私空间凭据与当前账号不符' });
  }
  next();
}

/** 校验 6 位数字密码 */
const validPassword = (s) => /^\d{6}$/.test(String(s || ''));

// ---------------- 状态 / 创建 / 解锁 / 改密 ----------------
router.get('/status', auth(2), (req, res) => {
  res.json({ code: 0, data: { configured: !!getVault(req.user.id) } });
});

router.post('/setup', auth(2), (req, res) => {
  if (getVault(req.user.id)) {
    return res.status(400).json({ code: 400, message: '隐私密码已创建，如需修改请在个人中心操作' });
  }
  const { password, confirm } = req.body || {};
  if (!validPassword(password)) {
    return res.status(400).json({ code: 400, message: '密码必须是 6 位数字' });
  }
  if (password !== confirm) {
    return res.status(400).json({ code: 400, message: '两次输入的密码不一致' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare(
    "INSERT INTO privacy_vault (user_id, password_hash, salt) VALUES (?, ?, ?)"
  ).run(req.user.id, hashPassword(password, salt), salt);
  res.json({ code: 0, message: '隐私密码已创建' });
});

router.post('/unlock', auth(2), (req, res) => {
  const vault = getVault(req.user.id);
  if (!vault) {
    return res.status(400).json({ code: 400, message: '尚未创建隐私密码' });
  }
  const { password } = req.body || {};
  const ok = validPassword(password) && hashPassword(password, vault.salt) === vault.password_hash;
  if (!ok) {
    return res.status(401).json({ code: 401, message: '密码错误' });
  }
  const ptoken = jwt.sign(
    { id: req.user.id, scope: 'privacy' },
    PRIVACY_SECRET,
    { ...PRIVACY_SIGN_OPTIONS, expiresIn: `${PRIVACY_TTL_HOURS}h` }
  );
  res.json({
    code: 0,
    data: { ptoken, expiresAt: Date.now() + PRIVACY_TTL_HOURS * 3600 * 1000 }
  });
});

router.post('/change', auth(2), (req, res) => {
  const vault = getVault(req.user.id);
  if (!vault) {
    return res.status(400).json({ code: 400, message: '尚未创建隐私密码' });
  }
  const { oldPassword, password, confirm } = req.body || {};
  if (!validPassword(oldPassword) || hashPassword(oldPassword, vault.salt) !== vault.password_hash) {
    return res.status(401).json({ code: 401, message: '原密码错误' });
  }
  if (!validPassword(password)) {
    return res.status(400).json({ code: 400, message: '新密码必须是 6 位数字' });
  }
  if (password !== confirm) {
    return res.status(400).json({ code: 400, message: '两次输入的新密码不一致' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  db.prepare(
    "UPDATE privacy_vault SET password_hash = ?, salt = ?, update_time = datetime('now','localtime') WHERE user_id = ?"
  ).run(hashPassword(password, salt), salt, req.user.id);
  res.json({ code: 0, message: '隐私密码已修改' });
});

// ---------------- 隐私影视库（与普通影视同样的分集规则） ----------------
// 复用 media.js 的 buildLibrary，只是 SQL 只看 is_privacy = 1，且 groupKey 加 prv_ 前缀
import { buildLibrary } from './media.js';

router.get('/library', auth(2), requireUnlock, (req, res) => {
  const data = buildLibrary(req, { privacy: true });
  res.json({ code: 0, data });
});

router.get('/series', auth(2), requireUnlock, (req, res) => {
  const data = buildLibrary(req, { privacy: true });
  const key = String(req.query.key || '');
  const group = data.groups.find((g) => g.key === key);
  if (!group) {
    return res.status(404).json({ code: 404, message: '该影视合集不存在，可能已被导出或删除' });
  }
  res.json({ code: 0, data: { group, videoCount: data.stats.videos } });
});

// ---------------- 隐私云盘文件列表 ----------------
/**
 * 隐私空间升级为「隐私云盘」：支持文件夹导航。
 * query.folder_id 传了就按目录过滤（'' = 根目录，数字 = 某个文件夹）；
 * 不传则返回全部隐私文件（兼容旧调用方）。视频也会返回 —— 影视视图靠 library 接口分集。
 */
router.get('/files', auth(2), requireUnlock, (req, res) => {
  const hasFolder = req.query.folder_id !== undefined;
  let folderCond = '';
  const params = [req.user.id];
  if (hasFolder) {
    const raw = String(req.query.folder_id || '').trim();
    if (raw === '') {
      folderCond = ' AND f.folder_id IS NULL';
    } else if (/^\d+$/.test(raw)) {
      folderCond = ' AND f.folder_id = ?';
      params.push(Number(raw));
    } else {
      return res.status(400).json({ code: 400, message: 'folder_id 不合法' });
    }
  }
  const rows = db.prepare(`
    SELECT f.*, u.username AS uploader_name
    FROM cloud_file f
    LEFT JOIN sys_user u ON f.uploader_id = u.id
    WHERE f.drive_type = 'private' AND f.drive_user_id = ? AND f.is_privacy = 1${folderCond}
    ORDER BY f.create_time DESC
  `).all(...params);
  // 与服务端缩略图缓存对齐：卡片才能直接用小图，不必每次重新抓帧
  // （导入前后是同一批文件，缩略图按文件 id 缓存，所以普通云盘里生成过的封面这里能直接复用）
  res.json({
    code: 0,
    data: rows.map((r) => ({
      ...r,
      is_video: isVideo(r.file_name) ? 1 : 0,
      has_thumb: fs.existsSync(thumbPath(r.id)) ? 1 : 0
    }))
  });
});

// ---------------- 从云盘导入 ----------------
/**
 * body: { groupKeys: string[], fileIds: number[] }
 * - groupKeys：普通影视库的分组 key，整组视频「同步导入」（集数全收）
 * - fileIds：任意文件（视频 / 文档 / 图片 …），普通文件也会进入隐私空间
 * 只允许导入本人私有盘、当前未标记隐私的文件。
 */
router.post('/import', auth(2), requireUnlock, (req, res) => {
  const groupKeys = Array.isArray(req.body?.groupKeys) ? req.body.groupKeys.map(String).slice(0, 200) : [];
  const fileIds = Array.isArray(req.body?.fileIds)
    ? req.body.fileIds.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500)
    : [];
  if (!groupKeys.length && !fileIds.length) {
    return res.status(400).json({ code: 400, message: '请选择要导入的内容' });
  }

  const ids = new Set(fileIds);

  // 影视合集：从「普通」影视库里找到对应的组，把整组视频全部收进来
  if (groupKeys.length) {
    const plainKeys = groupKeys.map((k) => String(k).replace(/^prv_/, ''));
    const data = buildLibrary(req, { privacy: false });
    for (const g of data.groups) {
      if (plainKeys.includes(g.key)) {
        g.episodes.forEach((e) => ids.add(e.id));
      }
    }
  }

  if (!ids.size) {
    return res.status(404).json({ code: 404, message: '没有找到可导入的文件' });
  }

  const upd = db.prepare(`
    UPDATE cloud_file SET is_privacy = 1
    WHERE id = ? AND drive_type = 'private' AND drive_user_id = ? AND is_privacy = 0
  `);
  const tx = db.transaction((list) => {
    let n = 0;
    for (const id of list) n += upd.run(id, req.user.id).changes;
    return n;
  });
  const moved = tx([...ids]);
  broadcast('cloud', { action: 'privacy_import' });
  res.json({ code: 0, message: `已导入 ${moved} 个文件到隐私空间`, data: { count: moved } });
});

// ---------------- 导出到云盘 ----------------
/** body: { fileIds: number[] } → is_privacy = 0，文件回到云盘原来的位置 */
router.post('/export', auth(2), requireUnlock, (req, res) => {
  const fileIds = Array.isArray(req.body?.fileIds)
    ? req.body.fileIds.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500)
    : [];
  if (!fileIds.length) {
    return res.status(400).json({ code: 400, message: '请选择要导出的文件' });
  }
  const upd = db.prepare(`
    UPDATE cloud_file SET is_privacy = 0
    WHERE id = ? AND drive_type = 'private' AND drive_user_id = ? AND is_privacy = 1
  `);
  const tx = db.transaction((list) => {
    let n = 0;
    for (const id of list) n += upd.run(id, req.user.id).changes;
    return n;
  });
  const moved = tx(fileIds);
  broadcast('cloud', { action: 'privacy_export' });
  res.json({ code: 0, message: `已导出 ${moved} 个文件回云盘`, data: { count: moved } });
});

// ---------------- 云盘内容总览（导入选择器数据源） ----------------
/** 返回本人私有盘里「未隐藏」的全部文件（带文件夹路径），前端按路径分组勾选 */
router.get('/cloud-overview', auth(2), requireUnlock, (req, res) => {
  const files = db.prepare(`
    SELECT id, file_name, file_size, folder_id, is_privacy, create_time
    FROM cloud_file
    WHERE drive_type = 'private' AND drive_user_id = ? AND is_privacy = 0
    ORDER BY create_time DESC
  `).all(req.user.id);

  const folders = db.prepare(`
    SELECT id, name, parent_id FROM cloud_folder
    WHERE drive_type = 'private' AND drive_user_id = ?
  `).all(req.user.id);
  const byId = new Map(folders.map((f) => [f.id, f]));
  const pathOf = (id) => {
    const parts = [];
    let cur = byId.get(id);
    let guard = 0;
    while (cur && guard++ < 32) {
      parts.unshift(cur.name);
      cur = cur.parent_id != null ? byId.get(cur.parent_id) : null;
    }
    return parts.join('/');
  };

  const data = files.map((f) => ({
    id: f.id,
    file_name: f.file_name,
    file_size: f.file_size,
    is_video: isVideo(f.file_name) ? 1 : 0,
    folder_id: f.folder_id,
    folder_path: f.folder_id != null ? pathOf(f.folder_id) : ''
  }));
  res.json({ code: 0, data });
});

export default router;
