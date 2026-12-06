import { Router } from 'express';
import { auth, requireMode, requireParent } from '../auth.js';
import {
  approveDirective, buildTeacherReview, createDirective, createThread, deleteThread, draftDirective, ensureInstance, getLearnerQuota, getThread,
  listDefinitions, listDirectives, listInstances, listThreads, revokeDirective,
  sendThreadMessage, summarizeThread, syncDefinitionsFromTeachers, tenantOf, updateThreadModel,
} from '../agentPlatform/service.js';
import { listMemoryEvents, proposeThreadMemory } from '../agentPlatform/memory.js';
import { getCanaryConfig, saveCanaryConfig } from '../agent/canary.js';
import {
  createEvalCase, deleteEvalCase, evalSummary, listEvalBatches, listEvalCases,
  listEvalRuns, runEvalBatch, updateEvalCase,
} from '../agent/eval.js';
import {
  activatePlanStep, approvePlan, approvePracticeTask, buildDailyReport, deletePlan,
  discardPracticeTask, generatePlan, generateStepPractice, getCollaboration, getPlan,
  getPracticeTaskQuestions, listPlans, pausePlan, resumePlan, runPlanScheduler,
  setPlanAutonomy, syncPracticeTaskProgress,
} from '../agentPlatform/plans.js';

const r = Router();
r.use(auth, requireMode('family'), requireParent);

function actorOf(req) {
  return req.session?.username || req.session?.role || 'parent';
}

function statusOf(e) {
  if (!e?.code) return 500;
  if (e.code.endsWith('_not_found')) return 404;
  if (e.code === 'agent_quota_exceeded' || e.code === 'agent_busy') return 429;
  if (e.code === 'model_unavailable') return 503;
  if (e.code === 'plan_exists' || e.code === 'step_in_progress' || e.code === 'practice_limit_reached') return 409;
  if (e.code === 'task_pending_review') return 409;
  if (e.code === 'thread_closed' || e.code === 'content_required' || e.code === 'goal_required') return 400;
  return 400;
}

function fail(res, e) {
  const status = statusOf(e);
  return res.status(status).json({
    error: e?.code || 'agent_platform_failed',
    message: e?.message || 'Agent 平台请求失败',
  });
}

r.get('/definitions', (req, res) => {
  try {
    const tenantId = tenantOf(req);
    syncDefinitionsFromTeachers(tenantId);
    res.json({
      items: listDefinitions({
        tenantId,
        type: req.query.type || '',
        subject: req.query.subject || '',
        stage: req.query.stage || '',
        status: req.query.status || 'active',
      }),
    });
  } catch (e) { fail(res, e); }
});

r.get('/quotas/:learnerId', (req, res) => {
  try {
    res.json(getLearnerQuota({ tenantId: tenantOf(req), learnerId: req.params.learnerId }));
  } catch (e) { fail(res, e); }
});

r.get('/instances', (req, res) => {
  try {
    res.json({
      items: listInstances({ tenantId: tenantOf(req), learnerId: req.query.learnerId || '' }),
    });
  } catch (e) { fail(res, e); }
});

r.post('/instances', (req, res) => {
  try {
    const out = ensureInstance({
      tenantId: tenantOf(req),
      learnerId: req.body?.learnerId,
      subject: String(req.body?.subject || ''),
      definitionId: String(req.body?.definitionId || ''),
    });
    res.status(201).json(out);
  } catch (e) { fail(res, e); }
});

r.get('/learners/:id/review', (req, res) => {
  try {
    res.json(buildTeacherReview({
      tenantId: tenantOf(req),
      learnerId: req.params.id,
      subject: req.query.subject || '',
    }));
  } catch (e) { fail(res, e); }
});

r.get('/threads', (req, res) => {
  try {
    res.json({
      items: listThreads({
        tenantId: tenantOf(req),
        learnerId: req.query.learnerId || '',
        status: req.query.status || '',
      }),
    });
  } catch (e) { fail(res, e); }
});

r.post('/threads', (req, res) => {
  try {
    const tenantId = tenantOf(req);
    syncDefinitionsFromTeachers(tenantId);
    const thread = createThread({
      tenantId,
      learnerId: req.body?.learnerId,
      subject: String(req.body?.subject || ''),
      definitionId: String(req.body?.definitionId || ''),
      title: String(req.body?.title || ''),
    });
    res.status(201).json(thread);
  } catch (e) { fail(res, e); }
});

r.get('/threads/:id', (req, res) => {
  try {
    const thread = getThread({ tenantId: tenantOf(req), threadId: req.params.id });
    if (!thread) return res.status(404).json({ error: 'thread_not_found', message: '对话不存在' });
    res.json(thread);
  } catch (e) { fail(res, e); }
});

r.delete('/threads/:id', (req, res) => {
  try {
    res.json(deleteThread({ tenantId: tenantOf(req), threadId: req.params.id }));
  } catch (e) { fail(res, e); }
});

r.patch('/threads/:id', (req, res) => {
  try {
    res.json(updateThreadModel({
      tenantId: tenantOf(req),
      threadId: req.params.id,
      providerId: req.body?.providerId,
      modelId: req.body?.modelId,
    }));
  } catch (e) { fail(res, e); }
});

r.post('/threads/:id/messages', async (req, res) => {
  const streamMode = String(req.query?.stream || '') === '1';
  let closed = false;
  const send = (event, data) => {
    if (closed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  if (streamMode) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.on('close', () => { closed = true; });
  }
  try {
    const out = await sendThreadMessage({
      tenantId: tenantOf(req),
      threadId: req.params.id,
      content: req.body?.content,
      actor: actorOf(req),
      providerId: req.body?.providerId,
      modelId: req.body?.modelId,
      skillIds: req.body?.skillIds,
      onDelta: streamMode ? (text, full) => send('delta', { text, full }) : null,
    });
    if (streamMode) {
      send('done', out);
      res.end();
      return;
    }
    res.status(201).json(out);
  } catch (e) {
    if (streamMode) {
      send('error', { message: e.message || 'AI 老师暂时无法回答' });
      res.end();
      return;
    }
    fail(res, e);
  }
});

r.post('/threads/:id/memory/candidates', (req, res) => {
  try {
    res.status(201).json(proposeThreadMemory({
      tenantId: tenantOf(req), threadId: req.params.id,
    }));
  } catch (e) { fail(res, e); }
});

r.get('/memory/events', (req, res) => {
  try {
    res.json({
      items: listMemoryEvents({
        tenantId: tenantOf(req),
        learnerId: req.query.learnerId || '',
        limit: req.query.limit,
      }),
    });
  } catch (e) { fail(res, e); }
});

r.post('/threads/:id/summarize', (req, res) => {
  try {
    res.status(201).json(summarizeThread({
      tenantId: tenantOf(req), threadId: req.params.id,
    }));
  } catch (e) { fail(res, e); }
});

r.get('/directives', (req, res) => {
  try {
    res.json({
      items: listDirectives({
        tenantId: tenantOf(req),
        learnerId: req.query.learnerId || '',
        subject: req.query.subject || '',
        status: req.query.status || '',
      }),
    });
  } catch (e) { fail(res, e); }
});

r.post('/directives/draft', (req, res) => {
  try {
    res.status(201).json(draftDirective({
      tenantId: tenantOf(req),
      learnerId: req.body?.learnerId,
      subject: String(req.body?.subject || ''),
      threadId: String(req.body?.threadId || ''),
      goal: req.body?.goal,
    }));
  } catch (e) { fail(res, e); }
});

r.post('/directives', (req, res) => {
  try {
    res.status(201).json(createDirective({
      tenantId: tenantOf(req),
      learnerId: req.body?.learnerId,
      subject: String(req.body?.subject || ''),
      createdBy: actorOf(req),
      goal: req.body?.goal,
      focusSkills: req.body?.focusSkills,
      strategy: req.body?.strategy,
      cadence: req.body?.cadence,
      durationDays: req.body?.durationDays,
      successCriteria: req.body?.successCriteria,
      boundaries: req.body?.boundaries,
      definitionVersion: req.body?.definitionVersion,
    }));
  } catch (e) { fail(res, e); }
});

r.post('/directives/:id/approve', (req, res) => {
  try {
    res.json(approveDirective({
      tenantId: tenantOf(req),
      directiveId: req.params.id,
      approvedBy: actorOf(req),
    }));
  } catch (e) { fail(res, e); }
});

r.post('/directives/:id/revoke', (req, res) => {
  try {
    res.json(revokeDirective({ tenantId: tenantOf(req), directiveId: req.params.id }));
  } catch (e) { fail(res, e); }
});

/* ---------------- P4 多步计划与主动练习 ---------------- */

r.get('/learners/:id/plans/daily-report', (req, res) => {
  try {
    res.json(buildDailyReport({
      tenantId: tenantOf(req),
      learnerId: req.params.id,
      date: req.query.date || '',
    }));
  } catch (e) { fail(res, e); }
});

r.get('/learners/:id/plans', (req, res) => {
  try {
    res.json({
      items: listPlans({
        tenantId: tenantOf(req),
        learnerId: req.params.id,
        subject: req.query.subject || '',
        status: req.query.status || '',
        grade: req.query.grade || '',
        term: req.query.term || '',
      }),
    });
  } catch (e) { fail(res, e); }
});

r.post('/learners/:id/plans', (req, res) => {
  try {
    res.status(201).json(generatePlan({
      tenantId: tenantOf(req),
      learnerId: req.params.id,
      subject: String(req.body?.subject || ''),
      horizonDays: req.body?.horizonDays,
      weeks: req.body?.weeks,
      grade: String(req.body?.grade || ''),
      term: String(req.body?.term || ''),
      createdBy: actorOf(req),
    }));
  } catch (e) { fail(res, e); }
});

r.get('/plans/:id', (req, res) => {
  try {
    const plan = getPlan({ tenantId: tenantOf(req), planId: req.params.id });
    if (!plan) return res.status(404).json({ error: 'plan_not_found', message: '学习计划不存在' });
    res.json(plan);
  } catch (e) { fail(res, e); }
});

r.get('/plans/:id/collaboration', (req, res) => {
  try {
    res.json(getCollaboration({ tenantId: tenantOf(req), planId: req.params.id }));
  } catch (e) { fail(res, e); }
});

r.put('/plans/:id/autonomy', (req, res) => {
  try {
    res.json(setPlanAutonomy({
      tenantId: tenantOf(req),
      planId: req.params.id,
      level: String(req.body?.level || 'guided'),
    }));
  } catch (e) { fail(res, e); }
});

r.post('/plans/:id/approve', (req, res) => {
  try {
    res.json(approvePlan({
      tenantId: tenantOf(req), planId: req.params.id, approvedBy: actorOf(req),
    }));
  } catch (e) { fail(res, e); }
});

r.delete('/plans/:id', (req, res) => {
  try {
    res.json(deletePlan({ tenantId: tenantOf(req), planId: req.params.id }));
  } catch (e) { fail(res, e); }
});

r.post('/plans/:id/pause', (req, res) => {
  try {
    res.json(pausePlan({ tenantId: tenantOf(req), planId: req.params.id }));
  } catch (e) { fail(res, e); }
});

r.post('/plans/:id/resume', (req, res) => {
  try {
    res.json(resumePlan({ tenantId: tenantOf(req), planId: req.params.id }));
  } catch (e) { fail(res, e); }
});

r.post('/plans/:id/sync', (req, res) => {
  try {
    const plan = getPlan({ tenantId: tenantOf(req), planId: req.params.id });
    if (!plan) return res.status(404).json({ error: 'plan_not_found', message: '学习计划不存在' });
    const out = syncPracticeTaskProgress({
      tenantId: tenantOf(req), learnerId: plan.learnerId,
    });
    res.json({ ...out, plan: getPlan({ tenantId: tenantOf(req), planId: plan.id }) });
  } catch (e) { fail(res, e); }
});

r.post('/plans/:id/steps/:stepId/activate', (req, res) => {
  try {
    res.json(activatePlanStep({
      tenantId: tenantOf(req), planId: req.params.id, stepId: req.params.stepId,
    }));
  } catch (e) { fail(res, e); }
});

r.post('/plans/:id/steps/:stepId/practice', async (req, res) => {
  try {
    res.status(201).json(await generateStepPractice({
      tenantId: tenantOf(req),
      planId: req.params.id,
      stepId: req.params.stepId,
      count: req.body?.count,
    }));
  } catch (e) { fail(res, e); }
});

r.get('/plans/:id/tasks/:taskId/questions', (req, res) => {
  try {
    res.json(getPracticeTaskQuestions({
      tenantId: tenantOf(req), planId: req.params.id, taskId: req.params.taskId,
    }));
  } catch (e) { fail(res, e); }
});

r.post('/plans/:id/tasks/:taskId/approve', (req, res) => {
  try {
    res.json(approvePracticeTask({
      tenantId: tenantOf(req), planId: req.params.id, taskId: req.params.taskId,
    }));
  } catch (e) { fail(res, e); }
});

r.post('/plans/:id/tasks/:taskId/discard', (req, res) => {
  try {
    res.json(discardPracticeTask({
      tenantId: tenantOf(req), planId: req.params.id, taskId: req.params.taskId,
    }));
  } catch (e) { fail(res, e); }
});

r.post('/scheduler/run', async (req, res) => {
  try {
    res.json(await runPlanScheduler({ tenantId: tenantOf(req) }));
  } catch (e) { fail(res, e); }
});

/* ---------------- 离线评测 ---------------- */

r.get('/eval/cases', (req, res) => {
  try {
    res.json({
      items: listEvalCases({
        tenantId: tenantOf(req),
        subject: req.query.subject || '',
        enabledOnly: req.query.enabled === '1',
      }),
    });
  } catch (e) { fail(res, e); }
});

r.post('/eval/cases', (req, res) => {
  try {
    res.status(201).json(createEvalCase({ tenantId: tenantOf(req), ...(req.body || {}) }));
  } catch (e) { fail(res, e); }
});

r.patch('/eval/cases/:id', (req, res) => {
  try {
    res.json(updateEvalCase({
      tenantId: tenantOf(req), caseId: req.params.id, patch: req.body || {},
    }));
  } catch (e) { fail(res, e); }
});

r.delete('/eval/cases/:id', (req, res) => {
  try {
    res.json(deleteEvalCase({ tenantId: tenantOf(req), caseId: req.params.id }));
  } catch (e) { fail(res, e); }
});

r.get('/eval/batches', (req, res) => {
  try {
    res.json({ items: listEvalBatches({ tenantId: tenantOf(req), limit: req.query.limit }) });
  } catch (e) { fail(res, e); }
});

r.get('/eval/batches/:id/runs', (req, res) => {
  try {
    res.json({
      items: listEvalRuns({
        tenantId: tenantOf(req), batchId: req.params.id, limit: req.query.limit,
      }),
    });
  } catch (e) { fail(res, e); }
});

r.post('/eval/run', async (req, res) => {
  try {
    res.status(201).json(await runEvalBatch({
      tenantId: tenantOf(req),
      definitionId: String(req.body?.definitionId || ''),
      subject: String(req.body?.subject || ''),
      caseIds: Array.isArray(req.body?.caseIds) ? req.body.caseIds : [],
      limit: req.body?.limit,
    }));
  } catch (e) { fail(res, e); }
});

r.get('/eval/summary', (req, res) => {
  try {
    res.json(evalSummary({ tenantId: tenantOf(req), days: req.query.days }));
  } catch (e) { fail(res, e); }
});

/* ---------------- 灰度（Canary） ---------------- */

r.get('/canary', (req, res) => {
  try {
    res.json(getCanaryConfig(tenantOf(req)));
  } catch (e) { fail(res, e); }
});

r.put('/canary', (req, res) => {
  try {
    res.json(saveCanaryConfig(req.body || {}, tenantOf(req)));
  } catch (e) { fail(res, e); }
});

export default r;
