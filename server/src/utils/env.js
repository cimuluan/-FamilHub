/**
 * 运行时密钥与 JWT 声明的统一加载入口（DEF-02 / P0-B，验收口径 SEC-09）
 *
 * 为什么单独成模块：
 *   ESM 的静态 import 会先于 app.js 的模块体执行，而写在 app.js 里的
 *   dotenv.config() 属于模块体语句 —— 等它跑起来时 auth.js 以及所有
 *   routes 早就加载完了。所以密钥加载必须放在鉴权依赖链的最上游，
 *   由本模块在 auth.js 之前完成。
 *
 * .env 路径按本文件位置推算（<server>/.env），与进程 cwd 无关，
 * 保证 SYSTEM 账户自启动、手动启动、隔离实例都读到同一份配置。
 */
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_PATH = path.join(__dirname, '..', '..', '.env');

// 不覆盖外部已注入的环境变量：方便多实例部署时统一注入同一密钥
dotenv.config({ path: ENV_PATH });

const raw = process.env.JWT_SECRET;

if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') < 32) {
  // 只报缺失 / 过短，绝不打印密钥内容
  throw new Error(
    '[SEC-09] JWT_SECRET 未配置或长度不足 32 字节。' +
    '请在 server/.env 写入至少 32 字节的密码学随机密钥后重启服务。'
  );
}
if (raw === 'familyhub-secret-key-2026') {
  throw new Error('[SEC-09] JWT_SECRET 仍是硬编码默认密钥，必须替换为随机强密钥。');
}

export const JWT_SECRET = raw;
export const JWT_ISSUER = 'familyhub';
export const JWT_AUDIENCE = 'familyhub-client';

/** 签发固定 HS256，并写入 issuer / audience */
export const JWT_SIGN_OPTIONS = {
  algorithm: 'HS256',
  issuer: JWT_ISSUER,
  audience: JWT_AUDIENCE
};

/** 校验固定 HS256（拒绝 alg=none / 算法混淆），并校验签发方与受众 */
export const JWT_VERIFY_OPTIONS = {
  algorithms: ['HS256'],
  issuer: JWT_ISSUER,
  audience: JWT_AUDIENCE
};
