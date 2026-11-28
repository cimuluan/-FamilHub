import express from 'express';
import { db, auth } from '../middleware/auth.js';
import { sendMessage } from '../utils/helpers.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

// Get purchase list (filtered by role)
router.get('/', auth(), (req, res) => {
  const { page = 1, pageSize = 10, status, keyword = '' } = req.query;
  const offset = (page - 1) * pageSize;
  const role = req.user.role;

  let where = 'WHERE 1=1';
  let params = [];

  // Normal users only see their own; management sees all
  if (role < 3) {
    where += ' AND p.applicant_id = ?';
    params.push(req.user.id);
  }
  if (status !== undefined && status !== '') {
    where += ' AND p.status = ?';
    params.push(Number(status));
  }
  if (keyword) {
    where += ' AND p.goods_name LIKE ?';
    params.push(`%${keyword}%`);
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM purchase_apply p ${where}`).get(...params).count;
  const list = db.prepare(`
    SELECT p.*, u.username as applicant_name, a.username as auditor_name
    FROM purchase_apply p
    LEFT JOIN sys_user u ON p.applicant_id = u.id
    LEFT JOIN sys_user a ON p.auditor_id = a.id
    ${where}
    ORDER BY p.create_time DESC
    LIMIT ? OFFSET ?
  `).all(...params, Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Get purchase hall (pending + approved, visible to all logged-in users)
router.get('/hall/list', auth(), (req, res) => {
  const { page = 1, pageSize = 10 } = req.query;
  const offset = (page - 1) * pageSize;

  const where = 'WHERE p.status IN (0, 1)';
  const total = db.prepare(`SELECT COUNT(*) as count FROM purchase_apply p ${where}`).get().count;
  const list = db.prepare(`
    SELECT p.*, u.username as applicant_name
    FROM purchase_apply p
    LEFT JOIN sys_user u ON p.applicant_id = u.id
    ${where}
    ORDER BY p.create_time DESC
    LIMIT ? OFFSET ?
  `).all(Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Get my purchases
router.get('/my/list', auth(), (req, res) => {
  const { page = 1, pageSize = 10, status } = req.query;
  const offset = (page - 1) * pageSize;

  let where = 'WHERE p.applicant_id = ?';
  let countParams = [req.user.id];
  let listParams = [req.user.id];

  // Optional status filter (comma-separated, e.g. "0,1")
  if (status !== undefined && status !== '') {
    const statuses = String(status).split(',').map(s => Number(s.trim())).filter(s => !isNaN(s));
    if (statuses.length > 0) {
      const placeholders = statuses.map(() => '?').join(',');
      where += ` AND p.status IN (${placeholders})`;
      countParams.push(...statuses);
      listParams.push(...statuses);
    }
  }

  const total = db.prepare(`SELECT COUNT(*) as count FROM purchase_apply p ${where}`).get(...countParams).count;
  const list = db.prepare(`
    SELECT p.*, u.username as applicant_name, a.username as auditor_name
    FROM purchase_apply p
    LEFT JOIN sys_user u ON p.applicant_id = u.id
    LEFT JOIN sys_user a ON p.auditor_id = a.id
    ${where}
    ORDER BY p.create_time DESC
    LIMIT ? OFFSET ?
  `).all(...listParams, Number(pageSize), offset);

  res.json({ code: 0, data: { list, total, page: Number(page), pageSize: Number(pageSize) } });
});

// Submit purchase request
router.post('/', auth(2), (req, res) => {
  const { goods_name, category, price, quantity = 1, reason, link } = req.body;
  if (!goods_name || price === undefined) {
    return res.status(400).json({ code: 400, message: '请填写物品名称和预估价格' });
  }

  const priceNum = Number(price);
  const qtyNum = Number(quantity);
  if (!Number.isFinite(priceNum) || priceNum < 0) {
    return res.status(400).json({ code: 400, message: '价格非法' });
  }
  if (!Number.isInteger(qtyNum) || qtyNum < 1) {
    return res.status(400).json({ code: 400, message: '数量非法' });
  }

  const result = db.prepare(`
    INSERT INTO purchase_apply (goods_name, category, price, quantity, reason, link, applicant_id, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
  `).run(goods_name, category || '', priceNum, qtyNum, reason || '', link || '', req.user.id);

  // Notify management users
  const managers = db.prepare('SELECT id FROM sys_user WHERE role >= 3 AND status = 1').all();
  for (const m of managers) {
    sendMessage(m.id, 2, '新采购申请', `${req.user.username} 提交了采购申请：${goods_name}`, result.lastInsertRowid);
  }

  broadcast('purchase', { action: 'create', id: result.lastInsertRowid });
  res.json({ code: 0, message: '申请提交成功', data: { id: result.lastInsertRowid } });
});

// Audit purchase request (role >= 3)
router.put('/:id/audit', auth(3), (req, res) => {
  const { status, audit_remark = '' } = req.body;
  if (![1, 2, 3].includes(status)) {
    return res.status(400).json({ code: 400, message: '无效的审核状态' });
  }

  const purchase = db.prepare('SELECT * FROM purchase_apply WHERE id = ?').get(req.params.id);
  if (!purchase) {
    return res.status(404).json({ code: 404, message: '申请不存在' });
  }
  if (purchase.status !== 0) {
    return res.status(400).json({ code: 400, message: '该申请已审核' });
  }

  db.prepare(`
    UPDATE purchase_apply SET status = ?, audit_remark = ?, auditor_id = ?, update_time = datetime('now','localtime')
    WHERE id = ?
  `).run(status, audit_remark, req.user.id, req.params.id);

  // Notify applicant
  const statusText = status === 1 ? '已批准' : status === 2 ? '已拒绝' : '已购买';
  sendMessage(purchase.applicant_id, 2, '采购申请审核结果', `您的申请「${purchase.goods_name}」${statusText}。${audit_remark}`, purchase.id);

  broadcast('purchase', { action: 'audit', id: Number(req.params.id) });
  res.json({ code: 0, message: '审核成功' });
});

// Mark as purchased (role >= 3)
router.put('/:id/purchased', auth(3), (req, res) => {
  const purchase = db.prepare('SELECT * FROM purchase_apply WHERE id = ?').get(req.params.id);
  if (!purchase) {
    return res.status(404).json({ code: 404, message: '申请不存在' });
  }
  if (purchase.status !== 1) {
    return res.status(400).json({ code: 400, message: '仅已批准的申请可标记为已购买' });
  }

  db.prepare("UPDATE purchase_apply SET status = 3, update_time = datetime('now','localtime') WHERE id = ?")
    .run(req.params.id);

  sendMessage(purchase.applicant_id, 2, '采购完成', `您的申请「${purchase.goods_name}」已标记为已购买。`, purchase.id);

  broadcast('purchase', { action: 'purchased', id: Number(req.params.id) });
  res.json({ code: 0, message: '已标记为已购买' });
});

// Cancel purchase (applicant only, when pending)
router.put('/:id/cancel', auth(2), (req, res) => {
  const purchase = db.prepare('SELECT * FROM purchase_apply WHERE id = ?').get(req.params.id);
  if (!purchase) {
    return res.status(404).json({ code: 404, message: '申请不存在' });
  }
  if (purchase.applicant_id !== req.user.id) {
    return res.status(403).json({ code: 403, message: '只能取消自己的申请' });
  }
  if (purchase.status !== 0) {
    return res.status(400).json({ code: 400, message: '仅待审核状态的申请可取消' });
  }

  db.prepare("UPDATE purchase_apply SET status = 4, update_time = datetime('now','localtime') WHERE id = ?")
    .run(req.params.id);

  broadcast('purchase', { action: 'cancel', id: Number(req.params.id) });
  res.json({ code: 0, message: '已取消申请' });
});

// Delete rejected or cancelled purchase (applicant only)
router.delete('/:id', auth(2), (req, res) => {
  const purchase = db.prepare('SELECT * FROM purchase_apply WHERE id = ?').get(req.params.id);
  if (!purchase) {
    return res.status(404).json({ code: 404, message: '申请不存在' });
  }
  if (purchase.applicant_id !== req.user.id) {
    return res.status(403).json({ code: 403, message: '只能删除自己的申请' });
  }
  if (![2, 4].includes(purchase.status)) {
    return res.status(400).json({ code: 400, message: '仅已拒绝或已取消的申请可删除' });
  }

  db.prepare('DELETE FROM purchase_apply WHERE id = ?').run(req.params.id);

  broadcast('purchase', { action: 'delete', id: Number(req.params.id) });
  res.json({ code: 0, message: '已删除申请' });
});

// Edit purchase (applicant only, only when pending)
router.put('/:id', auth(2), (req, res) => {
  const purchase = db.prepare('SELECT * FROM purchase_apply WHERE id = ?').get(req.params.id);
  if (!purchase) {
    return res.status(404).json({ code: 404, message: '申请不存在' });
  }
  if (purchase.applicant_id !== req.user.id) {
    return res.status(403).json({ code: 403, message: '只能编辑自己的申请' });
  }
  if (purchase.status !== 0) {
    return res.status(400).json({ code: 400, message: '仅待审核状态的申请可编辑' });
  }

  const { goods_name, category, price, quantity, reason, link } = req.body;
  if (!goods_name || price === undefined) {
    return res.status(400).json({ code: 400, message: '请填写物品名称和预估价格' });
  }

  db.prepare(`
    UPDATE purchase_apply
    SET goods_name = ?, category = ?, price = ?, quantity = ?, reason = ?, link = ?,
        update_time = datetime('now','localtime')
    WHERE id = ?
  `).run(
    goods_name, category || '', price, quantity ?? purchase.quantity,
    reason ?? '', link ?? '', req.params.id
  );

  broadcast('purchase', { action: 'update', id: Number(req.params.id) });
  res.json({ code: 0, message: '修改成功' });
});

export default router;
