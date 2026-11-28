import express from 'express';
import { db, authSysAdmin } from '../middleware/auth.js';

const router = express.Router();

// Get all config (role >= 4)
router.get('/', authSysAdmin(), (req, res) => {
  const list = db.prepare('SELECT * FROM sys_config').all();
  res.json({ code: 0, data: list });
});

// Get public config (site name etc.)
router.get('/public', (req, res) => {
  const list = db.prepare("SELECT config_key, config_value FROM sys_config WHERE config_key IN ('site_name', 'allow_register', 'cloud_quota_gb')").all();
  const config = {};
  for (const item of list) {
    config[item.config_key] = item.config_value;
  }
  res.json({ code: 0, data: config });
});

// Update config (role >= 4)
router.put('/', authSysAdmin(), (req, res) => {
  const { configs } = req.body;
  if (!configs || typeof configs !== 'object') {
    return res.status(400).json({ code: 400, message: '请提供配置项' });
  }

  const update = db.prepare('UPDATE sys_config SET config_value = ? WHERE config_key = ?');
  for (const [key, value] of Object.entries(configs)) {
    update.run(String(value), key);
  }

  res.json({ code: 0, message: '配置更新成功' });
});

export default router;
