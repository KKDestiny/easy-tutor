import { Router } from 'express';
import { db } from '../db.js';
import { auth, canAccessLearner, requireMode, requireParent } from '../auth.js';
import { visibleToAdmin } from '../school.js';
import { enabledSubjects, textbookVisibleTo } from '../subjects.js';

const r = Router();
r.use(auth);

// 教学报告按孩子出具，属于家庭模式功能；逐路由门禁（路由器挂在 /api 下）。
const familyOnly = [requireMode('family')];

function rangeOf(period) {
  const now = new Date();
  const start = new Date(now);
  if (period === 'day') {
    start.setHours(0, 0, 0, 0);
  } else if (period === 'week') {
    const day = (start.getDay() + 6) % 7; // 周一为一周开始
    start.setDate(start.getDate() - day);
    start.setHours(0, 0, 0, 0);
  } else if (period === 'month') {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
  } else {
    start.setDate(start.getDate() - 180);
    start.setHours(0, 0, 0, 0);
  }
  return { since: start.toISOString(), until: now.toISOString(), label: period };
}

r.get('/learners/:id/report', familyOnly, (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const period = ['day', 'week', 'month', 'term'].includes(String(req.query.period))
    ? String(req.query.period) : 'week';
  const { since, until, label } = rangeOf(period);
  const id = req.params.id;

  const checkins = db.prepare(
    "SELECT COUNT(*) AS c FROM events WHERE learner_id=? AND type='lesson.checkin' AND created_at>=? AND created_at<=?",
  ).get(id, since, until).c;
  const reading = db.prepare(
    "SELECT COUNT(*) AS c FROM events WHERE learner_id=? AND type='reading.chapter' AND created_at>=? AND created_at<=?",
  ).get(id, since, until).c;
  const asks = db.prepare(
    'SELECT COUNT(*) AS c FROM qa WHERE learner_id=? AND created_at>=? AND created_at<=?',
  ).get(id, since, until).c;
  const att = db.prepare(
    `SELECT COUNT(*) AS total, COALESCE(SUM(correct),0) AS right
       FROM attempts WHERE learner_id=? AND created_at>=? AND created_at<=?`,
  ).get(id, since, until);
  const wrongNew = db.prepare(
    `SELECT COUNT(DISTINCT question_id) AS c FROM attempts
      WHERE learner_id=? AND correct=0 AND created_at>=? AND created_at<=?`,
  ).get(id, since, until).c;
  const mistakesOpen = db.prepare(
    'SELECT COUNT(*) AS c FROM questions WHERE learner_id=? AND lapses>0',
  ).get(id).c;
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(id);
  const enabled = new Set(enabledSubjects(learner));
  const books = db.prepare('SELECT * FROM textbooks WHERE grade=?').all(learner.grade)
    .filter((t) => enabled.has(t.subject) && textbookVisibleTo(t, learner))
    .sort((a, b) => a.subject.localeCompare(b.subject))
    .map((t) => ({
      subject: t.subject,
      title: t.title,
      term: t.term,
      total_lessons: t.total_lessons,
      done_lessons: db.prepare(
        'SELECT COUNT(*) AS c FROM progress WHERE learner_id=? AND lesson_id IN (SELECT id FROM lessons WHERE textbook_id=?)',
      ).get(id, t.id).c,
    }));

  const total = Number(att.total) || 0;
  const right = Number(att.right) || 0;
  const accuracy = total ? Math.round((right / total) * 100) : null;
  const summary = [
    checkins ? `本周期完成 ${checkins} 节课` : '本周期还没有完成课本课时',
    total ? `练习 ${total} 题、正确率 ${accuracy}%` : '本周期没有练习记录',
    wrongNew ? `新增 ${wrongNew} 道错题` : '没有新增错题',
    reading ? `读完 ${reading} 章课外书` : '本周期没有阅读记录',
    asks ? `向老师提问 ${asks} 次` : '',
  ].filter(Boolean).join(';') + '。';

  res.json({
    learnerId: id, period: label, since, until,
    metrics: {
      lessonsDone: checkins, practiceTotal: total, practiceCorrect: right,
      accuracy, wrongNew, mistakesOpen, readingChapters: reading, questionsAsked: asks,
    },
    books,
    summary,
    note: '统计来自本机记录,供家长参考,不构成正式测评。',
  });
});


/* ---------- 班级教学报告 ---------- */
r.get('/learner-groups/:id/report', familyOnly, requireParent, (req, res) => {
  const group = db.prepare('SELECT * FROM learner_groups WHERE id=?').get(req.params.id);
  if (!visibleToAdmin(group)) {
    return res.status(404).json({ error: 'not_found', message: '班级不存在' });
  }
  const period = ['day', 'week', 'month', 'term'].includes(String(req.query.period))
    ? String(req.query.period) : 'week';
  const { since, until, label } = rangeOf(period);
  const learners = db.prepare('SELECT * FROM learners WHERE group_id=? ORDER BY name').all(group.id);

  const checkinStmt = db.prepare(
    "SELECT COUNT(*) AS c FROM events WHERE learner_id=? AND type='lesson.checkin' AND created_at>=? AND created_at<=?",
  );
  const readingStmt = db.prepare(
    "SELECT COUNT(*) AS c FROM events WHERE learner_id=? AND type='reading.chapter' AND created_at>=? AND created_at<=?",
  );
  const askStmt = db.prepare(
    'SELECT COUNT(*) AS c FROM qa WHERE learner_id=? AND created_at>=? AND created_at<=?',
  );
  const attemptStmt = db.prepare(
    `SELECT COUNT(*) AS total, COALESCE(SUM(correct),0) AS right
       FROM attempts WHERE learner_id=? AND created_at>=? AND created_at<=?`,
  );
  const wrongStmt = db.prepare(
    `SELECT COUNT(DISTINCT question_id) AS c FROM attempts
      WHERE learner_id=? AND correct=0 AND created_at>=? AND created_at<=?`,
  );
  const openStmt = db.prepare(
    'SELECT COUNT(*) AS c FROM questions WHERE learner_id=? AND lapses>0',
  );

  const students = learners.map((learner) => {
    const checkins = Number(checkinStmt.get(learner.id, since, until)?.c) || 0;
    const reading = Number(readingStmt.get(learner.id, since, until)?.c) || 0;
    const asks = Number(askStmt.get(learner.id, since, until)?.c) || 0;
    const att = attemptStmt.get(learner.id, since, until) || {};
    const total = Number(att.total) || 0;
    const right = Number(att.right) || 0;
    const wrongNew = Number(wrongStmt.get(learner.id, since, until)?.c) || 0;
    const mistakesOpen = Number(openStmt.get(learner.id)?.c) || 0;
    return {
      id: learner.id,
      name: learner.name,
      initial: learner.initial,
      disabled: Boolean(learner.disabled),
      lessonsDone: checkins,
      practiceTotal: total,
      practiceCorrect: right,
      accuracy: total ? Math.round((right / total) * 100) : null,
      wrongNew,
      mistakesOpen,
      readingChapters: reading,
      questionsAsked: asks,
    };
  });

  const metrics = students.reduce((acc, student) => ({
    lessonsDone: acc.lessonsDone + student.lessonsDone,
    practiceTotal: acc.practiceTotal + student.practiceTotal,
    practiceCorrect: acc.practiceCorrect + student.practiceCorrect,
    wrongNew: acc.wrongNew + student.wrongNew,
    mistakesOpen: acc.mistakesOpen + student.mistakesOpen,
    readingChapters: acc.readingChapters + student.readingChapters,
    questionsAsked: acc.questionsAsked + student.questionsAsked,
  }), {
    lessonsDone: 0, practiceTotal: 0, practiceCorrect: 0,
    wrongNew: 0, mistakesOpen: 0, readingChapters: 0, questionsAsked: 0,
  });
  const accuracy = metrics.practiceTotal
    ? Math.round((metrics.practiceCorrect / metrics.practiceTotal) * 100)
    : null;
  const summary = [
    students.length ? `${students.length} 名学生` : '班级暂无学生',
    metrics.lessonsDone ? `本周期完成 ${metrics.lessonsDone} 节课` : '本周期还没有完成课本课时',
    metrics.practiceTotal ? `练习 ${metrics.practiceTotal} 题、正确率 ${accuracy}%` : '本周期没有练习记录',
    metrics.wrongNew ? `新增 ${metrics.wrongNew} 道错题` : '没有新增错题',
    metrics.readingChapters ? `读完 ${metrics.readingChapters} 章课外书` : '本周期没有阅读记录',
    metrics.questionsAsked ? `向老师提问 ${metrics.questionsAsked} 次` : '',
  ].filter(Boolean).join(';') + '。';

  res.json({
    groupId: group.id,
    groupName: group.name,
    groupGrade: group.grade || '',
    period: label,
    since,
    until,
    memberCount: students.length,
    metrics: { ...metrics, accuracy },
    students,
    summary,
    note: '班级统计来自本机学习记录，供家长和教师参考，不构成正式测评。',
  });
});

export default r;
