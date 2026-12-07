import fs from 'node:fs';
import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, canAccessLearner } from '../auth.js';
import { getLessonGuide, pagesInRange } from '../prep.js';
import { enabledSubjects, textbookVisibleTo } from '../subjects.js';
import {
  publicReadingBook, readingBookForLearner, readingBooksForLearner,
} from '../reading.js';
import { extOf, resolvePdfPath, resolveReadingPath } from '../files.js';
import { decodeReadingText, TEXT_FILE_TYPES } from '../readingImport.js';
import { looksGarbled } from '../textEncoding.js';
import { isUsageBlocked } from '../screenTime.js';
import { modelStatus } from '../llm.js';
import { recordWrongAnswer } from '../mistakes.js';
import { stageOfGrade } from '../aiTeachers.js';
import { synthesizeTts } from '../tts.js';
import { recordPracticeEvidence } from '../learner/memory.js';
import { classifyError, generateQuiz, gradeChoice, scheduleReview } from '../learning/index.js';
import { askReading } from '../readingTutor.js';
import { dueFlashcards, generateBookCards, listBookCards, reviewFlashcard } from '../readingBook.js';
import { syncPracticeTaskProgress } from '../agentPlatform/plans.js';

const r = Router();
r.use(auth);

/** 孩子端朗读：教材原文先经模型生成朗读稿，再用 Edge 神经网络语音合成。 */
r.post('/tts', async (req, res, next) => {
  const text = String(req.body?.text || '').trim();
  const scope = req.body?.scope === 'lesson' ? 'lesson' : 'page';
  const lessonId = String(req.body?.lessonId || '').trim();
  if (lessonId && req.session.role === 'learner') {
    const lesson = db.prepare(
      `SELECT l.id, t.grade, t.term, t.subject, t.edition
         FROM lessons l JOIN textbooks t ON t.id = l.textbook_id WHERE l.id = ?`,
    ).get(lessonId);
    const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.session.learner_id);
    if (!lesson || !learner
      || !textbookVisibleTo(lesson, learner)
      || !enabledSubjects(learner).includes(lesson.subject)) {
      return res.status(403).json({ error: 'not_in_grade', message: '这节课不在你当前的教材里' });
    }
  }
  if (!text && !(scope === 'lesson' && lessonId)) {
    return res.status(400).json({ error: 'text_required' });
  }
  if (text.length > 3000) {
    return res.status(413).json({ error: 'text_too_long', message: '一次讲解的文字太长了，请分段朗读。' });
  }
  try {
    const audio = await synthesizeTts(text, {
      mode: req.body?.mode === 'textbook' ? 'textbook' : 'plain',
      scope,
      lessonId,
      page: String(req.body?.page || '').slice(0, 20),
      grade: String(req.body?.grade || '').slice(0, 20),
      subject: String(req.body?.subject || '').slice(0, 20),
      learnerId: req.session.role === 'learner' ? req.session.learner_id : null,
    });
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(audio);
  } catch (e) {
    next(e);
  }
});

/** 孩子端可调整的导航入口与配色。风格按学段解锁，初中起可以使用全部 10 种。 */
const KID_TAB_KEYS = ['today', 'book', 'homework', 'semester', 'shelf', 'practice', 'special', 'apps', 'media', 'me'];
// 必须与 web/src/components/KidPreferences.jsx 的 KID_STYLES.stages 保持一致，
// 否则前端显示可选、保存时却被这里拒掉。
const KID_STYLE_STAGES = {
  sunny: ['pre_k', 'primary_low', 'primary_high', 'junior', 'senior'],
  candy: ['pre_k', 'primary_low', 'junior', 'senior'],
  grape: ['pre_k', 'primary_low', 'junior', 'senior'],
  ocean: ['pre_k', 'primary_low', 'primary_high', 'junior', 'senior'],
  mint: ['primary_high', 'junior', 'senior'],
  forest: ['primary_high', 'junior', 'senior'],
  sand: ['primary_high', 'junior', 'senior'],
  indigo: ['junior', 'senior'],
  ink: ['junior', 'senior'],
  midnight: ['junior', 'senior'],
};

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

/** 保存孩子自己选的界面风格和导航顺序/显隐；写入 learners.flags，孩子重新登录仍然保留。 */
r.put('/learners/:id/kid-prefs', (req, res) => {
  const learnerId = resolveLearner(req, req.params.id);
  if (!learnerId || !canAccessLearner(req, learnerId)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const stage = stageOfGrade(learner.grade);
  let flags = {};
  try { flags = JSON.parse(learner.flags || '{}'); } catch { flags = {}; }

  const style = String(req.body?.uiStyle || '').trim();
  if (style) {
    if (!KID_STYLE_STAGES[style]) {
      return res.status(400).json({ error: 'bad_style', message: '没有这个界面风格' });
    }
    if (!KID_STYLE_STAGES[style].includes(stage)) {
      return res.status(403).json({ error: 'style_locked', message: '这个风格在当前学段还不可用' });
    }
    flags.uiStyle = style;
  }

  if (Array.isArray(req.body?.navOrder)) {
    const seen = new Set();
    const order = [];
    for (const raw of req.body.navOrder) {
      const key = String(raw || '');
      if (KID_TAB_KEYS.includes(key) && !seen.has(key)) {
        seen.add(key);
        order.push(key);
      }
    }
    for (const key of KID_TAB_KEYS) if (!seen.has(key)) order.push(key);
    flags.navOrder = order;
  }

  if (Array.isArray(req.body?.navHidden)) {
    const hidden = [...new Set(req.body.navHidden.map((key) => String(key || '')).filter((key) => KID_TAB_KEYS.includes(key)))];
    const keep = (Array.isArray(flags.navOrder) && flags.navOrder[0]) || 'today';
    while (hidden.length >= KID_TAB_KEYS.length) hidden.pop();
    flags.navHidden = hidden.filter((key) => key !== keep);
  }

  db.prepare('UPDATE learners SET flags=? WHERE id=?').run(JSON.stringify(flags), learnerId);
  logEvent({
    learnerId, actor: req.session.role, type: 'learner.prefs',
    payload: { style: flags.uiStyle || '', navOrder: flags.navOrder || [], navHidden: flags.navHidden || [] },
  });
  res.json({ ok: true, flags });
});

/** 孩子端只能读自己年级、学期、版本内且已启用的科目教材。 */
function learnerTextbook(req, res) {
  const learnerId = resolveLearner(req, req.params.id);
  if (!learnerId || !canAccessLearner(req, learnerId)) {
    res.status(403).json({ error: 'forbidden' });
    return null;
  }
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  const book = db.prepare('SELECT * FROM textbooks WHERE id = ?').get(req.params.bookId);
  if (!learner || !book || book.archived) {
    res.status(404).json({ error: 'not_found' });
    return null;
  }
  const vis = { grade: book.grade, term: book.term, subject: book.subject, edition: book.edition };
  if (!textbookVisibleTo(vis, learner) || !enabledSubjects(learner).includes(book.subject)) {
    res.status(403).json({ error: 'not_in_grade' });
    return null;
  }
  return book;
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
    id: lesson.id, textbookId: lesson.textbook_id, title: lesson.title, unit: lesson.unit, no: lesson.no,
    subject: lesson.subject, book: lesson.book_title, version: lesson.version,
    pageFrom: lesson.page_from, pageTo: lesson.page_to,
    pages: Object.entries(pages).map(([page, text]) => ({ page, text })),
    guide: getLessonGuide(lesson),
    done: progress?.status === 'done',
    stars: progress?.stars || 0,
  });
});

/* ---------- 孩子端课本页内嵌阅读：逐页文本与原版 PDF ---------- */
r.get('/learners/:id/textbooks/:bookId/pages', (req, res) => {
  const book = learnerTextbook(req, res);
  if (!book) return;
  const map = typeof book.pages === 'string' ? JSON.parse(book.pages || '{}') : (book.pages || {});
  const n = (p) => {
    const m = String(p || '').match(/\d+/);
    return m ? Number(m[0]) : 0;
  };
  const pages = Object.entries(map)
    .map(([page, text]) => ({ page, text: String(text || '') }))
    .sort((a, b) => n(a.page) - n(b.page));
  res.json({
    id: book.id, title: book.title, grade: book.grade, term: book.term, subject: book.subject,
    edition: book.edition, version: book.version, toc: JSON.parse(book.toc || '[]'),
    totalPages: pages.length, pages, hasPdf: Boolean(resolvePdfPath(book.pdf_path)),
  });
});

r.get('/learners/:id/textbooks/:bookId/notes', (req, res) => {
  const book = learnerTextbook(req, res);
  if (!book) return;
  const learnerId = resolveLearner(req, req.params.id);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const items = db.prepare(
    `SELECT page_key, note, updated_at FROM textbook_notes
      WHERE learner_id=? AND textbook_id=? ORDER BY updated_at`,
  ).all(learnerId, book.id).map((row) => ({
    page: row.page_key,
    note: row.note || '',
    updatedAt: row.updated_at,
  }));
  res.json({ items });
});

r.put('/learners/:id/textbooks/:bookId/notes', (req, res) => {
  const book = learnerTextbook(req, res);
  if (!book) return;
  const learnerId = resolveLearner(req, req.params.id);
  if (!learnerId) return res.status(403).json({ error: 'forbidden' });
  const pageKey = String(req.body?.page || '').trim().slice(0, 40);
  if (!pageKey) return res.status(400).json({ error: 'page_required' });
  const pages = typeof book.pages === 'string' ? JSON.parse(book.pages || '{}') : (book.pages || {});
  if (!Object.prototype.hasOwnProperty.call(pages, pageKey)) {
    return res.status(400).json({ error: 'invalid_page', message: '这一页不属于当前教材' });
  }
  const note = String(req.body?.note || '').trim().slice(0, 8000);
  if (!note) {
    db.prepare('DELETE FROM textbook_notes WHERE learner_id=? AND textbook_id=? AND page_key=?')
      .run(learnerId, book.id, pageKey);
    return res.json({ ok: true, page: pageKey, note: '' });
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO textbook_notes(id,tenant_id,learner_id,textbook_id,page_key,note,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(learner_id,textbook_id,page_key) DO UPDATE SET
       note=excluded.note, updated_at=excluded.updated_at`,
  ).run(uid('tn_'), req.tenantId || 'default', learnerId, book.id, pageKey, note, now, now);
  res.json({ ok: true, page: pageKey, note, updatedAt: now });
});

r.get('/learners/:id/textbooks/:bookId/pdf', (req, res) => {
  const book = learnerTextbook(req, res);
  if (!book) return;
  const file = resolvePdfPath(book.pdf_path);
  if (!file) return res.status(404).json({ error: 'pdf_not_saved', message: '这本教材导入时没有保存原始 PDF' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(`${book.title}.pdf`)}`);
  res.sendFile(file);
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
        AND (plan_task_id='' OR plan_task_id IN (
          SELECT id FROM agent_practice_tasks WHERE status <> 'draft'
        ))
      ORDER BY COALESCE(due_at, '1970') LIMIT 8`,
  ).all(req.params.id, nowIso());
  res.json(rows.map((q) => ({
    id: q.id, subject: q.subject, tag: q.tag, stem: q.stem, options: JSON.parse(q.options),
  })));
});

r.post('/learners/:id/practice/generate', async (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
  if (!learner) return res.status(404).json({ error: 'learner_not_found' });
  try {
    const out = await generateQuiz({
      learner,
      lessonId: String(req.body?.lessonId || ''),
      subject: String(req.body?.subject || ''),
      count: req.body?.count,
    });
    logEvent({
      learnerId: learner.id,
      actor: req.session.role,
      type: 'practice.generated',
      payload: { subject: out.subject, lessonId: out.lessonId, count: out.questions.length, cards: out.cards },
    });
    res.json({
      ok: true,
      ...out,
      questions: out.questions.map((q) => ({
        id: q.id, subject: q.subject, tag: q.tag, stem: q.stem, options: q.options,
      })),
    });
  } catch (e) {
    const status = e.code === 'model_unavailable' ? 503
      : e.code === 'lesson_not_found' || e.code === 'learner_not_found' ? 404
        : 422;
    res.status(status).json({ error: e.code || 'quiz_generation_failed', message: e.message });
  }
});

r.post('/learners/:id/attempts', (req, res) => {  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const q = db.prepare('SELECT * FROM questions WHERE id=? AND learner_id=?').get(req.body?.questionId, req.params.id);
  if (!q) return res.status(404).json({ error: 'question_not_found' });
  const graded = gradeChoice(q, req.body?.choice);
  const choice = graded.chosen;
  const correct = graded.correct;
  const errorType = classifyError({ question: q, choice, correct });
  const attemptedAt = nowIso();
  db.prepare('INSERT INTO attempts(id,learner_id,question_id,choice,correct,created_at) VALUES(?,?,?,?,?,?)')
    .run(uid('at_'), req.params.id, q.id, choice, correct ? 1 : 0, attemptedAt);
  try {
    recordPracticeEvidence({
      learnerId: req.params.id, question: q, correct, choice, errorType, occurredAt: attemptedAt,
    });
  } catch (e) {
    console.warn(`[memory] 练习证据写入失败: ${e.message}`);
  }
  try {
    syncPracticeTaskProgress({ tenantId: req.tenantId, learnerId: req.params.id });
  } catch (e) {
    console.warn(`[plan] 学习计划进度同步失败: ${e.message}`);
  }

  const skillState = q.tag
    ? db.prepare('SELECT mastery FROM learner_skill_state WHERE learner_id=? AND skill=?').get(req.params.id, q.tag)
    : null;
  const scheduled = scheduleReview({
    outcome: correct ? 'correct' : 'wrong',
    mastery: skillState?.mastery || 0,
    lapses: q.lapses,
    previousIndex: q.interval_i,
  });
  db.prepare('UPDATE questions SET interval_i=?, due_at=?, lapses=lapses+? WHERE id=?')
    .run(scheduled.intervalIndex, scheduled.dueAt, correct ? 0 : 1, q.id);

  if (!correct) {
    try {
      const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.params.id);
      recordWrongAnswer(db, learner, q, choice);
    } catch (e) {
      console.warn('[mistake] 自动归集失败:', e.message);
    }
  }

  logEvent({ learnerId: req.params.id, actor: req.session.role, type: 'practice.attempt', payload: { questionId: q.id, correct } });

  const remaining = db.prepare(
    "SELECT COUNT(*) AS c FROM questions WHERE learner_id=? AND (due_at IS NULL OR due_at <= ?)",
  ).get(req.params.id, nowIso()).c;
  if (Number(remaining) === 0) {
    logEvent({ learnerId: req.params.id, actor: req.session.role, type: 'practice.completed', payload: {} });
  }

  res.json({ correct, answerIdx: q.answer_idx, explanation: q.explanation, nextDue: scheduled.dueAt, intervalDays: scheduled.intervalDays, errorType, remaining });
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
  markdown: 'text/plain; charset=utf-8',
  text: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  csv: 'text/plain; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  xhtml: 'application/xhtml+xml; charset=utf-8',
  fb2: 'application/x-fictionbook+xml; charset=utf-8',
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
  const learnerId = resolveLearner(req, req.query.learnerId);
  const progress = learnerId
    ? db.prepare(
      'SELECT chapter,status,position_chapter,page_index,scroll_ratio FROM reading_progress WHERE learner_id=? AND book_id=?',
    ).get(learnerId, book.id)
    : null;
  const chapters = JSON.parse(book.chapters || '[]');
  const sample = String(chapters[0]?.text || '').slice(0, 4000);
  let fileSize = 0;
  try {
    const file = resolveReadingPath(book.file_path);
    if (file) fileSize = fs.statSync(file).size;
  } catch { fileSize = 0; }
  res.json({
    id: book.id, title: book.title, author: book.author, band: book.band, mode: book.mode,
    total: Number(book.total) || chapters.length, status: book.status,
    fileType: book.file_type || '', fileName: book.file_name || '', hasFile: Boolean(book.file_path),
    fileSize,
    hasChapters: chapters.length > 0,
    chapterCount: chapters.length,
    chapterTitles: chapters.map((c) => String(c?.title || '')),
    chapter: Number(progress?.chapter) || 0,
    readingStatus: progress?.status || 'reading',
    // 上次停留的位置：共读切书/重新打开时回到这里。
    position: progress && progress.position_chapter !== null && progress.position_chapter !== undefined
      && Number(progress.position_chapter) >= 0
      ? {
        chapter: Number(progress.position_chapter),
        pageIndex: Number(progress.page_index) || 0,
        scrollRatio: Number(progress.scroll_ratio) || 0,
      }
      : null,
    needsReparse: looksGarbled(sample),
    groupId: book.group_id || '', source: book.source || '', createdAt: book.created_at || '',
  });
});

r.get('/reading/:bookId/text', (req, res) => {
  const book = readingBookForRequest(req, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  if (req.session.role === 'learner' && isUsageBlocked(db, req.session.learner_id, 'reading')) {
    return res.status(429).json({ error: 'usage_limit', category: 'reading', message: '今天的课外阅读时间已经用完' });
  }
  const file = resolveReadingPath(book.file_path);
  if (!file) return res.status(404).json({ error: 'file_not_saved', message: '这本书没有保存原文件' });
  const type = String(book.file_type || '').toLowerCase() || extOf(book.file_name || file);
  if (!TEXT_FILE_TYPES.has(type)) {
    return res.status(415).json({ error: 'not_textual', message: '这个格式不是纯文本，请使用原文件阅读' });
  }
  try {
    const { text } = decodeReadingText(fs.readFileSync(file), type);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(text);
  } catch (e) {
    console.error('[reading text]', e);
    res.status(500).json({ error: 'text_read_failed', message: '读取原文失败' });
  }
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

r.get('/reading/:bookId/chapter/:index/cards', (req, res) => {
  const book = readingBookForRequest(req, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const learnerId = resolveLearner(req, req.query.learnerId);
  if (!learnerId || !canAccessLearner(req, learnerId)) return res.status(403).json({ error: 'forbidden' });
  res.json({
    ...listBookCards(learnerId, book.id, req.params.index),
    chapterIndex: Math.max(0, Number(req.params.index) || 0),
  });
});

r.post('/reading/:bookId/chapter/:index/cards/generate', async (req, res) => {
  const book = readingBookForRequest(req, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const learnerId = resolveLearner(req, req.body?.learnerId);
  if (!learnerId || !canAccessLearner(req, learnerId)) return res.status(403).json({ error: 'forbidden' });
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId);
  if (!learner) return res.status(404).json({ error: 'learner_not_found' });
  try {
    const out = await generateBookCards({ learner, book, chapterIndex: req.params.index });
    res.json(out);
  } catch (e) {
    const status = e.code === 'chapter_text_required' ? 422 : e.code === 'learner_required' ? 400 : 500;
    res.status(status).json({ error: e.code || 'book_cards_failed', message: e.message });
  }
});

r.post('/flashcards/:id/review', (req, res) => {
  const learnerId = resolveLearner(req, req.body?.learnerId);
  if (!learnerId || !canAccessLearner(req, learnerId)) return res.status(403).json({ error: 'forbidden' });
  try {
    res.json(reviewFlashcard(learnerId, req.params.id, { outcome: req.body?.outcome }));
  } catch (e) {
    res.status(e.code === 'flashcard_not_found' ? 404 : 400).json({ error: e.code || 'review_failed', message: e.message });
  }
});

r.get('/learners/:id/flashcards', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  res.json({ items: dueFlashcards(req.params.id, { limit: req.query.limit }) });
});

r.post('/reading/:bookId/chat', async (req, res) => {
  const book = readingBookForRequest(req, req.params.bookId);
  if (!book) return res.status(404).json({ error: 'not_found' });
  const learnerId = resolveLearner(req, req.body?.learnerId);
  if (!learnerId || !canAccessLearner(req, learnerId)) return res.status(403).json({ error: 'forbidden' });
  if (req.session.role === 'learner' && isUsageBlocked(db, learnerId, 'reading')) {
    return res.status(429).json({ error: 'usage_limit', category: 'reading', message: '今天的课外阅读时间已经用完' });
  }
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId);
  if (!learner) return res.status(404).json({ error: 'learner_not_found' });
  const streamMode = String(req.query?.stream || '') === '1';
  let closed = false;
  const send = (event, data) => {
    if (closed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  if (streamMode) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.on('close', () => { closed = true; });
  }
  try {
    const out = await askReading({
      learner,
      book,
      chapterIndex: req.body?.chapterIndex,
      question: req.body?.question,
      history: Array.isArray(req.body?.history) ? req.body.history : [],
      onDelta: streamMode ? (text, full) => send('delta', { text, full }) : null,
    });
    if (streamMode) {
      send('done', out);
      res.end();
      return;
    }
    res.json(out);
  } catch (e) {
    if (streamMode) {
      send('error', { message: e.message || '阅读老师暂时无法回答' });
      res.end();
      return;
    }
    const status = e.code === 'model_unavailable' ? 503
      : e.code === 'chapter_text_required' ? 422
        : e.code === 'learner_required' || e.code === 'question_required' ? 400
          : 500;
    res.status(status).json({ error: e.code || 'reading_chat_failed', message: e.message });
  }
});

r.post('/reading/:bookId/chapter-done', (req, res) => {  const learnerId = resolveLearner(req, req.body?.learnerId);
  if (!learnerId) return res.status(400).json({ error: 'learner_required' });
  const hit = readingBookForLearner(learnerId, req.params.bookId);
  if (!hit) return res.status(404).json({ error: 'not_found' });
  const { book } = hit;
  if (book.status !== 'ready') return res.status(409).json({ error: 'book_not_ready' });
  const total = Number(book.total) || JSON.parse(book.chapters || '[]').length;
  const progress = db.prepare(
    'SELECT chapter FROM reading_progress WHERE learner_id=? AND book_id=?',
  ).get(learnerId, book.id);
  const requested = Number(req.body?.chapterIndex);
  const chapter = Number.isInteger(requested) && requested >= 0
    ? Math.min(total, requested + 1)
    : Math.min(total, (Number(progress?.chapter) || 0) + 1);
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
