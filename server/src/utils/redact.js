/**
 * 请求审计脱敏（2026-11-25）
 * 与 process-manager.cjs 的 redactLog() 是两套：这里只处理进入操作日志的 query/body。
 * 邮件配置里的授权码必须用完整键名匹配，避免 auth_code / smtp_auth_code 漏网。
 */
const SENSITIVE_KEY = /^(password|passwd|oldpassword|newpassword|confirmpassword|token|authorization|secret|auth_code|smtp_auth_code|mail_secret|mailsecret|api_key|apikey|ai_secret|aisecret)$/i;

export function redact(value, depth = 0) {
  if (depth > 4 || value == null) return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) ? '***' : redact(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 200) return value.slice(0, 200) + '…';
  return value;
}
