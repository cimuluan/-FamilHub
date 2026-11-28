import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** 'HH:mm' → 当日分钟数 */
function hmToMin(hm) {
  if (!hm || !/^\d{1,2}:\d{2}$/.test(String(hm))) return null;
  const [h, m] = String(hm).split(':').map(Number);
  if (h > 23 || m > 59) return null;
  return h * 60 + m;
}

/**
 * 工时自动结算
 * 规则：
 * - 实际出工 = clock_out - clock_in - break_minutes（下班早于上班视为跨夜班）
 * - 每天前 shift_hours 小时算「正常工时」，按正常时薪
 * - 超出 shift_hours 的部分全算「加班工时」，按加班时薪
 */
export function settleWork({ clock_in, clock_out, break_minutes = 0, shift_hours = 8, normal_rate, overtime_rate }) {
  const start = hmToMin(clock_in);
  const end = hmToMin(clock_out);
  if (start === null || end === null) {
    return { normal_hours: 0, overtime_hours: 0, normal_pay: 0, overtime_pay: 0, total_pay: 0, valid: false };
  }
  let endAdj = end <= start ? end + 1440 : end; // 跨夜
  const brk = Math.max(0, Number(break_minutes) || 0);
  const totalMin = Math.max(0, endAdj - start - brk);

  const shiftMin = Math.max(0, (Number(shift_hours) || 0) * 60);
  const normalMin = Math.min(totalMin, shiftMin);
  const otMin = Math.max(0, totalMin - normalMin);

  const normal_hours = round2(normalMin / 60);
  const overtime_hours = round2(otMin / 60);
  const normal_pay = round2(normal_hours * (Number(normal_rate) || 0));
  const overtime_pay = round2(overtime_hours * (Number(overtime_rate) || 0));
  const total_pay = round2(normal_pay + overtime_pay);
  return { normal_hours, overtime_hours, normal_pay, overtime_pay, total_pay, valid: true };
}

const getSetting = (userId) => {
  let s = db.prepare('SELECT * FROM work_setting WHERE user_id = ?').get(userId);
  if (!s) {
    db.prepare('INSERT INTO work_setting (user_id) VALUES (?)').run(userId);
    s = db.prepare('SELECT * FROM work_setting WHERE user_id = ?').get(userId);
  }
  return s;
};

// ---- 我的计工配置 ----
router.get('/setting', auth(1), (req, res) => {
  res.json({ code: 0, data: getSetting(req.user.id) });
});

router.put('/setting', auth(1), (req, res) => {
  const { shift_hours, normal_rate, overtime_rate, break_minutes } = req.body;
  const cur = getSetting(req.user.id);
  const hours = shift_hours === undefined ? Number(cur.shift_hours) : Number(shift_hours);
  if (!Number.isFinite(hours) || hours < 1 || hours > 24) {
    return res.status(400).json({ code: 400, message: '上班时长需在 1 ~ 24 小时之间' });
  }
  db.prepare(`
    UPDATE work_setting SET
      shift_hours = ?, normal_rate = ?, overtime_rate = ?, break_minutes = ?,
      update_time = datetime('now','localtime')
    WHERE user_id = ?
  `).run(
    Math.round(hours * 2) / 2, // 半小时粒度
    Math.max(0, Number(normal_rate) || 0),
    Math.max(0, Number(overtime_rate) || 0),
    Math.max(0, Math.round(Number(break_minutes) || 0)),
    req.user.id
  );
  res.json({ code: 0, message: '保存成功', data: getSetting(req.user.id) });
});

// ---- 记录列表（按月） + 汇总 ----
router.get('/', auth(1), (req, res) => {
  const now = new Date();
  const year = String(req.query.year || now.getFullYear());
  const month = String(req.query.month || '').padStart(2, '0');

  const list = db.prepare(`
    SELECT * FROM work_log
    WHERE user_id = ? AND strftime('%Y', work_date) = ? AND strftime('%m', work_date) = ?
    ORDER BY work_date DESC
  `).all(req.user.id, year, month);

  const summary = db.prepare(`
    SELECT
      COUNT(*) as work_days,
      COALESCE(SUM(normal_hours), 0) as normal_hours,
      COALESCE(SUM(overtime_hours), 0) as overtime_hours,
      COALESCE(SUM(normal_pay), 0) as normal_pay,
      COALESCE(SUM(overtime_pay), 0) as overtime_pay,
      COALESCE(SUM(total_pay), 0) as total_pay
    FROM work_log
    WHERE user_id = ? AND strftime('%Y', work_date) = ? AND strftime('%m', work_date) = ?
  `).get(req.user.id, year, month);
  ['normal_hours', 'overtime_hours', 'normal_pay', 'overtime_pay', 'total_pay'].forEach((k) => {
    summary[k] = round2(summary[k]);
  });

  // 全年 12 个月走势（用于年视图/图表）
  const monthRows = db.prepare(`
    SELECT strftime('%m', work_date) as m,
      COUNT(*) as work_days,
      COALESCE(SUM(total_pay), 0) as total_pay,
      COALESCE(SUM(normal_hours), 0) as normal_hours,
      COALESCE(SUM(overtime_hours), 0) as overtime_hours
    FROM work_log WHERE user_id = ? AND strftime('%Y', work_date) = ?
    GROUP BY m
  `).all(req.user.id, year);
  const months = [];
  for (let i = 1; i <= 12; i++) {
    const key = String(i).padStart(2, '0');
    const r = monthRows.find((x) => x.m === key);
    months.push({
      month: key, label: `${i}月`,
      work_days: r ? r.work_days : 0,
      total_pay: r ? round2(r.total_pay) : 0,
      normal_hours: r ? round2(r.normal_hours) : 0,
      overtime_hours: r ? round2(r.overtime_hours) : 0
    });
  }

  const setting = getSetting(req.user.id);
  // 最近一笔记录（跨月份）：记新一笔时用来预填上下班时间
  const last = db.prepare(`
    SELECT * FROM work_log WHERE user_id = ?
    ORDER BY work_date DESC, id DESC LIMIT 1
  `).get(req.user.id) || null;
  res.json({ code: 0, data: { list, summary, months, setting, last } });
});

// ---- 新增 / 更新某天记录（按 work_date 幂等） ----
function saveLog(req, res, existing) {
  const { work_date, clock_in, clock_out, break_minutes, is_manual, manual_pay, note } = req.body;
  if (!work_date || !/^\d{4}-\d{2}-\d{2}$/.test(work_date)) {
    return res.status(400).json({ code: 400, message: '日期格式不正确' });
  }
  if (clock_in && hmToMin(clock_in) === null) return res.status(400).json({ code: 400, message: '上班时间格式不正确' });
  if (clock_out && hmToMin(clock_out) === null) return res.status(400).json({ code: 400, message: '下班时间格式不正确' });

  const setting = getSetting(req.user.id);
  const settled = settleWork({
    clock_in: clock_in || existing?.clock_in,
    clock_out: clock_out || existing?.clock_out,
    break_minutes: break_minutes !== undefined ? break_minutes : (existing?.break_minutes ?? setting.break_minutes),
    shift_hours: setting.shift_hours,
    normal_rate: setting.normal_rate,
    overtime_rate: setting.overtime_rate
  });
  if (!settled.valid) return res.status(400).json({ code: 400, message: '请填写上班和下班时间' });

  const manual = is_manual ? 1 : 0;
  const pay = manual ? round2(manual_pay) : settled.total_pay;

  if (existing) {
    // 日期允许改，但不能撞上已有记录的那一天
    const newDate = work_date;
    if (newDate !== existing.work_date) {
      const clash = db.prepare('SELECT id FROM work_log WHERE user_id = ? AND work_date = ? AND id != ?')
        .get(req.user.id, newDate, existing.id);
      if (clash) return res.status(409).json({ code: 409, message: `${newDate} 已经有记录了` });
    }
    db.prepare(`
      UPDATE work_log SET work_date = ?, clock_in = ?, clock_out = ?, break_minutes = ?,
        normal_hours = ?, overtime_hours = ?, normal_pay = ?, overtime_pay = ?, total_pay = ?,
        is_manual = ?, manual_pay = ?, note = ?, update_time = datetime('now','localtime')
      WHERE id = ? AND user_id = ?
    `).run(
      newDate,
      clock_in ?? existing.clock_in,
      clock_out ?? existing.clock_out,
      break_minutes !== undefined ? Math.max(0, Math.round(Number(break_minutes) || 0)) : existing.break_minutes,
      settled.normal_hours, settled.overtime_hours, settled.normal_pay, settled.overtime_pay,
      pay, manual, manual ? pay : null,
      note !== undefined ? (note || '') : existing.note,
      existing.id, req.user.id
    );
  } else {
    db.prepare(`
      INSERT INTO work_log (user_id, work_date, clock_in, clock_out, break_minutes,
        normal_hours, overtime_hours, normal_pay, overtime_pay, total_pay, is_manual, manual_pay, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      req.user.id, work_date, clock_in || null, clock_out || null,
      Math.max(0, Math.round(Number(break_minutes) || 0)),
      settled.normal_hours, settled.overtime_hours, settled.normal_pay, settled.overtime_pay,
      pay, manual, manual ? pay : null, note || ''
    );
  }
  broadcast('worklog', { action: existing ? 'update' : 'create', user_id: req.user.id });
  res.json({ code: 0, message: existing ? '更新成功' : '记录成功', data: { settled, total_pay: pay } });
}

router.post('/', auth(1), (req, res) => {
  const existing = db.prepare('SELECT * FROM work_log WHERE user_id = ? AND work_date = ?')
    .get(req.user.id, req.body.work_date);
  if (existing) return res.status(409).json({ code: 409, message: '这一天已经有记录了，请直接编辑' });
  saveLog(req, res, null);
});

router.put('/:id', auth(1), (req, res) => {
  const existing = db.prepare('SELECT * FROM work_log WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user.id);
  if (!existing) return res.status(404).json({ code: 404, message: '记录不存在' });
  saveLog(req, res, existing);
});

router.delete('/:id', auth(1), (req, res) => {
  const r = db.prepare('DELETE FROM work_log WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (!r.changes) return res.status(404).json({ code: 404, message: '记录不存在' });
  broadcast('worklog', { action: 'delete', user_id: req.user.id });
  res.json({ code: 0, message: '删除成功' });
});

export default router;
