import express from 'express';
import { db, auth, verifyToken } from '../middleware/auth.js';
import { record, cleanBefore, LOG_DIR, listLogFiles, FILE_MAX_MB } from '../utils/auditLog.js';

const router = express.Router();

const MODULE_CN = {
  auth: '登录认证', policy: '政策公告', purchase: '购买征集', task: '任务中心',
  vote: '政策投票', album: '家庭相册', schedule: '家庭日程',
  accounting: '家庭记账', housework: '家务分工', message: '消息通知', user: '用户管理',
  config: '系统设置', feedback: '意见反馈', cloud: '家庭云盘', media: '影视模块',
  appupdate: '应用更新', audit: '操作日志'
};

/**
 * 日志列表（仅 Lv.4 超管）
 * 筛选：userId / module / action / source / status / keyword / start / end
 */
router.get('/', auth(4), (req, res) => {
  const {
    page = 1, pageSize = 20,
    userId, module, action, source, status, keyword, start, end
  } = req.query;

  const where = [];
  const params = [];

  if (userId !== undefined && userId !== '') { where.push('user_id = ?'); params.push(Number(userId)); }
  if (module) { where.push('module = ?'); params.push(module); }
  if (action) { where.push('action = ?'); params.push(action); }
  if (source) { where.push('source = ?'); params.push(source); }
  if (status === 'fail') where.push('status >= 400');
  else if (status === 'ok') where.push('status < 400');
  if (start) { where.push('create_time >= ?'); params.push(start); }
  if (end) { where.push('create_time <= ?'); params.push(end); }
  if (keyword) {
    where.push('(username LIKE ? OR path LIKE ? OR action LIKE ? OR detail LIKE ? OR ip LIKE ?)');
    const k = `%${keyword}%`;
    params.push(k, k, k, k, k);
  }

  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) AS count FROM sys_audit_log ${w}`).get(...params).count;
  const list = db.prepare(`
    SELECT * FROM sys_audit_log ${w}
    ORDER BY id DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), (Number(page) - 1) * Number(pageSize));

  res.json({
    code: 0,
    data: { list, total, page: Number(page), pageSize: Number(pageSize), logDir: LOG_DIR }
  });
});

/** 概览统计 + 模块分布 + 活跃用户 */
router.get('/stats', auth(4), (req, res) => {
  const total = db.prepare('SELECT COUNT(*) AS c FROM sys_audit_log').get().c;
  const today = db.prepare(`SELECT COUNT(*) AS c FROM sys_audit_log WHERE create_time >= datetime('now','localtime','start of day')`).get().c;
  const failed = db.prepare('SELECT COUNT(*) AS c FROM sys_audit_log WHERE status >= 400').get().c;
  const byModule = db.prepare(`
    SELECT module AS name, COUNT(*) AS count FROM sys_audit_log
    GROUP BY module ORDER BY count DESC LIMIT 10
  `).all();
  const topUsers = db.prepare(`
    SELECT user_id, username, COUNT(*) AS count FROM sys_audit_log
    WHERE user_id IS NOT NULL GROUP BY user_id ORDER BY count DESC LIMIT 10
  `).all();
  res.json({ code: 0, data: { total, today, failed, byModule, topUsers } });
});

/** 筛选项：出现过的人 / 模块 / 动作 */
router.get('/filters', auth(4), (req, res) => {
  const users = db.prepare(`
    SELECT user_id AS id, username, COUNT(*) AS count FROM sys_audit_log
    WHERE user_id IS NOT NULL GROUP BY user_id ORDER BY username
  `).all();
  const modules = db.prepare(`
    SELECT module AS value, COUNT(*) AS count FROM sys_audit_log
    WHERE module IS NOT NULL AND module != '' GROUP BY module ORDER BY count DESC
  `).all().map(m => ({ ...m, label: MODULE_CN[m.value] || m.value }));
  const actions = db.prepare(`
    SELECT action AS value, COUNT(*) AS count FROM sys_audit_log
    WHERE action IS NOT NULL AND action != '' GROUP BY action ORDER BY count DESC LIMIT 200
  `).all();
  res.json({ code: 0, data: { users, modules, actions } });
});

/**
 * 登录记录（仅 Lv.4）
 * 把每次成功登录看作一次「会话」：登录时间 → 该用户下一次登录之前的最后一次操作。
 * 这样能看出「谁在什么时间段在线」，而不只是一个孤零零的登录瞬间。
 */
router.get('/logins', auth(4), (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 300);
  const days = Math.min(Number(req.query.days) || 30, 365);

  const logins = db.prepare(`
    SELECT id, user_id, username, role, create_time, ip, ua
    FROM sys_audit_log
    WHERE module = 'auth' AND action = '登录' AND status < 400
      AND user_id IS NOT NULL
      AND create_time >= datetime('now','localtime',?)
    ORDER BY create_time DESC LIMIT ?
  `).all(`-${days} days`, limit);

  const toDate = (s) => new Date(String(s).replace(' ', 'T'));

  /** 本次会话内最后一次操作时间（右边界 = 该用户下一次登录时间，没有就取到现在） */
  const lastActive = (userId, from, to) => {
    const sql = to
      ? `SELECT MAX(create_time) AS t FROM sys_audit_log WHERE user_id = ? AND create_time >= ? AND create_time < ?`
      : `SELECT MAX(create_time) AS t FROM sys_audit_log WHERE user_id = ? AND create_time >= ?`;
    const args = to ? [userId, from, to] : [userId, from];
    return db.prepare(sql).get(...args)?.t || from;
  };

  const list = logins.map((r, idx) => {
    // logins 是倒序：往前找同一个人更晚的那次登录，就是本次会话的结束边界
    let to = null;
    for (let i = idx - 1; i >= 0; i--) {
      if (logins[i].user_id === r.user_id) { to = logins[i].create_time; break; }
    }
    const last = lastActive(r.user_id, r.create_time, to);
    const ms = toDate(last) - toDate(r.create_time);
    return {
      id: r.id,
      userId: r.user_id,
      username: r.username,
      role: r.role,
      loginTime: r.create_time,
      lastActive: last,
      durationMin: Math.max(0, Math.round(ms / 60000)),
      ip: r.ip,
      ua: r.ua
    };
  });

  // 失败尝试单独列（登录没成功，用户名可能是空的）
  const failed = db.prepare(`
    SELECT id, username, create_time, ip, ua, status
    FROM sys_audit_log
    WHERE module = 'auth' AND action = '登录' AND status >= 400
      AND create_time >= datetime('now','localtime',?)
    ORDER BY id DESC LIMIT 50
  `).all(`-${days} days`);

  res.json({ code: 0, data: { list, failed, days } });
});

/**
 * 日志文件列表（仅 Lv.4）
 * 给管理端展示：按天 + 分片，每个文件多大、什么时候写过
 */
router.get('/files', auth(4), (req, res) => {
  const files = listLogFiles();
  const totalSize = files.reduce((s, f) => s + f.size, 0);
  res.json({
    code: 0,
    data: { logDir: LOG_DIR, maxMb: FILE_MAX_MB, files, totalSize, count: files.length }
  });
});

/** 清理 N 天前的数据库记录（文件日志不动） */
router.delete('/clean', auth(4), (req, res) => {
  const days = Number(req.query.days || 30);
  if (!Number.isFinite(days) || days <= 0) {
    return res.status(400).json({ code: 400, message: '天数不合法' });
  }
  const n = cleanBefore(days);
  res.json({ code: 0, data: { removed: n }, message: `已清理 ${n} 条 ${days} 天前的记录` });
});

/**
 * 埋点专用的认证：常规走 Authorization 头；
 * navigator.sendBeacon 发不了自定义头，那种情况 token 放在 body 里。
 */
function trackAuth(req, res, next) {
  const header = req.headers.authorization?.replace('Bearer ', '');
  const token = header || req.body?.token;
  if (!token) return res.status(401).json({ code: 401, message: '未登录' });
  try {
    const decoded = verifyToken(token);
    const user = db.prepare('SELECT id, username, role, status FROM sys_user WHERE id = ?').get(decoded.id);
    if (!user) return res.status(401).json({ code: 401, message: '用户不存在' });
    if (user.status === 0) return res.status(403).json({ code: 403, message: '账号已被禁用' });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ code: 401, message: '登录已过期' });
  }
}

/**
 * 前端埋点上报：页面浏览 / 按钮点击
 * 任何登录用户都能上报（记的是自己的行为）；只有管理员能在页面上看。
 * body: { token?, events: [{ type: 'view'|'click', path, label, extra }] }
 */
router.post('/track', trackAuth, (req, res) => {
  const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 50) : [];
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);
  const ip = (() => {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) return String(fwd).split(',')[0].trim();
    return req.ip || req.socket?.remoteAddress || '';
  })();

  for (const e of events) {
    const path = String(e.path || '').slice(0, 255);
    const module = path.replace(/^\//, '').split('/')[0] || '';
    const label = String(e.label || '').slice(0, 80);
    record({
      user_id: req.user.id,
      username: req.user.username,
      role: req.user.role,
      module,
      action: e.type === 'view' ? `打开页面「${label || path}」` : `点击「${label || path}」`,
      method: e.type === 'view' ? 'VIEW' : 'CLICK',
      path,
      status: 0,
      duration: null,
      ip,
      ua,
      source: 'web',
      detail: e.extra ? JSON.stringify(e.extra).slice(0, 400) : ''
    });
  }
  res.json({ code: 0, data: { accepted: events.length } });
});

export default router;
