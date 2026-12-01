import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import { kbSearchDebug, kbStats, listSources, syncAllSources } from '../kb/index.js';

const r = Router();
r.use(auth, requireParent);

r.get('/overview', (req, res) => {
  res.json({
    ...kbStats(),
    sources: listSources({ limit: 300 }),
  });
});

r.post('/rebuild', (req, res) => {
  const out = syncAllSources();
  res.json({ ok: true, ...out, ...kbStats() });
});

r.get('/search', (req, res) => {
  const query = String(req.query.q || '').trim();
  if (!query) return res.status(400).json({ error: 'query_required', message: '请输入检索词' });
  const out = kbSearchDebug(query, {
    subject: String(req.query.subject || ''),
    grade: String(req.query.grade || ''),
    term: String(req.query.term || ''),
    edition: String(req.query.edition || ''),
    lessonId: String(req.query.lessonId || ''),
    kind: String(req.query.kind || ''),
  }, {
    limit: req.query.limit,
    usedIn: 'kb.admin.search',
  });
  res.json(out);
});

export default r;
