import fs from 'node:fs';
import { Router } from 'express';
import AdmZip from 'adm-zip';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { READING_BANDS } from '../subjects.js';
import { SPECIAL_LEVELS } from '../specials.js';
import {
  packageError, packagePath, readZipPackage, savePackage, sendZip, zipUpload,
} from '../packageKit.js';

const r = Router();
r.use(auth, requireParent);

const FORMAT = 'easy-tutor-special-package';

function naturalKey(module) {
  return `${module.band}|${module.category}|${module.title}`;
}

function normalizeGoals(value) {
  if (!Array.isArray(value)) return [];
  return value.map((goal) => String(goal).trim().slice(0, 200)).filter(Boolean).slice(0, 20);
}

function normalizeModule(raw, index) {
  const title = String(raw?.title || '').trim().slice(0, 80);
  const category = String(raw?.category || '').trim().slice(0, 20);
  const band = String(raw?.band || '').trim();
  const level = String(raw?.level || '基础').trim();
  if (!title) throw packageError(422, `第 ${index + 1} 个专项缺少名称`);
  if (!category) throw packageError(422, `第 ${index + 1} 个专项缺少类别`);
  if (!READING_BANDS.includes(band)) throw packageError(422, `专项「${title}」的学段无效`);
  if (!SPECIAL_LEVELS.includes(level)) throw packageError(422, `专项「${title}」的难度无效`);
  return {
    id: String(raw?.id || '').slice(0, 80),
    title,
    category,
    band,
    level,
    summary: String(raw?.summary || '').trim().slice(0, 300),
    goals: normalizeGoals(raw?.goals),
    content: String(raw?.content || '').slice(0, 30000),
    practice: String(raw?.practice || '').slice(0, 3000),
    sort: Number(raw?.sort) || 0,
  };
}

function currentMeta(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    band: row.band,
    level: row.level,
    summary: row.summary || '',
    goalCount: (() => { try { return JSON.parse(row.goals || '[]').length; } catch { return 0; } })(),
  };
}

function moduleMeta(module) {
  return {
    id: module.id,
    title: module.title,
    category: module.category,
    band: module.band,
    level: module.level,
    summary: module.summary,
    goalCount: module.goals.length,
  };
}

function changeLabels(current, module) {
  const changes = [];
  if (current.title !== module.title) changes.push('专项名称');
  if (current.category !== module.category) changes.push('类别');
  if (current.band !== module.band) changes.push('学段');
  if (current.level !== module.level) changes.push('难度');
  if ((current.summary || '') !== module.summary) changes.push('简介');
  let currentGoals = [];
  try { currentGoals = JSON.parse(current.goals || '[]'); } catch { currentGoals = []; }
  if (JSON.stringify(normalizeGoals(currentGoals)) !== JSON.stringify(module.goals)) changes.push('学习目标');
  if ((current.content || '') !== module.content) changes.push('专项讲解');
  if ((current.practice || '') !== module.practice) changes.push('练习任务');
  return changes;
}

function loadPackage(buffer) {
  const { zip, manifest } = readZipPackage(buffer, { format: FORMAT, label: '专项训练' });
  const rawModules = Array.isArray(manifest?.modules) ? manifest.modules : [];
  if (!rawModules.length) throw packageError(422, '内容包里没有专项');
  if (rawModules.length > 2000) throw packageError(422, '内容包内专项数量过多');
  const modules = [];
  const ids = new Set();
  const naturals = new Set();
  for (let i = 0; i < rawModules.length; i += 1) {
    const module = normalizeModule(rawModules[i], i);
    if (module.id && ids.has(module.id)) throw packageError(422, `内容包内存在重复专项 ID：${module.title}`);
    if (module.id) ids.add(module.id);
    const natural = naturalKey(module);
    if (naturals.has(natural)) throw packageError(422, `内容包内存在重复专项：${module.title}`);
    naturals.add(natural);
    modules.push(module);
  }
  return { zip, manifest, modules };
}

function buildDiff(loaded) {
  const currentRows = db.prepare('SELECT * FROM special_modules ORDER BY sort, category, title').all();
  const byId = new Map(currentRows.map((row) => [row.id, row]));
  const byNatural = new Map(currentRows.map((row) => [naturalKey(row), row]));
  const items = { new: [], update: [], same: [], conflict: [] };
  const matchedIds = new Set();

  for (const module of loaded.modules) {
    const base = { key: module.id || naturalKey(module), book: moduleMeta(module) };
    const idMatch = module.id ? byId.get(module.id) : null;
    const naturalMatch = byNatural.get(naturalKey(module));
    if (idMatch && naturalMatch && idMatch.id !== naturalMatch.id) {
      matchedIds.add(idMatch.id);
      matchedIds.add(naturalMatch.id);
      items.conflict.push({
        ...base,
        current: [currentMeta(idMatch), currentMeta(naturalMatch)],
        conflictReason: '同一 ID 与同名专项指向两条不同记录',
      });
      continue;
    }
    const current = idMatch || naturalMatch;
    if (current) {
      matchedIds.add(current.id);
      const changes = changeLabels(current, module);
      const item = { ...base, key: current.id, current: currentMeta(current), changes };
      if (changes.length) items.update.push(item);
      else items.same.push(item);
    } else {
      items.new.push(base);
    }
  }

  const scope = String(loaded.manifest.scope || 'all');
  const scoped = scope === 'all' ? currentRows : currentRows.filter((row) => row.category === scope);
  const currentOnly = scoped.filter((row) => !matchedIds.has(row.id)).map(currentMeta);
  return {
    items,
    currentOnly,
    summary: {
      total: loaded.modules.length,
      new: items.new.length,
      update: items.update.length,
      same: items.same.length,
      conflict: items.conflict.length,
      currentOnly: currentOnly.length,
    },
  };
}

function writeModule(id, module, existing) {
  if (existing) {
    db.prepare(
      `UPDATE special_modules SET title=?, category=?, band=?, level=?, summary=?, goals=?,
         content=?, practice=? WHERE id=?`,
    ).run(
      module.title, module.category, module.band, module.level, module.summary,
      JSON.stringify(module.goals), module.content, module.practice, id,
    );
  } else {
    const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM special_modules').get().s || 0) + 1;
    db.prepare(
      `INSERT INTO special_modules(id,title,category,band,level,summary,goals,content,practice,sort,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id, module.title, module.category, module.band, module.level, module.summary,
      JSON.stringify(module.goals), module.content, module.practice, sort, nowIso(),
    );
  }
}

/* ---------- 导出 ---------- */
r.get('/imports/specials/export', (req, res) => {
  try {
    const scope = String(req.query.category || 'all');
    const all = db.prepare('SELECT * FROM special_modules ORDER BY sort, category, title').all();
    const rows = scope === 'all' ? all : all.filter((row) => row.category === scope);
    if (!rows.length) return res.status(404).json({ error: 'empty_library', message: '当前范围内没有可导出的专项' });
    const zip = new AdmZip();
    const manifest = {
      format: FORMAT, version: 1, app: 'EasyTutor', exportedAt: nowIso(),
      scope, count: rows.length, modules: [],
    };
    for (const row of rows) {
      let goals = [];
      try { goals = JSON.parse(row.goals || '[]'); } catch { goals = []; }
      manifest.modules.push({
        id: row.id, title: row.title, category: row.category, band: row.band, level: row.level,
        summary: row.summary, goals, content: row.content, practice: row.practice,
        sort: Number(row.sort) || 0, createdAt: row.created_at,
      });
    }
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    const stamp = new Date().toISOString().slice(0, 10);
    sendZip(res, zip, `easy-tutor-specials-${scope === 'all' ? 'all' : scope}-${stamp}.zip`);
  } catch (e) {
    console.error('[specials export]', e);
    res.status(500).json({ error: 'export_failed', message: '导出专项包失败' });
  }
});

/* ---------- 检查差异 ---------- */
r.post('/imports/specials/inspect', zipUpload, (req, res) => {
  if (!req.file?.buffer) return res.status(400).json({ error: 'file_required', message: '请选择专项内容包' });
  let loaded;
  try { loaded = loadPackage(req.file.buffer); }
  catch (e) { return res.status(e.status || 422).json({ error: 'package_invalid', message: e.message }); }
  const diff = buildDiff(loaded);
  const packageId = savePackage(req.file.buffer);
  res.json({
    packageId,
    filename: req.file.originalname || 'specials.zip',
    exportedAt: loaded.manifest.exportedAt || '',
    scope: loaded.manifest.scope || '',
    summary: diff.summary,
    items: diff.items,
    currentOnly: diff.currentOnly,
  });
});

/* ---------- 确认导入 ---------- */
r.post('/imports/specials/commit', (req, res) => {
  const file = packagePath(req.body?.packageId);
  if (!file || !fs.existsSync(file)) {
    return res.status(404).json({ error: 'package_not_found', message: '内容包已过期，请重新选择文件检查差异' });
  }
  const mode = req.body?.mode === 'overwrite' ? 'overwrite' : 'merge';
  const removeMissing = mode === 'overwrite' && req.body?.removeMissing === true;
  let loaded;
  let diff;
  try {
    loaded = loadPackage(fs.readFileSync(file));
    diff = buildDiff(loaded);
  } catch (e) {
    return res.status(e.status || 422).json({ error: 'package_invalid', message: e.message });
  }

  const apply = [];
  for (const item of diff.items.new) apply.push({ ...item, action: 'create' });
  if (mode === 'overwrite') {
    for (const item of diff.items.update) apply.push({ ...item, action: 'update' });
    for (const item of diff.items.conflict) apply.push({ ...item, action: 'conflict' });
  }
  const deleteRows = [];
  const deleteIds = new Set();
  if (mode === 'overwrite') {
    for (const item of diff.items.conflict) {
      for (const current of item.current || []) {
        if (!deleteIds.has(current.id)) { deleteIds.add(current.id); deleteRows.push(current); }
      }
    }
    if (removeMissing) {
      for (const current of diff.currentOnly) {
        if (!deleteIds.has(current.id)) { deleteIds.add(current.id); deleteRows.push(current); }
      }
    }
  }
  const skipped = mode === 'merge' ? diff.items.update.length + diff.items.conflict.length : 0;

  if (!apply.length && !deleteRows.length) {
    try { fs.unlinkSync(file); } catch { /* ignore */ }
    return res.json({ ok: true, mode, created: 0, updated: 0, resolved: 0, deleted: 0, skipped, unchanged: diff.items.same.length, warnings: [] });
  }

  let created = 0;
  let updated = 0;
  let resolved = 0;
  try {
    db.exec('BEGIN');
    for (const current of deleteRows) db.prepare('DELETE FROM special_modules WHERE id=?').run(current.id);
    for (const item of apply) {
      const module = loaded.modules.find((candidate) => (candidate.id || naturalKey(candidate)) === item.key
        || (item.current && naturalKey(candidate) === naturalKey(item.current)));
      if (!module) throw new Error('专项数据不一致');
      const existing = item.action === 'update' ? db.prepare('SELECT * FROM special_modules WHERE id=?').get(item.current.id) : null;
      const id = existing?.id || uid('sp_');
      writeModule(id, module, existing);
      if (item.action === 'update') updated += 1;
      else if (item.action === 'conflict') resolved += 1;
      else created += 1;
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.error('[specials package commit]', e);
    return res.status(500).json({ error: 'commit_failed', message: '导入专项失败，已回滚数据库' });
  }

  try { fs.unlinkSync(file); } catch { /* ignore */ }
  logEvent({
    actor: 'parent', type: 'special.package.import',
    payload: { mode, removeMissing, created, updated, resolved, deleted: deleteRows.length, skipped, unchanged: diff.items.same.length },
  });
  res.json({
    ok: true, mode, created, updated, resolved, deleted: deleteRows.length,
    skipped, unchanged: diff.items.same.length, warnings: [],
  });
});

export default r;
