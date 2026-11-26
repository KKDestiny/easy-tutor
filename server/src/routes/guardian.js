import { Router } from 'express';
import { db } from '../db.js';
import { auth, requireGuardian } from '../auth.js';
import { currentTerm, teacherAssignments } from '../school.js';
import { flagsFor, metricsForLearner, studentTimeline } from '../schoolAnalytics.js';

const r = Router();
r.use(auth, requireGuardian);

r.get('/overview', (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(req.session.learner_id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const group = learner.group_id ? db.prepare('SELECT * FROM learner_groups WHERE id=?').get(learner.group_id) : null;
  const assignments = group
    ? db.prepare(
      `SELECT ta.subject, ta.role, s.name AS teacher_name
         FROM teacher_assignments ta LEFT JOIN staff_users s ON s.id=ta.teacher_id
        WHERE ta.group_id=? AND ta.term_id=? ORDER BY ta.role DESC, ta.subject`,
    ).all(group.id, currentTerm().id)
    : [];
  const metrics = metricsForLearner(learner.id);
  const published = db.prepare(
    `SELECT c.*, s.name AS author_name
       FROM semester_comments c LEFT JOIN staff_users s ON s.id=c.author_id
      WHERE c.learner_id=? AND c.status='published' ORDER BY c.published_at DESC`,
  ).all(learner.id).map((c) => {
    let evidence = [];
    try { evidence = JSON.parse(c.evidence || '[]'); } catch { evidence = []; }
    return {
      id: c.id, type: c.type, subject: c.subject || '', authorName: c.author_name || '老师',
      content: c.content, evidence: Array.isArray(evidence) ? evidence : [],
      publishedAt: c.published_at || '',
    };
  });
  res.json({
    term: currentTerm(),
    learner: {
      id: learner.id, name: learner.name, initial: learner.initial, avatar: learner.avatar || '',
      grade: learner.grade, term: learner.term, edition: learner.edition,
    },
    group: group ? { id: group.id, name: group.name, grade: group.grade } : null,
    teachers: assignments.map((a) => ({ subject: a.subject, role: a.role, name: a.teacher_name })),
    metrics, flags: flagsFor(metrics),
    comments: published,
    timeline: studentTimeline(learner.id, 20),
  });
});

export default r;
