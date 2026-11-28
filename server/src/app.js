import express from 'express';
import { corsMiddleware, corsLoggingMiddleware } from './middleware/cors.js';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import portTools from './utils/portTools.cjs';
const { clearPort } = portTools;
import { setupRealtime } from './realtime.js';
import { auditMiddleware } from './middleware/audit.js';
import { db } from './middleware/auth.js';
import { startRetention } from './utils/auditLog.js';
import { runMigrations } from './utils/migrations.js';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 8766;

// 启动前清理端口残留进程（跨平台，见 utils/portTools.cjs）
function killPortOccupier(port) {
  try {
    for (const pid of clearPort(port)) {
      console.log(`[Startup] Killed process ${pid} on port ${port}`);
    }
  } catch (e) {
    // 命令缺失 / 无权限都视为端口空闲，不阻断服务启动
    console.warn('[Startup] 端口清理跳过:', e.message);
  }
}

killPortOccupier(PORT);

// Middleware
app.use(corsMiddleware());
// 日志中间件必须紧跟 cors()、在所有路由之前；SSE 的 token 在 query 里，只记 req.path
app.use(corsLoggingMiddleware());
// 基础安全响应头：本轮最小集合，不上整套 CSP
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// 结构迁移：让历史库在启动时自动升级（幂等，失败仅告警不阻断启动）
runMigrations(db);

// Static files for uploads
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

// 操作日志：挂在所有 /api 路由之前，响应结束时落库 + 落文件
app.use('/api', auditMiddleware());
startRetention();

// Routes
import authRoutes from './routes/auth.js';
import policyRoutes from './routes/policy.js';
import purchaseRoutes from './routes/purchase.js';
import taskRoutes from './routes/task.js';
import voteRoutes from './routes/vote.js';
import albumRoutes from './routes/album.js';
import scheduleRoutes from './routes/schedule.js';
import accountingRoutes from './routes/accounting.js';
import budgetRoutes from './routes/budget.js';
import houseworkRoutes from './routes/housework.js';
import messageRoutes from './routes/message.js';
import userRoutes from './routes/user.js';
import configRoutes from './routes/config.js';
import feedbackRoutes from './routes/feedback.js';
import cloudRoutes from './routes/cloud.js';
import mediaRoutes from './routes/media.js';
import privacyRoutes from './routes/privacy.js';
import appupdateRoutes from './routes/appupdate.js';
import softwareRoutes from './routes/software.js';
import auditRoutes from './routes/audit.js';
import mailRoutes from './routes/mail.js';
import mailSettingsRoutes from './routes/mailSettings.js';
import cinemaVersionRoutes from './routes/cinemaversion.js';
import worklogRoutes from './routes/worklog.js';
import systemRoutes from './routes/system.js';
import backupRoutes from './routes/backup.js';
import cartRoutes from './routes/cart.js';
import aiPolicyRoutes from './routes/aiPolicy.js';
import { startBirthdayJob } from './utils/birthdayJob.js';
import { startMailWorker } from './utils/mailer.js';
import { startBackupScheduler } from './utils/dbBackup.js';
import { startAiPolicyScheduler } from './utils/aiPolicy.js';

app.use('/api/auth', authRoutes);
app.use('/api/worklog', worklogRoutes);
app.use('/api/policy', policyRoutes);
app.use('/api/purchase', purchaseRoutes);
app.use('/api/task', taskRoutes);
app.use('/api/vote', voteRoutes);
app.use('/api/album', albumRoutes);
app.use('/api/schedule', scheduleRoutes);
app.use('/api/accounting', accountingRoutes);
app.use('/api/budget', budgetRoutes);
app.use('/api/housework', houseworkRoutes);
app.use('/api/message', messageRoutes);
app.use('/api/user', userRoutes);
app.use('/api/config', configRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/cloud', cloudRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/privacy', privacyRoutes);
app.use('/api/appupdate', appupdateRoutes);
app.use('/api/software', softwareRoutes);
app.use('/api/audit', auditRoutes);
// 邮箱管理单独 auth(4)，必须先于站内 /api/mail 挂载
app.use('/api/mail/settings', mailSettingsRoutes);
app.use('/api/mail', mailRoutes);
app.use('/api/cinema-version', cinemaVersionRoutes);
// 数据库备份全组 auth(4)，必须先于 /api/system 挂载
app.use('/api/system/backup', backupRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/cart', cartRoutes);
// AI 公告：全组严格超管（仅 /generate 为 auth(3)），人工生成不落库
app.use('/api/ai/policy', aiPolicyRoutes);

// 生日提醒：每天自动给非普通用户发「谁的生日到了」
startBirthdayJob();
// 公告邮件队列：低频兜底消费，失败不影响其它功能
startMailWorker();
// 自动备份调度：60s 轮询「上次成功 + 周期」，off 时空转
startBackupScheduler(db);
// AI 公告调度：60s 轮询到点任务，总开关关闭时空转
startAiPolicyScheduler();

// Realtime SSE
setupRealtime(app);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'FamilyHub Server is running' });
});

// 未匹配的 /api/* 一律返回 JSON 404，不回退 Express 默认 HTML 页面；
// 放在全部 API 路由之后，不影响静态文件与前端路由。
app.use('/api', (req, res) => {
  res.status(404).json({ code: 404, message: '接口不存在' });
});

// Error handler
app.use((err, req, res, next) => {
  console.error('[Error]', err.message);
  res.status(err.status || 500).json({
    code: err.status || 500,
    message: err.message || '服务器内部错误'
  });
});

const server = app.listen(PORT, () => {
  console.log(`[FamilyHub Server] Running on http://localhost:${PORT}`);
});

// Node 18+ 默认 requestTimeout=300s：大文件上传超过 5 分钟会被服务器直接
// 掐断连接（表现为「传到一半失败」）。家用内网无此安全顾虑，关闭请求超时；
// headersTimeout 只管收到请求头，不受影响。
server.requestTimeout = 0;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`[FamilyHub Server] Port ${PORT} is still in use. Retrying...`);
    killPortOccupier(PORT);
    setTimeout(() => {
      app.listen(PORT, () => {
        console.log(`[FamilyHub Server] Running on http://localhost:${PORT}`);
      });
    }, 1000);
  } else {
    console.error('[FamilyHub Server] Error:', err.message);
  }
});
