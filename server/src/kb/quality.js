import { db, nowIso, uid } from '../db.js';
import { kbRetrieve } from './retrieval.js';

function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function mapCase(row) {
  return {
    id: row.id,
    query: row.query,
    subject: row.subject,
    grade: row.grade,
    term: row.term,
    edition: row.edition,
    lessonId: row.lesson_id,
    expectedChunkId: row.expected_chunk_id,
    expectedSourceId: row.expected_source_id,
    expectedPage: row.expected_page,
    notes: row.notes,
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createEvalCase(input = {}) {
  const query = clean(input.query, 1000);
  if (!query) throw fail('query_required', '评测问题不能为空');
  const expectedChunkId = clean(input.expectedChunkId, 120);
  const expectedSourceId = clean(input.expectedSourceId, 120);
  const expectedPage = clean(input.expectedPage, 20);
  const lessonId = clean(input.lessonId, 80);
  if (!expectedChunkId && !expectedSourceId && !expectedPage && !lessonId) {
    throw fail('expectation_required', '至少要指定期望的块、来源、页码或课时');
  }
  const now = nowIso();
  const id = uid('kbe_');
  db.prepare(
    `INSERT INTO kb_eval_cases(
       id,query,subject,grade,term,edition,lesson_id,expected_chunk_id,expected_source_id,expected_page,notes,active,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, query, clean(input.subject, 40), clean(input.grade, 40), clean(input.term, 20),
    clean(input.edition, 40), lessonId, expectedChunkId, expectedSourceId, expectedPage,
    clean(input.notes, 500), input.active === false ? 0 : 1, now, now,
  );
  return getEvalCase(id);
}

export function getEvalCase(id) {
  const row = db.prepare('SELECT * FROM kb_eval_cases WHERE id=?').get(String(id || ''));
  return row ? mapCase(row) : null;
}

export function listEvalCases({ active = null, limit = 100 } = {}) {
  const clauses = [];
  const params = [];
  if (active === true || active === false) {
    clauses.push('active=?');
    params.push(active ? 1 : 0);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(
    `SELECT * FROM kb_eval_cases ${where} ORDER BY created_at DESC LIMIT ?`,
  ).all(...params, Math.min(200, Math.max(1, Number(limit) || 100))).map(mapCase);
}

export function deleteEvalCase(id) {
  return db.prepare('DELETE FROM kb_eval_cases WHERE id=?').run(String(id || '')).changes > 0;
}

function coverageRows() {
  return db.prepare(
    `SELECT l.id, l.title, l.unit, l.no, l.page_from, l.page_to, l.seq,
            t.title AS book_title, t.subject, t.grade, t.term, t.edition,
            (SELECT COUNT(*) FROM kb_chunks c WHERE c.lesson_id=l.id) AS chunk_count,
            (SELECT COUNT(*) FROM kb_cards k WHERE k.lesson_id=l.id AND k.status='published') AS card_count
       FROM lessons l JOIN textbooks t ON t.id=l.textbook_id
      WHERE t.archived=0
      ORDER BY t.subject, t.grade, l.seq`,
  ).all().map((row) => ({
    lessonId: row.id,
    title: row.title,
    unit: row.unit,
    no: row.no,
    pageFrom: row.page_from,
    pageTo: row.page_to,
    bookTitle: row.book_title,
    subject: row.subject,
    grade: row.grade,
    term: row.term,
    edition: row.edition,
    chunkCount: Number(row.chunk_count) || 0,
    cardCount: Number(row.card_count) || 0,
    hasChunks: Number(row.chunk_count) > 0,
    hasCards: Number(row.card_count) > 0,
  }));
}

export function coverageReport() {
  const lessons = coverageRows();
  const bySubject = {};
  for (const lesson of lessons) {
    const key = lesson.subject || '其他';
    if (!bySubject[key]) {
      bySubject[key] = { subject: key, lessons: 0, chunked: 0, carded: 0, chunkCoverage: 0, cardCoverage: 0 };
    }
    bySubject[key].lessons += 1;
    if (lesson.hasChunks) bySubject[key].chunked += 1;
    if (lesson.hasCards) bySubject[key].carded += 1;
  }
  for (const item of Object.values(bySubject)) {
    item.chunkCoverage = item.lessons ? Math.round((item.chunked / item.lessons) * 1000) / 10 : 0;
    item.cardCoverage = item.lessons ? Math.round((item.carded / item.lessons) * 1000) / 10 : 0;
  }
  const chunked = lessons.filter((lesson) => lesson.hasChunks).length;
  const carded = lessons.filter((lesson) => lesson.hasCards).length;
  const cards = db.prepare(
    `SELECT status, COUNT(*) AS n FROM kb_cards GROUP BY status`,
  ).all().reduce((acc, row) => ({ ...acc, [row.status]: Number(row.n) || 0 }), {});
  return {
    generatedAt: nowIso(),
    lessons: lessons.length,
    chunked,
    carded,
    chunkCoverage: lessons.length ? Math.round((chunked / lessons.length) * 1000) / 10 : 0,
    cardCoverage: lessons.length ? Math.round((carded / lessons.length) * 1000) / 10 : 0,
    cards,
    bySubject: Object.values(bySubject).sort((a, b) => a.subject.localeCompare(b.subject)),
    gaps: lessons.filter((lesson) => !lesson.hasChunks).slice(0, 100),
    cardGaps: lessons.filter((lesson) => lesson.hasChunks && !lesson.hasCards).slice(0, 100),
  };
}

export function reviewQueue({ limit = 100 } = {}) {
  const now = nowIso();
  return db.prepare(
    `SELECT c.*, (SELECT COUNT(*) FROM kb_card_refs r WHERE r.card_id=c.id) AS ref_count,
            (SELECT COUNT(*) FROM kb_card_refs r WHERE r.card_id=c.id AND r.verified=1) AS verified_refs
       FROM kb_cards c
      WHERE c.status IN ('review','stale')
         OR (c.status='published' AND c.review_due_at<>'' AND c.review_due_at<=?)
      ORDER BY CASE c.status WHEN 'stale' THEN 0 WHEN 'review' THEN 1 ELSE 2 END, c.updated_at
      LIMIT ?`,
  ).all(now, Math.min(300, Math.max(1, Number(limit) || 100))).map((row) => ({
    id: row.id,
    title: row.title,
    subject: row.subject,
    grade: row.grade,
    lessonId: row.lesson_id,
    status: row.status,
    version: Number(row.version) || 0,
    reviewDueAt: row.review_due_at,
    reviewer: row.reviewer,
    refCount: Number(row.ref_count) || 0,
    verifiedRefs: Number(row.verified_refs) || 0,
    updatedAt: row.updated_at,
  }));
}

function matches(item, testCase) {
  if (testCase.expectedChunkId) return item.chunkId === testCase.expectedChunkId;
  if (testCase.expectedSourceId && item.sourceId === testCase.expectedSourceId) return true;
  if (testCase.expectedPage && String(item.locator?.page || '') === String(testCase.expectedPage)) return true;
  if (testCase.lessonId && item.lessonId === testCase.lessonId) return true;
  return false;
}

export function runEvaluation() {
  const cases = listEvalCases({ active: true, limit: 200 });
  if (!cases.length) throw fail('no_eval_cases', '还没有启用的评测用例');
  const details = [];
  let hitCount = 0;
  let reciprocalRank = 0;
  for (const testCase of cases) {
    const out = kbRetrieve(testCase.query, {
      subject: testCase.subject,
      grade: testCase.grade,
      term: testCase.term,
      edition: testCase.edition,
      lessonId: testCase.lessonId,
    }, { limit: 5, budgetChars: 6000, usedIn: 'kb.eval' });
    let rank = 0;
    for (let i = 0; i < out.items.length; i += 1) {
      if (matches(out.items[i], testCase)) { rank = i + 1; break; }
    }
    if (rank > 0) {
      hitCount += 1;
      reciprocalRank += 1 / rank;
    }
    details.push({
      caseId: testCase.id,
      query: testCase.query,
      hit: rank > 0,
      rank,
      topChunkId: out.items[0]?.chunkId || '',
      topTitle: out.items[0]?.sourceTitle || '',
      topLessonId: out.items[0]?.lessonId || '',
      resultCount: out.items.length,
    });
  }
  const caseCount = cases.length;
  const run = {
    id: uid('kbr_'),
    caseCount,
    hitCount,
    recallAt5: Math.round((hitCount / caseCount) * 1000) / 1000,
    mrr: Math.round((reciprocalRank / caseCount) * 1000) / 1000,
    details,
    createdAt: nowIso(),
  };
  db.prepare(
    'INSERT INTO kb_eval_runs(id,case_count,hit_count,recall_at_5,mrr,detail,created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(run.id, run.caseCount, run.hitCount, run.recallAt5, run.mrr, JSON.stringify(details), run.createdAt);
  return run;
}

export function listEvalRuns({ limit = 20 } = {}) {
  return db.prepare(
    'SELECT * FROM kb_eval_runs ORDER BY created_at DESC LIMIT ?',
  ).all(Math.min(100, Math.max(1, Number(limit) || 20))).map((row) => ({
    id: row.id,
    caseCount: Number(row.case_count) || 0,
    hitCount: Number(row.hit_count) || 0,
    recallAt5: Number(row.recall_at_5) || 0,
    mrr: Number(row.mrr) || 0,
    details: parseJson(row.detail, []),
    createdAt: row.created_at,
  }));
}
