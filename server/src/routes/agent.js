import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import { AGENT_RUNTIMES, AGENT_STATUSES, getRunWithEvents, listRuns } from '../agent/runs.js';

const r = Router();
r.use(auth, requireParent);

function one(value, max = 80) {
  return String(value ?? '').trim().slice(0, max);
}

r.get('/runs', (req, res) => {
  const runtime = one(req.query.runtime, 40);
  const status = one(req.query.status, 20);
  if (runtime && !AGENT_RUNTIMES.includes(runtime)) {
    return res.status(400).json({ error: 'bad_runtime', message: 'runtime 不正确' });
  }
  if (status && !AGENT_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'bad_status', message: 'status 不正确' });
  }
  res.json(listRuns({
    runtime,
    capability: one(req.query.capability, 80),
    status,
    space: one(req.query.space, 20),
    learnerId: one(req.query.learnerId, 80),
    limit: req.query.limit,
    offset: req.query.offset,
  }));
});

r.get('/runs/:id', (req, res) => {
  const out = getRunWithEvents(req.params.id, {
    after: req.query.after,
    limit: req.query.limit,
  });
  if (!out) return res.status(404).json({ error: 'not_found' });
  res.json(out);
});

export default r;
