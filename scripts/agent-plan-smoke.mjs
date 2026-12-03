import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-plan-'));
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

const PORT = 18099;
const quizPrompts = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let json = {};
    try { json = JSON.parse(body || '{}'); } catch { /* ignore */ }
    const text = (json.messages || []).map((item) => item.content).join('\n');
    quizPrompts.push(text);
    const match = text.match(/请生成\s*(\d+)\s*道/);
    const count = Math.max(1, Math.min(10, Number(match?.[1]) || 3));
    const questions = Array.from({ length: count }, (_, index) => ({
      tag: '分数应用题',
      stem: `主动练习第 ${quizPrompts.length}-${index + 1} 题：先圈条件再列式。`,
      options: ['先读题圈条件', '直接看答案', '跳过条件', '只写结果'],
      answerIdx: 0,
      explanation: '先读题、圈条件，再找数量关系。',
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock-plan', object: 'chat.completion', model: json.model || 'mock',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: JSON.stringify({ questions }) },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    }));
  });
});
await new Promise((resolve) => mock.listen(PORT, '127.0.0.1', resolve));

try {
  const { db, nowIso } = await import('../server/src/db.js');
  const { saveLlmSettings } = await import('../server/src/llm.js');
  const {
    activatePlanStep, approvePlan, approvePracticeTask, buildDailyReport, deletePlan,
    discardPracticeTask, generatePlan, generateStepPractice, getCollaboration, getPlan,
    getPracticeTaskQuestions, listPlans, pausePlan, resumePlan, runPlanScheduler,
    setPlanAutonomy, syncPracticeTaskProgress,
  } = await import('../server/src/agentPlatform/plans.js');

  saveLlmSettings({
    currentId: 'prov_plan',
    providers: [{
      id: 'prov_plan', name: 'Mock Plan', protocol: 'openai-completions',
      baseUrl: `http://127.0.0.1:${PORT}/v1`, apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const now = nowIso();
  function addLearner(id, name) {
    db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(id, name, '学', '三年级', '上', '人教版', now);
  }
  function addSkill(learnerId, skill, mastery) {
    db.prepare(
      `INSERT INTO learner_skill_state(learner_id,skill,subject,mastery,confidence,evidence_count,updated_at)
       VALUES(?,?,?,?,?,?,?)`,
    ).run(learnerId, skill, '数学', mastery, 0.7, 2, now);
  }
  function addDirective(learnerId) {
    db.prepare(
      `INSERT INTO expert_directives(
         id,tenant_id,learner_id,subject,created_by,goal,focus_skills,status,
         effective_from,effective_to,approved_by,approved_at,created_at,updated_at
       ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      'ed_plan', 'default', learnerId, '数学', 'parent', '减少应用题漏条件',
      JSON.stringify(['读题标记条件', '数量关系图']), 'active',
      now.slice(0, 10), '2099-12-31', 'parent', now, now, now,
    );
  }
  db.prepare(
    `INSERT INTO agent_definitions(id,tenant_id,type,subject,stage,name,system_prompt,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run('ad_plan', 'default', 'tutor', '数学', 'all', '数学计划老师', '你是数学老师。', now, now);

  addLearner('lrn_plan', '小计');
  addSkill('lrn_plan', '分数应用题', 0.32);
  addSkill('lrn_plan', '数量关系', 0.41);
  addDirective('lrn_plan');

  const draft = generatePlan({ tenantId: 'default', learnerId: 'lrn_plan', subject: '数学' });
  ok(draft.status === 'draft', '生成计划先进入草案');
  ok(draft.steps.length === 3, '计划拆成三个步骤');
  ok(draft.steps[0].title.includes('读题标记条件'), '第一步优先使用方针重点', draft.steps[0].title);
  ok(draft.source === 'expert_directive' && draft.sourceDirectiveGoal === '减少应用题漏条件',
    '计划记录专家方针来源');
  ok(draft.teacherDefinitionId === 'ad_plan' && draft.teacherName === '数学计划老师',
    '计划绑定学科老师定义');
  ok(draft.autonomyLevel === 'guided', '自主级别为引导式');
  ok(listPlans({ tenantId: 'default', learnerId: 'lrn_plan' }).length === 1, '计划可按孩子列出');
  ok(listPlans({ tenantId: 'other', learnerId: 'lrn_plan' }).length === 0, '计划按租户隔离');
  await rejectsCode(
    () => generateStepPractice({ tenantId: 'default', planId: draft.id, stepId: draft.steps[0].id }),
    'plan_not_active',
    '草案阶段不能主动生成练习',
  );
  await rejectsCode(
    () => generatePlan({ tenantId: 'default', learnerId: 'lrn_plan', subject: '数学' }),
    'plan_exists',
    '同科已有进行中计划时不能重复生成',
  );

  const active = approvePlan({ tenantId: 'default', planId: draft.id, approvedBy: 'parent' });
  ok(active.status === 'active', '批准后计划进入运行');
  ok(active.steps[0].status === 'active', '第一步自动成为当前步骤');
  ok(active.approvedBy === 'parent' && active.approvedAt, '记录批准人');
  await rejectsCode(
    () => approvePlan({ tenantId: 'default', planId: draft.id }),
    'plan_not_draft',
    '已批准计划不能重复批准',
  );
  await rejectsCode(
    () => generateStepPractice({
      tenantId: 'default', planId: draft.id, stepId: active.steps[1].id,
    }),
    'step_not_active',
    '只有当前步骤可以生成练习',
  );

  const practice1 = await generateStepPractice({
    tenantId: 'default', planId: draft.id, stepId: active.steps[0].id, count: 3,
  });
  ok(practice1.questions.length === 3, '当前步骤生成 3 道练习');
  ok(practice1.task.targetCount === 3 && practice1.task.status === 'draft', '手动练习先进入待家长确认');
  ok(practice1.plan.steps[0].practiceGenerated === 3, '步骤记录已生成题量');
  const savedQuestions = db.prepare('SELECT * FROM questions WHERE learner_id=?').all('lrn_plan');
  ok(savedQuestions.length === 3, '练习题目进入孩子端题库');
  ok(quizPrompts.some((text) => text.includes('请生成 3 道')), '出题提示带本次题量');
  const preview = getPracticeTaskQuestions({
    tenantId: 'default', planId: draft.id, taskId: practice1.task.id,
  });
  ok(preview.questions.length === 3 && preview.questions[0].answerIdx >= 0,
    '家长可预览题目和正确答案');
  ok(Boolean(preview.questions[0].explanation), '预览包含解析');
  const approvedTask = approvePracticeTask({
    tenantId: 'default', planId: draft.id, taskId: practice1.task.id,
  });
  ok(approvedTask.task.status === 'assigned', '家长确认后题目才发给孩儿');
  const discardTaskOut = await generateStepPractice({
    tenantId: 'default', planId: draft.id, stepId: active.steps[0].id, count: 3,
  });
  discardPracticeTask({
    tenantId: 'default', planId: draft.id, taskId: discardTaskOut.task.id,
  });
  const afterDiscard = getPlan({ tenantId: 'default', planId: draft.id });
  ok(afterDiscard.steps[0].practiceGenerated === 3, '放弃待确认练习会回退题量');

  const before = syncPracticeTaskProgress({ tenantId: 'default', learnerId: 'lrn_plan' });
  ok(before.completedTasks.length === 0, '未答题时任务不完成');

  function answerAll(learnerId = 'lrn_plan') {
    const rows = db.prepare(
      `SELECT q.* FROM questions q
        WHERE q.learner_id=? AND NOT EXISTS (
          SELECT 1 FROM attempts a WHERE a.learner_id=q.learner_id AND a.question_id=q.id
        )`,
    ).all(learnerId);
    for (const row of rows) {
      db.prepare(
        'INSERT INTO attempts(id,learner_id,question_id,choice,correct,created_at) VALUES(?,?,?,?,?,?)',
      ).run(`at_${learnerId}_${row.id}`, learnerId, row.id, row.answer_idx, 1, nowIso());
    }
    return rows.length;
  }

  ok(answerAll() === 3, '完成第一批练习');
  const synced1 = syncPracticeTaskProgress({ tenantId: 'default', learnerId: 'lrn_plan' });
  ok(synced1.completedTasks.length === 1, '答题后练习任务完成');
  ok(synced1.advanced.some((item) => item.nextStepId === active.steps[1].id), '第一步完成后自动推进第二步');
  const afterFirst = getPlan({ tenantId: 'default', planId: draft.id });
  ok(afterFirst.steps[0].status === 'done', '第一步标记完成');
  ok(afterFirst.steps[1].status === 'active', '第二步自动激活');
  ok(afterFirst.steps[0].practiceCompleted === 3, '步骤记录完成题量');
  const repeat = syncPracticeTaskProgress({ tenantId: 'default', learnerId: 'lrn_plan' });
  ok(repeat.completedTasks.length === 0, '重复同步不会重复计数');

  const practice2 = await generateStepPractice({
    tenantId: 'default', planId: draft.id, stepId: afterFirst.steps[1].id, count: 5,
  });
  ok(practice2.task.targetCount === 5, '第二步生成 5 道练习');
  approvePracticeTask({ tenantId: 'default', planId: draft.id, taskId: practice2.task.id });
  ok(answerAll() === 5, '完成第二批练习');
  const synced2 = syncPracticeTaskProgress({ tenantId: 'default', learnerId: 'lrn_plan' });
  ok(synced2.advanced.some((item) => item.nextStepId === afterFirst.steps[2].id), '第二步完成后推进第三步');

  const practice3 = await generateStepPractice({
    tenantId: 'default', planId: draft.id, stepId: afterFirst.steps[2].id, count: 4,
  });
  ok(practice3.task.targetCount === 4, '第三步生成 4 道练习');
  approvePracticeTask({ tenantId: 'default', planId: draft.id, taskId: practice3.task.id });
  await rejectsCode(
    () => generateStepPractice({
      tenantId: 'default', planId: draft.id, stepId: afterFirst.steps[2].id, count: 10,
    }),
    'practice_limit_reached',
    '步骤练习量达到硬上限时拒绝继续出题',
  );
  ok(answerAll() === 4, '完成第三批练习');
  const synced3 = syncPracticeTaskProgress({ tenantId: 'default', learnerId: 'lrn_plan' });
  ok(synced3.advanced.some((item) => item.planDone === true), '最后一步完成后计划结束');
  const done = getPlan({ tenantId: 'default', planId: draft.id });
  ok(done.status === 'done' && done.completedAt, '计划标记完成');
  ok(done.steps.every((step) => step.status === 'done'), '所有步骤完成');
  await rejectsCode(
    () => generateStepPractice({ tenantId: 'default', planId: draft.id, stepId: done.steps[2].id }),
    'plan_not_active',
    '已完成计划不能继续出题',
  );

  addLearner('lrn_pause', '小停');
  addSkill('lrn_pause', '退位减法', 0.4);
  const pauseDraft = generatePlan({ tenantId: 'default', learnerId: 'lrn_pause', subject: '数学' });
  ok(pauseDraft.source === 'planner', '没有方针时由规划师按薄弱点生成');
  const paused = pausePlan({ tenantId: 'default', planId: pauseDraft.id });
  ok(paused.status === 'paused', '草案可以暂停');
  const resumed = resumePlan({ tenantId: 'default', planId: pauseDraft.id });
  ok(resumed.status === 'active' && resumed.steps[0].status === 'active', '继续后自动启动第一步');
  const paused2 = pausePlan({ tenantId: 'default', planId: pauseDraft.id });
  await rejectsCode(
    () => generateStepPractice({
      tenantId: 'default', planId: pauseDraft.id, stepId: paused2.steps[0].id,
    }),
    'plan_not_active',
    '暂停后不能生成练习',
  );

  addLearner('lrn_pause_practice', '小练');
  addSkill('lrn_pause_practice', '退位减法', 0.35);
  const pausePracticeDraft = generatePlan({
    tenantId: 'default', learnerId: 'lrn_pause_practice', subject: '数学',
  });
  const pausePracticeActive = approvePlan({
    tenantId: 'default', planId: pausePracticeDraft.id,
  });
  const pausePracticeTask = await generateStepPractice({
    tenantId: 'default',
    planId: pausePracticeDraft.id,
    stepId: pausePracticeActive.steps[0].id,
    count: 3,
  });
  ok(pausePracticeTask.task.targetCount === 3, '暂停前已布置的练习保留');
  approvePracticeTask({
    tenantId: 'default', planId: pausePracticeDraft.id, taskId: pausePracticeTask.task.id,
  });
  pausePlan({ tenantId: 'default', planId: pausePracticeDraft.id });
  answerAll('lrn_pause_practice');
  const pausedSync = syncPracticeTaskProgress({
    tenantId: 'default', learnerId: 'lrn_pause_practice',
  });
  ok(pausedSync.completedTasks.length === 1, '暂停期间完成练习任务');
  ok(pausedSync.advanced.length === 0, '暂停期间不自动推进步骤');
  const pausedProgress = getPlan({ tenantId: 'default', planId: pausePracticeDraft.id });
  ok(pausedProgress.steps[0].status === 'active'
    && pausedProgress.steps[0].practiceCompleted === 3, '暂停期间只累计进度不推进');
  const resumedAfterPractice = resumePlan({
    tenantId: 'default', planId: pausePracticeDraft.id,
  });
  ok(resumedAfterPractice.steps[0].status === 'done', '继续计划时补收已完成步骤');
  ok(resumedAfterPractice.steps[1].status === 'active', '补收后自动进入下一步');

  addLearner('lrn_discard', '小弃');
  const discard = generatePlan({ tenantId: 'default', learnerId: 'lrn_discard', subject: '数学' });
  deletePlan({ tenantId: 'default', planId: discard.id });
  ok(listPlans({ tenantId: 'default', learnerId: 'lrn_discard' }).length === 0, '草案可以放弃');
  await rejectsCode(
    () => deletePlan({ tenantId: 'default', planId: pauseDraft.id }),
    'plan_not_draft',
    '运行中的计划不能直接删除',
  );

  addLearner('lrn_long', '小远');
  db.prepare(
    `INSERT INTO agent_definitions(id,tenant_id,type,subject,stage,name,system_prompt,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?)`,
  ).run('ad_long_teacher', 'default', 'tutor', '英语', 'all', '英语长期老师', '你是英语老师。', now, now);
  db.prepare(
    `INSERT INTO learner_skill_state(learner_id,skill,subject,mastery,confidence,evidence_count,updated_at)
     VALUES(?,?,?,?,?,?,?)`,
  ).run('lrn_long', '英语阅读', '英语', 0.3, 0.6, 2, now);
  const longDraft = generatePlan({
    tenantId: 'default', learnerId: 'lrn_long', subject: '英语', weeks: 4,
  });
  ok(longDraft.planType === 'long' && longDraft.weeks === 4, '可生成跨周长期计划');
  ok(longDraft.steps.length === 12, '4 周计划包含 12 个步骤');
  ok(longDraft.steps.filter((step) => step.week === 2).length === 3, '步骤按周分组');
  ok(longDraft.horizonDays === 28, '长期计划跨度为 28 天');
  ok(longDraft.grade === '三年级' && longDraft.term === '上', '长期计划绑定生成时的学期');
  ok(listPlans({
    tenantId: 'default', learnerId: 'lrn_long', grade: '三年级', term: '上',
  }).some((item) => item.id === longDraft.id), '按学期筛选可读到计划');
  ok(!listPlans({
    tenantId: 'default', learnerId: 'lrn_long', grade: '四年级', term: '上',
  }).some((item) => item.id === longDraft.id), '其他学期筛选不到计划');

  const collab = getCollaboration({ tenantId: 'default', planId: longDraft.id });
  ok(collab.definitions.planner?.type === 'planner', '规划师是独立 Definition');
  ok(collab.definitions.teacher?.id === 'ad_long_teacher', '学科老师是独立 Definition');
  ok(collab.definitions.reviewer?.type === 'reviewer', '教研员是独立 Definition');
  ok(collab.messages.some((message) => message.role === 'planner'), '协作线程有规划师发言');
  ok(collab.messages.some((message) => message.role === 'reviewer'), '协作线程有教研员检查');
  ok(collab.messages.some((message) => message.role === 'teacher'), '协作线程有老师接手');
  ok(collab.review?.ok === true, '教研检查通过计划');
  await rejectsCode(
    () => setPlanAutonomy({ tenantId: 'default', planId: longDraft.id, level: 'scheduled' }),
    'plan_not_active',
    '草案不能直接开启自动排练习',
  );
  const longActive = approvePlan({ tenantId: 'default', planId: longDraft.id });
  ok(longActive.status === 'active', '长期计划可批准');
  const longScheduled = setPlanAutonomy({
    tenantId: 'default', planId: longDraft.id, level: 'scheduled',
  });
  ok(longScheduled.autonomyLevel === 'scheduled', '计划可切换为自动排练习');

  const sched1 = await runPlanScheduler({ tenantId: 'default' });
  ok(sched1.generated === 1, '调度器为当前步骤自动生成练习');
  const afterSched = getPlan({ tenantId: 'default', planId: longDraft.id });
  ok(afterSched.steps[0].practiceGenerated === 5, '自动练习按批次题量生成');
  ok(afterSched.steps[0].tasks[0].source === 'scheduler', '自动练习标记调度来源');
  const sched2 = await runPlanScheduler({ tenantId: 'default' });
  ok(sched2.generated === 0 && sched2.actions.some((item) => item.reason === 'task_pending'),
    '已有在途练习时不重复出题');

  ok(answerAll('lrn_long') === 5, '完成第一批自动练习');
  syncPracticeTaskProgress({ tenantId: 'default', learnerId: 'lrn_long' });
  const sched3 = await runPlanScheduler({ tenantId: 'default' });
  ok(sched3.generated === 1, '步骤完成后调度器推进下一步');
  ok(answerAll('lrn_long') === 5, '完成第二批自动练习');
  syncPracticeTaskProgress({ tenantId: 'default', learnerId: 'lrn_long' });
  const sched4 = await runPlanScheduler({ tenantId: 'default' });
  ok(sched4.generated === 0 && sched4.actions.some((item) => item.reason === 'daily_limit'),
    '达到每日自动练习额度后停止出题');

  const report = buildDailyReport({ tenantId: 'default', learnerId: 'lrn_long' });
  ok(report.practice.answered === 10 && report.practice.correct === 10, '家长日报统计答题与正确数');
  ok(report.tasks.total === 2 && report.tasks.completed === 2, '家长日报统计练习任务');
  ok(report.auto.batches === 2 && report.auto.questions === 10, '家长日报统计自动排练习');
  ok(report.week.autoBatches === 2 && report.week.autoQuestions === 10, '家长日报包含本周累计');
  ok(report.stepsCompleted.length === 2, '家长日报统计完成步骤');
  ok(report.plans[0].progress.done === 2 && report.plans[0].progress.total === 12,
    '家长日报显示长期计划进度');
  ok(report.plans[0].activeStep?.week === 1, '家长日报显示当前周');
  const collabAfter = getCollaboration({ tenantId: 'default', planId: longDraft.id });
  ok(collabAfter.messages.some((message) => message.content.includes('自动排练习')),
    '自动出题写入协作线程');
  await rejectsCode(
    () => getCollaboration({ tenantId: 'other', planId: longDraft.id }),
    'plan_not_found',
    '协作线程按租户隔离',
  );

  addLearner('lrn_nomodel', '小无');
  const noModelDraft = generatePlan({ tenantId: 'default', learnerId: 'lrn_nomodel', subject: '数学' });
  const noModelActive = approvePlan({ tenantId: 'default', planId: noModelDraft.id });
  saveLlmSettings({
    currentId: 'prov_bad_plan',
    providers: [{
      id: 'prov_bad_plan', name: 'Unavailable', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'sk-bad', currentModel: 'bad-model',
      enabled: true, headers: [], models: [{ id: 'bad-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });
  await rejectsCode(
    () => generateStepPractice({
      tenantId: 'default', planId: noModelDraft.id, stepId: noModelActive.steps[0].id,
    }),
    'model_unavailable',
    '模型不可用时主动出题失败且不产生任务',
  );
  ok(db.prepare('SELECT COUNT(*) AS c FROM agent_practice_tasks WHERE learner_id=?').get('lrn_nomodel').c === 0,
    '出题失败不留半成品任务');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  await new Promise((resolve) => mock.close(resolve));
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
