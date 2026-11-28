import { record } from '../utils/auditLog.js';
import { redact } from '../utils/redact.js';

/**
 * 操作日志中间件：拦所有 /api 请求，把「谁、什么时候、在哪、干了什么、结果如何」记下来。
 * 挂在路由之前，等响应 finish 时再落库 —— 这时 req.user 已被 auth() 填上，状态码和耗时也都有了。
 */

// 这些不记：健康检查、日志自查（否则递归）、SSE 长连接、高频轮询、缩略图
const IGNORE = [
  /^\/api\/health$/,
  /^\/api\/audit/,
  /^\/api\/realtime\//,
  /^\/api\/media\/version/,
  /^\/api\/media\/zip-progress/,
  /\/thumb$/
];

const MODULE_CN = {
  auth: '登录认证', policy: '政策公告', purchase: '购买征集', task: '任务中心',
  vote: '政策投票', album: '家庭相册', schedule: '家庭日程',
  accounting: '家庭记账', housework: '家务分工', message: '消息通知', user: '用户管理',
  config: '系统设置', feedback: '意见反馈', cloud: '家庭云盘', media: '影视模块',
  appupdate: '应用更新', audit: '操作日志', system: '系统管理',
  ai: 'AI公告'
};

const METHOD_CN = { GET: '查询', POST: '新增', PUT: '修改', PATCH: '修改', DELETE: '删除' };

// 具体动作名，命中不了再退回「方法+模块」
const ACTION_RULES = [
  [/^POST\s+\/api\/auth\/login$/, '登录'],
  [/^POST\s+\/api\/auth\/register$/, '注册账号'],
  [/^POST\s+\/api\/auth\/change-password$/, '修改密码'],
  [/^POST\s+\/api\/auth\/profile$/, '修改个人资料'],
  [/^POST\s+\/api\/auth\/avatar$/, '更换头像'],
  [/^POST\s+\/api\/auth\/set-birthday$/, '设置生日'],

  [/^POST\s+\/api\/cloud\/(private|family)\/upload$/, '上传文件'],
  [/^GET\s+\/api\/cloud\/file\/[^/]+\/download$/, '下载文件'],
  [/^DELETE\s+\/api\/cloud\/file\/[^/]+$/, '删除文件'],
  [/^PUT\s+\/api\/cloud\/file\/[^/]+\/rename$/, '重命名文件'],
  [/^PUT\s+\/api\/cloud\/file\/[^/]+\/move$/, '移动文件'],
  [/^POST\s+\/api\/cloud\/folders$/, '新建文件夹'],
  [/^DELETE\s+\/api\/cloud\/folders\/[^/]+$/, '删除文件夹'],
  [/^POST\s+\/api\/cloud\/scan$/, '扫描云盘'],

  [/^GET\s+\/api\/media\/download-zip$/, '下载影视合集'],
  [/^POST\s+\/api\/media\/prepare-zip$/, '打包影视合集'],
  [/^POST\s+\/api\/media\/progress$/, '保存播放进度'],
  [/^DELETE\s+\/api\/media\/progress$/, '清除播放进度'],

  [/^PUT\s+\/api\/user\/[^/]+\/role$/, '调整用户角色'],
  [/^PUT\s+\/api\/user\/[^/]+\/status$/, '禁用/启用账号'],
  [/^PUT\s+\/api\/user\/[^/]+\/reset-password$/, '重置他人密码'],
  [/^PUT\s+\/api\/user\/[^/]+\/cloud-quota$/, '调整云盘配额'],
  [/^PUT\s+\/api\/user\/[^/]+\/phone$/, '修改手机号'],
  [/^PUT\s+\/api\/user\/[^/]+\/birthday$/, '修改他人生日'],
  [/^PUT\s+\/api\/user\/[^/]+\/remark$/, '修改备注'],
  [/^PUT\s+\/api\/user\/[^/]+\/regenerate-code$/, '重置邀请码'],

  [/^POST\s+\/api\/system\/backup\/run$/, '立即备份数据库'],
  [/^PUT\s+\/api\/system\/backup\/config$/, '修改备份周期'],
  [/^GET\s+\/api\/system\/backup\/[^/]+\/download$/, '导出数据库备份'],
  [/^POST\s+\/api\/system\/backup\/[^/]+\/restore$/, '恢复数据库'],
  [/^DELETE\s+\/api\/system\/backup\/[^/]+$/, '删除数据库备份'],
  [/^POST\s+\/api\/system\/backup\/project\/run$/, '项目代码备份'],
  [/^GET\s+\/api\/system\/backup\/project\/[^/]+\/download$/, '导出项目备份'],
  [/^DELETE\s+\/api\/system\/backup\/project\/[^/]+$/, '删除项目备份'],

  [/^PUT\s+\/api\/ai\/policy\/settings$/, '修改AI接口配置'],
  [/^POST\s+\/api\/ai\/policy\/settings\/test$/, '测试AI接口'],
  [/^POST\s+\/api\/ai\/policy\/tasks$/, '新建AI任务'],
  [/^PUT\s+\/api\/ai\/policy\/tasks\/[^/]+$/, '修改AI任务'],
  [/^DELETE\s+\/api\/ai\/policy\/tasks\/[^/]+$/, '删除AI任务'],
  [/^POST\s+\/api\/ai\/policy\/tasks\/[^/]+\/run$/, '手动运行AI任务'],
  [/^POST\s+\/api\/ai\/policy\/drafts\/[^/]+\/approve$/, '审核通过AI草稿'],
  [/^POST\s+\/api\/ai\/policy\/drafts\/[^/]+\/reject$/, '拒绝AI草稿'],
  [/^POST\s+\/api\/ai\/policy\/generate$/, 'AI辅助写作']
];

// 敏感字段脱敏统一在 utils/redact.js，避免邮件授权码等键名漏匹配
function buildDetail(req) {
  const q = { ...req.query };
  let body = null;
  // 文件上传是 multipart，只记文件名不记内容
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    body = Object.keys(req.body).length ? req.body : null;
  }
  if (req.files?.length) {
    body = { files: req.files.slice(0, 20).map(f => f.originalname) };
  } else if (req.file) {
    body = { file: req.file.originalname };
  }
  if (!Object.keys(q).length && !body) return '';
  let s = JSON.stringify(redact({ query: q, body }));
  return s.length > 800 ? s.slice(0, 800) + '…' : s;
}

function resolveAction(method, path, module) {
  const sig = `${method} ${path}`;
  for (const [re, name] of ACTION_RULES) {
    if (re.test(sig)) return name;
  }
  const m = METHOD_CN[method] || method;
  return `${m}${MODULE_CN[module] || module || ''}`;
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || '';
}

export function auditMiddleware() {
  return (req, res, next) => {
    const url = req.originalUrl.split('?')[0];
    if (!url.startsWith('/api')) return next();
    if (IGNORE.some(re => re.test(url))) return next();

    const start = Date.now();
    const detail = buildDetail(req);

    res.on('finish', () => {
      try {
        const segs = url.replace(/^\/api\//, '').split('/');
        const module = segs[0] || '';
        record({
          user_id: req.user?.id ?? null,
          username: req.user?.username ?? null,
          role: req.user?.role ?? null,
          module,
          action: resolveAction(req.method, url, module),
          method: req.method,
          path: url,
          status: res.statusCode,
          duration: Date.now() - start,
          ip: clientIp(req),
          ua: String(req.headers['user-agent'] || '').slice(0, 200),
          source: 'api',
          detail
        });
      } catch {
        // 记日志本身绝不能把请求搞挂
      }
    });

    next();
  };
}
