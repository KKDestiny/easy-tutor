import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, requireMode, requireParent } from '../auth.js';

const r = Router();
r.use(auth);
r.use(requireMode('family'));
r.use(requireParent);

const GENDERS = new Set(['男', '女']);

function cleanText(value, max = 2000) {
  return String(value ?? '').trim().slice(0, max);
}

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 空字符串视为未填；非 YYYY-MM-DD 返回 null 表示格式错误。 */
function cleanDate(value) {
  const date = cleanText(value, 10);
  if (!date) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

function learnerOr404(id) {
  return db.prepare('SELECT * FROM learners WHERE id=?').get(String(id || '')) || null;
}

function teacherOr404(id) {
  return db.prepare('SELECT * FROM learner_school_teachers WHERE id=?').get(String(id || '')) || null;
}

function notesFor(teacherId) {
  return db.prepare(
    `SELECT * FROM learner_school_teacher_notes
      WHERE teacher_id=?
      ORDER BY CASE WHEN happened_at='' THEN 1 ELSE 0 END, happened_at DESC, created_at DESC`,
  ).all(teacherId);
}

function noteView(row) {
  return {
    id: row.id,
    teacherId: row.teacher_id,
    learnerId: row.learner_id,
    happenedAt: row.happened_at || '',
    channel: row.channel || '',
    content: row.content,
    createdAt: row.created_at,
  };
}

function teacherView(row) {
  return {
    id: row.id,
    learnerId: row.learner_id,
    subject: row.subject,
    name: row.name,
    gender: row.gender || '',
    teachYears: Number(row.teach_years) || 0,
    traits: row.traits || '',
    contact: row.contact || '',
    comment: row.comment || '',
    advice: row.advice || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    notes: notesFor(row.id).map(noteView),
  };
}

function parseTeacher(body = {}, current = null) {
  const subject = body.subject !== undefined ? cleanText(body.subject, 40) : (current?.subject || '');
  if (!subject) return { error: '请填写学科' };
  const name = body.name !== undefined ? cleanText(body.name, 40) : (current?.name || '');
  if (!name) return { error: '请填写老师姓名' };
  const gender = body.gender !== undefined ? cleanText(body.gender, 4) : (current?.gender || '');
  if (gender && !GENDERS.has(gender)) return { error: '性别取值不正确' };
  let teachYears = Number(current?.teach_years) || 0;
  if (body.teachYears !== undefined) {
    const value = Number(body.teachYears);
    if (!Number.isFinite(value) || value < 0 || value > 60) return { error: '任教年限应为 0 至 60 年' };
    teachYears = Math.round(value);
  }
  const pick = (key, fallback, max) => (
    body[key] !== undefined ? cleanText(body[key], max) : (current?.[fallback] || '')
  );
  return {
    values: {
      subject,
      name,
      gender,
      teachYears,
      traits: pick('traits', 'traits', 1000),
      contact: pick('contact', 'contact', 120),
      comment: pick('comment', 'comment', 3000),
      advice: pick('advice', 'advice', 3000),
    },
  };
}

r.get('/learners/:id/school-teachers', (req, res) => {
  if (!learnerOr404(req.params.id)) return res.status(404).json({ error: 'not_found' });
  const rows = db.prepare(
    'SELECT * FROM learner_school_teachers WHERE learner_id=? ORDER BY created_at ASC',
  ).all(req.params.id);
  res.json({ items: rows.map(teacherView) });
});

r.post('/learners/:id/school-teachers', (req, res) => {
  if (!learnerOr404(req.params.id)) return res.status(404).json({ error: 'not_found' });
  const parsed = parseTeacher(req.body || {});
  if (parsed.error) return res.status(400).json({ error: 'bad_request', message: parsed.error });
  const id = uid('st_');
  const now = nowIso();
  const v = parsed.values;
  db.prepare(
    `INSERT INTO learner_school_teachers(
       id,learner_id,subject,name,gender,teach_years,traits,contact,comment,advice,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, req.params.id, v.subject, v.name, v.gender, v.teachYears,
    v.traits, v.contact, v.comment, v.advice, now, now,
  );
  logEvent({
    learnerId: req.params.id,
    actor: 'parent',
    type: 'learner.school_teacher.create',
    payload: { teacherId: id, subject: v.subject, name: v.name },
  });
  res.status(201).json(teacherView(teacherOr404(id)));
});

r.patch('/school-teachers/:id', (req, res) => {
  const current = teacherOr404(req.params.id);
  if (!current) return res.status(404).json({ error: 'not_found' });
  const parsed = parseTeacher(req.body || {}, current);
  if (parsed.error) return res.status(400).json({ error: 'bad_request', message: parsed.error });
  const v = parsed.values;
  db.prepare(
    `UPDATE learner_school_teachers
        SET subject=?, name=?, gender=?, teach_years=?, traits=?, contact=?, comment=?, advice=?, updated_at=?
      WHERE id=?`,
  ).run(
    v.subject, v.name, v.gender, v.teachYears, v.traits, v.contact, v.comment, v.advice,
    nowIso(), current.id,
  );
  logEvent({
    learnerId: current.learner_id,
    actor: 'parent',
    type: 'learner.school_teacher.update',
    payload: { teacherId: current.id, subject: v.subject, name: v.name },
  });
  res.json(teacherView(teacherOr404(current.id)));
});

r.delete('/school-teachers/:id', (req, res) => {
  const current = teacherOr404(req.params.id);
  if (!current) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM learner_school_teacher_notes WHERE teacher_id=?').run(current.id);
  db.prepare('DELETE FROM learner_school_teachers WHERE id=?').run(current.id);
  logEvent({
    learnerId: current.learner_id,
    actor: 'parent',
    type: 'learner.school_teacher.delete',
    payload: { teacherId: current.id, subject: current.subject, name: current.name },
  });
  res.json({ ok: true });
});

r.post('/school-teachers/:id/notes', (req, res) => {
  const teacher = teacherOr404(req.params.id);
  if (!teacher) return res.status(404).json({ error: 'not_found' });
  const content = cleanText(req.body?.content, 4000);
  if (!content) return res.status(400).json({ error: 'bad_request', message: '请填写沟通内容' });
  const happenedAt = req.body?.happenedAt === undefined
    ? todayLocal()
    : cleanDate(req.body.happenedAt);
  if (happenedAt === null) return res.status(400).json({ error: 'bad_request', message: '日期格式应为 YYYY-MM-DD' });
  const channel = cleanText(req.body?.channel, 20);
  const id = uid('stn_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO learner_school_teacher_notes(id,teacher_id,learner_id,happened_at,channel,content,created_at)
     VALUES(?,?,?,?,?,?,?)`,
  ).run(id, teacher.id, teacher.learner_id, happenedAt, channel, content, now);
  logEvent({
    learnerId: teacher.learner_id,
    actor: 'parent',
    type: 'learner.school_teacher.note.create',
    payload: { teacherId: teacher.id, noteId: id, channel },
  });
  res.status(201).json(noteView(db.prepare('SELECT * FROM learner_school_teacher_notes WHERE id=?').get(id)));
});

r.patch('/school-teacher-notes/:id', (req, res) => {
  const current = db.prepare('SELECT * FROM learner_school_teacher_notes WHERE id=?').get(String(req.params.id || ''));
  if (!current) return res.status(404).json({ error: 'not_found' });
  const content = req.body?.content !== undefined ? cleanText(req.body.content, 4000) : current.content;
  if (!content) return res.status(400).json({ error: 'bad_request', message: '请填写沟通内容' });
  let happenedAt = current.happened_at || '';
  if (req.body?.happenedAt !== undefined) {
    happenedAt = cleanDate(req.body.happenedAt);
    if (happenedAt === null) return res.status(400).json({ error: 'bad_request', message: '日期格式应为 YYYY-MM-DD' });
  }
  const channel = req.body?.channel !== undefined ? cleanText(req.body.channel, 20) : (current.channel || '');
  db.prepare(
    'UPDATE learner_school_teacher_notes SET happened_at=?, channel=?, content=? WHERE id=?',
  ).run(happenedAt, channel, content, current.id);
  logEvent({
    learnerId: current.learner_id,
    actor: 'parent',
    type: 'learner.school_teacher.note.update',
    payload: { teacherId: current.teacher_id, noteId: current.id, channel },
  });
  res.json(noteView(db.prepare('SELECT * FROM learner_school_teacher_notes WHERE id=?').get(current.id)));
});

r.delete('/school-teacher-notes/:id', (req, res) => {
  const current = db.prepare('SELECT * FROM learner_school_teacher_notes WHERE id=?').get(String(req.params.id || ''));
  if (!current) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM learner_school_teacher_notes WHERE id=?').run(current.id);
  logEvent({
    learnerId: current.learner_id,
    actor: 'parent',
    type: 'learner.school_teacher.note.delete',
    payload: { teacherId: current.teacher_id, noteId: current.id },
  });
  res.json({ ok: true });
});

export default r;
