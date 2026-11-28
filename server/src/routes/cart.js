import express from 'express';
import ExcelJS from 'exceljs';
import { db, auth } from '../middleware/auth.js';

const router = express.Router();

const STATUS_LIST = ['待购买', '已购买', '取消'];

// 多值筛选：前端把选中的值用逗号拼一起传过来（Excel 式对勾筛选，可同时勾多个）
function multi(val) {
  if (!val) return [];
  return String(val).split(',').map((s) => s.trim()).filter(Boolean);
}

// 全部按 req.user.id 隔离：个人购物车只有自己能看
function fetchItems(userId, filters = {}) {
  let where = 'user_id = ?';
  const params = [userId];
  const addIn = (key, values) => {
    where += ` AND ${key} IN (${values.map(() => '?').join(',')})`;
    params.push(...values);
  };
  const category = multi(filters.category);
  const platform = multi(filters.platform);
  const status = multi(filters.status);
  if (category.length) addIn('category', category);
  if (platform.length) addIn('platform', platform);
  if (status.length) addIn('status', status);
  if (filters.keyword) {
    where += ' AND (item_name LIKE ? OR note LIKE ? OR spec LIKE ?)';
    const kw = `%${filters.keyword}%`;
    params.push(kw, kw, kw);
  }
  // 价格排序：price_asc 低→高 / price_desc 高→低，默认按加入时间倒序
  const order = filters.sort === 'price_asc' ? 'price ASC, id DESC'
    : filters.sort === 'price_desc' ? 'price DESC, id DESC'
    : 'id DESC';
  return db.prepare(`SELECT * FROM cart_item WHERE ${where} ORDER BY ${order}`).all(...params);
}

// 列表（带筛选）+ 筛选器选项 + 汇总
router.get('/', auth(1), (req, res) => {
  const { category, platform, status, keyword, sort } = req.query;
  const items = fetchItems(req.user.id, { category, platform, status, keyword, sort });

  const all = db.prepare('SELECT category, platform, status FROM cart_item WHERE user_id = ?').all(req.user.id);
  const uniq = (key) => [...new Set(all.map((r) => r[key]).filter((v) => v && String(v).trim()))];

  const sum = (rows) => rows.reduce((acc, r) => {
    acc.count += 1;
    acc.price += Number(r.price) || 0;
    if (r.status === '已购买') acc.paid += Number(r.paid_price ?? r.price) || 0;
    else if (r.status === '待购买') acc.pending += Number(r.price) || 0;
    return acc;
  }, { count: 0, price: 0, paid: 0, pending: 0 });
  const money = (n) => Math.round(n * 100) / 100;

  res.json({
    code: 0,
    data: {
      list: items,
      filterOptions: { category: uniq('category'), platform: uniq('platform'), status: STATUS_LIST },
      summary: {
        count: items.length,
        total: money(sum(items).price),
        paid: money(sum(items.filter((r) => r.status === '已购买')).paid),
        pending: money(sum(items.filter((r) => r.status === '待购买')).pending)
      }
    }
  });
});

// 筛选记忆（云端存储，跨设备跟随账号）
const FILTER_KEYS = ['keyword', 'category', 'platform', 'status', 'sort'];

router.get('/filters', auth(1), (req, res) => {
  const row = db.prepare('SELECT pref_value FROM user_pref WHERE user_id = ? AND pref_key = ?')
    .get(req.user.id, 'cart_filters');
  let filters = {};
  if (row) {
    try { filters = JSON.parse(row.pref_value) || {}; } catch { filters = {}; }
  }
  // 只放行已知字段，防脏数据
  const clean = {};
  for (const k of FILTER_KEYS) clean[k] = filters[k] ?? '';
  res.json({ code: 0, data: clean });
});

router.put('/filters', auth(1), (req, res) => {
  const b = req.body || {};
  const clean = {};
  for (const k of FILTER_KEYS) {
    if (k === 'category' || k === 'platform' || k === 'status') {
      clean[k] = Array.isArray(b[k]) ? b[k].map((v) => String(v).slice(0, 100)) : [];
    } else {
      clean[k] = String(b[k] ?? '').slice(0, 100);
    }
  }
  db.prepare(`
    INSERT INTO user_pref (user_id, pref_key, pref_value) VALUES (?, ?, ?)
    ON CONFLICT (user_id, pref_key) DO UPDATE SET pref_value = excluded.pref_value, update_time = datetime('now','localtime')
  `).run(req.user.id, 'cart_filters', JSON.stringify(clean));
  res.json({ code: 0, message: '筛选已保存' });
});

// 新增
router.post('/', auth(1), (req, res) => {
  const b = req.body || {};
  if (!b.item_name || !String(b.item_name).trim()) {
    return res.status(400).json({ code: 400, message: '物品名称必填' });
  }
  const status = STATUS_LIST.includes(b.status) ? b.status : '待购买';
  const info = db.prepare(`
    INSERT INTO cart_item (user_id, category, item_name, platform, quantity, spec, price, paid_price, purchase_time, status, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.user.id,
    String(b.category || '').trim(),
    String(b.item_name).trim(),
    String(b.platform || '').trim(),
    Math.max(1, Number(b.quantity) || 1),
    String(b.spec || '').trim(),
    Number(b.price) || 0,
    b.paid_price === null || b.paid_price === undefined || b.paid_price === '' ? null : Number(b.paid_price),
    b.purchase_time || null,
    status,
    String(b.note || '').trim()
  );
  res.json({ code: 0, message: '已加入购物车', data: { id: info.lastInsertRowid } });
});

// 修改
router.put('/:id', auth(1), (req, res) => {
  const row = db.prepare('SELECT * FROM cart_item WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!row) return res.status(404).json({ code: 404, message: '记录不存在' });
  const b = req.body || {};
  if (!b.item_name || !String(b.item_name).trim()) {
    return res.status(400).json({ code: 400, message: '物品名称必填' });
  }
  db.prepare(`
    UPDATE cart_item SET
      category = ?, item_name = ?, platform = ?, quantity = ?, spec = ?, price = ?,
      paid_price = ?, purchase_time = ?, status = ?, note = ?,
      update_time = datetime('now','localtime')
    WHERE id = ? AND user_id = ?
  `).run(
    String(b.category || '').trim(),
    String(b.item_name).trim(),
    String(b.platform || '').trim(),
    Math.max(1, Number(b.quantity) || 1),
    String(b.spec || '').trim(),
    Number(b.price) || 0,
    b.paid_price === null || b.paid_price === undefined || b.paid_price === '' ? null : Number(b.paid_price),
    b.purchase_time || null,
    STATUS_LIST.includes(b.status) ? b.status : row.status,
    String(b.note || '').trim(),
    req.params.id,
    req.user.id
  );
  res.json({ code: 0, message: '已保存' });
});

// 删除
router.delete('/:id', auth(1), (req, res) => {
  const info = db.prepare('DELETE FROM cart_item WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (!info.changes) return res.status(404).json({ code: 404, message: '记录不存在' });
  res.json({ code: 0, message: '已删除' });
});

// 导出 xlsx：11 列对齐用户购物车模板（分类/物品/平台/购买数量/购买选择/价格/添加年月/购买具体时间/实付价格/购买状态/备注）
router.get('/export', auth(1), async (req, res) => {
  const { category, platform, status, keyword, sort } = req.query;
  const items = fetchItems(req.user.id, { category, platform, status, keyword, sort });

  const wb = new ExcelJS.Workbook();
  wb.creator = 'FamilyHub 个人购物车';
  const ws = wb.addWorksheet('购物车');

  ws.columns = [
    { header: '分类', key: 'category', width: 14 },
    { header: '物品', key: 'item_name', width: 24 },
    { header: '平台', key: 'platform', width: 10 },
    { header: '购买数量', key: 'quantity', width: 10 },
    { header: '购买选择', key: 'spec', width: 16 },
    { header: '价格', key: 'price', width: 12, style: { numFmt: '"￥"#,##0.00' } },
    { header: '添加年月', key: 'add_month', width: 12, style: { numFmt: 'yyyy"年"m"月"' } },
    { header: '购买具体时间', key: 'purchase_time', width: 14, style: { numFmt: 'yyyy/m/d' } },
    { header: '实付价格', key: 'paid_price', width: 12, style: { numFmt: '"￥"#,##0.00' } },
    { header: '购买状态', key: 'status', width: 10 },
    { header: '备注', key: 'note', width: 20 }
  ];
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  for (const r of items) {
    ws.addRow({
      category: r.category || '',
      item_name: r.item_name,
      platform: r.platform || '',
      quantity: r.quantity,
      spec: r.spec || '',
      price: Number(r.price) || 0,
      // 添加年月 = 建条目当月（模板同语义），导出为真实日期便于套用 yyyy年m月 格式
      add_month: new Date(`${r.create_time.slice(0, 10)}T00:00:00`),
      purchase_time: r.purchase_time ? new Date(`${r.purchase_time}T00:00:00`) : '',
      paid_price: r.paid_price === null ? '' : Number(r.paid_price),
      status: r.status,
      note: r.note || ''
    });
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=shopping-cart.xlsx');
  await wb.xlsx.write(res);
  res.end();
});

export default router;
