/**
 * AI 自动发公告路由（2026-11-28）
 * 全组严格超管 auth(4)（服务器管理员第二身份不可进）；仅人工生成 /generate 用 auth(3)。
 * 挂载：app.use('/api/ai/policy', aiPolicyRoutes)
 * Key 只存密文：GET /settings 只返回 api_key_set；PUT /settings 空 Key 表示保留原值。
 */
import express from 'express';
import { auth, db } from '../middleware/auth.js';
import { hasAiSecret } from '../utils/aiCrypto.js';
import { getSettings, calcNextRunAt, runTaskNow, generatePreview, safeError, todayCallCount } from '../utils/aiPolicy.js';
import { encryptAiSecret, decryptAiSecret } from '../utils/aiCrypto.js';
import { testConnection, isValidBaseUrl } from '../utils/aiClient.js';
import { sanitizePolicyHtml } from '../utils/policySanitize.js';
import { broadcast } from '../realtime.js';
import { enqueuePolicyMails } from '../utils/mailer.js';

const router = express.Router();
const PROVIDERS = ['doubao', 'xiaomi', 'deepseek'];
const SOURCE_MODES = ['auto', 'topic', 'manual', 'url'];
const SCHEDULE_TYPES = ['once', 'daily', 'weekly'];
const PUBLISH_MODES = ['auto', 'review'];
const LENGTHS = ['short', 'medium', 'long'];

const httpErr = (status, message) => {
  const e = new Error(message);
  e.status = status;
  return e;
};
const fail = (res, e) => res.status(e.status || 500).json({ code: e.status || 500, message: e.message || '服务器内部错误' });

const clamp = (v, min, max, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

function validDateTime(s) {
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(String(s || ''));
}

// ---------- AI 接口设置 ----------

router.get('/settings', auth(4), (req, res) => {
  const s = getSettings();
  res.json({
    code: 0,
    data: {
      ...s,
      api_key_enc: undefined,
      api_key_set: !!s?.api_key_enc,
      ai_secret_missing: !hasAiSecret(),
      today_calls: todayCallCount()
    }
  });
});

router.put('/settings', auth(4), (req, res) => {
  try {
    const b = req.body || {};
    const provider = String(b.provider || 'doubao');
    if (!PROVIDERS.includes(provider)) throw httpErr(400, '供应商只支持 doubao/xiaomi/deepseek');
    const baseUrl = String(b.base_url || '').trim().slice(0, 300);
    if (baseUrl && !isValidBaseUrl(baseUrl)) throw httpErr(400, 'Base URL 不合法：需为公网 https，或本地回环 http（仅 127.0.0.1/[::1]，localhost 请改写为 127.0.0.1）');
    const model = String(b.model || '').trim().slice(0, 100);

    // Key：空 = 保留原值；AI_SECRET 缺失时不允许写入明文 Key
    let keyEnc;
    const apiKey = String(b.api_key || '').trim();
    if (apiKey) {
      if (!hasAiSecret()) throw httpErr(503, 'AI_SECRET 未配置（需在 server/.env 写入至少 32 字节随机值并重启），无法保存 Key');
      keyEnc = encryptAiSecret(apiKey);
      if (!keyEnc) throw httpErr(503, 'AI Key 加密失败');
    } else {
      keyEnc = getSettings()?.api_key_enc ?? null;
    }

    db.prepare(`
      UPDATE ai_policy_settings SET
        enabled = ?, provider = ?, base_url = ?, model = ?, api_key_enc = ?,
        temperature = ?, max_tokens = ?, timeout_ms = ?, daily_call_limit = ?,
        search_max_results = ?, search_timeout_ms = ?,
        default_is_public = ?, default_send_mail = ?, default_publish_mode = ?,
        updated_by = ?, update_time = datetime('now','localtime')
      WHERE id = 1
    `).run(
      Number(b.enabled) === 1 ? 1 : 0, provider, baseUrl, model, keyEnc,
      clamp(b.temperature, 0, 1.5, 0.7),
      Math.round(clamp(b.max_tokens, 256, 4096, 1200)),
      Math.round(clamp(b.timeout_ms, 10000, 120000, 60000)),
      Math.round(clamp(b.daily_call_limit, 1, 1000, 50)),
      Math.round(clamp(b.search_max_results, 1, 8, 5)),
      Math.round(clamp(b.search_timeout_ms, 3000, 60000, 15000)),
      Number(b.default_is_public) === 1 ? 1 : 0,
      Number(b.default_send_mail) === 1 ? 1 : 0,
      PUBLISH_MODES.includes(b.default_publish_mode) ? b.default_publish_mode : 'auto',
      req.user.id
    );
    res.json({ code: 0, message: 'AI 设置已保存' });
  } catch (e) { fail(res, e); }
});

router.post('/settings/test', auth(4), async (req, res) => {
  try {
    const saved = getSettings();
    if (!saved) throw httpErr(503, 'AI 配置缺失');
    // 测试可用请求体里的临时 Key（还没保存的场景），否则用已保存 Key
    const tmpKey = String(req.body?.api_key || '').trim();
    const apiKey = tmpKey || decryptAiSecret(saved.api_key_enc);
    if (!apiKey) throw httpErr(400, 'AI Key 未配置，请先填写并保存');
    const settings = {
      base_url: String(req.body?.base_url || saved.base_url),
      model: String(req.body?.model || saved.model),
      timeout_ms: clamp(req.body?.timeout_ms, 10000, 120000, saved.timeout_ms)
    };
    const r = await testConnection({ settings, apiKey });
    res.json({ code: 0, message: r.ok ? '连接成功' : '接口响应异常', data: r });
  } catch (e) { fail(res, e); }
});

// ---------- 总览 ----------

router.get('/overview', auth(4), (req, res) => {
  const s = getSettings();
  const nextTask = db.prepare(`
    SELECT id, name, next_run_at, publish_mode FROM ai_policy_task
    WHERE enabled = 1 AND next_run_at IS NOT NULL
    ORDER BY next_run_at ASC LIMIT 1
  `).get();
  const pending = db.prepare("SELECT COUNT(*) AS n FROM ai_policy_draft WHERE status = 'pending'").get().n;
  res.json({
    code: 0,
    data: {
      enabled: Number(s?.enabled) === 1,
      provider: s?.provider || 'doubao',
      model: s?.model || '',
      api_key_set: !!s?.api_key_enc,
      ai_secret_missing: !hasAiSecret(),
      today_calls: todayCallCount(),
      daily_call_limit: Number(s?.daily_call_limit) || 50,
      next_task: nextTask || null,
      pending_drafts: pending,
      task_count: db.prepare('SELECT COUNT(*) AS n FROM ai_policy_task').get().n
    }
  });
});

// ---------- 任务 ----------

/** 任务入参校验 + 归一；非法抛 400 */
function normalizeTaskPayload(b) {
  const name = String(b.name || '').trim().slice(0, 100);
  if (!name) throw httpErr(400, '请填写任务名称');
  const topic = String(b.topic || '').trim().slice(0, 2000);
  if (!topic) throw httpErr(400, '请填写主题提示词');

  const schedule_type = String(b.schedule_type || 'daily');
  if (!SCHEDULE_TYPES.includes(schedule_type)) throw httpErr(400, '频率只支持 once/daily/weekly');
  let run_at = null, time_of_day = null, weekday = null;
  if (schedule_type === 'once') {
    run_at = String(b.run_at || '').trim().slice(0, 19);
    if (!validDateTime(run_at)) throw httpErr(400, '一次性任务请选择合法的执行时间');
    run_at = run_at.slice(0, 16);
  } else {
    time_of_day = String(b.time_of_day || '').trim();
    if (!/^\d{2}:\d{2}$/.test(time_of_day)) throw httpErr(400, '请选择执行时刻（HH:MM）');
    const [hh, mm] = time_of_day.split(':').map(Number);
    if (hh > 23 || mm > 59) throw httpErr(400, '执行时刻非法（小时 0-23，分钟 0-59）');
    if (schedule_type === 'weekly') {
      weekday = Number(b.weekday);
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw httpErr(400, '每周任务请选择星期几');
    }
  }

  const source_mode = SOURCE_MODES.includes(b.source_mode) ? b.source_mode : 'auto';
  let source_urls = null;
  if (source_mode === 'url') {
    const raw = Array.isArray(b.source_urls) ? b.source_urls : [];
    const urls = raw.map((u) => String(u).trim()).filter((u) => /^https?:\/\//i.test(u)).slice(0, 3);
    if (!urls.length) throw httpErr(400, '指定 URL 模式请提供至少 1 个 http/https 地址（最多 3 个）');
    source_urls = JSON.stringify(urls);
  }
  const source_text = String(b.source_text || '').slice(0, 10000) || null;
  if (source_mode === 'manual' && !source_text) throw httpErr(400, '人工素材模式请填写素材内容');

  return {
    name, topic, enabled: Number(b.enabled) === 1 ? 1 : 0,
    style: String(b.style || '资讯简报').trim().slice(0, 50) || '资讯简报',
    custom_style: String(b.custom_style || '').trim().slice(0, 1000) || null,
    length: LENGTHS.includes(b.length) ? b.length : 'medium',
    source_mode, source_text, source_urls,
    is_public: Number(b.is_public) === 1 ? 1 : 0,
    is_top: Number(b.is_top) === 1 ? 1 : 0,
    send_mail: Number(b.send_mail) === 1 ? 1 : 0,
    publish_mode: PUBLISH_MODES.includes(b.publish_mode) ? b.publish_mode : 'auto',
    schedule_type, run_at, time_of_day, weekday
  };
}

router.get('/tasks', auth(4), (req, res) => {
  const list = db.prepare('SELECT * FROM ai_policy_task ORDER BY id DESC').all();
  res.json({ code: 0, data: { list } });
});

router.post('/tasks', auth(4), (req, res) => {
  try {
    const t = normalizeTaskPayload(req.body);
    const next = calcNextRunAt({ ...t, enabled: 1 });
    const r = db.prepare(`
      INSERT INTO ai_policy_task
        (name, enabled, topic, style, custom_style, length, source_mode, source_text, source_urls,
         is_public, is_top, send_mail, publish_mode, schedule_type, run_at, time_of_day, weekday,
         next_run_at, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      t.name, t.enabled, t.topic, t.style, t.custom_style, t.length, t.source_mode, t.source_text, t.source_urls,
      t.is_public, t.is_top, t.send_mail, t.publish_mode, t.schedule_type, t.run_at, t.time_of_day, t.weekday,
      t.enabled ? next : null, req.user.id
    );
    res.json({ code: 0, message: '任务已创建', data: { id: r.lastInsertRowid, next_run_at: t.enabled ? next : null } });
  } catch (e) { fail(res, e); }
});

router.put('/tasks/:id', auth(4), (req, res) => {
  try {
    const task = db.prepare('SELECT * FROM ai_policy_task WHERE id = ?').get(req.params.id);
    if (!task) throw httpErr(404, '任务不存在');
    const t = normalizeTaskPayload(req.body);
    const next = t.enabled ? calcNextRunAt({ ...t, enabled: 1 }) : null;
    db.prepare(`
      UPDATE ai_policy_task SET
        name = ?, enabled = ?, topic = ?, style = ?, custom_style = ?, length = ?,
        source_mode = ?, source_text = ?, source_urls = ?,
        is_public = ?, is_top = ?, send_mail = ?, publish_mode = ?,
        schedule_type = ?, run_at = ?, time_of_day = ?, weekday = ?, next_run_at = ?,
        update_time = datetime('now','localtime')
      WHERE id = ?
    `).run(
      t.name, t.enabled, t.topic, t.style, t.custom_style, t.length,
      t.source_mode, t.source_text, t.source_urls,
      t.is_public, t.is_top, t.send_mail, t.publish_mode,
      t.schedule_type, t.run_at, t.time_of_day, t.weekday, next,
      req.params.id
    );
    res.json({ code: 0, message: t.enabled ? '任务已保存' : '任务已暂停', data: { next_run_at: next } });
  } catch (e) { fail(res, e); }
});

router.delete('/tasks/:id', auth(4), (req, res) => {
  const r = db.prepare('DELETE FROM ai_policy_task WHERE id = ?').run(req.params.id);
  if (r.changes === 0) return res.status(404).json({ code: 404, message: '任务不存在' });
  res.json({ code: 0, message: '任务已删除（运行记录保留）' });
});

router.post('/tasks/:id/run', auth(4), async (req, res) => {
  try {
    const r = await runTaskNow(Number(req.params.id), 'run_now');
    res.json({
      code: 0,
      message: r.policyId ? '已发布' : r.draftId ? '草稿已生成，待审核' : '生成完成',
      data: { policy_id: r.policyId ?? null, draft_id: r.draftId ?? null, title: r.article?.title, degraded: r.article?.degraded }
    });
  } catch (e) { fail(res, e); }
});

// ---------- 运行记录 ----------

router.get('/runs', auth(4), (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
  const where = ['WHERE 1=1'];
  const params = [];
  if (req.query.task_id) { where.push('AND task_id = ?'); params.push(Number(req.query.task_id)); }
  if (req.query.status) { where.push('AND status = ?'); params.push(String(req.query.status)); }
  const whereSql = where.join(' ');
  const total = db.prepare(`SELECT COUNT(*) AS n FROM ai_policy_run ${whereSql}`).get(...params).n;
  const list = db.prepare(`
    SELECT r.*, t.name AS task_name
    FROM ai_policy_run r LEFT JOIN ai_policy_task t ON r.task_id = t.id
    ${whereSql} ORDER BY r.id DESC LIMIT ? OFFSET ?
  `).all(...params, pageSize, (page - 1) * pageSize);
  res.json({ code: 0, data: { list, total, page, pageSize } });
});

// ---------- 待审核草稿 ----------

router.get('/drafts', auth(4), (req, res) => {
  const status = ['pending', 'approved', 'rejected'].includes(String(req.query.status)) ? String(req.query.status) : 'pending';
  const list = db.prepare(`
    SELECT d.*, t.name AS task_name
    FROM ai_policy_draft d LEFT JOIN ai_policy_task t ON d.task_id = t.id
    WHERE d.status = ? ORDER BY d.id DESC
  `).all(status);
  res.json({ code: 0, data: { list } });
});

// 审核通过并发布（幂等键 ai:draft:<id> 防双击发两篇）
router.post('/drafts/:id/approve', auth(4), (req, res) => {
  try {
    const draft = db.prepare("SELECT * FROM ai_policy_draft WHERE id = ? AND status = 'pending'").get(req.params.id);
    if (!draft) throw httpErr(404, '草稿不存在或已处理');
    const b = req.body || {};
    const title = String(b.title || draft.title).trim().slice(0, 200) || draft.title;
    const content = sanitizePolicyHtml(b.content || draft.content);
    const isPublic = b.is_public !== undefined ? (Number(b.is_public) === 1 ? 1 : 0) : draft.is_public;
    const isTop = b.is_top !== undefined ? (Number(b.is_top) === 1 ? 1 : 0) : draft.is_top;
    const sendMail = b.send_mail !== undefined ? (Number(b.send_mail) === 1 ? 1 : 0) : draft.send_mail;

    let policyId;
    try {
      const r = db.prepare(`
        INSERT INTO family_policy
          (title, content, is_public, is_top, publisher_id, request_id, send_mail,
           ai_generated, ai_task_id, ai_sources)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(title, content, isPublic, isTop, req.user.id, `ai:draft:${draft.id}`, sendMail,
        draft.task_id, draft.sources);
      policyId = r.lastInsertRowid;
    } catch (err) {
      if (/UNIQUE/i.test(err.message || '')) {
        const dup = db.prepare('SELECT id FROM family_policy WHERE request_id = ?').get(`ai:draft:${draft.id}`);
        if (dup) {
          db.prepare("UPDATE ai_policy_draft SET status = 'approved', reviewed_by = ?, review_time = datetime('now','localtime') WHERE id = ?")
            .run(req.user.id, draft.id);
          return res.json({ code: 0, message: '草稿已发布过，未重复发送', data: { policy_id: dup.id } });
        }
      }
      throw err;
    }

    db.prepare("UPDATE ai_policy_draft SET status = 'approved', reviewed_by = ?, review_time = datetime('now','localtime'), is_public = ?, is_top = ?, send_mail = ? WHERE id = ?")
      .run(req.user.id, isPublic, isTop, sendMail, draft.id);

    broadcast('policy', { action: 'create', id: policyId, title });
    if (sendMail === 1) {
      try { enqueuePolicyMails(policyId, title, content); }
      catch (e) { console.error('[AI] 草稿邮件入队失败:', e.message); }
    }
    res.json({ code: 0, message: '已审核通过并发布', data: { policy_id: policyId } });
  } catch (e) { fail(res, e); }
});

router.post('/drafts/:id/reject', auth(4), (req, res) => {
  const draft = db.prepare("SELECT * FROM ai_policy_draft WHERE id = ? AND status = 'pending'").get(req.params.id);
  if (!draft) return res.status(404).json({ code: 404, message: '草稿不存在或已处理' });
  db.prepare("UPDATE ai_policy_draft SET status = 'rejected', reviewed_by = ?, review_time = datetime('now','localtime') WHERE id = ?")
    .run(req.user.id, draft.id);
  res.json({ code: 0, message: '草稿已拒绝' });
});

// ---------- 人工 AI 写作（发布页「AI 帮我写」，auth(3)，只返回预览不落库） ----------

router.post('/generate', auth(3), async (req, res) => {
  try {
    const b = req.body || {};
    const topic = String(b.topic || '').trim().slice(0, 2000);
    if (!topic) throw httpErr(400, '请填写主题');
    const article = await generatePreview({
      topic,
      style: String(b.style || '资讯简报').trim().slice(0, 50) || '资讯简报',
      customStyle: String(b.custom_style || '').trim().slice(0, 1000),
      length: LENGTHS.includes(b.length) ? b.length : 'medium',
      sourceMode: SOURCE_MODES.includes(b.source_mode) ? b.source_mode : 'auto',
      sourceText: String(b.source_text || '').slice(0, 10000),
      sourceUrls: Array.isArray(b.source_urls) ? b.source_urls : []
    });
    res.json({ code: 0, data: article });
  } catch (e) { fail(res, e); }
});

export default router;
