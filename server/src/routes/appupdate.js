import express from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db, authSysAdmin } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = express.Router();

const UPDATE_ROOT = path.join(__dirname, '..', '..', 'app-updates');
if (!fs.existsSync(UPDATE_ROOT)) fs.mkdirSync(UPDATE_ROOT, { recursive: true });

db.exec(`
  CREATE TABLE IF NOT EXISTS app_version (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version_code INTEGER NOT NULL,
    version_name VARCHAR(50) NOT NULL,
    update_notes TEXT,
    file_name VARCHAR(255) NOT NULL,
    stored_name VARCHAR(255) NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    file_path VARCHAR(500) NOT NULL,
    is_pushed INTEGER NOT NULL DEFAULT 0,
    create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
  );
`);

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPDATE_ROOT),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname);
      cb(null, `update_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
    }
  }),
  limits: { fileSize: 500 * 1024 * 1024 }
});

function decodeName(s) {
  if (!s) return s;
  try { return Buffer.from(s, 'latin1').toString('utf8'); } catch { return s; }
}

router.post('/upload', authSysAdmin(), upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ code: 400, message: '请选择APK文件' });
  const { version_code, version_name, update_notes } = req.body;
  if (!version_code || !version_name) {
    return res.status(400).json({ code: 400, message: '请填写版本号和版本名称' });
  }
  const fileName = decodeName(req.file.originalname);
  const result = db.prepare(
    `INSERT INTO app_version (version_code, version_name, update_notes, file_name, stored_name, file_size, file_path)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(Number(version_code), version_name, update_notes || '', fileName, req.file.filename, req.file.size, req.file.path);
  res.json({ code: 0, message: '上传成功', data: { id: result.lastInsertRowid } });
});

router.get('/latest', (req, res) => {
  const row = db.prepare(
    'SELECT id, version_code, version_name, update_notes, file_name, file_size, is_pushed, create_time FROM app_version WHERE is_pushed = 1 ORDER BY version_code DESC LIMIT 1'
  ).get();
  res.json({ code: 0, data: row || null });
});

router.get('/list', authSysAdmin(), (req, res) => {
  const rows = db.prepare('SELECT * FROM app_version ORDER BY version_code DESC').all();
  res.json({ code: 0, data: rows });
});

router.put('/:id/push', authSysAdmin(), (req, res) => {
  const row = db.prepare('SELECT * FROM app_version WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '版本不存在' });
  db.prepare('UPDATE app_version SET is_pushed = 0').run();
  db.prepare('UPDATE app_version SET is_pushed = 1 WHERE id = ?').run(req.params.id);
  broadcast('appupdate', {
    action: 'push',
    id: Number(req.params.id),
    title: 'v' + row.version_name,
    content: row.update_notes || '有新版本可用，点击更新'
  });
  res.json({ code: 0, message: '已推送，安卓端将在下次打开时收到更新提示' });
});

router.delete('/:id', authSysAdmin(), (req, res) => {
  const row = db.prepare('SELECT * FROM app_version WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '版本不存在' });
  if (fs.existsSync(row.file_path)) {
    try { fs.unlinkSync(row.file_path); } catch (e) { console.error('[AppUpdate] delete file failed:', e.message); }
  }
  db.prepare('DELETE FROM app_version WHERE id = ?').run(req.params.id);
  res.json({ code: 0, message: '已删除' });
});

router.get('/download/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM app_version WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '版本不存在' });
  if (!fs.existsSync(row.file_path)) return res.status(404).json({ code: 404, message: '文件已丢失' });
  res.download(row.file_path, row.file_name);
});

export default router;
