/**
 * 视频文件名解析工具 —— 影视自动分集的识别核心
 *
 * 负责把杂乱的视频文件名（含压制组标签、分辨率、产品编号、季/集标记）
 * 解析成结构化信息：作品名 / 季号 / 集号。
 * 同时支持阿拉伯数字与中文数字（一、二、十、十一、二十一 …）。
 */

/** 只处理这些视频格式，字幕(.srt/.ass)、图片、文档等一律忽略 */
const VIDEO_EXT_SET = new Set([
  '.mp4', '.m4v', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.f4v', '.webm',
  '.rmvb', '.rm', '.mpg', '.mpeg', '.ts', '.m2ts', '.mts', '.vob',
  '.3gp', '.asf', '.ogv', '.divx', '.dat', '.mk3d'
]);

export const VIDEO_EXTS = Array.from(VIDEO_EXT_SET);

/** 判断文件名是否为视频（只看扩展名） */
export function isVideo(name) {
  const m = String(name || '').toLowerCase().match(/\.[^.\\/]+$/);
  return !!m && VIDEO_EXT_SET.has(m[0]);
}

// ------------------------------------------------------------------
// 中文数字 -> 阿拉伯数字
// ------------------------------------------------------------------
const CN_DIGITS = {
  零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 两: 2, 贰: 2, 三: 3, 叁: 3,
  四: 4, 肆: 4, 五: 5, 伍: 5, 六: 6, 陆: 6, 七: 7, 柒: 7, 八: 8,
  捌: 8, 九: 9, 玖: 9
};
const CN_UNITS = {
  十: { v: 10, s: 1 }, 拾: { v: 10, s: 1 },
  百: { v: 100, s: 1 }, 佰: { v: 100, s: 1 },
  千: { v: 1000, s: 1 }, 仟: { v: 1000, s: 1 },
  万: { v: 10000, s: 2 }, 萬: { v: 10000, s: 2 }
};

/**
 * 把中文数字串转成阿拉伯数字，支持：一~九、十、十一、二十、二十一、一百二十三 …
 * 已是阿拉伯数字则直接返回。无法识别返回 null。
 */
export function cn2num(str) {
  if (str === null || str === undefined) return null;
  const s = String(str).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);

  let total = 0;   // 已进位的高位部分
  let prev = 0;    // 当前万级以下累加值
  let cur = 0;     // 当前待处理的数字
  let matched = false;
  let lastWasDigit = false; // 连续两个数字 -> 视为十位拼接（九九 = 99）

  for (const ch of s) {
    if (ch in CN_DIGITS) {
      cur = lastWasDigit ? cur * 10 + CN_DIGITS[ch] : CN_DIGITS[ch];
      lastWasDigit = true;
      matched = true;
    } else if (ch in CN_UNITS) {
      const unit = CN_UNITS[ch];
      // 「十」出现在开头时按 1×10 处理（十 -> 10，十一 -> 11）
      const digit = cur === 0 && !matched ? 1 : cur;
      if (unit.s <= 1) {
        prev += digit * unit.v;
      } else {
        prev = (prev + cur) * unit.v;
        total += prev;
        prev = 0;
      }
      cur = 0;
      lastWasDigit = false;
      matched = true;
    } else {
      return null; // 混入了非数字字符
    }
  }
  return matched ? total + prev + cur : null;
}

// ------------------------------------------------------------------
// 文本清洗
// ------------------------------------------------------------------

/** 全角标点/字母转成半角，统一分隔符 */
function toHalfWidth(s) {
  return String(s)
    .replace(/[\uFF01-\uFF5E]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .replace(/[【】]/g, (ch) => (ch === '【' ? '[' : ']'))
    .replace(/[（）]/g, (ch) => (ch === '（' ? '(' : ')'))
    .replace(/[，、]/g, ',');
}

/** 允许在词语两侧出现的分隔符（用于判定「独立词」边界） */
const BOUNDARY = /[\s\-_.,+~&()\[\]{}·、,，:：'"/\\|]/;

/** 删除作为独立词出现的噪声标签 */
function removeTokens(s, tokens) {
  if (!tokens.length) return s;
  const esc = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(
    `(^|[\\s\\-_.\\[\\]()~·,，、+&])(${esc.join('|')})(?=$|[\\s\\-_.\\[\\]()~·,，、+&])`,
    'gi'
  );
  return s.replace(re, '$1');
}

/** 常见的分辨率/编码/来源/字幕/站点标签 */
const JUNK_TAGS = [
  // 分辨率与画质
  '1080p', '1080i', '720p', '2160p', '1440p', '540p', '480p', '360p', '4k', '8k',
  'hdr', 'hdr10', 'sdr', '10bit', '8bit', 'hi10p', 'bluray', 'blueray', 'bd',
  'bdrip', 'brrip', 'webdl', 'web-dl', 'webrip', 'web', 'hdrip', 'hdtv', 'hddvd',
  'dvdrip', 'dvd', 'remux', 'rerip', 'repack', 'proper', 'amzn', 'nf', 'dsnp',
  // 编码与音轨
  'x264', 'x265', 'h264', 'h265', 'hevc', 'avc', 'aac', 'ac3', 'dts', 'flac',
  'mp3', 'lpcm', 'truehd', 'atmos', '5.1', '2.0', 'yuv420p10le',
  // 字幕语言 / 版本
  'chinese', 'chs', 'cht', 'gb', 'big5', 'subbed', 'subtitle', 'ass', 'srt',
  '内嵌字幕', '中英字幕', '中文字幕', '中日字幕', '中字', '字幕', '国语',
  '双语', '粤语', '日语', '简繁', '简体', '繁体', '外挂',
  // 画质描述 / 版本 / 来源词
  '高清', '超清', '蓝光', '标清', '修复', '加长版', '导演剪辑版', '完整版',
  '未删减', '抢先版', '先行版', '剧场版', 'tv版', '全集', '合集', '年度合集',
  '无码', '有码', '无修正', '原版', '正式版', '特别篇', 'sp', 'ova', 'oad',
  'pv', 'cm', '预告', '花絮', '彩蛋',
  // 压制组 / 站点短标（常见的独立短字母串）
  'yp', 'fhd', 'uhd', 'sd', 'mv', 'tv'
];

/**
 * 剥离文件名开头的前置标签。
 * 例如「中字无码-惩罚预备校1」->「惩罚预备校1」、「中字-OVA萝莉小千的开发日记」->「OVA萝莉小千的开发日记」
 * 这类标签是网站加的统一前缀，会干扰同一作品的归并，必须去掉。
 */
const LEADING_TAG_RE =
  /^(?:中字无码|中文字幕|中日字幕|中英字幕|简体中字|繁体中字|内嵌字幕|无码未删减|无码:未删减|未删减|无码|有码|高清无码|超清|高清|蓝光|国语|粤语|日语|中字|字幕)[\s\-_]*[\s\-_.,:/|]*/i;

/** 反复剥离开头可能出现的多个前置标签 */
function stripLeadingTags(s) {
  let out = String(s);
  let prev;
  do {
    prev = out;
    out = out.replace(LEADING_TAG_RE, '');
  } while (out !== prev && out.length);
  return out;
}

/** 产品编号类噪声：ABP-123 / snis311 / CAWD558 / YP_3923968430 */
function removeProductCodes(s) {
  return s.replace(/[A-Za-z]{1,6}[-_]?\d{3,}/g, ' ');
}

/** 长串纯数字 ID：_3923968430 */
function removeLongIds(s) {
  return s.replace(/[-_]?\d{5,}/g, ' ');
}

/** 清理残留下来的空括号与首尾分隔符 */
function cleanEdges(s) {
  return String(s)
    .replace(/[\[\]()【】（）{}]/g, ' ')
    .replace(/[\s\-_.,+~·、,，:：'"&|/\\]+$/g, '')
    .replace(/^[\s\-_.,+~·、,，:：'"&|/\\]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ------------------------------------------------------------------
// 季号 / 集号识别
// ------------------------------------------------------------------

/** 季号候选（按优先级） */
const SEASON_PATTERNS = [
  // 第 2 季 / 第二季 / 第2部
  /第\s*(\d{1,2}|[零一二三四五六七八九十百]+)\s*[季部]/
  // Season 2 / Season2 / SEASON-2
  , /(?:^|[\s._\-])season[\s._\-]*(\d{1,2}|[零一二三四五六七八九十百]+)(?!\d)/i
  // 独立的 S2（前面拿到 S01E02 的情形走不到这里）
  , /(?:^|[\s._\-])[Ss](\d{1,2})(?!\d)/
];

/**
 * 集号候选（按优先级，先匹配的优先）。
 * 组 1 固定为「数字原文」（阿拉伯数字或中文数字）。
 */
const EPISODE_PATTERNS = [
  // 第 3 集 / 第03集 / 第三集 / 第 12 话 / 第五回
  {
    re: /第\s*(\d{1,3}|[零一二三四五六七八九十百]+)\s*[集话話回章節节]/,
    loose: false
  },
  // EP12 / E12 / ep-12 / E.12
  {
    re: /(?:^|[\s._\-])[Ee][Pp]?[\s._\-]*(\d{1,3})(?!\d)|(?:^|[\s._\-])episode[\s._\-]*(\d{1,3})(?!\d)/i,
    loose: false
  },
  // [12] / 【12】 / (12) —— 括号内独立短数字，但排除 4 位的年份
  {
    re: /[\[(]\s*(\d{1,3})\s*[\])]/,
    loose: false
  },
  // 分隔符 + 结尾数字： " - 12" / "_12" / ".12"
  {
    re: /[\s._\-]+(\d{1,3})$/,
    loose: false
  },
  // 直接贴在结尾的 1~3 位数字："...第12" 已在上边，"...12"
  {
    re: /(\d{1,3})$/,
    loose: false
  }
];

/** 从正则组里取出可换算的数字（支持中文数字） */
function toNumber(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) {
    const n = parseInt(s, 10);
    return Number.isFinite(n) ? n : null;
  }
  return cn2num(s);
}

/**
 * 兜底：找字符串中「最后一个独立短数字」。
 * 场景： 《某剧3-演员名》、《某剧 03 演员》这类集号后面还跟着别的文字。
 * 约束：
 *  - 取 1~3 位（>=1），4 位以上视为年份/分辨率；
 *  - 前面必须是中文/分隔符/开头（防止把 3D、1080p 里的数字当集号）；
 *  - 后面不能紧跟英文字母（"3D"、"720p" 这类词内数字）。
 */
function lastStandaloneNumber(s) {
  const re = /(^|[^\d])(\d{1,3})(?=$|[^\d])/g;
  let m;
  let best = null;
  while ((m = re.exec(s)) !== null) {
    const value = Number(m[2]);
    if (!Number.isFinite(value) || value < 1) continue;
    const before = m[1] || '';                       // 前导边界字符
    const start = m.index + before.length;
    const after = s[start + m[2].length] || '';      // 跟随字符
    // "3D"：数字后面紧跟字母 -> 视作单词的一部分，跳过
    if (/[A-Za-z]/.test(after)) continue;
    // 开头且后面紧跟字母已被上一条排除；这里是正常的独立数字
    best = { value, start, raw: m[2], length: m[2].length };
  }
  return best;
}

/**
 * 解析视频文件名。
 * @param {string} rawName 含扩展名的文件名
 * @returns {{title:string, season:number, episode:number|null, confident:boolean}}
 *          confident=false 表示没能识别出集号，应归入「未识别」分组。
 */
export function parseMediaName(rawName) {
  const original = String(rawName || '');
  // 1) 去掉扩展名
  let s = toHalfWidth(original.replace(/\.[^.\\/]+$/, ''));
  let season = null;
  let episode = null;
  let cutIndex = null;   // 集号在字符串中的起始位置（用于截取标题）

  // 2) 剥离会遮挡集号的噪声
  s = removeLongIds(s);
  s = removeProductCodes(s);
  s = stripLeadingTags(s);
  s = removeTokens(s, JUNK_TAGS);
  s = stripLeadingTags(s);
  s = toHalfWidth(s).replace(/\s{2,}/g, ' ').trim();
  const cleanedFull = s; // 供「是否带显式集号标记」的判断使用

  // 文件名开头的序号前缀，例如 "1-心动小房东第01集" 里的 1。
  // 有些片源把「第01集」写死在每集上，真正的顺序藏在这个前缀里，
  // 分组时若发现同一部剧集号全部重复，就会改用它来确定顺序。
  const leadMatch = s.match(/^(\d{1,3})(?!\d)[\s._\-]+/);
  const lead = leadMatch ? Number(leadMatch[1]) : null;

  // 3) S01E02 连写：一次拿到季 + 集
  let m = s.match(/(?:^|[\s._\-])S(\d{1,2})[\s._\-]*E(\d{1,3})(?!\d)/i);
  if (m) {
    season = Number(m[1]);
    episode = Number(m[2]);
    const at = s.indexOf(m[0]);
    cutIndex = at >= 0 ? at : null;
  } else {
    // 4) 单独的季号
    for (const re of SEASON_PATTERNS) {
      const sm = s.match(re);
      if (!sm) continue;
      const n = toNumber(sm[1]);
      if (n === null || Number.isNaN(n)) continue;
      season = n;
      const at = s.indexOf(sm[0]);
      if (at >= 0) s = s.slice(0, at) + ' ' + s.slice(at + sm[0].length);
      break;
    }

    // 5) 集号
    for (const { re } of EPISODE_PATTERNS) {
      const em = s.match(re);
      if (!em) continue;
      // 正则里可能有 alternate 分支（episode），取第一个非空的数字组
      const rawGroup = em.slice(1).find((g) => g !== undefined);
      const n = toNumber(rawGroup);
      if (n === null || Number.isNaN(n)) continue;
      episode = n;
      const at = s.indexOf(em[0]);
      cutIndex = at >= 0 ? at : null;
      break;
    }

    // 6) 兜底：没命中任何显式集号模式时，尝试「最后一个独立短数字」
    if (episode === null) {
      const last = lastStandaloneNumber(s);
      if (last) {
        episode = last.value;
        cutIndex = last.start;
      }
    }
  }

  // 7) 标题 = 集号之前的部分（后面的演员名/编号自然被丢弃）
  let title = s;
  if (episode !== null && cutIndex !== null && cutIndex >= 0) {
    title = s.slice(0, cutIndex);
  }

  title = cleanEdges(removeTokens(title, JUNK_TAGS));
  // 连续分隔符收尾整理
  title = cleanEdges(title.replace(/[\s._\-]{2,}/g, ' '));

  // 只有当文件名里带了显式集号标记（第X集 / EXX / SXXEXX）时，才剥掉开头的
  // 序号前缀："1-心动小房东第01集" -> "心动小房东"，保证同一部剧能归并到一起。
  // 没有显式标记时不处理，避免误伤「2 Broke Girls」这类以数字开头的英文作品名。
  const hasExplicitEp = /第\s*(\d{1,3}|[零一二三四五六七八九十百]+)\s*[集话話回章節节]/.test(cleanedFull)
    || /(?:^|[\s._\-])[Ee][Pp]?[\s._\-]*\d{1,3}(?!\d)/.test(cleanedFull)
    || /(?:^|[\s._\-])S\d{1,2}[\s._\-]*E\d{1,3}(?!\d)/i.test(cleanedFull);
  if (hasExplicitEp) {
    const stripped = title.replace(/^\d{1,3}(?!\d)[\s._\-]+/, '');
    if (stripped) title = cleanEdges(stripped);
  }

  if (!title) {
    // 标题被吃干净了（例如整串都是噪声）-> 视为识别失败
    return { title: '', season: season || 1, episode, lead, confident: false };
  }

  return {
    title,
    season: season && season > 0 ? season : 1,
    episode,
    lead,
    confident: episode !== null && episode >= 1
  };
}

/** 生成分组 key：归一化后的「作品名 + 季」 */
export function groupKey(title, season = 1) {
  const t = String(title || '')
    .toLowerCase()
    .replace(/[\s\-_.,·、,，:：'"()\[\]【】（）]/g, '')
    .trim();
  return `${t}#S${season || 1}`;
}
