import express from 'express';
import { db, auth } from '../middleware/auth.js';

const router = express.Router();

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const str = (v, max = 50) => String(v ?? '').trim().slice(0, max);

/** 方案 + 分配项 拼装，附带已分配/剩余 */
function buildPlan(plan) {
  const items = db.prepare(
    'SELECT id, name, amount, sort_order, location FROM budget_item WHERE plan_id = ? ORDER BY sort_order, id'
  ).all(plan.id).map((it) => ({ ...it, amount: num(it.amount), location: it.location || '' }));

  const allocated = items.reduce((acc, it) => acc + it.amount, 0);
  const total = num(plan.total_amount);
  return {
    ...plan,
    total_amount: total,
    items,
    allocated,
    remaining: total - allocated,
    item_count: items.length
  };
}

/** 取属于当前用户的方案，不是自己的一律当不存在 */
function ownPlan(id, userId) {
  return db.prepare('SELECT * FROM budget_plan WHERE id = ? AND user_id = ?').get(id, userId);
}

// 我的分配方案列表
router.get('/plans', auth(3), (req, res) => {
  const rows = db.prepare(
    'SELECT * FROM budget_plan WHERE user_id = ? ORDER BY COALESCE(period, \'\') DESC, id DESC'
  ).all(req.user.id);
  res.json({ code: 0, data: { list: rows.map(buildPlan) } });
});

// 单个方案详情
router.get('/plans/:id', auth(3), (req, res) => {
  const plan = ownPlan(req.params.id, req.user.id);
  if (!plan) return res.status(404).json({ code: 404, message: '方案不存在' });
  res.json({ code: 0, data: buildPlan(plan) });
});

// 新建方案（可同时带初始分配项）
router.post('/plans', auth(3), (req, res) => {
  const { name, total_amount, period, remark, items } = req.body;
  const planName = String(name || '').trim();
  if (!planName) return res.status(400).json({ code: 400, message: '请填写方案名称' });

  const create = db.transaction(() => {
    const r = db.prepare(
      'INSERT INTO budget_plan (user_id, name, total_amount, period, remark) VALUES (?, ?, ?, ?, ?)'
    ).run(req.user.id, planName, num(total_amount), period || null, remark || '');
    const planId = r.lastInsertRowid;
    if (Array.isArray(items)) {
      const ins = db.prepare(
        'INSERT INTO budget_item (plan_id, name, amount, sort_order, location) VALUES (?, ?, ?, ?, ?)'
      );
      items.forEach((it, i) => {
        const n = String(it?.name || '').trim();
        if (!n) return;
        ins.run(
          planId, n, num(it.amount),
          Number.isFinite(Number(it.sort_order)) ? Number(it.sort_order) : i,
          str(it?.location)
        );
      });
    }
    return planId;
  });

  const id = create();
  res.json({ code: 0, message: '创建成功', data: buildPlan(db.prepare('SELECT * FROM budget_plan WHERE id = ?').get(id)) });
});

/**
 * 更新方案：方案字段 + 分配项整体同步。
 * items 里带 id 的更新、不带 id 的新增、传了数组但不在其中的已有项删除。
 */
router.put('/plans/:id', auth(3), (req, res) => {
  const plan = ownPlan(req.params.id, req.user.id);
  if (!plan) return res.status(404).json({ code: 404, message: '方案不存在' });

  const { name, total_amount, period, remark, items } = req.body;
  const planName = name !== undefined ? String(name).trim() : plan.name;
  if (!planName) return res.status(400).json({ code: 400, message: '方案名称不能为空' });

  const sync = db.transaction(() => {
    db.prepare(
      "UPDATE budget_plan SET name = ?, total_amount = ?, period = ?, remark = ?, update_time = datetime('now','localtime') WHERE id = ?"
    ).run(
      planName,
      total_amount !== undefined ? num(total_amount) : plan.total_amount,
      period !== undefined ? (period || null) : plan.period,
      remark !== undefined ? (remark || '') : plan.remark,
      plan.id
    );

    if (!Array.isArray(items)) return;

    const existing = db.prepare('SELECT id FROM budget_item WHERE plan_id = ?').all(plan.id).map((r) => r.id);
    const keep = new Set();
    const upd = db.prepare(
      'UPDATE budget_item SET name = ?, amount = ?, sort_order = ?, location = ? WHERE id = ? AND plan_id = ?'
    );
    const ins = db.prepare(
      'INSERT INTO budget_item (plan_id, name, amount, sort_order, location) VALUES (?, ?, ?, ?, ?)'
    );

    items.forEach((it, i) => {
      const itemName = String(it?.name || '').trim();
      if (!itemName) return; // 空名行直接忽略（前端未填完的行）
      const order = Number.isFinite(Number(it.sort_order)) ? Number(it.sort_order) : i;
      const loc = str(it?.location);
      const id = Number(it.id);
      if (id && existing.includes(id)) {
        upd.run(itemName, num(it.amount), order, loc, id, plan.id);
        keep.add(id);
      } else {
        ins.run(plan.id, itemName, num(it.amount), order, loc);
      }
    });

    const del = db.prepare('DELETE FROM budget_item WHERE id = ?');
    existing.forEach((id) => { if (!keep.has(id)) del.run(id); });
  });

  sync();
  res.json({ code: 0, message: '保存成功', data: buildPlan(db.prepare('SELECT * FROM budget_plan WHERE id = ?').get(plan.id)) });
});

// 删除方案（连带分配项）
router.delete('/plans/:id', auth(3), (req, res) => {
  const plan = ownPlan(req.params.id, req.user.id);
  if (!plan) return res.status(404).json({ code: 404, message: '方案不存在' });
  const del = db.transaction(() => {
    db.prepare('DELETE FROM budget_item WHERE plan_id = ?').run(plan.id);
    db.prepare('DELETE FROM budget_plan WHERE id = ?').run(plan.id);
  });
  del();
  res.json({ code: 0, message: '已删除' });
});

// 复制方案（换个月沿用同一套分配项）
router.post('/plans/:id/copy', auth(3), (req, res) => {
  const plan = ownPlan(req.params.id, req.user.id);
  if (!plan) return res.status(404).json({ code: 404, message: '方案不存在' });
  const newName = String(req.body?.name || `${plan.name}（副本）`).trim();
  const period = req.body?.period !== undefined ? (req.body.period || null) : null;

  const copy = db.transaction(() => {
    const r = db.prepare(
      'INSERT INTO budget_plan (user_id, name, total_amount, period, remark) VALUES (?, ?, ?, ?, ?)'
    ).run(req.user.id, newName, num(req.body?.total_amount ?? plan.total_amount), period, plan.remark || '');
    const newId = r.lastInsertRowid;
    const items = db.prepare(
      'SELECT name, amount, sort_order, location FROM budget_item WHERE plan_id = ? ORDER BY sort_order, id'
    ).all(plan.id);
    const ins = db.prepare(
      'INSERT INTO budget_item (plan_id, name, amount, sort_order, location) VALUES (?, ?, ?, ?, ?)'
    );
    items.forEach((it) => ins.run(newId, it.name, num(it.amount), it.sort_order, str(it.location)));
    return newId;
  });

  const id = copy();
  res.json({ code: 0, message: '已复制', data: buildPlan(db.prepare('SELECT * FROM budget_plan WHERE id = ?').get(id)) });
});

export default router;
