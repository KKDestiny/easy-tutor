import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, requireMode, requireParent } from '../auth.js';
import { GRADES } from '../subjects.js';

const r = Router();
r.use(auth);
// 家长门禁逐路由挂载：未命中的 /api 请求必须继续交给后面的孩子端路由，
// 不能在这里全局拦截，否则 /learners/:id/reading 等会变成 parent_only。
const parentGate = [requireMode('family'), requireParent];

const GENDERS = new Set(['男', '女']);
const PRESCHOOL_HEAD_ROLES = new Set(['主班教师', '班主任']);

function isPreschoolGrade(grade) {
  return GRADES.find((item) => item.key === grade)?.n === 0;
}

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

function parseSemester(input, learner) {
  const grade = cleanText(input?.grade, 20) || learner.grade;
  const term = cleanText(input?.term, 2) || learner.term || '上';
  if (!GRADES.some((item) => item.key === grade)) return { error: '请选择有效学期' };
  if (!['上', '下'].includes(term)) return { error: '学期取值不正确' };
  return { grade, term };
}

/** 上一个学期：下学期 → 上学期；上学期 → 上一个年级的下学期。 */
function previousSemester(grade, term) {
  const index = GRADES.findIndex((item) => item.key === grade);
  if (index < 0) return null;
  if (term === '下') return { grade, term: '上' };
  if (index === 0) return null;
  return { grade: GRADES[index - 1].key, term: '下' };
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
    grade: row.grade || '',
    term: row.term || '上',
    subject: row.subject,
    name: row.name,
    gender: row.gender || '',
    teachYears: Number(row.teach_years) || 0,
    isHeadTeacher: Boolean(row.is_head_teacher),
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
      isHeadTeacher: body.isHeadTeacher !== undefined
        ? Boolean(body.isHeadTeacher)
        : Boolean(current?.is_head_teacher),
      traits: pick('traits', 'traits', 1000),
      contact: pick('contact', 'contact', 120),
      comment: pick('comment', 'comment', 3000),
      advice: pick('advice', 'advice', 3000),
    },
  };
}

r.get('/learners/:id/school-teachers', ...parentGate, (req, res) => {
  const learner = learnerOr404(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const semester = parseSemester(req.query, learner);
  if (semester.error) return res.status(400).json({ error: 'bad_request', message: semester.error });
  const rows = db.prepare(
    `SELECT * FROM learner_school_teachers
      WHERE learner_id=? AND grade=? AND term=?
      ORDER BY is_head_teacher DESC, created_at ASC`,
  ).all(learner.id, semester.grade, semester.term);
  const previous = previousSemester(semester.grade, semester.term);
  const previousCount = previous
    ? Number(db.prepare(
      'SELECT COUNT(*) AS c FROM learner_school_teachers WHERE learner_id=? AND grade=? AND term=?',
    ).get(learner.id, previous.grade, previous.term)?.c) || 0
    : 0;
  res.json({
    items: rows.map(teacherView),
    semester,
    previous: previous ? { ...previous, count: previousCount } : null,
  });
});

r.post('/learners/:id/school-teachers', ...parentGate, (req, res) => {
  const learner = learnerOr404(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const semester = parseSemester(req.body, learner);
  if (semester.error) return res.status(400).json({ error: 'bad_request', message: semester.error });
  const parsed = parseTeacher(req.body || {});
  if (parsed.error) return res.status(400).json({ error: 'bad_request', message: parsed.error });
  const id = uid('st_');
  const now = nowIso();
  const v = parsed.values;
  if (isPreschoolGrade(semester.grade)) v.isHeadTeacher = PRESCHOOL_HEAD_ROLES.has(v.subject);
  db.exec('BEGIN');
  try {
    if (v.isHeadTeacher) {
      db.prepare(
        'UPDATE learner_school_teachers SET is_head_teacher=0 WHERE learner_id=? AND grade=? AND term=?',
      ).run(learner.id, semester.grade, semester.term);
    }
    db.prepare(
      `INSERT INTO learner_school_teachers(
         id,learner_id,grade,term,subject,name,gender,teach_years,is_head_teacher,
         traits,contact,comment,advice,created_at,updated_at
       ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id, learner.id, semester.grade, semester.term, v.subject, v.name, v.gender, v.teachYears,
      v.isHeadTeacher ? 1 : 0, v.traits, v.contact, v.comment, v.advice, now, now,
    );
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  logEvent({
    learnerId: learner.id,
    actor: 'parent',
    type: 'learner.school_teacher.create',
    payload: { teacherId: id, grade: semester.grade, term: semester.term, subject: v.subject, name: v.name },
  });
  res.status(201).json(teacherView(teacherOr404(id)));
});

r.patch('/school-teachers/:id', ...parentGate, (req, res) => {
  const current = teacherOr404(req.params.id);
  if (!current) return res.status(404).json({ error: 'not_found' });
  const parsed = parseTeacher(req.body || {}, current);
  if (parsed.error) return res.status(400).json({ error: 'bad_request', message: parsed.error });
  const v = parsed.values;
  if (isPreschoolGrade(current.grade)) v.isHeadTeacher = PRESCHOOL_HEAD_ROLES.has(v.subject);
  db.exec('BEGIN');
  try {
    if (v.isHeadTeacher) {
      db.prepare(
        'UPDATE learner_school_teachers SET is_head_teacher=0 WHERE learner_id=? AND grade=? AND term=? AND id<>?',
      ).run(current.learner_id, current.grade, current.term, current.id);
    }
    db.prepare(
      `UPDATE learner_school_teachers
          SET subject=?, name=?, gender=?, teach_years=?, is_head_teacher=?,
              traits=?, contact=?, comment=?, advice=?, updated_at=?
        WHERE id=?`,
    ).run(
      v.subject, v.name, v.gender, v.teachYears, v.isHeadTeacher ? 1 : 0,
      v.traits, v.contact, v.comment, v.advice, nowIso(), current.id,
    );
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  logEvent({
    learnerId: current.learner_id,
    actor: 'parent',
    type: 'learner.school_teacher.update',
    payload: {
      teacherId: current.id, grade: current.grade, term: current.term,
      subject: v.subject, name: v.name, isHeadTeacher: v.isHeadTeacher,
    },
  });
  res.json(teacherView(teacherOr404(current.id)));
});

r.delete('/school-teachers/:id', ...parentGate, (req, res) => {
  const current = teacherOr404(req.params.id);
  if (!current) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM learner_school_teacher_notes WHERE teacher_id=?').run(current.id);
  db.prepare('DELETE FROM learner_school_teachers WHERE id=?').run(current.id);
  logEvent({
    learnerId: current.learner_id,
    actor: 'parent',
    type: 'learner.school_teacher.delete',
    payload: {
      teacherId: current.id, grade: current.grade, term: current.term,
      subject: current.subject, name: current.name,
    },
  });
  res.json({ ok: true });
});

/** 把上一学期的老师复制到当前学期；只复制资料，不复制沟通记录。 */
r.post('/learners/:id/school-teachers/import', ...parentGate, (req, res) => {
  const learner = learnerOr404(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const semester = parseSemester(req.body, learner);
  if (semester.error) return res.status(400).json({ error: 'bad_request', message: semester.error });
  const previous = previousSemester(semester.grade, semester.term);
  if (!previous) {
    return res.status(400).json({ error: 'bad_request', message: '当前学期之前没有可导入的学期' });
  }
  const targetCount = Number(db.prepare(
    'SELECT COUNT(*) AS c FROM learner_school_teachers WHERE learner_id=? AND grade=? AND term=?',
  ).get(learner.id, semester.grade, semester.term)?.c) || 0;
  if (targetCount > 0) {
    return res.status(409).json({ error: 'not_empty', message: '当前学期已有科任老师，不能重复导入' });
  }
  const sourceRows = db.prepare(
    `SELECT * FROM learner_school_teachers
      WHERE learner_id=? AND grade=? AND term=?
      ORDER BY is_head_teacher DESC, created_at ASC`,
  ).all(learner.id, previous.grade, previous.term);
  const now = nowIso();
  const insert = db.prepare(
    `INSERT INTO learner_school_teachers(
       id,learner_id,grade,term,subject,name,gender,teach_years,is_head_teacher,
       traits,contact,comment,advice,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  let imported = 0;
  let headCopied = false;
  db.exec('BEGIN');
  try {
    for (const row of sourceRows) {
      const isHead = row.is_head_teacher && !headCopied ? 1 : 0;
      if (isHead) headCopied = true;
      insert.run(
        uid('st_'), learner.id, semester.grade, semester.term, row.subject, row.name, row.gender,
        row.teach_years, isHead, row.traits, row.contact, '', '', now, now,
      );
      imported += 1;
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  logEvent({
    learnerId: learner.id,
    actor: 'parent',
    type: 'learner.school_teacher.import',
    payload: { grade: semester.grade, term: semester.term, fromGrade: previous.grade, fromTerm: previous.term, imported },
  });
  res.status(201).json({ imported, source: previous, target: semester });
});

r.post('/school-teachers/:id/notes', ...parentGate, (req, res) => {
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

r.patch('/school-teacher-notes/:id', ...parentGate, (req, res) => {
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

r.delete('/school-teacher-notes/:id', ...parentGate, (req, res) => {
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
