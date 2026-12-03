import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-p1-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

let passed = 0;
function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

async function rejectsCode(fn, code, label) {
  try {
    await fn();
  } catch (e) {
    ok(e.code === code, label, `${e.code}: ${e.message}`);
    return;
  }
  ok(false, label, '没有抛出错误');
}

try {
  const { setSetting } = await import('../server/src/db.js');
  const { resolveTeachingTools, buildTeachingTools } = await import('../server/src/teaching/tools.js');
  const { withLearnerLock } = await import('../server/src/agent/locks.js');
  const {
    reserveAgentRun, addAgentUsage, getAgentQuota,
  } = await import('../server/src/agent/quota.js');
  const { runTeachingAgentInProcess } = await import('../server/src/teaching/agent.js');

  ok(JSON.stringify(resolveTeachingTools(['kb_search', 'nope'])) === JSON.stringify(['kb_search']),
    '工具 allowlist 只保留注册工具');
  ok(JSON.stringify(resolveTeachingTools({ allowedTools: ['get_learner_context'] })) === JSON.stringify(['get_learner_context']),
    '工具 allowlist 支持对象形式');
  ok(resolveTeachingTools(null).length === 3, '默认允许三个教学工具');

  const fakePi = { defineTool: (definition) => ({ ...definition, name: definition.name }) };
  const learner = { id: 'lrn_p1', grade: '三年级', term: '上', edition: '人教版' };
  const onlyKb = buildTeachingTools(fakePi, {
    learner, tenantId: 'default', allowedTools: ['kb_search'],
  });
  ok(onlyKb.length === 1 && onlyKb[0].name === 'kb_search', 'buildTeachingTools 只构建允许的工具');
  const onlyContext = buildTeachingTools(fakePi, {
    learner, tenantId: 'default', allowedTools: ['get_learner_context'],
  });
  ok(onlyContext.length === 1 && onlyContext[0].name === 'get_learner_context', '工具 allowlist 可只开上下文');
  ok(buildTeachingTools(fakePi, { learner, allowedTools: [] }).length === 0, '空 allowlist 不构建工具');

  let nestedBusy = false;
  await withLearnerLock({ learnerId: 'lrn_lock', waitMs: 0 }, async () => {
    try {
      await withLearnerLock({ learnerId: 'lrn_lock', waitMs: 0 }, async () => {});
    } catch (e) {
      nestedBusy = e.code === 'agent_busy';
    }
    await withLearnerLock({ learnerId: 'lrn_other', waitMs: 0 }, async () => {});
  });
  ok(nestedBusy, '同一孩子并发进入被 agent_busy 拒绝');
  let reacquired = false;
  await withLearnerLock({ learnerId: 'lrn_lock', waitMs: 0 }, async () => { reacquired = true; });
  ok(reacquired, '锁释放后可再次获取');

  setSetting('agent_quota', {
    dailyRuns: 1, dailyPromptTokens: 1000, dailyCompletionTokens: 1000, dailyCost: 1,
  });
  const first = reserveAgentRun({ tenantId: 'default', learnerId: 'lrn_quota' });
  ok(first.runs === 1, '第一次运行预占配额');
  await rejectsCode(
    async () => reserveAgentRun({ tenantId: 'default', learnerId: 'lrn_quota' }),
    'agent_quota_exceeded',
    '第二次运行被每日次数配额拒绝',
  );
  addAgentUsage({ tenantId: 'default', learnerId: 'lrn_quota', promptTokens: 120, completionTokens: 30 });
  const usage = getAgentQuota({ tenantId: 'default', learnerId: 'lrn_quota' });
  ok(usage.promptTokens === 120 && usage.completionTokens === 30, '配额记录累计 token');
  reserveAgentRun({ tenantId: 'default', learnerId: 'lrn_quota_other' });
  ok(getAgentQuota({ tenantId: 'default', learnerId: 'lrn_quota_other' }).runs === 1, '配额按孩子隔离');

  const p1Learner = { id: 'lrn_p1_guard', grade: '三年级', term: '上', edition: '人教版', name: '守卫' };
  await rejectsCode(
    () => runTeachingAgentInProcess({ learner: p1Learner, message: '你好', allowedTools: [] }),
    'tools_not_allowed',
    '空工具 allowlist 无法启动教学 Agent',
  );
  setSetting('agent_quota', {
    dailyRuns: 0, dailyPromptTokens: 100, dailyCompletionTokens: 100, dailyCost: 1,
  });
  await rejectsCode(
    () => runTeachingAgentInProcess({ learner: { ...p1Learner, id: 'lrn_p1_no_quota' }, message: '你好' }),
    'agent_quota_exceeded',
    '次数配额耗尽时教学 Agent 在调用模型前被拒绝',
  );

  setSetting('agent_quota', {
    dailyRuns: 10, dailyPromptTokens: 100, dailyCompletionTokens: 100, dailyCost: 1,
  });
  reserveAgentRun({ tenantId: 'default', learnerId: 'lrn_token' });
  addAgentUsage({ tenantId: 'default', learnerId: 'lrn_token', promptTokens: 120 });
  await rejectsCode(
    async () => reserveAgentRun({ tenantId: 'default', learnerId: 'lrn_token' }),
    'agent_quota_exceeded',
    'token 超限后拒绝新运行',
  );

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
