import express from 'express';
import { db, auth } from '../middleware/auth.js';

const router = express.Router();

// Get messages
router.get('/', auth(), (req, res) => {
  const { page = 1, pageSize = 20, type, isRead } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE user_id = ?';
  let params = [req.user.id];
  if (type !== undefined && type !== '') {
    where += ' AND type = ?';
    params.push(Number(type));
  }
  if (isRead !== undefined && isRead !== '') {
    where += ' AND is_read = ?';
    params.push(Number(isRead));
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM sys_message ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT * FROM sys_message ${where}
    ORDER BY create_time DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  // Unread count
  const unreadCount = db.prepare('SELECT COUNT(*) as count FROM sys_message WHERE user_id = ? AND is_read = 0').get(req.user.id).count;

  res.json({ code: 0, data: { list, total, unreadCount, page: Number(page), pageSize: Number(pageSize) } });
});

// Per-type counts for the current user (for tab badges)
router.get('/summary', auth(), (req, res) => {
  const rows = db.prepare('SELECT type, COUNT(*) as count FROM sys_message WHERE user_id = ? GROUP BY type').all(req.user.id);
  const counts = { all: 0 };
  for (const r of rows) {
    counts[r.type] = r.count;
    counts.all += r.count;
  }
  res.json({ code: 0, data: counts });
});

// Mark as read
router.put('/:id/read', auth(), (req, res) => {
  db.prepare('UPDATE sys_message SET is_read = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ code: 0, message: '已标记为已读' });
});

// Mark all as read
router.put('/read-all', auth(), (req, res) => {
  db.prepare('UPDATE sys_message SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(req.user.id);
  res.json({ code: 0, message: '全部已读' });
});

// Delete message
router.delete('/:id', auth(), (req, res) => {
  db.prepare('DELETE FROM sys_message WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ code: 0, message: '已删除' });
});

export default router;
