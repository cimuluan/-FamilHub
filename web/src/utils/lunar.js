/**
 * 农历 / 公历互转工具（1900-2100）
 * 数据表来源：JJonline/calendar.js v1.0.3（香港天文台数据，社区通用实现）
 * 仅保留本项目需要的部分：大小月/闰月编码、公历转农历、农历转公历、中文月日名、农历节日。
 */

const lunarInfo = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900-1909
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910-1919
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920-1929
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930-1939
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940-1949
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950-1959
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960-1969
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970-1979
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980-1989
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0, // 1990-1999
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000-2009
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010-2019
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020-2029
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030-2039
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040-2049
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050-2059
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060-2069
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070-2079
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080-2089
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090-2099
  0x0d520 // 2100
];

/** 农历 y 年一整年总天数 */
export function lYearDays(y) {
  let sum = 348;
  for (let i = 0x8000; i > 0x8; i >>= 1) sum += (lunarInfo[y - 1900] & i) ? 1 : 0;
  return sum + leapDays(y);
}

/** 农历 y 年闰的是哪个月（0 = 无闰月） */
export function leapMonth(y) {
  return lunarInfo[y - 1900] & 0xf;
}

/** 农历 y 年闰月的天数（无闰月返回 0） */
export function leapDays(y) {
  if (leapMonth(y)) return (lunarInfo[y - 1900] & 0x10000) ? 30 : 29;
  return 0;
}

/** 农历 y 年 m 月（平月）天数 */
export function monthDays(y, m) {
  if (m > 12 || m < 1) return -1;
  return (lunarInfo[y - 1900] & (0x10000 >> m)) ? 30 : 29;
}

/**
 * 公历 → 农历
 * @param {number} y 公历年 @param {number} m 公历月 1-12 @param {number} d 公历日
 * @returns {null|{lYear:number,lMonth:number,lDay:number,isLeap:boolean}} 1900.1.31 以外返回 null
 */
export function solar2lunar(y, m, d) {
  if (y < 1900 || y > 2100) return null;
  if (y === 1900 && m === 1 && d < 31) return null;
  let offset = (Date.UTC(y, m - 1, d) - Date.UTC(1900, 0, 31)) / 86400000;
  let i;
  let temp = 0;
  for (i = 1900; i < 2101 && offset > 0; i++) {
    temp = lYearDays(i);
    offset -= temp;
  }
  if (offset < 0) { offset += temp; i--; }
  const lYear = i;
  const leap = leapMonth(i);
  let isLeap = false;
  for (i = 1; i < 13 && offset > 0; i++) {
    if (leap > 0 && i === leap + 1 && !isLeap) {
      --i;
      isLeap = true;
      temp = leapDays(lYear);
    } else {
      temp = monthDays(lYear, i);
    }
    if (isLeap && i === leap + 1) isLeap = false;
    offset -= temp;
  }
  if (offset === 0 && leap > 0 && i === leap + 1) {
    if (isLeap) isLeap = false;
    else { isLeap = true; --i; }
  }
  if (offset < 0) { offset += temp; --i; }
  return { lYear, lMonth: i, lDay: offset + 1, isLeap };
}

/**
 * 农历 → 公历
 * @param {number} y 农历年 @param {number} m 农历月 1-12 @param {number} d 农历日
 * @param {boolean} isLeapMonth 是否闰月
 * @returns {null|{cYear:number,cMonth:number,cDay:number,lYear,lMonth,lDay,isLeap}} 非法入参返回 null
 */
export function lunar2solar(y, m, d, isLeapMonth) {
  isLeapMonth = !!isLeapMonth;
  if (y < 1900 || y > 2100 || m < 1 || m > 12) return null;
  const lm = leapMonth(y);
  if (isLeapMonth && lm !== m) return null;
  if (y === 2100 && m === 12 && d > 1) return null;
  if (y === 1900 && m === 1 && d < 31) return null;
  let _day = isLeapMonth ? leapDays(y) : monthDays(y, m);
  if (d > _day) return null;
  let offset = 0;
  for (let i = 1900; i < y; i++) offset += lYearDays(i);
  let isAdd = false;
  for (let i = 1; i < m; i++) {
    const l = leapMonth(y);
    if (!isAdd && l <= i && l > 0) { offset += leapDays(y); isAdd = true; }
    offset += monthDays(y, i);
  }
  if (isLeapMonth) offset += monthDays(y, m);
  const base = Date.UTC(1900, 1, 30, 0, 0, 0);
  const cal = new Date((offset + d - 31) * 86400000 + base);
  const cY = cal.getUTCFullYear();
  const cM = cal.getUTCMonth() + 1;
  const cD = cal.getUTCDate();
  const l = solar2lunar(cY, cM, cD);
  if (!l) return null;
  return { cYear: cY, cMonth: cM, cDay: cD, lYear: l.lYear, lMonth: l.lMonth, lDay: l.lDay, isLeap: l.isLeap };
}

// ---------- 中文显示 ----------

const N_STR1 = ['日', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const N_STR2 = ['初', '十', '廿', '卅'];
const MONTH_CN = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];

export function toChinaMonth(m) {
  return `${MONTH_CN[m - 1]}月`;
}

export function toChinaDay(d) {
  if (d === 10) return '初十';
  if (d === 20) return '二十';
  if (d === 30) return '三十';
  return N_STR2[Math.floor(d / 10)] + N_STR1[d % 10];
}

/** 农历节日表：key = `${月}-${日}`（平月），除夕单独处理 */
export const LUNAR_FESTIVALS = {
  '1-1': '春节',
  '1-15': '元宵节',
  '2-2': '龙抬头',
  '5-5': '端午节',
  '7-7': '七夕',
  '7-15': '中元节',
  '8-15': '中秋节',
  '9-9': '重阳节',
  '12-8': '腊八节'
};

/**
 * 公历日期 → 农历显示信息
 * @param {number|Date} y 公历年（或 Date 对象；此时忽略 m/d）
 * @returns {{monthCn:string, dayCn:string, festival:string|null, lMonth:number, lDay:number, isLeap:boolean, lYear:number}}
 *          dayCn 规则：初一显示月名（如「正月」「闰六月」），其余显示日名；除夕显示「除夕」
 */
export function lunarDateInfo(y, m, d) {
  let date;
  if (y instanceof Date) { date = y; y = date.getFullYear(); m = date.getMonth() + 1; d = date.getDate(); }
  const l = solar2lunar(y, m, d);
  if (!l) return null;
  let festival = LUNAR_FESTIVALS[`${l.lMonth}-${l.lDay}`] || null;
  if (!l.isLeap && l.lMonth === 12 && l.lDay === monthDays(l.lYear, 12)) festival = '除夕';
  const monthCn = (l.isLeap ? '闰' : '') + toChinaMonth(l.lMonth);
  const dayCn = l.lDay === 1 ? monthCn : toChinaDay(l.lDay);
  return { monthCn, dayCn, festival, lMonth: l.lMonth, lDay: l.lDay, isLeap: l.isLeap, lYear: l.lYear };
}

/** 农历月日（用户设置生日的中文回显），如「腊月初八」「闰六月初二」 */
export function lunarText(lMonth, lDay, isLeap) {
  return (isLeap ? '闰' : '') + toChinaMonth(lMonth) + toChinaDay(lDay);
}
