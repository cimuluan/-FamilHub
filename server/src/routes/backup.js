/**
 * 数据库备份与恢复 + 项目空壳备份路由（2026-11-27）
 * 全组 auth(4)（严格超管）：恢复是破坏性操作，服务器管理员（第二身份）不可见也不可用。
 * 挂载：app.use('/api/system/backup', backupRoutes)，必须在 /api/system 之前。
 */
import express from 'express';
import fs from 'fs';
import path from 'path';
import { auth, db } from '../middleware/auth.js';
import {
  BACKUP_INTERVALS, createBackup, readManifest, getBackupDir, findRecord,
  stageRestore, deleteBackup, getLastSuccess, calcNextRun, getIntervalDays, fmtDateTime
} from '../utils/dbBackup.js';
import {
  createProjectBackup, readProjectManifest, getProjectBackupDir,
  deleteProjectBackup, findProjectRecord
} from '../utils/projectBackup.js';

const router = express.Router();
// 数据目录 = 数据库所在目录（FH_DB_PATH 感知，隔离测试自动跟随）
const DATA_DIR = path.dirname(db.name);
// 项目源码根：默认 server/..（项目根）；隔离测试用 FH_PROJECT_ROOT 覆盖
const PROJECT_ROOT = process.env.FH_PROJECT_ROOT || path.join(path.dirname(DATA_DIR), '..');

router.use(auth(4));

const fail = (res, e) => res.status(e.status || 500).json({ code: e.status || 500, message: e.message || '服务器内部错误' });

// ---------- 数据库备份 ----------

// 总览：当前配置、库大小、最近/下次备份、历史列表（按时间倒序）
router.get('/', (req, res) => {
  const row = db.prepare('SELECT interval FROM db_backup_config WHERE id = 1').get();
  const interval = row?.interval || '1d';
  const records = readManifest(getBackupDir(db)).records
    .slice()
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const last = records.find((r) => r.status === 'ok') || null;
  const days = getIntervalDays(interval);
  // DEF-BAK-03：无历史备份时返回 null（页面显示「—」），不再用 0 基准算出 1970 年；
  // 调度器内部仍按「无历史=立即补第一次」的逻辑执行，不影响首备触发
  const nextAt = days && last
    ? calcNextRun(interval, new Date(String(last.created_at).replace(' ', 'T')).getTime())
    : null;
  res.json({
    code: 0,
    data: {
      interval,
      db_size: fs.statSync(db.name).size,
      last_backup_at: last?.created_at || null,
      next_backup_at: nextAt ? fmtDateTime(new Date(nextAt)) : null,
      total_size: records.reduce((s, r) => s + (Number(r.size) || 0), 0),
      records
    }
  });
});

// 保存自动备份周期（只接受枚举值）
router.put('/config', (req, res) => {
  const interval = String(req.body?.interval || '');
  if (!BACKUP_INTERVALS.includes(interval)) {
    return res.status(400).json({ code: 400, message: '周期值非法，仅支持 off/1d/3d/7d/15d/1m/6m/1y' });
  }
  db.prepare("UPDATE db_backup_config SET interval = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = 1")
    .run(interval, req.user.username);
  res.json({ code: 0, message: interval === 'off' ? '已关闭自动备份' : '备份周期已保存', data: { interval } });
});

// 立即备份（手动，卡片右上角按钮直接触发，无二次确认；并发 409）
router.post('/run', async (req, res) => {
  try {
    const rec = await createBackup(db, 'manual');
    res.json({ code: 0, message: '备份完成', data: rec });
  } catch (e) { fail(res, e); }
});

// ---------- 项目空壳备份（路径段更具体，必须写在 :id 通配之前） ----------

router.get('/project', (req, res) => {
  const records = readProjectManifest(getProjectBackupDir(DATA_DIR)).records
    .slice()
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  res.json({
    code: 0,
    data: {
      records,
      total_size: records.reduce((s, r) => s + (Number(r.size) || 0), 0)
    }
  });
});

router.post('/project/run', (req, res) => {
  createProjectBackup(DATA_DIR, PROJECT_ROOT)
    .then((rec) => res.json({ code: 0, message: '项目备份完成', data: rec }))
    .catch((e) => fail(res, e));
});

router.get('/project/:id/download', (req, res) => {
  const rec = findProjectRecord(DATA_DIR, req.params.id);
  if (!rec) return res.status(404).json({ code: 404, message: '项目备份记录不存在' });
  const file = path.join(getProjectBackupDir(DATA_DIR), rec.filename);
  if (!fs.existsSync(file)) return res.status(404).json({ code: 404, message: '项目备份文件已丢失' });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${rec.id}.zip"`);
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
});

router.delete('/project/:id', (req, res) => {
  try {
    const rec = deleteProjectBackup(DATA_DIR, req.params.id);
    res.json({ code: 0, message: '项目备份已删除', data: { id: rec.id } });
  } catch (e) { fail(res, e); }
});

// ---------- 历史记录操作（:id 通配，写在具体路由之后） ----------

// 导出备份（只按清单 id 定位，文件名取自服务端清单，无路径穿越面）
router.get('/:id/download', (req, res) => {
  const rec = findRecord(db, req.params.id);
  if (!rec) return res.status(404).json({ code: 404, message: '备份记录不存在' });
  const file = path.join(getBackupDir(db), rec.filename);
  if (!fs.existsSync(file)) return res.status(404).json({ code: 404, message: '备份文件已丢失' });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="familyhub_${rec.id}.db"`);
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
});

// 恢复：校验 + pre-restore 安全备份 + 写 marker，返回 202 后延迟退出，进程守护拉起 boot.js 换库
router.post('/:id/restore', async (req, res) => {
  if (String(req.body?.confirm || '') !== 'RESTORE') {
    return res.status(400).json({ code: 400, message: '确认字符串不正确，恢复已取消' });
  }
  try {
    const { marker } = await stageRestore(db, req.params.id, req.user.username);
    res.status(202).json({
      code: 0,
      message: '恢复已排队，服务器将在几秒内重启；恢复完成后需要重新登录',
      data: { pre_restore_id: marker.pre_restore_id }
    });
    setTimeout(() => process.exit(0), 1500);
  } catch (e) { fail(res, e); }
});

// 删除历史备份（前端二次确认；动作进审计日志）
router.delete('/:id', (req, res) => {
  try {
    const rec = deleteBackup(db, req.params.id);
    res.json({ code: 0, message: '备份已删除', data: { id: rec.id } });
  } catch (e) { fail(res, e); }
});

export default router;
