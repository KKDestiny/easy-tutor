import { db, nowIso, uid } from '../db.js';
import { scopeClause } from './access.js';
import { audienceLabel } from './audience.js';
import { termsOf } from './segmenter.js';

export const CARD_TYPES = ['concept', 'example', 'misconception', 'method', 'exercise', 'standard'];
export const CARD_STATUSES = ['draft', 'review', 'published', 'stale', 'archived'];

const EDITABLE = new Set(['draft', 'review', 'stale']);

function fail(code, message, extra = {}) {
  const err = new Error(message || code);
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function mapRef(row) {
  return {
    id: row.id,
    cardId: row.card_id,
    chunkId: row.chunk_id,
    quote: row.quote,
    locator: parseJson(row.locator, {}),
    verified: Number(row.verified) || 0,
    reason: row.reason || '',
    chunkText: row.chunk_text ? String(row.chunk_text).slice(0, 800) : '',
    sourceId: row.source_id || '',
    sourceTitle: row.source_title || '',
    lessonId: row.lesson_id || '',
    createdAt: row.created_at,
  };
}

function mapCard(row, refs = []) {
  return {
    id: row.id,
    subject: row.subject,
    grade: row.grade,
    term: row.term,
    edition: row.edition,
    lessonId: row.lesson_id,
    type: row.type,
    title: row.title,
    body: row.body,
    status: row.status,
    owner: row.owner,
    scopeType: row.scope_type || 'global',
    scopeId: row.scope_id || '',
    audienceGrades: row.audience_grades || '',
    audienceLabel: audienceLabel(row.audience_grades || ''),
    reviewer: row.reviewer,
    reviewDueAt: row.review_due_at,
    version: Number(row.version) || 0,
    refs,
    refCount: refs.length || Number(row.ref_count) || 0,
    verifiedRefs: refs.filter((ref) => ref.verified === 1).length || Number(row.verified_refs) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function refRows(cardId) {
  return db.prepare(
    `SELECT r.*, c.text AS chunk_text, c.source_id, c.lesson_id, s.title AS source_title
       FROM kb_card_refs r
       JOIN kb_chunks c ON c.id=r.chunk_id
       LEFT JOIN kb_sources s ON s.id=c.source_id
      WHERE r.card_id=? ORDER BY r.created_at`,
  ).all(cardId).map(mapRef);
}

function requireCard(id) {
  const row = db.prepare('SELECT * FROM kb_cards WHERE id=?').get(String(id || ''));
  if (!row) throw fail('card_not_found', '知识卡不存在');
  return row;
}

function assertEditable(card) {
  if (!EDITABLE.has(card.status)) throw fail('card_not_editable', '只有草稿、审核中或待更新的知识卡可以编辑');
}

function cardFields(input = {}) {
  return {
    subject: clean(input.subject, 40),
    grade: clean(input.grade, 40),
    term: clean(input.term, 20),
    edition: clean(input.edition, 40),
    lesson_id: clean(input.lessonId ?? input.lesson_id, 80),
    type: clean(input.type, 30) || 'concept',
    title: clean(input.title, 200),
    body: clean(input.body, 20_000),
  };
}

export function createCard(input = {}, owner = '') {
  const fields = cardFields(input);
  if (!fields.title) throw fail('title_required', '知识卡标题不能为空');
  if (!fields.body) throw fail('body_required', '知识卡正文不能为空');
  if (!CARD_TYPES.includes(fields.type)) throw fail('invalid_card_type', '知识卡类型不合法');
  const scopeType = String(input.scopeType || 'global').trim() || 'global';
  const scopeId = scopeType === 'global' ? '' : clean(input.scopeId, 160);
  const audienceGrades = clean(input.audienceGrades, 400);
  const now = nowIso();
  const id = uid('kbd_');
  db.prepare(
    `INSERT INTO kb_cards(
       id,subject,grade,term,edition,lesson_id,type,title,body,status,owner,reviewer,review_due_at,version,
       scope_type,scope_id,audience_grades,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, fields.subject, fields.grade, fields.term, fields.edition, fields.lesson_id,
    fields.type, fields.title, fields.body, 'draft', clean(owner, 80), '', '', 0,
    scopeType, scopeId, audienceGrades, now, now,
  );
  return getCard(id);
}

export function getCard(id, { includeVersions = false } = {}) {
  const row = requireCard(id);
  const card = mapCard(row, refRows(row.id));
  if (includeVersions) card.versions = listCardVersions(id);
  return card;
}

export function listCards(filters = {}) {
  const clauses = [];
  const params = [];
  const status = clean(filters.status, 30);
  if (status) { clauses.push('c.status=?'); params.push(status); }
  const subject = clean(filters.subject, 40);
  if (subject) { clauses.push('c.subject=?'); params.push(subject); }
  const grade = clean(filters.grade, 40);
  if (grade) { clauses.push('c.grade=?'); params.push(grade); }
  const lessonId = clean(filters.lessonId, 80);
  if (lessonId) { clauses.push('c.lesson_id=?'); params.push(lessonId); }
  const type = clean(filters.type, 30);
  if (type) { clauses.push('c.type=?'); params.push(type); }
  const scopeType = clean(filters.scopeType, 20);
  if (scopeType) {
    clauses.push('c.scope_type=?');
    params.push(scopeType);
    if (scopeType !== 'global' && filters.scopeId) {
      clauses.push('c.scope_id=?');
      params.push(clean(filters.scopeId, 160));
    }
  }
  if (filters.audienceGrade) {
    clauses.push("(c.audience_grades='' OR instr(c.audience_grades, ?) > 0)");
    params.push(`,${clean(filters.audienceGrade, 40)},`);
  }
  const q = clean(filters.q, 100);
  if (q) {
    clauses.push('(c.title LIKE ? OR c.body LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.min(300, Math.max(1, Number(filters.limit) || 100));
  return db.prepare(
    `SELECT c.*,
            (SELECT COUNT(*) FROM kb_card_refs r WHERE r.card_id=c.id) AS ref_count,
            (SELECT COUNT(*) FROM kb_card_refs r WHERE r.card_id=c.id AND r.verified=1) AS verified_refs
       FROM kb_cards c ${where}
      ORDER BY c.updated_at DESC LIMIT ?`,
  ).all(...params, limit).map((row) => mapCard(row));
}

export function updateCard(id, patch = {}) {
  const current = requireCard(id);
  assertEditable(current);
  const fields = cardFields({ ...mapCard(current), ...patch });
  if (!fields.title) throw fail('title_required', '知识卡标题不能为空');
  if (!fields.body) throw fail('body_required', '知识卡正文不能为空');
  if (!CARD_TYPES.includes(fields.type)) throw fail('invalid_card_type', '知识卡类型不合法');
  const now = nowIso();
  db.prepare(
    `UPDATE kb_cards SET subject=?,grade=?,term=?,edition=?,lesson_id=?,type=?,title=?,body=?,
       status='draft', updated_at=? WHERE id=?`,
  ).run(
    fields.subject, fields.grade, fields.term, fields.edition, fields.lesson_id, fields.type,
    fields.title, fields.body, now, current.id,
  );
  // 正文变了，原引用不做静默删除：保留并重新校验，让作者看到哪一条失效。
  revalidateCardRefs(current.id);
  return getCard(current.id);
}

function verifyRef(cardId, chunk, quote) {
  const normQuote = normalizeText(quote);
  if (normQuote.length < 4) {
    return { verified: 0, reason: 'quote_too_short' };
  }
  const normChunk = normalizeText(chunk.text);
  return normChunk.includes(normQuote)
    ? { verified: 1, reason: '' }
    : { verified: 2, reason: 'quote_not_in_chunk' };
}

export function addCardRef(cardId, { chunkId, quote = '' } = {}) {
  const card = requireCard(cardId);
  assertEditable(card);
  const chunk = db.prepare('SELECT * FROM kb_chunks WHERE id=?').get(String(chunkId || ''));
  if (!chunk) throw fail('chunk_not_found', '引用的教材块不存在');
  const text = clean(quote, 1000) || String(chunk.text || '').slice(0, 200);
  const checked = verifyRef(card.id, chunk, text);
  const now = nowIso();
  const id = uid('kbr_');
  try {
    db.prepare(
      `INSERT INTO kb_card_refs(id,card_id,chunk_id,quote,locator,verified,reason,created_at)
       VALUES(?,?,?,?,?,?,?,?)`,
    ).run(id, card.id, chunk.id, text, chunk.locator || '{}', checked.verified, checked.reason, now);
  } catch (e) {
    if (String(e.message || '').includes('UNIQUE')) throw fail('ref_duplicate', '这条引用已经加过了');
    throw e;
  }
  db.prepare('UPDATE kb_cards SET updated_at=? WHERE id=?').run(now, card.id);
  return getCard(card.id).refs.find((ref) => ref.id === id);
}

export function removeCardRef(cardId, refId) {
  const card = requireCard(cardId);
  assertEditable(card);
  const changes = db.prepare('DELETE FROM kb_card_refs WHERE id=? AND card_id=?').run(String(refId || ''), card.id).changes;
  if (!changes) throw fail('ref_not_found', '引用不存在');
  db.prepare('UPDATE kb_cards SET updated_at=? WHERE id=?').run(nowIso(), card.id);
  return { ok: true };
}

export function revalidateCardRefs(cardId) {
  const card = requireCard(cardId);
  const refs = db.prepare(
    `SELECT r.*, c.text AS chunk_text FROM kb_card_refs r JOIN kb_chunks c ON c.id=r.chunk_id WHERE r.card_id=?`,
  ).all(card.id);
  const stmt = db.prepare('UPDATE kb_card_refs SET verified=?, reason=?, locator=? WHERE id=?');
  let passed = 0;
  for (const ref of refs) {
    const checked = verifyRef(card.id, { text: ref.chunk_text }, ref.quote);
    if (checked.verified === 1) passed += 1;
    stmt.run(checked.verified, checked.reason, ref.locator || '{}', ref.id);
  }
  return { total: refs.length, passed, failed: refs.length - passed };
}

function snapshot(card, reviewer) {
  const nextVersion = (Number(card.version) || 0) + 1;
  const now = nowIso();
  const full = getCard(card.id);
  db.prepare(
    `INSERT INTO kb_card_versions(id,card_id,version_no,card,created_by,created_at) VALUES(?,?,?,?,?,?)`,
  ).run(uid('kbv_'), card.id, nextVersion, JSON.stringify(full), clean(reviewer, 80), now);
  return { nextVersion, now };
}

export function submitCard(cardId, owner = '') {
  const card = requireCard(cardId);
  if (!['draft', 'stale'].includes(card.status)) throw fail('invalid_transition', '当前状态不能提交审核');
  const checked = revalidateCardRefs(card.id);
  if (!card.title.trim() || !card.body.trim()) throw fail('card_incomplete', '标题和正文不能为空');
  if (!checked.total) throw fail('card_requires_ref', '发布前至少要有一条教材引用');
  if (checked.failed) throw fail('card_ref_unverified', '存在无法回查的引用，请先修正', checked);
  db.prepare(`UPDATE kb_cards SET status='review', owner=?, updated_at=? WHERE id=?`)
    .run(clean(owner, 80) || card.owner, nowIso(), card.id);
  return getCard(card.id);
}

export function publishCard(cardId, reviewer = '') {
  const card = requireCard(cardId);
  if (!['review', 'stale'].includes(card.status)) throw fail('invalid_transition', '只有审核中或待更新的知识卡可以发布');
  if (!card.title.trim() || !card.body.trim()) throw fail('card_incomplete', '标题和正文不能为空');
  const checked = revalidateCardRefs(card.id);
  if (!checked.total) throw fail('card_requires_ref', '发布前至少要有一条教材引用');
  if (checked.failed) throw fail('card_ref_unverified', '存在无法回查的引用，请先修正', checked);
  const { nextVersion, now } = snapshot(card, reviewer);
  const due = new Date(Date.now() + 180 * 24 * 3600 * 1000).toISOString();
  db.prepare(
    `UPDATE kb_cards SET status='published', reviewer=?, review_due_at=?, version=?, updated_at=? WHERE id=?`,
  ).run(clean(reviewer, 80), due, nextVersion, now, card.id);
  return getCard(card.id);
}

export function archiveCard(cardId) {
  const card = requireCard(cardId);
  if (card.status === 'archived') return getCard(card.id);
  db.prepare(`UPDATE kb_cards SET status='archived', updated_at=? WHERE id=?`).run(nowIso(), card.id);
  return getCard(card.id);
}

export function markCardStale(cardId) {
  const card = requireCard(cardId);
  if (card.status !== 'published') return getCard(card.id);
  db.prepare(`UPDATE kb_cards SET status='stale', updated_at=? WHERE id=?`).run(nowIso(), card.id);
  return getCard(card.id);
}

export function listCardVersions(cardId) {
  return db.prepare(
    'SELECT * FROM kb_card_versions WHERE card_id=? ORDER BY version_no DESC',
  ).all(String(cardId || '')).map((row) => ({
    id: row.id,
    cardId: row.card_id,
    version: Number(row.version_no) || 0,
    card: parseJson(row.card, {}),
    createdBy: row.created_by,
    createdAt: row.created_at,
  }));
}

/**
 * 知识卡检索：只取已发布卡片，按查询词覆盖率排序。卡片比 chunk 更短、更结构化，
 * 适合在讲解前作为“先讲什么”的锚点；引用仍逐条指回教材块。
 */
export function retrieveCards(query, rawFilters = {}, { limit = 4, scope = null } = {}) {
  const text = String(query || '').trim();
  const terms = [...new Set(termsOf(text))].slice(0, 32);
  if (!terms.length) return { items: [], context: '', citations: [], query: text };
  const filters = {
    subject: clean(rawFilters.subject, 40),
    grade: clean(rawFilters.grade, 40),
    term: clean(rawFilters.term, 20),
    edition: clean(rawFilters.edition, 40),
    lessonId: clean(rawFilters.lessonId, 80),
  };
  const clauses = ["status='published'"];
  const params = [];
  const scoped = scope
    ? scopeClause(scope, '')
    : { sql: "scope_type='global'", params: [] };
  clauses.push(scoped.sql);
  params.push(...scoped.params);
  if (filters.subject) { clauses.push('subject=?'); params.push(filters.subject); }
  if (filters.grade) { clauses.push('(grade=? OR grade=\'\')'); params.push(filters.grade); }
  if (filters.term) { clauses.push('(term=? OR term=\'\')'); params.push(filters.term); }
  if (filters.edition) { clauses.push('(edition=? OR edition=\'\')'); params.push(filters.edition); }
  if (filters.lessonId) { clauses.push('(lesson_id=? OR lesson_id=\'\')'); params.push(filters.lessonId); }
  const rows = db.prepare(
    `SELECT * FROM kb_cards WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC LIMIT 500`,
  ).all(...params);

  const scored = [];
  for (const row of rows) {
    const hay = `${row.title} ${row.body}`;
    const compact = normalizeText(hay);
    let matched = 0;
    for (const term of terms) if (compact.includes(term)) matched += 1;
    if (!matched) continue;
    let score = matched / terms.length;
    if (text.length >= 2 && compact.includes(normalizeText(text))) score += 0.5;
    if (filters.lessonId && row.lesson_id === filters.lessonId) score += 0.2;
    scored.push({ row, score });
  }
  scored.sort((a, b) => b.score - a.score || b.row.updated_at.localeCompare(a.row.updated_at));
  const items = scored.slice(0, Math.min(10, Math.max(1, Number(limit) || 4))).map(({ row, score }) => {
    const card = mapCard(row, refRows(row.id));
    card.score = Math.round(score * 1000) / 1000;
    return card;
  });

  const context = items.map((card) => `【知识卡：${card.title}｜${card.type}】\n${card.body}`).join('\n\n');
  const citations = [];
  for (const card of items) {
    for (const ref of card.refs) {
      citations.push({
        cardId: card.id,
        chunkId: ref.chunkId,
        sourceId: ref.sourceId,
        kind: 'card',
        sourceTitle: ref.sourceTitle,
        lessonId: ref.lessonId,
        locator: ref.locator,
        quote: ref.quote,
        scopeType: card.scopeType || 'global',
        scopeLabel: card.scopeType === 'student' ? '我的资料' : '家庭知识库',
        audienceLabel: card.audienceLabel || '全年级',
        score: card.score,
      });
    }
  }
  return { items, context, citations, query: text, filters };
}

export function cardStats() {
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM kb_cards').get().n) || 0;
  const byStatus = {};
  for (const row of db.prepare('SELECT status, COUNT(*) AS n FROM kb_cards GROUP BY status').all()) {
    byStatus[row.status] = Number(row.n) || 0;
  }
  return { cards: total, cardsByStatus: byStatus };
}
