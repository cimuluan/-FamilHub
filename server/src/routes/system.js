import express from 'express';
import { execFile } from 'child_process';
import { authSysAdmin } from '../middleware/auth.js';

const router = express.Router();
const IS_WIN = process.platform === 'win32';

// 内存记录最近一次已排定的电源操作（服务重启后丢失，cancel 无副作用可随时调）
let pending = null;

// 只允许预设延迟（秒），防止拼命令注入
const ALLOWED_DELAYS = [0, 60, 300, 600];

/**
 * 按平台构造电源命令（execFile + 参数数组，不经过 shell，避免命令注入）
 * Windows: shutdown /s|/r /t <秒> /c "<说明>"   /   shutdown /a
 * Linux  : shutdown -h|-r +<分钟>               /   shutdown -c
 *
 * 注意：Linux 的 shutdown 延迟单位是「分钟」，秒数向上取整；0 秒 = +0 立即执行。
 * 执行关机/重启需要 root 或 sudoers 免密授权，普通用户会得到权限错误，
 * 错误信息里会带上这条提示，方便定位（而不是像以前那样在 Linux 上直接报
 * "shutdown: invalid option -- /" 这类看不懂的错）。
 */
function powerCommand(action, delaySec) {
  if (action === 'cancel') {
    return IS_WIN
      ? { cmd: 'shutdown', args: ['/a'] }
      : { cmd: 'shutdown', args: ['-c'] };
  }
  if (IS_WIN) {
    const label = action === 'restart' ? '重启' : '关机';
    return {
      cmd: 'shutdown',
      args: [action === 'restart' ? '/r' : '/s', '/t', String(delaySec), '/c', `FamilyHub 服务器${label}`],
    };
  }
  const minutes = delaySec === 0 ? 0 : Math.max(1, Math.ceil(delaySec / 60));
  return {
    cmd: 'shutdown',
    args: [action === 'restart' ? '-r' : '-h', `+${minutes}`],
  };
}

function runPowerCommand(action, delaySec = 0) {
  return new Promise((resolve, reject) => {
    const { cmd, args } = powerCommand(action, delaySec);
    execFile(cmd, args, { windowsHide: IS_WIN, timeout: 10000 }, (err, stdout, stderr) => {
      if (!err) return resolve();
      const text = `${stderr || ''} ${err.message || ''}`;
      // 1116 / 1190 = Windows 上「没有进行中的关机计划 / 计划已存在」，空跑视为成功
      if (IS_WIN && /1116|1190/.test(text)) return resolve();
      // Linux 上 shutdown -c 在没有排定计划时也会报错，视为成功
      if (!IS_WIN && action === 'cancel' && /no scheduled|nothing to cancel|no such|not found/i.test(text)) return resolve();
      const hint = IS_WIN ? '' : '（Linux 下需要 root 权限或 sudoers 免密授权）';
      return reject(new Error(`${stderr || err.message}${hint}`));
    });
  });
}

// 触发关机（仅超管）
router.post('/shutdown', authSysAdmin(), async (req, res) => {
  const delay = Number(req.body?.delay);
  if (!ALLOWED_DELAYS.includes(delay)) {
    return res.status(400).json({ code: 400, message: '延迟仅支持 0 / 60 / 300 / 600 秒' });
  }
  try {
    await runPowerCommand('shutdown', delay);
    pending = { type: 'shutdown', delay, at: Date.now(), by: req.user.username };
    res.json({ code: 0, message: delay > 0 ? `服务器将在 ${delay} 秒后关机` : '服务器正在关机', data: pending });
  } catch (e) {
    res.status(500).json({ code: 500, message: '关机指令执行失败：' + e.message });
  }
});

// 触发重启（仅超管）
router.post('/restart', authSysAdmin(), async (req, res) => {
  const delay = Number(req.body?.delay);
  if (!ALLOWED_DELAYS.includes(delay)) {
    return res.status(400).json({ code: 400, message: '延迟仅支持 0 / 60 / 300 / 600 秒' });
  }
  try {
    await runPowerCommand('restart', delay);
    pending = { type: 'restart', delay, at: Date.now(), by: req.user.username };
    res.json({ code: 0, message: delay > 0 ? `服务器将在 ${delay} 秒后重启` : '服务器正在重启', data: pending });
  } catch (e) {
    res.status(500).json({ code: 500, message: '重启指令执行失败：' + e.message });
  }
});

// 取消已排定的关机/重启（Windows shutdown /a、Linux shutdown -c）
router.post('/cancel', authSysAdmin(), async (req, res) => {
  try {
    await runPowerCommand('cancel');
    pending = null;
    res.json({ code: 0, message: '已取消排定的关机/重启' });
  } catch (e) {
    res.status(500).json({ code: 500, message: '取消失败：' + e.message });
  }
});

// 查询状态（本次服务运行期内记录的排定操作）
router.get('/status', authSysAdmin(), (req, res) => {
  res.json({ code: 0, data: { pending } });
});

export default router;
