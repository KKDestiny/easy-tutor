import { db, nowIso } from './db.js';
import { bandForGrade } from './subjects.js';

function parseIds(raw) {
  try {
    const value = JSON.parse(raw || '[]');
    return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function rowAcl(row) {
  if (!row) return null;
  return {
    defaultOpen: Boolean(row.default_open),
    learnerIds: parseIds(row.learner_ids),
    classIds: parseIds(row.class_ids),
  };
}

/** 一次加载某租户的阅读文件夹树与授权行。 */
export function loadReadingAccessContext(tenantId = 'default') {
  const groups = db.prepare(
    "SELECT id,parent_id,name,stage FROM media_groups WHERE kind='reading' AND tenant_id=?",
  ).all(tenantId);
  const groupMap = new Map(groups.map((row) => [row.id, row]));
  const rows = db.prepare(
    'SELECT * FROM reading_grants WHERE tenant_id=?',
  ).all(tenantId);
  const groupAcl = new Map();
  const bookAcl = new Map();
  for (const row of rows) {
    if (row.source_type === 'group') groupAcl.set(row.source_id, rowAcl(row));
    else if (row.source_type === 'book') bookAcl.set(row.source_id, rowAcl(row));
  }
  return { tenantId, groups, groupMap, groupAcl, bookAcl };
}

export function effectiveGroupAcl(groupId, ctx) {
  let cur = groupId;
  const seen = new Set();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    if (ctx.groupAcl.has(cur)) {
      return {
        acl: ctx.groupAcl.get(cur),
        sourceType: 'group',
        sourceId: cur,
        name: ctx.groupMap.get(cur)?.name || '',
      };
    }
    cur = ctx.groupMap.get(cur)?.parent_id || '';
  }
  return null;
}

export function effectiveBookAcl(book, ctx) {
  if (ctx.bookAcl.has(book.id)) {
    return { acl: ctx.bookAcl.get(book.id), sourceType: 'book', sourceId: book.id, name: book.title };
  }
  if (!book.group_id) return null;
  return effectiveGroupAcl(book.group_id, ctx);
}

function learnerInAcl(acl, learner) {
  if (!acl) return null;
  if (acl.defaultOpen) return null;
  const learnerOk = acl.learnerIds.includes(String(learner.id));
  const classOk = Boolean(learner.group_id) && acl.classIds.includes(String(learner.group_id));
  return learnerOk || classOk;
}

/** 默认（没有任何授权设置）按学段；显式授权可以跨学段，也可以限制同段孩子。 */
export function canLearnerAccessBook(learner, book, ctx = null) {
  if (!learner || !book) return false;
  const context = ctx || loadReadingAccessContext(learner.tenant_id || 'default');
  const effective = effectiveBookAcl(book, context);
  if (!effective?.acl || effective.acl.defaultOpen) {
    return String(book.band || '') === bandForGrade(learner.grade);
  }
  return Boolean(learnerInAcl(effective.acl, learner));
}

export function readingAccessForBook(learner, book) {
  const ctx = loadReadingAccessContext(learner.tenant_id || 'default');
  const effective = effectiveBookAcl(book, ctx);
  return {
    allowed: canLearnerAccessBook(learner, book, ctx),
    restricted: Boolean(effective?.acl && !effective.acl.defaultOpen),
    effective: effective ? {
      sourceType: effective.sourceType,
      sourceId: effective.sourceId,
      name: effective.name,
      ...effective.acl,
    } : null,
  };
}

function descendantsOfGroup(groupId, ctx) {
  const children = new Map();
  for (const group of ctx.groups) {
    const parent = group.parent_id || '';
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(group.id);
  }
  const out = new Set();
  const stack = [groupId];
  while (stack.length) {
    const cur = stack.pop();
    for (const child of children.get(cur) || []) {
      if (out.has(child)) continue;
      out.add(child);
      stack.push(child);
    }
  }
  return out;
}

function sourceDetails(tenantId, sourceType, sourceId) {
  if (sourceType === 'group') {
    return db.prepare(
      "SELECT id,name,parent_id,stage FROM media_groups WHERE id=? AND kind='reading' AND tenant_id=?",
    ).get(String(sourceId || ''), tenantId) || null;
  }
  return db.prepare(
    'SELECT id,title,title AS name,group_id,band FROM reading_library WHERE id=? AND tenant_id=?',
  ).get(String(sourceId || ''), tenantId) || null;
}

export function readingAccessDetails(tenantId, sourceType, sourceId) {
  const type = sourceType === 'group' ? 'group' : 'book';
  const source = sourceDetails(tenantId, type, sourceId);
  if (!source) return null;
  const ctx = loadReadingAccessContext(tenantId);
  const explicit = type === 'group' ? ctx.groupAcl.get(source.id) : ctx.bookAcl.get(source.id);
  const effective = type === 'group'
    ? effectiveGroupAcl(source.id, ctx)
    : effectiveBookAcl({ ...source, group_id: source.group_id || '' }, ctx);
  return {
    sourceType: type,
    sourceId: source.id,
    name: source.name,
    explicit: Boolean(explicit),
    explicitAcl: explicit,
    effective: effective ? {
      sourceType: effective.sourceType,
      sourceId: effective.sourceId,
      name: effective.name,
      ...effective.acl,
    } : null,
  };
}

function normalizeIds(list, table) {
  return Array.from(new Set((Array.isArray(list) ? list : []).map(String).filter(Boolean)))
    .filter((id) => db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(id));
}

function upsertGrant(tenantId, sourceType, sourceId, { learnerIds = [], classIds = [], defaultOpen = false }) {
  db.prepare(
    `INSERT INTO reading_grants(
       tenant_id,source_type,source_id,learner_ids,class_ids,default_open,updated_at
     ) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(tenant_id,source_type,source_id) DO UPDATE SET
       learner_ids=excluded.learner_ids,
       class_ids=excluded.class_ids,
       default_open=excluded.default_open,
       updated_at=excluded.updated_at`,
  ).run(
    tenantId, sourceType, sourceId,
    JSON.stringify(learnerIds), JSON.stringify(classIds), defaultOpen ? 1 : 0, nowIso(),
  );
}

function deleteGrant(tenantId, sourceType, sourceId) {
  db.prepare(
    'DELETE FROM reading_grants WHERE tenant_id=? AND source_type=? AND source_id=?',
  ).run(tenantId, sourceType, sourceId);
}

/**
 * 保存授权。
 * 文件夹支持 propagate（内部全部改成同一范围，覆盖内部单独授权）
 * 与 preserve（只改当前文件夹，内部按当前实际可见范围固化）。
 */
export function saveReadingAccess({
  tenantId = 'default', sourceType, sourceId, scope = 'restricted',
  learnerIds = [], classIds = [], mode = 'preserve',
}) {
  const type = sourceType === 'group' ? 'group' : 'book';
  const source = sourceDetails(tenantId, type, sourceId);
  if (!source) return null;
  const learners = normalizeIds(learnerIds, 'learners');
  const classes = normalizeIds(classIds, 'learner_groups');
  const action = scope === 'inherit' ? 'inherit' : (scope === 'default' ? 'default' : 'restricted');
  const ctx = loadReadingAccessContext(tenantId);
  let affected = 0;

  db.exec('BEGIN');
  try {
    if (type === 'book' || action === 'inherit') {
      if (action === 'inherit') {
        deleteGrant(tenantId, type, source.id);
      } else {
        upsertGrant(tenantId, type, source.id, {
          learnerIds: learners,
          classIds: classes,
          defaultOpen: action === 'default',
        });
      }
      affected = 1;
    } else {
      const descendants = descendantsOfGroup(source.id, ctx);
      const subtreeBooks = db.prepare(
        `SELECT * FROM reading_library
          WHERE tenant_id=? AND group_id IN (${['?', ...Array.from(descendants).map(() => '?')].join(',')})`,
      ).all(tenantId, source.id, ...Array.from(descendants));

      if (mode === 'propagate') {
        const groupMarks = ['?', ...Array.from(descendants).map(() => '?')].join(',');
        db.prepare(
          `DELETE FROM reading_grants
            WHERE tenant_id=? AND source_type='group' AND source_id IN (${groupMarks})`,
        ).run(tenantId, source.id, ...Array.from(descendants));
        for (const book of subtreeBooks) {
          deleteGrant(tenantId, 'book', book.id);
        }
        affected = 1 + descendants.size + subtreeBooks.length;
      } else {
        // preserve：先把内部当前实际授权固化成显式行，再改当前文件夹。
        for (const groupId of descendants) {
          if (ctx.groupAcl.has(groupId)) continue;
          const effective = effectiveGroupAcl(groupId, ctx);
          upsertGrant(tenantId, 'group', groupId, effective?.acl
            ? { ...effective.acl }
            : { defaultOpen: true });
          affected += 1;
        }
        for (const book of subtreeBooks) {
          if (ctx.bookAcl.has(book.id)) continue;
          const effective = effectiveBookAcl(book, ctx);
          upsertGrant(tenantId, 'book', book.id, effective?.acl
            ? { ...effective.acl }
            : { defaultOpen: true });
          affected += 1;
        }
        affected += 1;
      }

      upsertGrant(tenantId, 'group', source.id, {
        learnerIds: learners,
        classIds: classes,
        defaultOpen: action === 'default',
      });
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }

  return { sourceType: type, sourceId: source.id, scope: action, mode: type === 'group' ? mode : '', affected };
}

export function readingAccessSummary(tenantId = 'default') {
  const ctx = loadReadingAccessContext(tenantId);
  const books = db.prepare(
    'SELECT id,title,group_id,band FROM reading_library WHERE tenant_id=?',
  ).all(tenantId);
  const groups = {};
  const bookMap = {};
  const describe = (type, id, explicit, effective) => ({
    explicit,
    restricted: Boolean(effective?.acl && !effective.acl.defaultOpen),
    defaultOpen: Boolean(effective?.acl?.defaultOpen),
    inherited: !explicit && Boolean(effective),
    sourceType: effective?.sourceType || '',
    sourceId: effective?.sourceId || '',
    sourceName: effective?.name || '',
    count: effective?.acl
      ? effective.acl.learnerIds.length + effective.acl.classIds.length
      : 0,
    learnerIds: effective?.acl?.learnerIds || [],
    classIds: effective?.acl?.classIds || [],
  });
  for (const group of ctx.groups) {
    const explicit = ctx.groupAcl.has(group.id);
    groups[group.id] = describe('group', group.id, explicit, effectiveGroupAcl(group.id, ctx));
  }
  for (const book of books) {
    const explicit = ctx.bookAcl.has(book.id);
    bookMap[book.id] = describe('book', book.id, explicit, effectiveBookAcl(book, ctx));
  }
  return { groups, books: bookMap };
}

export function deleteReadingAccessForSource(tenantId, sourceType, sourceId) {
  deleteGrant(tenantId, sourceType, sourceId);
}
