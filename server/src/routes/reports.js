import { Router } from 'express';
import { db } from '../db.js';
import { auth, canAccessLearner } from '../auth.js';
import { enabledSubjects, editionFor, textbookVisibleTo } from '../subjects.js';

const r = Router();
r.use(auth);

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

r.get('/learners/:id/report', (req, res) => {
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

export default r;
