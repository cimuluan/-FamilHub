/**
 * 生日提醒定时任务（2026-11-07）
 * 每天检查一次：谁生日到了 → 站内邮箱自动发信
 *   - 本人：收到「生日快乐」
 *   - 其他启用成员（role >= 2，普通用户除外）：收到「今天是 XX 的生日」
 * 防重：sys_mail.dedup_key 唯一索引（birthday-<日期>-<收件人>-<寿星>），重复执行不会重发。
 * 服务一启动先跑一次（补上停机期间漏掉的），之后每 30 分钟对一次表。
 */
import { db } from '../middleware/auth.js';
import { sendToUser } from '../realtime.js';
import { solar2lunar, lunar2solar, leapMonth } from './lunar.js';

const pad = (n) => String(n).padStart(2, '0');

/**
 * 某用户的生日是否是「今天」
 * 公历生日（birthday_type=0）：MM-DD 直接匹配
 * 农历生日（=1）：按今天对应的农历月日匹配；闰月出生者当年有闰月则只在闰月那天过，无闰月则平月那天过
 */
function isBirthdayToday(user, now) {
  if (!user.birthday) return false;
  if (Number(user.birthday_type) !== 1) {
    return String(user.birthday).slice(5) === `${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }
  if (!user.lunar_month || !user.lunar_day) return false;
  const l = solar2lunar(now.getFullYear(), now.getMonth() + 1, now.getDate());
  if (!l) return false;
  const sameDay = l.lMonth === Number(user.lunar_month) && l.lDay === Number(user.lunar_day);
  if (Number(user.lunar_leap) !== 1) {
    return !l.isLeap && sameDay; // 平月生日：只过平月
  }
  if (l.isLeap) return sameDay; // 闰月当天
  // 闰月生日：当年无闰该月则退回平月
  if (leapMonth(l.lYear) !== Number(user.lunar_month)) return sameDay;
  return false;
}

/**
 * 某用户生日在某公历年 month 月的公历日期；该月不过生日返回 null
 * 农历生日用 lunar2solar 换算当年公历（闰月生日当年无闰月时退平月）
 */
export function birthdayDateInMonth(user, year, month) {
  if (!user.birthday) return null;
  const mm = pad(month);
  if (Number(user.birthday_type) !== 1) {
    if (Number(String(user.birthday).slice(5, 7)) !== month) return null;
    return { date: `${year}-${mm}-${String(user.birthday).slice(8, 10)}`, isLunar: false };
  }
  if (!user.lunar_month || !user.lunar_day) return null;
  const lm = Number(user.lunar_month);
  const ld = Number(user.lunar_day);
  const isLeapBirth = Number(user.lunar_leap) === 1;
  const yearHasLeap = leapMonth(year) === lm;
  const asLeapOptions = isLeapBirth ? [yearHasLeap, !yearHasLeap && true] : [false];
  for (const asLeap of asLeapOptions) {
    if (asLeap === false && isLeapBirth && yearHasLeap) continue; // 有闰月的年份只过闰月
    const conv = lunar2solar(year, lm, ld, !!asLeap);
    if (conv && conv.cMonth === month) {
      return { date: `${conv.cYear}-${pad(conv.cMonth)}-${pad(conv.cDay)}`, isLunar: true };
    }
  }
  return null;
}

export function checkBirthdays() {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  // 今天过生日的启用成员（公历/农历统一在这里判定）
  const candidates = db
    .prepare(
      `SELECT id, username, birthday, birthday_type, lunar_month, lunar_day, lunar_leap FROM sys_user
       WHERE status = 1 AND birthday IS NOT NULL AND birthday != ''`
    )
    .all();
  const stars = candidates.filter((u) => isBirthdayToday(u, now))
    .map((u) => ({ id: u.id, username: u.username }));
  if (!stars.length) return 0;

  // 收件人：除普通用户（role=1）以外的启用成员
  const receivers = db
    .prepare(`SELECT id FROM sys_user WHERE status = 1 AND role >= 2`)
    .all();

  const ins = db.prepare(
    `INSERT INTO sys_mail (sender_id, receiver_id, title, content, kind, dedup_key)
     VALUES (NULL, ?, ?, ?, 'birthday', ?)`
  );
  let sent = 0;

  const tx = db.transaction(() => {
    for (const star of stars) {
      for (const r of receivers) {
        const isSelf = r.id === star.id;
        const key = `birthday-${todayStr}-${r.id}-${star.id}`;
        const dup = db.prepare(`SELECT 1 FROM sys_mail WHERE dedup_key = ?`).get(key);
        if (dup) continue;
        const title = isSelf ? '🎂 生日快乐！' : `🎂 今天是 ${star.username} 的生日`;
        const content = isSelf
          ? `${star.username}，今天是你的生日！全家人都在为你庆祝，愿你新的一岁平安喜乐、心想事成。\n\n—— 你的家人`
          : `今天是 ${star.username} 的生日，别忘了送上你的祝福哦！可以发一条消息、准备一份小惊喜，或者在日历里看看还有什么安排。\n\n—— 家庭管家`;
        try {
          const info = ins.run(r.id, title, content, key);
          sendToUser(r.id, 'mail', { mailId: info.lastInsertRowid, title });
          sent++;
        } catch (e) {
          // 唯一索引并发冲突时忽略
        }
      }
    }
  });
  tx();

  if (sent) console.log(`[生日] ${todayStr} 已发送生日提醒 ${sent} 封（寿星：${stars.map((s) => s.username).join('、')}）`);
  return sent;
}

export function startBirthdayJob() {
  try {
    checkBirthdays();
  } catch (e) {
    console.log('[生日] 首次检查失败:', e.message);
  }
  const t = setInterval(() => {
    try {
      checkBirthdays();
    } catch (e) {
      console.log('[生日] 检查失败:', e.message);
    }
  }, 30 * 60 * 1000);
  t.unref();
}
