import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import { getResearchReport, listResearchReports, runResearch } from '../research.js';

const r = Router();
r.use(auth, requireParent);

function owner(req) {
  return req.staff?.username || req.session?.username || req.session?.role || 'parent';
}

r.get('/', (req, res) => {
  res.json({
    items: listResearchReports({
      limit: req.query.limit,
      learnerId: req.query.learnerId,
    }),
  });
});

r.post('/', async (req, res) => {
  try {
    const out = await runResearch({
      query: req.body?.query,
      learnerId: String(req.body?.learnerId || ''),
      subject: String(req.body?.subject || ''),
      grade: String(req.body?.grade || ''),
      term: String(req.body?.term || ''),
      edition: String(req.body?.edition || ''),
      owner: owner(req),
    });
    res.status(201).json(out);
  } catch (e) {
    const status = e.code === 'query_required' ? 400
      : e.code === 'learner_not_found' ? 404
        : 500;
    res.status(status).json({ error: e.code || 'research_failed', message: e.message });
  }
});

r.get('/:id', (req, res) => {
  const out = getResearchReport(req.params.id);
  if (!out) return res.status(404).json({ error: 'not_found' });
  res.json(out);
});

export default r;
