import { Router } from 'express';
import { auth, requireMode, requireParent } from '../auth.js';
import {
  generatePrep, generatePrepByGrade, getPrepCard, listPrepLessons, listPrepLessonsByGrade, savePrepNote,
} from '../prep.js';

const r = Router();
r.use(auth, requireParent);

// 备课是家庭模式专属功能；挂在 /api 下的路由器不能用 router-level use，逐路由门禁。
const familyOnly = [requireMode('family')];

/* 按年级/学期/版本备课：不依赖任何孩子档案。 */
r.get('/prep/lessons', familyOnly, (req, res) => {
  const grade = String(req.query.grade || '').trim();
  const term = req.query.term === '下' ? '下' : '上';
  const edition = String(req.query.edition || '人教版').trim().slice(0, 20) || '人教版';
  const subject = req.query.subject ? String(req.query.subject) : '';
  if (!grade) return res.status(400).json({ error: 'grade_required', message: '请选择年级' });
  res.json(listPrepLessonsByGrade(grade, term, edition, subject));
});

r.get('/prep/lessons/:lessonId', familyOnly, (req, res) => {
  const out = getPrepCard(req.params.lessonId);
  if (!out) return res.status(404).json({ error: 'not_prepared' });
  res.json(out);
});

r.post('/prep/lessons/:lessonId/generate', familyOnly, async (req, res, next) => {
  try {
    const grade = String(req.body?.grade || '').trim();
    const term = req.body?.term === '下' ? '下' : '上';
    const edition = String(req.body?.edition || '人教版').trim().slice(0, 20) || '人教版';
    if (!grade) return res.status(400).json({ error: 'grade_required', message: '请选择年级' });
    const out = await generatePrepByGrade({ grade, term, edition, lessonId: req.params.lessonId });
    if (!out) return res.status(404).json({ error: 'lesson_not_found', message: '这节课不在所选年级/学期/版本中' });
    res.json(out);
  } catch (e) {
    next(e);
  }
});

r.put('/prep/lessons/:lessonId/note', familyOnly, (req, res) => {
  const ok = savePrepNote(req.params.lessonId, req.body?.note);
  if (!ok) return res.status(404).json({ error: 'not_prepared' });
  res.json({ ok: true });
});

r.get('/learners/:id/prep', familyOnly, (req, res) => {
  const subject = req.query.subject ? String(req.query.subject) : '';
  res.json(listPrepLessons(req.params.id, subject, {
    grade: String(req.query.grade || '').trim(),
    term: req.query.term === '下' ? '下' : (req.query.term === '上' ? '上' : ''),
  }));
});

r.get('/learners/:id/prep/:lessonId', familyOnly, (req, res) => {
  const out = getPrepCard(req.params.lessonId, req.params.id);
  if (!out) return res.status(404).json({ error: 'not_prepared' });
  res.json(out);
});

r.post('/learners/:id/prep/:lessonId/generate', familyOnly, async (req, res, next) => {
  try {
    const out = await generatePrep(req.params.id, req.params.lessonId, {
      grade: String(req.body?.grade || '').trim(),
      term: req.body?.term === '下' ? '下' : (req.body?.term === '上' ? '上' : ''),
    });
    if (!out) return res.status(404).json({ error: 'lesson_not_found' });
    res.json(out);
  } catch (e) {
    next(e);
  }
});

r.put('/learners/:id/prep/:lessonId/note', familyOnly, (req, res) => {
  const ok = savePrepNote(req.params.lessonId, req.body?.note, req.params.id);
  if (!ok) return res.status(404).json({ error: 'not_prepared' });
  res.json({ ok: true });
});

export default r;
