import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

// Get vote list
router.get('/', auth(), (req, res) => {
  const { page = 1, pageSize = 10, status } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE 1=1';
  let params = [];
  if (status !== undefined && status !== '') {
    where += ' AND v.status = ?';
    params.push(Number(status));
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM policy_vote v ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT v.*, u.username as sponsor_name,
      (SELECT COUNT(*) FROM vote_record WHERE vote_id = v.id) as total_voters
    FROM policy_vote v
    LEFT JOIN sys_user u ON v.sponsor_id = u.id
    ${where}
    ORDER BY v.create_time DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Get vote detail with options
router.get('/:id', auth(), (req, res) => {
  const vote = db.prepare(`
    SELECT v.*, u.username as sponsor_name
    FROM policy_vote v
    LEFT JOIN sys_user u ON v.sponsor_id = u.id
    WHERE v.id = ?
  `).get(req.params.id);

  if (!vote) {
    return res.status(404).json({ code: 404, message: '投票不存在' });
  }

  const options = db.prepare('SELECT * FROM vote_option WHERE vote_id = ?').all(req.params.id);

  // Check if user has voted
  const myVote = db.prepare('SELECT * FROM vote_record WHERE vote_id = ? AND user_id = ?').get(req.params.id, req.user.id);

  // Hide results if not public and user is not admin
  const canSeeResult = vote.result_public === 1 || req.user.role >= 3 || myVote;
  if (!canSeeResult) {
    options.forEach(o => o.vote_count = '***');
  }

  res.json({
    code: 0,
    data: {
      ...vote,
      options,
      hasVoted: !!myVote,
      myOptionIds: myVote ? myVote.option_ids : null
    }
  });
});

// Create vote (role >= 3)
router.post('/', auth(3), (req, res) => {
  const { title, description, policy_id, vote_type = 1, end_time, result_public = 1, options } = req.body;
  if (!title || !end_time || !options || options.length === 0) {
    return res.status(400).json({ code: 400, message: '请填写标题、截止时间和选项' });
  }

  const result = db.prepare(`
    INSERT INTO policy_vote (title, description, policy_id, vote_type, end_time, result_public, status, sponsor_id)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `).run(title, description || '', policy_id || null, vote_type, end_time, result_public, req.user.id);

  const insertOption = db.prepare('INSERT INTO vote_option (vote_id, option_content) VALUES (?, ?)');
  for (const opt of options) {
    insertOption.run(result.lastInsertRowid, opt);
  }

  broadcast('vote', { action: 'create', id: result.lastInsertRowid });
  res.json({ code: 0, message: '投票创建成功', data: { id: result.lastInsertRowid } });
});

// Cast vote (role >= 2, adult only)
router.post('/:id/vote', auth(2), (req, res) => {
  const { option_ids } = req.body;
  if (!option_ids) {
    return res.status(400).json({ code: 400, message: '请选择投票选项' });
  }

  // Check adult status
  if (req.user.role === 2 && req.user.is_adult === 0) {
    return res.status(403).json({ code: 403, message: '未成年账号无投票权' });
  }

  const vote = db.prepare('SELECT * FROM policy_vote WHERE id = ?').get(req.params.id);
  if (!vote) {
    return res.status(404).json({ code: 404, message: '投票不存在' });
  }
  if (vote.status === 1) {
    return res.status(400).json({ code: 400, message: '投票已结束' });
  }

  // Check if already voted
  const existing = db.prepare('SELECT id FROM vote_record WHERE vote_id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (existing) {
    return res.status(400).json({ code: 400, message: '您已参与过此投票' });
  }

  // Validate options for single/multi choice
  const ids = Array.isArray(option_ids) ? option_ids : [option_ids];
  if (ids.length === 0 || ids.some((id) => !Number.isInteger(Number(id)))) {
    return res.status(400).json({ code: 400, message: '投票选项无效' });
  }
  const optionIds = ids.map(Number);
  if (new Set(optionIds).size !== optionIds.length) {
    return res.status(400).json({ code: 400, message: '选项重复' });
  }
  if (vote.vote_type === 1 && optionIds.length > 1) {
    return res.status(400).json({ code: 400, message: '单选投票只能选择一个选项' });
  }
  // 选项必须属于当前投票，防止跨投票计数污染
  const placeholders = optionIds.map(() => '?').join(',');
  const owned = db.prepare(`SELECT COUNT(*) as c FROM vote_option WHERE vote_id = ? AND id IN (${placeholders})`)
    .get(req.params.id, ...optionIds).c;
  if (owned !== optionIds.length) {
    return res.status(400).json({ code: 400, message: '选项不属于该投票' });
  }

  // Insert vote record
  db.prepare('INSERT INTO vote_record (vote_id, user_id, option_ids) VALUES (?, ?, ?)')
    .run(req.params.id, req.user.id, optionIds.join(','));

  // Update option counts
  const updateCount = db.prepare('UPDATE vote_option SET vote_count = vote_count + 1 WHERE id = ?');
  for (const id of optionIds) {
    updateCount.run(id);
  }

  broadcast('vote', { action: 'cast', id: Number(req.params.id) });
  res.json({ code: 0, message: '投票成功' });
});

// End vote (role >= 3)
router.put('/:id/end', auth(3), (req, res) => {
  db.prepare("UPDATE policy_vote SET status = 1 WHERE id = ?").run(req.params.id);
  broadcast('vote', { action: 'end', id: Number(req.params.id) });
  res.json({ code: 0, message: '投票已结束' });
});

// Delete vote (role >= 3)
router.delete('/:id', auth(3), (req, res) => {
  db.prepare('DELETE FROM policy_vote WHERE id = ?').run(req.params.id);
  broadcast('vote', { action: 'delete', id: Number(req.params.id) });
  res.json({ code: 0, message: '删除成功' });
});

export default router;
