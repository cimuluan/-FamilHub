/**
 * 私有云盘 · 影视模块
 *
 * 提供「自动分集」能力：
 *   GET /api/media/library      递归扫描指定目录下的全部视频文件，按作品名+季归集，集数升序
 *   GET /api/media/folders-tree 返回完整文件夹树（带完整路径），供前端选择扫描根目录
 *
 * 只处理视频格式，字幕(.srt/.ass)、图片、压缩包等一律忽略。
 */
import express from 'express';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
// archiver v8 为纯 ESM，按类使用：new ZipArchive(options)
import { ZipArchive } from 'archiver';
import { db, auth } from '../middleware/auth.js';
import { isVideo, parseMediaName, groupKey, VIDEO_EXTS } from '../utils/videoMeta.js';
import { CLOUD_ROOT, thumbPath } from '../utils/thumb.js';
import { verifyPrivacyToken } from './privacy.js';
import { broadcast } from '../realtime.js';

const router = express.Router();

// 手动合集 / 手动分集列兜底（本模块可能早于 runMigrations 加载）
try {
  const cols = db.prepare('PRAGMA table_info(cloud_file)').all().map((c) => c.name);
  for (const [col, ddl] of [
    ['series_title', 'TEXT'],
    ['series_season', 'INTEGER'],
    ['episode_no', 'INTEGER'],
    // 共享审核状态：0=待审核 1=已通过 2=已拒绝（仅 is_shared=1 的文件有含义）
    ['share_status', "INTEGER NOT NULL DEFAULT 0"]
  ]) {
    if (!cols.includes(col)) {
      db.prepare(`ALTER TABLE cloud_file ADD COLUMN ${col} ${ddl}`).run();
      console.log(`[DB] cloud_file.${col} 已补充`);
    }
  }
} catch (e) {
  console.log('[DB] manual series columns skipped:', e.message);
}

/** 构建一个云盘内所有文件夹的 id 索引与父子关系 */
function buildFolderTree(driveType, ownerId) {
  const rows = db
    .prepare(
      'SELECT id, name, parent_id FROM cloud_folder WHERE drive_type = ? AND drive_user_id = ? ORDER BY name'
    )
    .all(driveType, ownerId);

  const byId = new Map();
  const children = new Map(); // parentId(or 'root') -> [folder,...]
  for (const f of rows) {
    byId.set(f.id, f);
    const key = f.parent_id == null ? 'root' : f.parent_id;
    if (!children.has(key)) children.set(key, []);
    children.get(key).push(f);
  }
  return { byId, children };
}

/** 深度优先收集某个文件夹及其所有后代 id（含自身） */
function collectDescendants(rootId, children) {
  const out = new Set();
  if (rootId == null) return out;
  const stack = [rootId];
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id)) continue;
    out.add(id);
    for (const c of children.get(id) || []) stack.push(c.id);
  }
  return out;
}

/** 组装人类可读路径：视频/片 */
function folderPath(id, byId) {
  const parts = [];
  let cur = byId.get(id);
  let guard = 0;
  while (cur && guard++ < 32) {
    parts.unshift(cur.name);
    cur = cur.parent_id != null ? byId.get(cur.parent_id) : null;
  }
  return parts.join('/');
}

/** 前端传入的 folderId 归一化：空/null/root/0 都视为「整个云盘」 */
function normalizeRootId(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (!s || s === 'null' || s === 'root' || s === '0' || s === 'undefined') return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// ---------------- 文件夹树（用于选择扫描范围） ----------------
router.get('/folders-tree', auth(2), (req, res) => {
  let ownerId = req.user.id;
  if (req.query.userId) {
    if (req.user.role < 3) {
      return res.status(403).json({ code: 403, message: '无权限查看他人云盘' });
    }
    ownerId = Number(req.query.userId);
  }
  const { byId } = buildFolderTree('private', ownerId);
  const list = Array.from(byId.values()).map((f) => ({
    id: f.id,
    name: f.name,
    parent_id: f.parent_id,
    path: folderPath(f.id, byId)
  }));
  list.sort((a, b) => a.path.localeCompare(b.path, 'zh'));
  res.json({ code: 0, data: list });
});

/**
 * 解析调用者与目标用户 + 扫描范围。
 * 返回 null 表示无权限（前端会收到 403）。
 */
function resolveScope(req) {
  let ownerId = req.user.id;
  if (req.query.userId) {
    if (req.user.role < 3) return null;
    ownerId = Number(req.query.userId);
  }
  const { byId, children } = buildFolderTree('private', ownerId);
  const scopeFolderId = normalizeRootId(req.query.folderId);
  let scopeIds = null;
  if (scopeFolderId != null) {
    scopeIds = collectDescendants(scopeFolderId, children);
    if (scopeIds.size === 0) scopeIds.add(scopeFolderId);
  }
  return { ownerId, byId, children, scopeFolderId, scopeIds };
}

/** 生成 SQL 片段：只命中视频扩展名 */
function videoExtCondition(column = 'file_name') {
  return VIDEO_EXTS.map(() => `LOWER(${column}) LIKE ?`).join(' OR ');
}
// 注意：VIDEO_EXTS 的元素本身带点（'.mp4'），这里只加 % 通配前缀即可
const videoExtParams = () => VIDEO_EXTS.map((e) => `%${e}`);

// ---------------- 影视库：递归扫描 + 自动分集 ----------------
/**
 * 扫描并分组，返回 { scope, video_exts, stats, groups }；无权限返回 null
 * @param {boolean} opts.privacy true = 只扫 is_privacy=1 的文件（隐私影视空间），
 *                                false/缺省 = 只扫普通文件。两种模式互斥，隐私文件绝不混入普通库。
 *                                隐私模式的分组 key 加 prv_ 前缀，避免与普通库同名作品撞 key。
 * @param {boolean} opts.shared true = 共享片库：扫全站 is_shared=1 且审核通过的文件（含审核通过的隐私片，
 *                                隐私片一旦审核通过即对全家开放），不限属主（影院站「别人上传的合集」）。与 privacy 互斥。
 */
function buildLibrary(req, { privacy = false, shared = false } = {}) {
  let ownerId = req.user.id;
  let byId = new Map();
  let scopeFolderId = null;
  let scopeIds = null;
  if (!shared) {
    const scope = resolveScope(req);
    if (!scope) return null;
    ({ ownerId, byId, scopeFolderId, scopeIds } = scope);
  }
  let sql = `
    SELECT f.*, u.username AS uploader_name
    FROM cloud_file f
    LEFT JOIN sys_user u ON f.uploader_id = u.id
  `;
  const params = [];
  if (shared) {
    // 共享片库只展示「审核通过」的文件；待审/被拒的绝不外流（审核通过的隐私片也对全家开放）
    sql += ` WHERE f.drive_type = 'private' AND f.is_shared = 1 AND f.share_status = 1`;
  } else {
    sql += ` WHERE f.drive_type = 'private' AND f.drive_user_id = ? AND f.is_privacy = ?`;
    params.push(ownerId, privacy ? 1 : 0);
    if (scopeIds) {
      sql += ` AND f.folder_id IN (${Array.from(scopeIds).map(() => '?').join(',')})`;
      params.push(...scopeIds);
    }
  }

  const rows = db.prepare(sql).all(...params);

  // 只保留视频文件：字幕/图片/压缩包/文档一概忽略
  const videos = rows.filter((r) => isVideo(r.file_name));

  const groupsMap = new Map();
  let autoNumbered = 0;

  const byName = (a, b) => String(a.file_name).localeCompare(String(b.file_name), 'zh');

  for (const v of videos) {
    const parsed = parseMediaName(v.file_name);
    const folderFull = v.folder_id != null && byId.has(v.folder_id) ? folderPath(v.folder_id, byId) : '';

    // 手动合集优先：series_title 非空 = 用户人工指定的作品名，覆盖文件名解析
    const manualTitle = String(v.series_title || '').trim();
    // 手动集号优先：episode_no 非空 = 用户人工指定的集号（自动识别出错时人工纠偏）
    const epOverride = v.episode_no != null && Number.isFinite(Number(v.episode_no)) && Number(v.episode_no) > 0
      ? Number(v.episode_no) : null;

    // 没有识别出作品名时（多为单集影片），用「去掉扩展名的文件名」兜底，
    // 这样单集影片也能成为一个作品集合，改名后即可并进同名作品里。
    const title = manualTitle
      || parsed.title
      || String(v.file_name).replace(/\.[^.\\/]+$/, '').trim()
      || v.file_name;
    const season = manualTitle
      ? (Number(v.series_season) > 0 ? Number(v.series_season) : 1)
      : (parsed.season && parsed.season > 0 ? parsed.season : 1);

    const item = {
      id: v.id,
      file_name: v.file_name,
      file_size: v.file_size,
      create_time: v.create_time,
      uploader_name: v.uploader_name,
      shared: v.is_shared ? 1 : 0,
      share_status: Number(v.share_status) || 0,
      episode: epOverride !== null ? epOverride : (parsed.confident ? parsed.episode : null),
      lead: parsed.lead ?? null,
      auto: false,                 // true = 文件本身没有集号，由系统续号
      manual: !!(manualTitle || epOverride !== null), // true = 人工指定过作品名或集号
      folder_id: v.folder_id,
      folder_path: folderFull,
      has_thumb: fs.existsSync(thumbPath(v.id)) ? 1 : 0
    };

    // 隐私空间的分组 key 加前缀：与普通库同名作品也互不干扰，播放页靠前缀识别隐私模式
    const key = (privacy ? 'prv_' : '') + groupKey(title, season);
    if (!groupsMap.has(key)) {
      groupsMap.set(key, { key, title, season, episodes: [], hasManual: false });
    }
    if (item.manual) groupsMap.get(key).hasManual = true;
    groupsMap.get(key).episodes.push(item);
  }

  // 每个分组：按集号升序；无集号的排在后面并自动续号；统计总数/缺集
  const groups = Array.from(groupsMap.values())
    .map((g) => {
      const episodes = g.episodes.slice();

      // 有些片源把「第XX集」写死在每个文件上，真正的顺序藏在文件名开头的序号里
      // （例：1~6-心动小房东第01集 —— 六集的 第01集 完全一样）。
      // 检测到同一部剧集号全部重复、且各文件开头序号互不相同时，改用它来确定集号。
      // 注意：只在「本来就写了集号」的那批文件里判断，
      // 否则组里混进一个无集号的文件就会让消歧条件失效、集号全部退化成同一个数。
      const numbered = episodes.filter((e) => e.episode !== null);
      const nums = numbered.map((e) => e.episode);
      const allIdentical = numbered.length > 1 && nums.every((n) => n === nums[0]);
      // 人工指定过集号的（手动合集）不参与消歧：用户的编号优先，系统不擅自改
      if (allIdentical && !numbered.some((e) => e.manual)) {
        const leads = numbered.map((e) => e.lead);
        if (leads.every((l) => typeof l === 'number') && new Set(leads).size === numbered.length) {
          numbered.forEach((e, i) => {
            e.episode = leads[i];
          });
        }
      }

      // 有集号的在前（升序），没集号的在后（按文件名），保证连播顺序稳定
      episodes.sort((a, b) => {
        if (a.episode !== null && b.episode !== null) return a.episode - b.episode || byName(a, b);
        if (a.episode !== null) return -1;
        if (b.episode !== null) return 1;
        return byName(a, b);
      });

      // 缺集统计只看「文件名里本来就写了集号」的那些
      const explicit = episodes.filter((e) => e.episode !== null).map((e) => e.episode);
      const missing = [];
      if (explicit.length > 1) {
        const present = new Set(explicit);
        for (let i = Math.min(...explicit); i <= Math.max(...explicit); i++) {
          if (!present.has(i)) missing.push(i);
        }
      }

      // 没写集号的（单集 / 命名不规则）：接在已有最大集号后面依次编号
      let cursor = explicit.length ? Math.max(...explicit) : 0;
      for (const e of episodes) {
        if (e.episode === null) {
          cursor += 1;
          e.episode = cursor;
          e.auto = true;
          autoNumbered += 1;
        }
      }

      const numbers = episodes.map((e) => e.episode);
      const folders = new Set(episodes.map((e) => e.folder_path).filter(Boolean));
      // 本组合集的共享审核状态（自己片库/影院「我的投稿」展示用）：
      // 有已通过 → 1；否则有被拒 → 2；否则有待审 → 0；没共享过 → -1
      // （被拒文件已下架 is_shared=0，但保留 share_status=2 供属主查看原因）
      const shareFlags = episodes
        .filter((e) => e.shared || Number(e.share_status) === 2)
        .map((e) => e.share_status);
      const sharedStatus = !shareFlags.length
        ? -1
        : shareFlags.includes(1) ? 1
        : shareFlags.includes(2) ? 2
        : 0;
      return {
        key: g.key,
        title: g.title,
        season: g.season,
        manual: !!g.hasManual,           // true = 含人工指定的作品名/集号（手动合集）
        shared: !!shared,
        sharedStatus,
        uploaders: Array.from(new Set(episodes.map((e) => e.uploader_name).filter(Boolean))),
        count: episodes.length,
        total_size: episodes.reduce((s, e) => s + (e.file_size || 0), 0),
        episode_from: numbers.length ? Math.min(...numbers) : null,
        episode_to: numbers.length ? Math.max(...numbers) : null,
        numbered: explicit.length > 0,        // 是否有文件自带集号
        auto_count: episodes.filter((e) => e.auto).length,
        missing: missing.length <= 50 ? missing : [],
        folders: Array.from(folders),
        episodes
      };
    })
    // 剧集多的排前面，同数量按名字
    .sort((a, b) => b.count - a.count || String(a.title).localeCompare(String(b.title), 'zh'));

  const recognizedCount = groups.reduce((s, g) => s + g.count, 0);

  return {
    scope: {
      folder_id: scopeFolderId,
      folder_name: scopeFolderId != null && byId.has(scopeFolderId)
        ? folderPath(scopeFolderId, byId)
        : '整个私有云盘'
    },
    video_exts: VIDEO_EXTS,
    stats: {
      scanned_files: rows.length,
      videos: videos.length,
      recognized: recognizedCount,
      auto_numbered: autoNumbered,
      groups: groups.length
    },
    groups
  };
}

// Lv.1 普通用户也可以进影院看共享片库（shared=1 只返回审核通过的，他人云盘仍受限）
router.get('/library', auth(1), (req, res) => {
  const data = String(req.query.shared) === '1'
    ? buildLibrary(req, { shared: true })
    : buildLibrary(req);
  if (!data) return res.status(403).json({ code: 403, message: '无权限查看他人云盘' });
  res.json({ code: 0, data });
});

/** 单个合集详情：影视播放页按 key 直达，刷新/分享链接都能用 */
router.get('/series', auth(1), (req, res) => {
  const data = String(req.query.shared) === '1'
    ? buildLibrary(req, { shared: true })
    : buildLibrary(req);
  if (!data) return res.status(403).json({ code: 403, message: '无权限查看他人云盘' });
  const key = String(req.query.key || '');
  const group = data.groups.find((g) => g.key === key);
  if (!group) {
    return res.status(404).json({ code: 404, message: '该影视合集不存在，可能已被删除或改名' });
  }
  res.json({ code: 0, data: { group, videoCount: data.stats.videos } });
});

// ---------------- 共享片库（影院站）：把私有盘视频分享给全站用户 ----------------
/**
 * POST /api/media/share  body: { fileIds: [], title? }
 * - 仅能分享自己私有盘里的文件；隐私片（is_privacy=1）也可以投稿，审核通过后对全家开放
 * - 可选 title：统一指定作品名（写入 series_title），命名不规整的文件也能归进同一部剧
 */
/**
 * GET /api/media/my-files
 * 我的片库全部视频文件（含隐私片，只给属主自己），供影院投稿「从我的片库导入」选择
 */
router.get('/my-files', auth(2), (req, res) => {
  const rows = db.prepare(
    `SELECT id, file_name, file_size, folder_id, is_privacy, is_shared, share_status, create_time
     FROM cloud_file
     WHERE drive_type = 'private' AND drive_user_id = ? AND (${videoExtCondition('file_name')})
     ORDER BY create_time DESC`
  ).all(req.user.id, ...videoExtParams());
  res.json({ code: 0, data: rows });
});

router.post('/share', auth(2), (req, res) => {
  const { fileIds, title } = req.body || {};
  const ids = Array.isArray(fileIds) ? fileIds.map(Number).filter(Number.isFinite) : [];
  if (!ids.length) return res.status(400).json({ code: 400, message: '缺少 fileIds' });
  const upd = db.prepare(
    "UPDATE cloud_file SET is_shared = 1, share_status = 0 WHERE id = ? AND drive_type = 'private' AND drive_user_id = ?"
  );
  let n = 0;
  const tx = db.transaction(() => {
    for (const id of ids) n += upd.run(id, req.user.id).changes;
  });
  tx();
  if (title && String(title).trim()) {
    const t = String(title).trim().slice(0, 100);
    const st = db.prepare(
      "UPDATE cloud_file SET series_title = ? WHERE id = ? AND drive_type = 'private' AND drive_user_id = ?"
    );
    const tx2 = db.transaction(() => {
      for (const id of ids) st.run(t, id, req.user.id);
    });
    tx2();
  }
  // 通知管理员有新的共享待审核（SSE 事件给在线管理员提示）
  broadcast('media', { action: 'share_pending', count: n, by: req.user.username || req.user.name || '' });
  res.json({
    code: 0,
    message: n ? `已提交 ${n} 个文件的共享申请，等待管理员审核` : '没有可共享的文件',
    data: { shared: n }
  });
});

/** POST /api/media/unshare body: { fileIds: [] } —— 仅文件属主可取消共享 */
router.post('/unshare', auth(2), (req, res) => {
  const { fileIds } = req.body || {};
  const ids = Array.isArray(fileIds) ? fileIds.map(Number).filter(Number.isFinite) : [];
  if (!ids.length) return res.status(400).json({ code: 400, message: '缺少 fileIds' });
  const upd = db.prepare(
    "UPDATE cloud_file SET is_shared = 0, share_status = 0 WHERE id = ? AND drive_type = 'private' AND drive_user_id = ?"
  );
  let n = 0;
  const tx = db.transaction(() => {
    for (const id of ids) n += upd.run(id, req.user.id).changes;
  });
  tx();
  res.json({ code: 0, message: `已取消共享 ${n} 个文件`, data: { unshared: n } });
});

/**
 * POST /api/media/share-delete body: { fileIds: [], mode: 'submission' | 'all' }
 * 「我的投稿」删除投稿：
 *   submission 仅删除投稿——投稿状态清零（is_shared=0, share_status=0），卡片从投稿列表消失，
 *              云盘里的视频文件原样保留
 *   all        彻底删除——连云盘里的视频文件、缩略图、播放进度、收藏记录一起删除
 * 仅文件属主本人可操作（与 share/unshare 同一权限口径）。
 * 投稿外部上传的视频本就归投稿者私有盘所有（#136），因此彻底删除会真实删掉云盘文件。
 */
router.post('/share-delete', auth(2), (req, res) => {
  const { fileIds, mode } = req.body || {};
  const ids = Array.isArray(fileIds) ? fileIds.map(Number).filter(Number.isFinite) : [];
  if (!ids.length) return res.status(400).json({ code: 400, message: '缺少 fileIds' });
  const files = ids
    .map((id) => db.prepare(
      "SELECT * FROM cloud_file WHERE id = ? AND drive_type = 'private' AND drive_user_id = ?"
    ).get(id, req.user.id))
    .filter(Boolean);
  if (!files.length) return res.status(404).json({ code: 404, message: '没有可删除的投稿文件' });

  if (mode === 'all') {
    const del = db.prepare('DELETE FROM cloud_file WHERE id = ?');
    const tx = db.transaction(() => {
      for (const f of files) {
        const abs = path.join(CLOUD_ROOT, f.rel_path);
        if (fs.existsSync(abs)) {
          try { fs.unlinkSync(abs); } catch (e) { console.error('[Media] delete file failed:', e.message); }
        }
        const tp = thumbPath(f.id);
        if (fs.existsSync(tp)) { try { fs.unlinkSync(tp); } catch { /* non-fatal */ } }
        db.prepare('DELETE FROM media_progress WHERE file_id = ?').run(f.id);
        db.prepare('DELETE FROM media_favorite WHERE file_id = ?').run(f.id);
        del.run(f.id);
      }
    });
    tx();
    broadcast('cloud', { action: 'delete' });
    return res.json({ code: 0, message: `已彻底删除 ${files.length} 个文件（云盘同步清除）`, data: { deleted: files.length } });
  }

  // 默认 submission：仅删除投稿，云盘文件保留
  const upd = db.prepare(
    "UPDATE cloud_file SET is_shared = 0, share_status = 0 WHERE id = ? AND drive_type = 'private' AND drive_user_id = ?"
  );
  let n = 0;
  const tx = db.transaction(() => { for (const f of files) n += upd.run(f.id, req.user.id).changes; });
  tx();
  res.json({ code: 0, message: `已删除投稿，${n} 个文件保留在云盘`, data: { unshared: n } });
});

// ---------------- 共享审核（第二身份「审核员」） ----------------
/** 审核权限守卫：超管天生最大权限可直接审；其余角色需挂第二身份「审核员」（is_auditor=1） */
function authAuditor() {
  return (req, res, next) => {
    if (Number(req.user.role) >= 4 || Number(req.user.is_auditor) === 1) return next();
    return res.status(403).json({ code: 403, message: '需要视频审核权限' });
  };
}

/**
 * 扫描上架中的共享文件（is_shared=1：待审 share_status=0 与已通过 share_status=1），
 * 按与 buildLibrary 一致的规则分组。
 * 被拒（share_status=2）与通过后被下架（is_shared=0）的合集不返回——审核页只显示
 * 待审与上架中的内容，下架/被拒即从列表清除，投稿人可在「我的投稿」重新投稿。
 * 返回 { key, title, uploaders, count, total_size, share_status, first_file_id, file_ids, episodes[...] }
 *   share_status 审核状态聚合：有通过→1；否则待审→0
 */
function sharedAuditGroups(statusFilter) {
  const rows = db.prepare(`
    SELECT f.*, u.username AS uploader_name
    FROM cloud_file f
    LEFT JOIN sys_user u ON f.uploader_id = u.id
    WHERE f.drive_type = 'private' AND f.is_shared = 1
    ORDER BY f.create_time DESC
  `).all();

  const map = new Map();
  for (const v of rows) {
    if (!isVideo(v.file_name)) continue;
    const manualTitle = String(v.series_title || '').trim();
    const parsed = parseMediaName(v.file_name);
    const title = manualTitle || parsed.title || String(v.file_name).replace(/\.[^.\\/]+$/, '').trim() || v.file_name;
    const season = manualTitle
      ? (Number(v.series_season) > 0 ? Number(v.series_season) : 1)
      : (parsed.season && parsed.season > 0 ? parsed.season : 1);
    const key = groupKey(title, season);
    if (!map.has(key)) map.set(key, { key, title, season, episodes: [] });
    map.get(key).episodes.push(v);
  }

  const groups = Array.from(map.values()).map((g) => {
    const eps = g.episodes.slice().sort((a, b) => String(a.file_name).localeCompare(String(b.file_name), 'zh'));
    const flags = eps.map((e) => Number(e.share_status) || 0);
    const share_status = flags.includes(1) ? 1 : 0;
    return {
      key: g.key,
      title: g.title,
      season: g.season,
      uploaders: Array.from(new Set(eps.map((e) => e.uploader_name).filter(Boolean))),
      count: eps.length,
      total_size: eps.reduce((s, e) => s + (e.file_size || 0), 0),
      share_status,
      first_file_id: eps[0]?.id || null,
      has_thumb: eps[0] && fs.existsSync(thumbPath(eps[0].id)) ? 1 : 0,
      file_ids: eps.map((e) => e.id),
      create_time: eps.map((e) => e.create_time).sort().pop(),
      episodes: eps.map((e) => ({
        id: e.id,
        file_name: e.file_name,
        file_size: e.file_size,
        create_time: e.create_time,
        uploader_name: e.uploader_name,
        share_status: Number(e.share_status) || 0
      }))
    };
  }).filter((g) => !Array.isArray(statusFilter) || !statusFilter.length || statusFilter.includes(g.share_status))
    .sort((a, b) => String(b.create_time || '').localeCompare(String(a.create_time || '')));

  return groups;
}

/** 审核列表：?status=0 待审 / 1 已通过上架中（缺省=全部）；下架/被拒的不再返回 */
router.get('/share-audit', auth(1), authAuditor(), (req, res) => {
  const raw = String(req.query.status ?? '').trim();
  const filter = /^\d$/.test(raw) ? [Number(raw)] : null;
  res.json({ code: 0, data: sharedAuditGroups(filter) });
});

/**
 * 审核：body { key, action: 'approve' | 'reject' | 'takedown' }，整组合集一起处理
 *   approve  通过上架
 *   reject   拒绝并下架（share_status=2，属主可见「未通过」标记后可重新投稿）
 *   takedown 下架已通过的合集（审核员/管理员事后下架；保留 share_status=1，属主重新投稿即重新走审核）
 */
router.post('/share-audit/review', auth(1), authAuditor(), (req, res) => {
  const key = String(req.body?.key || '').trim();
  const action = String(req.body?.action || '');
  if (!key) return res.status(400).json({ code: 400, message: '缺少合集 key' });
  if (!['approve', 'reject', 'takedown'].includes(action)) {
    return res.status(400).json({ code: 400, message: 'action 只能是 approve / reject / takedown' });
  }
  const groups = sharedAuditGroups();
  const group = groups.find((g) => g.key === key);
  if (!group) return res.status(404).json({ code: 404, message: '该共享合集不存在或已全部取消共享' });

  if (action === 'takedown') {
    // 审核员事后下架：只摘掉共享标记，通过状态保留（属主重新投稿会重置为待审）
    const down = db.prepare("UPDATE cloud_file SET is_shared = 0 WHERE id = ?");
    const tx = db.transaction(() => { for (const id of group.file_ids) down.run(id); });
    tx();
    broadcast('media', { action: 'share_reviewed', key, result: 'takedown' });
    return res.json({
      code: 0,
      message: `已下架「${group.title}」（${group.file_ids.length} 个文件），共享片库中不再显示`,
      data: { key, action, count: group.file_ids.length }
    });
  }

  const status = action === 'approve' ? 1 : 2;
  // 通过时一并恢复共享标记：被拒过的合集可以「恢复上架」（否则 is_shared=0，只改状态也看不到）
  const upd = db.prepare('UPDATE cloud_file SET share_status = ? WHERE id = ?');
  const restore = db.prepare('UPDATE cloud_file SET is_shared = 1, share_status = 1 WHERE id = ?');
  const tx = db.transaction(() => {
    for (const id of group.file_ids) {
      if (action === 'approve') restore.run(id);
      else upd.run(status, id);
    }
  });
  tx();

  if (action === 'reject') {
    // 被拒的从共享片库下架：不再对外可见，属主可在自己片库里看到「被拒」标记后重新投稿
    const down = db.prepare('UPDATE cloud_file SET is_shared = 0, share_status = 2 WHERE id = ?');
    const tx2 = db.transaction(() => { for (const id of group.file_ids) down.run(id); });
    tx2();
  }

  broadcast('media', { action: 'share_reviewed', key, result: action });
  res.json({
    code: 0,
    message: action === 'approve'
      ? `已通过「${group.title}」（${group.count} 个文件）的共享审核`
      : `已拒绝「${group.title}」，已同步下架`,
    data: { key, action, count: group.file_ids.length }
  });
});

// ---------------- 影视库指纹：用于前端判断是否需要重新同步 ----------------
/**
 * 只做一次轻量聚合查询（COUNT / MAX），不解析文件名、不读缩略图。
 * 前端定时对比 sig，变化了才去拉取完整的 /library，避免频繁全量扫描。
 */
router.get('/version', auth(2), (req, res) => {
  const scope = resolveScope(req);
  if (!scope) return res.status(403).json({ code: 403, message: '无权限查看他人云盘' });
  const { ownerId, scopeIds, scopeFolderId, byId } = scope;

  const where = [
    "drive_type = 'private'",
    'drive_user_id = ?',
    'is_privacy = 0',
    `(${videoExtCondition('file_name')})`
  ];
  const params = [ownerId, ...videoExtParams()];
  if (scopeIds) {
    where.push(`folder_id IN (${Array.from(scopeIds).map(() => '?').join(',')})`);
    params.push(...scopeIds);
  }

  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(MAX(id), 0) AS maxId,
              COALESCE(MAX(create_time), '') AS maxTime, COALESCE(SUM(file_size), 0) AS total
       FROM cloud_file WHERE ${where.join(' AND ')}`
    )
    .get(...params);

  // 文件夹数量也纳入指纹：新建/移动文件夹会改变分集归属
  const folderRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM cloud_folder WHERE drive_type = ? AND drive_user_id = ?')
    .get('private', ownerId);

  res.json({
    code: 0,
    data: {
      sig: `${row.cnt}|${row.maxId}|${row.maxTime}|${folderRow.cnt}`,
      videos: row.cnt,
      max_id: row.maxId,
      max_time: row.maxTime,
      total_size: row.total,
      scope: {
        folder_id: scopeFolderId,
        folder_name: scopeFolderId != null && byId.has(scopeFolderId)
          ? folderPath(scopeFolderId, byId)
          : '整个私有云盘'
      }
    }
  });
});

// ---------------- 合集打包下载 ----------------
// 把一组云盘视频打成 ZIP 流式返回。视频本身已是压缩格式，这里用 store（不压缩），
// 几乎不占 CPU；总包超过 4GB 时 archiver 会自动切 ZIP64。
const ILLEGAL_CHARS = /[\\/:*?"<>|\x00-\x1f]/g;
function safeName(s, fallback) {
  const cleaned = String(s || '').replace(ILLEGAL_CHARS, '_').replace(/^[.\s]+/, '').trim();
  return cleaned ? cleaned.slice(0, 120) : fallback;
}

router.get('/download-zip', (req, res, next) => {
  // 安卓原生下载 / <a> 直链无法带 header，token 走 query
  const token = req.headers.authorization?.replace('Bearer ', '') || req.query.token || '';
  if (token) req.headers.authorization = `Bearer ${token}`;
  next();
}, auth(2), async (req, res) => {
  const ids = String(req.query.ids || '')
    .split(',')
    .map((v) => Number(v.trim()))
    .filter((v) => Number.isInteger(v) && v > 0)
    .slice(0, 500);

  if (!ids.length) {
    return res.status(400).json({ code: 400, message: '请选择要下载的文件' });
  }

  let packed;
  try {
    packed = collectZipEntries(req, ids, req.query.name);
  } catch (e) {
    return res.status(e.status || 400).json({ code: e.status || 400, message: e.message });
  }
  const { zipEntries, zipBase } = packed;

  res.set('Content-Type', 'application/zip');
  // 中文名用 RFC 5987，同时给一个 ASCII 兜底名
  res.set('Content-Disposition',
    `attachment; filename="familyhub.zip"; filename*=UTF-8''${encodeURIComponent(zipBase)}.zip`);
  res.set('Cache-Control', 'no-store');

  const archive = new ZipArchive({ store: true, zlib: { level: 0 } });
  let aborted = false;
  archive.on('error', (err) => {
    if (aborted) return;
    console.error('[Media] 打包 zip 失败:', err.message);
    try { res.destroy(err); } catch (e) { /* ignore */ }
  });
  // 用户取消下载：立刻停手，别继续读磁盘
  res.on('close', () => {
    if (!res.writableEnded) {
      aborted = true;
      try { archive.abort(); } catch (e) { /* ignore */ }
    }
  });

  archive.pipe(res);
  for (const e of zipEntries) {
    archive.append(fs.createReadStream(e.abs), { name: e.entryName });
  }
  await archive.finalize();
});

// ---------------- 播放记忆点（看到哪一集、看到第几秒） ----------------
// 存服务端好处是换设备/换浏览器也能续播；前端另用 localStorage 做秒开兜底。
const ensureProgressTable = () => db.exec(`
  CREATE TABLE IF NOT EXISTS media_progress (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    group_key TEXT NOT NULL,
    group_title TEXT NULL,
    file_id INTEGER NOT NULL,
    episode_no INTEGER NULL,
    position REAL NOT NULL DEFAULT 0,
    duration REAL NOT NULL DEFAULT 0,
    update_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
    UNIQUE(user_id, group_key)
  )
`);
ensureProgressTable();

/** 查询记忆点：带 key 查单个，不带则列出该用户全部（影视卡片用来标「看到第N集」） */
router.get('/progress', auth(1), (req, res) => {
  const key = String(req.query.key || '').trim();
  if (key) {
    const row = db
      .prepare('SELECT * FROM media_progress WHERE user_id = ? AND group_key = ?')
      .get(req.user.id, key);
    return res.json({ code: 0, data: row || null });
  }
  const rows = db
    .prepare('SELECT group_key, file_id, episode_no, position, duration, update_time FROM media_progress WHERE user_id = ? ORDER BY update_time DESC')
    .all(req.user.id);
  const map = {};
  for (const r of rows) map[r.group_key] = r;
  res.json({ code: 0, data: map });
});

/** 上报/更新记忆点。position 超过 95% 视为看完，自动翻到下一集让玩家从 0 开始 */
router.post('/progress', auth(1), (req, res) => {
  const key = String(req.body?.groupKey || '').trim();
  const fileId = Number(req.body?.fileId);
  if (!key || !Number.isInteger(fileId) || fileId <= 0) {
    return res.status(400).json({ code: 400, message: '参数不完整' });
  }
  const position = Math.max(0, Number(req.body?.position) || 0);
  const duration = Math.max(0, Number(req.body?.duration) || 0);
  const episodeNo = Number.isInteger(Number(req.body?.episodeNo)) ? Number(req.body?.episodeNo) : null;
  const title = String(req.body?.groupTitle || '').slice(0, 255) || null;

  // 防止回退：只有当次上报比库里更新的位置才覆盖（用户倒回去看得更久时也会自然追上）
  const prev = db
    .prepare('SELECT file_id, position FROM media_progress WHERE user_id = ? AND group_key = ?')
    .get(req.user.id, key);
  if (prev && prev.file_id === fileId && position < prev.position - 15) {
    return res.json({ code: 0, data: { kept: true } });
  }

  db.prepare(`
    INSERT INTO media_progress (user_id, group_key, group_title, file_id, episode_no, position, duration, update_time)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
    ON CONFLICT(user_id, group_key) DO UPDATE SET
      group_title = excluded.group_title,
      file_id     = excluded.file_id,
      episode_no  = excluded.episode_no,
      position    = excluded.position,
      duration    = excluded.duration,
      update_time = excluded.update_time
  `).run(req.user.id, key, title, fileId, episodeNo, position, duration);

  res.json({ code: 0, data: { saved: true } });
});

/** 删除某个合集的记忆点（「从头看起」用） */
router.delete('/progress', auth(1), (req, res) => {
  const key = String(req.query.key || req.body?.groupKey || '').trim();
  if (!key) return res.status(400).json({ code: 400, message: '缺少 key' });
  db.prepare('DELETE FROM media_progress WHERE user_id = ? AND group_key = ?').run(req.user.id, key);
  res.json({ code: 0, data: { deleted: true } });
});

// ---------------- 收藏（个人空间「我的收藏」） ----------------
// 收藏按「合集」粒度：一组 file_ids 一起加/一起取消，个人空间里展示为作品卡片。
const ensureFavTable = () => db.exec(`
  CREATE TABLE IF NOT EXISTS media_favorite (
    user_id INTEGER NOT NULL,
    file_id INTEGER NOT NULL,
    create_time DATETIME NOT NULL DEFAULT (datetime('now','localtime')),
    PRIMARY KEY (user_id, file_id)
  )
`);
ensureFavTable();

/** 查这批 file_id 里该用户已收藏了几个 */
const favCount = (userId, ids) =>
  ids.length
    ? db.prepare(
        `SELECT COUNT(*) AS n FROM media_favorite WHERE user_id = ? AND file_id IN (${ids.map(() => '?').join(',')})`
      ).get(userId, ...ids).n
    : 0;

/** 切换收藏状态：已收藏任一集 → 整组合集一起取消；否则整组合集一起收藏 */
router.post('/favorite', auth(1), (req, res) => {
  const ids = Array.from(new Set((Array.isArray(req.body?.fileIds) ? req.body.fileIds : [])
    .map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)));
  if (!ids.length) return res.status(400).json({ code: 400, message: '缺少 fileIds' });

  // 只允许收藏真实存在的文件（防脏数据）
  const validIds = db.prepare(
    `SELECT id FROM cloud_file WHERE id IN (${ids.map(() => '?').join(',')})`
  ).all(...ids).map((r) => r.id);
  if (!validIds.length) return res.status(404).json({ code: 404, message: '视频不存在' });

  const faved = favCount(req.user.id, validIds) > 0;
  if (faved) {
    db.prepare(
      `DELETE FROM media_favorite WHERE user_id = ? AND file_id IN (${validIds.map(() => '?').join(',')})`
    ).run(req.user.id, ...validIds);
  } else {
    const ins = db.prepare('INSERT OR IGNORE INTO media_favorite (user_id, file_id) VALUES (?, ?)');
    const tx = db.transaction((list) => { for (const id of list) ins.run(req.user.id, id); });
    tx(validIds);
  }
  res.json({ code: 0, data: { faved: !faved } });
});

/** 查询某批文件是否已收藏（播放页星标按钮用） */
router.get('/fav-check', auth(1), (req, res) => {
  const ids = String(req.query.file_ids || '')
    .split(',').map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0);
  res.json({ code: 0, data: { faved: favCount(req.user.id, ids) > 0 } });
});

/**
 * 我的收藏列表：按作品名+季自动归组（与 buildLibrary 同一套 key 规则），
 * 每集带归属信息，前端据此生成正确的播放链接：
 *   mode = privacy → 全是自己私有盘里的隐私片（key 加 prv_ 前缀，走隐私接口）
 *   mode = normal  → 共享片或自己普通盘（播放页 shared→mine 兜底解析）
 */
router.get('/favorites', auth(1), (req, res) => {
  const me = req.user.id;
  const rows = db.prepare(`
    SELECT f.*, u.username AS uploader_name, mf.create_time AS fav_time
    FROM media_favorite mf
    JOIN cloud_file f ON f.id = mf.file_id
    LEFT JOIN sys_user u ON f.uploader_id = u.id
    WHERE mf.user_id = ?
    ORDER BY mf.create_time DESC, mf.file_id DESC
  `).all(me);

  const videos = rows.filter((r) => isVideo(r.file_name));
  const groupsMap = new Map();
  for (const v of videos) {
    const parsed = parseMediaName(v.file_name);
    const manualTitle = String(v.series_title || '').trim();
    const title = manualTitle || parsed.title
      || String(v.file_name).replace(/\.[^.\\/]+$/, '').trim() || v.file_name;
    const season = manualTitle
      ? (Number(v.series_season) > 0 ? Number(v.series_season) : 1)
      : (parsed.season && parsed.season > 0 ? parsed.season : 1);

    const mine = Number(v.drive_user_id) === Number(me);
    const ep = {
      id: v.id,
      file_name: v.file_name,
      episode: parsed.confident ? parsed.episode : null,
      has_thumb: fs.existsSync(thumbPath(v.id)) ? 1 : 0,
      fav_time: v.fav_time,
      mine,
      privacy: mine && Number(v.is_privacy) === 1,
      shared: Number(v.is_shared) === 1 && Number(v.share_status) === 1
    };
    const key = (ep.privacy ? 'prv_' : '') + groupKey(title, season);
    if (!groupsMap.has(key)) groupsMap.set(key, { key, title, season, fav_time: ep.fav_time, episodes: [] });
    groupsMap.get(key).episodes.push(ep);
  }

  const groups = Array.from(groupsMap.values()).map((g) => {
    const numbered = g.episodes.filter((e) => e.episode !== null);
    let cursor = 0;
    const episodes = g.episodes
      .sort((a, b) => (a.episode ?? Infinity) - (b.episode ?? Infinity) || String(a.file_name).localeCompare(String(b.file_name), 'zh'))
      .map((e) => ({ ...e, episode: e.episode ?? (cursor += 1) }));
    const allPrivacy = episodes.every((e) => e.privacy);
    return {
      key: g.key,
      title: g.title,
      season: g.season,
      fav_time: g.fav_time,
      mode: allPrivacy ? 'privacy' : 'normal',
      uploaders: Array.from(new Set(episodes.map((e) => e.uploader_name).filter(Boolean))),
      count: episodes.length,
      episodes
    };
  }).sort((a, b) => String(b.fav_time || '').localeCompare(String(a.fav_time || '')));

  res.json({ code: 0, data: { groups } });
});


// ---------------- 影视合集：服务端预打包 + 进度查询 ----------------
// 浏览器不支持 File System Access API 时（http 内网、安卓 WebView、Safari），前端没法「边下边存」，
// 大包又不能整体塞进内存。这里的做法是：服务端先把包打好并落盘，前端轮询打包进度，
// 打完再下载成品文件 —— 任何浏览器都能看到真实进度，且完全不占浏览器内存。
const ZIP_TMP_ROOT = path.join(CLOUD_ROOT, 'tmp-zip');
if (!fs.existsSync(ZIP_TMP_ROOT)) fs.mkdirSync(ZIP_TMP_ROOT, { recursive: true });

const zipJobs = new Map(); // jobId -> { status, written, total, name, file, at, error, ttl, cancelled }
const ZIP_JOB_TTL = 10 * 60 * 1000; // 打包产物默认最多保留 10 分钟
const ZIP_JOB_TTL_DONE = 3 * 60 * 1000; // 已经下载过（或已打完）的包 3 分钟后回收

/** 删除单个打包任务：先置 cancelled 让打包循环停手，再删磁盘文件 */
function dropZipJob(id, job) {
  job.cancelled = true;
  zipJobs.delete(id);
  // 先把打包用的读流掐断，再删文件，避免 Windows 上文件被占用删不掉
  try { job.archive && job.archive.abort(); } catch (e) { /* ignore */ }
  try { job.out && !job.out.destroyed && job.out.destroy(); } catch (e) { /* ignore */ }
  if (job.timer) clearInterval(job.timer);
  fsp.unlink(job.file).catch(() => {});
}

function sweepZipJobs() {
  const now = Date.now();
  for (const [id, job] of zipJobs) {
    if (now - job.at > (job.ttl || ZIP_JOB_TTL)) dropZipJob(id, job);
  }
}

// 定时清理：不依赖「下一次打包」才触发，否则用户中断下载后再也不打包，
// 临时 zip 会永远躺在磁盘上（实测残留过 4GB+）。unref 保证不阻塞进程退出。
const zipSweeper = setInterval(sweepZipJobs, 60 * 1000);
if (typeof zipSweeper.unref === 'function') zipSweeper.unref();

// 启动时清理上一轮进程留下的孤儿文件（进程被强杀时 Map 里的任务全没了，但磁盘文件还在）
(async () => {
  try {
    const files = await fsp.readdir(ZIP_TMP_ROOT);
    let n = 0;
    for (const f of files) {
      if (!f.endsWith('.zip')) continue;
      await fsp.unlink(path.join(ZIP_TMP_ROOT, f)).catch(() => {});
      n++;
    }
    if (n) console.log(`[Media] 启动清理：删除 ${n} 个残留的临时压缩包`);
  } catch (e) { /* ignore */ }
})();

const parseIds = (raw) => String(raw ?? '')
  .split(',')
  .map((v) => Number(v.trim()))
  .filter((v) => Number.isInteger(v) && v > 0)
  .slice(0, 500);

/** ids -> 可打包条目（含权限校验），抛出的错误带 status 字段 */
function collectZipEntries(req, ids, rawName) {
  if (!ids.length) {
    const e = new Error('请选择要下载的文件');
    e.status = 400;
    throw e;
  }

  const stmt = db.prepare('SELECT * FROM cloud_file WHERE id = ?');
  const files = [];
  for (const id of ids) {
    const f = stmt.get(id);
    if (!f) continue;
    if (f.drive_type === 'private' && f.drive_user_id !== req.user.id && req.user.role < 3) {
      const e = new Error(`无权下载「${f.file_name}」`);
      e.status = 403;
      throw e;
    }
    // 隐私文件：必须带有效的隐私解锁凭据（zip 打包是隐私合集「导出到外部」的唯一出口）
    if (f.is_privacy) {
      const v = verifyPrivacyToken(req);
      if (!v.ok || Number(v.userId) !== Number(f.drive_user_id)) {
        const e = new Error(`「${f.file_name}」在隐私空间中，请先解锁后重试`);
        e.status = 403;
        throw e;
      }
    }
    files.push(f);
  }
  if (!files.length) {
    const e = new Error('文件不存在');
    e.status = 404;
    throw e;
  }

  // 只打包磁盘上真实存在的文件：漏掉一个也好过中途报错生成一个坏包
  const entries = files
    .map((f) => ({ file: f, abs: path.join(CLOUD_ROOT, f.rel_path) }))
    .filter((e) => fs.existsSync(e.abs));
  if (!entries.length) {
    const e = new Error('文件已丢失，请让管理员重新扫描云盘');
    e.status = 404;
    throw e;
  }

  // 压缩包内的名字：非法字符替换 + 同名自动加序号
  const used = new Map();
  const zipEntries = entries.map((e) => {
    const raw = safeName(e.file.file_name, `file_${e.file.id}`);
    const n = used.get(raw) || 0;
    used.set(raw, n + 1);
    if (n === 0) return { abs: e.abs, entryName: raw };
    const ext = path.extname(raw);
    const base = raw.slice(0, raw.length - ext.length);
    return { abs: e.abs, entryName: `${base}(${n})${ext}` };
  });

  const zipBase = safeName(
    rawName || (entries.length === 1 ? path.parse(entries[0].file.file_name).name : '影视合集'),
    '影视合集'
  );
  const total = entries.reduce((s, e) => s + (Number(e.file.file_size) || 0), 0);

  return { zipEntries, zipBase, total };
}

export { buildLibrary };

// ---------------- 手动合集 / 手动分集 ----------------
/**
 * 按 key 找合集（含权限校验）：
 *   - prv_ 前缀 = 隐私库合集，必须带有效解锁凭据且属主一致
 *   - 其余 = 普通库合集（本人私有盘；role>=3 可代查）
 * 找不到抛 { status } 错误。
 */
function resolveGroupByKey(req, rawKey) {
  const key = String(rawKey || '').trim();
  if (!key) {
    const e = new Error('缺少合集 key');
    e.status = 400;
    throw e;
  }
  const privacy = key.startsWith('prv_');
  if (privacy) {
    const v = verifyPrivacyToken(req);
    if (!v.ok) {
      const e = new Error('隐私空间已锁定，请重新输入密码');
      e.status = 401;
      throw e;
    }
    if (Number(v.userId) !== Number(req.user.id)) {
      const e = new Error('隐私空间凭据与当前账号不符');
      e.status = 403;
      throw e;
    }
  }
  const data = buildLibrary(req, { privacy });
  if (!data) {
    const e = new Error('无权限查看他人云盘');
    e.status = 403;
    throw e;
  }
  const group = data.groups.find((g) => g.key === key);
  if (!group) {
    const e = new Error('该影视合集不存在，可能已被删除、导出或改名');
    e.status = 404;
    throw e;
  }
  return { group, privacy };
}

/** 校验待收进合集的文件：本人私有盘的视频；隐私文件要求解锁凭据。返回 { valid, privacy } 或抛错 */
function collectCollectionFiles(req, fileIds) {
  const get = db.prepare('SELECT id, file_name, drive_type, drive_user_id, is_privacy FROM cloud_file WHERE id = ?');
  const valid = [];
  let privacy = null;
  for (const id of fileIds) {
    const f = get.get(id);
    if (!f || f.drive_type !== 'private') continue;
    if (Number(f.drive_user_id) !== Number(req.user.id) && req.user.role < 3) {
      const e = new Error(`无权操作「${f.file_name}」`);
      e.status = 403;
      throw e;
    }
    if (f.is_privacy) {
      const v = verifyPrivacyToken(req);
      if (!v.ok || Number(v.userId) !== Number(f.drive_user_id)) {
        const e = new Error(`「${f.file_name}」在隐私空间中，请先解锁`);
        e.status = 403;
        throw e;
      }
    }
    const fp = f.is_privacy ? 1 : 0;
    if (privacy === null) privacy = !!fp;
    else if (privacy !== !!fp) {
      const e = new Error('所选文件里既有普通文件也有隐私文件，普通与隐私要分开建合集');
      e.status = 400;
      throw e;
    }
    if (!isVideo(f.file_name)) continue; // 合集只收视频
    valid.push(f);
  }
  if (!valid.length) {
    const e = new Error('所选文件里没有视频（合集只收视频，普通文件请用文件夹整理）');
    e.status = 400;
    throw e;
  }
  return { valid, privacy };
}

/** 重命名合集：把组内每个文件的当前集号「冻结」成手动集号，再统一改作品名 */
router.put('/group/rename', auth(2), (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ code: 400, message: '请输入新的合集名称' });
  if (/[\\/:*?"<>|]/.test(title)) return res.status(400).json({ code: 400, message: '合集名称不能包含 \\ / : * ? " < > |' });

  let group, privacy;
  try {
    ({ group, privacy } = resolveGroupByKey(req, req.body?.key));
  } catch (e) {
    return res.status(e.status || 400).json({ code: e.status || 400, message: e.message });
  }

  const oldKey = group.key;
  const newKey = (privacy ? 'prv_' : '') + groupKey(title, group.season);
  const upd = db.prepare(
    'UPDATE cloud_file SET series_title = ?, series_season = ?, episode_no = ? WHERE id = ? AND drive_user_id = ?'
  );
  // 冻结当前展示集号：以后系统识别再出错也不影响这个合集的顺序
  db.transaction(() => {
    for (const ep of group.episodes) upd.run(title, group.season, ep.episode, ep.id, req.user.id);
  })();

  // 「看到第 N 集」的续播记录跟着搬到新 key（只搬本人的）
  if (newKey !== oldKey) {
    db.prepare('UPDATE media_progress SET group_key = ? WHERE group_key = ? AND user_id = ?')
      .run(newKey, oldKey, req.user.id);
  }
  broadcast('cloud', { action: 'media_changed' });
  res.json({ code: 0, message: '合集已重命名', data: { key: newKey, title } });
});

/**
 * 创建 / 加入合集：body { key?, title?, fileIds: number[] }
 *   - 带 key：把视频加入已有合集，集号接着已有最大集号往后排
 *   - 只带 title：新建合集，按文件名顺序编号 1..N
 * 新建/加入后作品的集号即被冻结为手动集号。
 */
router.post('/collection', auth(2), (req, res) => {
  const fileIds = Array.isArray(req.body?.fileIds)
    ? req.body.fileIds.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500)
    : [];
  if (!fileIds.length) return res.status(400).json({ code: 400, message: '请选择要收进合集的视频' });
  const key = String(req.body?.key || '').trim();
  const title = String(req.body?.title || '').trim().slice(0, 120);

  let group = null;
  let privacy = false;
  let destTitle = title;
  let destSeason = 1;
  if (key) {
    try {
      ({ group, privacy } = resolveGroupByKey(req, key));
      destTitle = group.title;
      destSeason = group.season;
    } catch (e) {
      return res.status(e.status || 400).json({ code: e.status || 400, message: e.message });
    }
  } else {
    if (!title) return res.status(400).json({ code: 400, message: '请输入合集名称' });
    if (/[\\/:*?"<>|]/.test(title)) return res.status(400).json({ code: 400, message: '合集名称不能包含 \\ / : * ? " < > |' });
  }

  let valid;
  let colPrivacy;
  try {
    ({ valid, privacy: colPrivacy } = collectCollectionFiles(req, fileIds));
  } catch (e) {
    return res.status(e.status || 400).json({ code: e.status || 400, message: e.message });
  }
  // 合集的空间归属要一致：隐私合集只能收隐私文件，普通合集只能收普通文件
  if (group && colPrivacy !== privacy) {
    const msg = privacy
      ? '所选视频还在普通云盘，请先在隐私空间「从云盘导入」后再加入隐私合集'
      : '所选视频在隐私空间，无法加入普通云盘的合集';
    return res.status(400).json({ code: 400, message: msg });
  }
  privacy = group ? privacy : colPrivacy;

  // 按文件名排序后依次编号：加入已有合集接着最大集号排，新建从 1 开始
  valid.sort((a, b) => String(a.file_name).localeCompare(String(b.file_name), 'zh'));
  let cursor = group ? Math.max(0, ...group.episodes.map((e) => e.episode || 0)) : 0;

  // 新建合集时，如果所选视频的文件名全都自带集号且互不重复（例：人民的名义3.mp4 …
  // 人民的名义30.mp4），沿用文件名里的原集号，而不是从 1 重排——
  // 否则缺了前面几集的剧会被错误地编成第 1 集起步。
  const explicitNumbering = [];
  if (!group && valid.length > 1) {
    const parsed = valid.map((f) => parseMediaName(f.file_name));
    const allConfident = parsed.every((p) => p.confident);
    const allUnique = new Set(parsed.map((p) => p.episode)).size === valid.length;
    if (allConfident && allUnique) {
      valid.forEach((f, i) => explicitNumbering.push([f, parsed[i].episode]));
    }
  }

  const upd = db.prepare(
    'UPDATE cloud_file SET series_title = ?, series_season = ?, episode_no = ? WHERE id = ? AND drive_user_id = ?'
  );
  db.transaction(() => {
    if (explicitNumbering.length) {
      for (const [f, ep] of explicitNumbering) {
        upd.run(destTitle, destSeason, ep, f.id, req.user.id);
      }
    } else {
      for (const f of valid) {
        cursor += 1;
        upd.run(destTitle, destSeason, cursor, f.id, req.user.id);
      }
    }
  })();

  broadcast('cloud', { action: 'media_changed' });
  res.json({ code: 0, message: `已把 ${valid.length} 个视频收进「${destTitle}」`, data: { count: valid.length } });
});

/** 手动改某个视频的集号 / 恢复自动 / 移出合集：body { mode: 'set'|'reset-ep'|'reset-all', episode? } */
router.put('/file/:id/episode', auth(2), (req, res) => {
  const f = db.prepare('SELECT * FROM cloud_file WHERE id = ?').get(Number(req.params.id));
  if (!f || f.drive_type !== 'private') {
    return res.status(404).json({ code: 404, message: '文件不存在' });
  }
  if (Number(f.drive_user_id) !== Number(req.user.id) && req.user.role < 3) {
    return res.status(403).json({ code: 403, message: '无权操作该文件' });
  }
  if (f.is_privacy) {
    const v = verifyPrivacyToken(req);
    if (!v.ok || Number(v.userId) !== Number(f.drive_user_id)) {
      return res.status(403).json({ code: 403, message: '该视频在隐私空间中，请先解锁' });
    }
  }

  const mode = String(req.body?.mode || 'set');
  if (mode === 'reset-all') {
    db.prepare('UPDATE cloud_file SET series_title = NULL, series_season = NULL, episode_no = NULL WHERE id = ?').run(f.id);
    broadcast('cloud', { action: 'media_changed' });
    return res.json({ code: 0, message: '已移出合集，恢复自动识别' });
  }
  if (mode === 'reset-ep') {
    db.prepare('UPDATE cloud_file SET episode_no = NULL WHERE id = ?').run(f.id);
    broadcast('cloud', { action: 'media_changed' });
    return res.json({ code: 0, message: '已恢复自动集号' });
  }

  const ep = Number(req.body?.episode);
  if (!Number.isInteger(ep) || ep < 1 || ep > 9999) {
    return res.status(400).json({ code: 400, message: '集号必须是 1~9999 的整数' });
  }
  db.prepare('UPDATE cloud_file SET episode_no = ? WHERE id = ?').run(ep, f.id);
  broadcast('cloud', { action: 'media_changed' });
  res.json({ code: 0, message: '集号已更新' });
});

/** 发起打包：立刻返回 jobId，后台慢慢打 */
router.post('/prepare-zip', auth(2), (req, res) => {
  // 隐私合集的打包凭据可以放在 body 里（axios 场景带 header 也行，这里做兼容）
  if (req.body?.ptoken && !req.query.ptoken) req.query.ptoken = String(req.body.ptoken);
  let packed;
  try {
    packed = collectZipEntries(req, parseIds(req.body?.ids ?? req.query.ids), req.body?.name ?? req.query.name);
  } catch (e) {
    return res.status(e.status || 400).json({ code: e.status || 400, message: e.message });
  }

  sweepZipJobs();
  const jobId = crypto.randomUUID();
  const file = path.join(ZIP_TMP_ROOT, `${jobId}.zip`);
  const job = {
    status: 'zipping',
    written: 0,
    total: packed.total || 1,
    name: `${packed.zipBase}.zip`,
    file,
    at: Date.now(),
    error: '',
    ttl: ZIP_JOB_TTL,
    cancelled: false,
    archive: null,
    out: null,
    timer: null
  };
  zipJobs.set(jobId, job);

  const out = fs.createWriteStream(file);
  const archive = new ZipArchive({ store: true, zlib: { level: 0 } });
  job.out = out;
  job.archive = archive;
  // 打包进度直接读已写入磁盘的字节数（store 模式下与最终包大小几乎一致）
  job.timer = setInterval(() => { job.written = out.bytesWritten || 0; }, 250);

  archive.on('error', (err) => {
    if (job.timer) clearInterval(job.timer);
    if (job.cancelled) return;
    job.status = 'error';
    job.error = err.message;
    console.error('[Media] 后台打包失败:', err.message);
    try { archive.abort(); } catch (e) { /* ignore */ }
    try { out.destroy(); } catch (e) { /* ignore */ }
    fsp.unlink(file).catch(() => {});
  });
  out.on('close', () => {
    if (job.timer) clearInterval(job.timer);
    job.written = out.bytesWritten || job.total;
    if (job.status === 'zipping') job.status = 'done';
    job.at = Date.now();
  });

  archive.pipe(out);
  for (const e of packed.zipEntries) {
    // 客户端已经取消（关页面/点取消）就别再往下读了
    if (job.cancelled) break;
    archive.append(fs.createReadStream(e.abs), { name: e.entryName });
  }
  if (job.cancelled) {
    try { archive.abort(); } catch (e) { /* ignore */ }
    return res.status(410).json({ code: 410, message: '打包已取消' });
  }
  archive.finalize().catch(() => {});

  res.json({ code: 0, data: { jobId, total: job.total, name: job.name } });
});

/** 取消打包：客户端关页面 / 主动点取消时调用，立刻停手并删除半成品 */
router.post('/cancel-zip', (req, res, next) => {
  // sendBeacon 不能带 header，token 走 query（关页面时的「最后一枪」必须走这条路）
  const token = req.headers.authorization?.replace('Bearer ', '') || req.query.token || '';
  if (token) req.headers.authorization = `Bearer ${token}`;
  next();
}, auth(2), (req, res) => {
  const jobId = String(req.body?.jobId ?? req.query.jobId ?? '');
  const job = zipJobs.get(jobId);
  if (job) dropZipJob(jobId, job);
  res.json({ code: 0, data: { cancelled: !!job } });
});

/** 查询打包进度 */
router.get('/zip-progress', auth(2), (req, res) => {
  const job = zipJobs.get(String(req.query.jobId || ''));
  if (!job) return res.status(404).json({ code: 404, message: '打包任务不存在或已过期' });
  res.json({
    code: 0,
    data: { status: job.status, written: job.written, total: job.total, name: job.name, error: job.error }
  });
});

/** 下载打好的包（带 Content-Length，浏览器下载列表也能看到进度） */
router.get('/zip-file', (req, res, next) => {
  const token = req.headers.authorization?.replace('Bearer ', '') || req.query.token || '';
  if (token) req.headers.authorization = `Bearer ${token}`;
  next();
}, auth(2), (req, res) => {
  const job = zipJobs.get(String(req.query.jobId || ''));
  if (!job) return res.status(404).json({ code: 404, message: '打包任务不存在或已过期' });
  if (job.status !== 'done') return res.status(409).json({ code: 409, message: '压缩包还在打包中' });

  res.set('Content-Type', 'application/zip');
  res.set('Content-Disposition',
    `attachment; filename="familyhub.zip"; filename*=UTF-8''${encodeURIComponent(job.name)}`);
  res.set('Cache-Control', 'no-store');
  // 开始发送就切短回收时间：无论用户是下载完还是中途取消，包都不会在磁盘上赖太久
  job.ttl = ZIP_JOB_TTL_DONE;
  // 下载中断（关页面、取消、断网）也能感知到，立刻安排回收
  res.on('close', () => {
    job.ttl = ZIP_JOB_TTL_DONE;
    job.at = Date.now();
  });
  res.sendFile(job.file, (err) => {
    if (err) console.error('[Media] 发送打包文件失败:', err.message);
    job.at = Date.now();
  });
});

export default router;
