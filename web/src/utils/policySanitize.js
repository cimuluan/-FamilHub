import createDOMPurify from 'dompurify';

// 与 server/src/utils/policySanitize.js 同一规格（两边必须同步）。
// 服务端在发布/更新时净化，前端在渲染前再净化一次，用于兜底存量公告里的旧数据。
export const POLICY_ALLOWED_TAGS = [
  'p', 'br', 'strong', 'em', 'ul', 'ol', 'li', 'a', 'img',
  'span', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'u', 's', 'b', 'i',
  'blockquote', 'hr', 'code', 'pre', 'sub', 'sup',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'
];

const POLICY_ALLOWED_ATTR = ['href', 'src', 'alt', 'title', 'target', 'rel', 'width', 'height', 'style'];

const UNSAFE_CSS = /expression\s*\(|url\s*\(|@import|behavior\s*:|-moz-binding|javascript\s*:|vbscript\s*:|<|>|\\|\/\*/i;

export function isSafePolicyCss(value) {
  const s = String(value ?? '');
  if (!s || UNSAFE_CSS.test(s)) return false;
  return s.split(';').every((decl) => {
    if (!decl.trim()) return true;
    return /^\s*[a-z-]+\s*:\s*[^;{}]*$/i.test(decl);
  });
}

export function isSafePolicyAHref(value) {
  return /^https?:\/\//i.test(String(value ?? '').trim());
}

export function isSafePolicyImgSrc(value) {
  const s = String(value ?? '').trim();
  if (!s) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return /^https?:\/\//i.test(s);
  if (s.startsWith('//')) return false;
  return true;
}

// 浏览器里 dompurify 默认导出就是实例；无 window 时（Node 回归脚本）导出的是工厂函数。
const DOMPurify = typeof window !== 'undefined'
  ? (typeof createDOMPurify.sanitize === 'function' ? createDOMPurify : createDOMPurify(window))
  : null;

let hooked = false;
function ensureHook() {
  if (hooked || !DOMPurify) return;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (!node || typeof node.removeAttribute !== 'function') return;
    for (const attr of Array.from(node.attributes || [])) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name.startsWith('data-')) node.removeAttribute(attr.name);
    }
    if (node.hasAttribute('style') && !isSafePolicyCss(node.getAttribute('style'))) {
      node.removeAttribute('style');
    }
    if (node.tagName === 'A') {
      const href = node.getAttribute('href');
      if (href != null && !isSafePolicyAHref(href)) node.removeAttribute('href');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    if (node.tagName === 'IMG') {
      const src = node.getAttribute('src');
      if (src != null && !isSafePolicyImgSrc(src)) node.removeAttribute('src');
    }
  });
  hooked = true;
}

export function sanitizePolicyHtml(html) {
  const raw = String(html ?? '');
  // 无 DOM 环境（SSR / 异常兜底）退化为纯文本，绝不把原始 HTML 交给 v-html
  if (!DOMPurify) return raw.replace(/<[^>]*>/g, '');
  ensureHook();
  return DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: POLICY_ALLOWED_TAGS,
    ALLOWED_ATTR: POLICY_ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed'],
    FORBID_CONTENTS: ['script', 'style', 'iframe', 'object', 'embed'],
    RETURN_TRUSTED_TYPE: false
  });
}
