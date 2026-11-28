/**
 * 邮件授权码加密：独立 MAIL_SECRET + AES-256-GCM。
 * 缺密钥时返回 null，由调用方降级为 503，不让服务崩、不让明文落库。
 * MAIL_SECRET 在服务启动时从 server/.env 读入进程环境，修改后需重启后端。
 */
import crypto from 'node:crypto';
import './env.js';

const ALG = 'aes-256-gcm';
const MIN_BYTES = 32;
let warned = false;

function key() {
  const raw = process.env.MAIL_SECRET;
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') < MIN_BYTES) {
    if (!warned) {
      warned = true;
      console.warn('[Mail] MAIL_SECRET 未配置或不足 32 字节，邮件功能不可用（公告发布不受影响）');
    }
    return null;
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function hasMailSecret() {
  return key() !== null;
}

export function encryptSecret(plain) {
  const k = key();
  if (!k || plain == null || String(plain) === '') return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALG, k, iv);
  const encrypted = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), encrypted.toString('base64')].join(':');
}

export function decryptSecret(stored) {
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
