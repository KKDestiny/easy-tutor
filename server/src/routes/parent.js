import { Router } from 'express';
import { db, logEvent, setSetting } from '../db.js';
import { auth, checkParentPassword, requireParent } from '../auth.js';
import { hashPassword } from '../passwords.js';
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

r.put('/password', (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  if (!currentPassword) {
    return res.status(400).json({ error: 'bad_request', message: '请输入当前密码' });
  }
  if (!checkParentPassword(currentPassword)) {
    return res.status(400).json({ error: 'wrong_current_password', message: '当前密码不正确' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'bad_request', message: '新密码至少需要 6 位' });
  }
  if (newPassword.length > 128) {
    return res.status(400).json({ error: 'bad_request', message: '新密码不能超过 128 位' });
  }
  if (checkParentPassword(newPassword)) {
    return res.status(400).json({ error: 'bad_request', message: '新密码不能与当前密码相同' });
  }

  setSetting('admin_password', hashPassword(newPassword));
  const revokedSessions = db.prepare(
    "DELETE FROM sessions WHERE role='parent' AND token <> ?",
  ).run(req.session.token).changes;
  logEvent({
    actor: 'parent',
    type: 'admin.password.change',
    payload: { revokedSessions },
  });
  res.json({ ok: true, revokedSessions });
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
