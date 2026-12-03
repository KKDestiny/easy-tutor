import { Router } from 'express';
import { auth, requireMode, requireParent } from '../auth.js';
import {
  generatePrep, getPrepCard, listPrepLessons, savePrepNote,
} from '../prep.js';

const r = Router();
r.use(auth, requireParent);

// 备课是家庭模式专属功能；挂在 /api 下的路由器不能用 router-level use，逐路由门禁。
const familyOnly = [requireMode('family')];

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
