import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import { generatePrep, getPrepCard, listPrepLessons, savePrepNote } from '../prep.js';

const r = Router();
r.use(auth, requireParent);

r.get('/learners/:id/prep', (req, res) => {
  const subject = req.query.subject ? String(req.query.subject) : '';
  res.json(listPrepLessons(req.params.id, subject));
});

r.get('/learners/:id/prep/:lessonId', (req, res) => {
  const out = getPrepCard(req.params.id, req.params.lessonId);
  if (!out) return res.status(404).json({ error: 'not_prepared' });
  res.json(out);
});

r.post('/learners/:id/prep/:lessonId/generate', async (req, res, next) => {
  try {
    const out = await generatePrep(req.params.id, req.params.lessonId);
    if (!out) return res.status(404).json({ error: 'lesson_not_found' });
    res.json(out);
  } catch (e) {
    next(e);
  }
});

r.put('/learners/:id/prep/:lessonId/note', (req, res) => {
  const ok = savePrepNote(req.params.id, req.params.lessonId, req.body?.note);
  if (!ok) return res.status(404).json({ error: 'not_prepared' });
  res.json({ ok: true });
});

export default r;
