import { db, verifyToken } from './middleware/auth.js';

// SSE 客户端连接池：userId -> Set<res>
const clients = new Map();

/**
 * 注册一个 SSE 客户端
 */
export function addClient(userId, res) {
  if (!clients.has(userId)) {
    clients.set(userId, new Set());
  }
  clients.get(userId).add(res);
  console.log(`[Realtime] Client connected: user ${userId} (total: ${countClients()})`);
}

/**
 * 移除一个 SSE 客户端
 */
export function removeClient(userId, res) {
  const set = clients.get(userId);
  if (set) {
    set.delete(res);
    if (set.size === 0) clients.delete(userId);
  }
  console.log(`[Realtime] Client disconnected: user ${userId} (total: ${countClients()})`);
}

function countClients() {
  let n = 0;
  for (const set of clients.values()) n += set.size;
  return n;
}

/**
 * 向指定用户推送事件
 */
export function sendToUser(userId, event, data) {
  const set = clients.get(userId);
  if (!set || set.size === 0) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of set) {
    try { res.write(payload); } catch (e) { /* connection broken, will be cleaned up */ }
  }
}

/**
 * 向所有在线用户广播事件
 */
export function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [userId, set] of clients) {
    for (const res of set) {
      try { res.write(payload); } catch (e) { /* skip */ }
    }
  }
}

/**
 * SSE 端点：/api/realtime/events?token=xxx
 */
export function setupRealtime(app) {
  app.get('/api/realtime/events', (req, res) => {
    // 从 query 参数认证
    const token = req.query.token;
    if (!token) {
      return res.status(401).json({ code: 401, message: '未登录' });
    }

    let userId;
    try {
      const decoded = verifyToken(token);
      const user = db.prepare('SELECT id, status FROM sys_user WHERE id = ?').get(decoded.id);
      if (!user || user.status === 0) {
        return res.status(401).json({ code: 401, message: '用户无效' });
      }
      userId = user.id;
    } catch (err) {
      return res.status(401).json({ code: 401, message: '登录已过期' });
    }

    // 设置 SSE headers
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('\n');

    // 注册客户端
    addClient(userId, res);

    // 心跳：每 30 秒发一次注释行，防止连接超时
    const heartbeat = setInterval(() => {
      try { res.write(': heartbeat\n\n'); } catch (e) { /* skip */ }
    }, 30000);

    // 清理
    req.on('close', () => {
      clearInterval(heartbeat);
      removeClient(userId, res);
    });
  });
}
