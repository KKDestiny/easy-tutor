import { db } from './db.js';
import { currentTerm } from './school.js';

function windowOf(term = currentTerm()) {
  return {
    from: term.start_date ? `${term.start_date}T00:00:00.000Z` : '1970-01-01T00:00:00.000Z',
    to: term.end_date ? `${term.end_date}T23:59:59.999Z` : '9999-12-31T23:59:59.999Z',
  };
}

export function metricsForLearner(learnerId, term = currentTerm()) {
  const { from, to } = windowOf(term);
  const one = (sql, ...args) => db.prepare(sql).get(learnerId, from, to, ...args) || {};
  const checkins = Number(one(
    "SELECT COUNT(*) AS c FROM events WHERE learner_id=? AND type='lesson.checkin' AND created_at BETWEEN ? AND ?",
  ).c) || 0;
  const reading = Number(one(
    "SELECT COUNT(*) AS c FROM events WHERE learner_id=? AND type='reading.chapter' AND created_at BETWEEN ? AND ?",
  ).c) || 0;
  const asks = Number(one(
    'SELECT COUNT(*) AS c FROM qa WHERE learner_id=? AND created_at BETWEEN ? AND ?',
  ).c) || 0;
  const attempts = one(
    'SELECT COUNT(*) AS total, COALESCE(SUM(correct),0) AS right FROM attempts WHERE learner_id=? AND created_at BETWEEN ? AND ?',
  );
  const total = Number(attempts.total) || 0;
  const right = Number(attempts.right) || 0;
  const wrongNew = Number(one(
    'SELECT COUNT(DISTINCT question_id) AS c FROM attempts WHERE learner_id=? AND correct=0 AND created_at BETWEEN ? AND ?',
  ).c) || 0;
  const mistakesOpen = Number(db.prepare(
    'SELECT COUNT(*) AS c FROM questions WHERE learner_id=? AND lapses>0',
  ).get(learnerId)?.c) || 0;
  const last = db.prepare(
    `SELECT MAX(t) AS lastAt FROM (
       SELECT MAX(created_at) AS t FROM events WHERE learner_id=?
         AND type IN ('lesson.checkin','reading.chapter','special.complete')
       UNION ALL SELECT MAX(created_at) FROM qa WHERE learner_id=?
       UNION ALL SELECT MAX(created_at) FROM attempts WHERE learner_id=?
     )`,
  ).get(learnerId, learnerId, learnerId);
  const lastAt = last?.lastAt || '';
  const daysSince = lastAt ? Math.floor((Date.now() - new Date(lastAt).getTime()) / 86400000) : null;
  return {
    lessonsDone: checkins,
    readingChapters: reading,
    questionsAsked: asks,
    practiceTotal: total,
    practiceCorrect: right,
    accuracy: total ? Math.round((right / total) * 100) : null,
    wrongNew,
    mistakesOpen,
    lastAt,
    daysSince,
  };
}

export function flagsFor(metrics) {
  const flags = [];
  if (!metrics.lastAt) flags.push({ key: 'not_started', label: '还没有学习记录', tone: 'warn' });
  else if (metrics.daysSince != null && metrics.daysSince >= 7) flags.push({ key: 'inactive', label: `已 ${metrics.daysSince} 天无学习记录`, tone: 'warn' });
  if (metrics.practiceTotal >= 5 && metrics.accuracy != null && metrics.accuracy < 60) {
    flags.push({ key: 'practice_low', label: `练习正确率 ${metrics.accuracy}%`, tone: 'mark' });
  }
  if (metrics.mistakesOpen >= 5) flags.push({ key: 'mistakes', label: `${metrics.mistakesOpen} 道错题待消化`, tone: 'mark' });
  if (metrics.daysSince != null && metrics.daysSince >= 3 && metrics.daysSince < 7) {
    flags.push({ key: 'watch', label: '近 3 天没有新记录', tone: 'warn' });
  }
  return flags;
}

export function classStudents(groupId, term = currentTerm()) {
  return db.prepare('SELECT * FROM learners WHERE group_id=? ORDER BY name').all(groupId).map((l) => {
    const metrics = metricsForLearner(l.id, term);
    return {
      id: l.id,
      name: l.name,
      initial: l.initial,
      avatar: l.avatar || '',
      grade: l.grade,
      term: l.term,
      disabled: Boolean(l.disabled),
      ...metrics,
      flags: flagsFor(metrics),
    };
  });
}

export function classAnalytics(groupId, term = currentTerm()) {
  const students = classStudents(groupId, term);
  const totals = students.reduce((acc, s) => ({
    lessonsDone: acc.lessonsDone + s.lessonsDone,
    practiceTotal: acc.practiceTotal + s.practiceTotal,
    practiceCorrect: acc.practiceCorrect + s.practiceCorrect,
    wrongNew: acc.wrongNew + s.wrongNew,
    mistakesOpen: acc.mistakesOpen + s.mistakesOpen,
    readingChapters: acc.readingChapters + s.readingChapters,
    questionsAsked: acc.questionsAsked + s.questionsAsked,
  }), {
    lessonsDone: 0, practiceTotal: 0, practiceCorrect: 0,
    wrongNew: 0, mistakesOpen: 0, readingChapters: 0, questionsAsked: 0,
  });
  return {
    students,
    metrics: {
      ...totals,
      accuracy: totals.practiceTotal ? Math.round((totals.practiceCorrect / totals.practiceTotal) * 100) : null,
    },
    needsAttention: students.filter((s) => s.flags.length > 0).slice(0, 12),
  };
}

export function studentTimeline(learnerId, limit = 60, { guardianOnly = false } = {}) {
  const items = [];
  const events = db.prepare(
    "SELECT type, payload, created_at AS createdAt FROM events WHERE learner_id=? AND type IN ('lesson.checkin','reading.chapter') ORDER BY created_at DESC LIMIT ?",
  ).all(learnerId, limit);
  for (const e of events) {
    let payload = {};
    try { payload = JSON.parse(e.payload || '{}'); } catch { payload = {}; }
    items.push({
      type: e.type === 'lesson.checkin' ? 'lesson' : 'reading',
      title: e.type === 'lesson.checkin' ? '完成课时' : '阅读章节',
      detail: payload.lessonId || payload.bookId || '',
      at: e.createdAt,
    });
  }
  const asks = db.prepare(
    'SELECT question, created_at AS createdAt FROM qa WHERE learner_id=? ORDER BY created_at DESC LIMIT 20',
  ).all(learnerId);
  for (const q of asks) items.push({ type: 'question', title: '向老师提问', detail: q.question, at: q.createdAt });
  const attempts = db.prepare(
    `SELECT a.correct, a.created_at AS createdAt, q.stem
       FROM attempts a JOIN questions q ON q.id=a.question_id
      WHERE a.learner_id=? ORDER BY a.created_at DESC LIMIT 20`,
  ).all(learnerId);
  for (const a of attempts) {
    items.push({ type: 'practice', title: a.correct ? '练习答对' : '练习答错', detail: a.stem, at: a.createdAt });
  }
  const interventions = db.prepare(
    `SELECT title, note, status, visibility, created_at AS createdAt FROM interventions
      WHERE learner_id=? ${guardianOnly ? "AND visibility='guardian'" : ''}
      ORDER BY created_at DESC LIMIT 20`,
  ).all(learnerId);
  for (const i of interventions) {
    items.push({ type: 'intervention', title: `干预：${i.title}`, detail: i.note || i.status, visibility: i.visibility || 'internal', at: i.createdAt });
  }
  const comments = db.prepare(
    "SELECT type, subject, content, published_at AS publishedAt FROM semester_comments WHERE learner_id=? AND status='published' ORDER BY published_at DESC",
  ).all(learnerId);
  for (const c of comments) {
    items.push({
      type: 'comment',
      title: c.type === 'subject' ? `${c.subject || '学科'}评语` : '班主任评语',
      detail: c.content,
      at: c.publishedAt,
    });
  }
  return items.filter((x) => x.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, limit);
}

export function commentSuggestion(student, metrics, comments = []) {
  const name = student?.name || '这位同学';
  const strengths = [];
  const needs = [];
  if (metrics.lessonsDone >= 5) strengths.push('能持续完成课本课时');
  if (metrics.readingChapters >= 3) strengths.push('保持了课外阅读');
  if (metrics.questionsAsked >= 3) strengths.push('遇到问题愿意主动求助');
  if (metrics.accuracy != null && metrics.accuracy >= 80) strengths.push(`练习正确率达到 ${metrics.accuracy}%`);
  if (metrics.accuracy != null && metrics.accuracy < 60 && metrics.practiceTotal >= 5) needs.push(`练习正确率目前为 ${metrics.accuracy}%，建议先回到基础题，把每一步说清楚`);
  if (metrics.mistakesOpen >= 3) needs.push(`还有 ${metrics.mistakesOpen} 道错题待消化，可以每周固定一次回看`);
  if (metrics.daysSince != null && metrics.daysSince >= 7) needs.push('最近一周学习记录较少，建议先恢复稳定的短时学习');
  if (!strengths.length) strengths.push('愿意进入学习台，开始留下自己的学习记录');
  if (!needs.length) needs.push('下一步可以尝试把已经会的内容讲给同伴听，检验自己是否真的理解');
  const subjectComment = comments.find((c) => c.type === 'subject' && c.content);
  return `${name}，这学期你${strengths.slice(0, 2).join('，')}。${needs[0]}。${subjectComment ? `学科老师也提到：${subjectComment.content.slice(0, 60)}。` : ''}下一步先选一个最小动作，做完后回来看看变化。`;
}
