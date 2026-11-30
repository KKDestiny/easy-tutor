import { db } from './db.js';

/** 展开分组及其全部后代（防环）。 */
export function expandGroupIds(seedIds) {
  const out = new Set();
  for (const id of seedIds) if (id) out.add(id);
  if (!out.size) return out;
  const rows = db.prepare('SELECT id, parent_id FROM media_groups').all();
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (row.parent_id && out.has(row.parent_id) && !out.has(row.id)) {
        out.add(row.id);
        changed = true;
      }
    }
  }
  return out;
}

/** 孩子可见范围：直接授权的内容 + 授权分组（含子分组）里的内容。 */
export function learnerMediaScope(learnerId) {
  const learner = db.prepare('SELECT id, group_id FROM learners WHERE id=?').get(String(learnerId || ''));
  if (!learner) return { itemIds: new Set(), groupIds: new Set(), grantedGroupIds: new Set() };
  const rows = db.prepare(
    `SELECT source_type, source_id FROM media_grants
      WHERE (target_type='learner' AND target_id=?)
         OR (target_type='class' AND target_id=?)`,
  ).all(learner.id, learner.group_id || '');
  const itemIds = new Set();
  const groupSeeds = [];
  for (const row of rows) {
    if (row.source_type === 'item') itemIds.add(row.source_id);
    else groupSeeds.push(row.source_id);
  }
  return { itemIds, groupIds: expandGroupIds(groupSeeds), grantedGroupIds: new Set(groupSeeds) };
}

export function canLearnerSeeItem(learnerId, item) {
  if (!item) return false;
  const scope = learnerMediaScope(learnerId);
  if (scope.itemIds.has(item.id)) return true;
  return Boolean(item.group_id) && scope.groupIds.has(item.group_id);
}

export function grantsForSource(sourceType, sourceId) {
  const rows = db.prepare(
    'SELECT target_type, target_id FROM media_grants WHERE source_type=? AND source_id=?',
  ).all(sourceType, sourceId);
  return {
    learnerIds: rows.filter((r) => r.target_type === 'learner').map((r) => r.target_id),
    classIds: rows.filter((r) => r.target_type === 'class').map((r) => r.target_id),
  };
}

/** 覆盖式保存某条内容/某个分组的授权对象。 */
export function replaceGrants({ kind, sourceType, sourceId, learnerIds = [], classIds = [] }) {
  const now = new Date().toISOString();
  const insert = db.prepare(
    'INSERT OR IGNORE INTO media_grants(id,kind,source_type,source_id,target_type,target_id,created_at) VALUES(?,?,?,?,?,?,?)',
  );
  const uid = () => `mg_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM media_grants WHERE source_type=? AND source_id=?').run(sourceType, sourceId);
    for (const id of learnerIds) insert.run(uid(), kind, sourceType, sourceId, 'learner', id, now);
    for (const id of classIds) insert.run(uid(), kind, sourceType, sourceId, 'class', id, now);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

/** 列表页授权徽标：按来源统计直接授权数量。 */
export function grantSummary(kind) {
  const rows = db.prepare(
    'SELECT source_type, source_id, COUNT(*) AS c FROM media_grants WHERE kind=? GROUP BY source_type, source_id',
  ).all(kind);
  const items = {};
  const groups = {};
  for (const row of rows) {
    if (row.source_type === 'item') items[row.source_id] = Number(row.c) || 0;
    else groups[row.source_id] = Number(row.c) || 0;
  }
  return { items, groups };
}
