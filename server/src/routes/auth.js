import express from 'express';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { db, generateToken, auth } from '../middleware/auth.js';
import { getSafeUser, generateUniqueCode, checkAdultStatus } from '../utils/helpers.js';
import { lunar2solar } from '../utils/lunar.js';

/** 校验公历日期串 YYYY-MM-DD 是否合法 */
function isValidSolarDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = String(s).split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  const max = new Date(y, m, 0).getDate();
  return d <= max;
}

/**
 * 解析生日请求体为落库字段
 * type=0 公历：{ birthday: 'YYYY-MM-DD' }
 * type=1 农历：{ lunar_year, lunar_month, lunar_day, lunar_leap? } —— 自动换算公历存 birthday，农历月日单独存
 */
function parseBirthdayPayload(body) {
  const type = Number(body?.type) === 1 ? 1 : 0;
  if (type === 0) {
    if (!isValidSolarDate(body?.birthday)) return { error: '公历日期无效，应为 YYYY-MM-DD' };
    return { type, birthday: String(body.birthday) };
  }
  const ly = Number(body?.lunar_year);
  const lm = Number(body?.lunar_month);
  const ld = Number(body?.lunar_day);
  const leap = Number(body?.lunar_leap) === 1 ? 1 : 0;
  if (!Number.isInteger(ly) || ly < 1900 || ly > 2100) return { error: '农历年份无效' };
  if (!Number.isInteger(lm) || lm < 1 || lm > 12) return { error: '农历月份无效' };
  const conv = lunar2solar(ly, lm, Number(body?.lunar_day), leap === 1);
  if (!conv) return { error: '农历日期无效（请检查该年是否有此闰月、日数是否超出）' };
  return {
    type,
    birthday: `${conv.cYear}-${String(conv.cMonth).padStart(2, '0')}-${String(conv.cDay).padStart(2, '0')}`,
    lunar_month: lm,
    lunar_day: ld,
    lunar_leap: leap
  };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = express.Router();

// Configure multer for avatar uploads
const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '..', '..', 'uploads', 'avatars');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `avatar_${req.user.id}_${Date.now()}${ext}`);
  }
});
const avatarUpload = multer({
  storage: avatarStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, allowed.includes(ext));
  }
});

// 登录失败限流：账号 + IP 联合维度，5 分钟窗口失败 5 次后锁定 5 分钟。
// 只存进程内存，重启清零；按账号+IP 分桶，避免家里共用出口 IP 时全员被锁。
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const LOGIN_LOCK_MS = 5 * 60 * 1000;
const loginFailures = new Map();

function loginKey(req, phone) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.socket.remoteAddress || '';
  return `${ip}|${String(phone || '')}`;
}

function isLoginLocked(req, phone) {
  const key = loginKey(req, phone);
  const rec = loginFailures.get(key);
  if (!rec) return false;
  const now = Date.now();
  if (rec.lockedUntil) {
    if (now < rec.lockedUntil) return true;
    loginFailures.delete(key);
    return false;
  }
  if (now - rec.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.delete(key);
    return false;
  }
  return false;
}

function recordLoginFailure(req, phone) {
  const key = loginKey(req, phone);
  const now = Date.now();
  const rec = loginFailures.get(key);
  if (!rec || now - rec.firstAt > LOGIN_WINDOW_MS) {
    loginFailures.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
    return;
  }
  rec.count += 1;
  if (rec.count >= LOGIN_MAX_FAILS) rec.lockedUntil = now + LOGIN_LOCK_MS;
}

function clearLoginFailures(req, phone) {
  loginFailures.delete(loginKey(req, phone));
}

// Register
router.post('/register', (req, res) => {
  const { username, phone, password } = req.body;
  if (!username || !phone || !password) {
    return res.status(400).json({ code: 400, message: '请填写完整信息' });
  }

  // 注册手机号必须为大陆 11 位号码（admin 等内部账号不走注册，登录侧不校验格式）
  if (!/^1[3-9]\d{9}$/.test(String(phone))) {
    return res.status(400).json({ code: 400, message: '手机号格式错误' });
  }
  // 密码至少 8 位且同时包含字母和数字
  const pwd = String(password);
  if (pwd.length < 8 || !/[A-Za-z]/.test(pwd) || !/\d/.test(pwd)) {
    return res.status(400).json({ code: 400, message: '密码强度不足，至少 8 位且包含字母和数字' });
  }

  // Check if registration is allowed
  const allowRegister = db.prepare("SELECT config_value FROM sys_config WHERE config_key = 'allow_register'").get();
  if (allowRegister && allowRegister.config_value === '0') {
    return res.status(403).json({ code: 403, message: '系统已关闭注册' });
  }

  const existing = db.prepare('SELECT id FROM sys_user WHERE phone = ?').get(phone);
  if (existing) {
    return res.status(409).json({ code: 409, message: '该手机号已注册' });
  }

  const hashedPassword = bcrypt.hashSync(password, 10);
  const uniqueCode = generateUniqueCode(db);
  const result = db.prepare('INSERT INTO sys_user (username, phone, password, role, status, unique_code) VALUES (?, ?, ?, 1, 1, ?)').run(username, phone, hashedPassword, uniqueCode);

  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(result.lastInsertRowid);
  const token = generateToken(user);
  res.json({ code: 0, message: '注册成功', data: { token, user: getSafeUser(user) } });
});

// Login
router.post('/login', (req, res) => {
  const { phone, password } = req.body;
  if (!phone || !password) {
    return res.status(400).json({ code: 400, message: '请输入手机号和密码' });
  }

  if (isLoginLocked(req, phone)) {
    return res.status(429).json({ code: 429, message: '登录失败次数过多，请稍后再试' });
  }

  const user = db.prepare('SELECT * FROM sys_user WHERE phone = ?').get(phone);
  if (!user) {
    recordLoginFailure(req, phone);
    // 与密码错误统一提示，不暴露账号是否存在
    return res.status(401).json({ code: 401, message: '手机号或密码错误' });
  }
  if (user.status === 0) {
    // 禁用账号仍按既有契约返回 403（AUTH-09），不计入暴力破解失败数
    return res.status(403).json({ code: 403, message: '账号已被禁用' });
  }

  const valid = bcrypt.compareSync(password, user.password);
  if (!valid) {
    recordLoginFailure(req, phone);
    return res.status(401).json({ code: 401, message: '手机号或密码错误' });
  }

  clearLoginFailures(req, phone);
  const token = generateToken(user);
  res.json({
    code: 0,
    message: '登录成功',
    data: { token, user: getSafeUser(user) }
  });
});

// Get current user info
router.get('/me', auth(), (req, res) => {
  res.json({ code: 0, data: getSafeUser(req.user) });
});

// Change password
router.post('/change-password', auth(), (req, res) => {
  const { oldPassword, newPassword } = req.body;
  if (!oldPassword || !newPassword) {
    return res.status(400).json({ code: 400, message: '请输入旧密码和新密码' });
  }

  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.user.id);
  const valid = bcrypt.compareSync(oldPassword, user.password);
  if (!valid) {
    return res.status(401).json({ code: 401, message: '旧密码错误' });
  }

  const hashedPassword = bcrypt.hashSync(newPassword, 10);
  db.prepare("UPDATE sys_user SET password = ?, must_change_pwd = 0, update_time = datetime('now','localtime') WHERE id = ?")
    .run(hashedPassword, req.user.id);

  res.json({ code: 0, message: '密码修改成功' });
});

// Update profile
router.post('/profile', auth(), (req, res) => {
  const { username, avatar } = req.body;
  const updates = [];
  const params = [];

  if (username) { updates.push('username = ?'); params.push(username); }
  if (avatar !== undefined) { updates.push('avatar = ?'); params.push(avatar); }

  if (updates.length === 0) {
    return res.json({ code: 0, message: '无更新内容' });
  }

  updates.push("update_time = datetime('now','localtime')");
  params.push(req.user.id);
  db.prepare(`UPDATE sys_user SET ${updates.join(', ')} WHERE id = ?`).run(...params);

  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.user.id);
  res.json({ code: 0, message: '更新成功', data: getSafeUser(user) });
});

// Upload avatar
router.post('/avatar', auth(), avatarUpload.single('avatar'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ code: 400, message: '请选择头像图片' });
  }

  const avatarUrl = `/uploads/avatars/${req.file.filename}`;

  // Delete old avatar file if it exists
  const oldUser = db.prepare('SELECT avatar FROM sys_user WHERE id = ?').get(req.user.id);
  if (oldUser && oldUser.avatar) {
    const oldPath = path.join(__dirname, '..', '..', oldUser.avatar.replace(/^\//, ''));
    if (fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }
  }

  db.prepare("UPDATE sys_user SET avatar = ?, update_time = datetime('now','localtime') WHERE id = ?")
    .run(avatarUrl, req.user.id);

  const user = db.prepare('SELECT * FROM sys_user WHERE id = ?').get(req.user.id);
  res.json({ code: 0, message: '头像上传成功', data: { avatar: avatarUrl, user: getSafeUser(user) } });
});

// Set birthday（所有登录用户，仅一次；已设置后需联系管理员修改）
router.post('/set-birthday', auth(), (req, res) => {
  const parsed = parseBirthdayPayload(req.body);
  if (parsed.error) {
    return res.status(400).json({ code: 400, message: parsed.error });
  }

  const user = db.prepare('SELECT birthday, birthday_self_set FROM sys_user WHERE id = ?').get(req.user.id);
  if (user.birthday || user.birthday_self_set) {
    return res.status(403).json({ code: 403, message: '生日已设置过，如需修改请联系管理员' });
  }

  db.prepare(`UPDATE sys_user SET birthday = ?, birthday_type = ?, birthday_self_set = 1,
              lunar_month = ?, lunar_day = ?, lunar_leap = ?,
              update_time = datetime('now','localtime') WHERE id = ?`)
    .run(parsed.birthday, parsed.type, parsed.lunar_month || null, parsed.lunar_day || null, parsed.lunar_leap || 0, req.user.id);

  // 成年状态随生日更新
  checkAdultStatus();

  res.json({ code: 0, message: '生日设置成功' });
});

export default router;
