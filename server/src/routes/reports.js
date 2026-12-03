import { Router } from 'express';
import { db } from '../db.js';
import { auth, canAccessLearner, requireMode, requireParent } from '../auth.js';
import { visibleToAdmin } from '../school.js';
import { enabledSubjects, textbookVisibleTo } from '../subjects.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth);

// 统计报告按孩子出具，属于家庭模式功能；逐路由门禁（路由器挂在 /api 下）。
const familyOnly = [requireMode('family')];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const localDayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function dayStart(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

function dayEnd(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59, 999);
}

function mondayOf(dateStr) {
  const d = dayStart(dateStr);
  const offset = (d.getDay() + 6) % 7; // 周一为一周开始
  d.setDate(d.getDate() - offset);
  return localDayKey(d);
}

function addDays(dateStr, days) {
  const d = dayStart(dateStr);
  d.setDate(d.getDate() + days);
  return localDayKey(d);
}

function homeworkStats(learnerId, fromDate, toDate) {
  const row = db.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status='reviewed' THEN 1 ELSE 0 END),0) AS reviewed,
            COALESCE(SUM(CASE WHEN status='tutoring' THEN 1 ELSE 0 END),0) AS tutoring,
            AVG(CASE WHEN score IS NOT NULL THEN score END) AS avg_score,
            COALESCE(SUM(CASE WHEN score IS NOT NULL THEN score END),0) AS score_sum,
            COUNT(score) AS score_count
       FROM homework_assignments
      WHERE learner_id=? AND due_date<=? AND due_end>=?`,
  ).get(learnerId, toDate, fromDate);
  const asked = db.prepare(
    `SELECT COUNT(*) AS c FROM qa WHERE learner_id=? AND kind='homework'
       AND date(created_at,'localtime')>=? AND date(created_at,'localtime')<=?`,
  ).get(learnerId, fromDate, toDate).c;
  const total = Number(row.total) || 0;
  const reviewed = Number(row.reviewed) || 0;
  return {
    total,
    reviewed,
    tutoring: Number(row.tutoring) || 0,
    avgScore: row.avg_score == null ? null : Math.round(Number(row.avg_score)),
    completionRate: total ? Math.round((reviewed / total) * 100) : null,
    tutorQuestions: Number(asked) || 0,
    scoreSum: Number(row.score_sum) || 0,
    scoreCount: Number(row.score_count) || 0,
  };
}

function termRowOf(dateStr) {
  if (dateStr) {
    return db.prepare('SELECT * FROM terms WHERE start_date<=? AND end_date>=? ORDER BY start_date DESC LIMIT 1').get(dateStr, dateStr)
      || db.prepare('SELECT * FROM terms ORDER BY created_at DESC LIMIT 1').get();
  }
  return db.prepare('SELECT * FROM terms WHERE is_current=1 ORDER BY created_at DESC LIMIT 1').get()
    || db.prepare('SELECT * FROM terms ORDER BY created_at DESC LIMIT 1').get();
}

/**
 * 报告时间范围解析：
 *   按天/周/月   以 date（YYYY-MM-DD）为锚点，缺省为今天；
 *   按学期       取包含 date 的学期（缺省为当前学期），学期未设日期时退回近 180 天；
 *   自定义范围   from/to（YYYY-MM-DD）都必填且 from<=to。
 */
function resolveRange(query = {}) {
  const period = ['day', 'week', 'month', 'term', 'range'].includes(String(query.period))
    ? String(query.period) : 'week';
  const date = DATE_RE.test(String(query.date || '')) ? String(query.date) : localDayKey();
  const from = DATE_RE.test(String(query.from || '')) ? String(query.from) : '';
  const to = DATE_RE.test(String(query.to || '')) ? String(query.to) : '';

  if (period === 'range') {
    if (!from || !to || from > to) {
      throw Object.assign(new Error('请选择有效的开始与结束日期'), { status: 400, error: 'bad_range' });
    }
    return { period, since: dayStart(from).toISOString(), until: dayEnd(to).toISOString(),
      rangeLabel: `${from} ~ ${to}` };
  }

  if (period === 'day') {
    return { period, since: dayStart(date).toISOString(), until: dayEnd(date).toISOString(), rangeLabel: date };
  }

  if (period === 'week') {
    const begin = mondayOf(date);
    const end = addDays(begin, 6);
    return { period, since: dayStart(begin).toISOString(), until: dayEnd(end).toISOString(),
      rangeLabel: `${begin} ~ ${end}` };
  }

  if (period === 'month') {
    const [y, m] = date.split('-').map(Number);
    const first = new Date(y, m - 1, 1);
    const last = new Date(y, m, 0);
    const key = (d) => localDayKey(d);
    return { period, since: first.toISOString(), until: dayEnd(key(last)).toISOString(),
      rangeLabel: `${date.slice(0, 7)}` };
  }

  // 学期：优先取包含锚点的学期；未配置日期时退回近 180 天
  const row = termRowOf(date);
  if (row?.start_date && row?.end_date) {
    return { period, since: dayStart(row.start_date).toISOString(), until: dayEnd(row.end_date).toISOString(),
      rangeLabel: row.name || `${row.start_date} ~ ${row.end_date}` };
  }
  const begin = addDays(date, -179);
  return { period, since: dayStart(begin).toISOString(), until: dayEnd(date).toISOString(),
    rangeLabel: `近 180 天` };
}

r.get('/learners/:id/report', familyOnly, (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  let range;
  try { range = resolveRange(req.query); }
  catch (e) { return res.status(e.status || 400).json({ error: e.error || 'bad_request', message: e.message }); }
  const { since, until, rangeLabel } = range;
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
  const usageRows = db.prepare(
    `SELECT category, COALESCE(SUM(seconds),0) AS seconds FROM learner_usage_daily
      WHERE learner_id=? AND date>=? AND date<=? GROUP BY category`,
  ).all(id, since.slice(0, 10), until.slice(0, 10));
  const usageSeconds = Object.fromEntries(usageRows.map((row) => [row.category, Number(row.seconds) || 0]));
  const usage = {
    ai: usageSeconds.ai || 0,
    video: usageSeconds.video || 0,
    audio: usageSeconds.audio || 0,
    reading: usageSeconds.reading || 0,
    totalSeconds: ['ai', 'video', 'audio', 'reading'].reduce((sum, key) => sum + (usageSeconds[key] || 0), 0),
  };
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(id);
  const enabled = new Set(enabledSubjects(learner));
  const books = db.prepare('SELECT * FROM textbooks WHERE grade=? AND archived=0').all(learner.grade)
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
  const homework = homeworkStats(id, since.slice(0, 10), until.slice(0, 10));
  const summary = [
    checkins ? `本周期完成 ${checkins} 节课` : '本周期还没有完成课本课时',
    total ? `练习 ${total} 题、正确率 ${accuracy}%` : '本周期没有练习记录',
    wrongNew ? `新增 ${wrongNew} 道错题` : '没有新增错题',
    reading ? `读完 ${reading} 章课外书` : '本周期没有阅读记录',
    asks ? `向老师提问 ${asks} 次` : '',
    homework.total ? `作业 ${homework.total} 份，已批改 ${homework.reviewed} 份${homework.avgScore == null ? '' : `，平均 ${homework.avgScore} 分`}` : '本周期没有作业记录',
  ].filter(Boolean).join(';') + '。';

  res.json({
    learnerId: id, period: range.period, rangeLabel, since, until,
    metrics: {
      lessonsDone: checkins, practiceTotal: total, practiceCorrect: right,
      accuracy, wrongNew, mistakesOpen, readingChapters: reading, questionsAsked: asks,
      homeworkTotal: homework.total, homeworkReviewed: homework.reviewed,
      homeworkCompletionRate: homework.completionRate, homeworkAvgScore: homework.avgScore,
      homeworkTutoring: homework.tutoring, homeworkTutorQuestions: homework.tutorQuestions,
    },
    homework,
    books,
    usage,
    summary,
    note: '统计来自本机记录,供家长参考,不构成正式测评。',
  });
});


/* ---------- 班级统计报告 ---------- */
r.get('/learner-groups/:id/report', familyOnly, requireParent, (req, res) => {
  const group = db.prepare('SELECT * FROM learner_groups WHERE id=?').get(req.params.id);
  if (!visibleToAdmin(group, tenantOf(req))) {
    return res.status(404).json({ error: 'not_found', message: '班级不存在' });
  }
  let range;
  try { range = resolveRange(req.query); }
  catch (e) { return res.status(e.status || 400).json({ error: e.error || 'bad_request', message: e.message }); }
  const { since, until, rangeLabel } = range;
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
    const homework = homeworkStats(learner.id, since.slice(0, 10), until.slice(0, 10));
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
      homeworkTotal: homework.total,
      homeworkReviewed: homework.reviewed,
      homeworkAvgScore: homework.avgScore,
      homeworkTutoring: homework.tutoring,
      homeworkTutorQuestions: homework.tutorQuestions,
      homeworkScoreSum: homework.scoreSum,
      homeworkScoreCount: homework.scoreCount,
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
    homeworkTotal: acc.homeworkTotal + student.homeworkTotal,
    homeworkReviewed: acc.homeworkReviewed + student.homeworkReviewed,
    homeworkTutoring: acc.homeworkTutoring + student.homeworkTutoring,
    homeworkTutorQuestions: acc.homeworkTutorQuestions + student.homeworkTutorQuestions,
    homeworkScoreSum: acc.homeworkScoreSum + student.homeworkScoreSum,
    homeworkScoreCount: acc.homeworkScoreCount + student.homeworkScoreCount,
  }), {
    lessonsDone: 0, practiceTotal: 0, practiceCorrect: 0,
    wrongNew: 0, mistakesOpen: 0, readingChapters: 0, questionsAsked: 0,
    homeworkTotal: 0, homeworkReviewed: 0, homeworkTutoring: 0, homeworkTutorQuestions: 0, homeworkScoreSum: 0, homeworkScoreCount: 0,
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
    metrics.homeworkTotal ? `作业 ${metrics.homeworkTotal} 份，已批改 ${metrics.homeworkReviewed} 份` : '',
  ].filter(Boolean).join(';') + '。';

  res.json({
    groupId: group.id,
    groupName: group.name,
    groupGrade: group.grade || '',
    period: range.period,
    rangeLabel,
    since,
    until,
    memberCount: students.length,
    metrics: {
      ...metrics,
      accuracy,
      homeworkAvgScore: metrics.homeworkScoreCount
        ? Math.round(metrics.homeworkScoreSum / metrics.homeworkScoreCount) : null,
      homeworkCompletionRate: metrics.homeworkTotal
        ? Math.round((metrics.homeworkReviewed / metrics.homeworkTotal) * 100) : null,
    },
    students,
    summary,
    note: '班级统计来自本机学习记录，供家长和教师参考，不构成正式测评。',
  });
});

export default r;
