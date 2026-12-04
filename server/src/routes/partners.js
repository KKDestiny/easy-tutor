import { Router } from 'express';
import { auth, requireParent } from '../auth.js';
import {
  createExpertDefinition, createThread, deleteExpertDefinition, deleteThread, getThread,
  listLearnerExperts, listPersonas, listThreads, parseExpertSkill, saveLearnerExpertAssignments,
  sendPartnerMessage, setExpertLearnerAssignments, updateExpertDefinition, updateThreadModel,
} from '../partners.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth, requireParent);

function owner(req) {
  return req.staff?.username || req.session?.username || req.session?.role || 'parent';
}

function errorStatus(code) {
  if (code === 'thread_not_found' || code === 'learner_not_found' || code === 'expert_not_found') return 404;
  if (code === 'forbidden') return 403;
  return 400;
}

r.get('/personas', (req, res) => {
  res.json({
    items: listPersonas({
      tenantId: tenantOf(req),
      learnerId: String(req.query.learnerId || ''),
    }),
  });
});

r.get('/learners/:id/experts', (req, res) => {
  try {
    res.json({
      learnerId: req.params.id,
      items: listLearnerExperts({ tenantId: tenantOf(req), learnerId: req.params.id }),
    });
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'expert_list_failed', message: e.message });
  }
});

r.put('/learners/:id/experts', (req, res) => {
  try {
    res.json(saveLearnerExpertAssignments({
      tenantId: tenantOf(req),
      learnerId: req.params.id,
      expertIds: Array.isArray(req.body?.expertIds) ? req.body.expertIds : [],
    }));
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'expert_assign_failed', message: e.message });
  }
});

r.post('/personas', (req, res) => {
  try {
    res.status(201).json(createExpertDefinition({
      name: req.body?.name,
      description: req.body?.description,
      systemPrompt: req.body?.systemPrompt || req.body?.prompt,
      avatar: req.body?.avatar,
    }));
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'expert_create_failed', message: e.message });
  }
});

r.post('/personas/import', (req, res) => {
  try {
    const parsed = parseExpertSkill(
      req.body?.prompt || req.body?.content || '',
      req.body?.name || '导入的教育专家',
    );
    res.status(201).json(createExpertDefinition({
      name: req.body?.name || parsed.name,
      description: req.body?.description || parsed.description,
      systemPrompt: parsed.prompt,
      source: 'imported',
      avatar: req.body?.avatar,
    }));
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'expert_import_failed', message: e.message });
  }
});

r.put('/experts/:id/learners', (req, res) => {
  try {
    res.json(setExpertLearnerAssignments({
      tenantId: tenantOf(req),
      expertId: req.params.id,
      learnerIds: Array.isArray(req.body?.learnerIds) ? req.body.learnerIds : [],
    }));
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'expert_assign_failed', message: e.message });
  }
});

r.patch('/personas/:id', (req, res) => {
  try {
    res.json(updateExpertDefinition(req.params.id, req.body || {}));
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'expert_update_failed', message: e.message });
  }
});

r.delete('/personas/:id', (req, res) => {
  try {
    res.json(deleteExpertDefinition(req.params.id));
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'expert_delete_failed', message: e.message });
  }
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

r.patch('/threads/:id', (req, res) => {
  const thread = getThread(req.params.id);
  if (!thread || thread.ownerRole !== 'parent') return res.status(404).json({ error: 'not_found' });
  try {
    res.json(updateThreadModel({
      threadId: thread.id,
      providerId: req.body?.providerId,
      modelId: req.body?.modelId,
    }));
  } catch (e) {
    res.status(errorStatus(e.code)).json({ error: e.code || 'update_failed', message: e.message });
  }
});

r.post('/threads/:id/messages', async (req, res) => {
  try {
    const out = await sendPartnerMessage({
      threadId: req.params.id,
      content: req.body?.content,
      ownerRole: 'parent',
      providerId: req.body?.providerId,
      modelId: req.body?.modelId,
      skillIds: req.body?.skillIds,
      tenantId: tenantOf(req),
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
