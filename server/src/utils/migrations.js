/**
 * 数据库迁移：幂等地补齐/清理结构。
 * 被两处调用：
 *   - src/database.js（npm run init-db 建库时）
 *   - src/app.js（服务启动时，保证历史库自动升级）
 * 所有操作都必须可重复执行：不存在就跳过，重复启动不会报错。
 */

/**
 * 移除积分模块残留（2026-11-02）
 * 积分系统下线，清理历史库里的表、列与配置项。
 */
export function removePointsModule(db) {
  const done = [];

  const dropTable = (name) => {
    const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(name);
    if (!t) return;
    db.prepare(`DROP TABLE ${name}`).run();
    done.push(`表 ${name}`);
  };
  dropTable('user_points_record');
  dropTable('points_exchange');

  const dropColumn = (table, column) => {
    const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(table);
    if (!t) return;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some(c => c.name === column)) return;
    db.prepare(`ALTER TABLE ${table} DROP COLUMN ${column}`).run();
    done.push(`${table}.${column}`);
  };
  dropColumn('sys_user', 'points');
  dropColumn('purchase_apply', 'use_points');
  dropColumn('family_task', 'reward_points');
  dropColumn('housework_task', 'reward_points');

  const del = db.prepare("DELETE FROM sys_config WHERE config_key = 'points_to_yuan'").run();
  if (del.changes > 0) done.push("配置 points_to_yuan");

  if (done.length) console.log('[DB] 积分模块残留已清理:', done.join(', '));
  return done;
}

/**
 * 个人经济分配（工资分配表）— 2026-11-03
 * budget_plan 一张方案（含资金总额），budget_item 方案下的分配项。
 * 个人数据：按 user_id 隔离，只有本人可读写。
 */
export function ensureBudgetTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS budget_plan (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name VARCHAR(100) NOT NULL,
      total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      period VARCHAR(20) NULL,
      remark VARCHAR(255) NULL,
      create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
      update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (user_id) REFERENCES sys_user(id)
    );

    CREATE TABLE IF NOT EXISTS budget_item (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id INTEGER NOT NULL,
      name VARCHAR(100) NOT NULL,
      amount DECIMAL(12,2) NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (plan_id) REFERENCES budget_plan(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_budget_plan_user ON budget_plan(user_id);
    CREATE INDEX IF NOT EXISTS idx_budget_item_plan ON budget_item(plan_id);
  `);
}

/**
 * 分配项增加「存放位置」（2026-11-03）
 * 记录这笔钱放哪儿：微信 / 支付宝 / 银行卡 / 现金 …
 * 历史库升级用：列不存在才 ADD COLUMN，可重复执行。
 */
export function ensureBudgetItemLocation(db) {
  const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = 'budget_item'").get();
  if (!t) return;
  const cols = db.prepare('PRAGMA table_info(budget_item)').all();
  if (cols.some((c) => c.name === 'location')) return;
  db.prepare("ALTER TABLE budget_item ADD COLUMN location VARCHAR(50) NULL").run();
  console.log('[DB] budget_item.location 已补充');
}

/**
 * 隐私影视空间（2026-11-05）
 * - privacy_vault：每个用户一条，6 位数字密码的哈希 + 盐
 * - cloud_file.is_privacy：1 = 已进隐私空间，普通云盘/影视库不再展示
 */
export function ensurePrivacyVault(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS privacy_vault (
      user_id INTEGER PRIMARY KEY,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
      update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);

  const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = 'cloud_file'").get();
  if (t) {
    const cols = db.prepare('PRAGMA table_info(cloud_file)').all();
    if (!cols.some((c) => c.name === 'is_privacy')) {
      db.prepare('ALTER TABLE cloud_file ADD COLUMN is_privacy INTEGER NOT NULL DEFAULT 0').run();
      console.log('[DB] cloud_file.is_privacy 已补充');
    }
  }
}

/**
 * 手动合集 / 手动分集（2026-11-05）
 * - series_title：人工指定的作品名（非空 = 该文件归入手动合集，覆盖文件名解析结果）
 * - series_season：手动合集的季号（默认 1）
 * - episode_no：人工指定的集号（覆盖自动识别；NULL = 跟随自动分集）
 */
export function ensureManualSeries(db) {
  const t = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = 'cloud_file'").get();
  if (!t) return;
  const cols = db.prepare('PRAGMA table_info(cloud_file)').all();
  const add = (name, ddl) => {
    if (!cols.some((c) => c.name === name)) {
      db.prepare(`ALTER TABLE cloud_file ADD COLUMN ${name} ${ddl}`).run();
      console.log(`[DB] cloud_file.${name} 已补充`);
    }
  };
  add('series_title', 'TEXT');
  add('series_season', 'INTEGER');
  add('episode_no', 'INTEGER');
}

/**
 * 站内邮箱（2026-11-07）
 * - 只有管理员（role>=4）能写邮件；所有人都有收件箱
 * - kind = user（管理员手写）| birthday（系统生日信，sender_id 为空）
 * - dedup_key：系统信防重（同一天同一事件只发一次）
 */
export function ensureMailTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sys_mail (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NULL,
      receiver_id INTEGER NOT NULL,
      title VARCHAR(200) NOT NULL,
      content TEXT NOT NULL,
      kind VARCHAR(20) NOT NULL DEFAULT 'user',
      dedup_key VARCHAR(120) NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (sender_id) REFERENCES sys_user(id),
      FOREIGN KEY (receiver_id) REFERENCES sys_user(id)
    );
    CREATE INDEX IF NOT EXISTS idx_mail_receiver ON sys_mail(receiver_id, is_deleted, is_read);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_dedup ON sys_mail(dedup_key) WHERE dedup_key IS NOT NULL;
  `);
}

/**
 * 云盘文件共享标记（2026-11-08，影院站）
 * - is_shared = 1：该私有盘文件进入「共享片库」，所有登录用户可见可播
 * - 仅对 is_privacy=0 的文件生效（隐私文件即使误标也拿不到，读取闸门会拦）
 */
export function ensureSharedFlag(db) {
  const cols = db.prepare('PRAGMA table_info(cloud_file)').all().map((c) => c.name);
  if (!cols.includes('is_shared')) {
    db.prepare('ALTER TABLE cloud_file ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0').run();
    console.log('[DB] cloud_file.is_shared 已补充');
  }
}

/**
 * 家庭计工本（2026-11-16）
 * - work_setting：每人一份班次/时薪配置（正常上班时段 + 正常/加班时薪 + 默认休息分钟）
 * - work_log：每日出工记录，一人一天一条（UNIQUE(user_id, work_date)），
 *   工时/工钱由后端按配置自动结算，也支持手动指定当天金额
 */
export function ensureWorkLogTables(db) {
  db.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_worklog_user_date ON work_log(user_id, work_date);
  `);
  // 老库补列：计工规则 2026-11-16 起改为「每天上班时长」
  const cols = db.prepare('PRAGMA table_info(work_setting)').all().map((c) => c.name);
  if (!cols.includes('shift_hours')) {
    db.prepare("ALTER TABLE work_setting ADD COLUMN shift_hours REAL NOT NULL DEFAULT 8").run();
  }
}

/**
 * 外部邮箱通知（2026-11-25）
 * - sys_user.email：成员自助/管理员代绑的收件邮箱
 * - mail_settings：全局 SMTP 配置（单行 id=1），授权码只存密文
 * - mail_outbox：公告发信队列/失败记录，(policy_id,user_id) 唯一防重发
 * - family_policy.request_id：发布幂等键；send_mail：单条公告是否发邮件（默认 0）
 */
export function ensureMailNotify(db) {
  const userCols = db.prepare('PRAGMA table_info(sys_user)').all().map((c) => c.name);
  if (!userCols.includes('email')) {
    db.prepare('ALTER TABLE sys_user ADD COLUMN email VARCHAR(120)').run();
    console.log('[DB] sys_user.email 已补充');
  }

  const policyCols = db.prepare('PRAGMA table_info(family_policy)').all().map((c) => c.name);
  if (!policyCols.includes('request_id')) {
    db.prepare('ALTER TABLE family_policy ADD COLUMN request_id VARCHAR(100)').run();
    console.log('[DB] family_policy.request_id 已补充');
  }
  if (!policyCols.includes('send_mail')) {
    db.prepare('ALTER TABLE family_policy ADD COLUMN send_mail TINYINT NOT NULL DEFAULT 0').run();
    console.log('[DB] family_policy.send_mail 已补充');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_policy_request_id ON family_policy(request_id) WHERE request_id IS NOT NULL AND request_id != \'\'');

  db.exec(`
    CREATE TABLE IF NOT EXISTS mail_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled TINYINT NOT NULL DEFAULT 0,
      host VARCHAR(200) NOT NULL DEFAULT '',
      port INTEGER NOT NULL DEFAULT 465,
      secure TINYINT NOT NULL DEFAULT 1,
      user VARCHAR(200) NOT NULL DEFAULT '',
      auth_code_enc TEXT NULL,
      from_name VARCHAR(100) NOT NULL DEFAULT '吾家 · FamilyHub',
      update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS mail_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      policy_id INTEGER NULL,
      user_id INTEGER NULL,
      to_email VARCHAR(120) NOT NULL,
      subject VARCHAR(200) NOT NULL,
      html TEXT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'queued',
      attempts INTEGER NOT NULL DEFAULT 0,
      error TEXT NULL,
      create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
      sent_time DATETIME NULL,
      FOREIGN KEY (policy_id) REFERENCES family_policy(id),
      FOREIGN KEY (user_id) REFERENCES sys_user(id)
    );
    CREATE INDEX IF NOT EXISTS idx_mail_outbox_status ON mail_outbox(status, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_outbox_policy_user
      ON mail_outbox(policy_id, user_id) WHERE policy_id IS NOT NULL;
  `);
}

/**
 * 数据库备份配置（2026-11-27）
 * 独立单行表，不放 sys_config：/api/config 对服务器管理员开放，备份周期必须只有超管能改。
 * interval：off | 1d | 3d | 7d | 15d | 1m | 6m | 1y，默认 1d（甲方 2026-11-27 拍板）。
 */
export function ensureBackupConfig(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS db_backup_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      interval VARCHAR(10) NOT NULL DEFAULT '1d',
      updated_by VARCHAR(50) NULL,
      updated_at DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
  const row = db.prepare('SELECT id FROM db_backup_config WHERE id = 1').get();
  if (!row) {
    db.prepare("INSERT INTO db_backup_config (id, interval, updated_by) VALUES (1, '1d', 'system')").run();
    console.log('[DB] db_backup_config 已初始化（默认 1d）');
  }
}

/**
 * AI 自动发公告（2026-11-28）
 * - ai_policy_settings：单行全局 AI 接口配置（供应商三家，Key 只存密文）
 * - ai_policy_task：定时写作任务（once/daily/weekly，auto/review 发布方式）
 * - ai_policy_run：执行记录（含幂等 request_id 唯一索引）
 * - ai_policy_draft：审核后发布模式的待审草稿
 * - sys_user.email_notify：成员级「接收公告邮件推送」开关（默认开）
 * - family_policy 三列：ai_generated / ai_task_id / ai_sources 透明标识
 */
export function ensureAiPolicy(db) {
  const userCols = db.prepare('PRAGMA table_info(sys_user)').all().map((c) => c.name);
  if (!userCols.includes('email_notify')) {
    db.prepare('ALTER TABLE sys_user ADD COLUMN email_notify TINYINT NOT NULL DEFAULT 1').run();
    console.log('[DB] sys_user.email_notify 已补充');
  }

  const policyCols = db.prepare('PRAGMA table_info(family_policy)').all().map((c) => c.name);
  const addPolicyCol = (name, ddl) => {
    if (!policyCols.includes(name)) {
      db.prepare(`ALTER TABLE family_policy ADD COLUMN ${name} ${ddl}`).run();
      console.log(`[DB] family_policy.${name} 已补充`);
    }
  };
  addPolicyCol('ai_generated', 'TINYINT NOT NULL DEFAULT 0');
  addPolicyCol('ai_task_id', 'INTEGER NULL');
  addPolicyCol('ai_sources', 'TEXT NULL');

  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_policy_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled TINYINT NOT NULL DEFAULT 0,
      provider VARCHAR(50) NOT NULL DEFAULT 'doubao',
      base_url VARCHAR(300) NOT NULL DEFAULT '',
      model VARCHAR(100) NOT NULL DEFAULT '',
      api_key_enc TEXT NULL,
      temperature REAL NOT NULL DEFAULT 0.7,
      max_tokens INTEGER NOT NULL DEFAULT 1200,
      timeout_ms INTEGER NOT NULL DEFAULT 60000,
      daily_call_limit INTEGER NOT NULL DEFAULT 50,
      search_max_results INTEGER NOT NULL DEFAULT 5,
      search_timeout_ms INTEGER NOT NULL DEFAULT 15000,
      default_is_public TINYINT NOT NULL DEFAULT 0,
      default_send_mail TINYINT NOT NULL DEFAULT 1,
      default_publish_mode VARCHAR(10) NOT NULL DEFAULT 'auto',
      updated_by INTEGER NULL,
      update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS ai_policy_task (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name VARCHAR(100) NOT NULL,
      enabled TINYINT NOT NULL DEFAULT 1,
      topic VARCHAR(2000) NOT NULL,
      style VARCHAR(50) NOT NULL DEFAULT '资讯简报',
      custom_style VARCHAR(1000) NULL,
      length VARCHAR(20) NOT NULL DEFAULT 'medium',
      source_mode VARCHAR(20) NOT NULL DEFAULT 'auto',
      source_text TEXT NULL,
      source_urls TEXT NULL,
      is_public TINYINT NOT NULL DEFAULT 0,
      is_top TINYINT NOT NULL DEFAULT 0,
      send_mail TINYINT NOT NULL DEFAULT 1,
      publish_mode VARCHAR(10) NOT NULL DEFAULT 'auto',
      schedule_type VARCHAR(10) NOT NULL DEFAULT 'daily',
      run_at DATETIME NULL,
      time_of_day VARCHAR(5) NULL,
      weekday INTEGER NULL,
      next_run_at DATETIME NULL,
      last_run_at DATETIME NULL,
      last_status VARCHAR(20) NOT NULL DEFAULT 'idle',
      last_error VARCHAR(500) NULL,
      created_by INTEGER NULL,
      create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
      update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_task_next ON ai_policy_task(enabled, next_run_at);

    CREATE TABLE IF NOT EXISTS ai_policy_run (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NULL,
      trigger VARCHAR(20) NOT NULL DEFAULT 'schedule',
      status VARCHAR(20) NOT NULL DEFAULT 'running',
      policy_id INTEGER NULL,
      draft_id INTEGER NULL,
      title VARCHAR(200) NULL,
      sources TEXT NULL,
      error VARCHAR(500) NULL,
      request_id VARCHAR(100) NULL,
      model VARCHAR(100) NULL,
      prompt_tokens INTEGER NULL,
      completion_tokens INTEGER NULL,
      started_at DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
      finished_at DATETIME NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_run_task ON ai_policy_run(task_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_run_request ON ai_policy_run(request_id) WHERE request_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS ai_policy_draft (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NULL,
      run_id INTEGER NULL,
      title VARCHAR(200) NOT NULL,
      content TEXT NOT NULL,
      is_public TINYINT NOT NULL DEFAULT 0,
      is_top TINYINT NOT NULL DEFAULT 0,
      send_mail TINYINT NOT NULL DEFAULT 1,
      sources TEXT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      reviewed_by INTEGER NULL,
      review_time DATETIME NULL,
      create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_ai_draft_status ON ai_policy_draft(status, id);
  `);

  // 单行配置兜底（幂等）
  const row = db.prepare('SELECT id FROM ai_policy_settings WHERE id = 1').get();
  if (!row) {
    db.prepare("INSERT INTO ai_policy_settings (id, enabled, provider) VALUES (1, 0, 'doubao')").run();
    console.log('[DB] ai_policy_settings 已初始化（默认关闭）');
  }
}

/** 统一入口：新增迁移往这里加 */
export function runMigrations(db) {
  try {
    removePointsModule(db);
  } catch (e) {
    // SQLite 若列被索引/视图/触发器引用会拒绝 DROP COLUMN；仅记录，不影响启动
    console.log('[DB] Migration skipped:', e.message);
  }
  try {
    ensureBudgetTables(db);
  } catch (e) {
    console.log('[DB] Budget tables skipped:', e.message);
  }
  try {
    ensureBudgetItemLocation(db);
  } catch (e) {
    console.log('[DB] budget_item.location skipped:', e.message);
  }
  try {
    ensurePrivacyVault(db);
  } catch (e) {
    console.log('[DB] Privacy vault skipped:', e.message);
  }
  try {
    ensureManualSeries(db);
  } catch (e) {
    console.log('[DB] Manual series skipped:', e.message);
  }
  try {
    ensureMailTable(db);
  } catch (e) {
    console.log('[DB] Mail table skipped:', e.message);
  }
  try {
    ensureSharedFlag(db);
  } catch (e) {
    console.log('[DB] Shared flag skipped:', e.message);
  }
  try {
    ensureWorkLogTables(db);
  } catch (e) {
    console.log('[DB] WorkLog tables skipped:', e.message);
  }
  try {
    ensureCartTable(db);
  } catch (e) {
    console.log('[DB] Cart table skipped:', e.message);
  }
  try {
    ensureUserPrefTable(db);
  } catch (e) {
    console.log('[DB] User pref table skipped:', e.message);
  }
  try {
    ensureMailNotify(db);
  } catch (e) {
    console.log('[DB] Mail notify skipped:', e.message);
  }
  try {
    ensureBackupConfig(db);
  } catch (e) {
    console.log('[DB] Backup config skipped:', e.message);
  }
  try {
    ensureAiPolicy(db);
  } catch (e) {
    console.log('[DB] AI policy skipped:', e.message);
  }
}

/** 用户偏好表（2026-11-20）：按 user_id+key 存 JSON，跨设备跟随账号走（购物车筛选等） */
function ensureUserPrefTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_pref (
      user_id INTEGER NOT NULL,
      pref_key VARCHAR(100) NOT NULL,
      pref_value TEXT NOT NULL DEFAULT '{}',
      update_time TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      PRIMARY KEY (user_id, pref_key)
    );
  `);
}

/** 个人购物车（2026-11-19）：每账户独立，字段对齐用户购物车模板 11 列 */
function ensureCartTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cart_item (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      category TEXT DEFAULT '',
      item_name TEXT NOT NULL,
      platform TEXT DEFAULT '',
      quantity INTEGER NOT NULL DEFAULT 1,
      spec TEXT DEFAULT '',
      price REAL DEFAULT 0,
      paid_price REAL,
      purchase_time TEXT,
      status TEXT NOT NULL DEFAULT '待购买',
      note TEXT DEFAULT '',
      create_time TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      update_time TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_cart_user ON cart_item(user_id);
  `);
}
