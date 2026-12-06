import { db, logEvent, nowIso, uid } from '../db.js';
import { generateQuiz } from '../learning/quiz.js';
import { stageOfGrade } from '../aiTeachers.js';

/**
 * P4 最小自主闭环：
 * 专家方针/薄弱点 -> 规划师拆步骤 -> 家长批准 -> 老师按步骤生成练习
 * -> 孩子完成练习 -> 证据回流 -> 步骤完成 -> 自动进入下一步。
 *
 * 这是“引导式自主”（guided）：所有计划先草案，家长批准后才执行；
 * 生成练习有硬上限，避免 Agent 无限出题。
 */

const MAX_STEPS_PER_WEEK = 3;
const MAX_WEEKS = 8;
const MAX_PRACTICE_PER_BATCH = 10;

const ROLE_DEFINITIONS = {
  planner: {
    name: '学习规划师',
    profession: '长期计划与步骤拆解',
    systemPrompt: '你是易生花的学习规划师。你把专家的教学方针、孩子的薄弱点和可用时间拆成按周执行的学习计划；只提出计划，不替家长批准，也不直接给孩子答案。',
  },
  reviewer: {
    name: '教研评审员',
    profession: '计划质量与儿童安全审查',
    systemPrompt: '你是易生花的教研评审员。你检查学习规划师给出的计划：步骤是否完整、练习量是否合理、是否遵守专家方针与儿童安全边界；发现问题时明确提出，不直接修改家长的决定。',
  },
};

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function clip(value, max = 1000) {
  return String(value ?? '').trim().slice(0, max);
}

function arr(value) {
  return Array.isArray(value) ? value : [];
}

function learnerOf(tenantId, learnerId) {
  const learner = db.prepare('SELECT * FROM learners WHERE id=? AND tenant_id=?')
    .get(String(learnerId || ''), tenantId);
  if (!learner) throw fail('learner_not_found', '孩子不存在');
  return learner;
}

function activeDirective(tenantId, learnerId, subject) {
  const today = new Date().toISOString().slice(0, 10);
  return db.prepare(
    `SELECT * FROM expert_directives
      WHERE tenant_id=? AND learner_id=? AND subject=? AND status='active'
        AND (effective_to='' OR effective_to>=?)
      ORDER BY created_at DESC LIMIT 1`,
  ).get(tenantId, learnerId, subject, today) || null;
}

function teacherDefinition(tenantId, learner, subject) {
  return db.prepare(
    `SELECT * FROM agent_definitions
      WHERE tenant_id=? AND type='tutor' AND subject=? AND status='active'
      ORDER BY CASE WHEN stage=? THEN 0 WHEN stage='all' THEN 1 ELSE 2 END, created_at
      LIMIT 1`,
  ).get(tenantId, subject, stageOfGrade(learner.grade)) || null;
}

function definitionSnapshot(row) {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject || '',
    stage: row.stage || 'all',
    profession: row.profession || '',
    description: row.description || '',
    systemPrompt: row.system_prompt,
    expertise: parseJson(row.expertise, {}),
  };
}

function ensureRoleDefinition(tenantId, role) {
  const spec = ROLE_DEFINITIONS[role];
  const sourceKey = `builtin_role:${role}`;
  let row = db.prepare(
    'SELECT * FROM agent_definitions WHERE tenant_id=? AND source_teacher_id=?',
  ).get(tenantId, sourceKey);
  if (row) return row;
  const id = uid('ad_');
  const now = nowIso();
  db.prepare(
    `INSERT OR IGNORE INTO agent_definitions(
       id,tenant_id,type,subject,stage,name,profession,description,system_prompt,expertise,
       tool_policy,output_policy,source,source_teacher_id,source_updated_at,current_version,status,
       created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, tenantId, role, '', 'all', spec.name, spec.profession, spec.systemPrompt,
    spec.systemPrompt, '{}', '{}', '{}', 'builtin_role', sourceKey, now, 1, 'active', now, now,
  );
  row = db.prepare('SELECT * FROM agent_definitions WHERE tenant_id=? AND source_teacher_id=?')
    .get(tenantId, sourceKey);
  if (!row) throw fail('role_definition_failed', `无法创建${role}角色定义`);
  if (row.id === id) {
    db.prepare(
      'INSERT OR IGNORE INTO agent_definition_versions(id,definition_id,version,snapshot,created_at) VALUES(?,?,?,?,?)',
    ).run(uid('adv_'), id, 1, JSON.stringify(definitionSnapshot(row)), now);
  }
  return row;
}

function collaborationDefinitions(tenantId, learner, subject) {
  return {
    planner: ensureRoleDefinition(tenantId, 'planner'),
    teacher: teacherDefinition(tenantId, learner, subject),
    reviewer: ensureRoleDefinition(tenantId, 'reviewer'),
  };
}

function reviewPlan({ steps, weeks, directive }) {
  const checks = [
    {
      key: 'steps',
      label: '环节数量',
      ok: steps.length >= weeks * 2 && steps.length <= weeks * MAX_STEPS_PER_WEEK,
      detail: `${weeks} 周共 ${steps.length} 步`,
    },
    {
      key: 'focus',
      label: '重点技能',
      ok: steps.every((step) => Boolean(step.focusSkill)),
      detail: steps.every((step) => Boolean(step.focusSkill)) ? '每一步都有重点' : '存在空重点',
    },
    {
      key: 'practice',
      label: '练习量',
      ok: steps.every((step) => step.practiceTarget >= 1 && step.practiceTarget <= MAX_PRACTICE_PER_BATCH),
      detail: steps.every((step) => step.practiceTarget >= 1 && step.practiceTarget <= MAX_PRACTICE_PER_BATCH)
        ? '单步题量在 1-10 内' : '存在超量环节',
    },
    {
      key: 'directive',
      label: '专家方针',
      ok: Boolean(directive),
      warn: !directive,
      detail: directive ? `依据「${directive.goal}」` : '暂无生效方针，按薄弱点规划',
    },
  ];
  const hardFailures = checks.filter((check) => !check.ok && !check.warn);
  return {
    ok: hardFailures.length === 0,
    checks,
    notes: checks.filter((check) => !check.ok).map((check) => `${check.label}：${check.detail}`),
  };
}

function appendCollabMessage({
  threadId, role, definitionId = '', content, meta = {},
}) {
  const id = uid('acm_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO agent_collab_messages(id,thread_id,role,definition_id,content,meta,created_at)
     VALUES(?,?,?,?,?,?,?)`,
  ).run(id, threadId, role, definitionId, clip(content, 4000), JSON.stringify(meta), now);
  db.prepare('UPDATE agent_collab_threads SET updated_at=? WHERE id=?').run(now, threadId);
  return id;
}

function ensureCollabThread({ plan, definitions, steps, review }) {
  let thread = db.prepare('SELECT * FROM agent_collab_threads WHERE plan_id=?').get(plan.id);
  if (thread) return thread;
  const now = nowIso();
  const id = uid('act_');
  db.prepare(
    `INSERT INTO agent_collab_threads(id,tenant_id,learner_id,subject,plan_id,status,goal,created_at,updated_at)
     VALUES(?,?,?,?,?, 'open', ?,?,?)`,
  ).run(id, plan.tenant_id, plan.learner_id, plan.subject, plan.id, plan.goal, now, now);
  appendCollabMessage({
    threadId: id,
    role: 'planner',
    definitionId: definitions.planner?.id || plan.planner_definition_id,
    content: `我按 ${plan.weeks || 1} 周拆成 ${steps.length} 步：${steps.slice(0, 3).map((step) => step.title).join('；')}。请教研检查。`,
    meta: { stepCount: steps.length, weeks: plan.weeks || 1, planId: plan.id },
  });
  appendCollabMessage({
    threadId: id,
    role: 'reviewer',
    definitionId: definitions.reviewer?.id || '',
    content: review.ok
      ? `教研检查通过：${review.checks.map((check) => check.label).join('、')}符合要求。`
      : `教研检查发现风险：${review.notes.join('；') || '请人工复核'}。`,
    meta: { review },
  });
  appendCollabMessage({
    threadId: id,
    role: 'teacher',
    definitionId: definitions.teacher?.id || plan.teacher_definition_id,
    content: `收到。${steps[0] ? `第 1 个环节是「${steps[0].title}」；` : ''}家长批准后我会按环节生成练习，不会一次性灌题。`,
    meta: { planId: plan.id },
  });
  return db.prepare('SELECT * FROM agent_collab_threads WHERE id=?').get(id);
}

export function getCollaboration({ tenantId = 'default', planId } = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  const steps = db.prepare(
    'SELECT * FROM agent_plan_steps WHERE plan_id=? ORDER BY seq',
  ).all(plan.id).map((row) => ({
    ...row,
    focusSkill: row.focus_skill,
    practiceTarget: Number(row.practice_target) || 0,
  }));
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get(plan.learner_id);
  const definitions = collaborationDefinitions(tenantId, learner, plan.subject);
  const directive = plan.source_directive_id
    ? db.prepare('SELECT * FROM expert_directives WHERE id=?').get(plan.source_directive_id)
    : null;
  const review = reviewPlan({ steps, weeks: plan.weeks || 1, directive });
  const thread = ensureCollabThread({ plan, definitions, steps, review });
  const messages = db.prepare(
    'SELECT * FROM agent_collab_messages WHERE thread_id=? ORDER BY created_at, rowid',
  ).all(thread.id).map((row) => ({
    id: row.id,
    role: row.role,
    definitionId: row.definition_id,
    content: row.content,
    meta: parseJson(row.meta, {}),
    createdAt: row.created_at,
  }));
  return {
    id: thread.id,
    planId: plan.id,
    learnerId: plan.learner_id,
    subject: plan.subject,
    status: thread.status,
    goal: thread.goal,
    definitions: {
      planner: definitions.planner ? {
        id: definitions.planner.id, name: definitions.planner.name, type: definitions.planner.type,
      } : null,
      teacher: definitions.teacher ? {
        id: definitions.teacher.id, name: definitions.teacher.name, type: definitions.teacher.type,
      } : null,
      reviewer: definitions.reviewer ? {
        id: definitions.reviewer.id, name: definitions.reviewer.name, type: definitions.reviewer.type,
      } : null,
    },
    review,
    messages,
    createdAt: thread.created_at,
    updatedAt: thread.updated_at,
  };
}

function planRow(tenantId, planId) {
  return db.prepare('SELECT * FROM agent_plans WHERE id=? AND tenant_id=?')
    .get(String(planId || ''), tenantId);
}

function stepRow(planId, stepId) {
  return db.prepare('SELECT * FROM agent_plan_steps WHERE id=? AND plan_id=?')
    .get(String(stepId || ''), planId);
}

function taskView(row) {
  return {
    id: row.id,
    stepId: row.step_id,
    subject: row.subject,
    questionIds: parseJson(row.question_ids, []),
    targetCount: Number(row.target_count) || 0,
    completedCount: Number(row.completed_count) || 0,
    credited: Boolean(row.credited),
    source: row.source || 'manual',
    status: row.status,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

function stepView(row, tasks = []) {
  return {
    id: row.id,
    seq: Number(row.seq) || 1,
    week: Number(row.week) || 1,
    title: row.title,
    focusSkill: row.focus_skill,
    action: row.action,
    successCriteria: row.success_criteria,
    practiceTarget: Number(row.practice_target) || 0,
    practiceGenerated: Number(row.practice_generated) || 0,
    practiceCompleted: Number(row.practice_completed) || 0,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    tasks,
  };
}

export function planView(row) {
  if (!row) return null;
  const directive = row.source_directive_id
    ? db.prepare('SELECT id,goal FROM expert_directives WHERE id=?').get(row.source_directive_id)
    : null;
  const definition = row.teacher_definition_id
    ? db.prepare('SELECT id,name,subject FROM agent_definitions WHERE id=?').get(row.teacher_definition_id)
    : null;
  const steps = db.prepare(
    'SELECT * FROM agent_plan_steps WHERE plan_id=? ORDER BY seq',
  ).all(row.id).map((step) => {
    const tasks = db.prepare(
      'SELECT * FROM agent_practice_tasks WHERE step_id=? ORDER BY created_at DESC',
    ).all(step.id).map(taskView);
    return stepView(step, tasks);
  });
  return {
    id: row.id,
    tenantId: row.tenant_id,
    learnerId: row.learner_id,
    subject: row.subject,
    goal: row.goal,
    source: row.source,
    sourceDirectiveId: row.source_directive_id,
    sourceDirectiveGoal: directive?.goal || '',
    plannerDefinitionId: row.planner_definition_id,
    teacherDefinitionId: row.teacher_definition_id,
    teacherName: definition?.name || '',
    status: row.status,
    autonomyLevel: row.autonomy_level,
    planType: row.plan_type || 'short',
    weeks: Number(row.weeks) || 1,
    grade: row.grade || '',
    term: row.term || '',
    horizonDays: Number(row.horizon_days) || 7,
    createdBy: row.created_by,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    pausedAt: row.paused_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    steps,
  };
}

export function getPlan({ tenantId = 'default', planId } = {}) {
  return planView(planRow(tenantId, planId));
}

export function listPlans({
  tenantId = 'default', learnerId = '', subject = '', status = '', grade = '', term = '',
} = {}) {
  const clauses = ['tenant_id=?'];
  const params = [tenantId];
  if (learnerId) { clauses.push('learner_id=?'); params.push(learnerId); }
  if (subject) { clauses.push('subject=?'); params.push(subject); }
  if (status) { clauses.push('status=?'); params.push(status); }
  if (grade) { clauses.push("(grade='' OR grade=?)"); params.push(grade); }
  if (term) { clauses.push("(term='' OR term=?)"); params.push(term); }
  return db.prepare(
    `SELECT * FROM agent_plans WHERE ${clauses.join(' AND ')}
      ORDER BY created_at DESC LIMIT 50`,
  ).all(...params).map(planView);
}

function unique(values) {
  return [...new Set(values.map((item) => clip(item, 120)).filter(Boolean))];
}

function buildSteps(directive, weakSkills, subject, weeks = 1) {
  const directiveFocus = directive ? parseJson(directive.focus_skills, []) : [];
  const weak = weakSkills.map((item) => item.skill);
  const pool = unique([...directiveFocus, ...weak, `${subject}基础`]);
  const focus = (index) => pool[index % pool.length] || `${subject}基础`;
  const steps = [];
  for (let week = 1; week <= weeks; week += 1) {
    const base = (week - 1) * MAX_STEPS_PER_WEEK;
    steps.push(
      {
        week,
        title: `找回起点：${focus(base)}`,
        focusSkill: focus(base),
        action: `用教材例题讲清「${focus(base)}」的关键一步，让孩子复述后完成 2 道基础题。`,
        successCriteria: '能独立复述方法，并做对基础题。',
        practiceTarget: 3,
      },
      {
        week,
        title: `变式练习：${focus(base + 1)}`,
        focusSkill: focus(base + 1),
        action: `围绕「${focus(base + 1)}」做 4 道变式题，错题当场说出错因。`,
        successCriteria: '变式题正确率达到 70%。',
        practiceTarget: 5,
      },
      {
        week,
        title: `迁移复盘：${focus(base + 2)}`,
        focusSkill: focus(base + 2),
        action: `用 1 道综合题检验「${focus(base + 2)}」，让孩子讲出完整步骤。`,
        successCriteria: '能独立讲清步骤并完成综合题。',
        practiceTarget: 4,
      },
    );
  }
  return steps;
}

export function generatePlan({
  tenantId = 'default', learnerId, subject = '', horizonDays = 0, weeks = 1,
  grade = '', term = '', createdBy = 'parent',
} = {}) {
  const learner = learnerOf(tenantId, learnerId);
  const resolvedSubject = clip(subject, 40);
  if (!resolvedSubject) throw fail('subject_required', '请指定学科');
  const resolvedGrade = clip(grade, 40) || learner.grade || '';
  const resolvedTerm = clip(term, 20) || learner.term || '';
  const resolvedWeeks = Math.max(1, Math.min(MAX_WEEKS, Math.round(Number(weeks) || 1)));
  const existing = db.prepare(
    `SELECT id,status FROM agent_plans
      WHERE tenant_id=? AND learner_id=? AND subject=? AND status IN ('draft','active','paused')
        AND (grade='' OR grade=?) AND (term='' OR term=?)
      ORDER BY created_at DESC LIMIT 1`,
  ).get(tenantId, learner.id, resolvedSubject, resolvedGrade, resolvedTerm);
  if (existing) throw fail('plan_exists', '这个学科在当前学期已有进行中的学习计划');

  const directive = activeDirective(tenantId, learner.id, resolvedSubject);
  const weakSkills = db.prepare(
    `SELECT skill,subject,mastery FROM learner_skill_state
      WHERE learner_id=? AND subject=? ORDER BY mastery ASC, updated_at DESC LIMIT 5`,
  ).all(learner.id, resolvedSubject).map((row) => ({
    skill: row.skill, mastery: Number(row.mastery) || 0,
  }));
  const definition = teacherDefinition(tenantId, learner, resolvedSubject);
  const roleDefinitions = collaborationDefinitions(tenantId, learner, resolvedSubject);
  const steps = buildSteps(directive, weakSkills, resolvedSubject, resolvedWeeks);
  const review = reviewPlan({ steps, weeks: resolvedWeeks, directive });
  const planId = uid('apl_');
  const now = nowIso();
  const goal = directive
    ? `在「${directive.goal}」下，用 ${resolvedWeeks} 周、每周 3 个学习环节把薄弱点补起来。`
    : `${resolvedGrade}${resolvedTerm}${resolvedSubject}学习计划：每周 3 个学习环节，先把薄弱点补起来，再做变式与迁移。`;
  const days = Math.max(1, Math.min(180, Number(horizonDays) || resolvedWeeks * 7));

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO agent_plans(
         id,tenant_id,learner_id,subject,goal,source,source_directive_id,
         planner_definition_id,teacher_definition_id,status,autonomy_level,plan_type,weeks,
         grade,term,horizon_days,created_by,created_at,updated_at
       ) VALUES(?,?,?,?,?,?,?,?,?, 'draft', 'guided', ?,?,?,?,?,?,?,?)`,
    ).run(
      planId, tenantId, learner.id, resolvedSubject, goal,
      directive ? 'expert_directive' : 'planner',
      directive?.id || '', roleDefinitions.planner?.id || '', definition?.id || '',
      resolvedWeeks > 1 ? 'long' : 'short', resolvedWeeks, resolvedGrade, resolvedTerm,
      days, createdBy, now, now,
    );
    const insertStep = db.prepare(
      `INSERT INTO agent_plan_steps(
         id,plan_id,seq,week,title,focus_skill,action,success_criteria,practice_target,
         status,created_at,updated_at
       ) VALUES(?,?,?,?,?,?,?,?,?, 'pending', ?,?)`,
    );
    steps.forEach((step, index) => {
      insertStep.run(
        uid('aps_'), planId, index + 1, step.week || 1, step.title, step.focusSkill, step.action,
        step.successCriteria, step.practiceTarget, now, now,
      );
    });
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  const created = db.prepare('SELECT * FROM agent_plans WHERE id=?').get(planId);
  try {
    ensureCollabThread({ plan: created, definitions: roleDefinitions, steps, review });
  } catch (e) {
    console.warn('[plan] 协作线程创建失败:', e.message);
  }
  logEvent({
    learnerId: learner.id,
    actor: createdBy,
    type: 'agent.plan.generate',
    payload: {
      planId, subject: resolvedSubject, steps: steps.length, weeks: resolvedWeeks,
      directiveId: directive?.id || '', reviewOk: review.ok,
    },
  });
  return getPlan({ tenantId, planId });
}

function activateStepRow(planId, step, now) {
  db.prepare(
    "UPDATE agent_plan_steps SET status='active', started_at=?, updated_at=? WHERE id=?",
  ).run(now, now, step.id);
  db.prepare('UPDATE agent_plans SET updated_at=? WHERE id=?').run(now, planId);
}

function hasActiveStep(planId) {
  return db.prepare(
    "SELECT id FROM agent_plan_steps WHERE plan_id=? AND status='active' LIMIT 1",
  ).get(planId);
}

function firstPendingStep(planId) {
  return db.prepare(
    "SELECT * FROM agent_plan_steps WHERE plan_id=? AND status='pending' ORDER BY seq LIMIT 1",
  ).get(planId);
}

export function approvePlan({
  tenantId = 'default', planId, approvedBy = 'parent',
} = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  if (plan.status !== 'draft') throw fail('plan_not_draft', '只有草案可以批准');
  const first = firstPendingStep(plan.id);
  if (!first) throw fail('plan_empty', '学习计划没有可执行环节');
  const now = nowIso();
  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE agent_plans SET status='active', approved_by=?, approved_at=?, updated_at=?
        WHERE id=? AND tenant_id=?`,
    ).run(approvedBy, now, now, plan.id, tenantId);
    activateStepRow(plan.id, first, now);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  logEvent({
    learnerId: plan.learner_id,
    actor: approvedBy,
    type: 'agent.plan.approve',
    payload: { planId: plan.id, stepId: first.id, subject: plan.subject },
  });
  const thread = db.prepare('SELECT * FROM agent_collab_threads WHERE plan_id=?').get(plan.id);
  if (thread) {
    appendCollabMessage({
      threadId: thread.id,
      role: 'parent',
      content: `家长已批准计划，第 1 个环节「${first.title}」启动。`,
      meta: { actor: approvedBy, stepId: first.id },
    });
  }
  return getPlan({ tenantId, planId: plan.id });
}

export function activatePlanStep({
  tenantId = 'default', planId, stepId,
} = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  if (plan.status !== 'active') throw fail('plan_not_active', '学习计划未在运行');
  const step = stepRow(plan.id, stepId);
  if (!step) throw fail('step_not_found', '学习环节不存在');
  if (step.status === 'done') throw fail('step_done', '这个环节已经完成');
  if (step.status === 'active') return getPlan({ tenantId, planId });
  const active = hasActiveStep(plan.id);
  if (active) throw fail('step_in_progress', '已有进行中的环节，先完成它');
  activateStepRow(plan.id, step, nowIso());
  return getPlan({ tenantId, planId });
}

export function pausePlan({ tenantId = 'default', planId } = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  if (!['draft', 'active'].includes(plan.status)) throw fail('plan_not_active', '学习计划当前不能暂停');
  const now = nowIso();
  db.prepare(
    "UPDATE agent_plans SET status='paused', paused_at=?, updated_at=? WHERE id=? AND tenant_id=?",
  ).run(now, now, plan.id, tenantId);
  logEvent({
    learnerId: plan.learner_id, actor: 'parent', type: 'agent.plan.pause',
    payload: { planId: plan.id },
  });
  return getPlan({ tenantId, planId });
}

export function deletePlan({ tenantId = 'default', planId } = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  if (plan.status !== 'draft') throw fail('plan_not_draft', '只有草案可以放弃');
  db.prepare('DELETE FROM agent_plans WHERE id=? AND tenant_id=?').run(plan.id, tenantId);
  logEvent({
    learnerId: plan.learner_id, actor: 'parent', type: 'agent.plan.discard',
    payload: { planId: plan.id, subject: plan.subject },
  });
  return { ok: true, planId: plan.id };
}

export function resumePlan({ tenantId = 'default', planId } = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  if (plan.status !== 'paused') throw fail('plan_not_active', '只有已暂停的计划可以继续');
  const now = nowIso();
  db.prepare(
    "UPDATE agent_plans SET status='active', paused_at='', updated_at=? WHERE id=? AND tenant_id=?",
  ).run(now, plan.id, tenantId);
  const activeStep = db.prepare(
    "SELECT * FROM agent_plan_steps WHERE plan_id=? AND status='active' LIMIT 1",
  ).get(plan.id);
  if (activeStep && (Number(activeStep.practice_completed) || 0) >= (Number(activeStep.practice_target) || 0)) {
    // 暂停期间孩子可能已经完成当前步骤的练习；继续时补一次步骤收口。
    const resumedPlan = db.prepare('SELECT * FROM agent_plans WHERE id=?').get(plan.id);
    completeStep(resumedPlan, activeStep, now);
  } else if (!activeStep) {
    const next = firstPendingStep(plan.id);
    if (next) activateStepRow(plan.id, next, now);
    else {
      db.prepare(
        "UPDATE agent_plans SET status='done', completed_at=?, updated_at=? WHERE id=?",
      ).run(now, now, plan.id);
    }
  }
  logEvent({
    learnerId: plan.learner_id, actor: 'parent', type: 'agent.plan.resume',
    payload: { planId: plan.id },
  });
  return getPlan({ tenantId, planId });
}

/**
 * 老师按当前步骤主动生成练习。题目进入孩子端既有练习队列；
 * 每个步骤最多生成 practice_target 的两倍题目，防止无限出题。
 */
export async function generateStepPractice({
  tenantId = 'default', planId, stepId, count = 5, source = 'manual',
} = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  if (plan.status !== 'active') throw fail('plan_not_active', '学习计划未在运行');
  const step = stepRow(plan.id, stepId);
  if (!step) throw fail('step_not_found', '学习环节不存在');
  if (step.status !== 'active') throw fail('step_not_active', '只有当前环节可以生成练习');
  const take = Math.max(1, Math.min(MAX_PRACTICE_PER_BATCH, Number(count) || 5));
  const generated = Number(step.practice_generated) || 0;
  const cap = Math.max(1, Number(step.practice_target) || 5) * 2;
  if (generated + take > cap) throw fail('practice_limit_reached', '这个环节的练习量已达上限');
  if (source !== 'scheduler') {
    const draft = db.prepare(
      "SELECT id FROM agent_practice_tasks WHERE step_id=? AND status='draft' LIMIT 1",
    ).get(step.id);
    if (draft) throw fail('task_pending_review', '已有待确认的练习，请先预览确认或放弃');
  }

  const learner = learnerOf(tenantId, plan.learner_id);
  const quiz = await generateQuiz({ learner, subject: plan.subject, count: take });
  if (!quiz.questions.length) throw fail('no_new_questions', '没有生成新的练习题，请调整环节重点后重试');
  const now = nowIso();
  const taskId = uid('apt_');
  const questionIds = quiz.questions.map((question) => question.id);
  const taskSource = source === 'scheduler' ? 'scheduler' : 'manual';
  const taskStatus = taskSource === 'scheduler' ? 'assigned' : 'draft';
  db.prepare(
    `INSERT INTO agent_practice_tasks(
       id,tenant_id,plan_id,step_id,learner_id,subject,question_ids,target_count,
       source,status,created_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    taskId, tenantId, plan.id, step.id, learner.id, plan.subject,
    JSON.stringify(questionIds), questionIds.length, taskSource, taskStatus, now,
  );
  for (const questionId of questionIds) {
    db.prepare('UPDATE questions SET plan_task_id=? WHERE id=? AND learner_id=?')
      .run(taskId, questionId, learner.id);
  }
  db.prepare(
    'UPDATE agent_plan_steps SET practice_generated=practice_generated+?, updated_at=? WHERE id=?',
  ).run(questionIds.length, now, step.id);
  db.prepare('UPDATE agent_plans SET updated_at=? WHERE id=?').run(now, plan.id);
  logEvent({
    learnerId: learner.id,
    actor: 'teacher',
    type: 'agent.plan.practice',
    payload: { planId: plan.id, stepId: step.id, taskId, count: questionIds.length, source: taskSource },
  });
  const thread = db.prepare('SELECT * FROM agent_collab_threads WHERE plan_id=?').get(plan.id);
  if (thread) {
    appendCollabMessage({
      threadId: thread.id,
      role: 'teacher',
      definitionId: plan.teacher_definition_id,
      content: `已为第 ${step.week || 1} 周「${step.title}」生成 ${questionIds.length} 道练习（${
        taskSource === 'scheduler' ? '自动排练习' : '家长触发'
      }），进入孩子端练习队列。`,
      meta: { stepId: step.id, taskId, count: questionIds.length, source: taskSource },
    });
  }
  return {
    task: taskView(db.prepare('SELECT * FROM agent_practice_tasks WHERE id=?').get(taskId)),
    questions: quiz.questions.map((question) => ({
      id: question.id, tag: question.tag, stem: question.stem, options: question.options,
    })),
    skipped: quiz.skipped,
    plan: getPlan({ tenantId, planId: plan.id }),
  };
}

/* ---------------- 练习预览与家长确认 ---------------- */

function practiceTaskRow({ tenantId, planId, taskId }) {
  return db.prepare(
    `SELECT * FROM agent_practice_tasks
      WHERE id=? AND plan_id=? AND tenant_id=?`,
  ).get(String(taskId || ''), String(planId || ''), tenantId);
}

/** 家长预览一批练习：包含选项、正确答案与解析；孩子端在确认前看不到。 */
export function getPracticeTaskQuestions({ tenantId = 'default', planId, taskId } = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  const task = practiceTaskRow({ tenantId, planId, taskId });
  if (!task) throw fail('task_not_found', '练习任务不存在');
  // 任务里的 question_ids 是这批题目的权威清单；plan_task_id 只在出题时回写，
  // 一旦被其他批次的生成覆盖就会查空，所以优先按清单取。
  const questionIds = parseJson(task.question_ids, []);
  const questionRows = questionIds.length
    ? db.prepare(
      `SELECT * FROM questions WHERE id IN (${questionIds.map(() => '?').join(',')}) AND learner_id=?`,
    ).all(...questionIds, task.learner_id)
      .sort((a, b) => questionIds.indexOf(a.id) - questionIds.indexOf(b.id))
    : db.prepare(
      'SELECT * FROM questions WHERE plan_task_id=? AND learner_id=? ORDER BY rowid',
    ).all(task.id, task.learner_id);
  const questions = questionRows.map((row) => ({
    id: row.id,
    subject: row.subject,
    tag: row.tag,
    stem: row.stem,
    options: parseJson(row.options, []),
    answerIdx: Number(row.answer_idx) || 0,
    explanation: row.explanation,
  }));
  return { task: taskView(task), questions };
}

export function approvePracticeTask({ tenantId = 'default', planId, taskId } = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  const task = practiceTaskRow({ tenantId, planId, taskId });
  if (!task) throw fail('task_not_found', '练习任务不存在');
  if (task.status !== 'draft') throw fail('task_not_draft', '只有待确认的练习可以确认');
  const now = nowIso();
  db.prepare("UPDATE agent_practice_tasks SET status='assigned' WHERE id=?").run(task.id);
  db.prepare('UPDATE agent_plans SET updated_at=? WHERE id=?').run(now, plan.id);
  const thread = db.prepare('SELECT * FROM agent_collab_threads WHERE plan_id=?').get(plan.id);
  if (thread) {
    appendCollabMessage({
      threadId: thread.id,
      role: 'parent',
      content: `家长已确认 ${Number(task.target_count) || 0} 道练习，题目已进入孩子端练习队列。`,
      meta: { taskId: task.id, action: 'approve_practice' },
    });
  }
  logEvent({
    learnerId: plan.learner_id,
    actor: 'parent',
    type: 'agent.plan.practice.approve',
    payload: { planId: plan.id, stepId: task.step_id, taskId: task.id },
  });
  return { task: taskView(db.prepare('SELECT * FROM agent_practice_tasks WHERE id=?').get(task.id)) };
}

export function discardPracticeTask({ tenantId = 'default', planId, taskId } = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  const task = practiceTaskRow({ tenantId, planId, taskId });
  if (!task) throw fail('task_not_found', '练习任务不存在');
  if (task.status !== 'draft') throw fail('task_not_draft', '只有待确认的练习可以放弃');
  const questionIds = parseJson(task.question_ids, []);
  db.exec('BEGIN');
  try {
    for (const questionId of questionIds) {
      const attempts = db.prepare(
        'SELECT COUNT(*) AS c FROM attempts WHERE learner_id=? AND question_id=?',
      ).get(task.learner_id, questionId);
      if (!Number(attempts?.c)) {
        db.prepare('DELETE FROM questions WHERE id=? AND learner_id=?').run(questionId, task.learner_id);
      }
    }
    db.prepare('DELETE FROM agent_practice_tasks WHERE id=?').run(task.id);
    db.prepare(
      'UPDATE agent_plan_steps SET practice_generated=MAX(0, practice_generated-?), updated_at=? WHERE id=?',
    ).run(questionIds.length, nowIso(), task.step_id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  logEvent({
    learnerId: plan.learner_id,
    actor: 'parent',
    type: 'agent.plan.practice.discard',
    payload: { planId: plan.id, stepId: task.step_id, taskId: task.id, count: questionIds.length },
  });
  return { ok: true, taskId: task.id, count: questionIds.length };
}

function completeStep(plan, step, now) {  db.prepare(
    "UPDATE agent_plan_steps SET status='done', completed_at=?, updated_at=? WHERE id=?",
  ).run(now, now, step.id);
  const next = firstPendingStep(plan.id);
  if (next) {
    activateStepRow(plan.id, next, now);
    return { nextStepId: next.id, planDone: false };
  }
  db.prepare(
    "UPDATE agent_plans SET status='done', completed_at=?, updated_at=? WHERE id=?",
  ).run(now, now, plan.id);
  return { nextStepId: '', planDone: true };
}

/**
 * 孩子每次答题后调用：检查主动练习任务是否完成；整批完成后步骤完成，
 * 自动激活下一步。重复调用是幂等的。
 */
export function syncPracticeTaskProgress({ tenantId = 'default', learnerId } = {}) {
  const tasks = db.prepare(
    `SELECT * FROM agent_practice_tasks
      WHERE tenant_id=? AND learner_id=? AND status='assigned'
      ORDER BY created_at`,
  ).all(tenantId, String(learnerId || ''));
  const completed = [];
  const advanced = [];
  for (const task of tasks) {
    const questionIds = parseJson(task.question_ids, []);
    if (!questionIds.length) continue;
    const done = questionIds.filter((questionId) => {
      const row = db.prepare(
        'SELECT COUNT(*) AS c FROM attempts WHERE learner_id=? AND question_id=?',
      ).get(learnerId, questionId);
      return Number(row?.c) > 0;
    }).length;
    if (done === Number(task.completed_count) && done < questionIds.length) continue;
    db.prepare(
      'UPDATE agent_practice_tasks SET completed_count=? WHERE id=?',
    ).run(done, task.id);
    if (done < questionIds.length) continue;
    const now = nowIso();
    db.prepare(
      "UPDATE agent_practice_tasks SET status='completed', completed_at=? WHERE id=?",
    ).run(now, task.id);
    completed.push(task.id);
    const step = db.prepare('SELECT * FROM agent_plan_steps WHERE id=?').get(task.step_id);
    if (!step || step.status === 'done' || Number(task.credited)) continue;
    db.prepare('UPDATE agent_practice_tasks SET credited=1 WHERE id=?').run(task.id);
    const nextCompleted = (Number(step.practice_completed) || 0) + Number(task.target_count || 0);
    db.prepare(
      'UPDATE agent_plan_steps SET practice_completed=?, updated_at=? WHERE id=?',
    ).run(nextCompleted, now, step.id);
    if (nextCompleted < (Number(step.practice_target) || 0)) continue;
    const plan = db.prepare('SELECT * FROM agent_plans WHERE id=?').get(task.plan_id);
    if (!plan || plan.status !== 'active') continue;
    const result = completeStep(plan, step, now);
    advanced.push({ stepId: step.id, ...result });
    const thread = db.prepare('SELECT * FROM agent_collab_threads WHERE plan_id=?').get(plan.id);
    if (thread) {
      appendCollabMessage({
        threadId: thread.id,
        role: 'teacher',
        definitionId: plan.teacher_definition_id,
        content: result.planDone
          ? `第 ${step.week || 1} 周「${step.title}」完成，整个计划已完成。`
          : `第 ${step.week || 1} 周「${step.title}」完成，进入下一步。`,
        meta: { stepId: step.id, ...result },
      });
    }
    logEvent({
      learnerId,
      actor: 'agent',
      type: 'agent.plan.step_done',
      payload: { planId: plan.id, stepId: step.id, ...result },
    });
  }
  return { completedTasks: completed, advanced };
}

/* ---------------- L2 自动排练习 ---------------- */

const AUTO_BATCH_SIZE = 5;
const MAX_AUTO_BATCHES_PER_DAY = 2;
const MAX_AUTO_QUESTIONS_PER_DAY = 12;
const MAX_AUTO_BATCHES_PER_WEEK = 10;
const MAX_AUTO_QUESTIONS_PER_WEEK = 60;

function weekStartOf(date) {
  const d = new Date(Date.UTC(
    date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(),
  ));
  const offset = (d.getUTCDay() + 6) % 7; // 周一为一周起点
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

export function setPlanAutonomy({
  tenantId = 'default', planId, level = 'guided',
} = {}) {
  const plan = planRow(tenantId, planId);
  if (!plan) throw fail('plan_not_found', '学习计划不存在');
  if (!['guided', 'scheduled'].includes(level)) throw fail('bad_autonomy', '自主级别只能是 guided 或 scheduled');
  if (!['active', 'paused'].includes(plan.status)) throw fail('plan_not_active', '计划启动后才能切换自动排练习');
  const now = nowIso();
  db.prepare(
    'UPDATE agent_plans SET autonomy_level=?, updated_at=? WHERE id=? AND tenant_id=?',
  ).run(level, now, plan.id, tenantId);
  const thread = db.prepare('SELECT * FROM agent_collab_threads WHERE plan_id=?').get(plan.id);
  if (thread) {
    appendCollabMessage({
      threadId: thread.id,
      role: 'reviewer',
      content: level === 'scheduled'
        ? `已开启自动排练习：每天最多 ${MAX_AUTO_BATCHES_PER_DAY} 批 / ${MAX_AUTO_QUESTIONS_PER_DAY} 题，每周最多 ${MAX_AUTO_BATCHES_PER_WEEK} 批 / ${MAX_AUTO_QUESTIONS_PER_WEEK} 题；步骤完成后自动衔接下一步。`
        : '已关闭自动排练习，练习仍需家长在计划页手动生成。',
      meta: { autonomyLevel: level },
    });
  }
  logEvent({
    learnerId: plan.learner_id, actor: 'parent', type: 'agent.plan.autonomy',
    payload: { planId: plan.id, level },
  });
  return getPlan({ tenantId, planId: plan.id });
}

/**
 * 扫描已开启自动排练习的计划：当前步骤没有在途任务时，按日/周额度主动生成一批。
 * 每次最多处理 10 个计划；每个孩子每天最多 2 批 / 12 题、每周最多 10 批 / 60 题。
 */
export async function runPlanScheduler({
  tenantId = '', now = new Date(), maxPlans = 10,
} = {}) {
  const today = now.toISOString().slice(0, 10);
  const weekStart = weekStartOf(now);
  const clauses = [
    "p.status='active'",
    "p.autonomy_level='scheduled'",
    "s.status='active'",
  ];
  const params = [];
  if (tenantId) { clauses.push('p.tenant_id=?'); params.push(tenantId); }
  const rows = db.prepare(
    `SELECT p.*, s.id AS active_step_id, s.title AS active_step_title,
            s.week, s.practice_target, s.practice_generated
       FROM agent_plans p
       JOIN agent_plan_steps s ON s.plan_id=p.id
      WHERE ${clauses.join(' AND ')}
      ORDER BY p.updated_at LIMIT ?`,
  ).all(...params, Math.max(1, Math.min(50, Number(maxPlans) || 10)));

  const actions = [];
  const errors = [];
  let generated = 0;
  let skipped = 0;
  for (const plan of rows) {
    const existing = db.prepare(
      "SELECT id FROM agent_practice_tasks WHERE step_id=? AND status IN ('assigned','draft') LIMIT 1",
    ).get(plan.active_step_id);
    if (existing) {
      skipped += 1;
      actions.push({ planId: plan.id, stepId: plan.active_step_id, action: 'skip', reason: 'task_pending' });
      continue;
    }
    const todayTasks = db.prepare(
      `SELECT COUNT(*) AS batches, COALESCE(SUM(target_count),0) AS questions
         FROM agent_practice_tasks
        WHERE learner_id=? AND source='scheduler' AND substr(created_at,1,10)=?`,
    ).get(plan.learner_id, today) || {};
    const weekTasks = db.prepare(
      `SELECT COUNT(*) AS batches, COALESCE(SUM(target_count),0) AS questions
         FROM agent_practice_tasks
        WHERE learner_id=? AND source='scheduler'
          AND substr(created_at,1,10)>=? AND substr(created_at,1,10)<=?`,
    ).get(plan.learner_id, weekStart, today) || {};
    const batches = Number(todayTasks.batches) || 0;
    const questions = Number(todayTasks.questions) || 0;
    const weekBatches = Number(weekTasks.batches) || 0;
    const weekQuestions = Number(weekTasks.questions) || 0;
    if (batches >= MAX_AUTO_BATCHES_PER_DAY || questions >= MAX_AUTO_QUESTIONS_PER_DAY) {
      skipped += 1;
      actions.push({ planId: plan.id, stepId: plan.active_step_id, action: 'skip', reason: 'daily_limit' });
      continue;
    }
    if (weekBatches >= MAX_AUTO_BATCHES_PER_WEEK || weekQuestions >= MAX_AUTO_QUESTIONS_PER_WEEK) {
      skipped += 1;
      actions.push({ planId: plan.id, stepId: plan.active_step_id, action: 'skip', reason: 'weekly_limit' });
      continue;
    }
    const cap = Math.max(1, Number(plan.practice_target) || 5) * 2;
    const remainingStep = cap - (Number(plan.practice_generated) || 0);
    const count = Math.min(
      AUTO_BATCH_SIZE,
      MAX_AUTO_QUESTIONS_PER_DAY - questions,
      MAX_AUTO_QUESTIONS_PER_WEEK - weekQuestions,
      remainingStep,
    );
    if (count <= 0) {
      skipped += 1;
      actions.push({ planId: plan.id, stepId: plan.active_step_id, action: 'skip', reason: 'step_cap' });
      continue;
    }
    try {
      const out = await generateStepPractice({
        tenantId: plan.tenant_id,
        planId: plan.id,
        stepId: plan.active_step_id,
        count,
        source: 'scheduler',
      });
      generated += 1;
      actions.push({
        planId: plan.id, stepId: plan.active_step_id, action: 'generated',
        taskId: out.task.id, count: out.task.targetCount,
      });
    } catch (e) {
      errors.push({
        planId: plan.id, stepId: plan.active_step_id,
        code: e.code || 'scheduler_failed', message: e.message,
      });
    }
  }
  if (generated || errors.length) {
    logEvent({
      learnerId: '',
      actor: 'scheduler',
      type: 'agent.plan.scheduler',
      payload: { checked: rows.length, generated, skipped, errors: errors.length, today },
    });
  }
  return { checked: rows.length, generated, skipped, actions, errors };
}

/** 启动周期调度；默认 30 分钟扫一次，测试与 CLI 可直接调用 runPlanScheduler。 */
export function startPlanScheduler({ intervalMs = 30 * 60_000 } = {}) {
  const timer = setInterval(() => {
    runPlanScheduler().catch((e) => console.warn('[plan-scheduler]', e.message));
  }, Math.max(60_000, Number(intervalMs) || 30 * 60_000));
  timer.unref?.();
  return timer;
}

/* ---------------- 家长日报 ---------------- */

export function buildDailyReport({
  tenantId = 'default', learnerId, date = '',
} = {}) {
  const learner = learnerOf(tenantId, learnerId);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date))
    ? String(date)
    : new Date().toISOString().slice(0, 10);
  const planRows = db.prepare(
    `SELECT * FROM agent_plans
      WHERE tenant_id=? AND learner_id=?
        AND (status IN ('draft','active','paused') OR substr(completed_at,1,10)=?)
      ORDER BY updated_at DESC LIMIT 5`,
  ).all(tenantId, learner.id, day);
  const plans = planRows.map((plan) => {
    const steps = db.prepare(
      'SELECT * FROM agent_plan_steps WHERE plan_id=? ORDER BY seq',
    ).all(plan.id);
    const done = steps.filter((step) => step.status === 'done').length;
    const active = steps.find((step) => step.status === 'active') || null;
    return {
      id: plan.id,
      subject: plan.subject,
      goal: plan.goal,
      status: plan.status,
      autonomyLevel: plan.autonomy_level,
      weeks: Number(plan.weeks) || 1,
      planType: plan.plan_type || 'short',
      progress: { done, total: steps.length },
      activeStep: active ? {
        id: active.id, week: Number(active.week) || 1, title: active.title,
        practiceCompleted: Number(active.practice_completed) || 0,
        practiceTarget: Number(active.practice_target) || 0,
      } : null,
    };
  });

  const taskRows = db.prepare(
    `SELECT * FROM agent_practice_tasks
      WHERE tenant_id=? AND learner_id=? AND substr(created_at,1,10)=?
      ORDER BY created_at`,
  ).all(tenantId, learner.id, day);
  const autoTasks = taskRows.filter((task) => task.source === 'scheduler');
  const attempts = db.prepare(
    `SELECT COUNT(*) AS answered, COALESCE(SUM(correct),0) AS correct
       FROM attempts WHERE learner_id=? AND substr(created_at,1,10)=?`,
  ).get(learner.id, day) || {};
  const answered = Number(attempts.answered) || 0;
  const correct = Number(attempts.correct) || 0;
  const stepsCompleted = db.prepare(
    `SELECT s.id,s.plan_id,s.week,s.title,s.completed_at
       FROM agent_plan_steps s
       JOIN agent_plans p ON p.id=s.plan_id
      WHERE p.tenant_id=? AND p.learner_id=? AND substr(s.completed_at,1,10)=?
      ORDER BY s.completed_at`,
  ).all(tenantId, learner.id, day).map((row) => ({
    id: row.id,
    planId: row.plan_id,
    week: Number(row.week) || 1,
    title: row.title,
    completedAt: row.completed_at,
  }));

  const weekStart = weekStartOf(new Date(`${day}T00:00:00Z`));
  const weekAttempts = db.prepare(
    `SELECT COUNT(*) AS answered, COALESCE(SUM(correct),0) AS correct
       FROM attempts
      WHERE learner_id=? AND substr(created_at,1,10)>=? AND substr(created_at,1,10)<=?`,
  ).get(learner.id, weekStart, day) || {};
  const weekAuto = db.prepare(
    `SELECT COUNT(*) AS batches, COALESCE(SUM(target_count),0) AS questions
       FROM agent_practice_tasks
      WHERE learner_id=? AND source='scheduler'
        AND substr(created_at,1,10)>=? AND substr(created_at,1,10)<=?`,
  ).get(learner.id, weekStart, day) || {};
  const weekSteps = db.prepare(
    `SELECT COUNT(*) AS c FROM agent_plan_steps s
       JOIN agent_plans p ON p.id=s.plan_id
      WHERE p.tenant_id=? AND p.learner_id=?
        AND substr(s.completed_at,1,10)>=? AND substr(s.completed_at,1,10)<=?`,
  ).get(tenantId, learner.id, weekStart, day) || {};
  const weekAnswered = Number(weekAttempts.answered) || 0;
  const weekCorrect = Number(weekAttempts.correct) || 0;

  return {
    date: day,
    learnerId: learner.id,
    learnerName: learner.name,
    plans,
    practice: {
      answered,
      correct,
      accuracy: answered ? Math.round((correct / answered) * 1000) / 1000 : 0,
    },
    tasks: {
      total: taskRows.length,
      assigned: taskRows.filter((task) => task.status === 'assigned').length,
      completed: taskRows.filter((task) => task.status === 'completed').length,
      questions: taskRows.reduce((sum, task) => sum + (Number(task.target_count) || 0), 0),
      completedQuestions: taskRows.reduce((sum, task) => sum + (Number(task.completed_count) || 0), 0),
    },
    auto: {
      batches: autoTasks.length,
      questions: autoTasks.reduce((sum, task) => sum + (Number(task.target_count) || 0), 0),
      completed: autoTasks.filter((task) => task.status === 'completed').length,
    },
    week: {
      start: weekStart,
      answered: weekAnswered,
      correct: weekCorrect,
      accuracy: weekAnswered ? Math.round((weekCorrect / weekAnswered) * 1000) / 1000 : 0,
      autoBatches: Number(weekAuto.batches) || 0,
      autoQuestions: Number(weekAuto.questions) || 0,
      stepsCompleted: Number(weekSteps.c) || 0,
    },
    stepsCompleted,
    needsAttention: plans.some((plan) => plan.status === 'paused')
      || taskRows.some((task) => task.status === 'assigned'),
  };
}
