import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { sendMessage } from '../utils/helpers.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

// Get task hall (available tasks)
router.get('/hall/list', auth(), (req, res) => {
  const { page = 1, pageSize = 10 } = req.query;
  const offset = (page - 1) * pageSize;

  const where = 'WHERE t.status = 0';
  const total = db.prepare(`SELECT COUNT(*) as count FROM family_task t ${where}`).get().count;
  const list = db.prepare(`
    SELECT t.*, u.username as publisher_name, r.username as receiver_name
    FROM family_task t
    LEFT JOIN sys_user u ON t.publisher_id = u.id
    LEFT JOIN sys_user r ON t.receiver_id = r.id
    ${where}
    ORDER BY t.create_time DESC
    LIMIT ? OFFSET ?
  `).all(Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Get my tasks
router.get('/my/list', auth(), (req, res) => {
  const { page = 1, pageSize = 10, status } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE t.receiver_id = ?';
  let params = [req.user.id];
  // status 支持逗号分隔多值（如 0,1,2），首页「我的任务」用它排除已完成
  if (status !== undefined && status !== '') {
    const statuses = String(status).split(',').map((s) => Number(s)).filter((n) => !Number.isNaN(n));
    if (statuses.length === 1) {
      where += ' AND t.status = ?';
      params.push(statuses[0]);
    } else if (statuses.length > 1) {
      where += ` AND t.status IN (${statuses.map(() => '?').join(',')})`;
      params.push(...statuses);
    }
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM family_task t ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT t.*, u.username as publisher_name, r.username as receiver_name
    FROM family_task t
    LEFT JOIN sys_user u ON t.publisher_id = u.id
    LEFT JOIN sys_user r ON t.receiver_id = r.id
    ${where}
    ORDER BY t.create_time DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Get all tasks (management)
router.get('/manage/list', auth(3), (req, res) => {
  const { page = 1, pageSize = 10, status, keyword = '' } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE 1=1';
  let params = [];
  if (status !== undefined && status !== '') {
    where += ' AND t.status = ?';
    params.push(Number(status));
  }
  if (keyword) {
    where += ' AND t.title LIKE ?';
    params.push(`%${keyword}%`);
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM family_task t ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT t.*, u.username as publisher_name, r.username as receiver_name
    FROM family_task t
    LEFT JOIN sys_user u ON t.publisher_id = u.id
    LEFT JOIN sys_user r ON t.receiver_id = r.id
    ${where}
    ORDER BY t.create_time DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Create task (role >= 3)
router.post('/', auth(3), (req, res) => {
  const { title, description, type = 1, cycle, deadline } = req.body;
  if (!title) {
    return res.status(400).json({ code: 400, message: '请填写任务标题' });
  }
  const result = db.prepare(`
    INSERT INTO family_task (title, description, type, cycle, deadline, publisher_id, status)
    VALUES (?, ?, ?, ?, ?, ?, 0)
  `).run(title, description || '', type, cycle || '', deadline || null, req.user.id);

  broadcast('task', { action: 'create', id: result.lastInsertRowid });
  res.json({ code: 0, message: '任务发布成功', data: { id: result.lastInsertRowid } });
});

// Claim task
router.put('/:id/claim', auth(2), (req, res) => {
  const task = db.prepare('SELECT * FROM family_task WHERE id = ?').get(req.params.id);
  if (!task) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  if (task.status !== 0) {
    return res.status(400).json({ code: 400, message: '任务已被领取或不可领取' });
  }

  db.prepare("UPDATE family_task SET receiver_id = ?, status = 1, update_time = datetime('now','localtime') WHERE id = ?")
    .run(req.user.id, req.params.id);

  // Notify publisher
  sendMessage(task.publisher_id, 3, '任务被领取', `${req.user.username} 领取了任务「${task.title}」`, task.id);

  broadcast('task', { action: 'claim', id: Number(req.params.id) });
  res.json({ code: 0, message: '领取成功' });
});

// Submit task completion
router.put('/:id/submit', auth(2), (req, res) => {
  const { finish_desc = '' } = req.body;
  const task = db.prepare('SELECT * FROM family_task WHERE id = ?').get(req.params.id);
  if (!task) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  if (task.receiver_id !== req.user.id) {
    return res.status(403).json({ code: 403, message: '只能提交自己领取的任务' });
  }
  if (task.status !== 1) {
    return res.status(400).json({ code: 400, message: '任务状态不允许提交' });
  }

  db.prepare("UPDATE family_task SET status = 2, finish_desc = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(finish_desc, req.params.id);

  // Notify publisher
  sendMessage(task.publisher_id, 3, '任务待审核', `${req.user.username} 提交了任务「${task.title}」的完成报告`, task.id);

  broadcast('task', { action: 'submit', id: Number(req.params.id) });
  res.json({ code: 0, message: '提交成功，等待审核' });
});

// Audit task (role >= 3)
router.put('/:id/audit', auth(3), (req, res) => {
  const { status, audit_remark = '' } = req.body;
  if (![3, 4].includes(status)) {
    return res.status(400).json({ code: 400, message: '无效的审核状态' });
  }

  const task = db.prepare('SELECT * FROM family_task WHERE id = ?').get(req.params.id);
  if (!task) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  if (task.status !== 2) {
    return res.status(400).json({ code: 400, message: '任务状态不允许审核' });
  }

  db.prepare("UPDATE family_task SET status = ?, audit_remark = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(status, audit_remark, req.params.id);

  // Notify receiver
  const resultText = status === 3 ? '审核通过' : '审核驳回';
  sendMessage(task.receiver_id, 3, `任务${resultText}`, `任务「${task.title}」${resultText}。${audit_remark}`, task.id);

  broadcast('task', { action: 'audit', id: Number(req.params.id) });
  res.json({ code: 0, message: '审核成功' });
});

// Update task (role >= 3)
router.put('/:id', auth(3), (req, res) => {
  const { title, description, type, cycle, deadline } = req.body;
  const task = db.prepare('SELECT * FROM family_task WHERE id = ?').get(req.params.id);
  if (!task) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  db.prepare(`
    UPDATE family_task SET
      title = ?, description = ?, type = ?, cycle = ?, deadline = ?,
      update_time = datetime('now','localtime')
    WHERE id = ?
  `).run(
    title || task.title,
    description !== undefined ? description : task.description,
    type || task.type,
    cycle !== undefined ? cycle : task.cycle,
    deadline !== undefined ? deadline : task.deadline,
    req.params.id
  );
  broadcast('task', { action: 'update', id: Number(req.params.id) });
  res.json({ code: 0, message: '更新成功' });
});

// Delete task (role >= 3)
router.delete('/:id', auth(3), (req, res) => {
  const result = db.prepare('DELETE FROM family_task WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    return res.status(404).json({ code: 404, message: '任务不存在' });
  }
  broadcast('task', { action: 'delete', id: Number(req.params.id) });
  res.json({ code: 0, message: '删除成功' });
});

export default router;
