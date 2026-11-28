/**
 * 站内邮箱（2026-11-07）
 * - 管理员（role>=4）可以写信给任意成员；所有人都有收件箱
 * - 系统生日信：kind='birthday'，sender_id 为空（展示为「家庭管家」），按 dedup_key 防重
 * - 实时：写信成功后通过 SSE sendToUser 推 'mail' 事件（前端刷新未读数）
 */
import { Router } from 'express';
import { db, auth } from '../middleware/auth.js';
import { sendToUser } from '../realtime.js';
import { birthdayDateInMonth } from '../utils/birthdayJob.js';
import { enqueueUserMail } from '../utils/mailer.js';

const router = Router();

const SENDER_PLACEHOLDER = '家庭管家';

/** 收件列表通用查询：带发件人名、防重信排除软删 */
const listMail = (whereSql, params, page, pageSize) => {
  const base = `FROM sys_mail m LEFT JOIN sys_user su ON su.id = m.sender_id WHERE ${whereSql}`;
  const total = db.prepare(`SELECT COUNT(*) AS count ${base}`).get(...params).count;
  const list = db
    .prepare(`SELECT m.id, m.sender_id, m.receiver_id, m.title, m.content, m.kind,
                     m.is_read, m.create_time,
                     CASE WHEN m.sender_id IS NULL THEN ? ELSE su.username END AS sender_name
              ${base} ORDER BY m.id DESC LIMIT ? OFFSET ?`)
    .all(SENDER_PLACEHOLDER, ...params, pageSize, (page - 1) * pageSize);
  return { list, total };
};

/** 管理员写邮件：{ receiver_ids: number[], title, content } */
router.post('/', auth(4), (req, res) => {
  const { receiver_ids, title, content } = req.body || {};
  const ids = Array.isArray(receiver_ids) ? [...new Set(receiver_ids.map(Number).filter(Boolean))] : [];
  if (!ids.length) return res.status(400).json({ code: 400, message: '请选择收件人' });
  if (!title || !String(title).trim()) return res.status(400).json({ code: 400, message: '请填写邮件标题' });
  if (!content || !String(content).trim()) return res.status(400).json({ code: 400, message: '请填写邮件内容' });

  const users = db
    .prepare(`SELECT id, email FROM sys_user WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 1`)
    .all(...ids);
  if (!users.length) return res.status(400).json({ code: 400, message: '收件人不存在或已停用' });

  const ins = db.prepare(
    `INSERT INTO sys_mail (sender_id, receiver_id, title, content, kind) VALUES (?, ?, ?, ?, 'user')`
  );
  const tx = db.transaction(() => {
    for (const u of users) {
      const info = ins.run(req.user.id, u.id, String(title).trim(), String(content).trim());
      sendToUser(u.id, 'mail', { mailId: info.lastInsertRowid, title: String(title).trim() });
    }
  });
  tx();

  let external = 0;
  try {
    external = enqueueUserMail(users, String(title).trim(), String(content).trim());
  } catch (e) {
    console.error('[Mail] 站内信外部邮件入队失败:', e.message);
  }

  const message = external > 0
    ? `已发送给 ${users.length} 位成员，其中 ${external} 位绑定邮箱已同步外部邮件`
    : `已发送给 ${users.length} 位成员`;
  res.json({ code: 0, message, data: { count: users.length, external } });
});

/** 管理员：可选收件人（启用用户） */
router.get('/receivers', auth(4), (req, res) => {
  const list = db
    .prepare(`SELECT id, username, phone, role FROM sys_user WHERE status = 1 ORDER BY role DESC, id ASC`)
    .all();
  res.json({ code: 0, data: list });
});

/** 管理员：已发送 */
router.get('/sent', auth(4), (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(50, Number(req.query.pageSize) || 20);
  const { list, total } = listMail(
    'm.sender_id = ? AND m.is_deleted = 0',
    [req.user.id],
    page,
    pageSize
  );
  res.json({ code: 0, data: { list, total, page, pageSize } });
});

/** 我的收件箱 */
router.get('/list', auth(1), (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(50, Number(req.query.pageSize) || 20);
  const { list, total } = listMail(
    'm.receiver_id = ? AND m.is_deleted = 0',
    [req.user.id],
    page,
    pageSize
  );
  res.json({ code: 0, data: { list, total, page, pageSize } });
});

/** 未读数 */
router.get('/unread-count', auth(1), (req, res) => {
  const count = db
    .prepare(`SELECT COUNT(*) AS count FROM sys_mail WHERE receiver_id = ? AND is_read = 0 AND is_deleted = 0`)
    .get(req.user.id).count;
  res.json({ code: 0, data: { count } });
});

/** 标记已读（单封） */
router.put('/:id/read', auth(1), (req, res) => {
  db.prepare(`UPDATE sys_mail SET is_read = 1 WHERE id = ? AND receiver_id = ?`).run(req.params.id, req.user.id);
  res.json({ code: 0 });
});

/** 全部已读 */
router.put('/read-all', auth(1), (req, res) => {
  db.prepare(`UPDATE sys_mail SET is_read = 1 WHERE receiver_id = ? AND is_read = 0`).run(req.user.id);
  res.json({ code: 0 });
});

/** 删除（软删，仅本人） */
router.delete('/:id', auth(1), (req, res) => {
  db.prepare(`UPDATE sys_mail SET is_deleted = 1 WHERE id = ? AND receiver_id = ?`).run(req.params.id, req.user.id);
  res.json({ code: 0 });
});

/**
 * 生日查询：GET /birthdays?year=&month=&today=1
 * 返回该月生日的成员（含换算到该年的具体日期），today=1 只返回今天生日的
 */
router.get('/birthdays', auth(1), (req, res) => {
  const now = new Date();
  const year = Number(req.query.year) || now.getFullYear();
  const month = Number(req.query.month) || now.getMonth() + 1; // 1-12
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const users = db
    .prepare(
      `SELECT id, username, avatar, birthday, birthday_type, lunar_month, lunar_day, lunar_leap FROM sys_user
       WHERE status = 1 AND birthday IS NOT NULL AND birthday != ''`
    )
    .all();
  const list = users
    .map((u) => {
      const hit = birthdayDateInMonth(u, year, month);
      if (!hit) return null;
      return {
        id: u.id,
        username: u.username,
        avatar: u.avatar,
        birthday: u.birthday,
        birthday_type: Number(u.birthday_type) || 0,
        date: hit.date,
        day: parseInt(hit.date.slice(8, 10), 10),
        is_lunar: hit.isLunar ? 1 : 0,
        is_today: hit.date === todayStr ? 1 : 0
      };
    })
    .filter(Boolean)
    .filter((u) => (req.query.today === '1' ? u.is_today : true))
    .sort((a, b) => a.day - b.day);
  res.json({ code: 0, data: list });
});

export default router;
