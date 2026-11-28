import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { sendMessage } from '../utils/helpers.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

/** 日程时间必须是 YYYY-MM-DD HH:mm:ss 且为真实日期，校验通过前不写库 */
function isScheduleTime(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return false;
  return !Number.isNaN(new Date(s.replace(' ', 'T')).getTime());
}

// Get schedule list by month
router.get('/', auth(), (req, res) => {
  const { month, year } = req.query;
  const role = req.user.role;

  let where = 'WHERE 1=1';
  let params = [];

  // Children can only see family shared + their own personal
  if (role <= 2) {
    where += ' AND (is_personal = 0 OR creator_id = ?)';
    params.push(req.user.id);
  }

  if (year && month) {
    where += " AND strftime('%Y', start_time) = ? AND strftime('%m', start_time) = ?";
    params.push(String(year), String(month).padStart(2, '0'));
  }

  const list = db.prepare(`
    SELECT s.*, u.username as creator_name
    FROM family_schedule s
    LEFT JOIN sys_user u ON s.creator_id = u.id
    ${where}
    ORDER BY s.start_time ASC
  `).all(...params);

  res.json({ code: 0, data: list });
});

// Create schedule
router.post('/', auth(2), (req, res) => {
  const { title, detail, category, start_time, end_time, repeat_rule = 'none', is_personal = 0 } = req.body;
  if (!title || !start_time) {
    return res.status(400).json({ code: 400, message: '请填写标题和开始时间' });
  }
  if (!isScheduleTime(start_time)) {
    return res.status(400).json({ code: 400, message: '开始时间格式无效' });
  }
  if (end_time && !isScheduleTime(end_time)) {
    return res.status(400).json({ code: 400, message: '结束时间格式无效' });
  }

  // Children can only create personal schedules
  const personal = req.user.role <= 2 ? 1 : is_personal;

  const result = db.prepare(`
    INSERT INTO family_schedule (title, detail, category, start_time, end_time, repeat_rule, creator_id, is_personal)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(title, detail || '', category || '家庭', start_time, end_time || null, repeat_rule, req.user.id, personal);

  broadcast('schedule', { action: 'create', id: result.lastInsertRowid });
  res.json({ code: 0, message: '日程创建成功', data: { id: result.lastInsertRowid } });
});

// Update schedule
router.put('/:id', auth(2), (req, res) => {
  const schedule = db.prepare('SELECT * FROM family_schedule WHERE id = ?').get(req.params.id);
  if (!schedule) {
    return res.status(404).json({ code: 404, message: '日程不存在' });
  }
  // Children can only edit their own personal schedules
  if (req.user.role <= 2 && (schedule.creator_id !== req.user.id || schedule.is_personal === 0)) {
    return res.status(403).json({ code: 403, message: '无权编辑此日程' });
  }

  const { title, detail, category, start_time, end_time, repeat_rule } = req.body;
  db.prepare(`
    UPDATE family_schedule SET
      title = ?, detail = ?, category = ?, start_time = ?, end_time = ?, repeat_rule = ?
    WHERE id = ?
  `).run(
    title || schedule.title,
    detail !== undefined ? detail : schedule.detail,
    category || schedule.category,
    start_time || schedule.start_time,
    end_time !== undefined ? end_time : schedule.end_time,
    repeat_rule || schedule.repeat_rule,
    req.params.id
  );

  broadcast('schedule', { action: 'update', id: Number(req.params.id) });
  res.json({ code: 0, message: '更新成功' });
});

// Delete schedule
router.delete('/:id', auth(2), (req, res) => {
  const schedule = db.prepare('SELECT * FROM family_schedule WHERE id = ?').get(req.params.id);
  if (!schedule) {
    return res.status(404).json({ code: 404, message: '日程不存在' });
  }
  if (req.user.role <= 2 && schedule.creator_id !== req.user.id) {
    return res.status(403).json({ code: 403, message: '无权删除此日程' });
  }

  db.prepare('DELETE FROM family_schedule WHERE id = ?').run(req.params.id);
  broadcast('schedule', { action: 'delete', id: Number(req.params.id) });
  res.json({ code: 0, message: '删除成功' });
});

export default router;
