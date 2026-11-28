/**
 * 吾家影院 · TV 端 / 移动端版本推送
 *
 * 影院本身是网页（改版即生效），但电视盒子/手机上的「壳」或收藏页需要感知新版本：
 *   - 管理员在吾家「系统设置 → 吾家影院更新推送」发布版本并推送
 *   - 推送后 SSE 广播 cinema_update，在线的影院页面立刻弹提示
 *   - 不在线的影院端下次打开时 GET /latest 自查版本号，发现更新也弹提示
 */
import express from 'express';
import { db, auth, authSysAdmin } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

db.exec(`
  CREATE TABLE IF NOT EXISTS cinema_version (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    platform VARCHAR(20) NOT NULL,            -- mobile | tv
    version_name VARCHAR(50) NOT NULL,
    version_code INTEGER NOT NULL DEFAULT 0,
    update_notes TEXT,
    is_pushed INTEGER NOT NULL DEFAULT 0,
    create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
  );
`);

const PLATFORMS = {
  mobile: '吾家影院 · 移动端',
  tv: '吾家影院 · TV端'
};

const cleanPlatform = (p) => (PLATFORMS[String(p || '').toLowerCase()] ? String(p).toLowerCase() : null);

/** 当前各平台已推送的最新版本（影院端自查用） */
router.get('/latest', auth(1), (req, res) => {
  const platform = cleanPlatform(req.query.platform);
  const stmt = db.prepare(
    'SELECT id, platform, version_code, version_name, update_notes, is_pushed, create_time FROM cinema_version WHERE platform = ? AND is_pushed = 1 ORDER BY version_code DESC, id DESC LIMIT 1'
  );
  const data = platform ? stmt.get(platform) || null : null;
  res.json({ code: 0, data });
});

/** 管理端：全部版本列表 */
router.get('/list', authSysAdmin(), (req, res) => {
  const rows = db.prepare('SELECT * FROM cinema_version ORDER BY platform ASC, version_code DESC, id DESC').all();
  res.json({ code: 0, data: rows });
});

/** 管理端：发布版本（可选直接推送） */
router.post('/', authSysAdmin(), (req, res) => {
  const platform = cleanPlatform(req.body?.platform);
  if (!platform) return res.status(400).json({ code: 400, message: 'platform 只能是 mobile 或 tv' });
  const version_name = String(req.body?.version_name || '').trim();
  const version_code = Number(req.body?.version_code);
  if (!version_name) return res.status(400).json({ code: 400, message: '请填写版本名称' });
  if (!Number.isInteger(version_code) || version_code < 1) {
    return res.status(400).json({ code: 400, message: '版本序号必须是 ≥1 的整数' });
  }
  const result = db.prepare(
    'INSERT INTO cinema_version (platform, version_name, version_code, update_notes, is_pushed) VALUES (?, ?, ?, ?, 0)'
  ).run(platform, version_name, version_code, String(req.body?.update_notes || '').slice(0, 2000));
  res.json({ code: 0, message: '版本已发布', data: { id: Number(result.lastInsertRowid) } });
});

/** 管理端：推送（同平台其余版本取消推送标记） */
router.put('/:id/push', authSysAdmin(), (req, res) => {
  const row = db.prepare('SELECT * FROM cinema_version WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '版本不存在' });
  db.prepare('UPDATE cinema_version SET is_pushed = 0 WHERE platform = ?').run(row.platform);
  db.prepare('UPDATE cinema_version SET is_pushed = 1 WHERE id = ?').run(row.id);
  broadcast('cinema_update', {
    platform: row.platform,
    version_code: row.version_code,
    version_name: row.version_name,
    update_notes: row.update_notes || ''
  });
  res.json({ code: 0, message: `已推送 ${PLATFORMS[row.platform]} v${row.version_name}，在线影院端会立即收到提示` });
});

router.delete('/:id', authSysAdmin(), (req, res) => {
  const row = db.prepare('SELECT * FROM cinema_version WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ code: 404, message: '版本不存在' });
  db.prepare('DELETE FROM cinema_version WHERE id = ?').run(row.id);
  res.json({ code: 0, message: '已删除' });
});

export default router;
