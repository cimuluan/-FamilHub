import express from 'express';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { db, auth } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = express.Router();

// Configure multer for photo uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, '..', '..', 'uploads', 'album'));
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `photo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.mp4', '.mov', '.avi', '.mkv', '.webm', '.m4v'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  }
});

// Ensure upload base directory exists
import fs from 'fs';
const uploadBaseDir = path.join(__dirname, '..', '..', 'uploads', 'album');
if (!fs.existsSync(uploadBaseDir)) {
  fs.mkdirSync(uploadBaseDir, { recursive: true });
}

// Turn a category name into a safe folder name (keeps Chinese, strips illegal chars)
function slugifyCategory(name) {
  const clean = (name || '').trim().replace(/[\/\\:*?"<>|]/g, '').replace(/\s+/g, '_');
  return clean.slice(0, 30) || '未分类';
}

// Get album list
router.get('/', auth(), (req, res) => {
  const list = db.prepare(`
    SELECT a.*, u.username as creator_name,
      (SELECT COUNT(*) FROM album_photo WHERE album_id = a.id) as photo_count
    FROM family_album a
    LEFT JOIN sys_user u ON a.creator_id = u.id
    ORDER BY a.create_time DESC
  `).all();
  res.json({ code: 0, data: list });
});

// Get album photos (optionally filtered by category)
router.get('/:id/photos', auth(), (req, res) => {
  const { page = 1, pageSize = 30, category = '' } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE album_id = ?';
  const params = [req.params.id];
  if (category) {
    where += ' AND category = ?';
    params.push(category);
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM album_photo ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT p.*, u.username as uploader_name
    FROM album_photo p
    LEFT JOIN sys_user u ON p.uploader_id = u.id
    ${where}
    ORDER BY p.create_time DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  const categories = db.prepare('SELECT DISTINCT category FROM album_photo WHERE album_id = ? ORDER BY category')
    .all(req.params.id).map(r => r.category);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize), categories } });
});

// Create album (role >= 2)
router.post('/', auth(2), (req, res) => {
  const { name, description = '', cover = '' } = req.body;
  if (!name) {
    return res.status(400).json({ code: 400, message: '请填写相册名称' });
  }
  const result = db.prepare('INSERT INTO family_album (name, cover, description, creator_id) VALUES (?, ?, ?, ?)')
    .run(name, cover, description, req.user.id);
  broadcast('album', { action: 'create', id: result.lastInsertRowid });
  res.json({ code: 0, message: '相册创建成功', data: { id: result.lastInsertRowid } });
});

// Upload photos (sorted into a category subfolder automatically)
// NOTE: category is passed via the query string (?category=...) because multipart
// form-field decoding can mangle non-ASCII (e.g. Chinese) values in some setups.
router.post('/:id/upload', auth(2), upload.array('photos', 500), (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ code: 400, message: '请选择照片' });
  }
  const category = slugifyCategory(req.query.category || req.body.category);
  const categoryDir = path.join(uploadBaseDir, category);
  if (!fs.existsSync(categoryDir)) {
    fs.mkdirSync(categoryDir, { recursive: true });
  }

  const { shoot_time } = req.body;
  const insert = db.prepare('INSERT INTO album_photo (album_id, url, uploader_id, shoot_time, category) VALUES (?, ?, ?, ?, ?)');

  const photos = req.files.map(f => {
    const filename = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}${path.extname(f.originalname)}`;
    fs.renameSync(f.path, path.join(categoryDir, filename));
    const url = `/uploads/album/${encodeURIComponent(category)}/${filename}`;
    const result = insert.run(req.params.id, url, req.user.id, shoot_time || null, category);
    return { id: result.lastInsertRowid, url, category };
  });

  broadcast('album', { action: 'upload', albumId: Number(req.params.id) });
  res.json({ code: 0, message: `成功上传 ${photos.length} 个文件`, data: photos });
});

// Delete photo (role >= 3 or uploader)
router.delete('/photo/:photoId', auth(2), (req, res) => {
  const photo = db.prepare('SELECT * FROM album_photo WHERE id = ?').get(req.params.photoId);
  if (!photo) {
    return res.status(404).json({ code: 404, message: '照片不存在' });
  }
  if (photo.uploader_id !== req.user.id && req.user.role < 3) {
    return res.status(403).json({ code: 403, message: '无权删除' });
  }

  // Delete file (url uses an encoded category segment)
  const filePath = path.join(__dirname, '..', '..', decodeURIComponent(photo.url.replace(/^\//, '')));
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }

  db.prepare('DELETE FROM album_photo WHERE id = ?').run(req.params.photoId);
  broadcast('album', { action: 'delete_photo' });
  res.json({ code: 0, message: '照片已删除' });
});

// Delete album (role >= 3)
router.delete('/:id', auth(3), (req, res) => {
  // Delete all photos in album
  const photos = db.prepare('SELECT url FROM album_photo WHERE album_id = ?').all(req.params.id);
  for (const p of photos) {
    const filePath = path.join(__dirname, '..', '..', decodeURIComponent(p.url.replace(/^\//, '')));
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
  db.prepare('DELETE FROM family_album WHERE id = ?').run(req.params.id);
  broadcast('album', { action: 'delete', id: Number(req.params.id) });
  res.json({ code: 0, message: '相册已删除' });
});

export default router;
