import { db } from '../middleware/auth.js';
import { sendToUser } from '../realtime.js';

// Send in-app message + realtime push
export function sendMessage(userId, type, title, content, relatedId = null) {
  db.prepare(`
    INSERT INTO sys_message (user_id, type, title, content, related_id)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, type, title, content, relatedId);

  // 实时推送到在线客户端
  sendToUser(userId, 'message', { type, title, content, related_id: relatedId });
}

// Check and update adult status based on birthday
// 历史上只扫 role=2，导致 role=3/4 的账号 is_adult 长期停在初始值 0（生日已满 18 却标记未成年）。
// 成年标记目前只影响 role=2 的投票权，但作为一项用户属性应对所有填了生日的账号保持准确。
export function checkAdultStatus() {
  const users = db.prepare(
    "SELECT id, role, birthday, is_adult FROM sys_user WHERE birthday IS NOT NULL AND birthday != ''"
  ).all();
  const today = new Date();
  let updated = 0;

  for (const user of users) {
    const birth = new Date(user.birthday);
    if (Number.isNaN(birth.getTime())) continue;
    let age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    if (age >= 18 && Number(user.is_adult) === 0) {
      db.prepare("UPDATE sys_user SET is_adult = 1, update_time = datetime('now','localtime') WHERE id = ?").run(user.id);
      // 只有 role=2 的账号升级才真正解锁投票权，文案按角色区分，避免误导其他角色
      const content = Number(user.role) === 2
        ? '恭喜您已年满18周岁，系统已自动升级为成年账号，现已解锁政策投票权限。'
        : '您的成年状态已根据生日信息自动更新为「成年」。';
      sendMessage(user.id, 1, '成年状态更新通知', content);
      updated++;
    }
  }
  return updated;
}

// Get user safe info (without password)
export function getSafeUser(user) {
  if (!user) return null;
  const { password, admin_remark, ...safe } = user;
  return safe;
}

// Generate a human-readable unique account code, e.g. FH-7K2M-9QXR
const UNIQUE_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeUniqueCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += UNIQUE_CODE_CHARS[Math.floor(Math.random() * UNIQUE_CODE_CHARS.length)];
  return `FH-${s.slice(0, 4)}-${s.slice(4)}`;
}

// Generate a unique code guaranteed not to collide with existing rows
export function generateUniqueCode(db) {
  if (!db) return makeUniqueCode();
  let code;
  do {
    code = makeUniqueCode();
  } while (db.prepare('SELECT id FROM sys_user WHERE unique_code = ?').get(code));
  return code;
}
