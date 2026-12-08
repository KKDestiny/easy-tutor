import multer from 'multer';
import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, canAccessLearner, requireLearner, requireMode, requireParent } from '../auth.js';
import { editionFor } from '../subjects.js';
import { extOf, removeMistakeImage, resolveMistakeImage, saveMistakeImage } from '../files.js';
import { scheduleMistakeSync } from '../kb/index.js';
import { backfillMistakeEntries } from '../mistakes.js';
import { buildExamAnalysis } from '../learning/index.js';
import { extractHomeworkText } from '../homework.js';

const r = Router();
r.use(auth);

const mistakeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024, files: 1 },
});

const EXAM_TYPES = {
  quiz: '随堂考试',
  midterm: '期中考试',
  final: '期末考试',
  zhongkao: '中考',
  gaokao: '高考',
  other: '其他考试',
};
const TERMS = new Set(['上', '下']);
const DATA_URL = /^data:image\/(?:png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i;

function cleanText(value, max = 2000) {
  return String(value ?? '').trim().slice(0, max);
}

function cleanGrade(value, fallback = '') {
  const grade = cleanText(value, 20);
  return grade || fallback;
}

function cleanTerm(value, fallback = '上') {
  const term = String(value || '');
  return TERMS.has(term) ? term : fallback;
}

function cleanDate(value) {
  const date = cleanText(value, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

function getLearner(id) {
  return db.prepare('SELECT * FROM learners WHERE id=?').get(String(id || '')) || null;
}

function examType(value) {
  return Object.prototype.hasOwnProperty.call(EXAM_TYPES, value) ? value : 'other';
}

function parseScores(input) {
  if (!Array.isArray(input)) return null;
  const rows = [];
  for (const raw of input.slice(0, 30)) {
    const subject = cleanText(raw?.subject, 20);
    if (!subject) continue;
    const fullScore = Number(raw?.fullScore);
    const score = Number(raw?.score);
    if (!Number.isFinite(score)) return { error: `请填写「${subject}」的分数` };
    const full = Number.isFinite(fullScore) && fullScore > 0 ? fullScore : 100;
    if (score < 0 || score > full) return { error: `「${subject}」的分数应在 0–${full} 之间` };
    rows.push({
      subject, score: Math.round(score * 100) / 100,
      fullScore: Math.round(full * 100) / 100,
      note: cleanText(raw?.note, 500),
    });
  }
  if (!rows.length) return { error: '请至少填写一个学科的成绩' };
  return { rows };
}

function scoresFor(examId) {
  return db.prepare('SELECT * FROM exam_scores WHERE exam_id=? ORDER BY sort, subject').all(examId).map((row) => ({
    id: row.id, subject: row.subject, score: Number(row.score), fullScore: Number(row.full_score),
    note: row.note || '',
  }));
}

function examView(row) {
  return {
    id: row.id, learnerId: row.learner_id, grade: row.grade, term: row.term,
    type: row.type, typeLabel: EXAM_TYPES[row.type] || EXAM_TYPES.other,
    title: row.title, examDate: row.exam_date,
    parentComment: row.parent_comment || '', teacherComment: row.teacher_comment || '',
    scores: scoresFor(row.id), createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function examFor(id) {
  return db.prepare('SELECT * FROM exam_records WHERE id=?').get(String(id || '')) || null;
}

function insertScores(examId, scores) {
  const stmt = db.prepare(
    'INSERT INTO exam_scores(id,exam_id,subject,score,full_score,note,sort) VALUES(?,?,?,?,?,?,?)',
  );
  scores.forEach((score, index) => {
    stmt.run(uid('es_'), examId, score.subject, score.score, score.fullScore, score.note || '', index + 1);
  });
}

function bookWithCounts(row) {
  const counts = db.prepare(
    `SELECT
       SUM(CASE WHEN curated=1 THEN 1 ELSE 0 END) AS total,
       SUM(CASE WHEN curated=1 AND mastered=0 THEN 1 ELSE 0 END) AS open,
       SUM(CASE WHEN curated=0 THEN 1 ELSE 0 END) AS pending
       FROM mistake_entries WHERE book_id=?`,
  ).get(row.id);
  return {
    id: row.id, learnerId: row.learner_id, subject: row.subject, grade: row.grade, term: row.term,
    title: row.title, cover: row.cover || '',
    entryCount: Number(counts?.total) || 0, openCount: Number(counts?.open) || 0,
    pendingCount: Number(counts?.pending) || 0,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function entryView(entry) {
  return {
    id: entry.id,
    questionId: entry.question_id,
    stem: entry.stem,
    options: (() => { try { return JSON.parse(entry.options || '[]'); } catch { return []; } })(),
    answerIndex: Number(entry.answer_idx),
    chosenIndex: Number(entry.chosen_idx),
    explanation: entry.explanation || '',
    note: entry.note || '',
    wrongCount: Number(entry.wrong_count) || 1,
    mastered: Boolean(entry.mastered),
    curated: Boolean(entry.curated),
    origin: entry.origin || 'practice',
    hasImage: Boolean(entry.image_path),
    lastWrongAt: entry.last_wrong_at,
    createdAt: entry.created_at,
  };
}

/* ---------- 考试成绩：家长管理，孩子只读 ---------- */
r.get('/learners/:id/exams', requireMode('family'), (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = getLearner(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const grade = cleanGrade(req.query.grade, learner.grade);
  const term = cleanTerm(req.query.term, learner.term);
  const rows = db.prepare(
    `SELECT * FROM exam_records WHERE learner_id=? AND grade=? AND term=?
      ORDER BY COALESCE(exam_date,'') DESC, created_at DESC`,
  ).all(learner.id, grade, term);
  res.json({ exams: rows.map(examView), grade, term });
});

r.get('/learners/:id/exams/analysis', requireMode('family'), (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = getLearner(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const grade = cleanGrade(req.query.grade, learner.grade);
  const term = cleanTerm(req.query.term, learner.term);
  const analysis = buildExamAnalysis(learner.id, { grade, term });
  res.json(analysis);
});

r.post('/learners/:id/exams', requireMode('family'), requireParent, (req, res) => {
  const learner = getLearner(req.params.id);
  if (!learner || !canAccessLearner(req, req.params.id)) return res.status(404).json({ error: 'not_found' });
  const grade = cleanGrade(req.body?.grade, learner.grade);
  const term = cleanTerm(req.body?.term, learner.term);
  const title = cleanText(req.body?.title, 120);
  const parsed = parseScores(req.body?.scores);
  if (!title) return res.status(400).json({ error: 'title_required', message: '请填写考试名称' });
  if (!parsed || parsed.error) return res.status(400).json({ error: 'bad_scores', message: parsed?.error || '请至少填写一个学科的成绩' });
  const now = nowIso();
  const id = uid('exam_');
  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO exam_records
        (id,learner_id,grade,term,type,title,exam_date,parent_comment,teacher_comment,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id, learner.id, grade, term, examType(req.body?.type), title,
      cleanDate(req.body?.examDate), cleanText(req.body?.parentComment, 5000),
      cleanText(req.body?.teacherComment, 5000), now, now,
    );
    insertScores(id, parsed.rows);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'save_failed' });
  }
  logEvent({ learnerId: learner.id, actor: 'parent', type: 'exam.create', payload: { examId: id, grade, term, title } });
  res.status(201).json(examView(examFor(id)));
});

r.patch('/exams/:id', requireMode('family'), requireParent, (req, res) => {
  const row = examFor(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!canAccessLearner(req, row.learner_id)) return res.status(403).json({ error: 'forbidden' });
  const learner = getLearner(row.learner_id);
  const parsed = req.body?.scores == null ? null : parseScores(req.body.scores);
  if (req.body?.scores != null && !parsed) return res.status(400).json({ error: 'bad_scores', message: '成绩格式不正确' });
  if (parsed?.error) return res.status(400).json({ error: 'bad_scores', message: parsed.error });
  const title = req.body?.title == null ? row.title : cleanText(req.body.title, 120);
  if (!title) return res.status(400).json({ error: 'title_required', message: '请填写考试名称' });
  const grade = cleanGrade(req.body?.grade, row.grade || learner.grade);
  const term = cleanTerm(req.body?.term, row.term || learner.term);
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE exam_records SET grade=?,term=?,type=?,title=?,exam_date=?,parent_comment=?,teacher_comment=?,updated_at=?
       WHERE id=?`,
    ).run(
      grade, term,
      req.body?.type == null ? row.type : examType(req.body.type),
      title,
      req.body?.examDate == null ? row.exam_date : cleanDate(req.body.examDate),
      req.body?.parentComment == null ? row.parent_comment : cleanText(req.body.parentComment, 5000),
      req.body?.teacherComment == null ? row.teacher_comment : cleanText(req.body.teacherComment, 5000),
      nowIso(), row.id,
    );
    if (parsed) {
      db.prepare('DELETE FROM exam_scores WHERE exam_id=?').run(row.id);
      insertScores(row.id, parsed.rows);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'save_failed' });
  }
  logEvent({ learnerId: row.learner_id, actor: 'parent', type: 'exam.update', payload: { examId: row.id } });
  res.json(examView(examFor(row.id)));
});

r.delete('/exams/:id', requireMode('family'), requireParent, (req, res) => {
  const row = examFor(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!canAccessLearner(req, row.learner_id)) return res.status(403).json({ error: 'forbidden' });
  db.prepare('DELETE FROM exam_records WHERE id=?').run(row.id);
  logEvent({ learnerId: row.learner_id, actor: 'parent', type: 'exam.delete', payload: { examId: row.id } });
  res.json({ ok: true });
});

/* ---------- 错题集：仅孩子本人可访问 ---------- */
r.get('/learners/:id/mistake-books', requireMode('family'), requireLearner, (req, res) => {
  if (req.session.learner_id !== req.params.id) return res.status(403).json({ error: 'forbidden' });
  const learner = getLearner(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  backfillMistakeEntries(db, learner.id);
  const rows = db.prepare(
    'SELECT * FROM mistake_books WHERE learner_id=? ORDER BY subject, grade DESC, term DESC, created_at',
  ).all(learner.id);
  res.json({ books: rows.map(bookWithCounts), learner: { id: learner.id, grade: learner.grade, term: learner.term } });
});

r.post('/learners/:id/mistake-books', requireMode('family'), requireLearner, (req, res) => {
  if (req.session.learner_id !== req.params.id) return res.status(403).json({ error: 'forbidden' });
  const learner = getLearner(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const subject = cleanText(req.body?.subject, 20) || '综合';
  const grade = cleanGrade(req.body?.grade, learner.grade);
  const term = cleanTerm(req.body?.term, learner.term);
  const title = cleanText(req.body?.title, 80) || `${subject}错题集`;
  const now = nowIso();
  db.prepare(
    `INSERT OR IGNORE INTO mistake_books(id,learner_id,subject,grade,term,title,cover,created_at,updated_at)
     VALUES(?,?,?,?,?,?,'',?,?)`,
  ).run(uid('mb_'), learner.id, subject, grade, term, title, now, now);
  const row = db.prepare(
    'SELECT * FROM mistake_books WHERE learner_id=? AND subject=? AND grade=? AND term=?',
  ).get(learner.id, subject, grade, term);
  res.status(201).json(bookWithCounts(row));
});

r.patch('/mistake-books/:id', requireMode('family'), requireLearner, (req, res) => {
  const row = db.prepare('SELECT * FROM mistake_books WHERE id=?').get(req.params.id);
  if (!row || row.learner_id !== req.session.learner_id) return res.status(404).json({ error: 'not_found' });
  const title = req.body?.title == null ? row.title : cleanText(req.body.title, 80);
  if (!title) return res.status(400).json({ error: 'title_required', message: '错题集名称不能为空' });
  const cover = req.body?.cover == null ? row.cover : String(req.body.cover || '').trim();
  if (cover && (cover.length > 1_600_000 || !DATA_URL.test(cover))) {
    return res.status(400).json({ error: 'bad_cover', message: '封面图片格式不正确或超过大小限制' });
  }
  db.prepare('UPDATE mistake_books SET title=?, cover=?, updated_at=? WHERE id=?')
    .run(title, cover, nowIso(), row.id);
  res.json(bookWithCounts(db.prepare('SELECT * FROM mistake_books WHERE id=?').get(row.id)));
});

r.get('/mistake-books/:id', requireMode('family'), requireLearner, (req, res) => {
  const row = db.prepare('SELECT * FROM mistake_books WHERE id=?').get(req.params.id);
  if (!row || row.learner_id !== req.session.learner_id) return res.status(404).json({ error: 'not_found' });
  const entries = db.prepare(
    `SELECT * FROM mistake_entries WHERE book_id=? AND curated=1
      ORDER BY mastered, COALESCE(last_wrong_at,'') DESC, created_at DESC`,
  ).all(row.id).map(entryView);
  // 练习答错只作为“待整理”素材，不自动算错题集；孩子点“加入”才进入上面这份清单。
  const pending = db.prepare(
    `SELECT * FROM mistake_entries WHERE book_id=? AND curated=0
      ORDER BY COALESCE(last_wrong_at,'') DESC, created_at DESC LIMIT 60`,
  ).all(row.id).map(entryView);
  res.json({ book: bookWithCounts(row), entries, pending });
});

r.post('/mistake-books/:id/entries', requireMode('family'), requireLearner, (req, res) => {
  const book = db.prepare('SELECT * FROM mistake_books WHERE id=?').get(req.params.id);
  if (!book || book.learner_id !== req.session.learner_id) return res.status(404).json({ error: 'not_found' });
  const stem = cleanText(req.body?.stem, 8000);
  if (!stem) return res.status(400).json({ error: 'stem_required', message: '请填写题目内容' });
  const explanation = cleanText(req.body?.explanation, 8000);
  const note = cleanText(req.body?.note, 4000);
  const now = nowIso();
  const id = uid('me_');
  db.prepare(
    `INSERT INTO mistake_entries
      (id,book_id,learner_id,question_id,stem,options,answer_idx,chosen_idx,explanation,note,
       wrong_count,mastered,curated,origin,last_wrong_at,created_at,updated_at)
     VALUES(?,?,?,'',?,'[]',-1,-1,?,?,1,0,1,'manual',?,?,?)`,
  ).run(id, book.id, book.learner_id, stem, explanation, note, now, now, now);
  db.prepare('UPDATE mistake_books SET updated_at=? WHERE id=?').run(now, book.id);
  scheduleMistakeSync(book.id);
  res.status(201).json({ id, curated: true, origin: 'manual' });
});

r.patch('/mistake-entries/:id', requireMode('family'), requireLearner, (req, res) => {
  const entry = db.prepare('SELECT * FROM mistake_entries WHERE id=?').get(req.params.id);
  if (!entry || entry.learner_id !== req.session.learner_id) return res.status(404).json({ error: 'not_found' });
  const stem = req.body?.stem == null ? entry.stem : cleanText(req.body.stem, 8000);
  const explanation = req.body?.explanation == null ? entry.explanation : cleanText(req.body.explanation, 8000);
  const note = req.body?.note == null ? entry.note : cleanText(req.body.note, 4000);
  const mastered = req.body?.mastered == null ? entry.mastered : (req.body.mastered ? 1 : 0);
  const curated = req.body?.curated == null ? entry.curated : (req.body.curated ? 1 : 0);
  const origin = req.body?.curated === true && entry.origin === 'practice' ? 'manual' : entry.origin;
  db.prepare(
    'UPDATE mistake_entries SET stem=?,explanation=?,note=?,mastered=?,curated=?,origin=?,updated_at=? WHERE id=?',
  ).run(stem, explanation, note, mastered, curated, origin, nowIso(), entry.id);
  scheduleMistakeSync(entry.book_id);
  res.json({ ok: true, mastered: Boolean(mastered), curated: Boolean(curated), origin });
});

r.delete('/mistake-entries/:id', requireMode('family'), requireLearner, (req, res) => {
  const entry = db.prepare('SELECT * FROM mistake_entries WHERE id=?').get(req.params.id);
  if (!entry || entry.learner_id !== req.session.learner_id) return res.status(404).json({ error: 'not_found' });
  removeMistakeImage(entry.image_path);
  db.prepare('DELETE FROM mistake_entries WHERE id=?').run(entry.id);
  scheduleMistakeSync(entry.book_id);
  res.json({ ok: true });
});

/** 拍照录入：保存原图；有 tesseract 时自动识别文字，失败时让孩子补题目。 */
r.post('/mistake-books/:id/entries/photo', requireMode('family'), requireLearner, (req, res, next) => {
  mistakeUpload.single('file')(req, res, async (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? '照片不能超过 12MB' : '照片上传失败';
      return res.status(400).json({ error: 'upload_failed', message });
    }
    try {
      const book = db.prepare('SELECT * FROM mistake_books WHERE id=?').get(req.params.id);
      if (!book || book.learner_id !== req.session.learner_id) return res.status(404).json({ error: 'not_found' });
      if (!req.file) return res.status(400).json({ error: 'file_required', message: '请选择错题照片' });
      const fileType = extOf(req.file.originalname) || 'jpg';
      if (!['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic'].includes(fileType)) {
        return res.status(400).json({ error: 'bad_image', message: '请上传 JPG / PNG / WebP 照片' });
      }
      const id = uid('me_');
      let ocr = '';
      try {
        ocr = await extractHomeworkText(req.file.buffer, req.file.originalname, fileType);
      } catch {
        ocr = '';
      }
      const stem = cleanText(req.body?.stem, 8000) || cleanText(ocr, 8000) || '拍照错题（待补充题目）';
      const explanation = cleanText(req.body?.explanation, 8000) || cleanText(req.body?.note, 4000);
      const note = cleanText(req.body?.note, 4000);
      const imagePath = saveMistakeImage(id, req.file.buffer, fileType === 'jpeg' ? 'jpg' : fileType);
      const now = nowIso();
      db.prepare(
        `INSERT INTO mistake_entries
          (id,book_id,learner_id,question_id,stem,options,answer_idx,chosen_idx,explanation,note,
           wrong_count,mastered,curated,origin,image_path,last_wrong_at,created_at,updated_at)
         VALUES(?,?,?,'',?,'[]',-1,-1,?,?,1,0,1,'photo',?,?,?,?)`,
      ).run(id, book.id, book.learner_id, stem, explanation, note, imagePath, now, now, now);
      db.prepare('UPDATE mistake_books SET updated_at=? WHERE id=?').run(now, book.id);
      scheduleMistakeSync(book.id);
      res.status(201).json({ id, curated: true, origin: 'photo', stem, ocr, hasImage: true });
    } catch (e) {
      res.status(400).json({ error: e.code || 'photo_failed', message: e.message || '照片处理失败' });
    }
  });
});

r.get('/mistake-entries/:id/image', requireMode('family'), requireLearner, (req, res) => {
  const entry = db.prepare('SELECT * FROM mistake_entries WHERE id=?').get(req.params.id);
  if (!entry || entry.learner_id !== req.session.learner_id) return res.status(404).json({ error: 'not_found' });
  const file = resolveMistakeImage(entry.image_path);
  if (!file) return res.status(404).json({ error: 'image_not_saved', message: '照片已不存在' });
  res.sendFile(file);
});

/* ---------- 学期总览：家长与孩子各自可见自己的部分 ---------- */
r.get('/learners/:id/semester-overview', requireMode('family'), (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = getLearner(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const grade = cleanGrade(req.query.grade, learner.grade);
  const term = cleanTerm(req.query.term, learner.term);
  const textbookRows = db.prepare(
    `SELECT * FROM textbooks WHERE grade=? AND archived=0 AND (term=? OR term='全') ORDER BY subject, term, title`,
  ).all(grade, term).filter((book) => book.edition === editionFor(book.subject, learner.edition));
  const textbooks = textbookRows.map((book) => {
    const lessons = db.prepare(
      `SELECT l.id,l.no,l.title,l.seq,p.status AS progress
         FROM lessons l
         LEFT JOIN progress p ON p.lesson_id=l.id AND p.learner_id=?
        WHERE l.textbook_id=? ORDER BY l.seq`,
    ).all(learner.id, book.id).map((lesson) => ({
      id: lesson.id, no: lesson.no, title: lesson.title, seq: lesson.seq,
      done: lesson.progress === 'done',
    }));
    return {
      id: book.id, title: book.title, subject: book.subject, term: book.term,
      version: book.version, totalLessons: Number(book.total_lessons) || 0,
      doneLessons: lessons.filter((lesson) => lesson.done).length,
      lessons,
      hasPdf: Boolean(book.pdf_path),
    };
  });
  const examRows = db.prepare(
    `SELECT * FROM exam_records WHERE learner_id=? AND grade=? AND term=?
      ORDER BY COALESCE(exam_date,'') DESC, created_at DESC`,
  ).all(learner.id, grade, term);
  const exams = examRows.map(examView);
  const homeworkRows = db.prepare(
    `SELECT * FROM homework_assignments WHERE learner_id=? AND grade=? AND term=?
      ORDER BY due_date DESC, created_at DESC`,
  ).all(learner.id, grade, term);
  const reviewed = homeworkRows.filter((row) => row.status === 'reviewed').length;
  const scoresWithMark = homeworkRows.filter((row) => row.score != null).map((row) => Number(row.score));
  const homeworkBySubject = {};
  for (const row of homeworkRows) {
    const key = row.subject || '其他';
    if (!homeworkBySubject[key]) homeworkBySubject[key] = { total: 0, reviewed: 0, scores: [] };
    homeworkBySubject[key].total += 1;
    if (row.status === 'reviewed') homeworkBySubject[key].reviewed += 1;
    if (row.score != null) homeworkBySubject[key].scores.push(Number(row.score));
  }
  for (const value of Object.values(homeworkBySubject)) {
    value.average = value.scores.length
      ? Math.round((value.scores.reduce((sum, score) => sum + score, 0) / value.scores.length) * 10) / 10
      : null;
    delete value.scores;
  }
  const homework = {
    total: homeworkRows.length,
    reviewed,
    averageScore: scoresWithMark.length
      ? Math.round((scoresWithMark.reduce((sum, score) => sum + score, 0) / scoresWithMark.length) * 10) / 10
      : null,
    bySubject: homeworkBySubject,
    assignments: homeworkRows.slice(0, 8).map((row) => ({
      id: row.id, subject: row.subject, title: row.title, dueDate: row.due_date,
      status: row.status, score: row.score,
    })),
  };
  const comments = [];
  for (const exam of exams) {
    if (exam.parentComment) comments.push({ kind: 'parent', label: '家长评语', text: exam.parentComment, examTitle: exam.title, examId: exam.id });
    if (exam.teacherComment) comments.push({ kind: 'teacher', label: '老师评语', text: exam.teacherComment, examTitle: exam.title, examId: exam.id });
  }
  const percentages = exams.flatMap((exam) => exam.scores.map((score) => (
    score.fullScore > 0 ? (score.score / score.fullScore) * 100 : 0
  )));
  const subjectSet = new Set([
    ...textbooks.map((book) => book.subject),
    ...exams.flatMap((exam) => exam.scores.map((score) => score.subject)),
    ...homeworkRows.map((row) => row.subject),
  ]);
  let subjectRows = [];
  try { subjectRows = JSON.parse(learner.subjects || '[]'); } catch { /* ignore */ }
  const subjects = (subjectRows.filter((item) => item.on !== false).map((item) => item.label || item.key))
    .filter(Boolean);
  for (const subject of subjectSet) if (subject && !subjects.includes(subject)) subjects.push(subject);

  const payload = {
    learner: {
      id: learner.id, name: learner.name, initial: learner.initial, grade: learner.grade,
      term: learner.term, edition: learner.edition, avatar: learner.avatar || '',
    },
    semester: { grade, term, label: `${grade}${term === '上' ? '上学期' : '下学期'}` },
    subjects,
    textbooks,
    exams,
    homework,
    comments,
    stats: {
      textbookCount: textbooks.length, examCount: exams.length,
      examAverage: percentages.length
        ? Math.round((percentages.reduce((sum, value) => sum + value, 0) / percentages.length) * 10) / 10
        : null,
      homeworkCount: homeworkRows.length, reviewedCount: reviewed,
    },
  };
  if (req.session?.role === 'learner') {
    backfillMistakeEntries(db, learner.id);
    const books = db.prepare(
      'SELECT * FROM mistake_books WHERE learner_id=? AND grade=? AND term=? ORDER BY subject',
    ).all(learner.id, grade, term);
    payload.mistakeBooks = books.map(bookWithCounts);
  }
  res.json(payload);
});

export default r;
