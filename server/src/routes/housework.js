import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { sendMessage } from '../utils/helpers.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

// Get housework schedule (current week)
router.get('/', auth(), (req, res) => {
  const { week } = req.query;
  const role = req.user.role;

  let where = 'WHERE 1=1';
  let params = [];

  // Children see only their own
  if (role <= 2) {
    where += ' AND assignee_id = ?';
    params.push(req.user.id);
  }

  if (week) {
    where += ' AND week_number = ?';
    params.push(Number(week));
  } else {
    // Current week
    const now = new Date();
    const startOfYear = new Date(now.getFullYear(), 0, 1);
    const weekNum = Math.ceil(((now - startOfYear) / 86400000 + startOfYear.getDay() + 1) / 7);
    where += ' AND (week_number = ? OR week_number IS NULL)';
    params.push(weekNum);
  }

  const list = db.prepare(`
    SELECT h.*, u.username as assignee_name
    FROM housework_schedule h
    LEFT JOIN sys_user u ON h.assignee_id = u.id
    ${where}
    ORDER BY h.weekday ASC
  `).all(...params);

  res.json({ code: 0, data: list });
});

// Get housework items config (role >= 3)
router.get('/config', auth(3), (req, res) => {
  const items = db.prepare(`
    SELECT DISTINCT housework_name, weekday, assignee_id, u.username as assignee_name
    FROM housework_schedule h
    LEFT JOIN sys_user u ON h.assignee_id = u.id
    WHERE week_number IS NULL
    ORDER BY weekday ASC
  `).all();
  res.json({ code: 0, data: items });
});

// Set housework schedule (role >= 3)
router.post('/config', auth(3), (req, res) => {
  const { items } = req.body;
  if (!items || !Array.isArray(items)) {
    return res.status(400).json({ code: 400, message: '请提供家务项配置' });
  }

  // Clear existing config (week_number IS NULL)
  db.prepare('DELETE FROM housework_schedule WHERE week_number IS NULL').run();

  const insert = db.prepare('INSERT INTO housework_schedule (weekday, housework_name, assignee_id) VALUES (?, ?, ?)');
  for (const item of items) {
    insert.run(item.weekday, item.housework_name, item.assignee_id);
  }

  broadcast('housework', { action: 'config' });
  res.json({ code: 0, message: '家务排班设置成功' });
});

// Generate weekly schedule from config (role >= 3)
router.post('/generate-week', auth(3), (req, res) => {
  const { week_number } = req.body;
  if (!week_number) {
    return res.status(400).json({ code: 400, message: '请提供周次' });
  }

  // Check if already generated
  const existing = db.prepare('SELECT COUNT(*) as count FROM housework_schedule WHERE week_number = ?').get(week_number);
  if (existing.count > 0) {
    return res.status(400).json({ code: 400, message: '该周次排班已生成' });
  }

  const config = db.prepare('SELECT * FROM housework_schedule WHERE week_number IS NULL').all();
  const insert = db.prepare('INSERT INTO housework_schedule (weekday, housework_name, assignee_id, week_number, is_done) VALUES (?, ?, ?, ?, 0)');

  for (const item of config) {
    insert.run(item.weekday, item.housework_name, item.assignee_id, week_number);
    // Notify assignee
    sendMessage(item.assignee_id, 4, '家务排班通知', `第${week_number}周家务安排：周${item.weekday} - ${item.housework_name}`, item.id);
  }

  broadcast('housework', { action: 'generate' });
  res.json({ code: 0, message: `第${week_number}周排班已生成` });
});

// Mark housework as done
router.put('/:id/done', auth(2), (req, res) => {
  const housework = db.prepare('SELECT * FROM housework_schedule WHERE id = ?').get(req.params.id);
  if (!housework) {
    return res.status(404).json({ code: 404, message: '家务项不存在' });
  }
  if (housework.assignee_id !== req.user.id && req.user.role < 3) {
    return res.status(403).json({ code: 403, message: '只能完成自己的家务' });
  }

  db.prepare("UPDATE housework_schedule SET is_done = 1, done_time = datetime('now','localtime') WHERE id = ?")
    .run(req.params.id);

  broadcast('housework', { action: 'punch' });
  res.json({ code: 0, message: '打卡成功' });
});

// ===== Housework Task (publish/accept) =====

// Publish a task (role >= 3)
router.post('/task', auth(3), (req, res) => {
  const { title, description, deadline } = req.body;
  if (!title) {
    return res.status(400).json({ code: 400, message: '请填写任务标题' });
  }

  const result = db.prepare(`
    INSERT INTO housework_task (title, description, deadline, publisher_id)
    VALUES (?, ?, ?, ?)
  `).run(title, description || '', deadline || null, req.user.id);

  // Notify all children
  const children = db.prepare('SELECT id FROM sys_user WHERE role = 2 AND status = 1').all();
  for (const c of children) {
    sendMessage(c.id, 4, '新家务任务', title, result.lastInsertRowid);
  }

  broadcast('housework', { action: 'publish' });
  res.json({ code: 0, message: '任务发布成功' });
});

// List available tasks (for children to accept)
router.get('/task/list', auth(2), (req, res) => {
  const list = db.prepare(`
    SELECT t.*, u.username as publisher_name,
      r.username as receiver_name
    FROM housework_task t
    LEFT JOIN sys_user u ON t.publisher_id = u.id
    LEFT JOIN sys_user r ON t.receiver_id = r.id
    WHERE t.status IN (0, 1)
    ORDER BY t.create_time DESC
  `).all();

  res.json({ code: 0, data: list });
});

// My accepted tasks
router.get('/task/my', auth(2), (req, res) => {
  const list = db.prepare(`
    SELECT t.*, u.username as publisher_name
    FROM housework_task t
    LEFT JOIN sys_user u ON t.publisher_id = u.id
    WHERE t.receiver_id = ?
    ORDER BY t.create_time DESC
  `).all(req.user.id);

  res.json({ code: 0, data: list });
});

// Manage all tasks (role >= 3)
router.get('/task/manage', auth(3), (req, res) => {
  const list = db.prepare(`
    SELECT t.*, u.username as publisher_name,
      r.username as receiver_name
    FROM housework_task t
    LEFT JOIN sys_user u ON t.publisher_id = u.id
    LEFT JOIN sys_user r ON t.receiver_id = r.id
    ORDER BY t.create_time DESC
  `).all();

  res.json({ code: 0, data: list });
});

// Accept a task (role >= 2)
router.put('/task/:id/accept', auth(2), (req, res) => {
  const task = db.prepare('SELECT * FROM housework_task WHERE id = ?').get(req.params.id);
  if (!task) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  if (task.status !== 0) {
    return res.status(400).json({ code: 400, message: '任务已被接取或已完成' });
  }

  db.prepare("UPDATE housework_task SET receiver_id = ?, status = 1, accept_time = datetime('now','localtime') WHERE id = ?")
    .run(req.user.id, req.params.id);

  // Notify publisher
  sendMessage(task.publisher_id, 4, '任务已被接取', `${req.user.username} 接取了任务：${task.title}`, task.id);

  broadcast('housework', { action: 'claim' });
  res.json({ code: 0, message: '接取成功' });
});

// Mark task as done (role >= 2, only receiver)
router.put('/task/:id/done', auth(2), (req, res) => {
  const task = db.prepare('SELECT * FROM housework_task WHERE id = ?').get(req.params.id);
  if (!task) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  if (task.receiver_id !== req.user.id && req.user.role < 3) {
    return res.status(403).json({ code: 403, message: '只能完成自己接取的任务' });
  }
  if (task.status !== 1) {
    return res.status(400).json({ code: 400, message: '任务状态不允许此操作' });
  }

  db.prepare("UPDATE housework_task SET status = 2, done_time = datetime('now','localtime') WHERE id = ?")
    .run(req.params.id);

  // Notify publisher
  sendMessage(task.publisher_id, 4, '任务已完成待确认', `${task.title} 已标记完成，请确认`, task.id);

  broadcast('housework', { action: 'finish' });
  res.json({ code: 0, message: '已标记完成' });
});

// Confirm task (role >= 3)
router.put('/task/:id/confirm', auth(3), (req, res) => {
  const task = db.prepare('SELECT * FROM housework_task WHERE id = ?').get(req.params.id);
  if (!task) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  if (task.status !== 2) {
    return res.status(400).json({ code: 400, message: '任务状态不允许此操作' });
  }
  if (!task.receiver_id) {
    return res.status(400).json({ code: 400, message: '任务未被接取' });
  }

  db.prepare("UPDATE housework_task SET status = 3, confirm_time = datetime('now','localtime') WHERE id = ?")
    .run(req.params.id);

  // Notify receiver
  sendMessage(task.receiver_id, 4, '任务确认完成', `任务"${task.title}"已确认完成`, task.id);

  broadcast('housework', { action: 'confirm' });
  res.json({ code: 0, message: '已确认完成' });
});

// Cancel task (role >= 3)
router.put('/task/:id/cancel', auth(3), (req, res) => {
  const task = db.prepare('SELECT * FROM housework_task WHERE id = ?').get(req.params.id);
  if (!task) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  if (task.status >= 3) {
    return res.status(400).json({ code: 400, message: '任务已完成，不可取消' });
  }

  db.prepare("UPDATE housework_task SET status = 4 WHERE id = ?").run(req.params.id);

  if (task.receiver_id) {
    sendMessage(task.receiver_id, 4, '任务已取消', `任务"${task.title}"已被取消`, task.id);
  }

  broadcast('housework', { action: 'cancel' });
  res.json({ code: 0, message: '任务已取消' });
});

export default router;
