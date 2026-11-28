import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';
import { runMigrations } from './utils/migrations.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// FH_DB_PATH 仅用于测试/演练（例如指向库副本），默认行为不变
const dbPath = process.env.FH_DB_PATH || path.join(__dirname, '..', 'data', 'familyhub.db');

// Generate a human-readable unique account code, e.g. FH-7K2M-9QXR
const UNIQUE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeUniqueCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += UNIQUE_CODE_CHARS[Math.floor(Math.random() * UNIQUE_CODE_CHARS.length)];
  return `FH-${s.slice(0, 4)}-${s.slice(4)}`;
}
function generateUniqueCode(db) {
  let code;
  do {
    code = makeUniqueCode();
  } while (db.prepare('SELECT id FROM sys_user WHERE unique_code = ?').get(code));
  return code;
}

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ===== Create all tables =====

db.exec(`
-- 1. 用户表
CREATE TABLE IF NOT EXISTS sys_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username VARCHAR(50) NOT NULL,
  phone VARCHAR(20) NOT NULL UNIQUE,
  email VARCHAR(120) NULL,
  password VARCHAR(100) NOT NULL,
  role TINYINT NOT NULL DEFAULT 1,
  is_adult TINYINT NOT NULL DEFAULT 0,
  birthday DATE NULL,
  status TINYINT NOT NULL DEFAULT 1,
  avatar VARCHAR(255) NULL,
  must_change_pwd TINYINT NOT NULL DEFAULT 0,
  admin_remark TEXT NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 2. 家庭政策表
CREATE TABLE IF NOT EXISTS family_policy (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title VARCHAR(200) NOT NULL,
  content TEXT NOT NULL,
  is_public TINYINT NOT NULL DEFAULT 0,
  is_top TINYINT NOT NULL DEFAULT 0,
  publisher_id INTEGER NOT NULL,
  request_id VARCHAR(100) NULL,
  send_mail TINYINT NOT NULL DEFAULT 0,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (publisher_id) REFERENCES sys_user(id)
);

-- 3. 采购申请表
CREATE TABLE IF NOT EXISTS purchase_apply (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goods_name VARCHAR(200) NOT NULL,
  category VARCHAR(50) NULL,
  price DECIMAL(10,2) NOT NULL DEFAULT 0,
  quantity INTEGER NOT NULL DEFAULT 1,
  reason TEXT NULL,
  link VARCHAR(500) NULL,
  applicant_id INTEGER NOT NULL,
  status TINYINT NOT NULL DEFAULT 0,
  audit_remark VARCHAR(255) NULL,
  auditor_id INTEGER NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (applicant_id) REFERENCES sys_user(id),
  FOREIGN KEY (auditor_id) REFERENCES sys_user(id)
);

-- 4. 家庭任务表
CREATE TABLE IF NOT EXISTS family_task (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title VARCHAR(200) NOT NULL,
  description TEXT NULL,
  type TINYINT NOT NULL DEFAULT 1,
  cycle VARCHAR(20) NULL,
  deadline DATETIME NULL,
  publisher_id INTEGER NOT NULL,
  receiver_id INTEGER NULL,
  status TINYINT NOT NULL DEFAULT 0,
  finish_desc TEXT NULL,
  audit_remark VARCHAR(255) NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (publisher_id) REFERENCES sys_user(id),
  FOREIGN KEY (receiver_id) REFERENCES sys_user(id)
);

-- （原 5. 积分明细表 user_points_record、6. 积分兑换申请表 points_exchange
--    已于 2026-11-02 随积分模块一并移除，此处不再建表）

-- 7. 政策投票表
CREATE TABLE IF NOT EXISTS policy_vote (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title VARCHAR(200) NOT NULL,
  description TEXT NULL,
  policy_id INTEGER NULL,
  vote_type TINYINT NOT NULL DEFAULT 1,
  end_time DATETIME NOT NULL,
  result_public TINYINT NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 0,
  sponsor_id INTEGER NOT NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (sponsor_id) REFERENCES sys_user(id),
  FOREIGN KEY (policy_id) REFERENCES family_policy(id)
);

-- 8. 投票选项表
CREATE TABLE IF NOT EXISTS vote_option (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vote_id INTEGER NOT NULL,
  option_content VARCHAR(200) NOT NULL,
  vote_count INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (vote_id) REFERENCES policy_vote(id) ON DELETE CASCADE
);

-- 9. 投票记录表
CREATE TABLE IF NOT EXISTS vote_record (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vote_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  option_ids VARCHAR(100) NOT NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (vote_id) REFERENCES policy_vote(id),
  FOREIGN KEY (user_id) REFERENCES sys_user(id)
);

-- 10. 相册表
CREATE TABLE IF NOT EXISTS family_album (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name VARCHAR(100) NOT NULL,
  cover VARCHAR(255) NULL,
  description TEXT NULL,
  creator_id INTEGER NOT NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (creator_id) REFERENCES sys_user(id)
);

-- 11. 照片表
CREATE TABLE IF NOT EXISTS album_photo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  album_id INTEGER NOT NULL,
  url VARCHAR(500) NOT NULL,
  uploader_id INTEGER NOT NULL,
  shoot_time DATETIME NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (album_id) REFERENCES family_album(id) ON DELETE CASCADE,
  FOREIGN KEY (uploader_id) REFERENCES sys_user(id)
);

-- 12. 日程表
CREATE TABLE IF NOT EXISTS family_schedule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title VARCHAR(200) NOT NULL,
  detail TEXT NULL,
  category VARCHAR(50) NULL DEFAULT '家庭',
  start_time DATETIME NOT NULL,
  end_time DATETIME NULL,
  repeat_rule VARCHAR(20) NULL,
  creator_id INTEGER NOT NULL,
  is_personal TINYINT NOT NULL DEFAULT 0,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (creator_id) REFERENCES sys_user(id)
);

-- 13. 记账表
CREATE TABLE IF NOT EXISTS family_accounting (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TINYINT NOT NULL,
  category VARCHAR(50) NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  remark VARCHAR(255) NULL,
  record_date DATE NOT NULL,
  recorder_id INTEGER NOT NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (recorder_id) REFERENCES sys_user(id)
);

-- 14. 家务分工表
CREATE TABLE IF NOT EXISTS housework_schedule (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  weekday TINYINT NOT NULL,
  housework_name VARCHAR(100) NOT NULL,
  assignee_id INTEGER NOT NULL,
  week_number INTEGER NULL,
  is_done TINYINT NOT NULL DEFAULT 0,
  done_time DATETIME NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (assignee_id) REFERENCES sys_user(id)
);

-- 14b. 家庭计工本：每人一份计工配置（班次 + 时薪）
CREATE TABLE IF NOT EXISTS work_setting (
  user_id INTEGER PRIMARY KEY,
  shift_start VARCHAR(5) NOT NULL DEFAULT '09:00',
  shift_end VARCHAR(5) NOT NULL DEFAULT '18:00',
  shift_hours REAL NOT NULL DEFAULT 8,
  normal_rate REAL NOT NULL DEFAULT 0,
  overtime_rate REAL NOT NULL DEFAULT 0,
  break_minutes INTEGER NOT NULL DEFAULT 0,
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (user_id) REFERENCES sys_user(id)
);

-- 14c. 家庭计工本：每日出工记录（每账户独立，一人一天一条）
CREATE TABLE IF NOT EXISTS work_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  work_date DATE NOT NULL,
  clock_in VARCHAR(5) NULL,
  clock_out VARCHAR(5) NULL,
  break_minutes INTEGER NOT NULL DEFAULT 0,
  normal_hours REAL NOT NULL DEFAULT 0,
  overtime_hours REAL NOT NULL DEFAULT 0,
  normal_pay REAL NOT NULL DEFAULT 0,
  overtime_pay REAL NOT NULL DEFAULT 0,
  total_pay REAL NOT NULL DEFAULT 0,
  is_manual TINYINT NOT NULL DEFAULT 0,
  manual_pay REAL NULL,
  note VARCHAR(255) NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(user_id, work_date),
  FOREIGN KEY (user_id) REFERENCES sys_user(id)
);

-- 14d. 个人购物车：每账户独立的购物清单（字段对齐用户购物车模板 11 列）
CREATE TABLE IF NOT EXISTS cart_item (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  category VARCHAR(50) DEFAULT '',
  item_name VARCHAR(200) NOT NULL,
  platform VARCHAR(50) DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 1,
  spec VARCHAR(200) DEFAULT '',
  price REAL DEFAULT 0,
  paid_price REAL NULL,
  purchase_time DATE NULL,
  status VARCHAR(20) NOT NULL DEFAULT '待购买',
  note VARCHAR(255) DEFAULT '',
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cart_user ON cart_item(user_id);

-- 14e. 用户偏好：跨设备跟随账号（筛选记忆等），user_id+key 定位，值存 JSON
CREATE TABLE IF NOT EXISTS user_pref (
  user_id INTEGER NOT NULL,
  pref_key VARCHAR(100) NOT NULL,
  pref_value TEXT NOT NULL DEFAULT '{}',
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (user_id, pref_key)
);

-- 15. 消息表
CREATE TABLE IF NOT EXISTS sys_message (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TINYINT NOT NULL,
  title VARCHAR(200) NOT NULL,
  content TEXT NOT NULL,
  is_read TINYINT NOT NULL DEFAULT 0,
  related_id INTEGER NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (user_id) REFERENCES sys_user(id)
);

-- 16. 系统设置表
CREATE TABLE IF NOT EXISTS sys_config (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  config_key VARCHAR(100) NOT NULL UNIQUE,
  config_value TEXT NULL,
  remark VARCHAR(255) NULL
);

-- 17. 用户反馈表
CREATE TABLE IF NOT EXISTS user_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type VARCHAR(50) NOT NULL,
  title VARCHAR(200) NOT NULL,
  content TEXT NOT NULL,
  status TINYINT NOT NULL DEFAULT 0,
  reply TEXT NULL,
  reply_by INTEGER NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  reply_time DATETIME NULL,
  FOREIGN KEY (user_id) REFERENCES sys_user(id),
  FOREIGN KEY (reply_by) REFERENCES sys_user(id)
);

-- 18. 家务任务表
CREATE TABLE IF NOT EXISTS housework_task (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title VARCHAR(200) NOT NULL,
  description TEXT NULL,
  deadline DATETIME NULL,
  publisher_id INTEGER NOT NULL,
  receiver_id INTEGER NULL,
  status TINYINT NOT NULL DEFAULT 0,
  accept_time DATETIME NULL,
  done_time DATETIME NULL,
  confirm_time DATETIME NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (publisher_id) REFERENCES sys_user(id),
  FOREIGN KEY (receiver_id) REFERENCES sys_user(id)
);

-- 19. 云盘文件表
CREATE TABLE IF NOT EXISTS cloud_file (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drive_type VARCHAR(10) NOT NULL,        -- 'private' 私有云盘 | 'family' 家庭云盘
  drive_user_id INTEGER NULL,             -- 私有云盘归属用户 id（家庭云盘为 NULL）
  uploader_id INTEGER NOT NULL,           -- 上传者
  file_name VARCHAR(255) NOT NULL,        -- 原始文件名
  stored_name VARCHAR(255) NOT NULL,      -- 落盘文件名
  rel_path VARCHAR(500) NOT NULL,         -- 相对 cloud-storage 根目录的路径
  file_size INTEGER NOT NULL DEFAULT 0,   -- 字节
  mime_type VARCHAR(100) NULL,
  create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  FOREIGN KEY (uploader_id) REFERENCES sys_user(id),
  FOREIGN KEY (drive_user_id) REFERENCES sys_user(id)
);

-- 20. 影视播放进度（记忆点：看到哪一集、看到第几秒）
CREATE TABLE IF NOT EXISTS media_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,               -- 观看者
  group_key TEXT NOT NULL,                -- 影视合集标识（作品名去噪 + #S季）
  group_title TEXT NULL,                  -- 便于后台排查/展示的冗余标题
  file_id INTEGER NOT NULL,               -- 当前看到的那一集对应的云盘文件 id
  episode_no INTEGER NULL,                -- 集号（展示用，文件被删后仍能提示）
  position REAL NOT NULL DEFAULT 0,       -- 播放到的秒数
  duration REAL NOT NULL DEFAULT 0,       -- 该集总时长（秒），用于算看完了没
  update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(user_id, group_key)
);
`);

// 兼容旧库：为用户表新增管理员备注列（新库已在 CREATE 中包含所有列，ALTER 抛错则忽略）
try {
  db.exec('ALTER TABLE sys_user ADD COLUMN admin_remark TEXT NULL');
} catch (e) {
  // column already exists — safe to ignore
}

// ===== Initialize default admin account =====
const adminExists = db.prepare('SELECT id FROM sys_user WHERE phone = ?').get('admin');
if (!adminExists) {
  const hashedPassword = bcrypt.hashSync('Family@2026', 10);
  db.prepare(`
    INSERT INTO sys_user (username, phone, password, role, status, must_change_pwd)
    VALUES (?, ?, ?, 4, 1, 1)
  `).run('admin', 'admin', hashedPassword);
  console.log('[DB] Default admin account created: admin / Family@2026');
}

// ===== Initialize default system config =====
const configExists = db.prepare("SELECT id FROM sys_config WHERE config_key = 'site_name'").get();
if (!configExists) {
  const insertConfig = db.prepare('INSERT INTO sys_config (config_key, config_value, remark) VALUES (?, ?, ?)');
  insertConfig.run('site_name', '吾家 · FamilyHub', '站点名称');
  insertConfig.run('allow_register', '1', '是否允许注册 0否 1是');
  insertConfig.run('cloud_quota_gb', '20', '云盘总配额(GB)，用于前端使用率展示');
  console.log('[DB] Default system config initialized');
}

// ===== Migrate: 统一迁移入口（含积分模块清理） =====
runMigrations(db);

// ===== Migrate: add resolve_time column to user_feedback if missing =====
try {
  const columns = db.prepare("PRAGMA table_info(user_feedback)").all();
  const hasResolveTime = columns.some(c => c.name === 'resolve_time');
  if (!hasResolveTime) {
    db.prepare("ALTER TABLE user_feedback ADD COLUMN resolve_time DATETIME NULL").run();
    console.log('[DB] Added resolve_time column to user_feedback');
  }
} catch (e) {
  console.log('[DB] Migration check for user_feedback:', e.message);
}

// ===== Migrate: add unique_code column to sys_user if missing =====
try {
  const userColumns = db.prepare("PRAGMA table_info(sys_user)").all();
  if (!userColumns.some(c => c.name === 'unique_code')) {
    db.prepare("ALTER TABLE sys_user ADD COLUMN unique_code VARCHAR(20)").run();
    // Backfill existing users with a unique code
    const pending = db.prepare('SELECT id FROM sys_user WHERE unique_code IS NULL').all();
    for (const u of pending) {
      db.prepare('UPDATE sys_user SET unique_code = ? WHERE id = ?').run(generateUniqueCode(db), u.id);
    }
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_user_unique_code ON sys_user(unique_code)").run();
    console.log('[DB] Added unique_code column and backfilled', pending.length, 'users');
  }
} catch (e) {
  console.log('[DB] Migration check for unique_code:', e.message);
}

// ===== Migrate: add category column to album_photo if missing =====
try {
  const photoColumns = db.prepare("PRAGMA table_info(album_photo)").all();
  if (!photoColumns.some(c => c.name === 'category')) {
    db.prepare("ALTER TABLE album_photo ADD COLUMN category VARCHAR(50) NOT NULL DEFAULT '未分类'").run();
    console.log('[DB] Added category column to album_photo');
  }
} catch (e) {
  console.log('[DB] Migration check for album_photo.category:', e.message);
}

// ===== Migrate: add quantity column to purchase_apply if missing =====
try {
  const paColumns = db.prepare("PRAGMA table_info(purchase_apply)").all();
  if (!paColumns.some(c => c.name === 'quantity')) {
    db.prepare("ALTER TABLE purchase_apply ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1").run();
    console.log('[DB] Added quantity column to purchase_apply (default 1)');
  }
} catch (e) {
  console.log('[DB] Migration check for purchase_apply.quantity:', e.message);
}

console.log('[DB] Database initialized successfully at:', dbPath);
db.close();
