/**
 * FamilyHub 启动入口（2026-11-27）
 * 数据库恢复必须在「打开数据库」之前完成：app.js 一执行就会用 better-sqlite3 打开
 * familyhub.db，因此恢复逻辑放在本文件、再动态 import app.js。
 * 进程守护（process-manager.cjs）与 start 脚本统一指向本入口。
 */
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.FH_DATA_DIR || path.join(__dirname, '..', 'data');
const dbPath = process.env.FH_DB_PATH || path.join(dataDir, 'familyhub.db');
const markerFile = path.join(dataDir, 'restore-pending.json');

function restoreIfPending() {
  if (!fs.existsSync(markerFile)) return;
  let marker;
  try {
    marker = JSON.parse(fs.readFileSync(markerFile, 'utf8'));
  } catch {
    try { fs.unlinkSync(markerFile); } catch { /* ignore */ }
    console.error('[Boot] restore-pending.json 已损坏，删除并跳过恢复');
    return;
  }

  const src = marker.backup_path;
  if (!src || !fs.existsSync(src)) {
    try { fs.unlinkSync(markerFile); } catch { /* ignore */ }
    console.error('[Boot] 备份文件不存在，取消恢复:', src || '(空)');
    return;
  }

  const stash = dbPath + '.restore-stash';
  const moved = [];
  // 暂存当前库三件套（db / wal / shm）
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) {
      try { fs.renameSync(dbPath + suffix, stash + suffix); moved.push(suffix); } catch { /* ignore */ }
    }
  }
  try {
    fs.copyFileSync(src, dbPath);
    // 校验新库可读、完整
    const chk = new Database(dbPath, { readonly: true });
    const integrity = chk.pragma('integrity_check', { simple: true });
    chk.close();
    if (integrity !== 'ok') throw new Error('integrity_check=' + integrity);
    // 旧库的 wal/shm 绝不能留给新库
    for (const suffix of ['-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix); } catch { /* ignore */ }
    }
    fs.unlinkSync(markerFile);
    console.log(`[Boot] 数据库恢复完成: backup_id=${marker.backup_id} operator=${marker.operator || '-'} pre_restore=${marker.pre_restore_id || '-'}`);
  } catch (e) {
    console.error('[Boot] 恢复失败，回滚旧库:', e.message);
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(dbPath + suffix); } catch { /* ignore */ }
      if (moved.includes(suffix)) {
        try { fs.renameSync(stash + suffix, dbPath + suffix); } catch { /* ignore */ }
      }
    }
    try { fs.unlinkSync(markerFile); } catch { /* ignore */ }
  } finally {
    // 清掉暂存残留（成功路径=旧库副本；失败路径已 rename 回原位）
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(stash + suffix); } catch { /* ignore */ }
    }
  }
}

restoreIfPending();

await import('./app.js');
