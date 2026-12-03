import { db, logEvent, nowIso, uid } from '../db.js';
import { learnerContext, listFacts, upsertFact } from '../learner/memory.js';

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function clip(value, max = 1000) {
  return String(value ?? '').trim().slice(0, max);
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function activeDirectiveRow(tenantId, learnerId, subject) {
  if (!subject) return null;
  const today = new Date().toISOString().slice(0, 10);
  return db.prepare(
    `SELECT * FROM expert_directives
      WHERE tenant_id=? AND learner_id=? AND subject=? AND status='active'
        AND (effective_to='' OR effective_to>=?)
      ORDER BY created_at DESC LIMIT 1`,
  ).get(tenantId, learnerId, subject, today) || null;
}

function recordEvent({
  tenantId, learnerId, threadId = '', source = 'agent_thread', action, domain = '',
  key = '', value = '', confidence = 0, reason = '', factId = '',
}) {
  const id = uid('ame_');
  db.prepare(
    `INSERT INTO agent_memory_events(
       id,tenant_id,learner_id,thread_id,source,action,domain,key,value,confidence,reason,fact_id,created_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, tenantId, learnerId, threadId, source, action, domain, clip(key, 80),
    clip(value, 2000), Number(confidence) || 0, clip(reason, 200), factId, nowIso(),
  );
  return id;
}

/**
 * 记忆写入规则（P2）：
 * - 只写 candidate，绝不自动 confirmed；
 * - 只从结构化信号（生效 Directive 的重点、低掌握度技能、学习证据）推导；
 * - 已 confirmed 的事实不覆盖、不降级；
 * - 每条写入/跳过都写 agent_memory_events 审计。
 */
export function proposeThreadMemory({ tenantId = 'default', threadId } = {}) {
  const thread = db.prepare(
    'SELECT * FROM agent_threads WHERE id=? AND tenant_id=?',
  ).get(String(threadId || ''), tenantId);
  if (!thread) throw fail('thread_not_found', '对话不存在');
  const learner = db.prepare(
    'SELECT * FROM learners WHERE id=? AND tenant_id=?',
  ).get(thread.learner_id, tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const messages = db.prepare(
    'SELECT role, content FROM agent_messages WHERE thread_id=? ORDER BY created_at, rowid',
  ).all(thread.id);
  if (!messages.length) {
    recordEvent({
      tenantId, learnerId: learner.id, threadId: thread.id, action: 'skipped',
      reason: 'no_messages',
    });
    return { created: 0, skipped: 1, reason: 'no_messages', threadId: thread.id, focusSkills: [] };
  }

  const directive = activeDirectiveRow(tenantId, learner.id, thread.subject);
  const directiveFocus = directive ? parseJson(directive.focus_skills, []) : [];
  const weak = db.prepare(
    `SELECT skill, subject, mastery FROM learner_skill_state
      WHERE learner_id=? AND subject=? AND mastery < 0.55
      ORDER BY mastery ASC, updated_at DESC LIMIT 5`,
  ).all(learner.id, thread.subject);
  const focusSkills = [...new Set([
    ...directiveFocus,
    ...weak.map((row) => row.skill),
  ].map((item) => clip(item, 120)).filter(Boolean))].slice(0, 2);

  if (!focusSkills.length) {
    recordEvent({
      tenantId, learnerId: learner.id, threadId: thread.id, action: 'skipped',
      reason: 'no_focus_signal',
    });
    return { created: 0, skipped: 1, reason: 'no_focus_signal', threadId: thread.id, focusSkills: [] };
  }

  const created = [];
  const skipped = [];
  for (const skill of focusSkills) {
    const key = `老师反馈：${skill}`.slice(0, 80);
    const existing = db.prepare(
      "SELECT * FROM learner_facts WHERE learner_id=? AND domain='learning' AND key=?",
    ).get(learner.id, key);
    if (existing?.status === 'confirmed') {
      recordEvent({
        tenantId, learnerId: learner.id, threadId: thread.id, action: 'skipped',
        domain: 'learning', key, value: existing.value, confidence: Number(existing.confidence) || 0,
        reason: 'confirmed_exists', factId: existing.id,
      });
      skipped.push(key);
      continue;
    }
    const evidence = db.prepare(
      `SELECT id FROM learning_evidence
        WHERE learner_id=? AND skill=? AND (subject=? OR subject='')
        ORDER BY created_at DESC LIMIT 5`,
    ).all(learner.id, skill, thread.subject);
    const confidence = Math.min(0.7, 0.45 + evidence.length * 0.04);
    const value = `在「${skill}」上，老师已完成 ${messages.length} 轮对话${
      directive ? `，当前方针是「${directive.goal}」` : ''
    }；建议继续用具体例子和 3-5 道短练习巩固。`;
    const factId = upsertFact({
      learnerId: learner.id,
      domain: 'learning',
      key,
      value,
      confidence,
      status: 'candidate',
      source: 'agent_thread',
      evidenceIds: evidence.map((row) => row.id),
    });
    recordEvent({
      tenantId, learnerId: learner.id, threadId: thread.id, action: 'candidate',
      domain: 'learning', key, value, confidence, reason: 'thread_review', factId,
    });
    created.push({ id: factId, key, value, confidence });
  }

  return {
    created: created.length,
    skipped: skipped.length,
    threadId: thread.id,
    focusSkills,
    candidates: created,
    reason: created.length ? '' : 'duplicates',
  };
}

export function listMemoryEvents({ tenantId = 'default', learnerId, limit = 50 } = {}) {
  return db.prepare(
    `SELECT * FROM agent_memory_events
      WHERE tenant_id=? AND learner_id=?
      ORDER BY created_at DESC LIMIT ?`,
  ).all(tenantId, String(learnerId || ''), Math.min(200, Math.max(1, Number(limit) || 50)))
    .map((row) => ({
      id: row.id,
      threadId: row.thread_id,
      source: row.source,
      action: row.action,
      domain: row.domain,
      key: row.key,
      value: row.value,
      confidence: Number(row.confidence) || 0,
      reason: row.reason,
      factId: row.fact_id,
      createdAt: row.created_at,
    }));
}

export function buildMemoryExport({ tenantId = 'default', learnerId } = {}) {
  const learner = db.prepare(
    'SELECT * FROM learners WHERE id=? AND tenant_id=?',
  ).get(String(learnerId || ''), tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const context = learnerContext(learner, { type: 'memory.export' });
  const directives = db.prepare(
    'SELECT * FROM expert_directives WHERE tenant_id=? AND learner_id=? ORDER BY created_at DESC LIMIT 50',
  ).all(tenantId, learner.id).map((row) => ({
    id: row.id,
    subject: row.subject,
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
    createdAt: row.created_at,
  }));
  const threads = db.prepare(
    `SELECT t.id,t.subject,t.title,t.status,t.created_at,t.updated_at,
            d.name AS definition_name, d.current_version
       FROM agent_threads t
       JOIN agent_instances i ON i.id=t.agent_instance_id
       JOIN agent_definitions d ON d.id=i.definition_id
      WHERE t.tenant_id=? AND t.learner_id=?
      ORDER BY t.updated_at DESC LIMIT 50`,
  ).all(tenantId, learner.id).map((row) => ({
    id: row.id,
    subject: row.subject,
    title: row.title,
    status: row.status,
    definitionName: row.definition_name,
    definitionVersion: Number(row.current_version) || 1,
    messageCount: Number(db.prepare(
      'SELECT COUNT(*) AS c FROM agent_messages WHERE thread_id=?',
    ).get(row.id)?.c) || 0,
    summaries: db.prepare(
      'SELECT summary, created_at FROM agent_thread_summaries WHERE thread_id=? ORDER BY created_at DESC LIMIT 3',
    ).all(row.id).map((item) => ({ summary: item.summary, createdAt: item.created_at })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
  return {
    version: 1,
    exportedAt: nowIso(),
    tenantId,
    learner: {
      id: learner.id,
      name: learner.name,
      grade: learner.grade,
      term: learner.term,
      edition: learner.edition,
    },
    facts: listFacts(learner.id),
    skills: context?.skills || [],
    evidence: context?.evidence || [],
    events: context?.events || [],
    memoryEvents: listMemoryEvents({ tenantId, learnerId: learner.id, limit: 200 }),
    directives,
    threads,
  };
}

export function clearLearnerMemory({
  tenantId = 'default', learnerId, includeTranscripts = false,
} = {}) {
  const learner = db.prepare(
    'SELECT * FROM learners WHERE id=? AND tenant_id=?',
  ).get(String(learnerId || ''), tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  const counts = {};
  db.exec('BEGIN');
  try {
    const del = (table, sql = 'DELETE FROM %s WHERE learner_id=?') => {
      const stmt = db.prepare(sql.replace('%s', table));
      counts[table] = stmt.run(learner.id).changes;
    };
    del('learner_facts');
    del('learner_skill_state');
    del('learning_evidence');
    del('learning_events');
    del('agent_memory_events');
    del('agent_thread_summaries', 'DELETE FROM %s WHERE thread_id IN (SELECT id FROM agent_threads WHERE learner_id=?)');
    if (includeTranscripts) {
      del('agent_threads');
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  logEvent({
    learnerId: learner.id, actor: 'parent', type: 'memory.clear',
    payload: { counts, includeTranscripts },
  });
  return { ok: true, learnerId: learner.id, includeTranscripts, counts };
}
