import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, canAccessLearner } from '../auth.js';
import { pagesInRange } from '../prep.js';
import { textbookVisibleTo } from '../subjects.js';
import {
  publicReadingBook, readingBookForLearner, readingBooksForLearner,
} from '../reading.js';
import { resolveReadingPath } from '../files.js';
import { isUsageBlocked } from '../screenTime.js';
import { modelStatus } from '../llm.js';

const r = Router();
r.use(auth);

/** 孩子端据此提前禁用 AI 入口，而不是等到提交后才报错。 */
r.get('/ai-status', (req, res) => {
  const status = modelStatus();
  res.json({
    usable: status.usable,
    provider: status.provider || '',
    model: status.model || '',
    message: status.usable ? '' : '家长还没有配置可用的大模型，AI 提问暂不可用。',
  });
});

function resolveLearner(req, explicit) {
  if (req.session.role === 'learner') return req.session.learner_id;
  return explicit || null;
}

r.get('/lessons/:id', (req, res) => {
  const lesson = db.prepare(
    `SELECT l.*, t.title AS book_title, t.version, t.subject, t.pages, t.grade, t.term AS book_term, t.edition
       FROM lessons l JOIN textbooks t ON t.id = l.textbook_id WHERE l.id = ?`,
  ).get(req.params.id);
  if (!lesson) return res.status(404).json({ error: 'not_found' });
  const learnerId = resolveLearner(req, req.query.learnerId);
  if (!learnerId || !canAccessLearner(req, learnerId)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  const vis = { grade: lesson.grade, term: lesson.book_term, subject: lesson.subject, edition: lesson.edition };
  if (!textbookVisibleTo(vis, learner)) return res.status(403).json({ error: 'not_in_grade' });
  const pagesMap = typeof lesson.pages === 'string' ? JSON.parse(lesson.pages || '{}') : lesson.pages;
  const pages = pagesInRange(pagesMap, lesson.page_from, lesson.page_to);
  const progress = db.prepare('SELECT * FROM progress WHERE learner_id=? AND lesson_id=?').get(learnerId, lesson.id);
  res.json({
    id: lesson.id, title: lesson.title, unit: lesson.unit, no: lesson.no,
    subject: lesson.subject, book: lesson.book_title, version: lesson.version,
    pageFrom: lesson.page_from, pageTo: lesson.page_to,
    pages: Object.entries(pages).map(([page, text]) => ({ page, text })),
    done: progress?.status === 'done',
    stars: progress?.stars || 0,
  });
});

r.post('/lessons/:id/checkin', (req, res) => {
  const lesson = db.prepare(
    'SELECT l.*, t.grade, t.term AS book_term, t.edition, t.subject FROM lessons l JOIN textbooks t ON t.id=l.textbook_id WHERE l.id=?',
  ).get(req.params.id);
  if (!lesson) return res.status(404).json({ error: 'not_found' });
  const learnerId = resolveLearner(req, req.body?.learnerId);
  if (!learnerId || !canAccessLearner(req, learnerId)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId);
  const vis = { grade: lesson.grade, term: lesson.book_term, subject: lesson.subject, edition: lesson.edition };
  if (!textbookVisibleTo(vis, learner)) return res.status(403).json({ error: 'not_in_grade' });
  const stars = Math.max(1, Math.min(4, Number(req.body?.stars) || 2));
  db.prepare(
    `INSERT INTO progress(learner_id,lesson_id,status,stars,updated_at) VALUES(?,?,?,?,?)
     ON CONFLICT(learner_id,lesson_id) DO UPDATE SET status='done', stars=excluded.stars, updated_at=excluded.updated_at`,
  ).run(learnerId, lesson.id, 'done', stars, nowIso());
  const c = db.prepare('SELECT COUNT(*) AS c FROM progress WHERE learner_id=? AND lesson_id IN (SELECT id FROM lessons WHERE textbook_id=?)')
    .get(learnerId, lesson.textbook_id).c;
  logEvent({ learnerId, actor: req.session.role, type: 'lesson.checkin', payload: { lessonId: lesson.id, stars } });
  res.json({ ok: true, doneLessons: c, totalLessons: lesson.total_lessons });
});

/* ---------- 练习 ---------- */
r.get('/learners/:id/practice', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const rows = db.prepare(
    `SELECT id, subject, tag, stem, options FROM questions
      WHERE learner_id = ? AND (due_at IS NULL OR due_at <= ?)
      ORDER BY COALESCE(due_at, '1970') LIMIT 8`,
  ).all(req.params.id, nowIso());
  res.json(rows.map((q) => ({
    id: q.id, subject: q.subject, tag: q.tag, stem: q.stem, options: JSON.parse(q.options),
  })));
});

const INTERVALS = [1, 3, 7, 15, 30];

r.post('/learners/:id/attempts', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const q = db.prepare('SELECT * FROM questions WHERE id=? AND learner_id=?').get(req.body?.questionId, req.params.id);
  if (!q) return res.status(404).json({ error: 'question_not_found' });
  const choice = Number(req.body?.choice);
  const correct = choice === q.answer_idx;
  db.prepare('INSERT INTO attempts(id,learner_id,question_id,choice,correct,created_at) VALUES(?,?,?,?,?,?)')
    .run(uid('at_'), req.params.id, q.id, choice, correct ? 1 : 0, nowIso());

  let intervalI = q.interval_i;
  let due;
  if (correct) {
    intervalI = Math.min(INTERVALS.length - 1, intervalI + 1);
    due = new Date(Date.now() + INTERVALS[intervalI] * 864e5).toISOString();
  } else {
    intervalI = 0;
    due = new Date(Date.now() + 1 * 864e5).toISOString();
  }
  db.prepare('UPDATE questions SET interval_i=?, due_at=?, lapses=lapses+? WHERE id=?')
    .run(intervalI, due, correct ? 0 : 1, q.id);

  logEvent({ learnerId: req.params.id, actor: req.session.role, type: 'practice.attempt', payload: { questionId: q.id, correct } });

  const remaining = db.prepare(
    "SELECT COUNT(*) AS c FROM questions WHERE learner_id=? AND (due_at IS NULL OR due_at <= ?)",
  ).get(req.params.id, nowIso()).c;
  if (Number(remaining) === 0) {
    logEvent({ learnerId: req.params.id, actor: req.session.role, type: 'practice.completed', payload: {} });
  }

  res.json({ correct, answerIdx: q.answer_idx, explanation: q.explanation, nextDue: due, remaining });
});

r.get('/learners/:id/mistakes', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const rows = db.prepare(
    `SELECT q.id, q.tag, q.stem, q.lapses,
            (SELECT COUNT(*) FROM attempts a WHERE a.question_id=q.id AND a.correct=0) AS wrong
       FROM questions q WHERE q.learner_id=? AND q.lapses>0 ORDER BY q.lapses DESC LIMIT 20`,
  ).all(req.params.id);
  res.json(rows);
});

/* ---------- 阅读 ---------- */
r.get('/learners/:id/reading', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  res.json(readingBooksForLearner(req.params.id).map(publicReadingBook));
});

function readingBookForRequest(req, bookId) {
  if (req.session.role === 'learner') {
    const hit = readingBookForLearner(req.session.learner_id, bookId);
    return hit ? hit.book : null;
  }
  return db.prepare('SELECT * FROM reading_library WHERE id=?').get(bookId) || null;
}

const READING_MIME = {
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/plain; charset=utf-8',
  epub: 'application/epub+zip',
  mobi: 'application/x-mobipocket-ebook',
  azw: 'application/vnd.amazon.ebook',
  azw3: 'application/vnd.amazon.ebook',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
};

r.get('/reading/:bookId', (req, res) => {
  const book = readingBookForRequest(req, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const chapters = JSON.parse(book.chapters || '[]');
  res.json({
    id: book.id, title: book.title, author: book.author, band: book.band, mode: book.mode,
    total: Number(book.total) || chapters.length, status: book.status,
    fileType: book.file_type || '', fileName: book.file_name || '', hasFile: Boolean(book.file_path),
    chapterCount: chapters.length,
  });
});

r.get('/reading/:bookId/file', (req, res) => {
  const book = readingBookForRequest(req, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  if (req.session.role === 'learner' && isUsageBlocked(db, req.session.learner_id, 'reading')) {
    return res.status(429).json({ error: 'usage_limit', category: 'reading', message: '今天的课外阅读时间已经用完' });
  }
  const file = resolveReadingPath(book.file_path);
  if (!file) return res.status(404).json({ error: 'file_not_saved', message: '这本书没有保存原文件' });
  const type = String(book.file_type || '').toLowerCase();
  res.setHeader('Content-Type', READING_MIME[type] || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(book.file_name || `${book.title}.${type || 'bin'}`)}`);
  res.sendFile(file);
});

r.get('/reading/:bookId/chapter/:index', (req, res) => {
  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get(req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const learnerId = resolveLearner(req, req.query.learnerId);
  if (learnerId) {
    if (req.session.role === 'learner' && isUsageBlocked(db, learnerId, 'reading')) {
      return res.status(429).json({ error: 'usage_limit', category: 'reading', message: '今天的课外阅读时间已经用完' });
    }
    if (!readingBookForLearner(learnerId, book.id)) return res.status(403).json({ error: 'not_in_band' });
  } else if (req.session.role !== 'parent') {
    return res.status(403).json({ error: 'forbidden' });
  }
  const chapters = JSON.parse(book.chapters || '[]');
  const idx = Math.max(0, Math.min(chapters.length - 1, Number(req.params.index) || 0));
  if (!chapters.length) return res.status(404).json({ error: 'no_chapters' });
  res.json({
    index: idx, total: chapters.length,
    title: chapters[idx].title, text: chapters[idx].text,
  });
});

r.post('/reading/:bookId/chapter-done', (req, res) => {
  const learnerId = resolveLearner(req, req.body?.learnerId);
  if (!learnerId) return res.status(400).json({ error: 'learner_required' });
  const hit = readingBookForLearner(learnerId, req.params.bookId);
  if (!hit) return res.status(404).json({ error: 'not_found' });
  const { book } = hit;
  if (book.status !== 'ready') return res.status(409).json({ error: 'book_not_ready' });
  const total = Number(book.total) || JSON.parse(book.chapters || '[]').length;
  const progress = db.prepare(
    'SELECT chapter FROM reading_progress WHERE learner_id=? AND book_id=?',
  ).get(learnerId, book.id);
  const chapter = Math.min(total, (Number(progress?.chapter) || 0) + 1);
  db.prepare(
    `INSERT INTO reading_progress(learner_id,book_id,chapter,status,updated_at)
     VALUES(?,?,?,?,?)
     ON CONFLICT(learner_id,book_id) DO UPDATE SET
       chapter=excluded.chapter, status=excluded.status, updated_at=excluded.updated_at`,
  ).run(learnerId, book.id, chapter, chapter >= total ? 'done' : 'reading', nowIso());
  logEvent({
    learnerId, actor: req.session.role, type: 'reading.chapter',
    payload: { bookId: book.id, chapter },
  });
  res.json({ ok: true, chapter, total, status: chapter >= total ? 'done' : 'reading' });
});

export default r;
