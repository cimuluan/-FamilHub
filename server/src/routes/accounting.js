import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

// Get accounting list
router.get('/', auth(3), (req, res) => {
  const { page = 1, pageSize = 20, type, category, startDate, endDate, year, month, recorderId } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE 1=1';
  let params = [];
  if (type !== undefined && type !== '') {
    where += ' AND a.type = ?';
    params.push(Number(type));
  }
  if (category) {
    where += ' AND a.category = ?';
    params.push(category);
  }
  if (recorderId) {
    where += ' AND a.recorder_id = ?';
    params.push(Number(recorderId));
  }
  if (year) {
    where += " AND strftime('%Y', a.record_date) = ?";
    params.push(String(year));
    const m = month && String(month) !== 'all' ? String(month).padStart(2, '0') : '';
    if (m) {
      where += " AND strftime('%m', a.record_date) = ?";
      params.push(m);
    }
  }
  if (startDate) {
    where += ' AND a.record_date >= ?';
    params.push(startDate);
  }
  if (endDate) {
    where += ' AND a.record_date <= ?';
    params.push(endDate);
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM family_accounting a ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT a.*, u.username as recorder_name
    FROM family_accounting a
    LEFT JOIN sys_user u ON a.recorder_id = u.id
    ${where}
    ORDER BY a.record_date DESC, a.create_time DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  // Summary
  const summary = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 1 THEN amount ELSE 0 END), 0) as total_income,
      COALESCE(SUM(CASE WHEN type = 2 THEN amount ELSE 0 END), 0) as total_expense
    FROM family_accounting a ${where}
  `).get(...params);

  // Category breakdown
  const categoryStats = db.prepare(`
    SELECT a.category as category, a.type as type, SUM(a.amount) as total
    FROM family_accounting a ${where}
    GROUP BY a.category, a.type
    ORDER BY total DESC
  `).all(...params);

  res.json({
    code: 0,
    data: {
      list,
      total,
      page: Number(page),
      pageSize: Number(pageSize),
      summary,
      categoryStats
    }
  });
});

const SUM_SQL = `
  COALESCE(SUM(CASE WHEN type = 1 THEN amount ELSE 0 END), 0) as income,
  COALESCE(SUM(CASE WHEN type = 2 THEN amount ELSE 0 END), 0) as expense
`;

/** 按年月构造 where 片段；month 为空表示整年 */
function scopeOf(year, month) {
  if (month) {
    return {
      where: "WHERE strftime('%Y', record_date) = ? AND strftime('%m', record_date) = ?",
      params: [year, month]
    };
  }
  return {
    where: "WHERE strftime('%Y', record_date) = ?",
    params: [year]
  };
}

/** 上一个对比周期（有月→上月，无月→去年） */
function prevOf(year, month) {
  const y = Number(year);
  if (month) {
    const m = Number(month);
    return m === 1 ? { year: String(y - 1), month: '12' } : { year, month: String(m - 1).padStart(2, '0') };
  }
  return { year: String(y - 1), month: '' };
}

/**
 * 年月维度统计总览
 * year 缺省为当前年；month 为空表示「全年」视图
 */
router.get('/stats', auth(3), (req, res) => {
  const now = new Date();
  const year = req.query.year ? String(req.query.year) : String(now.getFullYear());
  const month = req.query.month && String(req.query.month) !== 'all'
    ? String(req.query.month).padStart(2, '0')
    : '';

  const cur = scopeOf(year, month);
  const scope = { year, month: month || null };

  const sumOf = (w, p) => {
    const r = db.prepare(`SELECT ${SUM_SQL} FROM family_accounting ${w}`).get(...p);
    return {
      income: Number(r.income) || 0,
      expense: Number(r.expense) || 0,
      balance: (Number(r.income) || 0) - (Number(r.expense) || 0)
    };
  };

  // 当前范围
  const summary = sumOf(cur.where, cur.params);
  const count = db.prepare(`SELECT COUNT(*) as c FROM family_accounting ${cur.where}`).get(...cur.params).c;
  summary.count = count;

  // 对比周期
  const pv = prevOf(year, month);
  const pw = scopeOf(pv.year, pv.month);
  const prev = sumOf(pw.where, pw.params);
  prev.label = month ? '较上月' : '较去年';
  prev.scope = { year: pv.year, month: pv.month || null };

  // 所选年份累计（选了月份时也有用）
  const yearScope = scopeOf(year, '');
  const yearSummary = sumOf(yearScope.where, yearScope.params);

  // 历史累计
  const allSummary = sumOf('', []);

  // 所选年 12 个月明细（补全空月）
  const monthRows = db.prepare(`
    SELECT strftime('%m', record_date) as m, ${SUM_SQL}
    FROM family_accounting WHERE strftime('%Y', record_date) = ?
    GROUP BY m
  `).all(year);
  const monthMap = {};
  monthRows.forEach((r) => { monthMap[r.m] = r; });
  const months = [];
  for (let i = 1; i <= 12; i++) {
    const key = String(i).padStart(2, '0');
    const r = monthMap[key];
    const income = r ? Number(r.income) || 0 : 0;
    const expense = r ? Number(r.expense) || 0 : 0;
    months.push({ month: key, label: `${i}月`, income, expense, balance: income - expense, active: key === month });
  }

  // 所有年份（倒序）
  const yearRows = db.prepare(`
    SELECT strftime('%Y', record_date) as y, ${SUM_SQL}, COUNT(*) as count
    FROM family_accounting GROUP BY y ORDER BY y DESC
  `).all();
  const years = yearRows.map((r) => {
    const income = Number(r.income) || 0;
    const expense = Number(r.expense) || 0;
    return { year: r.y, income, expense, balance: income - expense, count: r.count, active: r.y === year };
  });

  // 当前范围分类统计
  const categories = db.prepare(`
    SELECT category, type, SUM(amount) as total, COUNT(*) as count
    FROM family_accounting ${cur.where}
    GROUP BY category, type ORDER BY total DESC
  `).all(...cur.params).map((r) => ({
    category: r.category, type: r.type, total: Number(r.total) || 0, count: r.count
  }));

  // 选了月份时给出每日走势，便于看支出分布
  const daily = month ? db.prepare(`
    SELECT record_date as day, ${SUM_SQL}
    FROM family_accounting ${cur.where}
    GROUP BY day ORDER BY day
  `).all(...cur.params).map((r) => ({
    day: r.day,
    income: Number(r.income) || 0,
    expense: Number(r.expense) || 0
  })) : [];

  // 按记录人统计（同时作为筛选下拉的数据源）
  const recorders = db.prepare(`
    SELECT a.recorder_id as id, u.username as name, ${SUM_SQL}, COUNT(*) as count
    FROM family_accounting a LEFT JOIN sys_user u ON a.recorder_id = u.id
    ${cur.where}
    GROUP BY a.recorder_id ORDER BY (COALESCE(SUM(CASE WHEN a.type = 1 THEN a.amount ELSE 0 END),0) + COALESCE(SUM(CASE WHEN a.type = 2 THEN a.amount ELSE 0 END),0)) DESC
  `).all(...cur.params).map((r) => {
    const income = Number(r.income) || 0;
    const expense = Number(r.expense) || 0;
    return { id: r.id, name: r.name || '未知', income, expense, balance: income - expense, count: r.count };
  });

  res.json({
    code: 0,
    data: { scope, summary, prev, yearSummary, allSummary, months, years, categories, daily, recorders }
  });
});

/** 导出 CSV（按当前年月范围，month=all 表示整年） */
router.get('/export', auth(3), (req, res) => {
  const now = new Date();
  const year = req.query.year ? String(req.query.year) : String(now.getFullYear());
  const rawMonth = req.query.month ? String(req.query.month) : '';
  const month = rawMonth && rawMonth !== 'all' ? rawMonth.padStart(2, '0') : '';
  const { type, category, recorderId } = req.query;

  let where = "WHERE strftime('%Y', record_date) = ?";
  const params = [year];
  if (month) {
    where += " AND strftime('%m', record_date) = ?";
    params.push(month);
  }
  if (type) { where += ' AND a.type = ?'; params.push(Number(type)); }
  if (category) { where += ' AND a.category = ?'; params.push(category); }
  if (recorderId) { where += ' AND a.recorder_id = ?'; params.push(Number(recorderId)); }

  const rows = db.prepare(`
    SELECT a.record_date, a.type, a.category, a.amount, a.remark, u.username as recorder_name
    FROM family_accounting a LEFT JOIN sys_user u ON a.recorder_id = u.id
    ${where}
    ORDER BY a.record_date DESC, a.id DESC
  `).all(...params);

  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    // CSV 公式注入：字符串字段以 = + - @ 开头时前置单引号，强制按文本处理。
    // 金额是独立数字列、不经过此函数，负数金额保持原样，不被误转成文本。
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [['日期', '类型', '分类', '金额', '备注', '记录人'].join(',')];
  rows.forEach((r) => {
    lines.push([r.record_date, r.type === 1 ? '收入' : '支出', esc(r.category), r.amount, esc(r.remark), esc(r.recorder_name)].join(','));
  });

  const filename = `${year}${month ? month : ''}-记账明细.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  // 同时给 ASCII 回退文件名，省得老客户端只认 filename 而读不懂 filename*
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="accounting-${year}${month || ''}.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
  // BOM：保证 Excel 打开中文不乱码
  res.send('\uFEFF' + lines.join('\r\n'));
});

// Children can see public summary
router.get('/summary', auth(2), (req, res) => {
  const { month, year } = req.query;
  let where = 'WHERE 1=1';
  let params = [];
  if (year && month) {
    where += " AND strftime('%Y', record_date) = ? AND strftime('%m', record_date) = ?";
    params.push(String(year), String(month).padStart(2, '0'));
  }

  const summary = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN type = 1 THEN amount ELSE 0 END), 0) as total_income,
      COALESCE(SUM(CASE WHEN type = 2 THEN amount ELSE 0 END), 0) as total_expense
    FROM family_accounting ${where}
  `).get(...params);

  const categoryStats = db.prepare(`
    SELECT category, type, SUM(amount) as total
    FROM family_accounting ${where}
    GROUP BY category, type
    ORDER BY total DESC
  `).all(...params);

  res.json({ code: 0, data: { summary, categoryStats } });
});

// Add record (role >= 3)
router.post('/', auth(3), (req, res) => {
  const { type, category, amount, remark, record_date } = req.body;
  if (!type || !category || !amount || !record_date) {
    return res.status(400).json({ code: 400, message: '请填写完整信息' });
  }

  const typeNum = Number(type);
  const amountNum = Number(amount);
  if (![1, 2].includes(typeNum)) {
    return res.status(400).json({ code: 400, message: '收支类型非法' });
  }
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return res.status(400).json({ code: 400, message: '金额非法' });
  }

  const result = db.prepare(`
    INSERT INTO family_accounting (type, category, amount, remark, record_date, recorder_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(typeNum, category, amountNum, remark || '', record_date, req.user.id);

  broadcast('accounting', { action: 'create' });
  res.json({ code: 0, message: '记账成功', data: { id: result.lastInsertRowid } });
});

// Update record (role >= 3)
router.put('/:id', auth(3), (req, res) => {
  const { type, category, amount, remark, record_date } = req.body;
  const record = db.prepare('SELECT * FROM family_accounting WHERE id = ?').get(req.params.id);
  if (!record) {
    return res.status(404).json({ code: 404, message: '记录不存在' });
  }
  db.prepare(`
    UPDATE family_accounting SET type = ?, category = ?, amount = ?, remark = ?, record_date = ?
    WHERE id = ?
  `).run(
    type || record.type,
    category || record.category,
    amount || record.amount,
    remark !== undefined ? remark : record.remark,
    record_date || record.record_date,
    req.params.id
  );
  broadcast('accounting', { action: 'update' });
  res.json({ code: 0, message: '更新成功' });
});

// Delete record (role >= 3)
router.delete('/:id', auth(3), (req, res) => {
  db.prepare('DELETE FROM family_accounting WHERE id = ?').run(req.params.id);
  broadcast('accounting', { action: 'delete' });
  res.json({ code: 0, message: '删除成功' });
});

export default router;
