import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import {
  createThread, deleteThread, getThread, listPersonas, listThreads, sendPartnerMessage,
} from '../partners.js';

const r = Router();
r.use(auth, requireParent);

function owner(req) {
  return req.staff?.username || req.session?.username || req.session?.role || 'parent';
}

function errorStatus(code) {
  if (code === 'thread_not_found' || code === 'learner_not_found') return 404;
  if (code === 'forbidden') return 403;
  return 400;
}

r.get('/personas', (req, res) => {
  res.json({ items: listPersonas() });
});

r.get('/threads', (req, res) => {
  res.json({
    items: listThreads({
      ownerRole: 'parent',
      learnerId: req.query.learnerId,
      limit: req.query.limit,
    }),
  });
});

r.post('/threads', (req, res) => {
  try {
    res.status(201).json(createThread({
      personaKey: req.body?.personaKey,
      learnerId: String(req.body?.learnerId || ''),
      title: req.body?.title,
      ownerRole: 'parent',
      ownerName: owner(req),
    }));
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'create_failed', message: e.message });
  }
});

r.get('/threads/:id', (req, res) => {
  const out = getThread(req.params.id);
  if (!out || out.ownerRole !== 'parent') return res.status(404).json({ error: 'not_found' });
  res.json(out);
});

r.post('/threads/:id/messages', async (req, res) => {
  try {
    const out = await sendPartnerMessage({
      threadId: req.params.id,
      content: req.body?.content,
      ownerRole: 'parent',
    });
    res.status(201).json(out);
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'message_failed', message: e.message });
  }
});

r.delete('/threads/:id', (req, res) => {
  const thread = getThread(req.params.id);
  if (!thread || thread.ownerRole !== 'parent') return res.status(404).json({ error: 'not_found' });
  deleteThread(thread.id);
  res.json({ ok: true });
});

export default r;
