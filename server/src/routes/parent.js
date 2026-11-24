import { Router } from 'express';
import { db } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { getLlmSettings, saveLlmSettings, testLlmProvider } from '../llm.js';

const r = Router();
r.use(auth, requireParent);

r.get('/models', (req, res) => res.json(getLlmSettings()));

r.put('/models', (req, res) => {
  try {
    res.json(saveLlmSettings(req.body));
  } catch (e) {
    res.status(e.status || 400).json({ error: 'bad_request', message: e.message });
  }
});

r.post('/models/test', async (req, res) => {
  try {
    res.json(await testLlmProvider(req.body));
  } catch (e) {
    res.status(e.status || 400).json({ error: 'test_failed', message: e.message });
  }
});

r.get('/audit', (req, res) => {
  const limit = Math.min(200, Number(req.query.limit) || 50);
  const rows = db.prepare(
    `SELECT e.*, l.name AS learner_name FROM events e
       LEFT JOIN learners l ON l.id = e.learner_id
      ORDER BY e.created_at DESC LIMIT ?`,
  ).all(limit);
  res.json(rows.map((e) => ({
    id: e.id, learnerId: e.learner_id, learnerName: e.learner_name,
    actor: e.actor, type: e.type, payload: JSON.parse(e.payload || '{}'), createdAt: e.created_at,
  })));
});

export default r;
