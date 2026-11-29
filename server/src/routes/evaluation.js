import { Router } from 'express';
import { db, logEvent, nowIso } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { currentSchool, currentTerm } from '../school.js';
import { metricsForLearner } from '../schoolAnalytics.js';
import { parseAnswers, publicQuestions } from '../feedback.js';

const r = Router();
r.use(auth, requireParent);

/* 学校模式总览：只统计当前学校的班级、学生、教师与评价/教研状态 */
r.get('/overview', (req, res) => {
  const school = currentSchool();
  const t = currentTerm(school.id);
  const one = (sql, ...args) => Number(db.prepare(sql).get(...args)?.c) || 0;
  const counts = {
    classes: one('SELECT COUNT(*) AS c FROM learner_groups WHERE school_id=?', school.id),
    students: one('SELECT COUNT(*) AS c FROM learners WHERE school_id=?', school.id),
    teachers: one(
      "SELECT COUNT(*) AS c FROM staff_users WHERE school_id=? AND role='teacher' AND disabled=0",
      school.id,
    ),
  };
  const comments = Object.fromEntries(db.prepare(
    'SELECT status, COUNT(*) AS c FROM semester_comments WHERE school_id=? AND term_id=? GROUP BY status',
  ).all(school.id, t.id).map((x) => [x.status, Number(x.c)]));
  const feedbackByStatus = Object.fromEntries(db.prepare(
    'SELECT status, COUNT(*) AS c FROM feedback_campaigns WHERE school_id=? AND term_id=? GROUP BY status',
  ).all(school.id, t.id).map((x) => [x.status, Number(x.c)]));
  const feedback = {
    total: Object.values(feedbackByStatus).reduce((a, b) => a + b, 0),
    open: feedbackByStatus.open || 0,
    responses: one(
      `SELECT COUNT(*) AS c FROM feedback_responses r
         JOIN feedback_campaigns f ON f.id=r.campaign_id
        WHERE f.school_id=? AND f.term_id=?`,
      school.id, t.id,
    ),
  };
  const researchByStatus = Object.fromEntries(db.prepare(
    'SELECT status, COUNT(*) AS c FROM research_projects WHERE school_id=? GROUP BY status',
  ).all(school.id).map((x) => [x.status, Number(x.c)]));
  const research = {
    projects: Object.values(researchByStatus).reduce((a, b) => a + b, 0),
    active: researchByStatus.active || 0,
    activities: one(
      'SELECT COUNT(*) AS c FROM research_activities ra JOIN research_projects rp ON rp.id=ra.project_id WHERE rp.school_id=?',
      school.id,
    ),
    resources: one('SELECT COUNT(*) AS c FROM research_resources WHERE school_id=?', school.id),
  };
  const learners = db.prepare('SELECT id FROM learners WHERE school_id=?').all(school.id);
  const learning = learners.reduce((acc, l) => {
    const m = metricsForLearner(l.id, t);
    return {
      lessonsDone: acc.lessonsDone + m.lessonsDone,
      practiceTotal: acc.practiceTotal + m.practiceTotal,
      practiceCorrect: acc.practiceCorrect + m.practiceCorrect,
      readingChapters: acc.readingChapters + m.readingChapters,
      questionsAsked: acc.questionsAsked + m.questionsAsked,
      mistakesOpen: acc.mistakesOpen + m.mistakesOpen,
    };
  }, {
    lessonsDone: 0, practiceTotal: 0, practiceCorrect: 0,
    readingChapters: 0, questionsAsked: 0, mistakesOpen: 0,
  });
  res.json({
    school: { id: school.id, name: school.name, code: school.code || '' },
    term: { id: t.id, name: t.name, startDate: t.start_date, endDate: t.end_date },
    counts, comments, feedback, research,
    learning: {
      ...learning,
      accuracy: learning.practiceTotal
        ? Math.round((learning.practiceCorrect / learning.practiceTotal) * 100)
        : null,
    },
  });
});

function commentRow(row) {
  let evidence = [];
  try { evidence = JSON.parse(row.evidence || '[]'); } catch { evidence = []; }
  return {
    id: row.id, termId: row.term_id, learnerId: row.learner_id, learnerName: row.learner_name || '',
    groupId: row.group_id, groupName: row.group_name || '', type: row.type,
    subject: row.subject || '', authorId: row.author_id, authorName: row.author_name || '',
    reviewerId: row.reviewer_id || '', status: row.status, content: row.content || '',
    evidence: Array.isArray(evidence) ? evidence : [], publishedAt: row.published_at || '',
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

r.get('/comments', (req, res) => {
  const school = currentSchool();
  const t = currentTerm(school.id);
  const clauses = ['c.term_id=?', 'c.school_id=?'];
  const params = [t.id, school.id];
  if (req.query.status) { clauses.push('c.status=?'); params.push(String(req.query.status)); }
  const rows = db.prepare(
    `SELECT c.*, l.name AS learner_name, g.name AS group_name, s.name AS author_name
       FROM semester_comments c
       JOIN learners l ON l.id=c.learner_id
       LEFT JOIN learner_groups g ON g.id=c.group_id
       LEFT JOIN staff_users s ON s.id=c.author_id
      WHERE ${clauses.join(' AND ')} ORDER BY c.updated_at DESC LIMIT 500`,
  ).all(...params);
  res.json({
    term: { id: t.id, name: t.name },
    counts: Object.fromEntries(db.prepare(
      'SELECT status, COUNT(*) AS c FROM semester_comments WHERE term_id=? AND school_id=? GROUP BY status',
    ).all(t.id, school.id).map((x) => [x.status, Number(x.c)])),
    comments: rows.map(commentRow),
  });
});

r.patch('/comments/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM semester_comments WHERE id=?').get(req.params.id);
  if (!row || row.school_id !== currentSchool().id) return res.status(404).json({ error: 'not_found' });
  const status = String(req.body?.status || '');
  if (!['approved', 'published', 'returned'].includes(status)) {
    return res.status(400).json({ error: 'bad_status', message: '不支持的审核状态' });
  }
  if (status === 'published' && !row.content.trim()) {
    return res.status(400).json({ error: 'empty', message: '评语为空，不能发布' });
  }
  const publishedAt = status === 'published' ? nowIso() : row.published_at;
  db.prepare(
    'UPDATE semester_comments SET status=?, reviewer_id=?, published_at=?, updated_at=? WHERE id=?',
  ).run(status, 'parent', publishedAt, nowIso(), row.id);
  logEvent({
    learnerId: row.learner_id, actor: 'parent', type: 'comment.review',
    payload: { commentId: row.id, from: row.status, to: status },
  });
  res.json(commentRow(db.prepare(
    `SELECT c.*, l.name AS learner_name, g.name AS group_name, s.name AS author_name
       FROM semester_comments c JOIN learners l ON l.id=c.learner_id
       LEFT JOIN learner_groups g ON g.id=c.group_id
       LEFT JOIN staff_users s ON s.id=c.author_id WHERE c.id=?`,
  ).get(row.id)));
});

function feedbackAdminRow(row) {
  return {
    id: row.id, title: row.title, teacherId: row.teacher_id, teacherName: row.teacher_name || '',
    groupId: row.group_id, groupName: row.group_name || '', subject: row.subject || '',
    status: row.status, minResponses: Number(row.min_responses) || 5,
    responseCount: Number(row.response_count) || 0, createdAt: row.created_at,
    startsAt: row.starts_at || '', endsAt: row.ends_at || '',
  };
}

r.get('/feedback', (req, res) => {
  const school = currentSchool();
  const t = currentTerm(school.id);
  const rows = db.prepare(
    `SELECT c.*, s.name AS teacher_name, g.name AS group_name,
            (SELECT COUNT(*) FROM feedback_responses r WHERE r.campaign_id=c.id) AS response_count
       FROM feedback_campaigns c
       LEFT JOIN staff_users s ON s.id=c.teacher_id
       LEFT JOIN learner_groups g ON g.id=c.group_id
      WHERE c.term_id=? AND c.school_id=? ORDER BY c.created_at DESC`,
  ).all(t.id, school.id);
  res.json({ term: { id: t.id, name: t.name }, campaigns: rows.map(feedbackAdminRow) });
});

r.get('/feedback/:id/results', (req, res) => {
  const row = db.prepare(
    `SELECT c.*, s.name AS teacher_name, g.name AS group_name,
            (SELECT COUNT(*) FROM feedback_responses r WHERE r.campaign_id=c.id) AS response_count
       FROM feedback_campaigns c
       LEFT JOIN staff_users s ON s.id=c.teacher_id
       LEFT JOIN learner_groups g ON g.id=c.group_id
      WHERE c.id=?`,
  ).get(req.params.id);
  if (!row || row.school_id !== currentSchool().id) return res.status(404).json({ error: 'not_found' });
  const campaign = feedbackAdminRow(row);
  const responses = db.prepare('SELECT * FROM feedback_responses WHERE campaign_id=?').all(row.id);
  if (responses.length < campaign.minResponses) {
    return res.json({
      campaign, insufficient: true, responseCount: responses.length,
      message: `样本不足，至少需要 ${campaign.minResponses} 份。`,
    });
  }
  const questions = publicQuestions(row.questions);
  const byKey = {};
  for (const response of responses) {
    for (const answer of parseAnswers(response.answers)) {
      if (!answer?.key) continue;
      if (!byKey[answer.key]) byKey[answer.key] = { sum: 0, count: 0 };
      const value = Number(answer.value);
      if (Number.isFinite(value)) { byKey[answer.key].sum += value; byKey[answer.key].count += 1; }
    }
  }
  res.json({
    campaign, insufficient: false, responseCount: responses.length,
    summary: questions.map((q) => ({
      key: q.key, text: q.text,
      average: byKey[q.key]?.count ? Math.round((byKey[q.key].sum / byKey[q.key].count) * 10) / 10 : null,
      count: byKey[q.key]?.count || 0,
    })),
    comments: responses.map((x) => x.comment).filter(Boolean).slice(0, 50),
  });
});

r.get('/research', (req, res) => {
  const projects = db.prepare(
    `SELECT p.*, s.name AS lead_name,
            (SELECT COUNT(*) FROM research_activities a WHERE a.project_id=p.id) AS activity_count,
            (SELECT COUNT(*) FROM research_resources r WHERE r.project_id=p.id) AS resource_count
       FROM research_projects p LEFT JOIN staff_users s ON s.id=p.lead_id
      WHERE p.school_id=? ORDER BY p.created_at DESC`,
  ).all(currentSchool().id).map((p) => ({
    id: p.id, title: p.title, subject: p.subject || '', leadName: p.lead_name || '',
    status: p.status, description: p.description || '', activityCount: Number(p.activity_count) || 0,
    resourceCount: Number(p.resource_count) || 0, createdAt: p.created_at,
  }));
  res.json({ projects });
});

export default r;
