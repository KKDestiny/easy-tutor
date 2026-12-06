import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import AdmZip from 'adm-zip';
import { db, logEvent, nowIso, paths, uid } from '../db.js';
import { adminNickname, auth, canAccessLearner, requireMode, requireParent } from '../auth.js';
import { isUsageBlocked } from '../screenTime.js';
import { builtinTeacher, normalizeStage, stageOfGrade } from '../aiTeachers.js';
import { chat, chatStream, modelStatus } from '../llm.js';
import {
  addDays, assignmentView, createAssignment, evaluateHomeworkSubmission, extractHomeworkText,
  homeworkTutorContext, listAssignments, localDayKey, mondayOf, normalizeDate, parseHomeworkFileWithAI, parseHomeworkQuestions, submissionVisionInput, tesseractAvailable,
} from '../homework.js';
import { ensureLearnerAiTeachers, pickAuthorizedTeacher, setTeacherLearners } from '../learnerAiTeachers.js';

const r = Router();
r.use(auth);
const familyOnly = [requireMode('family')];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } });
const uploadSubmission = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 6 } });

function learnerOr404(id) {
  return db.prepare('SELECT * FROM learners WHERE id=?').get(String(id || '')) || null;
}

function homeworkOr404(id) {
  return db.prepare('SELECT * FROM homework_assignments WHERE id=?').get(String(id || '')) || null;
}

function canSeeHomework(req, row) {
  return Boolean(row) && canAccessLearner(req, row.learner_id);
}

function teacherView(row) {
  return {
    id: row.id, subject: row.subject, stage: row.stage || 'all', name: row.name, profession: row.profession || '',
    description: row.description || '', systemPrompt: row.system_prompt,
    expertise: (() => { try { return JSON.parse(row.expertise || '{}'); } catch { return {}; } })(),
    source: row.source,
    builtinKey: row.builtin_key || '', version: row.version || '', enabled: Boolean(row.enabled),
    avatar: row.avatar || '',
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function publicTeacher(row) {
  return {
    id: row.id, subject: row.subject, stage: row.stage || 'all', name: row.name, profession: row.profession || '',
    description: row.description || '', source: row.source, enabled: Boolean(row.enabled),
    avatar: row.avatar || '',
  };
}

function normalizeAvatar(value, fallback = '') {
  if (value == null) return { value: fallback };
  const avatar = String(value);
  if (!avatar) return { value: '' };
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(avatar) || avatar.length > 2_400_000) {
    return { value: fallback, error: '头像格式不正确或文件过大' };
  }
  return { value: avatar };
}

function parseSkillMarkdown(text, fallbackName = '导入的 AI 老师') {
  const raw = String(text || '').replace(/\r/g, '');
  let name = fallbackName;
  let description = '';
  let body = raw;
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  if (match) {
    body = raw.slice(match[0].length);
    for (const line of match[1].split('\n')) {
      const m = line.match(/^\s*(name|description)\s*:\s*(.+)\s*$/i);
      if (!m) continue;
      if (m[1].toLowerCase() === 'name') name = m[2].replace(/^["']|["']$/g, '').trim();
      else description = m[2].replace(/^["']|["']$/g, '').trim();
    }
  }
  if (!body.trim()) body = raw;
  const heading = body.match(/^#\s+(.+)$/m);
  if ((!name || name === fallbackName) && heading) name = heading[1].trim();
  return { name: name.slice(0, 80), description: description.slice(0, 300), prompt: body.trim().slice(0, 30000) };
}

async function readSkillSource(req) {
  let buffer = null;
  let filename = '';
  if (req.file?.buffer) {
    buffer = req.file.buffer;
    filename = req.file.originalname || 'skill.md';
  } else if (req.body?.url) {
    const url = String(req.body.url).trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('请填写 http 或 https 下载地址');
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`下载失败：HTTP ${res.status}`);
    const length = Number(res.headers.get('content-length') || 0);
    if (length > 10 * 1024 * 1024) throw new Error('Skill 文件超过 10MB');
    buffer = Buffer.from(await res.arrayBuffer());
    filename = decodeURIComponent((new URL(res.url || url).pathname.split('/').pop() || 'skill.md'));
  }
  if (!buffer) throw new Error('请上传 SKILL.md / ZIP，或填写下载地址');
  if (/\.zip$/i.test(filename) || (buffer[0] === 0x50 && buffer[1] === 0x4b)) {
    const zip = new AdmZip(buffer);
    const entries = zip.getEntries().filter((entry) => !entry.isDirectory && /(^|\/)SKILL\.md$/i.test(entry.entryName));
    const first = entries[0] || zip.getEntries().find((entry) => !entry.isDirectory && /\.md$/i.test(entry.entryName));
    if (!first) throw new Error('ZIP 里没有找到 SKILL.md 或 markdown 文件');
    if (first.header.size > 10 * 1024 * 1024) throw new Error('Skill 文件超过 10MB');
    return parseSkillMarkdown(first.getData().toString('utf8'), path.basename(first.entryName, path.extname(first.entryName)));
  }
  return parseSkillMarkdown(buffer.toString('utf8'), path.basename(filename, path.extname(filename)));
}

/* ---------- 作业：家长侧 ---------- */
r.get('/learners/:id/homework', familyOnly, (req, res) => {
  const learner = learnerOr404(req.params.id);
  if (!learner || !canAccessLearner(req, learner.id)) return res.status(403).json({ error: 'forbidden' });
  const from = normalizeDate(req.query.from, localDayKey());
  const to = normalizeDate(req.query.to, from);
  const grade = String(req.query.grade || '').trim();
  const term = req.query.term === '下' ? '下' : (req.query.term === '上' ? '上' : '');
  res.json({
    learnerId: learner.id,
    from, to,
    assignments: listAssignments(db, learner.id, from, to, { grade, term }),
  });
});

/** 月历与近一年热力图只需要每天的作业数量和状态，不必把每份作业的题目都取回来。 */
r.get('/learners/:id/homework/summary', familyOnly, requireParent, (req, res) => {
  const learner = learnerOr404(req.params.id);
  if (!learner || !canAccessLearner(req, learner.id)) return res.status(403).json({ error: 'forbidden' });
  const from = normalizeDate(req.query.from, localDayKey());
  const to = normalizeDate(req.query.to, from);
  if (to < from) return res.status(400).json({ error: 'bad_range', message: '结束日期不能早于开始日期' });
  const span = Math.round((new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000);
  if (span > 400) return res.status(400).json({ error: 'range_too_large', message: '最多查询 400 天' });
  const grade = String(req.query.grade || '').trim();
  const term = req.query.term === '下' ? '下' : (req.query.term === '上' ? '上' : '');
  const clauses = ['learner_id=?', 'due_date<=?', 'due_end>=?'];
  const params = [learner.id, to, from];
  if (grade) { clauses.push('grade=?'); params.push(grade); }
  if (term) { clauses.push('term=?'); params.push(term); }
  const rows = db.prepare(
    `SELECT due_date, due_end, status, subject FROM homework_assignments
      WHERE ${clauses.join(' AND ')}
      ORDER BY due_date`,
  ).all(...params);
  const days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const hits = rows.filter((row) => row.due_date <= day && row.due_end >= day);
    days.push({
      date: day,
      count: hits.length,
      reviewed: hits.filter((row) => row.status === 'reviewed').length,
      tutoring: hits.filter((row) => row.status === 'tutoring').length,
      subjects: [...new Set(hits.map((row) => row.subject).filter(Boolean))],
    });
  }
  res.json({ learnerId: learner.id, from, to, total: rows.length, days });
});

r.post('/learners/:id/homework', familyOnly, requireParent, async (req, res, next) => {
  try {
    const learner = learnerOr404(req.params.id);
    if (!learner) return res.status(404).json({ error: 'not_found' });
    const body = req.body || {};
    let subject = String(body.subject || '').trim().slice(0, 20);
    let title = String(body.title || '').trim().slice(0, 120);
    const rawText = String(body.text || '').trim();
    let questions = Array.isArray(body.questions)
      ? body.questions.map((q) => ({ text: String(q?.text || q || '').trim() })).filter((q) => q.text)
      : [];
    if (!questions.length && rawText) {
      const parsed = await parseHomeworkQuestions({
        text: rawText, learner, subjectHint: subject, titleHint: title,
      });
      subject = parsed.subject;
      title = title || parsed.title;
      questions = parsed.questions;
    }
    if (!questions.length) return res.status(400).json({ error: 'questions_required', message: '请提供作业题目' });
    const assignment = createAssignment(db, {
      learner, subject: subject || '语文', title: title || '作业',
      scope: body.scope === 'week' ? 'week' : 'day',
      date: normalizeDate(body.date), source: body.source, teacherName: body.teacherName,
      aiTeacherId: body.aiTeacherId, grade: body.grade, term: body.term,
      aiHelpEnabled: body.aiHelpEnabled === true || body.aiHelpEnabled === 1 || body.aiHelpEnabled === '1',
      parsedText: rawText, questions,
    });
    logEvent({
      learnerId: learner.id, actor: 'parent', type: 'homework.assign',
      payload: { homeworkId: assignment.id, subject: assignment.subject, title: assignment.title, questions: questions.length },
    });
    res.status(201).json(assignment);
  } catch (e) { next(e); }
});

r.post('/learners/:id/homework/import', familyOnly, requireParent, upload.single('file'), async (req, res, next) => {
  try {
    const learner = learnerOr404(req.params.id);
    if (!learner) return res.status(404).json({ error: 'not_found' });
    if (!req.file) return res.status(400).json({ error: 'file_required', message: '请上传作业照片或 PDF' });
    const name = String(req.file.originalname || 'homework');
    const type = String(req.file.mimetype || '');
    const isPdf = /pdf/i.test(type) || /\.pdf$/i.test(name);
    if (!isPdf && !/^image\//i.test(type)) {
      return res.status(400).json({ error: 'bad_file_type', message: '只支持图片或 PDF' });
    }
    const parsed = await parseHomeworkFileWithAI({
      buffer: req.file.buffer, filename: name, fileType: isPdf ? 'pdf' : 'image', learner,
      subjectHint: String(req.body?.subject || '').trim(),
      titleHint: String(req.body?.title || '').trim(),
    });
    if (!parsed.questions.length) return res.status(422).json({ error: 'no_questions', message: 'AI 没有从文件里解析出题目' });
    const assignment = createAssignment(db, {
      learner,
      subject: parsed.subject,
      title: parsed.title || `${parsed.subject}作业`,
      scope: req.body?.scope === 'week' ? 'week' : 'day',
      date: normalizeDate(req.body?.date),
      source: req.body?.source,
      teacherName: req.body?.teacherName,
      aiTeacherId: req.body?.aiTeacherId,
      grade: req.body?.grade,
      term: req.body?.term,
      aiHelpEnabled: ['1', 'true', 'on', 'yes'].includes(String(req.body?.aiHelpEnabled || '').toLowerCase()),
      fileBuffer: req.file.buffer,
      originalName: name,
      fileType: isPdf ? 'pdf' : 'image',
      parsedText: parsed.parsedText || '',
      questions: parsed.questions,
    });
    logEvent({
      learnerId: learner.id, actor: 'parent', type: 'homework.import',
      payload: { homeworkId: assignment.id, subject: assignment.subject, questions: parsed.questions.length, fileType: isPdf ? 'pdf' : 'image', method: parsed.method },
    });
    res.status(201).json(assignment);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: 'homework_parse_failed', message: e.message });
    res.status(422).json({ error: 'parse_failed', message: e.message || '作业文件解析失败，请换一份清晰的文件' });
  }
});

r.get('/homework/:id/file', familyOnly, (req, res) => {
  const row = homeworkOr404(req.params.id);
  if (!canSeeHomework(req, row)) return res.status(404).json({ error: 'not_found' });
  if (!row.original_file || !fs.existsSync(row.original_file)) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(path.resolve(row.original_file));
});

r.patch('/homework/:id', familyOnly, requireParent, (req, res) => {
  const row = homeworkOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const body = req.body || {};
  const title = body.title == null ? row.title : String(body.title).trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: 'bad_request', message: '标题不能为空' });
  const subject = body.subject == null ? row.subject : String(body.subject).trim().slice(0, 20);
  const scope = body.scope == null ? row.scope : (body.scope === 'week' ? 'week' : 'day');
  const dueDate = body.date == null ? row.due_date : normalizeDate(body.date);
  const weekStart = mondayOf(dueDate);
  const dueEnd = scope === 'week' ? addDays(weekStart, 6) : dueDate;
  const source = body.source == null ? row.source : (body.source === 'teacher' ? 'teacher' : 'parent');
  const teacherName = body.teacherName == null ? row.teacher_name : String(body.teacherName).slice(0, 40);
  const aiTeacherId = body.aiTeacherId == null ? row.ai_teacher_id : String(body.aiTeacherId);
  const aiHelpEnabled = body.aiHelpEnabled == null ? row.ai_help_enabled : (body.aiHelpEnabled ? 1 : 0);
  db.prepare(
    `UPDATE homework_assignments SET title=?,subject=?,scope=?,due_date=?,week_start=?,due_end=?,
      source=?,teacher_name=?,ai_teacher_id=?,ai_help_enabled=?,updated_at=? WHERE id=?`,
  ).run(title, subject, scope, dueDate, weekStart, dueEnd, source, teacherName, aiTeacherId, aiHelpEnabled, nowIso(), row.id);
  logEvent({
    learnerId: row.learner_id, actor: 'parent', type: 'homework.update',
    payload: { homeworkId: row.id, aiHelpEnabled: Boolean(aiHelpEnabled) },
  });
  res.json(assignmentView(db, homeworkOr404(row.id)));
});

r.patch('/homework/:id/ai-help', familyOnly, requireParent, (req, res) => {
  const row = homeworkOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const enabled = req.body?.enabled === true;
  db.prepare('UPDATE homework_assignments SET ai_help_enabled=?, updated_at=? WHERE id=?')
    .run(enabled ? 1 : 0, nowIso(), row.id);
  logEvent({
    learnerId: row.learner_id, actor: 'parent', type: 'homework.ai_help',
    payload: { homeworkId: row.id, enabled },
  });
  res.json({ ok: true, aiHelpEnabled: enabled });
});

r.patch('/homework/:id/review', familyOnly, requireParent, (req, res) => {
  const row = homeworkOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const scoreRaw = req.body?.score;
  const score = scoreRaw === '' || scoreRaw == null ? null : Math.max(0, Math.min(100, Math.round(Number(scoreRaw))));
  if (scoreRaw != null && scoreRaw !== '' && !Number.isFinite(Number(scoreRaw))) {
    return res.status(400).json({ error: 'bad_score', message: '分数需为 0-100' });
  }
  const comment = String(req.body?.comment ?? row.parent_comment).slice(0, 2000);
  const note = String(req.body?.note ?? row.parent_note).slice(0, 4000);
  const status = ['assigned', 'tutoring', 'reviewed'].includes(String(req.body?.status))
    ? String(req.body.status) : 'reviewed';
  db.prepare(
    `UPDATE homework_assignments SET score=?,parent_comment=?,parent_note=?,status=?,updated_at=? WHERE id=?`,
  ).run(score, comment, note, status, nowIso(), row.id);
  logEvent({
    learnerId: row.learner_id, actor: 'parent', type: 'homework.review',
    payload: { homeworkId: row.id, score, status },
  });
  res.json(assignmentView(db, homeworkOr404(row.id)));
});

r.delete('/homework/:id', familyOnly, requireParent, (req, res) => {
  const row = homeworkOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.original_file) { try { fs.unlinkSync(row.original_file); } catch { /* ignore */ } }
  const evaluations = db.prepare('SELECT id FROM homework_evaluations WHERE homework_id=?').all(row.id);
  for (const evaluation of evaluations) {
    try { fs.rmSync(submissionDir(evaluation.id), { recursive: true, force: true }); } catch { /* ignore */ }
  }
  db.prepare("DELETE FROM qa WHERE kind='homework' AND homework_id=?").run(row.id);
  db.prepare('DELETE FROM homework_assignments WHERE id=?').run(row.id);
  logEvent({ learnerId: row.learner_id, actor: 'parent', type: 'homework.delete', payload: { homeworkId: row.id, title: row.title } });
  res.json({ ok: true });
});

/* ---------- 作业辅导：孩子发起 ---------- */
r.get('/learners/:id/homework/:homeworkId/tutor', familyOnly, (req, res) => {
  const row = homeworkOr404(req.params.homeworkId);
  if (!canSeeHomework(req, row) || row.learner_id !== req.params.id) return res.status(404).json({ error: 'not_found' });
  const rows = db.prepare(
    `SELECT q.*, t.name AS teacher_name FROM qa q
       LEFT JOIN ai_teacher_skills t ON t.id=q.ai_teacher_id
      WHERE q.learner_id=? AND q.homework_id=? AND q.kind='homework'
      ORDER BY q.created_at ASC`,
  ).all(row.learner_id, row.id);
  res.json({
    items: rows.map((q) => ({
      id: q.id, question: q.question, answer: JSON.parse(q.answer),
      teacherId: q.ai_teacher_id || '', teacherName: q.teacher_name || '',
      createdAt: q.created_at,
    })),
  });
});

r.post('/learners/:id/homework/:homeworkId/tutor', familyOnly, async (req, res, next) => {
  try {
    const row = homeworkOr404(req.params.homeworkId);
    if (!canSeeHomework(req, row) || row.learner_id !== req.params.id) return res.status(404).json({ error: 'not_found' });
    if (req.session.role === 'learner' && !row.ai_help_enabled) {
      return res.status(403).json({ error: 'ai_help_disabled', message: '家长还没有打开这次作业的 AI 辅导开关' });
    }
    if (req.session.role === 'learner' && isUsageBlocked(db, row.learner_id, 'ai')) {
      return res.status(429).json({ error: 'usage_limit', category: 'ai', message: '今天的 AI 提问时间已经用完' });
    }
    const learner = learnerOr404(row.learner_id);
    const questionId = String(req.body?.questionId || '');
    const question = questionId
      ? db.prepare('SELECT * FROM homework_questions WHERE id=? AND homework_id=?').get(questionId, row.id)
      : null;
    const asked = String(req.body?.text || '').trim().slice(0, 2000);
    if (!asked && !question) return res.status(400).json({ error: 'question_required', message: '请选择题目或写下你的问题' });
    const questionText = question
      ? `${asked ? `${asked}\n` : ''}第 ${question.seq} 题：${question.text}`
      : asked;
    let teacher = pickAuthorizedTeacher(learner, row.subject, row.ai_teacher_id);
    if (!teacher) teacher = pickAuthorizedTeacher(learner, row.subject, '');
    if (!teacher) return res.status(409).json({ error: 'no_ai_teacher', message: '这个学科还没有可用的 AI 老师，请让家长在 AI 老师中启用一个' });
    const context = homeworkTutorContext(db, learner, row, questionText);

    if (!modelStatus().usable) {
      return res.status(503).json({
        error: 'model_not_configured',
        message: '家长还没有配置可用的大模型，AI 作业辅导暂不可用。',
      });
    }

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

    let answer;
    try {
      const call = streamMode ? chatStream : chat;
      const out = await call({
        system: `${teacher.system_prompt}\n\n你正在辅导孩子完成当天的真实作业。不要直接代写整份作业；一次只给一个可执行的下一步。如果使用了教材参考，请指出对应页码或小节；没有教材依据时不要编造页码或原文。回答用简单 HTML（可用 <p>、<ul>、<strong>），不要输出 Markdown 代码块。`,
        user: context,
        timeoutMs: 180000,
        trace: {
          feature: 'homework_tutor', learnerId: learner.id, learnerName: learner.name,
          refId: learner.id, refTitle: learner.name,
          meta: { homeworkId: row.id, questionId: questionId || '', teacherId: teacher.id, subject: row.subject },
        },
        ...(streamMode ? { onDelta: (text, full) => send('delta', { text, full }) } : {}),
      });
      answer = { html: out, cite: teacher.name };
    } catch (e) {
      if (streamMode) {
        send('error', { message: 'AI 老师暂时无法回答，请稍后再试。' });
        res.end();
        return;
      }
      return res.status(502).json({
        error: 'model_failed',
        message: 'AI 老师暂时无法回答，请稍后再试。',
      });
    }

    const id = uid('qa_');
    db.prepare(
      `INSERT INTO qa(id,learner_id,subject,context,question,answer,citations,kind,homework_id,question_id,ai_teacher_id,created_at)
       VALUES(?,?,?,?,?,?,?,'homework',?,?,?,?)`,
    ).run(
      id, learner.id, row.subject, context, questionText,
      JSON.stringify(answer), JSON.stringify([]), row.id, questionId, teacher.id, nowIso(),
    );
    db.prepare("UPDATE homework_assignments SET status=CASE WHEN status='assigned' THEN 'tutoring' ELSE status END, updated_at=? WHERE id=?")
      .run(nowIso(), row.id);
    if (question) db.prepare("UPDATE homework_questions SET status='tutoring' WHERE id=?").run(question.id);
    logEvent({
      learnerId: learner.id, actor: req.session.role, type: 'homework.tutor',
      payload: { qaId: id, homeworkId: row.id, questionId: questionId || '', teacherId: teacher.id, subject: row.subject },
    });
    const payload = {
      id, question: questionText, answer,
      teacher: { id: teacher.id, name: teacher.name, profession: teacher.profession || '', stage: teacher.stage || 'all' },
      createdAt: nowIso(),
    };
    if (streamMode) {
      send('done', payload);
      res.end();
      return;
    }
    res.json(payload);
  } catch (e) { next(e); }
});

/* ---------- 作业提交（家长/孩子）与 AI 评价（仅家长可见） ---------- */
const SUBMISSION_EXTS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic']);
const MIME_EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/bmp': 'bmp', 'image/tiff': 'tif', 'image/heic': 'heic', 'application/pdf': 'pdf',
};

function submissionDir(submissionId) {
  return path.join(paths.HOMEWORK_DIR, 'evaluations', submissionId);
}

function submissionExt(file) {
  const named = path.extname(String(file.originalname || '')).slice(1).toLowerCase();
  if (SUBMISSION_EXTS.has(named)) return named === 'jpeg' ? 'jpg' : named;
  return MIME_EXT[String(file.mimetype || '').toLowerCase()] || 'jpg';
}

function parseSubmissionFiles(row) {
  try { return JSON.parse(row.files || '[]'); } catch { return []; }
}

function evaluationView(row, homeworkId) {
  let result = {};
  const files = parseSubmissionFiles(row);
  try { result = JSON.parse(row.result || '{}'); } catch { result = {}; }
  return {
    id: row.id,
    status: row.status === 'submitted' ? 'submitted' : 'evaluated',
    submitterRole: row.submitter_role === 'learner' ? 'learner' : 'parent',
    submitterName: row.submitter_name || (row.submitter_role === 'learner' ? '孩子' : '家长'),
    submittedAt: row.created_at,
    evaluatedAt: row.evaluated_at || '',
    score: row.score == null ? result.score ?? null : Number(row.score),
    difficulty: row.difficulty || result.difficulty || '',
    completion: row.completion || result.completion || '',
    confidence: result.confidence ?? null,
    strengths: Array.isArray(result.strengths) ? result.strengths : [],
    issues: Array.isArray(result.issues) ? result.issues : [],
    evaluation: result.evaluation || '',
    suggestion: result.suggestion || '',
    teacherId: row.ai_teacher_id || '',
    teacherName: row.ai_teacher_name || '',
    createdAt: row.created_at,
    files: files.map((file, index) => ({
      index,
      name: file.name || `作业照片 ${index + 1}`,
      type: file.type || '',
      isPdf: String(file.type || '').includes('pdf') || /\.pdf$/i.test(file.name || ''),
      url: `/api/homework/${homeworkId}/evaluations/${row.id}/files/${index}/file`,
    })),
  };
}

function saveSubmissionFiles(id, files) {
  const dir = submissionDir(id);
  const saved = [];
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const filePath = path.join(dir, `${i + 1}.${submissionExt(file)}`);
    fs.writeFileSync(filePath, file.buffer);
    saved.push({
      name: String(file.originalname || `作业照片 ${i + 1}`).slice(0, 160),
      type: String(file.mimetype || '').slice(0, 80),
      path: filePath,
    });
  }
  return saved;
}

function insertSubmission({ id, homework, learner, saved, submitterRole, submitterName }) {
  const now = nowIso();
  db.prepare(
    `INSERT INTO homework_evaluations
      (id,homework_id,learner_id,files,extracted_text,submitter_role,submitter_name,status,
       ai_teacher_id,ai_teacher_name,score,difficulty,completion,result,created_at,evaluated_at)
     VALUES(?,?,?,?,'',?,?,'submitted','','',NULL,'','','{}',?,'')`,
  ).run(id, homework.id, learner.id, JSON.stringify(saved), submitterRole, submitterName, now);
  return db.prepare('SELECT * FROM homework_evaluations WHERE id=?').get(id);
}

async function extractSubmissionText(saved) {
  const pages = [];
  const issues = [];
  for (let i = 0; i < saved.length; i += 1) {
    const file = saved[i];
    try {
      if (!file.path || !fs.existsSync(file.path)) throw new Error('原文件不存在');
      const buffer = fs.readFileSync(file.path);
      const isPdf = String(file.type || '').includes('pdf') || /\.pdf$/i.test(file.name || '');
      const text = await extractHomeworkText(buffer, file.name || `提交${i + 1}`, isPdf ? 'pdf' : 'image');
      if (text) pages.push(`【提交 ${i + 1}：${file.name || '作业照片'}】\n${text}`);
    } catch (e) {
      if (e.status === 503) throw e;
      issues.push(`第 ${i + 1} 张（${file.name || '作业照片'}）未能识别：${e.message}`);
    }
  }
  if (!pages.length) {
    throw Object.assign(new Error(
      issues[0] || '没有从提交的作业里识别出文字，请换一张更清晰的照片',
    ), { status: 422 });
  }
  return [
    pages.join('\n\n').trim(),
    issues.length ? `OCR 缺失说明：\n${issues.join('\n')}` : '',
  ].filter(Boolean).join('\n\n').trim();
}

async function runSubmissionEvaluation(row, homework) {
  if (!modelStatus().usable) {
    throw Object.assign(new Error('AI 作业评价需要先配置一个可用的大模型'), { status: 503 });
  }
  const learner = learnerOr404(homework.learner_id);
  if (!learner) throw Object.assign(new Error('学习档案不存在'), { status: 404 });
  let teacher = pickAuthorizedTeacher(learner, homework.subject, homework.ai_teacher_id);
  if (!teacher) teacher = pickAuthorizedTeacher(learner, homework.subject, '');
  if (!teacher) {
    throw Object.assign(new Error('这个学科和学段还没有可用的 AI 老师'), { status: 409 });
  }
  const saved = parseSubmissionFiles(row);
  const input = await submissionVisionInput(saved);
  if (!input.images.length && !input.text) {
    throw Object.assign(new Error('没有从提交的作业里读出内容，请换一张更清晰的照片'), { status: 422 });
  }
  let extractedText = [
    input.text,
    input.images.length ? `【AI 直接读取图片 ${input.images.length} 张】` : '',
  ].filter(Boolean).join('\n\n');
  let result;
  try {
    result = await evaluateHomeworkSubmission({
      conn: db, learner, assignment: homework, teacher,
      extractedText: input.text, images: input.images,
    });
  } catch (visionError) {
    // 视觉模型不可用时，退回 OCR 文字再让 AI 评价；不生成规则假评分。
    if (!input.images.length || !tesseractAvailable()) throw visionError;
    extractedText = await extractSubmissionText(saved);
    result = await evaluateHomeworkSubmission({
      conn: db, learner, assignment: homework, teacher, extractedText, images: [],
    });
    extractedText += '\n\n【说明：视觉读取失败，已改用 OCR 文字评价】';
  }
  db.prepare(
    `UPDATE homework_evaluations
        SET extracted_text=?,ai_teacher_id=?,ai_teacher_name=?,score=?,difficulty=?,completion=?,
            result=?,status='evaluated',evaluated_at=? WHERE id=?`,
  ).run(
    extractedText.slice(0, 100000), teacher.id, teacher.name,
    result.score, result.difficulty, result.completion, JSON.stringify(result), nowIso(), row.id,
  );
  logEvent({
    learnerId: learner.id, actor: 'parent', type: 'homework.ai_evaluate',
    payload: {
      homeworkId: homework.id, evaluationId: row.id, subject: homework.subject,
      submitterRole: row.submitter_role, teacherId: teacher.id,
      score: result.score, difficulty: result.difficulty,
    },
  });
  return db.prepare('SELECT * FROM homework_evaluations WHERE id=?').get(row.id);
}

function validSubmissionFiles(files) {
  for (const file of files) {
    const isPdf = /pdf/i.test(file.mimetype || '') || /\.pdf$/i.test(file.originalname || '');
    if (!isPdf && !/^image\//i.test(file.mimetype || '')) return false;
  }
  return true;
}

r.get('/homework/:id/evaluations', familyOnly, requireParent, (req, res) => {
  const homework = homeworkOr404(req.params.id);
  if (!homework || !canSeeHomework(req, homework)) return res.status(404).json({ error: 'not_found' });
  const rows = db.prepare(
    'SELECT * FROM homework_evaluations WHERE homework_id=? ORDER BY created_at DESC',
  ).all(homework.id);
  res.json({ items: rows.map((row) => evaluationView(row, homework.id)) });
});

/** 家长自己上传孩子作业并立即调用 AI 评价。 */
r.post('/homework/:id/evaluations', familyOnly, requireParent, uploadSubmission.array('photos', 6), async (req, res) => {
  const homework = homeworkOr404(req.params.id);
  if (!homework || !canSeeHomework(req, homework)) return res.status(404).json({ error: 'not_found' });
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) return res.status(400).json({ error: 'files_required', message: '请提交至少一张孩子完成的作业照片或 PDF' });
  if (!validSubmissionFiles(files)) return res.status(400).json({ error: 'bad_file_type', message: '作业照片只支持图片或 PDF' });
  if (!modelStatus().usable) {
    return res.status(503).json({ error: 'model_required', message: 'AI 作业评价需要先配置一个可用的大模型' });
  }
  const learner = learnerOr404(homework.learner_id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const id = uid('hwe_');
  let row;
  try {
    const saved = saveSubmissionFiles(id, files);
    row = insertSubmission({
      id, homework, learner, saved,
      submitterRole: 'parent', submitterName: adminNickname(req),
    });
  } catch (e) {
    try { fs.rmSync(submissionDir(id), { recursive: true, force: true }); } catch { /* ignore */ }
    return res.status(500).json({ error: 'save_failed', message: '作业照片保存失败' });
  }
  try {
    const evaluated = await runSubmissionEvaluation(row, homework);
    res.status(201).json(evaluationView(evaluated, homework.id));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: 'evaluation_failed', message: e.message, submissionId: id });
    res.status(502).json({ error: 'evaluation_failed', message: e.message || 'AI 作业评价失败，请稍后重试', submissionId: id });
  }
});

/** 孩子自己拍照提交作业，不返回任何 AI 评价信息。 */
r.post('/learners/:id/homework/:homeworkId/submissions', familyOnly, uploadSubmission.array('photos', 6), async (req, res) => {
  const learner = learnerOr404(req.params.id);
  const homework = homeworkOr404(req.params.homeworkId);
  if (!learner || !homework || homework.learner_id !== learner.id) return res.status(404).json({ error: 'not_found' });
  if (!canAccessLearner(req, learner.id)) return res.status(403).json({ error: 'forbidden' });
  if (!['learner', 'parent'].includes(req.session.role)) return res.status(403).json({ error: 'forbidden' });
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) return res.status(400).json({ error: 'files_required', message: '请拍摄并提交至少一张作业照片' });
  if (!validSubmissionFiles(files)) return res.status(400).json({ error: 'bad_file_type', message: '只支持图片或 PDF' });
  const id = uid('hws_');
  let row;
  try {
    const saved = saveSubmissionFiles(id, files);
    const isLearner = req.session.role === 'learner';
    row = insertSubmission({
      id, homework, learner, saved,
      submitterRole: isLearner ? 'learner' : 'parent',
      submitterName: isLearner ? learner.name : adminNickname(req),
    });
  } catch {
    try { fs.rmSync(submissionDir(id), { recursive: true, force: true }); } catch { /* ignore */ }
    return res.status(500).json({ error: 'save_failed', message: '作业照片保存失败' });
  }
  logEvent({
    learnerId: learner.id, actor: req.session.role, type: 'homework.submit',
    payload: { homeworkId: homework.id, submissionId: id, files: files.length },
  });
  res.status(201).json({
    id: row.id,
    status: 'submitted',
    submitterRole: row.submitter_role,
    submitterName: row.submitter_name,
    createdAt: row.created_at,
    fileCount: files.length,
  });
});

/** 家长对已有提交（尤其是孩子自己提交的）补做 AI 评价。 */
r.post('/homework/:id/submissions/:submissionId/evaluate', familyOnly, requireParent, async (req, res) => {
  const homework = homeworkOr404(req.params.id);
  if (!homework || !canSeeHomework(req, homework)) return res.status(404).json({ error: 'not_found' });
  const row = db.prepare(
    'SELECT * FROM homework_evaluations WHERE id=? AND homework_id=?',
  ).get(String(req.params.submissionId || ''), homework.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.status === 'evaluated') return res.status(409).json({ error: 'already_evaluated', message: '这份提交已经评价过了' });
  try {
    const evaluated = await runSubmissionEvaluation(row, homework);
    res.json(evaluationView(evaluated, homework.id));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: 'evaluation_failed', message: e.message });
    res.status(502).json({ error: 'evaluation_failed', message: e.message || 'AI 作业评价失败，请稍后重试' });
  }
});

r.get('/homework/:id/evaluations/:evaluationId/files/:index/file', familyOnly, requireParent, (req, res) => {
  const homework = homeworkOr404(req.params.id);
  if (!homework) return res.status(404).json({ error: 'not_found' });
  const row = db.prepare(
    'SELECT * FROM homework_evaluations WHERE id=? AND homework_id=?',
  ).get(String(req.params.evaluationId || ''), homework.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const files = parseSubmissionFiles(row);
  const index = Number(req.params.index);
  const file = Number.isInteger(index) ? files[index] : null;
  if (!file?.path || !fs.existsSync(file.path)) return res.status(404).json({ error: 'not_found' });
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.sendFile(path.resolve(file.path));
});

/* ---------- AI 老师 Skill 管理 ---------- */
r.get('/ai-teachers', familyOnly, requireParent, (req, res) => {
  const rows = db.prepare("SELECT * FROM ai_teacher_skills ORDER BY subject, CASE stage WHEN 'pre_k' THEN 0 WHEN 'primary_low' THEN 1 WHEN 'primary_high' THEN 2 WHEN 'junior' THEN 3 WHEN 'senior' THEN 4 ELSE 5 END, source, created_at").all();
  const learners = db.prepare('SELECT * FROM learners WHERE tenant_id=?').all(req.tenantId || 'default');
  for (const learner of learners) ensureLearnerAiTeachers(learner);
  const assignmentRows = db.prepare(
    `SELECT a.teacher_id,a.learner_id,a.subject,l.name,l.grade,l.term,l.edition,l.disabled,l.avatar,l.initial
       FROM learner_ai_teachers a
       JOIN learners l ON l.id=a.learner_id
      WHERE l.tenant_id=?
      ORDER BY l.sort, l.created_at`,
  ).all(req.tenantId || 'default');
  const byTeacher = {};
  for (const row of assignmentRows) {
    const list = byTeacher[row.teacher_id] || (byTeacher[row.teacher_id] = []);
    const existing = list.find((item) => item.id === row.learner_id);
    if (existing) existing.subjects.push(row.subject);
    else list.push({
      id: row.learner_id, name: row.name, grade: row.grade, term: row.term || '',
      edition: row.edition || '', disabled: Boolean(row.disabled),
      initial: row.initial || '', avatar: row.avatar || '', subjects: [row.subject],
    });
  }
  res.json({
    teachers: rows.map((row) => ({
      ...teacherView(row),
      assignedLearners: byTeacher[row.id] || [],
    })),
  });
});

r.post('/ai-teachers', familyOnly, requireParent, (req, res) => {
  const subject = String(req.body?.subject || '').trim().slice(0, 20) || '其他';
  const stage = normalizeStage(req.body?.stage);
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const prompt = String(req.body?.systemPrompt || '').trim().slice(0, 30000);
  const avatar = normalizeAvatar(req.body?.avatar, '');
  if (avatar.error) return res.status(400).json({ error: 'bad_avatar', message: avatar.error });
  if (!name || !prompt) return res.status(400).json({ error: 'bad_request', message: '名称和提示词不能为空' });
  const id = uid('ait_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO ai_teacher_skills(id,subject,stage,name,profession,description,system_prompt,source,builtin_key,version,enabled,avatar,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,'custom','','1.0',1,?,?,?)`,
  ).run(id, subject, stage, name, String(req.body?.profession || '').slice(0, 60),
    String(req.body?.description || '').slice(0, 300), prompt, avatar.value, now, now);
  logEvent({ actor: 'parent', type: 'ai_teacher.create', payload: { teacherId: id, subject, stage, name } });
  res.status(201).json(teacherView(db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(id)));
});

r.patch('/ai-teachers/:id', familyOnly, requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const subject = req.body?.subject == null ? row.subject : String(req.body.subject).trim().slice(0, 20);
  const stage = req.body?.stage == null ? (row.stage || 'all') : normalizeStage(req.body.stage);
  const name = req.body?.name == null ? row.name : String(req.body.name).trim().slice(0, 80);
  const prompt = req.body?.systemPrompt == null ? row.system_prompt : String(req.body.systemPrompt).trim().slice(0, 30000);
  const avatar = normalizeAvatar(req.body?.avatar, row.avatar || '');
  if (avatar.error) return res.status(400).json({ error: 'bad_avatar', message: avatar.error });
  if (!name || !prompt) return res.status(400).json({ error: 'bad_request', message: '名称和提示词不能为空' });
  const enabled = req.body?.enabled == null ? row.enabled : (req.body.enabled ? 1 : 0);
  // 学科或学段改了，原有专业档案不再匹配，必须清空，避免“数学老师挂着语文教研档案”。
  const expertise = (String(subject || '其他') !== row.subject || stage !== (row.stage || 'all'))
    ? '{}' : (row.expertise || '{}');
  db.prepare(
    `UPDATE ai_teacher_skills SET subject=?,stage=?,name=?,profession=?,description=?,system_prompt=?,
       expertise=?,enabled=?,avatar=?,updated_at=? WHERE id=?`,
  ).run(
    subject || '其他', stage, name,
    req.body?.profession == null ? row.profession : String(req.body.profession).slice(0, 60),
    req.body?.description == null ? row.description : String(req.body.description).slice(0, 300),
    prompt, expertise, enabled, avatar.value, nowIso(), row.id,
  );
  logEvent({ actor: 'parent', type: 'ai_teacher.update', payload: { teacherId: row.id, subject, stage, name, enabled: Boolean(enabled) } });
  res.json(teacherView(db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(row.id)));
});

r.put('/ai-teachers/:id/learners', familyOnly, requireParent, (req, res) => {
  try {
    res.json(setTeacherLearners({
      teacherId: req.params.id,
      learnerIds: Array.isArray(req.body?.learnerIds) ? req.body.learnerIds : [],
      tenantId: req.tenantId || 'default',
    }));
  } catch (e) {
    const status = e.code === 'teacher_not_found' || e.code === 'learner_not_found' ? 404 : 400;
    res.status(status).json({ error: e.code || 'assign_failed', message: e.message });
  }
});

r.post('/ai-teachers/:id/clone', familyOnly, requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const id = uid('ait_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO ai_teacher_skills(id,subject,stage,name,profession,description,system_prompt,expertise,source,builtin_key,version,enabled,avatar,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,'custom','','1.0',1,?,?,?)`,
  ).run(id, row.subject, row.stage || 'all', `${row.name}（副本）`.slice(0, 80), row.profession, row.description, row.system_prompt, row.expertise || '{}', row.avatar || '', now, now);
  logEvent({ actor: 'parent', type: 'ai_teacher.clone', payload: { from: row.id, teacherId: id } });
  res.status(201).json(teacherView(db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(id)));
});

r.post('/ai-teachers/:id/reset', familyOnly, requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const source = builtinTeacher(row.builtin_key);
  if (!source) return res.status(400).json({ error: 'not_builtin', message: '只有内置 AI 老师可以重置' });
  db.prepare(
    `UPDATE ai_teacher_skills SET subject=?,stage=?,name=?,profession=?,description=?,system_prompt=?,
       expertise=?,source='builtin',version='2.0',updated_at=? WHERE id=?`,
  ).run(source.subject, source.stage, source.name, source.profession, source.description, source.prompt,
    JSON.stringify(source.expertise || {}), nowIso(), row.id);
  logEvent({ actor: 'parent', type: 'ai_teacher.reset', payload: { teacherId: row.id, builtinKey: row.builtin_key } });
  res.json(teacherView(db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(row.id)));
});

r.delete('/ai-teachers/:id', familyOnly, requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.source === 'builtin') return res.status(400).json({ error: 'builtin_readonly', message: '内置 AI 老师不能删除，可以禁用或重置' });
  db.prepare('DELETE FROM ai_teacher_skills WHERE id=?').run(row.id);
  logEvent({ actor: 'parent', type: 'ai_teacher.delete', payload: { teacherId: row.id, name: row.name } });
  res.json({ ok: true });
});

r.post('/ai-teachers/import', familyOnly, requireParent, upload.single('file'), async (req, res, next) => {
  try {
    const parsed = await readSkillSource(req);
    const subject = String(req.body?.subject || '').trim().slice(0, 20) || '其他';
    const stage = normalizeStage(req.body?.stage);
    const name = (String(req.body?.name || '').trim() || parsed.name).slice(0, 80);
    const prompt = parsed.prompt.slice(0, 30000);
    if (!prompt) return res.status(400).json({ error: 'empty_skill', message: 'Skill 内容为空' });
    const id = uid('ait_');
    const now = nowIso();
    db.prepare(
      `INSERT INTO ai_teacher_skills(id,subject,stage,name,profession,description,system_prompt,source,builtin_key,version,enabled,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,'imported','','1.0',1,?,?)`,
    ).run(id, subject, stage, name, String(req.body?.profession || '外部导入').slice(0, 60),
      parsed.description, prompt, now, now);
    logEvent({ actor: 'parent', type: 'ai_teacher.import', payload: { teacherId: id, name, subject, stage } });
    res.status(201).json(teacherView(db.prepare('SELECT * FROM ai_teacher_skills WHERE id=?').get(id)));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: 'import_failed', message: e.message });
    res.status(422).json({ error: 'import_failed', message: e.message || 'Skill 导入失败' });
  }
});

export default r;
