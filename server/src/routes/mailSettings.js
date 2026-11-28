/**
 * 邮箱管理（2026-11-25）
 * 全组 auth(4)：超管专用；服务器管理员第二身份不可见不可进。
 * 与站内邮箱 /api/mail 分开挂载，避免复用 authSysAdmin 口径。
 */
import { Router } from 'express';
import { db, auth } from '../middleware/auth.js';
import { encryptSecret, hasMailSecret } from '../utils/mailCrypto.js';
import { getMailSettings, isValidEmail, safeMailError, sendMailDirect } from '../utils/mailer.js';

const router = Router();
router.use(auth(4));

router.get('/', (req, res) => {
  res.json({ code: 0, data: getMailSettings() });
});

router.put('/', (req, res) => {
  const b = req.body || {};
  const enabled = Number(b.enabled) === 1 ? 1 : 0;
  const host = String(b.host || '').trim().slice(0, 200);
  const port = Number(b.port);
  const secure = Number(b.secure) === 1 ? 1 : 0;
  const user = String(b.user || '').trim().slice(0, 200);
  const fromName = String(b.from_name || '吾家 · FamilyHub').trim().slice(0, 100) || '吾家 · FamilyHub';

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return res.status(400).json({ code: 400, message: '端口必须是 1-65535 的整数' });
  }
  if (user && !isValidEmail(user)) {
    return res.status(400).json({ code: 400, message: '发信邮箱格式不正确' });
  }
  if (enabled && (!host || !user)) {
    return res.status(400).json({ code: 400, message: '启用邮件通知时必须填写 SMTP 服务器和发信邮箱' });
  }

  const existing = db.prepare('SELECT auth_code_enc FROM mail_settings WHERE id = 1').get();
  let authCodeEnc = existing?.auth_code_enc || null;
  const newCode = String(b.auth_code ?? '').trim();
  if (newCode) {
    if (!hasMailSecret()) {
      return res.status(503).json({ code: 503, message: 'MAIL_SECRET 未配置或不足 32 字节，无法保存授权码' });
    }
    authCodeEnc = encryptSecret(newCode);
    if (!authCodeEnc) {
      return res.status(503).json({ code: 503, message: 'MAIL_SECRET 未配置或不足 32 字节，无法保存授权码' });
    }
  }
  if (enabled && !authCodeEnc) {
    return res.status(400).json({ code: 400, message: '请填写 SMTP 授权码' });
  }

  db.prepare(`
    INSERT INTO mail_settings (id, enabled, host, port, secure, user, auth_code_enc, from_name, update_time)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
    ON CONFLICT(id) DO UPDATE SET
      enabled = excluded.enabled,
      host = excluded.host,
      port = excluded.port,
      secure = excluded.secure,
      user = excluded.user,
      auth_code_enc = excluded.auth_code_enc,
      from_name = excluded.from_name,
      update_time = excluded.update_time
  `).run(enabled, host, port, secure, user, authCodeEnc, fromName);

  res.json({ code: 0, message: '邮箱配置已保存', data: getMailSettings() });
});

router.post('/test', async (req, res) => {
  const to = String(req.body?.to || '').trim() || String(req.user?.email || '').trim();
  if (!isValidEmail(to)) {
    return res.status(400).json({ code: 400, message: '请填写合法的测试收件邮箱' });
  }
  try {
    await sendMailDirect({
      to,
      subject: '【吾家】邮箱通知测试',
      html: '<h2>邮箱通知测试</h2><p>这是一封来自吾家 FamilyHub 的测试邮件，收到即表示发信配置可用。</p>',
      text: '这是一封来自吾家 FamilyHub 的测试邮件，收到即表示发信配置可用。'
    });
    res.json({ code: 0, message: `测试邮件已发送至 ${to}` });
  } catch (err) {
    res.status(502).json({ code: 502, message: `测试邮件发送失败：${safeMailError(err)}` });
  }
});

/** 启用成员 + 绑定邮箱，供管理员批量填写；停用成员不进绑定列表（也不进发信名单） */
router.get('/bindings', (req, res) => {
  const list = db.prepare(`
    SELECT id, username, phone, role, status, email FROM sys_user
    WHERE status = 1
    ORDER BY role DESC, id ASC
  `).all();
  res.json({ code: 0, data: list });
});

/** 批量绑定：全量校验通过后事务写入；一个非法邮箱整批 400 */
router.put('/bindings', (req, res) => {
  const bindings = req.body?.bindings;
  if (!Array.isArray(bindings)) {
    return res.status(400).json({ code: 400, message: 'bindings 必须是数组' });
  }
  if (bindings.length > 500) {
    return res.status(400).json({ code: 400, message: '单次最多保存 500 个成员' });
  }

  const seen = new Set();
  const rows = [];
  for (const item of bindings) {
    const id = Number(item?.id);
    const email = String(item?.email ?? '').trim().slice(0, 120);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ code: 400, message: '成员 id 无效' });
    }
    if (seen.has(id)) {
      return res.status(400).json({ code: 400, message: '同一成员不可重复提交' });
    }
    seen.add(id);
    if (email && !isValidEmail(email)) {
      return res.status(400).json({ code: 400, message: `成员 ${id} 的邮箱格式不正确` });
    }
    if (!db.prepare('SELECT id FROM sys_user WHERE id = ?').get(id)) {
      return res.status(400).json({ code: 400, message: `成员 ${id} 不存在` });
    }
    rows.push({ id, email: email || null });
  }

  const update = db.prepare("UPDATE sys_user SET email = ?, update_time = datetime('now','localtime') WHERE id = ?");
  db.transaction(() => {
    for (const row of rows) update.run(row.email, row.id);
  })();

  res.json({ code: 0, message: `已保存 ${rows.length} 个成员的邮箱绑定` });
});

/** 发信队列：展示状态与失败原因，不返回正文 */
router.get('/outbox', (req, res) => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
  const list = db.prepare(`
    SELECT id, policy_id, user_id, to_email, subject, status, attempts, error, create_time, sent_time
    FROM mail_outbox ORDER BY id DESC LIMIT ?
  `).all(limit);
  res.json({ code: 0, data: list });
});

export default router;
