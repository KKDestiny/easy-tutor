import { Router } from 'express';
import { db } from '../db.js';
import { auth, canAccessLearner, requireParent } from '../auth.js';
import {
  learnerContext, listFacts, setFactStatus, upsertFact,
} from '../learner/memory.js';
import { generateFactCandidates } from '../learner/factCandidates.js';
import { buildMemoryExport, clearLearnerMemory, listMemoryEvents } from '../agentPlatform/memory.js';
import { tenantOf } from '../tenant.js';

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

// 从练习证据与知识点状态整理候选事实；确认前不会进入 AI 教学上下文。
r.post('/learners/:id/memory/candidates/generate', requireParent, async (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  const learner = learnerOr404(req.params.id);
  if (!learner) return res.status(404).json({ error: 'not_found' });
  try {
    const out = await generateFactCandidates(learner, { limit: req.body?.limit });
    res.json(out);
  } catch (e) {
    const status = e.code === 'learner_required' ? 400 : 500;
    res.status(status).json({ error: e.code || 'memory_candidates_failed', message: e.message });
  }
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

r.get('/learners/:id/memory/events', (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  res.json({
    items: listMemoryEvents({
      tenantId: tenantOf(req),
      learnerId: req.params.id,
      limit: req.query.limit,
    }),
  });
});

r.get('/learners/:id/memory/export', requireParent, (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  try {
    res.json(buildMemoryExport({ tenantId: tenantOf(req), learnerId: req.params.id }));
  } catch (e) {
    const status = e.code === 'learner_not_found' ? 404 : 500;
    res.status(status).json({ error: e.code || 'memory_export_failed', message: e.message });
  }
});

r.delete('/learners/:id/memory', requireParent, (req, res) => {
  if (!canAccessLearner(req, req.params.id)) return res.status(403).json({ error: 'forbidden' });
  if (String(req.body?.confirm || '') !== 'CLEAR') {
    return res.status(400).json({ error: 'confirm_required', message: '请输入 CLEAR 确认清空记忆' });
  }
  try {
    res.json(clearLearnerMemory({
      tenantId: tenantOf(req),
      learnerId: req.params.id,
      includeTranscripts: Boolean(req.body?.includeTranscripts),
    }));
  } catch (e) {
    const status = e.code === 'learner_not_found' ? 404 : 500;
    res.status(status).json({ error: e.code || 'memory_clear_failed', message: e.message });
  }
});

export default r;
