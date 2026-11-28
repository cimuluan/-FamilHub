import express from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db, auth } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = express.Router();

// 安装包存放目录（与 app-updates 平级，不放在 /uploads 静态目录下，避免被直接枚举下载）
const SW_ROOT = path.join(__dirname, '..', '..', 'software-downloads');
if (!fs.existsSync(SW_ROOT)) fs.mkdirSync(SW_ROOT, { recursive: true });

db.exec(`
  CREATE TABLE IF NOT EXISTS software_release (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform VARCHAR(20) NOT NULL,
    version_name VARCHAR(50) NOT NULL,
    version_code INTEGER NOT NULL DEFAULT 0,
    update_notes TEXT,
    file_name VARCHAR(255) NOT NULL,
    stored_name VARCHAR(255) NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    file_path VARCHAR(500) NOT NULL,
    is_published INTEGER NOT NULL DEFAULT 1,
    download_count INTEGER NOT NULL DEFAULT 0,
    uploader_id INTEGER,
    uploader_name VARCHAR(50),
    create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
  );
`);

// 平台 → 允许的安装包扩展名
const PLATFORMS = {
  android: { label: '安卓 App', exts: ['.apk'], accept: '.apk' },
  windows: { label: 'Windows 客户端', exts: ['.exe', '.msi', '.zip', '.7z', '.rar'], accept: '.exe,.msi,.zip,.7z,.rar' },
  // 吾家影院三端（网页之外的分发渠道：PC 快捷包 / 手机壳 APK / TV 壳 APK）
  cinema_pc: { label: '吾家影院 · 电脑端', exts: ['.exe', '.msi', '.zip', '.7z', '.rar'], accept: '.exe,.msi,.zip,.7z,.rar' },
  cinema_mobile: { label: '吾家影院 · 移动端', exts: ['.apk'], accept: '.apk' },
  cinema_tv: { label: '吾家影院 · TV端', exts: ['.apk'], accept: '.apk' }
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, SW_ROOT),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `sw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
    }
  }),
  limits: { fileSize: 1024 * 1024 * 1024 } // 1GB，Windows 安装包可能较大
});

// multer 的中文文件名默认按 latin1 解码，这里修正回 utf8
function decodeName(s) {
  if (!s) return s;
  try { return Buffer.from(s, 'latin1').toString('utf8'); } catch { return s; }
}

function formatSize(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
  return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

// 原生下载器（安卓 WebView / 浏览器直链）不会带 Authorization 头，只能走 ?token=
function tokenFromQuery(req, res, next) {
  const token = req.query.token || '';
  if (token) req.headers.authorization = `Bearer ${token}`;
  next();
}

// 平台元信息，供前端渲染（无需鉴权，不含敏感数据）
router.get('/platforms', (req, res) => {
  const list = Object.entries(PLATFORMS).map(([key, v]) => ({
    key, label: v.label, accept: v.accept, exts: v.exts
  }));
  res.json({ code: 0, data: list });
});

// 上传新版本（仅超管）
router.post('/upload', auth(4), upload.single('file'), (req, res) => {
  const platform = String(req.body.platform || '').toLowerCase();
  if (!PLATFORMS[platform]) {
    if (req.file) tryUnlink(req.file.path);
    return res.status(400).json({ code: 400, message: '平台不合法，只能是 android 或 windows' });
  }
  const version_name = String(req.body.version_name || '').trim();
  if (!req.file) return res.status(400).json({ code: 400, message: '请选择安装包文件' });
  if (!version_name) {
    tryUnlink(req.file.path);
    return res.status(400).json({ code: 400, message: '请填写版本号' });
  }
  const ext = path.extname(req.file.originalname).toLowerCase();
  if (!PLATFORMS[platform].exts.includes(ext)) {
    tryUnlink(req.file.path);
    return res.status(400).json({
      code: 400,
      message: `${PLATFORMS[platform].label}只支持 ${PLATFORMS[platform].exts.join(' / ')} 格式，当前是 ${ext || '未知'}`
    });
  }

  const fileName = decodeName(req.file.originalname);
  const result = db.prepare(
    `INSERT INTO software_release
     (platform, version_name, version_code, update_notes, file_name, stored_name, file_size, file_path, is_published, uploader_id, uploader_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    platform,
    version_name,
    Number(req.body.version_code) || 0,
    req.body.update_notes || '',
    fileName,
    req.file.filename,
    req.file.size,
    req.file.path,
    req.user.id,
    req.user.username || req.user.name || ''
  );

  broadcast('software', {
    action: 'publish',
    id: Number(result.lastInsertRowid),
    platform,
    title: `${PLATFORMS[platform].label} v${version_name} 已发布`,
    content: req.body.update_notes || '有新版本可以下载更新'
  });

  res.json({ code: 0, message: '上传成功，已上架', data: { id: result.lastInsertRowid } });
});

// 版本列表：管理员看全部（含下架），普通成员只拿到各平台最新上架的一条
router.get('/list', auth(1), (req, res) => {
  if (req.user.role >= 4) {
    const rows = db.prepare('SELECT * FROM software_release ORDER BY platform ASC, id DESC').all();
    return res.json({ code: 0, data: rows.map(r => ({ ...r, size_text: formatSize(r.file_size) })), isAdmin: true });
  }
  // 历史版本、下载次数、存储路径都属于管理信息，不下发给普通成员。
  // file_name 保留：App 内原生下载器要靠它决定保存名
  const stmt = db.prepare(
    'SELECT * FROM software_release WHERE platform = ? AND is_published = 1 ORDER BY version_code DESC, id DESC LIMIT 1'
  );
  const rows = Object.keys(PLATFORMS).map(k => stmt.get(k)).filter(Boolean).map(r => ({
    id: r.id,
    platform: r.platform,
    version_name: r.version_name,
    update_notes: r.update_notes,
    file_name: r.file_name,
    file_size: r.file_size,
    size_text: formatSize(r.file_size),
    is_published: 1,
    create_time: r.create_time
  }));
  res.json({ code: 0, data: rows, isAdmin: false });
});

// 普通成员可见字段：管理员信息（下载次数、存储路径、上传者）一律不下发
function publicView(r) {
  if (!r) return null;
  return {
    id: r.id,
    platform: r.platform,
    version_name: r.version_name,
    update_notes: r.update_notes,
    file_name: r.file_name,
    file_size: r.file_size,
    size_text: formatSize(r.file_size),
    is_published: r.is_published ? 1 : 0,
    create_time: r.create_time
  };
}

// 各平台最新上架版本（不传 platform 则返回每个平台各一条）
router.get('/latest', auth(1), (req, res) => {
  const admin = req.user.role >= 4;
  const shape = (r) => (admin ? (r ? { ...r, size_text: formatSize(r.file_size) } : null) : publicView(r));
  const { platform } = req.query;
  if (platform) {
    if (!PLATFORMS[platform]) return res.status(400).json({ code: 400, message: '平台不合法' });
    const row = db.prepare(
      'SELECT * FROM software_release WHERE platform = ? AND is_published = 1 ORDER BY version_code DESC, id DESC LIMIT 1'
    ).get(platform);
    return res.json({ code: 0, data: shape(row) });
  }
  const stmt = db.prepare(
    'SELECT * FROM software_release WHERE platform = ? AND is_published = 1 ORDER BY version_code DESC, id DESC LIMIT 1'
  );
  const data = {};
  for (const k of Object.keys(PLATFORMS)) data[k] = shape(stmt.get(k));
  res.json({ code: 0, data });
});

// 上架 / 下架
router.put('/:id/publish', auth(4), (req, res) => {
  const row = db.prepare('SELECT * FROM software_release WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '版本不存在' });
  const published = req.body.published === undefined ? (row.is_published ? 0 : 1) : (Number(req.body.published) ? 1 : 0);
  db.prepare('UPDATE software_release SET is_published = ? WHERE id = ?').run(published, req.params.id);
  res.json({ code: 0, message: published ? '已上架' : '已下架' });
});

// 删除（连带删除文件）
router.delete('/:id', auth(4), (req, res) => {
  const row = db.prepare('SELECT * FROM software_release WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '版本不存在' });
  tryUnlink(row.file_path);
  db.prepare('DELETE FROM software_release WHERE id = ?').run(req.params.id);
  res.json({ code: 0, message: '已删除' });
});

// 下载：支持 Bearer 头与 ?token=（原生下载器 / 直链）
router.get('/download/:id', tokenFromQuery, auth(1), (req, res) => {
  const row = db.prepare('SELECT * FROM software_release WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '版本不存在' });
  if (!row.is_published && req.user.role < 4) {
    return res.status(403).json({ code: 403, message: '该版本已下架' });
  }
  if (!fs.existsSync(row.file_path)) return res.status(404).json({ code: 404, message: '文件已丢失' });
  db.prepare('UPDATE software_release SET download_count = download_count + 1 WHERE id = ?').run(row.id);
  res.download(row.file_path, row.file_name);
});

function tryUnlink(p) {
  if (!p) return;
  try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (e) { console.error('[Software] delete file failed:', e.message); }
}

export default router;
