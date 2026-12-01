import crypto from 'node:crypto';
import { db, nowIso, uid } from '../db.js';
import { tokenize } from './segmenter.js';
import { LOCAL_EMBEDDING_MODEL, embedText } from './embeddings.js';

export function textHash(text) {
  return crypto.createHash('sha1').update(String(text || '')).digest('hex');
}

function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

/** 登记/更新来源；唯一键是 (kind, ref_id)。 */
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
} = {}) {
  const ref = clean(refId, 160);
  const sourceKind = clean(kind, 40);
  if (!sourceKind || !ref) throw new Error('kb_source_requires_kind_and_ref');
  const now = nowIso();
  const existing = db.prepare('SELECT * FROM kb_sources WHERE kind=? AND ref_id=?').get(sourceKind, ref);
  if (existing) {
    db.prepare(
      `UPDATE kb_sources SET title=?, subject=?, grade=?, term=?, edition=?, status=?, authority=?, meta=?, updated_at=? WHERE id=?`,
    ).run(
      clean(title, 200), clean(subject, 40), clean(grade, 40), clean(term, 20), clean(edition, 40),
      clean(status, 20) || 'published', Math.max(0, Math.min(100, Number(authority) || 50)),
      JSON.stringify(meta || {}), now, existing.id,
    );
    return existing.id;
  }
  const id = uid('kbs_');
  db.prepare(
    `INSERT INTO kb_sources(id,kind,ref_id,title,subject,grade,term,edition,status,authority,meta,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, sourceKind, ref, clean(title, 200), clean(subject, 40), clean(grade, 40),
    clean(term, 20), clean(edition, 40), clean(status, 20) || 'published',
    Math.max(0, Math.min(100, Number(authority) || 50)), JSON.stringify(meta || {}), now, now,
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

export function listSources({ kind = '', subject = '', grade = '', limit = 100 } = {}) {
  const clauses = [];
  const params = [];
  if (kind) { clauses.push('kind=?'); params.push(String(kind)); }
  if (subject) { clauses.push('subject=?'); params.push(String(subject)); }
  if (grade) { clauses.push('grade=?'); params.push(String(grade)); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(
    `SELECT * FROM kb_sources ${where} ORDER BY updated_at DESC LIMIT ?`,
  ).all(...params, Math.min(500, Math.max(1, Number(limit) || 100))).map((row) => ({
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
    chunkCount: Number(db.prepare('SELECT COUNT(*) AS c FROM kb_chunks WHERE source_id=?').get(row.id).c) || 0,
    updatedAt: row.updated_at,
  }));
}
