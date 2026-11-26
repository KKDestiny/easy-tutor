import { Router } from 'express';
import { db } from '../db.js';
import { auth, requireResearcher } from '../auth.js';
import { schoolById, staffSchoolIds } from '../school.js';

const r = Router();
r.use(auth, requireResearcher);

r.get('/overview', (req, res) => {
  const allowed = staffSchoolIds(req.staff);
  const rows = allowed.length
    ? db.prepare(`SELECT * FROM schools WHERE id IN (${allowed.map(() => '?').join(',')}) ORDER BY created_at`).all(...allowed)
    : [];
  const schools = rows.map((school) => {
    const studentCount = Number(db.prepare('SELECT COUNT(*) AS c FROM learners WHERE school_id=?').get(school.id)?.c) || 0;
    const teacherCount = Number(db.prepare("SELECT COUNT(*) AS c FROM staff_users WHERE school_id=? AND role='teacher' AND disabled=0").get(school.id)?.c) || 0;
    const classCount = Number(db.prepare('SELECT COUNT(*) AS c FROM learner_groups WHERE school_id=?').get(school.id)?.c) || 0;
    const publishedComments = Number(db.prepare("SELECT COUNT(*) AS c FROM semester_comments WHERE school_id=? AND status='published'").get(school.id)?.c) || 0;
    const feedbackResponses = Number(db.prepare(
      `SELECT COUNT(*) AS c FROM feedback_responses r
         JOIN feedback_campaigns f ON f.id=r.campaign_id WHERE f.school_id=?`,
    ).get(school.id)?.c) || 0;
    const researchProjects = Number(db.prepare('SELECT COUNT(*) AS c FROM research_projects WHERE school_id=?').get(school.id)?.c) || 0;
    return {
      id: school.id, name: school.name, code: school.code || '',
      studentCount, teacherCount, classCount, publishedComments, feedbackResponses, researchProjects,
    };
  });
  const totals = schools.reduce((acc, s) => ({
    schools: acc.schools + 1,
    students: acc.students + s.studentCount,
    teachers: acc.teachers + s.teacherCount,
    classes: acc.classes + s.classCount,
    publishedComments: acc.publishedComments + s.publishedComments,
    feedbackResponses: acc.feedbackResponses + s.feedbackResponses,
    researchProjects: acc.researchProjects + s.researchProjects,
  }), { schools: 0, students: 0, teachers: 0, classes: 0, publishedComments: 0, feedbackResponses: 0, researchProjects: 0 });
  res.json({
    viewer: { id: req.staff.id, name: req.staff.name, role: req.session.role },
    schools,
    totals,
    note: '区域视图只展示授权学校的聚合数据，不包含学生个人信息与评教原始回答。',
  });
});

r.get('/schools/:id', (req, res) => {
  const allowed = staffSchoolIds(req.staff);
  const school = schoolById(req.params.id);
  if (!school || !allowed.includes(school.id)) return res.status(404).json({ error: 'not_found' });
  const classes = db.prepare(
    `SELECT g.id, g.name, g.grade,
            (SELECT COUNT(*) FROM learners l WHERE l.group_id=g.id) AS student_count
       FROM learner_groups g WHERE g.school_id=? ORDER BY g.grade, g.name`,
  ).all(school.id).map((g) => ({
    id: g.id, name: g.name, grade: g.grade, studentCount: Number(g.student_count) || 0,
  }));
  const subjects = db.prepare(
    `SELECT subject, COUNT(*) AS c FROM teacher_assignments WHERE school_id=? AND role='subject' GROUP BY subject ORDER BY c DESC`,
  ).all(school.id).map((x) => ({ subject: x.subject, teachers: Number(x.c) || 0 }));
  res.json({
    school: { id: school.id, name: school.name, code: school.code || '' },
    classes, subjects,
  });
});

export default r;
