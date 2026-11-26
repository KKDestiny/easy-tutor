import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { db, logEvent, nowIso, paths, uid } from '../db.js';
import { auth, requireTeacher } from '../auth.js';
import { currentTerm, schoolOfStaff, teacherAssignments, teacherGroups, teacherCanAccessGroup, teacherCanAccessLearner, teacherCanWriteComment } from '../school.js';
import { classAnalytics, classStudents, commentSuggestion, flagsFor, metricsForLearner, studentTimeline } from '../schoolAnalytics.js';
import { DEFAULT_FEEDBACK_QUESTIONS, parseAnswers, publicQuestions } from '../feedback.js';

const r = Router();
r.use(auth, requireTeacher);

const COMMENT_TYPES = ['homeroom', 'subject', 'comprehensive'];
const STATUS_LABELS = {
  draft: '草稿', submitted: '待审核', approved: '已通过', published: '已发布', returned: '已退回',
};

function teacherId(req) { return req.staff.id; }
function school(req) { return schoolOfStaff(req.staff); }

const resourceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

function uploadResourceFile(req, res, next) {
  resourceUpload.single('file')(req, res, (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? '资源文件不能超过 25MB' : '资源文件上传失败';
      return res.status(400).json({ error: 'upload_failed', message });
    }
    next();
  });
}

function resourceRow(row) {
  if (!row) return null;
  return {
    id: row.id, projectId: row.project_id, title: row.title, kind: row.kind,
    url: row.url || '', note: row.note || '', fileName: row.file_name || '',
    fileType: row.file_type || '', fileSize: Number(row.file_size) || 0,
    createdBy: row.created_by, creatorName: row.creator_name || '', createdAt: row.created_at,
  };
}

function learnerOr404(id) {
  return db.prepare('SELECT * FROM learners WHERE id=?').get(String(id || ''));
}

function commentRow(row) {
  if (!row) return null;
  let evidence = [];
  try { evidence = JSON.parse(row.evidence || '[]'); } catch { evidence = []; }
  return {
    id: row.id, termId: row.term_id, learnerId: row.learner_id, groupId: row.group_id,
    type: row.type, subject: row.subject || '', authorId: row.author_id,
    reviewerId: row.reviewer_id || '', status: row.status, statusLabel: STATUS_LABELS[row.status] || row.status,
    content: row.content || '', evidence: Array.isArray(evidence) ? evidence : [],
    publishedAt: row.published_at || '', createdAt: row.created_at, updatedAt: row.updated_at,
    learnerName: row.learner_name || '', groupName: row.group_name || '',
  };
}

function feedbackRow(row) {
  if (!row) return null;
  return {
    id: row.id, title: row.title, teacherId: row.teacher_id, groupId: row.group_id,
    groupName: row.group_name || '', subject: row.subject || '', status: row.status,
    questions: publicQuestions(row.questions), minResponses: Number(row.min_responses) || 5,
    startsAt: row.starts_at || '', endsAt: row.ends_at || '', createdAt: row.created_at,
    responseCount: Number(row.response_count) || 0,
  };
}

/* ---------- 教师总览 ---------- */
r.get('/overview', (req, res) => {
  const s = school(req);
  const t = currentTerm(s.id);
  const groups = teacherGroups(teacherId(req), t.id);
  const classCards = groups.map((g) => {
    const analytics = classAnalytics(g.id, t);
    return {
      ...g,
      studentCount: analytics.students.length,
      lessonsDone: analytics.metrics.lessonsDone,
      accuracy: analytics.metrics.accuracy,
      needsAttention: analytics.needsAttention.length,
      students: analytics.students,
    };
  });
  const uniqueStudents = new Map();
  for (const g of classCards) for (const s of g.students) uniqueStudents.set(s.id, s);
  const alerts = [];
  for (const g of classCards) {
    for (const s of g.students) {
      if (s.flags.length) alerts.push({ classId: g.id, className: g.name, studentId: s.id, studentName: s.name, flags: s.flags });
    }
  }
  const commentCounts = db.prepare(
    'SELECT status, COUNT(*) AS c FROM semester_comments WHERE author_id=? AND term_id=? GROUP BY status',
  ).all(teacherId(req), t.id);
  const feedbackCount = Number(db.prepare(
    'SELECT COUNT(*) AS c FROM feedback_campaigns WHERE teacher_id=? AND term_id=?',
  ).get(teacherId(req), t.id)?.c) || 0;
  const researchCount = Number(db.prepare(
    'SELECT COUNT(*) AS c FROM research_activities ra JOIN research_projects rp ON rp.id=ra.project_id WHERE rp.school_id=?',
  ).get(s.id)?.c) || 0;
  const metrics = Array.from(uniqueStudents.values()).reduce((acc, s) => ({
    students: acc.students + 1,
    lessonsDone: acc.lessonsDone + s.lessonsDone,
    practiceTotal: acc.practiceTotal + s.practiceTotal,
    practiceCorrect: acc.practiceCorrect + s.practiceCorrect,
    readingChapters: acc.readingChapters + s.readingChapters,
    questionsAsked: acc.questionsAsked + s.questionsAsked,
    mistakesOpen: acc.mistakesOpen + s.mistakesOpen,
  }), { students: 0, lessonsDone: 0, practiceTotal: 0, practiceCorrect: 0, readingChapters: 0, questionsAsked: 0, mistakesOpen: 0 });
  res.json({
    school: { id: s.id, name: s.name },
    term: { id: t.id, name: t.name, startDate: t.start_date, endDate: t.end_date },
    teacher: { id: req.staff.id, name: req.staff.name, username: req.staff.username },
    classes: classCards.map(({ students, ...g }) => g),
    alerts: alerts.slice(0, 20),
    metrics: {
      ...metrics,
      accuracy: metrics.practiceTotal ? Math.round((metrics.practiceCorrect / metrics.practiceTotal) * 100) : null,
    },
    comments: Object.fromEntries(commentCounts.map((x) => [x.status, Number(x.c)])),
    feedbackCount,
    researchActivityCount: researchCount,
  });
});

/* ---------- 班级 ---------- */
r.get('/classes', (req, res) => {
  const t = currentTerm(school(req).id);
  res.json({ term: { id: t.id, name: t.name }, classes: teacherGroups(teacherId(req), t.id) });
});

r.get('/classes/:groupId/students', (req, res) => {
  if (!teacherCanAccessGroup(teacherId(req), req.params.groupId)) {
    return res.status(403).json({ error: 'forbidden', message: '没有这个班级的访问权限' });
  }
  const group = db.prepare('SELECT * FROM learner_groups WHERE id=? AND school_id=?').get(req.params.groupId, school(req).id);
  if (!group) return res.status(404).json({ error: 'not_found' });
  const t = currentTerm(group.school_id);
  const assignments = teacherAssignments(teacherId(req), t.id).filter((a) => a.group_id === group.id);
  const analytics = classAnalytics(group.id, t);
  res.json({
    group: { id: group.id, name: group.name, grade: group.grade },
    assignments: assignments.map((a) => ({ subject: a.subject, role: a.role, id: a.id })),
    ...analytics,
  });
});

r.get('/students/:learnerId', (req, res) => {
  const learner = learnerOr404(req.params.learnerId);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  if (!teacherCanAccessLearner(teacherId(req), learner.id)) {
    return res.status(403).json({ error: 'forbidden', message: '没有这个学生的访问权限' });
  }
  const metrics = metricsForLearner(learner.id, currentTerm(learner.school_id));
  const group = learner.group_id ? db.prepare('SELECT id,name,grade FROM learner_groups WHERE id=? AND school_id=?').get(learner.group_id, learner.school_id) : null;
  const published = db.prepare(
    `SELECT c.*, l.name AS learner_name, g.name AS group_name
       FROM semester_comments c JOIN learners l ON l.id=c.learner_id
       LEFT JOIN learner_groups g ON g.id=c.group_id
      WHERE c.learner_id=? AND c.status='published' ORDER BY c.published_at DESC`,
  ).all(learner.id).map(commentRow);
  const mine = db.prepare(
    `SELECT c.*, l.name AS learner_name, g.name AS group_name
       FROM semester_comments c JOIN learners l ON l.id=c.learner_id
       LEFT JOIN learner_groups g ON g.id=c.group_id
      WHERE c.learner_id=? AND c.author_id=? ORDER BY c.updated_at DESC`,
  ).all(learner.id, teacherId(req)).map(commentRow);
  res.json({
    learner: {
      id: learner.id, name: learner.name, initial: learner.initial, avatar: learner.avatar || '',
      grade: learner.grade, term: learner.term, disabled: Boolean(learner.disabled),
      groupId: learner.group_id || '', groupName: group?.name || '', groupGrade: group?.grade || '',
    },
    metrics, flags: flagsFor(metrics), timeline: studentTimeline(learner.id),
    comments: { published, mine },
    suggestion: commentSuggestion(learner, metrics, published),
  });
});

r.post('/interventions', (req, res) => {
  const learner = learnerOr404(req.body?.learnerId);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  if (!teacherCanAccessLearner(teacherId(req), learner.id)) return res.status(403).json({ error: 'forbidden' });
  const title = String(req.body?.title || '').trim().slice(0, 80);
  const note = String(req.body?.note || '').trim().slice(0, 1000);
  if (!title) return res.status(400).json({ error: 'bad_request', message: '请填写干预标题' });
  const id = uid('int_');
  const t = currentTerm(learner.school_id);
  db.prepare(
    'INSERT INTO interventions(id,school_id,learner_id,teacher_id,term_id,title,note,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).run(id, learner.school_id, learner.id, teacherId(req), t.id, title, note, 'open', nowIso(), nowIso());
  logEvent({ learnerId: learner.id, actor: 'teacher', type: 'intervention.create', payload: { interventionId: id, title } });
  res.status(201).json({ id, title, note, status: 'open', createdAt: nowIso() });
});

/* ---------- 学期评语 ---------- */
r.get('/comments', (req, res) => {
  const t = currentTerm(school(req).id);
  const clauses = ['c.term_id=?', 'c.author_id=?', 'c.school_id=?'];
  const params = [t.id, teacherId(req), school(req).id];
  if (req.query.status) { clauses.push('c.status=?'); params.push(String(req.query.status)); }
  if (req.query.classId) { clauses.push('c.group_id=?'); params.push(String(req.query.classId)); }
  const rows = db.prepare(
    `SELECT c.*, l.name AS learner_name, g.name AS group_name
       FROM semester_comments c JOIN learners l ON l.id=c.learner_id
       LEFT JOIN learner_groups g ON g.id=c.group_id
      WHERE ${clauses.join(' AND ')} ORDER BY c.updated_at DESC LIMIT 300`,
  ).all(...params);
  res.json({ term: { id: t.id, name: t.name }, comments: rows.map(commentRow) });
});

r.post('/comments', (req, res) => {
  const learner = learnerOr404(req.body?.learnerId);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const type = String(req.body?.type || 'homeroom');
  const subject = String(req.body?.subject || '').trim().slice(0, 30);
  if (!COMMENT_TYPES.includes(type)) return res.status(400).json({ error: 'bad_type' });
  if (type === 'subject' && !subject) return res.status(400).json({ error: 'subject_required', message: '请选择学科' });
  if (!teacherCanWriteComment(teacherId(req), learner, type, subject)) {
    return res.status(403).json({ error: 'forbidden', message: '没有撰写这类评语的权限' });
  }
  const content = String(req.body?.content || '').slice(0, 5000);
  const evidence = JSON.stringify(Array.isArray(req.body?.evidence) ? req.body.evidence.slice(0, 30) : []);
  const t = currentTerm(learner.school_id);
  const existing = db.prepare(
    'SELECT * FROM semester_comments WHERE term_id=? AND learner_id=? AND type=? AND subject=?',
  ).get(t.id, learner.id, type, subject);
  if (existing?.status === 'published') {
    return res.status(409).json({ error: 'published', message: '已发布的评语不能直接修改' });
  }
  if (existing) {
    db.prepare(
      'UPDATE semester_comments SET content=?, evidence=?, status=?, updated_at=? WHERE id=?',
    ).run(content, evidence, existing.status === 'approved' ? 'draft' : existing.status, nowIso(), existing.id);
    return res.json(commentRow(db.prepare(
      'SELECT c.*, l.name AS learner_name, g.name AS group_name FROM semester_comments c JOIN learners l ON l.id=c.learner_id LEFT JOIN learner_groups g ON g.id=c.group_id WHERE c.id=?',
    ).get(existing.id)));
  }
  const id = uid('cm_');
  db.prepare(
    `INSERT INTO semester_comments(id,school_id,term_id,learner_id,group_id,type,subject,author_id,status,content,evidence,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, learner.school_id, t.id, learner.id, learner.group_id || '', type, subject, teacherId(req), 'draft', content, evidence, nowIso(), nowIso());
  logEvent({ learnerId: learner.id, actor: 'teacher', type: 'comment.create', payload: { commentId: id, type, subject } });
  res.status(201).json(commentRow(db.prepare(
    'SELECT c.*, l.name AS learner_name, g.name AS group_name FROM semester_comments c JOIN learners l ON l.id=c.learner_id LEFT JOIN learner_groups g ON g.id=c.group_id WHERE c.id=?',
  ).get(id)));
});

r.patch('/comments/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM semester_comments WHERE id=? AND author_id=?').get(req.params.id, teacherId(req));
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (row.status === 'published') return res.status(409).json({ error: 'published' });
  const content = req.body?.content == null ? row.content : String(req.body.content).slice(0, 5000);
  const evidence = req.body?.evidence == null ? row.evidence : JSON.stringify(Array.isArray(req.body.evidence) ? req.body.evidence.slice(0, 30) : []);
  db.prepare(
    'UPDATE semester_comments SET content=?, evidence=?, status=?, updated_at=? WHERE id=?',
  ).run(content, evidence, row.status === 'approved' ? 'draft' : row.status, nowIso(), row.id);
  res.json(commentRow(db.prepare(
    'SELECT c.*, l.name AS learner_name, g.name AS group_name FROM semester_comments c JOIN learners l ON l.id=c.learner_id LEFT JOIN learner_groups g ON g.id=c.group_id WHERE c.id=?',
  ).get(row.id)));
});

r.post('/comments/:id/submit', (req, res) => {
  const row = db.prepare('SELECT * FROM semester_comments WHERE id=? AND author_id=?').get(req.params.id, teacherId(req));
  if (!row) return res.status(404).json({ error: 'not_found' });
  if (!row.content.trim()) return res.status(400).json({ error: 'empty', message: '评语不能为空' });
  if (!['draft', 'returned'].includes(row.status)) {
    return res.status(409).json({ error: 'bad_status', message: '当前状态不能提交' });
  }
  db.prepare("UPDATE semester_comments SET status='submitted', updated_at=? WHERE id=?").run(nowIso(), row.id);
  logEvent({ learnerId: row.learner_id, actor: 'teacher', type: 'comment.submit', payload: { commentId: row.id } });
  res.json({ ok: true, status: 'submitted' });
});

/* ---------- 学生评教 ---------- */
function campaignWithCount(id) {
  const row = db.prepare(
    `SELECT c.*, g.name AS group_name,
            (SELECT COUNT(*) FROM feedback_responses r WHERE r.campaign_id=c.id) AS response_count
       FROM feedback_campaigns c JOIN learner_groups g ON g.id=c.group_id
      WHERE c.id=?`,
  ).get(id);
  return feedbackRow(row);
}

r.get('/feedback', (req, res) => {
  const s = school(req);
  const t = currentTerm(s.id);
  const rows = db.prepare(
    `SELECT c.*, g.name AS group_name,
            (SELECT COUNT(*) FROM feedback_responses r WHERE r.campaign_id=c.id) AS response_count
       FROM feedback_campaigns c JOIN learner_groups g ON g.id=c.group_id
      WHERE c.teacher_id=? AND c.term_id=? AND c.school_id=? ORDER BY c.created_at DESC`,
  ).all(teacherId(req), t.id, s.id);
  res.json({ term: { id: t.id, name: t.name }, campaigns: rows.map(feedbackRow) });
});

r.post('/feedback', (req, res) => {
  const s = school(req);
  const t = currentTerm(s.id);
  const groupId = String(req.body?.groupId || '');
  const subject = String(req.body?.subject || '').trim().slice(0, 30);
  const title = String(req.body?.title || '').trim().slice(0, 80) || `${subject || '课程'}教学反馈`;
  if (!subject) return res.status(400).json({ error: 'subject_required', message: '请选择课程学科' });
  const assignment = db.prepare(
    "SELECT 1 FROM teacher_assignments WHERE teacher_id=? AND group_id=? AND subject=? AND term_id=? AND school_id=? AND role='subject'",
  ).get(teacherId(req), groupId, subject, t.id, s.id);
  if (!assignment) return res.status(403).json({ error: 'forbidden', message: '没有这个班级课程的任课权限' });
  if (db.prepare(
    "SELECT 1 FROM feedback_campaigns WHERE teacher_id=? AND group_id=? AND subject=? AND term_id=? AND school_id=? AND status='open'",
  ).get(teacherId(req), groupId, subject, t.id, s.id)) {
    return res.status(409).json({ error: 'open_exists', message: '这个班级课程已有进行中的评教' });
  }
  const questions = publicQuestions(JSON.stringify(Array.isArray(req.body?.questions) && req.body.questions.length
    ? req.body.questions : DEFAULT_FEEDBACK_QUESTIONS));
  const minResponses = Math.max(1, Math.min(100, Number(req.body?.minResponses) || 5));
  const id = uid('fb_');
  const startsAt = String(req.body?.startsAt || nowIso()).slice(0, 40);
  const endsAt = String(req.body?.endsAt || '').slice(0, 40);
  db.prepare(
    `INSERT INTO feedback_campaigns(id,school_id,term_id,title,teacher_id,group_id,subject,questions,status,min_responses,starts_at,ends_at,created_by,created_at)
     VALUES(?,?,?,?,?,?,?,?, 'open', ?,?,?,?,?)`,
  ).run(id, s.id, t.id, title, teacherId(req), groupId, subject, JSON.stringify(questions), minResponses, startsAt, endsAt, teacherId(req), nowIso());
  logEvent({ actor: 'teacher', type: 'feedback.create', payload: { campaignId: id, groupId, subject } });
  res.status(201).json(campaignWithCount(id));
});

r.patch('/feedback/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM feedback_campaigns WHERE id=? AND teacher_id=? AND school_id=?').get(req.params.id, teacherId(req), school(req).id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const status = ['open', 'closed'].includes(req.body?.status) ? req.body.status : row.status;
  db.prepare('UPDATE feedback_campaigns SET status=?, ends_at=? WHERE id=?')
    .run(status, status === 'closed' ? nowIso() : row.ends_at, row.id);
  logEvent({ actor: 'teacher', type: 'feedback.status', payload: { campaignId: row.id, status } });
  res.json(campaignWithCount(row.id));
});

r.get('/feedback/:id/results', (req, res) => {
  const row = db.prepare('SELECT * FROM feedback_campaigns WHERE id=? AND teacher_id=? AND school_id=?').get(req.params.id, teacherId(req), school(req).id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const campaign = campaignWithCount(row.id);
  const responses = db.prepare('SELECT * FROM feedback_responses WHERE campaign_id=? ORDER BY created_at').all(row.id);
  if (responses.length < campaign.minResponses) {
    return res.json({
      campaign, insufficient: true, responseCount: responses.length,
      message: `至少需要 ${campaign.minResponses} 份反馈才展示汇总，当前 ${responses.length} 份。`,
    });
  }
  const byKey = {};
  for (const response of responses) {
    for (const answer of parseAnswers(response.answers)) {
      if (!answer?.key) continue;
      if (!byKey[answer.key]) byKey[answer.key] = { key: answer.key, sum: 0, count: 0 };
      const value = Number(answer.value);
      if (Number.isFinite(value)) { byKey[answer.key].sum += value; byKey[answer.key].count += 1; }
    }
  }
  const summary = campaign.questions.map((q) => {
    const stat = byKey[q.key];
    return {
      key: q.key, text: q.text,
      average: stat?.count ? Math.round((stat.sum / stat.count) * 10) / 10 : null,
      count: stat?.count || 0,
    };
  });
  res.json({
    campaign, insufficient: false, responseCount: responses.length,
    summary,
    comments: responses.map((x) => x.comment).filter(Boolean).slice(0, 50),
  });
});

/* ---------- 教研协作 ---------- */
r.get('/research', (req, res) => {
  const projects = db.prepare(
    `SELECT p.*, s.name AS lead_name,
            (SELECT COUNT(*) FROM research_activities a WHERE a.project_id=p.id) AS activity_count,
            (SELECT COUNT(*) FROM research_resources r WHERE r.project_id=p.id) AS resource_count
       FROM research_projects p LEFT JOIN staff_users s ON s.id=p.lead_id
      WHERE p.school_id=? ORDER BY p.created_at DESC`,
  ).all(school(req).id).map((p) => ({
    id: p.id, title: p.title, subject: p.subject || '', leadId: p.lead_id,
    leadName: p.lead_name || '', status: p.status, description: p.description || '',
    activityCount: Number(p.activity_count) || 0, resourceCount: Number(p.resource_count) || 0,
    createdAt: p.created_at,
  }));
  res.json({ projects });
});

r.post('/research/projects', (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 100);
  const subject = String(req.body?.subject || '').trim().slice(0, 30);
  const description = String(req.body?.description || '').trim().slice(0, 1000);
  if (!title) return res.status(400).json({ error: 'bad_request', message: '请填写教研主题' });
  const id = uid('rp_');
  const s = school(req);
  const t = currentTerm(s.id);
  db.prepare(
    'INSERT INTO research_projects(id,school_id,term_id,title,subject,lead_id,status,description,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(id, s.id, t.id, title, subject, teacherId(req), 'active', description, nowIso());
  logEvent({ actor: 'teacher', type: 'research.project.create', payload: { projectId: id, title, subject } });
  res.status(201).json({ id, title, subject, description, leadId: teacherId(req), leadName: req.staff.name, status: 'active', activityCount: 0, createdAt: nowIso() });
});

r.get('/research/projects/:id', (req, res) => {
  const project = db.prepare('SELECT * FROM research_projects WHERE id=? AND school_id=?').get(req.params.id, school(req).id);
  if (!project) return res.status(404).json({ error: 'not_found' });
  const resources = db.prepare(
    `SELECT r.*, s.name AS creator_name
       FROM research_resources r LEFT JOIN staff_users s ON s.id=r.created_by
      WHERE r.project_id=? AND r.school_id=? ORDER BY r.created_at DESC`,
  ).all(project.id, project.school_id).map(resourceRow);
  const activities = db.prepare(
    `SELECT a.*, s.name AS creator_name
       FROM research_activities a LEFT JOIN staff_users s ON s.id=a.created_by
      WHERE a.project_id=? ORDER BY a.created_at DESC`,
  ).all(project.id).map((a) => {
    let data = {};
    try { data = JSON.parse(a.data || '{}'); } catch { data = {}; }
    return {
      id: a.id, projectId: a.project_id, type: a.type, title: a.title,
      scheduledAt: a.scheduled_at || '', notes: a.notes || '', data,
      createdBy: a.created_by, creatorName: a.creator_name || '', createdAt: a.created_at,
    };
  });
  res.json({
    project: {
      id: project.id, title: project.title, subject: project.subject || '',
      leadId: project.lead_id, status: project.status, description: project.description || '',
      createdAt: project.created_at,
    },
    activities,
    resources,
  });
});

r.post('/research/projects/:id/activities', (req, res) => {
  const project = db.prepare('SELECT * FROM research_projects WHERE id=? AND school_id=?').get(req.params.id, school(req).id);
  if (!project) return res.status(404).json({ error: 'not_found' });
  const type = ['prep', 'observation', 'seminar', 'resource'].includes(req.body?.type) ? req.body.type : 'prep';
  const title = String(req.body?.title || '').trim().slice(0, 100);
  if (!title) return res.status(400).json({ error: 'bad_request', message: '请填写活动标题' });
  const scheduledAt = String(req.body?.scheduledAt || '').slice(0, 40);
  const notes = String(req.body?.notes || '').slice(0, 3000);
  const data = JSON.stringify(req.body?.data && typeof req.body.data === 'object' ? req.body.data : {});
  const id = uid('ra_');
  db.prepare(
    'INSERT INTO research_activities(id,project_id,type,title,scheduled_at,notes,data,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(id, project.id, type, title, scheduledAt, notes, data, teacherId(req), nowIso());
  logEvent({ actor: 'teacher', type: 'research.activity.create', payload: { projectId: project.id, activityId: id, type } });
  res.status(201).json({ id, projectId: project.id, type, title, scheduledAt, notes, data: JSON.parse(data), createdBy: teacherId(req), createdAt: nowIso() });
});

r.delete('/research/activities/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM research_activities WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const project = db.prepare('SELECT * FROM research_projects WHERE id=? AND school_id=?').get(row.project_id, school(req).id);
  if (!project) return res.status(404).json({ error: 'not_found' });
  if (row.created_by !== teacherId(req) && project.lead_id !== teacherId(req)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  db.prepare('DELETE FROM research_activities WHERE id=?').run(row.id);
  res.json({ ok: true });
});

/* ---------- 教研资源库 ---------- */
r.post('/research/projects/:id/resources', uploadResourceFile, (req, res) => {
  const project = db.prepare('SELECT * FROM research_projects WHERE id=? AND school_id=?').get(req.params.id, school(req).id);
  if (!project) return res.status(404).json({ error: 'not_found' });
  const kind = ['file', 'link', 'note'].includes(req.body?.kind) ? req.body.kind : 'link';
  const note = String(req.body?.note || '').slice(0, 3000);
  const url = String(req.body?.url || '').trim().slice(0, 1000);
  if (kind === 'file' && !req.file) return res.status(400).json({ error: 'file_required', message: '请选择资源文件' });
  if (kind === 'link' && !/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: 'bad_url', message: '请填写 http 或 https 链接' });
  }
  if (kind === 'note' && !note.trim()) {
    return res.status(400).json({ error: 'note_required', message: '请填写资源说明' });
  }
  const title = String(req.body?.title || '').trim().slice(0, 120)
    || (req.file?.originalname || '').replace(/\.[^.]+$/, '').slice(0, 120)
    || (kind === 'link' ? '外部资源' : '教研记录');
  const id = uid('rr_');
  let filePath = '';
  let fileName = '';
  let fileType = '';
  let fileSize = 0;
  if (kind === 'file' && req.file) {
    fs.mkdirSync(paths.RESEARCH_DIR, { recursive: true });
    fileName = String(req.file.originalname || 'resource').slice(0, 160);
    fileType = String(req.file.mimetype || '').slice(0, 100);
    fileSize = Number(req.file.size) || 0;
    const ext = path.extname(fileName).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 12);
    filePath = path.join(paths.RESEARCH_DIR, `${id}${ext}`);
    fs.writeFileSync(filePath, req.file.buffer);
  }
  db.prepare(
    `INSERT INTO research_resources(id,school_id,project_id,title,kind,url,note,file_path,file_name,file_type,file_size,created_by,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, project.school_id, project.id, title, kind, url, note, filePath, fileName, fileType, fileSize, teacherId(req), nowIso());
  logEvent({ actor: 'teacher', type: 'research.resource.create', payload: { projectId: project.id, resourceId: id, kind } });
  res.status(201).json(resourceRow(db.prepare(
    `SELECT r.*, s.name AS creator_name FROM research_resources r
       LEFT JOIN staff_users s ON s.id=r.created_by WHERE r.id=?`,
  ).get(id)));
});

r.get('/research/resources/:id/file', (req, res) => {
  const row = db.prepare('SELECT * FROM research_resources WHERE id=? AND school_id=?').get(req.params.id, school(req).id);
  if (!row || !row.file_path || !fs.existsSync(row.file_path)) return res.status(404).json({ error: 'not_found' });
  res.download(row.file_path, row.file_name || path.basename(row.file_path));
});

r.delete('/research/resources/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM research_resources WHERE id=? AND school_id=?').get(req.params.id, school(req).id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const project = db.prepare('SELECT * FROM research_projects WHERE id=? AND school_id=?').get(row.project_id, school(req).id);
  if (!project) return res.status(404).json({ error: 'not_found' });
  if (row.created_by !== teacherId(req) && project.lead_id !== teacherId(req)) {
    return res.status(403).json({ error: 'forbidden' });
  }
  if (row.file_path) { try { fs.unlinkSync(row.file_path); } catch { /* ignore */ } }
  db.prepare('DELETE FROM research_resources WHERE id=?').run(row.id);
  logEvent({ actor: 'teacher', type: 'research.resource.delete', payload: { projectId: project.id, resourceId: row.id } });
  res.json({ ok: true });
});

export default r;
