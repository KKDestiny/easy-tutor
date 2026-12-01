import { Router } from 'express';
import { db } from '../db.js';
import { auth, canAccessLearner, requireParent } from '../auth.js';
import {
  learnerContext, listFacts, setFactStatus, upsertFact,
} from '../learner/memory.js';

const r = Router();
r.use(auth);

function learnerOr404(id) {
  return db.prepare('SELECT * FROM learners WHERE id=?').get(String(id || '')) || null;
}

r.get('/learners/:id/memory', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = learnerOr404(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const context = learnerContext(learner, { type: 'memory.view' });
  res.json({
    ...context,
    facts: listFacts(learner.id),
    confirmedFacts: listFacts(learner.id, { status: 'confirmed' }),
    candidateFacts: listFacts(learner.id, { status: 'candidate' }),
  });
});

r.post('/learners/:id/memory/facts', requireParent, (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = learnerOr404(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  const key = String(req.body?.key || '').trim();
  const value = String(req.body?.value || '').trim();
  if (!key || !value) return res.status(400).json({ error: 'bad_request', message: 'key 和 value 必填' });
  const id = upsertFact({
    learnerId: learner.id,
    domain: String(req.body?.domain || 'preference'),
    key,
    value,
    confidence: Number(req.body?.confidence) || 1,
    status: 'confirmed',
    source: 'parent',
  });
  res.status(201).json({ id, facts: listFacts(learner.id) });
});

r.patch('/learners/:id/memory/facts/:factId', requireParent, (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const status = String(req.body?.status || '');
  if (!['candidate', 'confirmed', 'retired'].includes(status)) {
    return res.status(400).json({ error: 'bad_status', message: 'status 不正确' });
  }
  const ok = setFactStatus(req.params.id, req.params.factId, status);
  if (!ok) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true, facts: listFacts(req.params.id) });
});

export default r;
