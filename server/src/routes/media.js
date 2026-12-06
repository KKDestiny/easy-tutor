import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { db, getActiveDb, logEvent, nowIso, paths, uid } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { READING_BANDS } from '../subjects.js';
import { buildCoverForItem } from '../mediaCover.js';
import { canLearnerSeeItem, grantSummary, grantsForSource, learnerMediaScope, replaceGrants } from '../mediaAccess.js';
import { isUsageBlocked } from '../screenTime.js';
import { generateMediaPlan, getMediaPlan, mediaStudySummary, saveMediaProgress } from '../mediaStudy.js';
import {
  AUDIO_EXT, VIDEO_EXT, inspectMediaPlaylist, isBilibiliUrl, mediaFilePath, mediaJobView, runMediaJob, ytdlpStatus,
} from '../mediaDownload.js';
import { mediaToolsStatus, startMediaToolsInstall } from '../mediaTools.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth);

const KINDS = new Set(['music', 'video']);

function kindOf(value) {
  return KINDS.has(String(value)) ? String(value) : '';
}

function urlOk(value) {
  try {
    const u = new URL(String(value || ''));
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function groupOr404(id, tenantId = '') {
  return tenantId
    ? (db.prepare('SELECT * FROM media_groups WHERE id=? AND tenant_id=?').get(String(id || ''), tenantId) || null)
    : (db.prepare('SELECT * FROM media_groups WHERE id=?').get(String(id || '')) || null);
}

function itemOr404(id, tenantId = '') {
  return tenantId
    ? (db.prepare('SELECT * FROM media_items WHERE id=? AND tenant_id=?').get(String(id || ''), tenantId) || null)
    : (db.prepare('SELECT * FROM media_items WHERE id=?').get(String(id || '')) || null);
}

function extOf(name = '') {
  const m = String(name).toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return m ? m[1] : '';
}

function fileAllowed(kind, filename = '', mimetype = '') {
  const ext = extOf(filename);
  if (kind === 'music') return AUDIO_EXT.has(ext) || /^audio\//i.test(mimetype);
  return VIDEO_EXT.has(ext) || /^video\//i.test(mimetype);
}

/** 文件夹学段数组：空数组=通用，元素必须是 READING_BANDS 之一。 */
function parseStages(row = {}) {
  try {
    const arr = JSON.parse(row.stages || '[]');
    if (Array.isArray(arr)) {
      const out = [...new Set(arr.map((item) => String(item || '').trim()).filter((item) => READING_BANDS.includes(item)))];
      if (out.length) return out;
    }
  } catch { /* ignore */ }
  return row.stage ? [row.stage] : [];
}

function stagesOf(value) {
  const list = Array.isArray(value) ? value : (value ? [value] : []);
  const out = [];
  for (const item of list) {
    const stage = String(item || '').trim();
    if (!READING_BANDS.includes(stage) || out.includes(stage)) continue;
    out.push(stage);
  }
  return out;
}

function groupView(row) {
  const stages = parseStages(row);
  return {
    id: row.id, kind: row.kind, parentId: row.parent_id || '', name: row.name,
    stage: row.stage || stages[0] || '', stages,
    sort: Number(row.sort) || 0, createdAt: row.created_at,
  };
}

function itemView(row) {
  return {
    id: row.id, kind: row.kind, groupId: row.group_id || '', title: row.title,
    description: row.description || '', source: row.source, url: row.url || '',
    fileName: row.file_name || '', fileType: row.file_type || '',
    fileSize: Number(row.file_size) || 0, duration: Number(row.duration) || 0,
    hasFile: Boolean(row.file_path), hasCover: Boolean(row.cover),
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function canViewItem(req, row) {
  if (!row) return false;
  if (req.session?.role === 'parent') return true;
  if (req.session?.role === 'learner') return canLearnerSeeItem(req.session.learner_id, row);
  return false;
}

function coverPayload(cover) {
  const m = String(cover || '').match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return null;
  return { type: m[1], buffer: Buffer.from(m[2], 'base64') };
}

function studyLearner(req, explicit) {
  if (req.session?.role === 'learner') return req.session.learner_id;
  return String(explicit || '');
}

/* 影音学习任务：孩子端生成/打卡，家长可按孩子查看。 */
r.get('/items/:id/study', (req, res) => {
  const item = itemOr404(req.params.id, tenantOf(req));
  if (!item || !canViewItem(req, item)) return res.status(404).json({ error: 'not_found' });
  const learnerId = studyLearner(req, req.query.learnerId);
  if (!learnerId) return res.status(400).json({ error: 'learner_required' });
  res.json({ plan: getMediaPlan(learnerId, item.id) });
});

r.post('/items/:id/study/generate', async (req, res) => {
  const item = itemOr404(req.params.id, tenantOf(req));
  if (!item || !canViewItem(req, item)) return res.status(404).json({ error: 'not_found' });
  const learnerId = studyLearner(req, req.body?.learnerId);
  const learner = learnerId ? db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId) : null;
  if (!learner) return res.status(400).json({ error: 'learner_required' });
  try {
    res.json(await generateMediaPlan({ learner, item }));
  } catch (e) {
    res.status(e.code === 'item_required' ? 400 : 500).json({ error: e.code || 'study_generate_failed', message: e.message });
  }
});

r.post('/items/:id/study/progress', (req, res) => {
  const item = itemOr404(req.params.id, tenantOf(req));
  if (!item || !canViewItem(req, item)) return res.status(404).json({ error: 'not_found' });
  const learnerId = studyLearner(req, req.body?.learnerId);
  if (!learnerId) return res.status(400).json({ error: 'learner_required' });
  try {
    res.json(saveMediaProgress({
      learnerId,
      itemId: item.id,
      checked: req.body?.checked || [],
      reflection: req.body?.reflection || '',
      complete: Boolean(req.body?.complete),
    }));
  } catch (e) {
    res.status(e.code === 'plan_not_found' ? 404 : 400).json({ error: e.code || 'study_progress_failed', message: e.message });
  }
});

r.get('/learners/:id/study', (req, res) => {
  const learnerId = studyLearner(req, req.params.id);
  if (!learnerId || (req.session?.role === 'learner' && learnerId !== req.session.learner_id)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  res.json({ items: mediaStudySummary(learnerId) });
});

/* 孩子端可访问：文件流与封面（音视频标签用 ?token= 直接引用） */
r.get('/items/:id/file', (req, res) => {
  const row = itemOr404(req.params.id, tenantOf(req));
  if (!row || !canViewItem(req, row)) return res.status(404).json({ error: 'not_found' });
  if (req.session?.role === 'learner') {
    const category = row.kind === 'video' ? 'video' : 'audio';
    if (isUsageBlocked(db, req.session.learner_id, category)) {
      return res.status(429).json({ error: 'usage_limit', category, message: category === 'video' ? '今天的看视频时间已经用完' : '今天的听音频时间已经用完' });
    }
  }
  const file = mediaFilePath(row);
  if (!file) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(path.resolve(file));
});

r.get('/items/:id/play', (req, res) => {
  const row = itemOr404(req.params.id, tenantOf(req));
  if (!row || !canViewItem(req, row)) return res.status(404).json({ error: 'not_found' });
  const group = row.group_id ? groupOr404(row.group_id, tenantOf(req)) : null;
  res.json({ item: itemView(row), group: group ? groupView(group) : null });
});

r.get('/items/:id/cover', (req, res) => {
  const row = itemOr404(req.params.id, tenantOf(req));
  if (!row || !canViewItem(req, row)) return res.status(404).json({ error: 'not_found' });
  const payload = coverPayload(row.cover);
  if (!payload) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Content-Type', payload.type);
  res.setHeader('Cache-Control', 'no-store');
  res.send(payload.buffer);
});

/** 孩子端媒体库：只返回被授权的内容（直接授权或所在分组授权，含子分组）。 */
r.get('/my', (req, res) => {
  if (req.session?.role !== 'learner' || !req.session.learner_id) {
    return res.status(403).json({ error: 'learner_only' });
  }
  const learnerId = req.session.learner_id;
  const scope = learnerMediaScope(learnerId);
  const items = db.prepare("SELECT * FROM media_items WHERE kind IN ('music','video') ORDER BY created_at DESC").all()
    .filter((row) => scope.itemIds.has(row.id) || (row.group_id && scope.groupIds.has(row.group_id)));
  const groupMap = new Map(db.prepare('SELECT * FROM media_groups').all().map((g) => [g.id, g]));
  const visibleGroupIds = new Set(scope.groupIds);
  const rootGroupIds = new Set();
  const rootItemIds = new Set();

  const addAncestors = (groupId) => {
    let gid = groupId;
    let guard = 0;
    while (gid && groupMap.has(gid) && guard < 50) {
      visibleGroupIds.add(gid);
      gid = groupMap.get(gid).parent_id;
      guard += 1;
    }
    return gid;
  };

  // 直接授权的文件夹作为根目录入口；如果父级也已经授权，则只显示最上层。
  for (const gid of scope.grantedGroupIds) {
    if (!groupMap.has(gid)) continue;
    let parent = groupMap.get(gid).parent_id;
    let covered = false;
    let guard = 0;
    while (parent && groupMap.has(parent) && guard < 50) {
      if (scope.grantedGroupIds.has(parent)) { covered = true; break; }
      parent = groupMap.get(parent).parent_id;
      guard += 1;
    }
    if (!covered) rootGroupIds.add(gid);
    addAncestors(gid);
  }

  // 直接授权的文件：如果在已授权文件夹内，就跟随文件夹；否则把最上层目录作为入口。
  for (const item of items) {
    if (!scope.itemIds.has(item.id)) continue;
    if (item.group_id && scope.groupIds.has(item.group_id)) continue;
    if (!item.group_id) {
      rootItemIds.add(item.id);
      continue;
    }
    let top = item.group_id;
    let parent = groupMap.get(top)?.parent_id;
    let guard = 0;
    while (parent && groupMap.has(parent) && guard < 50) {
      top = parent;
      parent = groupMap.get(top).parent_id;
      guard += 1;
    }
    addAncestors(item.group_id);
    rootGroupIds.add(top);
  }

  res.json({
    items: items.map(itemView),
    groups: Array.from(visibleGroupIds)
      .map((id) => groupMap.get(id))
      .filter(Boolean)
      .map(groupView),
    rootGroupIds: Array.from(rootGroupIds),
    rootItemIds: Array.from(rootItemIds),
  });
});

// 以下是管理端接口，仅管理员可用
r.use(requireParent);

/* ---------- 智能导入依赖检测与安装 ---------- */
r.get('/tools/status', (req, res) => {
  res.json(mediaToolsStatus());
});

r.post('/tools/install', (req, res) => {
  const out = startMediaToolsInstall();
  logEvent({
    actor: 'parent',
    type: 'media.tools.install',
    payload: {
      started: out.started,
      installer: out.job?.installer || '',
      command: out.job?.command || '',
      error: out.job?.error || '',
    },
  });
  res.json(out);
});

/* ---------- 分组：不限层级，parent_id 自关联 ---------- */
r.get('/groups', (req, res) => {
  const kind = kindOf(req.query.kind);
  const tenantId = tenantOf(req);
  const rows = kind
    ? db.prepare('SELECT * FROM media_groups WHERE tenant_id=? AND kind=? ORDER BY sort, created_at').all(tenantId, kind)
    : db.prepare('SELECT * FROM media_groups WHERE tenant_id=? ORDER BY kind, sort, created_at').all(tenantId);
  const counts = db.prepare(
    `SELECT group_id, COUNT(*) AS c FROM media_items WHERE tenant_id=? ${kind ? 'AND kind=?' : ''} GROUP BY group_id`,
  ).all(...(kind ? [tenantId, kind] : [tenantId]));
  const byGroup = Object.fromEntries(counts.map((x) => [x.group_id, Number(x.c)]));
  res.json({
    groups: rows.map((row) => ({ ...groupView(row), itemCount: byGroup[row.id] || 0 })),
    downloadsAvailable: ytdlpStatus().available,
  });
});

r.post('/groups', (req, res) => {
  const tenantId = tenantOf(req);
  const kind = kindOf(req.body?.kind);
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const parentId = String(req.body?.parentId || '').trim();
  if (!kind) return res.status(400).json({ error: 'bad_kind', message: '媒体类型不正确' });
  if (!name) return res.status(400).json({ error: 'bad_request', message: '分组名称不能为空' });
  const hasStageInput = req.body?.stages !== undefined || req.body?.stage !== undefined;
  let stages = stagesOf(req.body?.stages !== undefined ? req.body.stages : req.body?.stage);
  if (parentId) {
    const parent = groupOr404(parentId, tenantOf(req));
    if (!parent || parent.kind !== kind || (parent.tenant_id || 'default') !== tenantId) {
      return res.status(400).json({ error: 'bad_parent', message: '上级分组不存在' });
    }
    if (!hasStageInput) stages = parseStages(parent);
  }
  const stage = stages[0] || '';
  const id = uid('mg_');
  const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM media_groups WHERE tenant_id=? AND kind=? AND parent_id=?').get(tenantId, kind, parentId).s || 0) + 1;
  db.prepare('INSERT INTO media_groups(id,tenant_id,kind,parent_id,name,stage,stages,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(id, tenantId, kind, parentId, name, stage, JSON.stringify(stages), sort, nowIso());
  logEvent({ actor: 'parent', type: 'media.group.create', payload: { id, kind, name, parentId, stages } });
  res.status(201).json(groupView(db.prepare('SELECT * FROM media_groups WHERE id=?').get(id)));
});

r.patch('/groups/:id', (req, res) => {
  const cur = groupOr404(req.params.id, tenantOf(req));
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const name = req.body?.name == null ? cur.name : String(req.body.name).trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '分组名称不能为空' });
  const hasStageInput = req.body?.stages !== undefined || req.body?.stage !== undefined;
  const stages = hasStageInput
    ? stagesOf(req.body?.stages !== undefined ? req.body.stages : req.body.stage)
    : parseStages(cur);
  const stage = stages[0] || '';
  if (req.body?.parentId === undefined) {
    db.prepare('UPDATE media_groups SET name=?, stage=?, stages=? WHERE id=?').run(name, stage, JSON.stringify(stages), cur.id);
    return res.json(groupView(db.prepare('SELECT * FROM media_groups WHERE id=?').get(cur.id)));
  }
  const parentId = String(req.body.parentId || '').trim();
  if (parentId) {
    const parent = groupOr404(parentId, tenantOf(req));
    if (!parent || parent.kind !== cur.kind) {
      return res.status(400).json({ error: 'bad_parent', message: '上级分组不存在' });
    }
    // 防环：目标不能是自身或自己的后代
    let cursor = parent;
    while (cursor) {
      if (cursor.id === cur.id) {
        return res.status(409).json({ error: 'cycle', message: '不能移动到自身或其子分组' });
      }
      cursor = cursor.parent_id ? groupOr404(cursor.parent_id, tenantOf(req)) : null;
    }
  }
  db.prepare('UPDATE media_groups SET name=?, parent_id=?, stage=?, stages=? WHERE id=?')
    .run(name, parentId, stage, JSON.stringify(stages), cur.id);
  logEvent({ actor: 'parent', type: 'media.group.update', payload: { id: cur.id, name, parentId, stages } });
  res.json(groupView(db.prepare('SELECT * FROM media_groups WHERE id=?').get(cur.id)));
});

r.delete('/groups/:id', (req, res) => {
  const cur = groupOr404(req.params.id, tenantOf(req));
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const mode = req.query.mode === 'purge' ? 'purge' : 'keep';

  // 彻底删除：先收集整棵子树，再在同一事务里删授权、条目和分组。
  if (mode === 'purge') {
    const groupIds = db.prepare(
      `WITH RECURSIVE subtree(id) AS (
         SELECT id FROM media_groups WHERE id=?
         UNION ALL
         SELECT g.id FROM media_groups g JOIN subtree s ON g.parent_id = s.id
       )
       SELECT id FROM subtree`,
    ).all(cur.id).map((row) => row.id);
    const placeholders = groupIds.map(() => '?').join(',');
    const items = db.prepare(
      `SELECT id,file_path FROM media_items WHERE group_id IN (${placeholders})`,
    ).all(...groupIds);
    db.exec('BEGIN');
    try {
      for (const groupId of groupIds) {
        db.prepare("DELETE FROM media_grants WHERE source_type='group' AND source_id=?").run(groupId);
      }
      for (const item of items) {
        db.prepare("DELETE FROM media_grants WHERE source_type='item' AND source_id=?").run(item.id);
      }
      db.prepare(`DELETE FROM media_items WHERE group_id IN (${placeholders})`).run(...groupIds);
      db.prepare(`DELETE FROM media_groups WHERE id IN (${placeholders})`).run(...groupIds);
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      return res.status(500).json({ error: 'delete_failed' });
    }
    // 文件删除放在事务提交之后，避免数据库回滚后文件已经丢失。
    for (const item of items) {
      if (item.file_path) { try { fs.unlinkSync(item.file_path); } catch { /* ignore */ } }
    }
    logEvent({
      actor: 'parent',
      type: 'media.group.delete',
      payload: { id: cur.id, name: cur.name, mode, deletedGroups: groupIds.length, deletedItems: items.length },
    });
    return res.json({
      ok: true, mode, deletedGroups: groupIds.length, deletedItems: items.length,
    });
  }

  // 删除分组：子分组与条目上移到被删分组的父级，不丢内容
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE media_groups SET parent_id=? WHERE parent_id=?').run(cur.parent_id || '', cur.id);
    db.prepare('UPDATE media_items SET group_id=? WHERE group_id=?').run(cur.parent_id || '', cur.id);
    db.prepare("DELETE FROM media_grants WHERE source_type='group' AND source_id=?").run(cur.id);
    db.prepare('DELETE FROM media_groups WHERE id=?').run(cur.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'delete_failed' });
  }
  logEvent({ actor: 'parent', type: 'media.group.delete', payload: { id: cur.id, name: cur.name, mode } });
  res.json({ ok: true, mode });
});

/* ---------- 条目 ---------- */
r.get('/items', (req, res) => {
  const kind = kindOf(req.query.kind);
  const groupId = req.query.groupId == null ? null : String(req.query.groupId);
  const stage = String(req.query.stage || '').trim();
  const byStage = stage && stage !== '全部';
  const alias = byStage ? 'i.' : '';
  const clauses = [];
  const params = [];
  clauses.push(`${alias}tenant_id=?`);
  params.push(tenantOf(req));
  if (kind) { clauses.push(`${alias}kind=?`); params.push(kind); }
  if (groupId != null) { clauses.push(`${alias}group_id=?`); params.push(groupId); }
  if (byStage) {
    if (stage === '通用') {
      clauses.push(`(${alias}group_id='' OR g.stages='[]' OR g.stage='')`);
    } else {
      clauses.push(`(g.stage=? OR EXISTS (SELECT 1 FROM json_each(g.stages) AS je WHERE je.value=?))`);
      params.push(stage, stage);
    }
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const source = byStage
    ? 'media_items i LEFT JOIN media_groups g ON g.id = i.group_id AND g.tenant_id = i.tenant_id'
    : 'media_items i';
  const select = byStage ? 'i.*' : '*';

  // 文件管理器排序：字段白名单，避免把查询参数拼进 SQL。
  const sortMap = {
    name: 'title COLLATE NOCASE',
    created: 'created_at',
    size: 'file_size',
    duration: 'duration',
  };
  const sortKey = sortMap[String(req.query.sort || 'created')] || sortMap.created;
  const direction = String(req.query.order || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const orderBy = `${alias}${sortKey} ${direction}, ${alias}created_at DESC`;

  const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM ${source} ${where}`).get(...params).c) || 0;
  // limit=0/缺省表示不分页（兼容旧调用）；管理端文件视图传 limit 与 offset。
  const limit = Math.min(200, Math.max(0, Number(req.query.limit) || 0));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const pageSql = limit > 0 ? ' LIMIT ? OFFSET ?' : '';
  const pageParams = limit > 0 ? [limit, offset] : [];
  const rows = db.prepare(
    `SELECT ${select} FROM ${source} ${where} ORDER BY ${orderBy}${pageSql}`,
  ).all(...params, ...pageParams);
  res.json({ items: rows.map(itemView), total, limit: limit || total, offset });
});

r.post('/items/link', (req, res) => {
  const kind = kindOf(req.body?.kind);
  const title = String(req.body?.title || '').trim().slice(0, 160);
  const url = String(req.body?.url || '').trim().slice(0, 2000);
  const groupId = String(req.body?.groupId || '').trim();
  const description = String(req.body?.description || '').trim().slice(0, 1000);
  if (!kind) return res.status(400).json({ error: 'bad_kind', message: '媒体类型不正确' });
  if (!title) return res.status(400).json({ error: 'bad_request', message: '标题不能为空' });
  if (!urlOk(url)) return res.status(400).json({ error: 'bad_url', message: '请填写 http 或 https 链接' });
  if (groupId) {
    const g = groupOr404(groupId, tenantOf(req));
    if (!g || g.kind !== kind) return res.status(400).json({ error: 'bad_group', message: '分组不存在' });
  }
  const id = uid('mi_');
  const now = nowIso();
  const tenantId = tenantOf(req);
  db.prepare(
    `INSERT INTO media_items(id,tenant_id,kind,group_id,title,description,source,url,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, tenantId, kind, groupId, title, description, 'link', url, now, now);
  // 外链封面异步抓取，不阻塞保存；绑定当前连接避免切换空间后写错库
  const conn = getActiveDb();
  buildCoverForItem({ kind, title, pageUrl: url })
    .then((cover) => { if (cover) conn.prepare('UPDATE media_items SET cover=? WHERE id=?').run(cover, id); })
    .catch(() => {});
  logEvent({ actor: 'parent', type: 'media.item.link', payload: { id, kind, title } });
  res.status(201).json(itemView(itemOr404(id, tenantOf(req))));
});

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.mkdirSync(paths.MEDIA_DIR, { recursive: true });
    cb(null, paths.MEDIA_DIR);
  },
  filename: (req, file, cb) => {
    const safeExt = extOf(file.originalname).replace(/[^.a-z0-9]/g, '');
    cb(null, `media_${crypto.randomUUID()}${safeExt ? `.${safeExt}` : ''}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024, files: 1 },
});

function uploadOne(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? '媒体文件不能超过 2GB' : '媒体文件上传失败';
      return res.status(400).json({ error: 'upload_failed', message });
    }
    next();
  });
}

r.post('/items/upload', uploadOne, async (req, res) => {
  const kind = kindOf(req.body?.kind);
  const cleanup = () => { try { if (req.file?.path) fs.unlinkSync(req.file.path); } catch { /* ignore */ } };
  if (!kind) { cleanup(); return res.status(400).json({ error: 'bad_kind', message: '媒体类型不正确' }); }
  if (!req.file) return res.status(400).json({ error: 'file_required', message: '请选择媒体文件' });
  if (!fileAllowed(kind, req.file.originalname, req.file.mimetype)) {
    cleanup();
    return res.status(400).json({
      error: 'bad_file_type',
      message: kind === 'music' ? '请上传音频文件' : '请上传视频文件',
    });
  }
  const groupId = String(req.body?.groupId || '').trim();
  if (groupId) {
    const g = groupOr404(groupId, tenantOf(req));
    if (!g || g.kind !== kind) { cleanup(); return res.status(400).json({ error: 'bad_group', message: '分组不存在' }); }
  }
  const title = String(req.body?.title || '').trim().slice(0, 160)
    || String(req.file.originalname || '').replace(/\.[^.]+$/, '').slice(0, 160) || '未命名媒体';
  const description = String(req.body?.description || '').trim().slice(0, 1000);
  const id = uid('mi_');
  const now = nowIso();
  const cover = await buildCoverForItem({ filePath: req.file.path, kind, title });
  const tenantId = tenantOf(req);
  db.prepare(
    `INSERT INTO media_items(id,tenant_id,kind,group_id,title,description,source,file_path,file_name,file_type,file_size,cover,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, tenantId, kind, groupId, title, description, 'upload',
    req.file.path, String(req.file.originalname || '').slice(0, 200),
    String(req.file.mimetype || '').slice(0, 100), Number(req.file.size) || 0, cover, now, now,
  );
  logEvent({ actor: 'parent', type: 'media.item.upload', payload: { id, kind, title, size: req.file.size } });
  res.status(201).json(itemView(itemOr404(id, tenantOf(req))));
});

r.patch('/items/:id', (req, res) => {
  const cur = itemOr404(req.params.id, tenantOf(req));
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const title = req.body?.title == null ? cur.title : String(req.body.title).trim().slice(0, 160);
  if (!title) return res.status(400).json({ error: 'bad_request', message: '标题不能为空' });
  const description = req.body?.description == null ? cur.description : String(req.body.description).slice(0, 1000);
  const groupId = req.body?.groupId == null ? cur.group_id : String(req.body.groupId || '').trim();
  if (groupId) {
    const g = groupOr404(groupId, tenantOf(req));
    if (!g || g.kind !== cur.kind) return res.status(400).json({ error: 'bad_group', message: '分组不存在' });
  }
  let url = cur.url;
  if (req.body?.url != null) {
    url = String(req.body.url).trim().slice(0, 2000);
    if (cur.source === 'link' && !urlOk(url)) {
      return res.status(400).json({ error: 'bad_url', message: '请填写 http 或 https 链接' });
    }
  }
  db.prepare('UPDATE media_items SET title=?, description=?, group_id=?, url=?, updated_at=? WHERE id=?')
    .run(title, description, groupId, url, nowIso(), cur.id);
  res.json(itemView(itemOr404(cur.id, tenantOf(req))));
});

r.delete('/items/:id', (req, res) => {
  const cur = itemOr404(req.params.id, tenantOf(req));
  if (!cur) return res.status(404).json({ error: 'not_found' });
  if (cur.file_path) { try { fs.unlinkSync(cur.file_path); } catch { /* ignore */ } }
  db.prepare("DELETE FROM media_grants WHERE source_type='item' AND source_id=?").run(cur.id);
  db.prepare('DELETE FROM media_items WHERE id=?').run(cur.id);
  logEvent({ actor: 'parent', type: 'media.item.delete', payload: { id: cur.id, title: cur.title } });
  res.json({ ok: true });
});

/* ---------- 媒体授权 ---------- */
r.get('/grants', (req, res) => {
  const sourceType = req.query.sourceType === 'group' ? 'group' : 'item';
  const sourceId = String(req.query.sourceId || '');
  const source = sourceType === 'group' ? groupOr404(sourceId, tenantOf(req)) : itemOr404(sourceId, tenantOf(req));
  if (!source) return res.status(404).json({ error: 'not_found' });
  res.json({ ...grantsForSource(sourceType, sourceId) });
});

r.put('/grants', (req, res) => {
  const sourceType = req.body?.sourceType === 'group' ? 'group' : 'item';
  const sourceId = String(req.body?.sourceId || '');
  const source = sourceType === 'group' ? groupOr404(sourceId, tenantOf(req)) : itemOr404(sourceId, tenantOf(req));
  if (!source) return res.status(404).json({ error: 'not_found' });
  const learnerIds = Array.from(new Set(Array.isArray(req.body?.learnerIds) ? req.body.learnerIds.map(String) : []))
    .filter((id) => db.prepare('SELECT 1 FROM learners WHERE id=?').get(id));
  const classIds = Array.from(new Set(Array.isArray(req.body?.classIds) ? req.body.classIds.map(String) : []))
    .filter((id) => db.prepare('SELECT 1 FROM learner_groups WHERE id=?').get(id));
  replaceGrants({ kind: source.kind, sourceType, sourceId, learnerIds, classIds });
  logEvent({
    actor: 'parent', type: 'media.grant.update',
    payload: { sourceType, sourceId, learners: learnerIds.length, classes: classIds.length },
  });
  res.json({ ok: true, learnerIds, classIds });
});

r.get('/grant-summary', (req, res) => {
  const kind = kindOf(req.query.kind);
  if (!kind) return res.status(400).json({ error: 'bad_kind' });
  res.json(grantSummary(kind));
});

/** 某文件夹祖先链（不含自身）授权覆盖到的孩子集合。 */
function chainLearnerScope(groupId, tenantId) {
  const ids = new Set();
  let cursor = groupId || '';
  const seen = new Set();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const row = db.prepare('SELECT id, parent_id FROM media_groups WHERE id=? AND tenant_id=?').get(cursor, tenantId);
    if (!row) break;
    const grants = grantsForSource('group', row.id);
    for (const lid of grants.learnerIds) ids.add(lid);
    for (const cid of grants.classIds) {
      for (const l of db.prepare('SELECT id FROM learners WHERE group_id=?').all(cid)) ids.add(l.id);
    }
    cursor = row.parent_id || '';
  }
  return ids;
}

/** 移动冲突检查：对比来源/目标文件夹祖先链的授权覆盖，找出移动后会失去访问的孩子。 */
r.post('/move-check', (req, res) => {
  const tenantId = tenantOf(req);
  const sourceType = req.body?.sourceType === 'group' ? 'group' : 'item';
  const sourceId = String(req.body?.sourceId || '');
  const targetGroupId = String(req.body?.targetGroupId || '').trim();
  const source = sourceType === 'group' ? groupOr404(sourceId, tenantId) : itemOr404(sourceId, tenantId);
  if (!source) return res.status(404).json({ error: 'not_found' });
  let target = null;
  if (targetGroupId) {
    target = groupOr404(targetGroupId, tenantId);
    if (!target || target.kind !== source.kind) {
      return res.status(400).json({ error: 'bad_group', message: '目标文件夹不存在' });
    }
    if (sourceType === 'group') {
      // 防环：目标不能是自身或自己的后代（与 PATCH /groups/:id 一致）
      let cursor = target;
      while (cursor) {
        if (cursor.id === sourceId) return res.status(409).json({ error: 'cycle', message: '不能移动到自身或其子文件夹' });
        cursor = cursor.parent_id ? groupOr404(cursor.parent_id, tenantId) : null;
      }
    }
  }
  const fromGroupId = sourceType === 'item' ? (source.group_id || '') : (source.parent_id || '');
  const before = chainLearnerScope(fromGroupId, tenantId);
  const after = chainLearnerScope(targetGroupId, tenantId);
  const losing = [...before].filter((id) => !after.has(id)).map((lid) => {
    const l = db.prepare('SELECT name, avatar, initial FROM learners WHERE id=?').get(lid);
    return l ? { id: lid, name: l.name, avatar: l.avatar || '', initial: l.initial } : { id: lid, name: lid, avatar: '', initial: '?' };
  });
  losing.sort((a, b) => a.name.localeCompare(b.name));
  res.json({ losing, targetName: target ? target.name : '根目录' });
});

/** 文件夹详情：基本信息 + 授权对象 + 子级统计 + 总容量（含子文件夹）。 */
r.get('/groups/:id/detail', (req, res) => {
  const tenantId = tenantOf(req);
  const row = db.prepare('SELECT * FROM media_groups WHERE id=? AND tenant_id=?').get(req.params.id, tenantId);
  if (!row) return res.status(404).json({ error: 'not_found' });
  // 收集本文件夹及全部后代文件夹 ID
  const groupRows = db.prepare('SELECT id, parent_id FROM media_groups WHERE tenant_id=?').all(tenantId);
  const childMap = new Map();
  for (const g of groupRows) {
    const pid = g.parent_id || '';
    if (!childMap.has(pid)) childMap.set(pid, []);
    childMap.get(pid).push(g.id);
  }
  const descendants = new Set([row.id]);
  const queue = [row.id];
  while (queue.length) {
    const cur = queue.shift();
    for (const child of childMap.get(cur) || []) {
      if (!descendants.has(child)) { descendants.add(child); queue.push(child); }
    }
  }
  const ids = [...descendants];
  const ph = ids.map(() => '?').join(',');
  // 统计
  const directFolders = (childMap.get(row.id) || []).length;
  const directItems = db.prepare('SELECT COUNT(*) AS c FROM media_items WHERE group_id=? AND tenant_id=?').get(row.id, tenantId).c;
  const allItems = db.prepare(`SELECT file_size, kind FROM media_items WHERE group_id IN (${ph}) AND tenant_id=?`).all(...ids, tenantId);
  const totalSize = allItems.reduce((sum, r2) => sum + (Number(r2.file_size) || 0), 0);
  const musicCount = allItems.filter((r2) => r2.kind === 'music').length;
  const videoCount = allItems.filter((r2) => r2.kind === 'video').length;
  const readingCount = db.prepare(`SELECT COUNT(*) AS c FROM reading_library WHERE group_id IN (${ph}) AND tenant_id=?`).all(...ids, tenantId).c;
  // 授权对象
  const grants = grantsForSource('group', row.id);
  const learnerNames = grants.learnerIds.map((lid) => {
    const l = db.prepare('SELECT name, avatar, initial FROM learners WHERE id=?').get(lid);
    return l ? { id: lid, name: l.name, avatar: l.avatar || '', initial: l.initial } : { id: lid, name: lid, avatar: '', initial: '?' };
  });
  const classNames = grants.classIds.map((cid) => {
    const g = db.prepare('SELECT name FROM learner_groups WHERE id=?').get(cid);
    return g ? { id: cid, name: g.name } : { id: cid, name: cid };
  });
  const parent = row.parent_id
    ? db.prepare('SELECT name FROM media_groups WHERE id=?').get(row.parent_id)
    : null;
  res.json({
    id: row.id, name: row.name, kind: row.kind,
    parentName: parent ? parent.name : '',
    stages: row.stages ? JSON.parse(row.stages) : [],
    createdAt: row.created_at,
    directFolders, directItems,
    totalItems: allItems.length + readingCount,
    totalSize,
    musicCount, videoCount, readingCount,
    grants: { learnerNames, classNames },
  });
});

r.post('/items/:id/cover', async (req, res) => {
  const row = itemOr404(req.params.id, tenantOf(req));
  if (!row) return res.status(404).json({ error: 'not_found' });
  const cover = await buildCoverForItem({
    filePath: row.file_path, kind: row.kind, title: row.title,
    pageUrl: row.source === 'link' ? row.url : '',
  });
  db.prepare('UPDATE media_items SET cover=?, updated_at=? WHERE id=?').run(cover, nowIso(), row.id);
  res.json({ ok: true, hasCover: Boolean(cover) });
});

/* ---------- 智能导入（下载后入库） ---------- */
function looksLikeDirectMedia(url, kind) {
  try {
    const ext = extOf(new URL(url).pathname);
    if (!ext) return false;
    return kind === 'music' ? AUDIO_EXT.has(ext) : (VIDEO_EXT.has(ext) || AUDIO_EXT.has(ext));
  } catch {
    return false;
  }
}

/** 只检查链接：不创建下载任务，让前端先决定下载当前、全部或选择剧集。 */
r.post('/items/inspect', async (req, res) => {
  const kind = kindOf(req.body?.kind);
  const url = String(req.body?.url || '').trim().slice(0, 2000);
  if (!kind) return res.status(400).json({ error: 'bad_kind', message: '媒体类型不正确' });
  if (!urlOk(url)) return res.status(400).json({ error: 'bad_url', message: '请填写 http 或 https 链接' });
  if (looksLikeDirectMedia(url, kind)) {
    return res.json({ type: 'single', direct: true, title: '', duration: 0 });
  }
  if (!ytdlpStatus().available) {
    return res.status(503).json({
      error: 'ytdlp_unavailable',
      message: '服务器未安装 yt-dlp，无法检查网页链接；直链文件仍可直接下载。',
    });
  }
  const info = await inspectMediaPlaylist(url);
  if (!info) {
    return res.json({
      type: 'single', checked: false,
      message: '没有读取到剧集目录，将按单个内容导入；如果地址无效，下载时会提示失败。',
    });
  }
  if (info.isPlaylist) {
    return res.json({
      type: 'playlist',
      site: info.site || '',
      title: info.title,
      count: info.count,
      episodes: info.episodes.map((episode) => ({
        index: episode.index, title: episode.title, duration: episode.duration,
      })),
    });
  }
  return res.json({
    type: 'single', checked: true, site: info.site || '',
    title: info.title || '', duration: info.duration || 0,
  });
});

r.post('/items/download', async (req, res) => {
  const kind = kindOf(req.body?.kind);
  const url = String(req.body?.url || '').trim().slice(0, 2000);
  const mode = kind === 'music' ? 'audio' : (req.body?.mode === 'audio' ? 'audio' : 'video');
  const title = String(req.body?.title || '').trim().slice(0, 160);
  const groupId = String(req.body?.groupId || '').trim();
  const rawChoice = String(req.body?.playlistChoice || '');
  const playlistChoice = ['all', 'single', 'selected'].includes(rawChoice) ? rawChoice : '';
  const episodeIndexes = [...new Set(
    (Array.isArray(req.body?.episodeIndexes) ? req.body.episodeIndexes : [])
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value > 0),
  )].sort((a, b) => a - b).slice(0, 2000);
  if (!kind) return res.status(400).json({ error: 'bad_kind', message: '媒体类型不正确' });
  if (!urlOk(url)) return res.status(400).json({ error: 'bad_url', message: '请填写 http 或 https 链接' });
  if (playlistChoice === 'selected' && !episodeIndexes.length) {
    return res.status(400).json({ error: 'no_episodes', message: '请至少选择一集' });
  }
  if (groupId) {
    const g = groupOr404(groupId, tenantOf(req));
    if (!g || g.kind !== kind) return res.status(400).json({ error: 'bad_group', message: '分组不存在' });
  }

  // 合集先只读目录；单个内容按当前地址下载。
  let playlistInfo = null;
  let downloadUrl = url;
  const collectionChoice = playlistChoice === 'all' || playlistChoice === 'selected';
  if (collectionChoice || isBilibiliUrl(url)) {
    playlistInfo = await inspectMediaPlaylist(url);
    if (collectionChoice) {
      if (!playlistInfo?.isPlaylist) {
        return res.status(400).json({ error: 'not_playlist', message: '没有识别到剧集，请重新检查链接' });
      }
      if (playlistChoice === 'selected') {
        const validIndexes = new Set(playlistInfo.episodes.map((episode) => episode.index));
        if (episodeIndexes.some((index) => !validIndexes.has(index))) {
          return res.status(400).json({ error: 'bad_episodes', message: '选择的剧集已变化，请重新检查链接' });
        }
      }
    } else if (playlistInfo?.isPlaylist && !playlistChoice) {
      return res.status(409).json({
        error: 'playlist_detected',
        message: `检测到《${playlistInfo.title}》共 ${playlistInfo.count} 集`,
        playlist: {
          title: playlistInfo.title,
          count: playlistInfo.count,
          episodes: playlistInfo.episodes.slice(0, 8).map((e) => ({
            index: e.index, title: e.title, duration: e.duration,
          })),
        },
      });
    }
    // 只下当前一条时，剧集总览页没有“当前集”，落到第 1 集；明确带 ep/p 的地址保持原样。
    const pointsToEpisode = /\/ep\d+/i.test(url) || /[?&]p=\d+/i.test(url);
    if (playlistChoice === 'single' && playlistInfo?.isPlaylist && !pointsToEpisode) {
      downloadUrl = playlistInfo.episodes[0]?.url || url;
    }
  }
  const playlistAll = playlistChoice === 'all' && playlistInfo?.isPlaylist;
  const playlistIndices = playlistChoice === 'selected' ? episodeIndexes : [];
  const episodeCount = playlistAll
    ? playlistInfo.count
    : (playlistIndices.length || 1);

  const id = uid('mj_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO media_jobs(id,kind,mode,url,title,group_id,playlist_all,playlist_indices,status,progress,message,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,'queued',0,'排队中',?,?)`,
  ).run(id, kind, mode, downloadUrl, title, groupId, playlistAll ? 1 : 0, playlistIndices.join(','), now, now);
  logEvent({
    actor: 'parent', type: 'media.download.start',
    payload: {
      id, kind, mode, url, downloadUrl, playlistAll, playlistIndices,
      episodeCount,
    },
  });
  // 绑定任务发起时的数据库连接：下载过程中管理员切换模式也不会写错空间
  runMediaJob(id, {
    url: downloadUrl, kind, mode, title, groupId,
    playlistAll, playlistInfo, playlistIndices,
  }, getActiveDb()).catch(() => {});
  res.status(201).json(mediaJobView(db.prepare('SELECT * FROM media_jobs WHERE id=?').get(id)));
});

r.get('/jobs/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM media_jobs WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  res.json(mediaJobView(row));
});

r.get('/jobs', (req, res) => {
  const rows = db.prepare(
    "SELECT * FROM media_jobs WHERE status IN ('queued','running') ORDER BY created_at DESC LIMIT 20",
  ).all();
  res.json({ jobs: rows.map(mediaJobView), downloadsAvailable: ytdlpStatus().available });
});

export default r;
