import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  JWT_SECRET,
  JWT_ISSUER,
  JWT_AUDIENCE,
  JWT_SIGN_OPTIONS,
  JWT_VERIFY_OPTIONS
} from '../utils/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 备份/恢复自动化测试用 FH_DB_PATH 指向隔离库；生产默认路径不变
const dbPath = process.env.FH_DB_PATH || path.join(__dirname, '..', '..', 'data', 'familyhub.db');
const db = new Database(dbPath, { readonly: false });
db.pragma('journal_mode = WAL');

// Runtime migrations
const paColumns = db.prepare("PRAGMA table_info(purchase_apply)").all();
if (!paColumns.some(c => c.name === 'quantity')) {
  db.prepare("ALTER TABLE purchase_apply ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1").run();
  console.log('[DB] Added quantity column to purchase_apply (default 1)');
}

// Per-user cloud drive quota (NULL = follow global sys_config cloud_quota_gb)
const suColumns = db.prepare("PRAGMA table_info(sys_user)").all();
if (!suColumns.some(c => c.name === 'cloud_quota_gb')) {
  db.prepare("ALTER TABLE sys_user ADD COLUMN cloud_quota_gb REAL").run();
  console.log('[DB] Added cloud_quota_gb column to sys_user');
}

// 生日体系扩展（2026-11-08）：类型（0公历/1农历）、用户自设锁、农历月日（农历生日每年换算）
for (const col of [
  ['birthday_type', "TINYINT NOT NULL DEFAULT 0"],
  ['birthday_self_set', "TINYINT NOT NULL DEFAULT 0"],
  ['lunar_month', "TINYINT NULL"],
  ['lunar_day', "TINYINT NULL"],
  ['lunar_leap', "TINYINT NOT NULL DEFAULT 0"]
]) {
  if (!suColumns.some(c => c.name === col[0])) {
    db.prepare(`ALTER TABLE sys_user ADD COLUMN ${col[0]} ${col[1]}`).run();
    console.log(`[DB] Added ${col[0]} column to sys_user`);
  }
}

// 视频审核员（2026-11-08）：专职审核共享视频的账号，基础角色不变，只多一项审核权
if (!suColumns.some(c => c.name === 'is_auditor')) {
  db.prepare("ALTER TABLE sys_user ADD COLUMN is_auditor TINYINT NOT NULL DEFAULT 0").run();
  console.log('[DB] Added is_auditor column to sys_user');
}

// 服务器管理员（2026-11-16）：第二身份，仅可进「系统设置」（含关机重启/推送），共享视频审核对其隐藏
if (!suColumns.some(c => c.name === 'is_server_admin')) {
  db.prepare("ALTER TABLE sys_user ADD COLUMN is_server_admin TINYINT NOT NULL DEFAULT 0").run();
  console.log('[DB] Added is_server_admin column to sys_user');
}

// 外部邮箱通知（2026-11-25）：成员绑定邮箱；runMigrations 也会补，这里保证 auth 查询字段在老库上一定存在
if (!suColumns.some(c => c.name === 'email')) {
  db.prepare("ALTER TABLE sys_user ADD COLUMN email VARCHAR(120)").run();
  console.log('[DB] Added email column to sys_user');
}

// 历史数据：已设置过生日的用户视为「已锁定」（幂等），否则会意外获得一次自设机会
try {
  const n = db.prepare(`UPDATE sys_user SET birthday_self_set = 1 WHERE birthday IS NOT NULL AND birthday != '' AND birthday_self_set = 0`).run().changes;
  if (n) console.log(`[DB] Locked self-set birthday for ${n} existing user(s)`);
} catch { /* ignore */ }

// 密钥与 JWT 声明统一由 ../utils/env.js 加载并强校验（DEF-02 / SEC-09），此处不再有硬编码默认值。

export function generateToken(user) {
  return jwt.sign(
    { id: user.id, phone: user.phone, role: user.role },
    JWT_SECRET,
    { ...JWT_SIGN_OPTIONS, expiresIn: '7d' }
  );
}

/** 统一的令牌校验入口：固定 HS256 + issuer / audience，避免各调用点参数漂移 */
export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET, JWT_VERIFY_OPTIONS);
}

export function auth(requiredRole = 0) {
  return (req, res, next) => {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) {
      return res.status(401).json({ code: 401, message: '未登录或登录已过期' });
    }
    try {
      const decoded = verifyToken(token);
      const user = db.prepare('SELECT id, username, phone, email, role, is_adult, status, avatar, birthday, birthday_type, birthday_self_set, lunar_month, lunar_day, lunar_leap, is_auditor, is_server_admin FROM sys_user WHERE id = ?').get(decoded.id);
      if (!user) {
        return res.status(401).json({ code: 401, message: '用户不存在' });
      }
      if (user.status === 0) {
        return res.status(403).json({ code: 403, message: '账号已被禁用' });
      }
      if (requiredRole > 0 && user.role < requiredRole) {
        return res.status(403).json({ code: 403, message: '权限不足' });
      }
      req.user = user;
      req.db = db;
      next();
    } catch (err) {
      return res.status(401).json({ code: 401, message: '登录已过期，请重新登录' });
    }
  };
}

export { db, JWT_SECRET, JWT_ISSUER, JWT_AUDIENCE, JWT_SIGN_OPTIONS, JWT_VERIFY_OPTIONS };

/**
 * 「系统管理」权限：超管(role>=4) 或挂第二身份「服务器管理员」。
 * 覆盖 /api/config、/api/appupdate、/api/cinema-version、/api/system；
 * 注意：共享视频审核(/share-audit)仍走 authAuditor 规则，服务器管理员无审核权。
 */
export function authSysAdmin() {
  return (req, res, next) => {
    auth(1)(req, res, () => {
      if (req.user.role >= 4 || Number(req.user.is_server_admin) === 1) return next();
      return res.status(403).json({ code: 403, message: '权限不足' });
    });
  };
}
