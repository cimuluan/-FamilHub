import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { sendMessage } from '../utils/helpers.js';

const router = express.Router();

// Status: 0=pending, 1=processing(replied), 2=resolved, 3=closed
// Message type 6 = feedback notification

// Submit feedback (all logged-in users)
router.post('/', auth(1), (req, res) => {
  const { type, title, content } = req.body;
  if (!type || !title || !content) {
    return res.status(400).json({ code: 400, message: '请填写完整反馈信息' });
  }

  const result = db.prepare('INSERT INTO user_feedback (user_id, type, title, content) VALUES (?, ?, ?, ?)')
    .run(req.user.id, type, title, content);

  // Notify all parents/admins with type=6 (feedback notification)
  const parents = db.prepare('SELECT id FROM sys_user WHERE role >= 3 AND status = 1').all();
  for (const p of parents) {
    sendMessage(p.id, 6, '新反馈通知', `${req.user.username} 提交了反馈：${title}`, result.lastInsertRowid);
  }

  res.json({ code: 0, message: '反馈提交成功' });
});

// My feedback list
router.get('/my', auth(1), (req, res) => {
  const { page = 1, pageSize = 20 } = req.query;
  const offset = (page - 1) * pageSize;

  const total = db.prepare('SELECT COUNT(*) as count FROM user_feedback WHERE user_id = ?').get(req.user.id).count;
  const list = db.prepare(`
    SELECT f.*, r.username as replier_name
    FROM user_feedback f
    LEFT JOIN sys_user r ON f.reply_by = r.id
    WHERE f.user_id = ?
    ORDER BY f.create_time DESC LIMIT ? OFFSET ?
  `).all(req.user.id, Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Feedback statistics (role >= 3)
router.get('/stats', auth(3), (req, res) => {
  const stats = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 0 THEN 1 ELSE 0 END) as pending,
      SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) as processing,
      SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END) as resolved,
      SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END) as closed
    FROM user_feedback
  `).get();

  res.json({ code: 0, data: stats || { total: 0, pending: 0, processing: 0, resolved: 0, closed: 0 } });
});

// All feedback list (role >= 3)
router.get('/', auth(3), (req, res) => {
  const { page = 1, pageSize = 20, status, type } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE 1=1';
  const params = [];
  if (status !== undefined && status !== '') {
    where += ' AND f.status = ?';
    params.push(Number(status));
  }
  if (type) {
    where += ' AND f.type = ?';
    params.push(type);
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM user_feedback f ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT f.*, u.username as user_name, u.avatar as user_avatar,
      r.username as replier_name
    FROM user_feedback f
    LEFT JOIN sys_user u ON f.user_id = u.id
    LEFT JOIN sys_user r ON f.reply_by = r.id
    ${where}
    ORDER BY f.create_time DESC LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Get single feedback detail
router.get('/:id', auth(1), (req, res) => {
  const feedback = db.prepare(`
    SELECT f.*, u.username as user_name, u.avatar as user_avatar,
      r.username as replier_name
    FROM user_feedback f
    LEFT JOIN sys_user u ON f.user_id = u.id
    LEFT JOIN sys_user r ON f.reply_by = r.id
    WHERE f.id = ?
  `).get(req.params.id);

  if (!feedback) {
    return res.status(404).json({ code: 404, message: '反馈不存在' });
  }

  // Regular users can only view their own feedback
  if (req.user.role < 3 && feedback.user_id !== req.user.id) {
    return res.status(403).json({ code: 403, message: '无权查看' });
  }

  res.json({ code: 0, data: feedback });
});

// Reply to feedback (role >= 3) - sets status to 1 (processing)
router.put('/:id/reply', auth(3), (req, res) => {
  const { reply } = req.body;
  if (!reply) {
    return res.status(400).json({ code: 400, message: '请输入回复内容' });
  }

  const feedback = db.prepare('SELECT * FROM user_feedback WHERE id = ?').get(req.params.id);
  if (!feedback) {
    return res.status(404).json({ code: 404, message: '反馈不存在' });
  }

  // If already resolved/closed, reopen to processing
  const newStatus = feedback.status >= 2 ? 1 : 1;

  db.prepare("UPDATE user_feedback SET reply = ?, reply_by = ?, status = ?, reply_time = datetime('now','localtime') WHERE id = ?")
    .run(reply, req.user.id, newStatus, req.params.id);

  // Notify the feedback submitter
  sendMessage(feedback.user_id, 6, '反馈回复通知', `您的反馈"${feedback.title}"已收到回复，请查看`, feedback.id);

  res.json({ code: 0, message: '回复成功' });
});

// User confirms feedback is resolved (status 1 -> 2)
router.put('/:id/confirm', auth(1), (req, res) => {
  const feedback = db.prepare('SELECT * FROM user_feedback WHERE id = ?').get(req.params.id);
  if (!feedback) {
    return res.status(404).json({ code: 404, message: '反馈不存在' });
  }

  // Only the submitter can confirm
  if (feedback.user_id !== req.user.id) {
    return res.status(403).json({ code: 403, message: '只能确认自己的反馈' });
  }

  if (feedback.status !== 1) {
    return res.status(400).json({ code: 400, message: '当前状态无法确认已解决' });
  }

  db.prepare("UPDATE user_feedback SET status = 2, resolve_time = datetime('now','localtime') WHERE id = ?")
    .run(req.params.id);

  // Notify parents/admins
  const parents = db.prepare('SELECT id FROM sys_user WHERE role >= 3 AND status = 1').all();
  for (const p of parents) {
    sendMessage(p.id, 6, '反馈已解决', `用户确认反馈"${feedback.title}"已解决`, feedback.id);
  }

  res.json({ code: 0, message: '已确认解决' });
});

// Admin marks feedback as resolved (status -> 2)
router.put('/:id/resolve', auth(3), (req, res) => {
  const feedback = db.prepare('SELECT * FROM user_feedback WHERE id = ?').get(req.params.id);
  if (!feedback) {
    return res.status(404).json({ code: 404, message: '反馈不存在' });
  }

  db.prepare("UPDATE user_feedback SET status = 2, resolve_time = datetime('now','localtime') WHERE id = ?")
    .run(req.params.id);

  // Notify the submitter
  sendMessage(feedback.user_id, 6, '反馈已解决', `您的反馈"${feedback.title}"已被标记为已解决`, feedback.id);

  res.json({ code: 0, message: '已标记为已解决' });
});

// Close feedback (role >= 3) - status -> 3
router.put('/:id/close', auth(3), (req, res) => {
  const feedback = db.prepare('SELECT * FROM user_feedback WHERE id = ?').get(req.params.id);
  if (!feedback) {
    return res.status(404).json({ code: 404, message: '反馈不存在' });
  }

  db.prepare("UPDATE user_feedback SET status = 3 WHERE id = ?").run(req.params.id);

  // Notify the submitter
  sendMessage(feedback.user_id, 6, '反馈已关闭', `您的反馈"${feedback.title}"已被关闭`, feedback.id);

  res.json({ code: 0, message: '已关闭' });
});

// Reopen feedback (role >= 3) - status -> 0
router.put('/:id/reopen', auth(3), (req, res) => {
  const feedback = db.prepare('SELECT * FROM user_feedback WHERE id = ?').get(req.params.id);
  if (!feedback) {
    return res.status(404).json({ code: 404, message: '反馈不存在' });
  }

  db.prepare("UPDATE user_feedback SET status = 0 WHERE id = ?").run(req.params.id);

  res.json({ code: 0, message: '已重新打开' });
});

export default router;
