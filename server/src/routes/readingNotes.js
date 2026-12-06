import { Router } from 'express';
import { db, nowIso, uid } from '../db.js';
import { auth, canAccessLearner } from '../auth.js';
import { readingBookForLearner } from '../reading.js';

const r = Router();
r.use(auth);

const COLORS = new Set(['yellow', 'green', 'blue', 'pink']);

function clean(value, max = 2000) {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

function clampInt(value, min, max, fallback = 0) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampRatio(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function learnerFor(req, explicit) {
  const id = req.session.role === 'learner' ? req.session.learner_id : String(explicit || '');
  if (!id || !canAccessLearner(req, id)) return '';
  return id;
}

function bookFor(learnerId, bookId) {
  const hit = readingBookForLearner(learnerId, bookId);
  return hit ? hit.book : null;
}

function chapterMeta(book, index) {
  const chapters = JSON.parse(book.chapters || '[]');
  const total = Number(book.total) || chapters.length;
  const safe = clampInt(index, 0, Math.max(0, total - 1), 0);
  return {
    chapters,
    total,
    chapterIndex: safe,
    chapterTitle: String(chapters[safe]?.title || `第 ${safe + 1} 章`),
  };
}

function mapBookmark(row) {
  return {
    id: row.id,
    chapterIndex: Number(row.chapter_index) || 0,
    pageIndex: Number(row.page_index) || 0,
    scrollRatio: Number(row.scroll_ratio) || 0,
    chapterTitle: row.chapter_title || '',
    excerpt: row.excerpt || '',
    createdAt: row.created_at,
  };
}

function mapAnnotation(row) {
  return {
    id: row.id,
    chapterIndex: Number(row.chapter_index) || 0,
    chapterTitle: row.chapter_title || '',
    startOffset: Number(row.start_offset) || 0,
    endOffset: Number(row.end_offset) || 0,
    quote: row.quote || '',
    note: row.note || '',
    thought: row.thought || '',
    color: row.color || 'yellow',
    pageIndex: Number(row.page_index) || 0,
    scrollRatio: Number(row.scroll_ratio) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function progressOf(learnerId, bookId) {
  const row = db.prepare(
    `SELECT chapter, status, position_chapter, page_index, scroll_ratio, updated_at
       FROM reading_progress WHERE learner_id=? AND book_id=?`,
  ).get(learnerId, bookId);
  if (!row) return null;
  return {
    chapterIndex: Number(row.position_chapter) >= 0 ? Number(row.position_chapter) : null,
    completedChapter: Number(row.chapter) || 0,
    pageIndex: Number(row.page_index) || 0,
    scrollRatio: Number(row.scroll_ratio) || 0,
    status: row.status || 'reading',
    updatedAt: row.updated_at,
  };
}

/** 一次取齐：自动进度、书签、划线笔记。 */
r.get('/reading/:bookId/state', (req, res) => {
  const learnerId = learnerFor(req, req.query?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const book = bookFor(learnerId, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });

  const bookmarks = db.prepare(
    `SELECT * FROM reading_bookmarks
      WHERE learner_id=? AND book_id=? ORDER BY created_at DESC`,
  ).all(learnerId, book.id).map(mapBookmark);
  const annotations = db.prepare(
    `SELECT * FROM reading_annotations
      WHERE learner_id=? AND book_id=?
      ORDER BY chapter_index, start_offset, created_at`,
  ).all(learnerId, book.id).map(mapAnnotation);

  res.json({ progress: progressOf(learnerId, book.id), bookmarks, annotations });
});

/** 自动保存最后阅读位置，不改变“已完成章数”。 */
r.post('/reading/:bookId/progress', (req, res) => {
  const learnerId = learnerFor(req, req.body?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const book = bookFor(learnerId, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const meta = chapterMeta(book, req.body?.chapterIndex);
  const pageIndex = clampInt(req.body?.pageIndex, 0, 100000, 0);
  const scrollRatio = clampRatio(req.body?.scrollRatio);
  const now = nowIso();

  db.prepare(
    `INSERT INTO reading_progress(
       learner_id,book_id,chapter,status,position_chapter,page_index,scroll_ratio,updated_at,tenant_id
     ) VALUES(?,?,?,?,?,?,?,?,?)
     ON CONFLICT(learner_id,book_id) DO UPDATE SET
       position_chapter=excluded.position_chapter,
       page_index=excluded.page_index,
       scroll_ratio=excluded.scroll_ratio,
       updated_at=excluded.updated_at`,
  ).run(
    learnerId, book.id, 0, 'reading', meta.chapterIndex, pageIndex, scrollRatio, now,
    req.tenantId || 'default',
  );

  res.json({
    ok: true,
    progress: {
      chapterIndex: meta.chapterIndex,
      pageIndex,
      scrollRatio,
      status: progressOf(learnerId, book.id)?.status || 'reading',
      updatedAt: now,
    },
  });
});

/* ---------- 书签 ---------- */
r.get('/reading/:bookId/bookmarks', (req, res) => {
  const learnerId = learnerFor(req, req.query?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const book = bookFor(learnerId, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const items = db.prepare(
    `SELECT * FROM reading_bookmarks
      WHERE learner_id=? AND book_id=? ORDER BY created_at DESC`,
  ).all(learnerId, book.id).map(mapBookmark);
  res.json({ items });
});

r.post('/reading/:bookId/bookmarks', (req, res) => {
  const learnerId = learnerFor(req, req.body?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const book = bookFor(learnerId, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const meta = chapterMeta(book, req.body?.chapterIndex);
  const row = {
    id: uid('bm_'),
    chapter_index: meta.chapterIndex,
    page_index: clampInt(req.body?.pageIndex, 0, 100000, 0),
    scroll_ratio: clampRatio(req.body?.scrollRatio),
    chapter_title: clean(req.body?.chapterTitle, 160) || meta.chapterTitle,
    excerpt: clean(req.body?.excerpt, 200),
    created_at: nowIso(),
  };
  db.prepare(
    `INSERT INTO reading_bookmarks(
       id,learner_id,book_id,chapter_index,page_index,scroll_ratio,chapter_title,excerpt,created_at,tenant_id
     ) VALUES(?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    row.id, learnerId, book.id, row.chapter_index, row.page_index, row.scroll_ratio,
    row.chapter_title, row.excerpt, row.created_at, req.tenantId || 'default',
  );
  res.status(201).json({ bookmark: mapBookmark({ ...row, id: row.id }) });
});

r.delete('/reading/:bookId/bookmarks/:bookmarkId', (req, res) => {
  const learnerId = learnerFor(req, req.query?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const out = db.prepare(
    'DELETE FROM reading_bookmarks WHERE id=? AND learner_id=? AND book_id=?',
  ).run(String(req.params.bookmarkId || ''), learnerId, String(req.params.bookId || ''));
  if (!out.changes) return res.status(404).json({ error: 'bookmark_not_found' });
  res.json({ ok: true });
});

/* ---------- 划线 / 笔记 / 心得 ---------- */
r.get('/reading/:bookId/annotations', (req, res) => {
  const learnerId = learnerFor(req, req.query?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const book = bookFor(learnerId, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const items = db.prepare(
    `SELECT * FROM reading_annotations
      WHERE learner_id=? AND book_id=?
      ORDER BY chapter_index, start_offset, created_at`,
  ).all(learnerId, book.id).map(mapAnnotation);
  res.json({ items });
});

r.post('/reading/:bookId/annotations', (req, res) => {
  const learnerId = learnerFor(req, req.body?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const book = bookFor(learnerId, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const meta = chapterMeta(book, req.body?.chapterIndex);
  const start = clampInt(req.body?.startOffset, 0, 50_000_000, 0);
  const end = clampInt(req.body?.endOffset, 0, 50_000_000, 0);
  const quote = clean(req.body?.quote, 4000);
  if (end <= start || !quote) {
    return res.status(400).json({ error: 'invalid_selection', message: '请选择一段文字后再保存' });
  }
  const color = COLORS.has(req.body?.color) ? req.body.color : 'yellow';
  const now = nowIso();
  const id = uid('an_');
  db.prepare(
    `INSERT INTO reading_annotations(
       id,learner_id,book_id,chapter_index,chapter_title,start_offset,end_offset,
       quote,note,thought,color,page_index,scroll_ratio,created_at,updated_at,tenant_id
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, learnerId, book.id, meta.chapterIndex, clean(req.body?.chapterTitle, 160) || meta.chapterTitle,
    start, end, quote, clean(req.body?.note, 8000), clean(req.body?.thought, 8000), color,
    clampInt(req.body?.pageIndex, 0, 100000, 0), clampRatio(req.body?.scrollRatio), now, now,
    req.tenantId || 'default',
  );
  const row = db.prepare('SELECT * FROM reading_annotations WHERE id=?').get(id);
  res.status(201).json({ annotation: mapAnnotation(row) });
});

r.patch('/reading/:bookId/annotations/:annotationId', (req, res) => {
  const learnerId = learnerFor(req, req.body?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const id = String(req.params.annotationId || '');
  const row = db.prepare(
    'SELECT * FROM reading_annotations WHERE id=? AND learner_id=? AND book_id=?',
  ).get(id, learnerId, String(req.params.bookId || ''));
  if (!row) return res.status(404).json({ error: 'annotation_not_found' });
  const color = COLORS.has(req.body?.color) ? req.body.color : row.color;
  db.prepare(
    `UPDATE reading_annotations
        SET note=?, thought=?, color=?, updated_at=?
      WHERE id=? AND learner_id=? AND book_id=?`,
  ).run(
    req.body?.note === undefined ? row.note : clean(req.body.note, 8000),
    req.body?.thought === undefined ? row.thought : clean(req.body.thought, 8000),
    color, nowIso(), id, learnerId, row.book_id,
  );
  res.json({ annotation: mapAnnotation(db.prepare('SELECT * FROM reading_annotations WHERE id=?').get(id)) });
});

r.delete('/reading/:bookId/annotations/:annotationId', (req, res) => {
  const learnerId = learnerFor(req, req.query?.learnerId);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const out = db.prepare(
    'DELETE FROM reading_annotations WHERE id=? AND learner_id=? AND book_id=?',
  ).run(String(req.params.annotationId || ''), learnerId, String(req.params.bookId || ''));
  if (!out.changes) return res.status(404).json({ error: 'annotation_not_found' });
  res.json({ ok: true });
});

export default r;
