import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import { AGENT_RUNTIMES, AGENT_STATUSES, getRunWithEvents, listRuns } from '../agent/runs.js';
import { supervisor } from '../agent/supervisor.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth, requireParent);

function one(value, max = 80) {
  return String(value ?? '').trim().slice(0, max);
}

r.get('/health', async (req, res, next) => {
  try {
    res.json(await supervisor.status());
  } catch (e) {
    next(e);
  }
});

r.post('/runtimes/:name/restart', async (req, res, next) => {
  try {
    const name = one(req.params.name, 40);
    if (!supervisor.get(name)) return res.status(404).json({ error: 'runtime_not_found' });
    const worker = await supervisor.restart(name);
    res.json({ ok: true, runtime: await supervisor.health(worker.name) });
  } catch (e) {
    next(e);
  }
});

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
    tenantId: tenantOf(req),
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
  if (!out || out.run.tenantId !== tenantOf(req)) return res.status(404).json({ error: 'not_found' });
  res.json(out);
});

export default r;
