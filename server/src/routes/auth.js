import { Router } from 'express';
import { db } from '../db.js';
import {
  auth, checkParentPassword, consumePairCode, createSession, requireParent,
} from '../auth.js';
import { needsSetup } from '../setup.js';

const r = Router();

const publicLearner = (l) => ({
  id: l.id, name: l.name, initial: l.initial, grade: l.grade, term: l.term, edition: l.edition,
  avatar: l.avatar || '', disabled: Boolean(l.disabled),
  dailyLimit: l.daily_limit, usedMinutes: l.used_minutes,
  hours: JSON.parse(l.hours || '[]'), flags: JSON.parse(l.flags || '{}'),
  subjects: JSON.parse(l.subjects || '[]'),
});

r.post('/pair', (req, res) => {
  const learnerId = consumePairCode(req.body?.code);
  if (!learnerId) return res.status(400).json({ error: 'invalid_code' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  if (!learner) return res.status(400).json({ error: 'invalid_code' });
  if (learner.disabled) {
    return res.status(409).json({ error: 'learner_disabled', message: '学习者已禁用，请联系家长' });
  }
  const token = createSession('learner', learnerId);
  res.json({ token, role: 'learner', learner: publicLearner(learner) });
});

r.post('/parent', (req, res) => {
  if (needsSetup()) {
    return res.status(409).json({ error: 'setup_required', message: '首次使用请先设置管理员密码' });
  }
  if (!checkParentPassword(req.body?.password)) {
    return res.status(401).json({ error: 'wrong_password' });
  }
  const token = createSession('parent');
  res.json({ token, role: 'parent' });
});

r.post('/switch', auth, requireParent, (req, res) => {
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(String(req.body?.learnerId || ''));
  if (!learner) return res.status(404).json({ error: 'learner_not_found' });
  if (learner.disabled) {
    return res.status(409).json({ error: 'learner_disabled', message: '学习者已禁用，请先在用户管理中启用' });
  }
  const token = createSession('learner', learner.id);
  res.json({ token, role: 'learner', learner: publicLearner(learner) });
});

r.get('/me', auth, (req, res) => {
  if (req.session.role === 'parent') return res.json({ role: 'parent' });
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(req.session.learner_id);
  if (!learner) return res.status(401).json({ error: 'learner_not_found' });
  res.json({ role: 'learner', learner: publicLearner(learner) });
});

r.post('/logout', auth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.session.token);
  res.json({ ok: true });
});

export default r;
