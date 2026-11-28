import sanitizeHtml from 'sanitize-html';

// 公告富文本白名单。规格必须与 web/src/utils/policySanitize.js 保持同步。
// 基础集合（需求指定）：p br strong em ul ol li a img
// 存量公告抽样补充：8 条公告里出现 20 个 span / 2 个 h2 / 2 个 div / 11 处 style，
// 若严格只留 9 个标签，字号与颜色会全部丢失（违反「保留旧公告富文本排版」）。
// 补充项均为无脚本执行能力的纯排版标签，style 属性另做危险 CSS 过滤。
export const POLICY_ALLOWED_TAGS = [
  'p', 'br', 'strong', 'em', 'ul', 'ol', 'li', 'a', 'img',
  'span', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'u', 's', 'b', 'i',
  'blockquote', 'hr', 'code', 'pre', 'sub', 'sup',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'
];

// 危险 CSS：JS 执行、外部资源注入、标签逃逸、注释绕过
const UNSAFE_CSS = /expression\s*\(|url\s*\(|@import|behavior\s*:|-moz-binding|javascript\s*:|vbscript\s*:|<|>|\\|\/\*/i;

export function isSafePolicyCss(value) {
  const s = String(value ?? '');
  if (!s || UNSAFE_CSS.test(s)) return false;
  return s.split(';').every((decl) => {
    if (!decl.trim()) return true;
    return /^\s*[a-z-]+\s*:\s*[^;{}]*$/i.test(decl);
  });
}

// a 只允许 http/https；img 允许 http/https 与站内相对路径
export function isSafePolicyAHref(value) {
  return /^https?:\/\//i.test(String(value ?? '').trim());
}

export function isSafePolicyImgSrc(value) {
  const s = String(value ?? '').trim();
  if (!s) return false;
  // 带协议的必须 http/https（挡住 javascript: / data: / vbscript:）
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return /^https?:\/\//i.test(s);
  // 协议相对 URL（//player.bilibili.com）不算站内，拒绝
  if (s.startsWith('//')) return false;
  // /uploads/a.png、./a.png、a.png、#anchor 视为站内相对路径
  return true;
}

const OPTIONS = {
  allowedTags: POLICY_ALLOWED_TAGS,
  allowedAttributes: {
    '*': ['style'],
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height']
  },
  allowedSchemes: ['http', 'https'],
  allowedSchemesByTag: { a: ['http', 'https'], img: ['http', 'https'] },
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  // script / style / iframe / object / embed 连内容一起删，避免脚本文本残留在正文里
  nonTextTags: ['script', 'style', 'iframe', 'object', 'embed', 'textarea', 'option', 'noscript'],
  transformTags: {
    '*': (tagName, attribs) => {
      for (const key of Object.keys(attribs)) {
        const lower = key.toLowerCase();
        // 删 on* 事件属性与 data-* 属性
        if (lower.startsWith('on') || lower.startsWith('data-')) delete attribs[key];
      }
      if (attribs.style != null && !isSafePolicyCss(attribs.style)) delete attribs.style;
      if (tagName === 'a') {
        if (attribs.href != null && !isSafePolicyAHref(attribs.href)) delete attribs.href;
        attribs.rel = 'noopener noreferrer';
      }
      if (tagName === 'img' && attribs.src != null && !isSafePolicyImgSrc(attribs.src)) {
        delete attribs.src;
      }
      return { tagName, attribs };
    }
  }
};

export function sanitizePolicyHtml(html) {
  return sanitizeHtml(String(html ?? ''), OPTIONS);
}
