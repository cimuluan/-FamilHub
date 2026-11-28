/**
 * AI API Key 加密（2026-11-28）：独立 AI_SECRET + AES-256-GCM。
 * 与 mailCrypto 同构但密钥独立：邮件授权码和 AI Key 分开轮换，互不牵连。
 * 缺密钥时返回 null，由调用方降级为 503（设置页不能保存 Key，公告人工发布不受影响）。
 * AI_SECRET 在服务启动时从 server/.env 读入进程环境，修改后需重启后端。
 */
import crypto from 'node:crypto';
import './env.js';

const ALG = 'aes-256-gcm';
const MIN_BYTES = 32;
let warned = false;

function key() {
  const raw = process.env.AI_SECRET;
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') < MIN_BYTES) {
    if (!warned) {
      warned = true;
      console.warn('[AI] AI_SECRET 未配置或不足 32 字节，AI Key 无法保存（其余功能不受影响）');
    }
    return null;
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function hasAiSecret() {
  return key() !== null;
}

export function encryptAiSecret(plain) {
  const k = key();
  if (!k || plain == null || String(plain) === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALG, k, iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
}

export function decryptAiSecret(stored) {
  const k = key();
  if (!k || typeof stored !== 'string') return null;
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const encrypted = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv(ALG, k, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
