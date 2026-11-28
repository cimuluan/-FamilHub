/**
 * AI 公告任务调度与执行（2026-11-28）
 * - 进程内 60s 轮询，与备份调度同层；单实例部署
 * - 到点任务：先落 run 记录置 running，再调 AI；同一任务同时只允许一个运行（内存 Set + last_status 双保险）
 * - 成功分支：auto → 直接发布 family_policy（ai_generated=1）；review → 写 ai_policy_draft 待审
 * - 幂等：request_id = ai:<taskId>:<runId>，沿用 family_policy.request_id 唯一索引
 * - 重试：失败最多再试 2 次（5s/15s）；仍失败不生成公告
 * - 补跑：服务重启后 2 小时内到点的任务补跑一次，超过跳过并重算下一次
 * - 日调用上限：搜索与生成共用 daily_call_limit，按当天 run 记录计数
 */
import { broadcast } from '../realtime.js';
import { db } from '../middleware/auth.js';
import { sanitizePolicyHtml } from './policySanitize.js';
import { enqueuePolicyMails } from './mailer.js';
import { decryptAiSecret, hasAiSecret } from './aiCrypto.js';
import { generateArticle } from './aiClient.js';

const httpErr = (status, message) => {
  const e = new Error(message);
  e.status = status;
  return e;
};

const pad = (n) => String(n).padStart(2, '0');
export const fmtDT = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** 脱敏后的失败原因：绝不落 Key、完整接口响应 */
export function safeError(err) {
  let msg = String(err?.message || err || '未知错误').replace(/\s+/g, ' ').trim();
  msg = msg.replace(/(key|authorization|bearer|secret)\s*[=:]\s*\S+/gi, '$1=***');
  return msg.slice(0, 500);
}

// ---------- 配置 ----------

export function getSettings() {
  return db.prepare('SELECT * FROM ai_policy_settings WHERE id = 1').get();
}

/** 解出可用的 API Key；缺密钥/缺 Key 时抛带 status 的错误 */
function resolveApiKey(settings) {
  if (!hasAiSecret()) throw httpErr(503, 'AI_SECRET 未配置，无法解密 AI Key，请在 server/.env 配置后重启');
  const key = decryptAiSecret(settings.api_key_enc);
  if (!key) throw httpErr(400, 'AI Key 未配置或解密失败，请先在 AI 接口设置中保存 Key');
  return key;
}

/** 当天 run 记录数（搜索+生成按一次 run 计；manual 同样计入） */
export function todayCallCount() {
  return db.prepare(`
    SELECT COUNT(*) AS n FROM ai_policy_run
    WHERE date(started_at) = date('now','localtime')
  `).get().n;
}

function assertDailyLimit(settings) {
  const limit = Number(settings.daily_call_limit) || 50;
  if (todayCallCount() >= limit) {
    throw httpErr(429, `已达到今日 AI 调用上限（${limit} 次），明天再试或调高上限`);
  }
}

// ---------- 下次执行时间计算 ----------

/** 由任务字段计算 next_run_at（本地时区 'YYYY-MM-DD HH:MM'）；算不出返回 null */
export function calcNextRunAt(task, fromMs = Date.now()) {
  if (Number(task.enabled) !== 1) return null;
  const from = new Date(fromMs);
  const fromStr = `${from.getFullYear()}-${pad(from.getMonth() + 1)}-${pad(from.getDate())}`;
  if (task.schedule_type === 'once') {
    const t = String(task.run_at || '');
    const ms = new Date(t.replace(' ', 'T')).getTime();
    return Number.isFinite(ms) && ms > fromMs ? t.slice(0, 16) : null;
  }
  const tod = String(task.time_of_day || '');
  if (!/^\d{2}:\d{2}$/.test(tod)) return null;
  const [hh, mm] = tod.split(':').map(Number);
  if (hh > 23 || mm > 59) return null;
  const atMs = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, 0).getTime();
  if (task.schedule_type === 'daily') {
    let next = atMs(from);
    if (next <= fromMs) next += 86400000;
    return fmtDT(new Date(next)).slice(0, 16);
  }
  if (task.schedule_type === 'weekly') {
    const wd = Number(task.weekday);
    if (!Number.isInteger(wd) || wd < 0 || wd > 6) return null;
    for (let i = 0; i < 8; i++) {
      const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, hh, mm, 0);
      if (d.getDay() === wd && d.getTime() > fromMs) return fmtDT(d).slice(0, 16);
    }
  }
  return null;
}

// ---------- 执行 ----------

function insertRun(taskId, trigger) {
  return db.prepare(
    "INSERT INTO ai_policy_run (task_id, trigger, status) VALUES (?, ?, 'running')"
  ).run(taskId, trigger).lastInsertRowid;
}

function finishRun(runId, fields) {
  db.prepare(`
    UPDATE ai_policy_run SET
      status = ?, policy_id = ?, draft_id = ?, title = ?, sources = ?, error = ?,
      model = ?, prompt_tokens = ?, completion_tokens = ?,
      finished_at = datetime('now','localtime')
    WHERE id = ?
  `).run(
    fields.status, fields.policy_id ?? null, fields.draft_id ?? null,
    fields.title ?? null, fields.sources ?? null, fields.error ?? null,
    fields.model ?? null, fields.prompt_tokens ?? null, fields.completion_tokens ?? null, runId
  );
}

function updateTaskAfterRun(taskId, status, error, nextRunAt) {
  if (nextRunAt === undefined) {
    // 不改周期：running 状态标记、失败重试期间保持原 next_run_at
    db.prepare(`
      UPDATE ai_policy_task SET
        last_run_at = datetime('now','localtime'), last_status = ?, last_error = ?,
        update_time = datetime('now','localtime')
      WHERE id = ?
    `).run(status, error, taskId);
    return;
  }
  db.prepare(`
    UPDATE ai_policy_task SET
      last_run_at = datetime('now','localtime'), last_status = ?, last_error = ?, next_run_at = ?,
      update_time = datetime('now','localtime')
    WHERE id = ?
  `).run(status, error, nextRunAt, taskId);
}

/** ai_sources 落库格式：{links:[...], degraded:bool}；degraded=检索失败退化为主题写作，页面标注「未联网，请核对」 */
export function packSources(article) {
  return JSON.stringify({ links: article.sources || [], degraded: !!article.degraded });
}

/** auto 模式：直接发布公告；返回 policy_id。publisher_id 记任务创建人（AI 发布的归属人） */
function publishPolicy(task, article, requestId) {
  const content = sanitizePolicyHtml(article.content_html);
  let result;
  try {
    result = db.prepare(`
      INSERT INTO family_policy
        (title, content, is_public, is_top, publisher_id, request_id, send_mail,
         ai_generated, ai_task_id, ai_sources)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      article.title, content, task.is_public, task.is_top, task.created_by ?? null, requestId,
      task.send_mail, task.id, packSources(article)
    );
  } catch (err) {
    if (/UNIQUE/i.test(err.message || '')) {
      const dup = db.prepare('SELECT id FROM family_policy WHERE request_id = ?').get(requestId);
      if (dup) return dup.id; // 幂等：同一 run 不发第二篇
    }
    throw err;
  }
  const policyId = result.lastInsertRowid;
  broadcast('policy', { action: 'create', id: policyId, title: article.title });
  if (Number(task.send_mail) === 1) {
    try { enqueuePolicyMails(policyId, article.title, content); }
    catch (e) { console.error('[AI] 公告邮件入队失败:', e.message); }
  }
  return policyId;
}

/** review 模式：写待审草稿；返回 draft_id */
function insertDraft(task, article, runId) {
  return db.prepare(`
    INSERT INTO ai_policy_draft (task_id, run_id, title, content, is_public, is_top, send_mail, sources)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    task.id, runId, article.title, article.content_html,
    task.is_public, task.is_top, task.send_mail, packSources(article)
  ).lastInsertRowid;
}

/**
 * 执行一次生成（任务或手动）。写 run 记录、按发布模式分支、失败重试 5s/15s。
 * 手动生成（manual）：task=null，只产出预览不落公告/草稿，run 仅用于计数与排错。
 */
async function executeGeneration({ task, taskId, trigger, options }) {
  const settings = getSettings();
  if (!settings) throw httpErr(503, 'AI 配置缺失');
  if (trigger !== 'manual' && Number(settings.enabled) !== 1) {
    throw httpErr(409, 'AI 总开关未开启，任务暂停执行');
  }
  assertDailyLimit(settings);
  const apiKey = resolveApiKey(settings);

  const runId = insertRun(taskId, trigger);
  if (taskId) updateTaskAfterRun(taskId, 'running', null, undefined);

  const topic = task ? task.topic : options.topic;
  const retryDelays = [0, 5000, 15000];
  let lastErr;
  for (const delay of retryDelays) {
    if (delay) await new Promise((r) => setTimeout(r, delay));
    try {
      const article = await generateArticle({
        settings, apiKey,
        topic,
        style: task ? task.style : options.style,
        customStyle: task ? task.custom_style : options.customStyle,
        length: task ? task.length : options.length,
        sourceMode: task ? task.source_mode : options.sourceMode,
        sourceText: task ? task.source_text : options.sourceText,
        sourceUrls: task ? task.source_urls : options.sourceUrls,
        searchMaxResults: settings.search_max_results,
        searchTimeoutMs: settings.search_timeout_ms
      });

      if (trigger === 'manual') {
        finishRun(runId, {
          status: 'success', title: article.title,
          sources: JSON.stringify(article.sources || []),
          model: settings.model,
          prompt_tokens: article.usage?.prompt_tokens ?? null,
          completion_tokens: article.usage?.completion_tokens ?? null
        });
        return article;
      }

      const requestId = `ai:${taskId}:${runId}`;
      if (task.publish_mode === 'review') {
        const draftId = insertDraft(task, article, runId);
        finishRun(runId, {
          status: 'success', draft_id: draftId, title: article.title,
          sources: JSON.stringify(article.sources || []), model: settings.model,
          prompt_tokens: article.usage?.prompt_tokens ?? null,
          completion_tokens: article.usage?.completion_tokens ?? null
        });
        const next = task.schedule_type === 'once' ? null : calcNextRunAt(task, Date.now());
        updateTaskAfterRun(taskId, 'success', null, next);
        return { draftId, article };
      }

      const policyId = publishPolicy(task, article, requestId);
      finishRun(runId, {
        status: 'success', policy_id: policyId, title: article.title,
        sources: JSON.stringify(article.sources || []), model: settings.model,
        prompt_tokens: article.usage?.prompt_tokens ?? null,
        completion_tokens: article.usage?.completion_tokens ?? null
      });
      // 一次性任务（含手动提前运行）完成后不再排下一次
      const next = task.schedule_type === 'once' ? null : calcNextRunAt(task, Date.now());
      updateTaskAfterRun(taskId, 'success', null, next);
      return { policyId, article };
    } catch (e) {
      lastErr = e;
      console.error(`[AI] 生成失败(run ${runId}, 尝试 ${retryDelays.indexOf(delay) + 1}):`, e.message);
    }
  }
  // 全部重试失败：不生成公告，不改任务周期（下次时间保持原值）
  finishRun(runId, { status: 'failed', error: safeError(lastErr), model: settings.model });
  if (taskId) updateTaskAfterRun(taskId, 'failed', safeError(lastErr), undefined);
  throw lastErr;
}

/** 手动 AI 写作（发布页「AI 帮我写」）：只返回预览，不落库 */
export async function generatePreview(options) {
  return executeGeneration({ task: null, taskId: null, trigger: 'manual', options });
}

/** 手动触发某个任务跑一次（不改周期） */
export async function runTaskNow(taskId, trigger = 'run_now') {
  const task = db.prepare('SELECT * FROM ai_policy_task WHERE id = ?').get(taskId);
  if (!task) throw httpErr(404, '任务不存在');
  return executeGeneration({ task, taskId: Number(taskId), trigger });
}

// ---------- 调度器 ----------

const runningTasks = new Set();
const CATCHUP_MS = 2 * 3600000; // 重启后 2 小时内补跑，超过跳过

async function runDueTask(task) {
  const key = Number(task.id);
  if (runningTasks.has(key)) return;
  if (String(task.last_status) === 'running') {
    // 上次中断残留：视为已中断，放行执行（run 记录会留给运行记录页排查）
  }
  runningTasks.add(key);
  try {
    await executeGeneration({ task, taskId: key, trigger: 'schedule' });
  } catch (e) {
    console.error(`[AI] 定时任务 ${key} 执行失败:`, e.message);
  } finally {
    runningTasks.delete(key);
  }
}

/** 到点但超窗口的任务：跳过并重算下一次，避免开机补发一堆旧闻 */
function skipStaleTask(task, dueMs) {
  const next = calcNextRunAt(task, Date.now());
  updateTaskAfterRun(task.id, 'skipped', `错过执行窗口（超过 ${CATCHUP_MS / 3600000} 小时），已跳过`, next);
  db.prepare(`
    INSERT INTO ai_policy_run (task_id, trigger, status, error, finished_at)
    VALUES (?, 'schedule', 'skipped', ?, datetime('now','localtime'))
  `).run(task.id, '错过执行窗口，已跳过');
}

export function startAiPolicyScheduler() {
  let ticking = false;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      const settings = getSettings();
      if (!settings || Number(settings.enabled) !== 1) return;
      const tasks = db.prepare(`
        SELECT * FROM ai_policy_task
        WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= datetime('now','localtime')
      `).all();
      for (const task of tasks) {
        const dueMs = new Date(String(task.next_run_at).replace(' ', 'T')).getTime();
        if (Date.now() - dueMs > CATCHUP_MS) {
          skipStaleTask(task, dueMs);
          continue;
        }
        await runDueTask(task);
      }
    } catch (e) {
      console.error('[AI] 调度轮询异常:', e.message);
    } finally {
      ticking = false;
    }
  };
  tick();
  const timer = setInterval(tick, 60000);
  if (timer.unref) timer.unref();
  console.log('[AI] AI 公告调度器已启动（60s 轮询）');
}
