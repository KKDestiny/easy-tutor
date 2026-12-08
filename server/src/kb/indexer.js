import crypto from 'node:crypto';
import { db, nowIso, uid } from '../db.js';
import { DEFAULT_TENANT_ID } from '../tenant.js';
import { tokenize } from './segmenter.js';
import { LOCAL_EMBEDDING_MODEL, embedText } from './embeddings.js';
import { audienceIncludes, audienceLabel, audienceText } from './audience.js';

const SCOPE_TYPES = new Set(['global', 'school', 'teacher', 'class', 'student']);

function normalizeScope(scopeType) {
  const value = String(scopeType || 'global').trim();
  return SCOPE_TYPES.has(value) ? value : 'global';
}

function normalizeAudience(value) {
  if (Array.isArray(value)) return audienceText(value);
  const text = String(value || '').trim();
  if (!text) return '';
  return text.startsWith(',') ? text : `,${text},`;
}

export function textHash(text) {
  return crypto.createHash('sha1').update(String(text || '')).digest('hex');
}

function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

/** 登记/更新来源；唯一键是 (tenant_id, scope_type, scope_id, kind, ref_id)。 */
export function upsertSource({
  kind,
  refId = '',
  title = '',
  subject = '',
  grade = '',
  term = '',
  edition = '',
  status = 'published',
  authority = 50,
  meta = {},
  scopeType = 'global',
  scopeId = '',
  schoolId = '',
  ownerId = '',
  audienceGrades = '',
  tenantId = DEFAULT_TENANT_ID,
} = {}) {
  const ref = clean(refId, 160);
  const sourceKind = clean(kind, 40);
  if (!sourceKind || !ref) throw new Error('kb_source_requires_kind_and_ref');
  const scope = normalizeScope(scopeType);
  const scopeRef = scope === 'global' ? '' : clean(scopeId, 160);
  if (scope !== 'global' && !scopeRef) throw new Error('kb_source_requires_scope_id');
  const tenant = clean(tenantId, 80) || DEFAULT_TENANT_ID;
  const audience = normalizeAudience(audienceGrades);
  const now = nowIso();
  const existing = db.prepare(
    'SELECT * FROM kb_sources WHERE tenant_id=? AND scope_type=? AND scope_id=? AND kind=? AND ref_id=?',
  ).get(tenant, scope, scopeRef, sourceKind, ref);
  if (existing) {
    db.prepare(
      `UPDATE kb_sources SET title=?, subject=?, grade=?, term=?, edition=?, status=?, authority=?, meta=?,
         scope_type=?, scope_id=?, school_id=?, owner_id=?, audience_grades=?, updated_at=? WHERE id=?`,
    ).run(
      clean(title, 200), clean(subject, 40), clean(grade, 40), clean(term, 20), clean(edition, 40),
      clean(status, 20) || 'published', Math.max(0, Math.min(100, Number(authority) || 50)),
      JSON.stringify(meta || {}), scope, scopeRef, clean(schoolId, 80), clean(ownerId, 120),
      audience, now, existing.id,
    );
    return existing.id;
  }
  const id = uid('kbs_');
  db.prepare(
    `INSERT INTO kb_sources(
       id,tenant_id,kind,ref_id,title,subject,grade,term,edition,status,authority,meta,
       scope_type,scope_id,school_id,owner_id,audience_grades,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, tenant, sourceKind, ref, clean(title, 200), clean(subject, 40), clean(grade, 40),
    clean(term, 20), clean(edition, 40), clean(status, 20) || 'published',
    Math.max(0, Math.min(100, Number(authority) || 50)), JSON.stringify(meta || {}),
    scope, scopeRef, clean(schoolId, 80), clean(ownerId, 120), audience, now, now,
  );
  return id;
}

function saveChunkEmbedding(chunkId, text, now) {
  const vector = embedText(text);
  db.prepare(
    `INSERT INTO kb_embeddings(chunk_id,model,dim,vector,created_at) VALUES(?,?,?,?,?)
     ON CONFLICT(chunk_id) DO UPDATE SET model=excluded.model, dim=excluded.dim, vector=excluded.vector, created_at=excluded.created_at`,
  ).run(chunkId, LOCAL_EMBEDDING_MODEL, vector.length, JSON.stringify(vector), now);
}

function insertChunk(source, chunk, seq) {
  const text = String(chunk.text || '').trim();
  if (text.length < 10) return null;
  const terms = tokenize(text);
  if (!terms.length) return null;
  const hash = textHash(text);
  const existing = db.prepare('SELECT id FROM kb_chunks WHERE source_id=? AND text_hash=?').get(source.id, hash);
  if (existing) {
    const hasVector = db.prepare('SELECT 1 FROM kb_embeddings WHERE chunk_id=?').get(existing.id);
    if (!hasVector) saveChunkEmbedding(existing.id, text, nowIso());
    return existing.id;
  }
  const id = uid('kbc_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO kb_chunks(
       id,source_id,seq,text,locator,lesson_id,subject,grade,term,edition,authority,text_hash,token_count,created_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, source.id, seq, text.slice(0, 40_000), JSON.stringify(chunk.locator || {}),
    clean(chunk.lessonId, 80), clean(chunk.subject ?? source.subject, 40), clean(chunk.grade ?? source.grade, 40),
    clean(chunk.term ?? source.term, 20), clean(chunk.edition ?? source.edition, 40),
    Math.max(0, Math.min(100, Number(chunk.authority ?? source.authority) || 50)), hash, terms.length, now,
  );
  const counts = new Map();
  for (const term of terms) counts.set(term, (counts.get(term) || 0) + 1);
  const stmt = db.prepare('INSERT INTO kb_postings(term,chunk_id,tf) VALUES(?,?,?)');
  for (const [term, tf] of counts) stmt.run(term, id, tf);
  saveChunkEmbedding(id, text, now);
  return id;
}

/**
 * 全量替换一个来源的块与倒排。教材改版/重新导入走这里，旧块随 source 的 CASCADE 删除。
 */
export function replaceSourceChunks(sourceId, chunks = []) {
  const source = db.prepare('SELECT * FROM kb_sources WHERE id=?').get(String(sourceId || ''));
  if (!source) return { sourceId: '', chunks: 0 };
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM kb_chunks WHERE source_id=?').run(source.id);
    let count = 0;
    chunks.forEach((chunk, index) => {
      const id = insertChunk(source, chunk, index + 1);
      if (id) count += 1;
    });
    db.exec('COMMIT');
    return { sourceId: source.id, chunks: count };
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

export function removeSource(sourceId) {
  return db.prepare('DELETE FROM kb_sources WHERE id=?').run(String(sourceId || '')).changes > 0;
}

/** 按业务来源（教材/课外书/专项/文档）删除索引；默认只删 global，避免跨作用域误删。 */
export function removeSourceByRef(kind, refId, {
  scopeType = 'global', scopeId = '', tenantId = DEFAULT_TENANT_ID,
} = {}) {
  const scope = normalizeScope(scopeType);
  const scopeRef = scope === 'global' ? '' : clean(scopeId, 160);
  return db.prepare(
    'DELETE FROM kb_sources WHERE tenant_id=? AND scope_type=? AND scope_id=? AND kind=? AND ref_id=?',
  ).run(
    clean(tenantId, 80) || DEFAULT_TENANT_ID, scope, scopeRef, clean(kind, 40), clean(refId, 160),
  ).changes > 0;
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function sourceView(row) {
  return {
    id: row.id,
    kind: row.kind,
    refId: row.ref_id,
    title: row.title,
    subject: row.subject,
    grade: row.grade,
    term: row.term,
    edition: row.edition,
    status: row.status,
    authority: Number(row.authority) || 0,
    scopeType: row.scope_type || 'global',
    scopeId: row.scope_id || '',
    schoolId: row.school_id || '',
    ownerId: row.owner_id || '',
    audienceGrades: row.audience_grades || '',
    audienceLabel: audienceLabel(row.audience_grades || ''),
    meta: parseJson(row.meta, {}),
    chunkCount: Number(db.prepare('SELECT COUNT(*) AS c FROM kb_chunks WHERE source_id=?').get(row.id).c) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function chunkView(row, source = null) {
  return {
    id: row.id,
    sourceId: row.source_id,
    sourceTitle: source?.title || row.source_title || '',
    sourceKind: source?.kind || row.source_kind || '',
    seq: Number(row.seq) || 0,
    text: row.text || '',
    locator: parseJson(row.locator, {}),
    lessonId: row.lesson_id || '',
    subject: row.subject || '',
    grade: row.grade || '',
    term: row.term || '',
    edition: row.edition || '',
    authority: Number(row.authority) || 0,
    tokenCount: Number(row.token_count) || 0,
    createdAt: row.created_at,
  };
}

export function listSources({
  kind = '', subject = '', grade = '', limit = 100,
  scopeType = '', scopeId = '', audienceGrade = '',
} = {}) {
  const clauses = [];
  const params = [];
  if (kind) { clauses.push('kind=?'); params.push(String(kind)); }
  if (subject) { clauses.push('subject=?'); params.push(String(subject)); }
  if (grade) { clauses.push('grade=?'); params.push(String(grade)); }
  if (scopeType) {
    clauses.push('scope_type=?');
    params.push(normalizeScope(scopeType));
    if (normalizeScope(scopeType) !== 'global' && scopeId) {
      clauses.push('scope_id=?');
      params.push(String(scopeId));
    }
  }
  if (audienceGrade) {
    clauses.push("(audience_grades='' OR instr(audience_grades, ?) > 0)");
    params.push(`,${String(audienceGrade).trim()},`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(
    `SELECT * FROM kb_sources ${where} ORDER BY updated_at DESC LIMIT ?`,
  ).all(...params, Math.min(500, Math.max(1, Number(limit) || 100))).map(sourceView);
}

/** 单个来源的元数据 + 原始分块；分页返回，便于查看整本教材/课外书。 */
export function getSourceDetail(sourceId, { offset = 0, limit = 40, q = '', audienceGrade = '' } = {}) {
  const row = db.prepare('SELECT * FROM kb_sources WHERE id=?').get(String(sourceId || ''));
  if (!row) return null;
  if (audienceGrade && !audienceIncludes(row.audience_grades, audienceGrade)) return null;
  const pageSize = Math.min(200, Math.max(1, Number(limit) || 40));
  const start = Math.max(0, Number(offset) || 0);
  const query = String(q || '').trim();
  const clauses = ['source_id=?'];
  const params = [row.id];
  if (query) {
    clauses.push('text LIKE ?');
    params.push(`%${query}%`);
  }
  const where = clauses.join(' AND ');
  const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM kb_chunks WHERE ${where}`).get(...params).c) || 0;
  const chunks = db.prepare(
    `SELECT * FROM kb_chunks WHERE ${where} ORDER BY seq, id LIMIT ? OFFSET ?`,
  ).all(...params, pageSize, start).map((chunk) => chunkView(chunk, row));
  return {
    source: sourceView(row),
    chunks,
    total,
    offset: start,
    limit: pageSize,
  };
}

/** 跨来源查看原始分块；用于知识库的「原始数据」视图。 */
export function listChunks({
  sourceId = '', kind = '', q = '', offset = 0, limit = 30,
  scopeType = '', scopeId = '', audienceGrade = '',
} = {}) {
  const clauses = [];
  const params = [];
  if (sourceId) { clauses.push('c.source_id=?'); params.push(String(sourceId)); }
  if (kind) { clauses.push('s.kind=?'); params.push(String(kind)); }
  if (scopeType) {
    const scope = normalizeScope(scopeType);
    clauses.push('s.scope_type=?');
    params.push(scope);
    if (scope !== 'global' && scopeId) {
      clauses.push('s.scope_id=?');
      params.push(String(scopeId));
    }
  }
  if (audienceGrade) {
    clauses.push("(s.audience_grades='' OR instr(s.audience_grades, ?) > 0)");
    params.push(`,${String(audienceGrade).trim()},`);
  }
  const query = String(q || '').trim();
  if (query) { clauses.push('c.text LIKE ?'); params.push(`%${query}%`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const pageSize = Math.min(200, Math.max(1, Number(limit) || 30));
  const start = Math.max(0, Number(offset) || 0);
  const total = Number(db.prepare(
    `SELECT COUNT(*) AS c FROM kb_chunks c JOIN kb_sources s ON s.id=c.source_id ${where}`,
  ).get(...params).c) || 0;
  const rows = db.prepare(
    `SELECT c.*, s.title AS source_title, s.kind AS source_kind
       FROM kb_chunks c JOIN kb_sources s ON s.id=c.source_id
       ${where}
      ORDER BY s.title, c.seq, c.id
      LIMIT ? OFFSET ?`,
  ).all(...params, pageSize, start);
  return {
    items: rows.map((row) => chunkView(row)),
    total,
    offset: start,
    limit: pageSize,
  };
}
