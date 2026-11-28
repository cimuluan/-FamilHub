import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';
import { sanitizePolicyHtml } from '../utils/policySanitize.js';
import { enqueuePolicyMails } from '../utils/mailer.js';

const router = express.Router();

/** 分页参数必须是正整数；空值取默认值，非法值返回 null 由路由返回 400 */
function parsePageParam(raw, fallback) {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

// Get policy list
router.get('/', auth(), (req, res) => {
  const { keyword = '' } = req.query;
  const page = parsePageParam(req.query.page, 1);
  const pageSize = parsePageParam(req.query.pageSize, 10);
  if (page === null || pageSize === null || pageSize > 200) {
    return res.status(400).json({ code: 400, message: '分页参数无效' });
  }
  const offset = (page - 1) * pageSize;
  const role = req.user.role;

  let where = 'WHERE 1=1';
  let params = [];
  if (keyword) {
    where += ' AND title LIKE ?';
    params.push(`%${keyword}%`);
  }
  // Normal users (role 1) can only see public policies
  if (role === 1) {
    where += ' AND is_public = 1';
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM family_policy ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT p.*, u.username as publisher_name
    FROM family_policy p
    LEFT JOIN sys_user u ON p.publisher_id = u.id
    ${where}
    ORDER BY p.is_top DESC, p.create_time DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Get public policies (no auth needed for visitors)
// DEF-01 加固：读接口在「响应时」净化，不回写数据库（历史正文保持原样）。
// 这样任何直接消费该接口的端（含原生壳、未来新端）都拿到已净化 HTML，
// 不再依赖每个客户端各自实现一层净化；Web 前端的二次净化仍保留作双保险。
router.get('/public', (req, res) => {
  const list = db.prepare(`
    SELECT p.*, u.username as publisher_name
    FROM family_policy p
    LEFT JOIN sys_user u ON p.publisher_id = u.id
    WHERE p.is_public = 1
    ORDER BY p.is_top DESC, p.create_time DESC
  `).all();
  res.json({
    code: 0,
    data: list.map((p) => ({ ...p, content: sanitizePolicyHtml(p.content) }))
  });
});

// Get policy detail
router.get('/:id', auth(), (req, res) => {
  const policy = db.prepare(`
    SELECT p.*, u.username as publisher_name
    FROM family_policy p
    LEFT JOIN sys_user u ON p.publisher_id = u.id
    WHERE p.id = ?
  `).get(req.params.id);

  if (!policy) {
    return res.status(404).json({ code: 404, message: '政策不存在' });
  }
  // Normal users can only see public policies
  if (req.user.role === 1 && policy.is_public === 0) {
    return res.status(403).json({ code: 403, message: '无权查看' });
  }
  // DEF-01 加固：同上，响应时净化，不回写历史正文
  res.json({ code: 0, data: { ...policy, content: sanitizePolicyHtml(policy.content) } });
});

// Create policy (role >= 3)
// DEF-01：正文按白名单净化后再入库；历史公告不批量回写，由前端二次净化兜底。
router.post('/', auth(3), (req, res) => {
  const { title, content, is_public = 0, is_top = 0 } = req.body;
  if (!title || !content) {
    return res.status(400).json({ code: 400, message: '请填写标题和正文' });
  }
  const cleanContent = sanitizePolicyHtml(content);
  const requestId = String(req.body.request_id || '').trim().slice(0, 100) || null;
  const sendMail = Number(req.body.send_mail) === 1 ? 1 : 0;

  if (requestId) {
    const dup = db.prepare('SELECT id FROM family_policy WHERE request_id = ?').get(requestId);
    if (dup) {
      return res.json({ code: 0, message: '公告已发布，未重复发送邮件', data: { id: dup.id, duplicate: true } });
    }
  }

  let result;
  try {
    result = db.prepare(`
      INSERT INTO family_policy (title, content, is_public, is_top, publisher_id, request_id, send_mail)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(title, cleanContent, is_public, is_top, req.user.id, requestId, sendMail);
  } catch (err) {
    if (requestId && /UNIQUE/i.test(err.message)) {
      const dup = db.prepare('SELECT id FROM family_policy WHERE request_id = ?').get(requestId);
      if (dup) {
        return res.json({ code: 0, message: '公告已发布，未重复发送邮件', data: { id: dup.id, duplicate: true } });
      }
    }
    throw err;
  }

  // 入队失败/发信失败都不回滚公告；队列内部单条隔离
  if (sendMail) {
    try { enqueuePolicyMails(result.lastInsertRowid, title, cleanContent); } catch (e) {
      console.error('[Mail] 公告入队失败:', e.message);
    }
  }

  broadcast('policy', { action: 'create', id: result.lastInsertRowid, title });
  res.json({ code: 0, message: '发布成功', data: { id: result.lastInsertRowid } });
});

// Update policy (role >= 3)
router.put('/:id', auth(3), (req, res) => {
  const { title, content, is_public, is_top } = req.body;
  const policy = db.prepare('SELECT * FROM family_policy WHERE id = ?').get(req.params.id);
  if (!policy) {
    return res.status(404).json({ code: 404, message: '政策不存在' });
  }
  db.prepare(`
    UPDATE family_policy SET
      title = ?, content = ?, is_public = ?, is_top = ?,
      update_time = datetime('now','localtime')
    WHERE id = ?
  `).run(
    title || policy.title,
    content ? sanitizePolicyHtml(content) : policy.content,
    is_public !== undefined ? is_public : policy.is_public,
    is_top !== undefined ? is_top : policy.is_top,
    req.params.id
  );
  broadcast('policy', { action: 'update', id: Number(req.params.id) });
  res.json({ code: 0, message: '更新成功' });
});

// Delete policy (role >= 3)
router.delete('/:id', auth(3), (req, res) => {
  const result = db.prepare('DELETE FROM family_policy WHERE id = ?').run(req.params.id);
  if (result.changes === 0) {
    return res.status(404).json({ code: 404, message: '政策不存在' });
  }
  broadcast('policy', { action: 'delete', id: Number(req.params.id) });
  res.json({ code: 0, message: '删除成功' });
});

export default router;
