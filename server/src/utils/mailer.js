/**
 * 外部邮件通知（2026-11-25）
 * - 配置读独立 mail_settings，不碰 sys_config
 * - 授权码解密失败 / MAIL_SECRET 缺失 → 邮件接口报错，公告发布照常
 * - 公告发信先入 mail_outbox，后台队列异步发，失败隔离
 */
import nodemailer from 'nodemailer';
import { db } from '../middleware/auth.js';
import { decryptSecret, hasMailSecret } from './mailCrypto.js';
import { sanitizePolicyHtml } from './policySanitize.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_ATTEMPTS = 3;

let workerStarted = false;
let processing = false;

export function isValidEmail(value) {
  return EMAIL_RE.test(String(value || '').trim());
}

function cleanHeader(value, max = 200) {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 错误文案去掉授权码等敏感片段，不把完整 SMTP 会话回给前端 */
export function safeMailError(err) {
  let msg = cleanHeader(err?.message || err || '未知错误', 300);
  msg = msg.replace(/(password|passwd|auth|pass|token|secret)\s*[=:]\s*\S+/gi, '$1=***');
  return msg;
}

export function getMailSettings() {
  const row = db.prepare(`
    SELECT id, enabled, host, port, secure, user, auth_code_enc, from_name, update_time
    FROM mail_settings WHERE id = 1
  `).get() || {
    id: 1, enabled: 0, host: '', port: 465, secure: 1, user: '',
    auth_code_enc: null, from_name: '吾家 · FamilyHub', update_time: null
  };
  const keyMissing = !hasMailSecret();
  return {
    ...row,
    auth_code_enc: undefined,
    auth_code_set: !!row.auth_code_enc,
    key_missing: keyMissing,
    configured: !!row.host && !!row.user && !!row.auth_code_enc && !keyMissing
  };
}

function buildTransport(row) {
  const authCode = decryptSecret(row.auth_code_enc);
  if (!authCode) {
    throw new Error(keyMissingMessage());
  }
  return nodemailer.createTransport({
    host: row.host,
    port: Number(row.port) || 465,
    secure: Number(row.secure) === 1,
    auth: { user: row.user, pass: authCode },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000
  });
}

function keyMissingMessage() {
  return 'MAIL_SECRET 未配置或不足 32 字节，邮件功能不可用';
}

/** 直接发一封（测试邮件用）；不检查全局开关，但检查配置完整性 */
export async function sendMailDirect({ to, subject, html, text }) {
  const row = db.prepare('SELECT * FROM mail_settings WHERE id = 1').get();
  if (!row || !row.host || !row.user || !row.auth_code_enc) {
    throw new Error('SMTP 尚未配置完整');
  }
  if (!hasMailSecret()) throw new Error(keyMissingMessage());

  const transport = buildTransport(row);
  const fromName = cleanHeader(row.from_name || '吾家 · FamilyHub', 100);
  try {
    return await transport.sendMail({
      from: `"${fromName}" <${cleanHeader(row.user, 200)}>`,
      to: cleanHeader(to, 200),
      subject: cleanHeader(subject, 200),
      html: html || undefined,
      text: text || undefined
    });
  } finally {
    transport.close();
  }
}

/**
 * 公告发布后入队：只给 status=1 且已绑定邮箱的成员。
 * 返回实际新入队条数；同一 policy_id + user_id 由唯一索引防重。
 */
export function enqueuePolicyMails(policyId, title, content) {
  const row = db.prepare('SELECT enabled, host, user, auth_code_enc FROM mail_settings WHERE id = 1').get();
  if (!row || Number(row.enabled) !== 1 || !row.host || !row.user || !row.auth_code_enc || !hasMailSecret()) {
    return 0;
  }

  const html = `<h2>${escapeHtml(title)}</h2>${sanitizePolicyHtml(content || '')}`;
  const subject = `【家庭公告】${cleanHeader(title, 160)}`;
  // email_notify=0 的成员即使绑定了邮箱也不入队（2026-11-28 个人推送开关）
  const users = db.prepare(`
    SELECT id, email FROM sys_user
    WHERE status = 1 AND email IS NOT NULL AND email != ''
      AND (email_notify IS NULL OR email_notify = 1)
  `).all();

  const ins = db.prepare(`
    INSERT OR IGNORE INTO mail_outbox (policy_id, user_id, to_email, subject, html)
    VALUES (?, ?, ?, ?, ?)
  `);
  const tx = db.transaction(() => {
    let count = 0;
    for (const u of users) {
      if (!isValidEmail(u.email)) continue;
      count += ins.run(policyId, u.id, String(u.email).trim(), subject, html).changes;
    }
    return count;
  });
  const count = tx();
  if (count > 0) setImmediate(() => { void processOutbox(); });
  return count;
}

/** 队列消费：失败只更新 outbox，不影响公告或站内消息 */
export async function processOutbox() {
  if (processing) return;
  processing = true;
  try {
    const rows = db.prepare(`
      SELECT id, to_email, subject, html, attempts
      FROM mail_outbox
      WHERE status IN ('queued', 'failed') AND attempts < ?
      ORDER BY id ASC LIMIT 20
    `).all(MAX_ATTEMPTS);

    for (const row of rows) {
      try {
        await sendMailDirect({ to: row.to_email, subject: row.subject, html: row.html });
        db.prepare(`
          UPDATE mail_outbox SET status = 'sent', sent_time = datetime('now','localtime'), error = NULL,
          attempts = attempts + 1 WHERE id = ?
        `).run(row.id);
      } catch (err) {
        const attempts = Number(row.attempts || 0) + 1;
        db.prepare(`
          UPDATE mail_outbox SET status = ?, attempts = ?, error = ?
          WHERE id = ?
        `).run(attempts >= MAX_ATTEMPTS ? 'dead' : 'failed', attempts, safeMailError(err), row.id);
      }
    }
  } finally {
    processing = false;
  }
}

/** 服务启动时挂一个低频兜底轮询；进程退出不阻塞 */
export function startMailWorker() {
  if (workerStarted) return;
  workerStarted = true;
  setImmediate(() => { void processOutbox(); });
  const timer = setInterval(() => { void processOutbox(); }, 30000);
  timer.unref();
}

/**
 * 站内信同步外部邮件（2026-11-25）
 * 管理员写站内信时，给已绑定邮箱且启用的成员同时排一封外部邮件。
 * 站内信本身照常落库；外部邮件失败只记队列，不影响站内信。
 */
export function enqueueUserMail(users, title, content) {
  const row = db.prepare('SELECT enabled, host, user, auth_code_enc FROM mail_settings WHERE id = 1').get();
  if (!row || Number(row.enabled) !== 1 || !row.host || !row.user || !row.auth_code_enc || !hasMailSecret()) {
    return 0;
  }

  const subject = `【站内信】${cleanHeader(title, 160)}`;
  const html = `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(content || '').replace(/\r?\n/g, '<br/>')}</p>`;
  const ins = db.prepare(`
    INSERT INTO mail_outbox (policy_id, user_id, to_email, subject, html)
    VALUES (NULL, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    let count = 0;
    for (const u of users) {
      if (!u?.email || !isValidEmail(u.email)) continue;
      count += ins.run(u.id, String(u.email).trim(), subject, html).changes;
    }
    return count;
  });
  const count = tx();
  if (count > 0) setImmediate(() => { void processOutbox(); });
  return count;
}
