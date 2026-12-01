import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import {
  usageApps, usageDaily, usageEntities, usageEntityDetail, usageOptions, usageOverview, usageSystem,
} from '../usage.js';

const r = Router();
r.use(auth, requireParent);

function filters(req) {
  const out = {};
  for (const key of ['scope', 'feature', 'providerId', 'model']) {
    if (req.query[key]) out[key] = String(req.query[key]);
  }
  for (const key of ['from', 'to']) {
    if (!req.query[key]) continue;
    const d = new Date(String(req.query[key]));
    if (!Number.isNaN(d.getTime())) out[key] = d.toISOString();
  }
  return out;
}

r.get('/overview', (req, res) => res.json(usageOverview(filters(req))));
r.get('/entities', (req, res) => res.json(usageEntities(filters(req))));
r.get('/apps', (req, res) => res.json(usageApps(filters(req))));
r.get('/system', (req, res) => res.json(usageSystem(filters(req))));
r.get('/options', (req, res) => res.json(usageOptions()));
r.get('/daily', (req, res) => res.json(usageDaily(req.query.days)));

r.get('/entity', (req, res) => {
  const refId = String(req.query.refId || '');
  if (!refId) return res.status(400).json({ error: 'bad_request', message: 'refId 必填' });
  const scope = String(req.query.scope || 'learner');
  const refTitle = String(req.query.refTitle || '');
  const days = Number(req.query.days) || 30;
  const out = usageEntityDetail(refId, days, scope, refTitle);
  if (!out) return res.status(404).json({ error: 'not_found' });
  res.json(out);
});

export default r;
