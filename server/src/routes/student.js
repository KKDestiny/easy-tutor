import { Router } from 'express';
import { db, nowIso, uid } from '../db.js';
import { auth, requireLearner } from '../auth.js';
import { currentTerm } from '../school.js';
import { publicQuestions, respondentHash } from '../feedback.js';

const r = Router();
r.use(auth, requireLearner);

r.get('/comments', (req, res) => {
  const learner = db.prepare('SELECT school_id FROM learners WHERE id=?').get(req.session.learner_id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const t = currentTerm(learner.school_id);
  const rows = db.prepare(
    `SELECT c.*, s.name AS author_name
       FROM semester_comments c LEFT JOIN staff_users s ON s.id=c.author_id
      WHERE c.learner_id=? AND c.term_id=? AND c.status='published'
      ORDER BY c.published_at DESC`,
  ).all(req.session.learner_id, t.id);
  res.json({
    term: { id: t.id, name: t.name },
    comments: rows.map((c) => {
      let evidence = [];
      try { evidence = JSON.parse(c.evidence || '[]'); } catch { evidence = []; }
      return {
        id: c.id, type: c.type, subject: c.subject || '', authorName: c.author_name || '老师',
        content: c.content, evidence: Array.isArray(evidence) ? evidence : [],
        publishedAt: c.published_at || '',
      };
    }),
  });
});

r.get('/feedback', (req, res) => {
  const learner = db.prepare('SELECT group_id, school_id FROM learners WHERE id=?').get(req.session.learner_id);
  if (!learner?.group_id) return res.json({ campaigns: [] });
  const t = currentTerm(learner.school_id);
  const rows = db.prepare(
    `SELECT c.*, s.name AS teacher_name, g.name AS group_name
       FROM feedback_campaigns c
       LEFT JOIN staff_users s ON s.id=c.teacher_id
       LEFT JOIN learner_groups g ON g.id=c.group_id
      WHERE c.group_id=? AND c.term_id=? AND c.school_id=? AND c.status='open'
      ORDER BY c.created_at DESC`,
  ).all(learner.group_id, t.id, learner.school_id);
  const campaigns = rows.map((c) => {
    const hash = respondentHash(c.id, req.session.learner_id);
    const submitted = Boolean(db.prepare(
      'SELECT 1 FROM feedback_responses WHERE campaign_id=? AND respondent_hash=?',
    ).get(c.id, hash));
    return {
      id: c.id, title: c.title, subject: c.subject || '', teacherName: c.teacher_name || '老师',
      groupName: c.group_name || '', questions: publicQuestions(c.questions),
      minResponses: Number(c.min_responses) || 5, startsAt: c.starts_at || '', endsAt: c.ends_at || '',
      submitted, status: c.status,
    };
  });
  res.json({ campaigns });
});

r.post('/feedback/:id', (req, res) => {
  const learner = db.prepare('SELECT id, group_id, school_id, disabled FROM learners WHERE id=?').get(req.session.learner_id);
  if (!learner || learner.disabled) return res.status(403).json({ error: 'learner_disabled' });
  const campaign = db.prepare('SELECT * FROM feedback_campaigns WHERE id=? AND school_id=?').get(req.params.id, learner.school_id);
  if (!campaign) return res.status(404).json({ error: 'not_found' });
  if (campaign.status !== 'open') return res.status(409).json({ error: 'closed', message: '评教已结束' });
  if (campaign.group_id !== learner.group_id) return res.status(403).json({ error: 'forbidden' });
  if (campaign.ends_at && new Date(campaign.ends_at).getTime() < Date.now()) {
    return res.status(409).json({ error: 'closed', message: '评教已结束' });
  }
  const hash = respondentHash(campaign.id, learner.id);
  if (db.prepare('SELECT 1 FROM feedback_responses WHERE campaign_id=? AND respondent_hash=?').get(campaign.id, hash)) {
    return res.status(409).json({ error: 'already_submitted', message: '你已经提交过这份反馈' });
  }
  const questions = publicQuestions(campaign.questions);
  const raw = Array.isArray(req.body?.answers) ? req.body.answers : [];
  const answers = questions.map((q) => {
    const hit = raw.find((a) => String(a?.key) === q.key);
    const value = Number(hit?.value);
    if (!Number.isFinite(value) || value < q.min || value > q.max) return null;
    return { key: q.key, value };
  });
  if (answers.some((a) => !a)) {
    return res.status(400).json({ error: 'answers_incomplete', message: '请完成所有评分题' });
  }
  const comment = String(req.body?.comment || '').trim().slice(0, 1000);
  const id = uid('fr_');
  db.prepare(
    'INSERT INTO feedback_responses(id,campaign_id,answers,comment,respondent_hash,created_at) VALUES(?,?,?,?,?,?)',
  ).run(id, campaign.id, JSON.stringify(answers), comment, hash, nowIso());
  res.status(201).json({ ok: true, submitted: true });
});

export default r;
