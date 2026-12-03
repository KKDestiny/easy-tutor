import { db, getSetting, nowIso } from '../db.js';

const DEFAULT_POLICY = {
  dailyRuns: 100,
  dailyPromptTokens: 200000,
  dailyCompletionTokens: 100000,
  dailyCost: 1,
};

export function agentQuotaPolicy() {
  const raw = getSetting('agent_quota', null);
  const input = raw && typeof raw === 'object' ? raw : {};
  const pick = (key) => {
    const value = Number(input[key]);
    return Number.isFinite(value) && value >= 0 ? value : DEFAULT_POLICY[key];
  };
  return {
    dailyRuns: pick('dailyRuns'),
    dailyPromptTokens: pick('dailyPromptTokens'),
    dailyCompletionTokens: pick('dailyCompletionTokens'),
    dailyCost: pick('dailyCost'),
  };
}

export function quotaPeriodKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function getAgentQuota({ tenantId = 'default', learnerId, policy = null } = {}) {
  const key = quotaPeriodKey();
  const row = db.prepare(
    'SELECT * FROM agent_quotas WHERE tenant_id=? AND learner_id=? AND period_key=?',
  ).get(tenantId, String(learnerId || ''), key);
  return {
    tenantId,
    learnerId,
    periodKey: key,
    runs: Number(row?.runs) || 0,
    promptTokens: Number(row?.prompt_tokens) || 0,
    completionTokens: Number(row?.completion_tokens) || 0,
    cost: Number(row?.cost) || 0,
    policy: policy || agentQuotaPolicy(),
    updatedAt: row?.updated_at || '',
  };
}

function quotaError(message) {
  return Object.assign(new Error(message), { code: 'agent_quota_exceeded' });
}

/** 预占一次运行；配额不足时抛 agent_quota_exceeded。 */
export function reserveAgentRun({ tenantId = 'default', learnerId } = {}) {
  const policy = agentQuotaPolicy();
  const current = getAgentQuota({ tenantId, learnerId, policy });
  if (current.runs >= policy.dailyRuns) {
    throw quotaError(`今天的 Agent 运行次数已用完（${current.runs}/${policy.dailyRuns}）`);
  }
  if (current.promptTokens >= policy.dailyPromptTokens
    || current.completionTokens >= policy.dailyCompletionTokens
    || current.cost >= policy.dailyCost) {
    throw quotaError('今天的 Agent 用量额度已用完');
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO agent_quotas(tenant_id,learner_id,period_key,runs,prompt_tokens,completion_tokens,cost,updated_at)
     VALUES(?,?,?,1,0,0,0,?)
     ON CONFLICT(tenant_id,learner_id,period_key) DO UPDATE SET
       runs=agent_quotas.runs+1,
       updated_at=excluded.updated_at`,
  ).run(tenantId, String(learnerId || ''), current.periodKey, now);
  return { ...current, runs: current.runs + 1, policy };
}

/** 运行结束后追加 token / 成本；不改变运行次数。 */
export function addAgentUsage({
  tenantId = 'default', learnerId, promptTokens = 0, completionTokens = 0, cost = 0,
} = {}) {
  const prompt = Number(promptTokens) || 0;
  const completion = Number(completionTokens) || 0;
  const amount = Number(cost) || 0;
  if (!prompt && !completion && !amount) return getAgentQuota({ tenantId, learnerId });
  const key = quotaPeriodKey();
  const now = nowIso();
  db.prepare(
    `INSERT INTO agent_quotas(tenant_id,learner_id,period_key,runs,prompt_tokens,completion_tokens,cost,updated_at)
     VALUES(?,?,?,0,?,?,?,?)
     ON CONFLICT(tenant_id,learner_id,period_key) DO UPDATE SET
       prompt_tokens=agent_quotas.prompt_tokens+excluded.prompt_tokens,
       completion_tokens=agent_quotas.completion_tokens+excluded.completion_tokens,
       cost=agent_quotas.cost+excluded.cost,
       updated_at=excluded.updated_at`,
  ).run(tenantId, String(learnerId || ''), key, prompt, completion, amount, now);
  return getAgentQuota({ tenantId, learnerId });
}
