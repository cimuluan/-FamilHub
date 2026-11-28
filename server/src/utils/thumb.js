/**
 * 缩略图缓存路径（云盘 / 影视模块共用）
 *
 * 缩略图由浏览器抓帧后 POST 回服务端缓存。抓帧规则变更（例如改抓 2 秒处的帧）
 * 时只需递增 THUMB_VER，旧缓存会自动失效并按新规则重建，无需删文件。
 */
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const CLOUD_ROOT = path.join(__dirname, '..', '..', 'cloud-storage');
export const THUMB_ROOT = path.join(CLOUD_ROOT, 'thumbs');

if (!fs.existsSync(THUMB_ROOT)) fs.mkdirSync(THUMB_ROOT, { recursive: true });

export const THUMB_VER = 'v2';
export const thumbPath = (id) => path.join(THUMB_ROOT, `${id}.${THUMB_VER}.jpg`);
