import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import {
  deleteCreativeProject, generateCreativeProject, getCreativeProject, listCreativeProjects,
} from '../creative.js';
import { generateSceneArt } from '../creativeArt.js';

const r = Router();
r.use(auth, requireParent);

function owner(req) {
  return req.staff?.username || req.session?.username || req.session?.role || 'parent';
}

r.get('/projects', (req, res) => {
  res.json({
    items: listCreativeProjects({ limit: req.query.limit, learnerId: req.query.learnerId }),
  });
});

r.post('/projects', async (req, res) => {
  try {
    res.status(201).json(await generateCreativeProject({
      topic: req.body?.topic,
      subject: String(req.body?.subject || ''),
      grade: String(req.body?.grade || ''),
      learnerId: String(req.body?.learnerId || ''),
      owner: owner(req),
    }));
  } catch (e) {
    const status = e.code === 'topic_required' ? 400
      : e.code === 'learner_not_found' ? 404 : 500;
    res.status(status).json({ error: e.code || 'creative_failed', message: e.message });
  }
});

r.post('/projects/:id/scenes/:index/art', async (req, res) => {
  try {
    res.json(await generateSceneArt(req.params.id, req.params.index));
  } catch (e) {
    const status = e.code === 'project_not_found' || e.code === 'scene_not_found' ? 404 : 500;
    res.status(status).json({ error: e.code || 'art_failed', message: e.message });
  }
});

r.get('/projects/:id', (req, res) => {
  const out = getCreativeProject(req.params.id);
  if (!out) return res.status(404).json({ error: 'not_found' });
  res.json(out);
});

r.delete('/projects/:id', (req, res) => {
  if (!deleteCreativeProject(req.params.id)) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true });
});

export default r;
