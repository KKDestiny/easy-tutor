/**
 * Agent 平台核心服务（单租户 MVP，租户键已预留）。
 *
 * 三层：Definition / Instance / Thread + Run。
 * 专家通过 expert_directives 把教学方针交给老师；老师在线程里执行并回流。
 */
import { db, getSchoolDb, logEvent, nowIso, uid } from '../db.js';
import { chat, chatStream, modelStatus } from '../llm.js';
import { normalizeSkillIds, resolveChatSkills, skillPromptBlock } from '../chatSkills.js';
import { learnerContext } from '../learner/memory.js';
import { kbRetrieve, learnerScope } from '../kb/index.js';
import { createRun, finishRun } from '../agent/runs.js';
import { getAgentQuota, reserveAgentRun } from '../agent/quota.js';
import { withLearnerLock } from '../agent/locks.js';
import { resolveCanary } from '../agent/canary.js';
import { stageOfGrade } from '../aiTeachers.js';
import { DEFAULT_TENANT_ID, tenantOf } from '../tenant.js';

export { DEFAULT_TENANT_ID, tenantOf };

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function clip(value, max = 800) {
  return String(value ?? '').trim().slice(0, max);
}

function arr(value) {
  return Array.isArray(value) ? value : [];
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function addDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Number(days || 0));
  return date.toISOString().slice(0, 10);
}

function spaceOfDb() {
  return db === getSchoolDb() ? 'school' : 'family';
}

/* ---------------- Definition ---------------- */

function definitionSnapshot(row) {
  return {
    id: row.id,
    type: row.type,
    subject: row.subject,
    stage: row.stage,
    name: row.name,
    profession: row.profession,
    description: row.description,
    systemPrompt: row.system_prompt,
    expertise: parseJson(row.expertise, {}),
    toolPolicy: parseJson(row.tool_policy, {}),
    outputPolicy: parseJson(row.output_policy, {}),
    source: row.source,
  };
}

function definitionView(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    type: row.type,
    subject: row.subject,
    stage: row.stage,
    name: row.name,
    profession: row.profession,
    description: row.description,
    expertise: parseJson(row.expertise, {}),
    source: row.source,
    sourceTeacherId: row.source_teacher_id || '',
    status: row.status,
    currentVersion: Number(row.current_version) || 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 把现有 AI 老师同步为 Agent Definition；老师更新时生成新版本，不覆盖旧版本。 */
export function syncDefinitionsFromTeachers(tenantId = DEFAULT_TENANT_ID) {
  const teachers = db.prepare(
    'SELECT * FROM ai_teacher_skills ORDER BY subject, stage, created_at',
  ).all();
  const find = db.prepare(
    'SELECT * FROM agent_definitions WHERE tenant_id=? AND source_teacher_id=?',
  );
  const insert = db.prepare(
    `INSERT INTO agent_definitions(
       id,tenant_id,type,subject,stage,name,profession,description,system_prompt,expertise,
       tool_policy,output_policy,source,source_teacher_id,source_updated_at,current_version,status,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const update = db.prepare(
    `UPDATE agent_definitions SET subject=?,stage=?,name=?,profession=?,description=?,
       system_prompt=?,expertise=?,source_updated_at=?,current_version=?,status=?,updated_at=?
     WHERE id=?`,
  );
  const insertVersion = db.prepare(
    'INSERT OR IGNORE INTO agent_definition_versions(id,definition_id,version,snapshot,created_at) VALUES(?,?,?,?,?)',
  );

  let synced = 0;
  const now = nowIso();
  for (const teacher of teachers) {
    const stamp = teacher.updated_at || teacher.created_at || now;
    const existing = find.get(tenantId, teacher.id);
    const status = teacher.enabled ? 'active' : 'disabled';
    if (!existing) {
      const id = uid('ad_');
      insert.run(
        id, tenantId, 'tutor', teacher.subject, teacher.stage || 'all', teacher.name,
        teacher.profession || '', teacher.description || '', teacher.system_prompt,
        teacher.expertise || '{}', '{}', '{}', 'teacher', teacher.id, stamp,
        1, status, now, now,
      );
      const created = db.prepare('SELECT * FROM agent_definitions WHERE id=?').get(id);
      insertVersion.run(uid('adv_'), id, 1, JSON.stringify(definitionSnapshot(created)), now);
      synced += 1;
      continue;
    }
    if (stamp > (existing.source_updated_at || '') || status !== existing.status) {
      const nextVersion = Number(existing.current_version || 1) + 1;
      update.run(
        teacher.subject, teacher.stage || 'all', teacher.name, teacher.profession || '',
        teacher.description || '', teacher.system_prompt, teacher.expertise || '{}',
        stamp, nextVersion, status, now, existing.id,
      );
      const updated = db.prepare('SELECT * FROM agent_definitions WHERE id=?').get(existing.id);
      insertVersion.run(uid('adv_'), existing.id, nextVersion, JSON.stringify(definitionSnapshot(updated)), now);
      synced += 1;
    }
  }
  return synced;
}

export function listDefinitions({ tenantId = DEFAULT_TENANT_ID, type = '', subject = '', stage = '', status = '' } = {}) {
  const clauses = ['tenant_id=?'];
  const params = [tenantId];
  if (type) { clauses.push('type=?'); params.push(type); }
  if (subject) { clauses.push('subject=?'); params.push(subject); }
  if (stage) { clauses.push("(stage=? OR stage='all')"); params.push(stage); }
  if (status) { clauses.push('status=?'); params.push(status); }
  const rows = db.prepare(
    `SELECT * FROM agent_definitions WHERE ${clauses.join(' AND ')} ORDER BY subject, stage, name`,
  ).all(...params);
  return rows.map(definitionView);
}

function pickDefinition({ tenantId = DEFAULT_TENANT_ID, subject, stage = '', definitionId = '' }) {
  if (definitionId) {
    const row = db.prepare(
      "SELECT * FROM agent_definitions WHERE id=? AND tenant_id=? AND status='active'",
    ).get(definitionId, tenantId);
    if (!row) throw fail('definition_not_found', '没有找到可用的 Agent 定义');
    return row;
  }
  const normalizedStage = stage || '';
  const rows = db.prepare(
    `SELECT * FROM agent_definitions
      WHERE tenant_id=? AND type='tutor' AND subject=? AND status='active'
      ORDER BY CASE WHEN stage=? THEN 0 WHEN stage='all' THEN 1 ELSE 2 END, created_at
      LIMIT 1`,
  ).all(tenantId, String(subject || ''), normalizedStage);
  const row = rows[0];
  if (!row) throw fail('no_definition', `「${subject || '这个学科'}」还没有可用的 Agent 定义`);
  return row;
}

/* ---------------- Instance / Thread ---------------- */

function instanceView(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    learnerId: row.learner_id,
    subject: row.subject,
    definitionId: row.definition_id,
    definitionVersion: Number(row.definition_version) || 1,
    memoryNamespace: row.memory_namespace,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function ensureInstance({
  tenantId = DEFAULT_TENANT_ID, learnerId, subject, definitionId = '',
}) {
  const learner = db.prepare('SELECT * FROM learners WHERE id=? AND tenant_id=?').get(String(learnerId || ''), tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const definition = pickDefinition({
    tenantId, subject, stage: stageOfGrade(learner.grade), definitionId,
  });
  // 灰度只对“平台自动选老师”的入口生效；家长明确指定 Definition 时尊重显式选择。
  const rollout = definitionId ? null : resolveCanary({ tenantId, learnerId: learner.id, subject });
  const canaryRow = rollout?.active
    ? db.prepare(
      "SELECT * FROM agent_definitions WHERE id=? AND tenant_id=? AND status='active'",
    ).get(rollout.definitionId, tenantId)
    : null;
  const activeDefinition = canaryRow || definition;
  let version = Number(definition.current_version) || 1;
  if (canaryRow) {
    const requested = rollout.definitionVersion || Number(canaryRow.current_version) || 1;
    const versionExists = db.prepare(
      'SELECT 1 AS ok FROM agent_definition_versions WHERE definition_id=? AND version=?',
    ).get(canaryRow.id, requested);
    version = versionExists ? requested : (Number(canaryRow.current_version) || 1);
  }
  const canaryMeta = canaryRow ? {
    active: true,
    bucket: rollout.bucket,
    percentage: rollout.percentage,
    definitionId: canaryRow.id,
    definitionVersion: version,
  } : null;
  const existing = db.prepare(
    'SELECT * FROM agent_instances WHERE tenant_id=? AND learner_id=? AND subject=? AND definition_id=?',
  ).get(tenantId, learner.id, String(subject || ''), activeDefinition.id);
  const now = nowIso();
  if (existing) {
    if (Number(existing.definition_version) !== version) {
      db.prepare('UPDATE agent_instances SET definition_version=?, updated_at=? WHERE id=?')
        .run(version, now, existing.id);
      existing.definition_version = version;
      existing.updated_at = now;
    }
    return {
      instance: instanceView(existing),
      definition: definitionView(activeDefinition),
      canary: canaryMeta,
    };
  }
  const id = uid('ai_');
  db.prepare(
    `INSERT INTO agent_instances(
       id,tenant_id,learner_id,subject,definition_id,definition_version,memory_namespace,status,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?, 'active', ?,?)`,
  ).run(
    id, tenantId, learner.id, String(subject || ''), activeDefinition.id, version,
    `learner:${learner.id}:subject:${String(subject || '')}`, now, now,
  );
  return {
    instance: instanceView(db.prepare('SELECT * FROM agent_instances WHERE id=?').get(id)),
    definition: definitionView(activeDefinition),
    canary: canaryMeta,
  };
}

export function listInstances({ tenantId = DEFAULT_TENANT_ID, learnerId = '' } = {}) {
  const clauses = ['tenant_id=?'];
  const params = [tenantId];
  if (learnerId) { clauses.push('learner_id=?'); params.push(learnerId); }
  return db.prepare(
    `SELECT * FROM agent_instances WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC`,
  ).all(...params).map(instanceView);
}

function threadRow({ tenantId, threadId }) {
  return db.prepare(
    `SELECT t.*, i.memory_namespace, i.definition_id
       FROM agent_threads t JOIN agent_instances i ON i.id=t.agent_instance_id
      WHERE t.id=? AND t.tenant_id=?`,
  ).get(String(threadId || ''), tenantId);
}

function messagesOf(threadId, limit = 200) {
  return db.prepare(
    `SELECT * FROM agent_messages WHERE thread_id=? ORDER BY created_at, rowid LIMIT ?`,
  ).all(threadId, Math.max(1, Number(limit) || 200)).map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    citations: parseJson(row.citations, []),
    meta: parseJson(row.meta, {}),
    runId: row.run_id,
    createdAt: row.created_at,
  }));
}

function summariesOf(threadId, limit = 3) {
  return db.prepare(
    'SELECT * FROM agent_thread_summaries WHERE thread_id=? ORDER BY created_at DESC LIMIT ?',
  ).all(threadId, Math.max(1, Number(limit) || 3)).map((row) => ({
    id: row.id,
    summary: row.summary,
    fromMessageId: row.from_message_id,
    toMessageId: row.to_message_id,
    tokenCount: Number(row.token_count) || 0,
    createdAt: row.created_at,
  }));
}

function directiveView(row) {
  if (!row) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    learnerId: row.learner_id,
    subject: row.subject,
    createdBy: row.created_by,
    goal: row.goal,
    focusSkills: parseJson(row.focus_skills, []),
    strategy: parseJson(row.strategy, []),
    cadence: row.cadence,
    durationDays: Number(row.duration_days) || 0,
    successCriteria: parseJson(row.success_criteria, []),
    boundaries: parseJson(row.boundaries, []),
    status: row.status,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function activeDirective({ tenantId = DEFAULT_TENANT_ID, learnerId, subject }) {
  const today = dayKey();
  const row = db.prepare(
    `SELECT * FROM expert_directives
      WHERE tenant_id=? AND learner_id=? AND subject=? AND status='active'
        AND (effective_to='' OR effective_to>=?)
      ORDER BY created_at DESC LIMIT 1`,
  ).get(tenantId, String(learnerId || ''), String(subject || ''), today);
  return row ? directiveView(row) : null;
}

export function getThread({ tenantId = DEFAULT_TENANT_ID, threadId } = {}) {
  const row = threadRow({ tenantId, threadId });
  if (!row) return null;
  const definition = db.prepare('SELECT * FROM agent_definitions WHERE id=?').get(row.definition_id);
  const versionRow = db.prepare(
    'SELECT snapshot FROM agent_definition_versions WHERE definition_id=? AND version=?',
  ).get(row.definition_id, row.definition_version);
  const snapshot = versionRow ? parseJson(versionRow.snapshot, null) : definitionSnapshot(definition);
  return {
    id: row.id,
    tenantId: row.tenant_id,
    learnerId: row.learner_id,
    agentInstanceId: row.agent_instance_id,
    subject: row.subject,
    title: row.title,
    status: row.status,
    providerId: row.provider_id || '',
    modelId: row.model_id || '',
    definitionVersion: Number(row.definition_version) || 1,
    definition: snapshot || definitionView(definition),
    memoryNamespace: row.memory_namespace,
    directive: activeDirective({ tenantId, learnerId: row.learner_id, subject: row.subject }),
    messages: messagesOf(row.id),
    summaries: summariesOf(row.id),
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listThreads({ tenantId = DEFAULT_TENANT_ID, learnerId = '', status = '' } = {}) {
  const clauses = ['t.tenant_id=?'];
  const params = [tenantId];
  if (learnerId) { clauses.push('t.learner_id=?'); params.push(learnerId); }
  if (status) { clauses.push('t.status=?'); params.push(status); }
  return db.prepare(
    `SELECT t.*, d.name AS definition_name, d.subject AS definition_subject, i.definition_id
       FROM agent_threads t
       JOIN agent_instances i ON i.id=t.agent_instance_id
       JOIN agent_definitions d ON d.id=i.definition_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY t.updated_at DESC LIMIT 200`,
  ).all(...params).map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    learnerId: row.learner_id,
    agentInstanceId: row.agent_instance_id,
    subject: row.subject,
    definitionId: row.definition_id,
    title: row.title,
    status: row.status,
    providerId: row.provider_id || '',
    modelId: row.model_id || '',
    definitionName: row.definition_name,
    definitionVersion: Number(row.definition_version) || 1,
    lastMessageAt: row.last_message_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function deleteThread({ tenantId = DEFAULT_TENANT_ID, threadId } = {}) {
  const row = threadRow({ tenantId, threadId });
  if (!row) throw Object.assign(new Error('对话不存在'), { code: 'thread_not_found' });
  // 消息与摘要带 ON DELETE CASCADE，会随主行一起删除。
  db.prepare('DELETE FROM agent_threads WHERE id=? AND tenant_id=?').run(row.id, tenantId);
  return { ok: true, id: row.id };
}

export function createThread({
  tenantId = DEFAULT_TENANT_ID, learnerId, subject, definitionId = '', title = '',
}) {
  const { instance, definition } = ensureInstance({ tenantId, learnerId, subject, definitionId });
  const id = uid('ath_');
  const now = nowIso();
  const resolvedTitle = clip(title, 160) || `${definition.name} · ${subject}`;
  db.prepare(
    `INSERT INTO agent_threads(
       id,tenant_id,learner_id,subject,agent_instance_id,definition_version,title,status,last_message_at,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?, 'open', '', ?,?)`,
  ).run(
    id, tenantId, learnerId, String(subject || ''), instance.id, instance.definitionVersion,
    resolvedTitle, now, now,
  );
  logEvent({
    learnerId, actor: 'parent', type: 'agent.thread.create',
    payload: { threadId: id, subject, definitionId: definition.id, tenantId },
  });
  return getThread({ tenantId, threadId: id });
}

/** 单条对话的模型覆盖；空字符串表示跟随全局默认。 */
export function updateThreadModel({
  tenantId = DEFAULT_TENANT_ID, threadId, providerId = '', modelId = '',
} = {}) {
  const row = threadRow({ tenantId, threadId });
  if (!row) throw fail('thread_not_found', '对话不存在');
  db.prepare('UPDATE agent_threads SET provider_id=?, model_id=? WHERE id=? AND tenant_id=?')
    .run(clip(providerId, 64), clip(modelId, 200), row.id, tenantId);
  logEvent({
    learnerId: row.learner_id,
    actor: 'parent',
    type: 'agent.thread.model',
    payload: { threadId: row.id, providerId: clip(providerId, 64), modelId: clip(modelId, 200) },
  });
  return getThread({ tenantId, threadId: row.id });
}

/* ---------------- Prompt / Reply ---------------- */

function directiveBlock(directive) {
  if (!directive) return '当前没有生效中的教学方针；按你的学科角色正常教学。';
  return [
    `目标：${directive.goal}`,
    directive.focusSkills.length ? `重点：${directive.focusSkills.join('、')}` : '',
    directive.strategy.length ? `策略：${directive.strategy.join('；')}` : '',
    directive.cadence ? `节奏：${directive.cadence}` : '',
    directive.successCriteria.length ? `成功标准：${directive.successCriteria.join('；')}` : '',
    directive.boundaries.length ? `边界：${directive.boundaries.join('；')}` : '',
  ].filter(Boolean).join('\n');
}

function memoryBlock(memory) {
  const facts = arr(memory?.facts).map((item) => item.value).filter(Boolean).slice(0, 8);
  const weak = arr(memory?.weakSkills).map((item) => `${item.skill}（${Math.round((Number(item.mastery) || 0) * 100)}%）`).slice(0, 5);
  return [
    facts.length ? `已确认偏好：${facts.join('；')}` : '',
    weak.length ? `近期薄弱点：${weak.join('、')}` : '',
  ].filter(Boolean).join('\n') || '暂无已确认记忆。';
}

function buildSystemPrompt(snapshot, directive, audience = 'parent') {
  const audienceRule = audience === 'learner'
    ? '- 你面向孩子，先判断卡点，再一次只推进一小步；不直接给作业/测试的最终答案。'
    : '- 你在和家长/老师讨论孩子的学习；当前说话人是家长，不是孩子。先说明你的教学判断和下一步安排，不要把孩子当对话对象。';
  return `${snapshot.systemPrompt}

【当前教学方针】
${directiveBlock(directive)}

【平台教学规则】
${audienceRule}
- 只使用提供的教材/知识库依据回答；引用时给出页码或出处，没有依据就说“课本里没有找到”。
- 不给孩子贴标签、不排名、不承诺提分；不讨论与学习无关的话题。
- 回答控制在 150 字以内，先回应卡点，再给一个可执行的下一步。`;
}

function buildUserPrompt({ learner, memory, summary, history, kb, content, audience = 'parent' }) {
  const speaker = audience === 'learner' ? '孩子' : '家长';
  return [
    `孩子：${learner.name || ''}（${learner.grade || ''}${learner.term || ''}学期，${learner.edition || ''}）`,
    memoryBlock(memory),
    summary ? `线程摘要：${summary}` : '',
    history ? `最近对话：\n${history}` : '',
    `教材/知识库依据：\n${kb?.context || '（暂无）'}`,
    `${speaker}现在说：${content}`,
  ].filter(Boolean).join('\n\n');
}

function fallbackReply({ directive, memory, audience = 'parent' }) {
  const focus = directive?.focusSkills?.[0] || arr(memory?.weakSkills)[0]?.skill || '孩子卡住的那一步';
  if (audience === 'parent') {
    return `我先给判断：这一轮先抓「${focus}」，不要一次铺开。建议您先让孩子复述题意，再做一个同类小练习；观察他是卡在理解、步骤还是计算。下一次对话前把结果告诉我，我再调整。`;
  }
  return `我先不直接给答案。我们先看「${focus}」。你能用自己的话复述一下题目，或者说说你做到哪一步了吗？`;
}

async function sendThreadMessageUnlocked({
  tenantId = DEFAULT_TENANT_ID, threadId, content, actor = 'parent', providerId = '', modelId = '', skillIds = [], onDelta = null,
}) {
  const text = clip(content, 4000);
  if (!text) throw fail('content_required', '请输入内容');
  const thread = getThread({ tenantId, threadId });
  if (!thread) throw fail('thread_not_found', '对话不存在');
  if (thread.status !== 'open') throw fail('thread_closed', '这个对话已经关闭');

  const learner = db.prepare('SELECT * FROM learners WHERE id=? AND tenant_id=?').get(thread.learnerId, tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  reserveAgentRun({ tenantId, learnerId: learner.id });
  let memory = null;
  try { memory = learnerContext(learner, { type: 'agent_platform' }); } catch { memory = null; }
  let kb = null;
  try {
    kb = kbRetrieve(text, {
      tenantId,
      subject: thread.subject,
      grade: learner.grade || '',
      term: learner.term || '',
      edition: learner.edition || '',
    }, { usedIn: 'agent_platform', limit: 5, budgetChars: 2200, scope: learnerScope(learner) });
  } catch { kb = null; }

  const selectedProviderId = clip(providerId || thread.providerId || '', 64);
  const selectedModelId = clip(modelId || thread.modelId || '', 200);
  const appliedSkills = resolveChatSkills({ tenantId, skillIds: normalizeSkillIds(skillIds) });
  const appliedSkillBlock = skillPromptBlock(appliedSkills);
  const snapshot = thread.definition || {};
  const audience = actor === 'learner' ? 'learner' : 'parent';
  const history = thread.messages.slice(-12).map((m) => (
    `${m.role === 'user' ? (audience === 'learner' ? '孩子' : '家长') : '老师'}：${clip(m.content, 500)}`
  )).join('\n');
  const summary = thread.summaries[0]?.summary || '';
  const system = [
    buildSystemPrompt(snapshot, thread.directive, audience),
    appliedSkillBlock ? `【本轮附加技能】
${appliedSkillBlock}` : '',
  ].filter(Boolean).join('\n\n');
  const user = buildUserPrompt({ learner, memory, summary, history, kb, content: text, audience });

  const run = createRun({
    runtime: 'native',
    capability: 'agent_platform.tutor',
    space: spaceOfDb(),
    learnerId: learner.id,
    input: {
      tenantId, threadId, subject: thread.subject,
      definitionId: snapshot.id || '', definitionVersion: thread.definitionVersion,
      content: text,
    },
  });
  db.prepare(
    'UPDATE agent_runs SET tenant_id=?, agent_instance_id=?, thread_id=?, definition_version=? WHERE id=?',
  ).run(tenantId, thread.agentInstanceId, threadId, thread.definitionVersion, run.id);

  let reply = '';
  let generatedBy = 'template';
  let degraded = false;
  if (modelStatus().usable) {
    try {
      const call = onDelta ? chatStream : chat;
      reply = await call({
        system,
        user,
        temperature: 0.4,
        timeoutMs: 90000,
        providerId: selectedProviderId,
        modelId: selectedModelId,
        trace: {
          feature: 'agent_platform',
          learnerId: learner.id,
          learnerName: learner.name,
          refId: threadId,
          refTitle: thread.title,
          meta: { subject: thread.subject, definitionVersion: thread.definitionVersion },
        },
        ...(onDelta ? { onDelta } : {}),
      });
      generatedBy = 'llm';
    } catch (e) {
      degraded = true;
      reply = fallbackReply({ directive: thread.directive, memory, audience });
    }
  } else {
    degraded = true;
    reply = fallbackReply({ directive: thread.directive, memory, audience });
  }
  if (degraded && reply) {
    try { onDelta?.(reply, reply); } catch { /* 断流忽略 */ }
  }

  const now = nowIso();
  const userMessageId = uid('am_');
  const assistantMessageId = uid('am_');
  db.prepare(
    'INSERT INTO agent_messages(id,thread_id,role,content,citations,meta,run_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
  ).run(userMessageId, threadId, 'user', text, '[]', JSON.stringify({ actor }), run.id, now);
  db.prepare(
    'INSERT INTO agent_messages(id,thread_id,role,content,citations,meta,run_id,created_at) VALUES(?,?,?,?,?,?,?,?)',
  ).run(
    assistantMessageId, threadId, 'assistant', clip(reply, 8000),
    JSON.stringify(kb?.citations || []),
    JSON.stringify({
      generatedBy,
      degraded,
      providerId: selectedProviderId,
      modelId: selectedModelId,
      skillIds: appliedSkills.map((skill) => skill.id),
    }), run.id, nowIso(),
  );
  db.prepare('UPDATE agent_threads SET last_message_at=?, updated_at=? WHERE id=?')
    .run(nowIso(), nowIso(), threadId);
  finishRun(run.id, {
    status: 'done',
    output: {
      generatedBy, degraded,
      citations: kb?.citations?.length || 0,
      replyChars: reply.length,
    },
  });
  logEvent({
    learnerId: learner.id, actor, type: 'agent.thread.message',
    payload: { threadId, subject: thread.subject, runId: run.id, generatedBy },
  });

  return {
    thread: getThread({ tenantId, threadId }),
    reply: { id: assistantMessageId, content: reply, citations: kb?.citations || [] },
    runId: run.id,
    generatedBy,
    degraded,
  };
}

export async function sendThreadMessage(job = {}) {
  const tenantId = job.tenantId || DEFAULT_TENANT_ID;
  const thread = getThread({ tenantId, threadId: job.threadId });
  if (!thread) throw fail('thread_not_found', '对话不存在');
  return withLearnerLock({
    tenantId,
    learnerId: thread.learnerId,
    waitMs: 15000,
  }, () => sendThreadMessageUnlocked({ ...job, tenantId }));
}

/** 压缩线程：v0 使用确定性摘要，保证无模型也可用；后续可替换为 LLM 摘要。 */
export function summarizeThread({ tenantId = DEFAULT_TENANT_ID, threadId }) {
  const thread = getThread({ tenantId, threadId });
  if (!thread) throw fail('thread_not_found', '对话不存在');
  const messages = thread.messages;
  if (!messages.length) throw fail('thread_empty', '对话还没有消息');
  const firstUser = messages.find((m) => m.role === 'user');
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  const summary = [
    `线程「${thread.title}」共 ${messages.length} 条消息。`,
    thread.directive ? `当前方针：${thread.directive.goal}。` : '',
    firstUser ? `最早问题：${clip(firstUser.content, 160)}` : '',
    lastUser && lastUser.id !== firstUser?.id ? `最近问题：${clip(lastUser.content, 160)}` : '',
    lastAssistant ? `最近老师回复：${clip(lastAssistant.content, 200)}` : '',
  ].filter(Boolean).join('');
  const now = nowIso();
  const id = uid('as_');
  db.prepare(
    'INSERT INTO agent_thread_summaries(id,thread_id,from_message_id,to_message_id,summary,token_count,created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(
    id, threadId, messages[0].id, messages[messages.length - 1].id,
    summary, Math.ceil(summary.length / 2), now,
  );
  logEvent({
    learnerId: thread.learnerId, actor: 'parent', type: 'agent.thread.summarize',
    payload: { threadId, messages: messages.length },
  });
  return {
    id, threadId, summary,
    fromMessageId: messages[0].id,
    toMessageId: messages[messages.length - 1].id,
    createdAt: now,
  };
}

/* ---------------- Expert Directives ---------------- */

function normalizeList(value, max = 20) {
  if (Array.isArray(value)) {
    return value.map((item) => clip(item, 200)).filter(Boolean).slice(0, max);
  }
  if (typeof value === 'string' && value.trim()) {
    return value.split(/[；;\n]/).map((item) => clip(item, 200)).filter(Boolean).slice(0, max);
  }
  return [];
}

/** 专家读取老师回流：线程、运行、学习证据、薄弱点与当前方针。 */
export function buildTeacherReview({
  tenantId = DEFAULT_TENANT_ID, learnerId, subject = '',
} = {}) {
  const learner = db.prepare('SELECT * FROM learners WHERE id=? AND tenant_id=?')
    .get(String(learnerId || ''), tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const resolvedSubject = clip(subject, 40);
  const threadParams = [tenantId, learner.id];
  const threadRows = db.prepare(
    `SELECT t.*, d.name AS definition_name, d.current_version
       FROM agent_threads t
       JOIN agent_instances i ON i.id=t.agent_instance_id
       JOIN agent_definitions d ON d.id=i.definition_id
      WHERE t.tenant_id=? AND t.learner_id=? ${resolvedSubject ? 'AND t.subject=?' : ''}
      ORDER BY t.updated_at DESC LIMIT 20`,
  ).all(...(resolvedSubject ? [...threadParams, resolvedSubject] : threadParams));
  const threads = threadRows.map((row) => {
    const count = Number(db.prepare(
      'SELECT COUNT(*) AS c FROM agent_messages WHERE thread_id=?',
    ).get(row.id)?.c) || 0;
    const last = db.prepare(
      'SELECT role,content,created_at FROM agent_messages WHERE thread_id=? ORDER BY created_at DESC LIMIT 1',
    ).get(row.id);
    const summary = db.prepare(
      'SELECT summary,created_at FROM agent_thread_summaries WHERE thread_id=? ORDER BY created_at DESC LIMIT 1',
    ).get(row.id);
    return {
      id: row.id,
      subject: row.subject,
      title: row.title,
      status: row.status,
      definitionName: row.definition_name,
      definitionVersion: Number(row.current_version) || Number(row.definition_version) || 1,
      messageCount: count,
      lastMessage: last ? { role: last.role, content: clip(last.content, 300), createdAt: last.created_at } : null,
      summary: summary ? { summary: clip(summary.summary, 500), createdAt: summary.created_at } : null,
      updatedAt: row.updated_at,
    };
  });
  const threadIds = threads.map((item) => item.id);
  const runs = threadIds.length
    ? db.prepare(
      `SELECT id,status,capability,thread_id,prompt_tokens,completion_tokens,cost,created_at
         FROM agent_runs
        WHERE tenant_id=? AND learner_id=? AND thread_id IN (${threadIds.map(() => '?').join(',')})
        ORDER BY created_at DESC LIMIT 30`,
    ).all(tenantId, learner.id, ...threadIds)
    : [];
  const evidence = db.prepare(
    `SELECT id,type,skill,subject,outcome,score,error_type,created_at
       FROM learning_evidence
      WHERE learner_id=? ${resolvedSubject ? 'AND subject=?' : ''}
      ORDER BY created_at DESC LIMIT 20`,
  ).all(...(resolvedSubject ? [learner.id, resolvedSubject] : [learner.id]));
  const skills = db.prepare(
    `SELECT skill,subject,mastery,confidence,evidence_count,error_patterns,updated_at
       FROM learner_skill_state
      WHERE learner_id=? ${resolvedSubject ? 'AND subject=?' : ''}
      ORDER BY mastery ASC, updated_at DESC LIMIT 20`,
  ).all(...(resolvedSubject ? [learner.id, resolvedSubject] : [learner.id])).map((row) => ({
    skill: row.skill,
    subject: row.subject,
    mastery: Number(row.mastery) || 0,
    confidence: Number(row.confidence) || 0,
    evidenceCount: Number(row.evidence_count) || 0,
    errorPatterns: parseJson(row.error_patterns, []),
    updatedAt: row.updated_at,
  }));
  const directives = db.prepare(
    'SELECT * FROM expert_directives WHERE tenant_id=? AND learner_id=? ORDER BY created_at DESC LIMIT 10',
  ).all(tenantId, learner.id).map(directiveView);
  let memory = null;
  try { memory = learnerContext(learner, { type: 'agent_platform.review' }); } catch { memory = null; }
  return {
    learner: {
      id: learner.id, name: learner.name, grade: learner.grade,
      term: learner.term, edition: learner.edition,
    },
    subject: resolvedSubject,
    generatedAt: nowIso(),
    threads,
    runs: runs.map((row) => ({
      id: row.id, status: row.status, capability: row.capability, threadId: row.thread_id,
      promptTokens: Number(row.prompt_tokens) || 0,
      completionTokens: Number(row.completion_tokens) || 0,
      cost: Number(row.cost) || 0, createdAt: row.created_at,
    })),
    evidence: evidence.map((row) => ({
      id: row.id, type: row.type, skill: row.skill, subject: row.subject,
      outcome: row.outcome, score: row.score == null ? null : Number(row.score),
      errorType: row.error_type, createdAt: row.created_at,
    })),
    skills,
    weakSkills: skills.filter((item) => item.mastery < 0.55),
    facts: memory?.facts || [],
    activeDirective: directives.find((item) => item.status === 'active') || null,
    directives,
  };
}

/** 从专家对话生成一份可编辑的教学方针草案；不落库，家长确认后再创建/批准。 */
export function draftDirective({
  tenantId = DEFAULT_TENANT_ID, learnerId, subject, threadId = '', goal = '',
}) {
  const learner = db.prepare('SELECT * FROM learners WHERE id=? AND tenant_id=?').get(String(learnerId || ''), tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const resolvedSubject = clip(subject, 40);
  if (!resolvedSubject) throw fail('subject_required', '请选择学科');
  let source = '';
  if (threadId) {
    const partner = db.prepare('SELECT * FROM partner_threads WHERE id=?').get(String(threadId));
    if (partner?.learner_id === learner.id) {
      const last = db.prepare(
        "SELECT content FROM partner_messages WHERE thread_id=? AND role='assistant' ORDER BY created_at DESC LIMIT 1",
      ).get(String(threadId));
      source = clip(last?.content, 600);
    }
  }
  const review = buildTeacherReview({ tenantId, learnerId: learner.id, subject: resolvedSubject });
  const previous = review.activeDirective;
  const weak = [...new Set([
    ...review.weakSkills.map((item) => item.skill),
    ...(previous?.focusSkills || []),
  ].filter(Boolean))].slice(0, 3);
  const resolvedGoal = clip(goal, 300)
    || (previous ? `在「${previous.goal}」基础上，根据老师反馈调整` : `提升${resolvedSubject}学习效果`);
  const strategy = [];
  if (review.threads.length || review.runs.length) {
    strategy.push(`参考老师最近 ${review.threads.length} 个对话、${review.runs.length} 次执行`);
  }
  strategy.push('先让孩子复述题意', '一次只推进一小步', '每天结束前做一次复盘');
  const hasTeacherData = review.threads.length || review.runs.length || review.evidence.length;
  return {
    learnerId: learner.id,
    subject: resolvedSubject,
    threadId: String(threadId || ''),
    source,
    origin: hasTeacherData ? 'teacher_review' : 'expert_thread',
    goal: resolvedGoal,
    focusSkills: weak.length ? weak : ['先复述题意', '标出关键条件'],
    strategy,
    cadence: '每天 10-15 分钟，连续 7 天',
    durationDays: 7,
    successCriteria: ['连续 3 天完成练习', '同类题正确率有明显提升'],
    boundaries: ['不直接给最终答案', '不贴标签', '不跨学科'],
    review: {
      threadCount: review.threads.length,
      messageCount: review.threads.reduce((sum, item) => sum + item.messageCount, 0),
      runCount: review.runs.length,
      evidenceCount: review.evidence.length,
      weakSkills: review.weakSkills.slice(0, 5).map((item) => ({
        skill: item.skill, subject: item.subject, mastery: item.mastery,
      })),
      activeDirective: previous
        ? { id: previous.id, goal: previous.goal, focusSkills: previous.focusSkills }
        : null,
      lastThreadAt: review.threads[0]?.updatedAt || '',
    },
  };
}

export function createDirective({
  tenantId = DEFAULT_TENANT_ID, learnerId, subject, createdBy = '', goal,
  focusSkills = [], strategy = [], cadence = '', durationDays = 7,
  successCriteria = [], boundaries = [], definitionVersion = 0,
}) {
  const learner = db.prepare('SELECT * FROM learners WHERE id=? AND tenant_id=?').get(String(learnerId || ''), tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const resolvedGoal = clip(goal, 300);
  if (!resolvedGoal) throw fail('goal_required', '请填写教学方针的目标');
  const days = Math.max(1, Math.min(90, Number(durationDays) || 7));
  const id = uid('dir_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO expert_directives(
       id,tenant_id,learner_id,subject,created_by,definition_version,goal,focus_skills,strategy,
       cadence,duration_days,success_criteria,boundaries,status,effective_from,effective_to,
       approved_by,approved_at,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?, 'proposed', '', '', '', '', ?,?)`,
  ).run(
    id, tenantId, learner.id, String(subject || ''), clip(createdBy, 80), Number(definitionVersion) || 0,
    resolvedGoal, JSON.stringify(normalizeList(focusSkills)), JSON.stringify(normalizeList(strategy)),
    clip(cadence, 120), days,
    JSON.stringify(normalizeList(successCriteria)), JSON.stringify(normalizeList(boundaries)),
    now, now,
  );
  logEvent({
    learnerId: learner.id, actor: 'parent', type: 'agent.directive.create',
    payload: { directiveId: id, subject, goal: resolvedGoal },
  });
  return directiveView(db.prepare('SELECT * FROM expert_directives WHERE id=?').get(id));
}

export function listDirectives({
  tenantId = DEFAULT_TENANT_ID, learnerId = '', subject = '', status = '',
} = {}) {
  const clauses = ['tenant_id=?'];
  const params = [tenantId];
  if (learnerId) { clauses.push('learner_id=?'); params.push(learnerId); }
  if (subject) { clauses.push('subject=?'); params.push(subject); }
  if (status) { clauses.push('status=?'); params.push(status); }
  return db.prepare(
    `SELECT * FROM expert_directives WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 100`,
  ).all(...params).map(directiveView);
}

export function approveDirective({
  tenantId = DEFAULT_TENANT_ID, directiveId, approvedBy = 'parent',
}) {
  const row = db.prepare(
    'SELECT * FROM expert_directives WHERE id=? AND tenant_id=?',
  ).get(String(directiveId || ''), tenantId);
  if (!row) throw fail('directive_not_found', '教学方针不存在');
  if (row.status === 'active') return directiveView(row);
  const from = row.effective_from || dayKey();
  const to = row.effective_to || addDays(from, row.duration_days || 7);
  const now = nowIso();
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE expert_directives SET status='revoked', updated_at=?
        WHERE tenant_id=? AND learner_id=? AND subject=? AND status='active' AND id<>?`,
    ).run(now, tenantId, row.learner_id, row.subject, row.id);
    db.prepare(
      `UPDATE expert_directives SET status='active', effective_from=?, effective_to=?,
         approved_by=?, approved_at=?, updated_at=? WHERE id=?`,
    ).run(from, to, clip(approvedBy, 80), now, now, row.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  logEvent({
    learnerId: row.learner_id, actor: 'parent', type: 'agent.directive.approve',
    payload: { directiveId: row.id, subject: row.subject, from, to },
  });
  return directiveView(db.prepare('SELECT * FROM expert_directives WHERE id=?').get(row.id));
}

export function revokeDirective({ tenantId = DEFAULT_TENANT_ID, directiveId }) {
  const row = db.prepare(
    'SELECT * FROM expert_directives WHERE id=? AND tenant_id=?',
  ).get(String(directiveId || ''), tenantId);
  if (!row) throw fail('directive_not_found', '教学方针不存在');
  db.prepare("UPDATE expert_directives SET status='revoked', updated_at=? WHERE id=?")
    .run(nowIso(), row.id);
  logEvent({
    learnerId: row.learner_id, actor: 'parent', type: 'agent.directive.revoke',
    payload: { directiveId: row.id, subject: row.subject },
  });
  return directiveView(db.prepare('SELECT * FROM expert_directives WHERE id=?').get(row.id));
}


export function getLearnerQuota({ tenantId = DEFAULT_TENANT_ID, learnerId } = {}) {
  const learner = db.prepare('SELECT id FROM learners WHERE id=? AND tenant_id=?')
    .get(String(learnerId || ''), tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  return getAgentQuota({ tenantId, learnerId: learner.id });
}
