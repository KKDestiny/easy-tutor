import { db, nowIso, uid } from '../db.js';
import { appendEvent, jsonText, listEvents, parseJson } from './events.js';

const RUNTIMES = new Set(['pi', 'native']);
const STATUSES = new Set(['running', 'done', 'failed', 'cancelled']);
const SPACES = new Set(['family', 'school']);

function text(value, max = 120) {
  return String(value ?? '').trim().slice(0, max);
}

function runtimeOf(value) {
  const runtime = text(value, 40);
  return RUNTIMES.has(runtime) ? runtime : 'native';
}

function statusOf(value, fallback = 'running') {
  const status = text(value, 20);
  return STATUSES.has(status) ? status : fallback;
}

function spaceOf(value) {
  const space = text(value, 20);
  return SPACES.has(space) ? space : 'family';
}

function intOf(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
}

function moneyOf(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 1e6) / 1e6 : 0;
}

function serialize(row) {
  if (!row) return null;
  return {
    id: row.id,
    runtime: row.runtime,
    capability: row.capability,
    space: row.space,
    tenantId: row.tenant_id || '',
    agentInstanceId: row.agent_instance_id || '',
    threadId: row.thread_id || '',
    definitionVersion: Number(row.definition_version) || 0,
    learnerId: row.learner_id,
    status: row.status,
    input: parseJson(row.input, {}),
    output: parseJson(row.output, {}),
    error: row.error,
    providerId: row.provider_id,
    providerName: row.provider_name,
    model: row.model,
    promptTokens: Number(row.prompt_tokens) || 0,
    completionTokens: Number(row.completion_tokens) || 0,
    cost: Number(row.cost) || 0,
    traceId: row.trace_id,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    createdAt: row.created_at,
  };
}

/** 新建一次 Agent 运行。上层主动调用；自动写一条 start 事件。 */
export function createRun({
  runtime = 'native',
  capability = '',
  space = 'family',
  tenantId = 'default',
  learnerId = '',
  input = {},
  traceId = '',
  providerId = '',
  providerName = '',
  model = '',
} = {}) {
  const id = uid('ar_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO agent_runs(
       id,runtime,capability,space,tenant_id,learner_id,status,input,output,error,
       provider_id,provider_name,model,prompt_tokens,completion_tokens,cost,
       trace_id,started_at,finished_at,created_at
     ) VALUES(?,?,?,?,?,?,'running',?,'','',?,'','',0,0,0,?,?,'',?)`,
  ).run(
    id,
    runtimeOf(runtime),
    text(capability, 80),
    spaceOf(space),
    text(tenantId, 80) || 'default',
    text(learnerId, 80),
    jsonText(input),
    text(providerId, 64),
    text(traceId, 120),
    now,
    now,
  );
  appendEvent(id, 'start', {
    runtime: runtimeOf(runtime),
    capability: text(capability, 80),
    space: spaceOf(space),
    learnerId: text(learnerId, 80),
  });
  return getRun(id);
}

/** 结束一次运行；done / failed / cancelled 都会写一条终态事件。 */
export function finishRun(id, {
  status = 'done',
  output = null,
  error = '',
  providerId,
  providerName,
  model,
  promptTokens,
  completionTokens,
  cost,
} = {}) {
  const current = db.prepare('SELECT * FROM agent_runs WHERE id=?').get(String(id || ''));
  if (!current) return null;
  const requested = text(status, 20);
  const finalStatus = ['done', 'failed', 'cancelled'].includes(requested) ? requested : 'done';
  const now = nowIso();
  db.prepare(
    `UPDATE agent_runs SET
       status=?, output=?, error=?,
       provider_id=?, provider_name=?, model=?,
       prompt_tokens=?, completion_tokens=?, cost=?,
       finished_at=?
     WHERE id=?`,
  ).run(
    finalStatus,
    jsonText(output ?? {}),
    String(error || '').slice(0, 4000),
    providerId == null ? current.provider_id : text(providerId, 64),
    providerName == null ? current.provider_name : text(providerName, 80),
    model == null ? current.model : text(model, 160),
    promptTokens == null ? Number(current.prompt_tokens) || 0 : intOf(promptTokens),
    completionTokens == null ? Number(current.completion_tokens) || 0 : intOf(completionTokens),
    cost == null ? Number(current.cost) || 0 : moneyOf(cost),
    now,
    current.id,
  );
  appendEvent(current.id, finalStatus === 'failed' ? 'error' : 'done', {
    status: finalStatus,
    error: String(error || '').slice(0, 2000),
  });
  return getRun(current.id);
}

/** 只更新模型/用量信息，供流式结束后补账；不改变状态。 */
export function updateRunUsage(id, {
  providerId,
  providerName,
  model,
  promptTokens,
  completionTokens,
  cost,
} = {}) {
  const current = db.prepare('SELECT * FROM agent_runs WHERE id=?').get(String(id || ''));
  if (!current) return null;
  db.prepare(
    `UPDATE agent_runs SET provider_id=?, provider_name=?, model=?,
       prompt_tokens=?, completion_tokens=?, cost=? WHERE id=?`,
  ).run(
    providerId == null ? current.provider_id : text(providerId, 64),
    providerName == null ? current.provider_name : text(providerName, 80),
    model == null ? current.model : text(model, 160),
    promptTokens == null ? Number(current.prompt_tokens) || 0 : intOf(promptTokens),
    completionTokens == null ? Number(current.completion_tokens) || 0 : intOf(completionTokens),
    cost == null ? Number(current.cost) || 0 : moneyOf(cost),
    current.id,
  );
  return getRun(current.id);
}

export function getRun(id) {
  return serialize(db.prepare('SELECT * FROM agent_runs WHERE id=?').get(String(id || '')));
}

export function getRunWithEvents(id, { after = 0, limit = 500 } = {}) {
  const run = getRun(id);
  if (!run) return null;
  return { run, events: listEvents(run.id, { after, limit }) };
}

/** 管理端列表；所有过滤条件都可选，默认最近 50 条。 */
export function listRuns({
  runtime = '',
  capability = '',
  status = '',
  space = '',
  tenantId = '',
  learnerId = '',
  limit = 50,
  offset = 0,
} = {}) {
  const clauses = [];
  const params = [];
  if (tenantId) { clauses.push('tenant_id=?'); params.push(text(tenantId, 80)); }
  if (runtime) { clauses.push('runtime=?'); params.push(text(runtime, 40)); }
  if (capability) { clauses.push('capability=?'); params.push(text(capability, 80)); }
  if (status) { clauses.push('status=?'); params.push(text(status, 20)); }
  if (space) { clauses.push('space=?'); params.push(text(space, 20)); }
  if (learnerId) { clauses.push('learner_id=?'); params.push(text(learnerId, 80)); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const take = Math.min(100, Math.max(1, Number(limit) || 50));
  const skip = Math.max(0, Number(offset) || 0);
  const total = Number(
    db.prepare(`SELECT COUNT(*) AS c FROM agent_runs ${where}`).get(...params).c,
  ) || 0;
  const rows = db.prepare(
    `SELECT * FROM agent_runs ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
  ).all(...params, take, skip);
  return { items: rows.map(serialize), total, limit: take, offset: skip };
}

export const AGENT_RUNTIMES = [...RUNTIMES];
export const AGENT_STATUSES = [...STATUSES];
