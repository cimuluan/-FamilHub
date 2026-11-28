import express from 'express';
import bcrypt from 'bcryptjs';
import { db, auth } from '../middleware/auth.js';
import { getSafeUser, sendMessage, checkAdultStatus, generateUniqueCode } from '../utils/helpers.js';
import { lunar2solar } from '../utils/lunar.js';
import { isValidEmail } from '../utils/mailer.js';

/** 校验公历日期串 YYYY-MM-DD 是否合法 */
function isValidSolarDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = String(s).split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  const max = new Date(y, m, 0).getDate();
  return d <= max;
}

/**
 * 解析生日请求体（管理员端）：type=0 公历 / type=1 农历（lunar_year/lunar_month/lunar_day/lunar_leap）
 * 农历自动换算公历存 birthday，农历月日单独存列；返回 null 表示入参非法
 */
function parseBirthdayPayload(body) {
  const type = Number(body?.type) === 1 ? 1 : 0;
  if (type === 0) {
    if (!isValidSolarDate(body?.birthday)) return null;
    return { type, birthday: String(body.birthday), lunar_month: null, lunar_day: null, lunar_leap: 0 };
  }
  const ly = Number(body?.lunar_year);
  const lm = Number(body?.lunar_month);
  const ld = Number(body?.lunar_day);
  const leap = Number(body?.lunar_leap) === 1 ? 1 : 0;
  if (!Number.isInteger(ly) || ly < 1900 || ly > 2100) return null;
  if (!Number.isInteger(lm) || lm < 1 || lm > 12) return null;
  if (!Number.isInteger(ld) || ld < 1 || ld > 30) return null;
  const conv = lunar2solar(ly, lm, ld, leap === 1);
  if (!conv) return null;
  return {
    type,
    birthday: `${conv.cYear}-${String(conv.cMonth).padStart(2, '0')}-${String(conv.cDay).padStart(2, '0')}`,
    lunar_month: lm,
    lunar_day: ld,
    lunar_leap: leap
  };
}

const router = express.Router();

// Get user list (role >= 3)
router.get('/', auth(3), (req, res) => {
  const { page = 1, pageSize = 20, keyword = '', role, status } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE 1=1';
  let params = [];
  if (keyword) {
    where += ' AND (username LIKE ? OR phone LIKE ?)';
    params.push(`%${keyword}%`, `%${keyword}%`);
  }
  if (role !== undefined && role !== '') {
    where += ' AND role = ?';
    params.push(Number(role));
  }
  if (status !== undefined && status !== '') {
    where += ' AND status = ?';
    params.push(Number(status));
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM sys_user ${where}`).get(...params).count;
  // admin_remark / email 只返回给超管（role >= 4）；邮箱属于个人信息，role=3 不外发
  const cols = req.user.role >= 4
    ? 'id, username, phone, email, role, is_adult, birthday, status, avatar, unique_code, admin_remark, is_auditor, is_server_admin, create_time, update_time'
    : 'id, username, phone, role, is_adult, birthday, status, avatar, unique_code, is_auditor, is_server_admin, create_time, update_time';
  const users = db.prepare(`
    SELECT ${cols}
    FROM sys_user ${where}
    ORDER BY role DESC, create_time ASC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  res.json({ code: 0, data: { list: users, total, page: Number(page), pageSize: Number(pageSize) } });
});

/** 用户自助绑定/解绑邮箱：身份只取 req.user.id，不接受前端传入 user id */
router.put('/email', auth(1), (req, res) => {
  const email = String(req.body?.email ?? '').trim().slice(0, 120);
  if (email && !isValidEmail(email)) {
    return res.status(400).json({ code: 400, message: '邮箱格式不正确' });
  }
  db.prepare("UPDATE sys_user SET email = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(email || null, req.user.id);
  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.user.id);
  res.json({ code: 0, message: email ? '邮箱绑定成功' : '已解绑邮箱', data: getSafeUser(user) });
});

/** 个人「接收公告邮件推送」开关（2026-11-28）：只改本人，关掉后绑定邮箱也不入队 */
router.put('/email-notify', auth(1), (req, res) => {
  const flag = Number(req.body?.email_notify) === 1 ? 1 : 0;
  db.prepare("UPDATE sys_user SET email_notify = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(flag, req.user.id);
  res.json({ code: 0, message: flag ? '已开启公告邮件推送' : '已关闭公告邮件推送', data: { email_notify: flag } });
});

// 设置/取消第二身份「审核员」（role >= 4）：审核员只能做「审核共享视频」这一件事，其余权限跟基础角色走
router.put('/:id/auditor', auth(4), (req, res) => {
  const flag = Number(req.body?.is_auditor) === 1 ? 1 : 0;
  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ code: 404, message: '用户不存在' });
  db.prepare("UPDATE sys_user SET is_auditor = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(flag, req.params.id);
  sendMessage(user.id, 1, '审核权限变更通知',
    flag ? '您已被授予「审核员」第二身份，可以在「吾家 → 视频审核」页审核共享视频'
         : '您的「审核员」第二身份已被收回');
  res.json({ code: 0, message: flag ? '已授予审核员身份' : '已收回审核员身份', data: { is_auditor: flag } });
});

// 设置/取消第二身份（role >= 4）：0 无 / 1 审核员 / 2 服务器管理员（二选一）
// 审核员 = 只多「审核共享视频」一项；服务器管理员 = 只多「进系统设置」一项，均不影响基础角色
router.put('/:id/second-identity', auth(4), (req, res) => {
  const identity = Number(req.body?.identity);
  if (![0, 1, 2].includes(identity)) {
    return res.status(400).json({ code: 400, message: '无效的第二身份' });
  }
  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ code: 404, message: '用户不存在' });
  db.prepare("UPDATE sys_user SET is_auditor = ?, is_server_admin = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(identity === 1 ? 1 : 0, identity === 2 ? 1 : 0, req.params.id);
  const names = { 1: '审核员', 2: '服务器管理员' };
  const notices = {
    0: '您的第二身份已被收回',
    1: '您已被授予「审核员」第二身份，可以在「吾家 → 视频审核」页审核共享视频',
    2: '您已被授予「服务器管理员」第二身份，可以在「吾家 → 系统设置」管理服务器（含关机重启、版本推送）'
  };
  sendMessage(user.id, 1, '权限变更通知', notices[identity]);
  res.json({
    code: 0,
    message: identity === 0 ? '已收回第二身份' : `已授予${names[identity]}身份`,
    data: { is_auditor: identity === 1 ? 1 : 0, is_server_admin: identity === 2 ? 1 : 0 }
  });
});

// Update user role (role >= 4)
router.put('/:id/role', auth(4), (req, res) => {  const { role } = req.body;
  if (![1, 2, 3, 4].includes(role)) {
    return res.status(400).json({ code: 400, message: '无效的角色' });
  }

  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.params.id);
  if (!user) {
    return res.status(404).json({ code: 404, message: '用户不存在' });
  }
  if (user.id === req.user.id) {
    return res.status(400).json({ code: 400, message: '不能修改自己的角色' });
  }

  db.prepare("UPDATE sys_user SET role = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(role, req.params.id);

  const roleNames = { 1: '普通账户', 2: '限制', 3: '正常', 4: '超管' };
  sendMessage(user.id, 1, '角色变更通知', `您的账号角色已变更为：${roleNames[role]}`);

  res.json({ code: 0, message: '角色更新成功' });
});

// Update user birthday (role >= 4)：支持公历/农历 + 可选解锁用户自设权限
router.put('/:id/birthday', auth(4), (req, res) => {
  const parsed = parseBirthdayPayload(req.body);
  if (!parsed) {
    return res.status(400).json({ code: 400, message: '生日格式无效（公历 YYYY-MM-DD 或农历年月日）' });
  }
  const unlock = Number(req.body?.unlock) === 1;
  const target = db.prepare('SELECT id FROM sys_user WHERE id = ?').get(req.params.id);
  if (!target) {
    return res.status(404).json({ code: 404, message: '用户不存在' });
  }

  db.prepare(`UPDATE sys_user SET birthday = ?, birthday_type = ?, birthday_self_set = ?,
              lunar_month = ?, lunar_day = ?, lunar_leap = ?,
              update_time = datetime('now','localtime') WHERE id = ?`)
    .run(parsed.birthday, parsed.type, unlock ? 0 : 1, parsed.lunar_month, parsed.lunar_day, parsed.lunar_leap, req.params.id);

  // Check adult status immediately
  checkAdultStatus();

  res.json({ code: 0, message: '生日更新成功' + (unlock ? '（已允许该用户重新设置）' : '') });
});

// Enable/disable user (role >= 4)
router.put('/:id/status', auth(4), (req, res) => {
  const { status } = req.body;
  if (![0, 1].includes(status)) {
    return res.status(400).json({ code: 400, message: '无效的状态' });
  }

  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.params.id);
  if (!user) {
    return res.status(404).json({ code: 404, message: '用户不存在' });
  }
  if (user.id === req.user.id) {
    return res.status(400).json({ code: 400, message: '不能禁用自己' });
  }

  db.prepare("UPDATE sys_user SET status = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(status, req.params.id);

  res.json({ code: 0, message: status === 1 ? '账号已启用' : '账号已禁用' });
});

// Reset password (role >= 4)
router.put('/:id/reset-password', auth(4), (req, res) => {
  const { newPassword } = req.body;
  if (!newPassword) {
    return res.status(400).json({ code: 400, message: '请提供新密码' });
  }

  const hashedPassword = bcrypt.hashSync(newPassword, 10);
  db.prepare("UPDATE sys_user SET password = ?, must_change_pwd = 1, update_time = datetime('now','localtime') WHERE id = ?")
    .run(hashedPassword, req.params.id);

  res.json({ code: 0, message: '密码已重置，用户下次登录需修改密码' });
});

// Trigger adult check (role >= 4)
router.post('/check-adult', auth(4), (req, res) => {
  const updated = checkAdultStatus();
  res.json({ code: 0, message: `年龄校验完成，${updated} 个账号已升级为成年` });
});

// Set per-user cloud drive quota in GB (role >= 4).
// quotaGb: number > 0 for a custom quota; null/empty = follow the global default.
router.put('/:id/cloud-quota', auth(4), (req, res) => {
  const user = db.prepare('SELECT id, username FROM sys_user WHERE id = ?').get(req.params.id);
  if (!user) {
    return res.status(404).json({ code: 404, message: '用户不存在' });
  }

  let quotaGb = req.body.quotaGb;
  if (quotaGb === null || quotaGb === undefined || quotaGb === '') {
    quotaGb = null; // follow global default
  } else {
    quotaGb = Number(quotaGb);
    if (!Number.isFinite(quotaGb) || quotaGb <= 0 || quotaGb > 2048) {
      return res.status(400).json({ code: 400, message: '配额必须是 0.1 ~ 2048 之间的数值（GB）' });
    }
    quotaGb = Math.round(quotaGb * 10) / 10;
  }

  db.prepare("UPDATE sys_user SET cloud_quota_gb = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(quotaGb, req.params.id);

  res.json({ code: 0, message: quotaGb == null ? `已恢复 ${user.username} 使用全局默认配额` : `已将 ${user.username} 的云盘空间设为 ${quotaGb} GB` });
});

// Self-service phone change (any logged-in user). Must be registered BEFORE '/:id/phone'.
// Authorization = the account's own unique code (same mechanism as the admin channel).
router.put('/self/phone', auth(1), (req, res) => {
  const { phone, uniqueCode } = req.body;
  if (!phone || !uniqueCode) {
    return res.status(400).json({ code: 400, message: '请提供新手机号和账户唯一码' });
  }
  if (!/^1[3-9]\d{9}$/.test(phone)) {
    return res.status(400).json({ code: 400, message: '手机号格式不正确' });
  }

  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.user.id);
  if (!user) {
    return res.status(404).json({ code: 404, message: '用户不存在' });
  }
  if (user.phone === phone) {
    return res.status(400).json({ code: 400, message: '新手机号与当前手机号一致' });
  }

  // Unique code is the authorization to change the phone number
  if (!user.unique_code || user.unique_code !== uniqueCode.trim()) {
    return res.status(403).json({ code: 403, message: '账户唯一码不匹配，无法修改手机号' });
  }

  const clash = db.prepare('SELECT id FROM sys_user WHERE phone = ? AND id != ?').get(phone, user.id);
  if (clash) {
    return res.status(409).json({ code: 409, message: '该手机号已被其他账号使用' });
  }

  db.prepare("UPDATE sys_user SET phone = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(phone, user.id);

  sendMessage(user.id, 1, '手机号变更通知', `您绑定的手机号已更新为：${phone}`);

  res.json({ code: 0, message: '手机号修改成功，请使用新手机号登录' });
});

// Change user phone (role >= 4). Requires the account's unique code as confirmation.
router.put('/:id/phone', auth(4), (req, res) => {
  const { phone, uniqueCode } = req.body;
  if (!phone || !uniqueCode) {
    return res.status(400).json({ code: 400, message: '请提供新手机号和账户唯一码' });
  }
  if (!/^1[3-9]\d{9}$/.test(phone)) {
    return res.status(400).json({ code: 400, message: '手机号格式不正确' });
  }

  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.params.id);
  if (!user) {
    return res.status(404).json({ code: 404, message: '用户不存在' });
  }

  // Unique code is the authorization to change the phone number
  if (!user.unique_code || user.unique_code !== uniqueCode.trim()) {
    return res.status(403).json({ code: 403, message: '账户唯一码不匹配，无法修改手机号' });
  }

  const clash = db.prepare('SELECT id FROM sys_user WHERE phone = ? AND id != ?').get(phone, user.id);
  if (clash) {
    return res.status(409).json({ code: 409, message: '该手机号已被其他账号使用' });
  }

  db.prepare("UPDATE sys_user SET phone = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(phone, user.id);

  sendMessage(user.id, 1, '手机号变更通知', `您绑定的手机号已更新为：${phone}`);

  res.json({ code: 0, message: '手机号修改成功' });
});

// Regenerate the account's unique code (role >= 4)
router.put('/:id/regenerate-code', auth(4), (req, res) => {
  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.params.id);
  if (!user) {
    return res.status(404).json({ code: 404, message: '用户不存在' });
  }

  const newCode = generateUniqueCode(db);
  db.prepare("UPDATE sys_user SET unique_code = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(newCode, user.id);

  res.json({ code: 0, message: '唯一码已重置', data: { unique_code: newCode } });
});

// Update admin remark for an account (role >= 4). Only visible in admin user management.
router.put('/:id/remark', auth(4), (req, res) => {
  const { remark } = req.body;
  if (remark === undefined || remark === null) {
    return res.status(400).json({ code: 400, message: '请提供备注内容' });
  }
  if (typeof remark !== 'string' || remark.length > 500) {
    return res.status(400).json({ code: 400, message: '备注长度需在 0-500 字之间' });
  }

  const target = db.prepare('SELECT id FROM sys_user WHERE id = ?').get(req.params.id);
  if (!target) {
    return res.status(404).json({ code: 404, message: '用户不存在' });
  }

  db.prepare("UPDATE sys_user SET admin_remark = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(remark, req.params.id);

  res.json({ code: 0, message: '备注已保存' });
});

export default router;
