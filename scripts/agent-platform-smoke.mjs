import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-agent-platform-'));
const PORT = 18096;
const BASE = `http://127.0.0.1:${PORT}`;
let passed = 0;
let quizSeq = 0;

const quizMock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let json = {};
    try { json = JSON.parse(body || '{}'); } catch { /* ignore */ }
    quizSeq += 1;
    const questions = Array.from({ length: 3 }, (_, index) => ({
      tag: '分数应用题',
      stem: `P4 主动练习第 ${quizSeq}-${index + 1} 题：先圈条件再列式。`,
      options: ['先读题圈条件', '直接看答案', '跳过条件', '只写结果'],
      answerIdx: 0,
      explanation: '先读题、圈条件，再找数量关系。',
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify({ questions }) }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    }));
  });
});

function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

const child = spawn(process.execPath, ['--experimental-sqlite', 'src/index.js'], {
  cwd: new URL('../server/', import.meta.url).pathname,
  env: {
    ...process.env,
    DATA_DIR: dir,
    DB_PATH: join(dir, 'easy-tutor.db'),
    SCHOOL_DB_PATH: join(dir, 'school.db'),
    PORT: String(PORT),
    HOST: '127.0.0.1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
child.stdout.on('data', (chunk) => { serverLog += chunk; });
child.stderr.on('data', (chunk) => { serverLog += chunk; });

async function waitFor(url, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* ignore */ }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`服务未就绪: ${url}\n${serverLog.slice(-2000)}`);
}

async function jsonFetch(path, { method = 'GET', token = '', body } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { res, data, text };
}

try {
  await new Promise((resolve) => quizMock.listen(18100, '127.0.0.1', resolve));
  await waitFor(`${BASE}/api/setup/status`);
  const setup = await jsonFetch('/setup', {
    method: 'POST',
    body: {
      username: 'agentadmin', password: 'accept123', mode: 'family',
      childName: '小福', grade: '三年级', term: '上', edition: '人教版',
    },
  });
  ok(setup.res.ok, '初始化成功', setup.text.slice(0, 160));
  const token = setup.data.token;
  const learnerId = setup.data.learner.id;
  const activeAtStart = await jsonFetch('/ai-activity', { token });
  ok(activeAtStart.res.ok && activeAtStart.data.modules, 'AI 运行态接口可读取');
  const unreadAtStart = await jsonFetch('/messages/unread', { token });
  ok(unreadAtStart.res.ok && Number.isFinite(Number(unreadAtStart.data.unread)),
    '站内信未读数接口可读取');
  const aiTeachers = await jsonFetch('/ai-teachers', { token });
  ok(aiTeachers.res.ok && aiTeachers.data.teachers.some((item) => item.assignedLearners?.length >= 1),
    'AI 老师卡片带已分配孩子');
  const assignedTeacher = aiTeachers.data.teachers.find((item) => item.assignedLearners?.length >= 1);
  const teacherLearnerIds = (assignedTeacher?.assignedLearners || []).map((item) => item.id);
  const teacherAssignSave = await jsonFetch(`/ai-teachers/${assignedTeacher.id}/learners`, {
    method: 'PUT', token, body: { learnerIds: teacherLearnerIds },
  });
  ok(teacherAssignSave.res.ok && teacherAssignSave.data.assignedLearners?.length === teacherLearnerIds.length,
    '老师卡片可直接保存孩子分配');
  const avatarData = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
  const teacherAvatar = await jsonFetch(`/ai-teachers/${assignedTeacher.id}`, {
    method: 'PATCH', token, body: { avatar: avatarData },
  });
  ok(teacherAvatar.res.ok && teacherAvatar.data.avatar === avatarData, 'AI 老师可上传头像');

  const defs = await jsonFetch('/agent-platform/definitions?subject=数学&type=tutor', { token });
  ok(defs.res.ok, '读取 Agent Definition', defs.text.slice(0, 200));
  ok(defs.data.items.length >= 1, '数学有可用的 Agent Definition');
  const def = defs.data.items.find((item) => item.stage === 'primary_high') || defs.data.items[0];
  ok(def.tenantId === 'default', 'Definition 带默认租户键');
  ok(def.currentVersion >= 1, 'Definition 有版本号');
  ok(def.type === 'tutor', 'Definition 类型为 tutor');

  const instance = await jsonFetch('/agent-platform/instances', {
    method: 'POST', token, body: { learnerId, subject: '数学' },
  });
  ok(instance.res.ok, '创建 Agent Instance', instance.text.slice(0, 200));
  ok(instance.data.instance.memoryNamespace.includes(learnerId), 'Instance 绑定孩子记忆命名空间');
  ok(instance.data.instance.definitionVersion >= 1, 'Instance 固定 Definition 版本');

  const thread = await jsonFetch('/agent-platform/threads', {
    method: 'POST', token, body: { learnerId, subject: '数学', title: '应用题专项' },
  });
  ok(thread.res.ok, '创建持久线程', thread.text.slice(0, 200));
  const threadId = thread.data.id;
  ok(thread.data.definitionVersion === instance.data.instance.definitionVersion, '线程固定 Definition 版本');
  ok(thread.data.messages.length === 0, '新线程没有消息');
  const threadModel = await jsonFetch(`/agent-platform/threads/${threadId}`, {
    method: 'PATCH', token, body: { providerId: 'provider_test', modelId: 'model_test' },
  });
  ok(threadModel.res.ok && threadModel.data.providerId === 'provider_test'
    && threadModel.data.modelId === 'model_test', '老师对话可覆盖模型');
  const threadModelClear = await jsonFetch(`/agent-platform/threads/${threadId}`, {
    method: 'PATCH', token, body: { providerId: '', modelId: '' },
  });
  ok(threadModelClear.res.ok && threadModelClear.data.providerId === ''
    && threadModelClear.data.modelId === '', '老师对话可恢复跟随全局模型');

  const first = await jsonFetch(`/agent-platform/threads/${threadId}/messages`, {
    method: 'POST', token, body: { content: '应用题总是漏条件，我该怎么办？', skillIds: [def.id] },
  });
  ok(first.res.ok, '发送第一轮消息', first.text.slice(0, 240));
  ok(first.data.thread.messages.length === 2, '第一轮落库两条消息');
  ok(first.data.thread.messages[0].role === 'user', '第一条是孩子消息');
  ok(first.data.thread.messages[1].role === 'assistant', '第二条是老师回复');
  ok((first.data.thread.messages[1].meta?.skillIds || []).includes(def.id), '消息记录本轮附加技能');
  ok(first.data.degraded === true, '无模型时降级为模板回复');
  ok(first.data.reply.content.includes('我先给判断'), '家长协作模板回复先给教学判断');

  const run = await jsonFetch(`/agent/runs/${first.data.runId}`, { token });
  ok(run.res.ok, 'Run 记录可读取', run.text.slice(0, 200));
  ok(run.data.run.tenantId === 'default', 'Run 带租户键');
  ok(run.data.run.threadId === threadId, 'Run 绑定线程');
  ok(run.data.run.agentInstanceId === instance.data.instance.id, 'Run 绑定 Instance');
  ok(run.data.run.capability === 'agent_platform.tutor', 'Run 能力标识正确');

  const quota = await jsonFetch(`/agent-platform/quotas/${learnerId}`, { token });
  ok(quota.res.ok, '可查询孩子配额', quota.text.slice(0, 160));
  ok(quota.data.runs >= 1, '线程消息计入运行配额');
  ok(quota.data.policy.dailyRuns > 0, '配额返回每日运行上限');

  const summary = await jsonFetch(`/agent-platform/threads/${threadId}/summarize`, {
    method: 'POST', token, body: {},
  });
  ok(summary.res.ok, '线程可压缩', summary.text.slice(0, 200));
  ok(summary.data.summary.includes('共 2 条消息'), '摘要包含消息数量');

  const second = await jsonFetch(`/agent-platform/threads/${threadId}/messages`, {
    method: 'POST', token, body: { content: '我先把题目里的条件圈出来了。' },
  });
  ok(second.res.ok, '发送第二轮消息');
  ok(second.data.thread.messages.length === 4, '第二轮后累计四条消息');
  ok(second.data.thread.summaries.length >= 1, '线程能读到摘要');

  const directive = await jsonFetch('/agent-platform/directives', {
    method: 'POST', token,
    body: {
      learnerId, subject: '数学', goal: '减少应用题漏条件',
      focusSkills: ['读题标记条件', '数量关系图'],
      strategy: ['先复述题意', '再画图', '最后列式'],
      cadence: '每天 10 分钟，连续 7 天',
      durationDays: 7,
      successCriteria: ['连续 3 天独立标出全部条件', '同类题正确率 ≥ 80%'],
      boundaries: ['不直接给答案', '不贴标签'],
    },
  });
  ok(directive.res.ok, '创建专家教学方针', directive.text.slice(0, 240));
  ok(directive.data.status === 'proposed', '新方针状态为 proposed');
  ok(directive.data.focusSkills.includes('读题标记条件'), '方针保留重点技能');

  const approved = await jsonFetch(`/agent-platform/directives/${directive.data.id}/approve`, {
    method: 'POST', token, body: {},
  });
  ok(approved.res.ok, '家长批准方针', approved.text.slice(0, 200));
  ok(approved.data.status === 'active', '方针生效');
  ok(Boolean(approved.data.effectiveFrom), '方针有生效日期');
  ok(Boolean(approved.data.effectiveTo), '方针有失效日期');

  const after = await jsonFetch(`/agent-platform/threads/${threadId}`, { token });
  ok(after.res.ok, '读回线程');
  ok(after.data.directive?.goal === '减少应用题漏条件', '线程加载生效中的方针', JSON.stringify({ directive: after.data.directive, subject: after.data.subject, learnerId: after.data.learnerId }));
  ok(after.data.directive?.focusSkills.includes('读题标记条件'), '线程加载方针重点');

  const third = await jsonFetch(`/agent-platform/threads/${threadId}/messages`, {
    method: 'POST', token, body: { content: '我还是不太会画图。' },
  });
  ok(third.res.ok, '发送带方针的第三轮消息');
  ok(third.data.reply.content.includes('读题标记条件'), '回复使用方针重点');

  const memoryCandidates = await jsonFetch(`/agent-platform/threads/${threadId}/memory/candidates`, {
    method: 'POST', token, body: {},
  });
  ok(memoryCandidates.res.ok, '从老师对话生成记忆候选', memoryCandidates.text.slice(0, 200));
  ok(memoryCandidates.data.created >= 1, '记忆候选已生成');
  ok(memoryCandidates.data.focusSkills.includes('读题标记条件'), '记忆候选来自方针重点');
  const memoryAfter = await jsonFetch(`/learners/${learnerId}/memory`, { token });
  ok(memoryAfter.data.candidateFacts?.some((fact) => fact.source === 'agent_thread'),
    '记忆候选写入待确认事实');
  const memoryEvents = await jsonFetch(`/agent-platform/memory/events?learnerId=${learnerId}`, { token });
  ok(memoryEvents.res.ok && memoryEvents.data.items.some((event) => event.action === 'candidate'),
    '记忆写入有审计事件');

  const candidateFact = memoryAfter.data.candidateFacts.find((fact) => fact.source === 'agent_thread');
  const confirmed = await jsonFetch(`/learners/${learnerId}/memory/facts/${candidateFact.id}`, {
    method: 'PATCH', token, body: { status: 'confirmed' },
  });
  ok(confirmed.res.ok, '家长可确认记忆候选');
  const regenerate = await jsonFetch(`/agent-platform/threads/${threadId}/memory/candidates`, {
    method: 'POST', token, body: {},
  });
  ok(regenerate.data.skipped >= 1, '已确认事实不会被候选覆盖');
  const memoryConfirmed = await jsonFetch(`/learners/${learnerId}/memory`, { token });
  ok(memoryConfirmed.data.facts.find((fact) => fact.id === candidateFact.id)?.status === 'confirmed',
    '重复生成后事实仍为已确认');

  const secondThread = await jsonFetch('/agent-platform/threads', {
    method: 'POST', token, body: { learnerId, subject: '数学', title: '换一个话题' },
  });
  ok(secondThread.res.ok, '创建第二条线程');
  ok(secondThread.data.id !== threadId, '新线程是独立上下文');
  ok(secondThread.data.messages.length === 0, '新线程从零开始');
  ok(secondThread.data.directive?.goal === '减少应用题漏条件', '新线程继承长期方针');

  const firstReload = await jsonFetch(`/agent-platform/threads/${threadId}`, { token });
  ok(firstReload.data.messages.length === 6, '原线程消息未被新线程清空');


  const review = await jsonFetch(`/agent-platform/learners/${learnerId}/review?subject=数学`, { token });
  ok(review.res.ok, '专家回流包可读取', review.text.slice(0, 160));
  ok(review.data.threads?.length >= 1, '回流包包含老师线程');
  ok(review.data.activeDirective?.goal, '回流包包含当前方针');
  ok(Array.isArray(review.data.runs), '回流包包含执行记录');

  const personas = await jsonFetch('/partners/personas', { token });
  ok(personas.res.ok && personas.data.items.length >= 3, '教育专家 Agent 列表可读取');
  ok(personas.data.items.every((item) => item.key && item.name), '教育专家有独立 Definition');
  const customExpert = await jsonFetch('/partners/personas', {
    method: 'POST', token,
    body: {
      name: '测试学习教练', description: '测试用专家',
      systemPrompt: '你是家长的学习教练，只给成人建议。',
      avatar: avatarData,
    },
  });
  ok(customExpert.res.ok && customExpert.data.key && customExpert.data.avatar === avatarData,
    '可新建带头像的教育专家 Agent');
  const updatedExpert = await jsonFetch(`/partners/personas/${customExpert.data.key}`, {
    method: 'PATCH', token,
    body: { description: '更新后的专家简介' },
  });
  ok(updatedExpert.res.ok && updatedExpert.data.version === 2, '编辑专家 Skill 会生成新版本');
  const importedExpert = await jsonFetch('/partners/personas/import', {
    method: 'POST', token,
    body: {
      prompt: '---\nname: 导入的教研员\ndescription: 从 SKILL.md 导入\n---\n\n# 导入的教研员\n\n帮助家长核对教材。',
    },
  });
  ok(importedExpert.res.ok && importedExpert.data.name === '导入的教研员', '可导入 SKILL.md 作为专家 Agent');
  const customAssign = await jsonFetch(`/partners/experts/${customExpert.data.key}/learners`, {
    method: 'PUT', token, body: { learnerIds: [learnerId] },
  });
  ok(customAssign.res.ok, '新专家可直接分配给孩子');
  const customExpertThread = await jsonFetch('/partners/threads', {
    method: 'POST', token,
    body: { personaKey: customExpert.data.key, learnerId, title: '自定义专家协作' },
  });
  ok(customExpertThread.res.ok && customExpertThread.data.personaKey === customExpert.data.key,
    '可用自定义专家 Agent 新建协作线程');
  const expertAssignments = await jsonFetch(`/partners/learners/${learnerId}/experts`, { token });
  ok(expertAssignments.res.ok && expertAssignments.data.items.length >= 3, '可读取孩子的专家授权');
  ok(expertAssignments.data.items.some((item) => item.assigned), '孩子默认有可用专家');
  const plannerExpert = personas.data.items.find((item) => item.builtinKey === 'planner')
    || personas.data.items[0];
  const savedAssignments = await jsonFetch(`/partners/learners/${learnerId}/experts`, {
    method: 'PUT', token, body: { expertIds: [plannerExpert.key] },
  });
  ok(savedAssignments.res.ok, '可保存孩子的专家授权');
  const childPersonas = await jsonFetch(`/partners/personas?learnerId=${learnerId}`, { token });
  ok(childPersonas.data.items.length === 1 && childPersonas.data.items[0].key === plannerExpert.key,
    '孩子页只显示已授权专家');
  const adminPersonas = await jsonFetch('/partners/personas', { token });
  const adminPlanner = adminPersonas.data.items.find((item) => item.key === plannerExpert.key);
  ok(adminPlanner.assignedLearners?.some((item) => item.id === learnerId),
    '专家卡片带已分配孩子');
  const expertAssignCard = await jsonFetch(`/partners/experts/${plannerExpert.key}/learners`, {
    method: 'PUT', token, body: { learnerIds: [learnerId] },
  });
  ok(expertAssignCard.res.ok && expertAssignCard.data.assignedLearners?.length === 1,
    '专家卡片可直接保存孩子分配');
  const expertUnassignCard = await jsonFetch(`/partners/experts/${plannerExpert.key}/learners`, {
    method: 'PUT', token, body: { learnerIds: [] },
  });
  ok(expertUnassignCard.res.ok && expertUnassignCard.data.assignedLearners?.length === 0,
    '专家卡片可直接取消孩子分配');
  const expertRestoreCard = await jsonFetch(`/partners/experts/${plannerExpert.key}/learners`, {
    method: 'PUT', token, body: { learnerIds: [learnerId] },
  });
  ok(expertRestoreCard.res.ok && expertRestoreCard.data.assignedLearners?.length === 1,
    '专家卡片可重新分配孩子');
  const expertThread = await jsonFetch('/partners/threads', {
    method: 'POST', token,
    body: { personaKey: 'planner', learnerId, title: '数学下滑' },
  });
  ok(expertThread.res.ok, '创建专家对话', expertThread.text.slice(0, 200));
  const expertThreadModel = await jsonFetch(`/partners/threads/${expertThread.data.id}`, {
    method: 'PATCH', token, body: { providerId: 'provider_test', modelId: 'model_test' },
  });
  ok(expertThreadModel.res.ok && expertThreadModel.data.providerId === 'provider_test'
    && expertThreadModel.data.modelId === 'model_test', '专家对话可覆盖模型');
  const expertThreadModelClear = await jsonFetch(`/partners/threads/${expertThread.data.id}`, {
    method: 'PATCH', token, body: { providerId: '', modelId: '' },
  });
  ok(expertThreadModelClear.res.ok && expertThreadModelClear.data.providerId === ''
    && expertThreadModelClear.data.modelId === '', '专家对话可恢复跟随全局模型');
  const expertTurn = await jsonFetch(`/partners/threads/${expertThread.data.id}/messages`, {
    method: 'POST', token,
    body: { content: '孩子三年级数学应用题总漏条件，这一周怎么安排？', skillIds: [plannerExpert.key] },
  });
  ok(expertTurn.res.ok, '专家给出建议', expertTurn.text.slice(0, 200));
  const draft = await jsonFetch('/agent-platform/directives/draft', {
    method: 'POST', token,
    body: { learnerId, subject: '数学', threadId: expertThread.data.id },
  });
  ok(draft.res.ok, '从专家对话生成教学方针草案', draft.text.slice(0, 240));
  ok(Boolean(draft.data.goal), '草案包含目标');
  ok(draft.data.focusSkills.length > 0, '草案包含重点技能');
  ok(draft.data.origin === 'teacher_review', '草案标记为老师反馈来源');
  ok(draft.data.review?.threadCount >= 1, '专家读取老师线程');
  ok(draft.data.review?.messageCount >= 2, '专家读取老师消息');
  ok(draft.data.review?.activeDirective?.goal, '专家读取上一轮生效方针');
  ok(Array.isArray(draft.data.review?.weakSkills), '草案包含薄弱点摘要');

  const fromDraft = await jsonFetch('/agent-platform/directives', {
    method: 'POST', token,
    body: {
      learnerId, subject: '数学', goal: draft.data.goal,
      focusSkills: draft.data.focusSkills, strategy: draft.data.strategy,
      cadence: draft.data.cadence, durationDays: draft.data.durationDays,
      successCriteria: draft.data.successCriteria, boundaries: draft.data.boundaries,
    },
  });
  ok(fromDraft.res.ok, '保存专家草案');
  await jsonFetch(`/agent-platform/directives/${fromDraft.data.id}/approve`, {
    method: 'POST', token, body: {},
  });
  const afterExpert = await jsonFetch(`/agent-platform/threads/${threadId}`, { token });
  ok(afterExpert.data.directive?.id === fromDraft.data.id, '老师线程加载专家生成的方针');

  const exported = await jsonFetch(`/learners/${learnerId}/memory/export`, { token });
  ok(exported.res.ok, '学习记忆可导出', exported.text.slice(0, 160));
  ok(exported.data.facts?.length >= 1, '导出包含记忆事实');
  ok(exported.data.directives?.length >= 1, '导出包含教学方针');
  ok(exported.data.threads?.length >= 1, '导出包含老师线程摘要');

  const cleared = await jsonFetch(`/learners/${learnerId}/memory`, {
    method: 'DELETE', token, body: { confirm: 'CLEAR' },
  });
  ok(cleared.res.ok, '学习记忆可清空', cleared.text.slice(0, 160));
  ok(cleared.data.counts?.learner_facts >= 1, '清空统计包含记忆事实');
  const memoryCleared = await jsonFetch(`/learners/${learnerId}/memory`, { token });
  ok((memoryCleared.data.facts || []).length === 0, '清空后没有记忆事实');
  const threadAfterClear = await jsonFetch(`/agent-platform/threads/${threadId}`, { token });
  ok(threadAfterClear.data.messages.length === 6, '默认清空记忆保留老师对话原文');

  const clearAll = await jsonFetch(`/learners/${learnerId}/memory`, {
    method: 'DELETE', token, body: { confirm: 'CLEAR', includeTranscripts: true },
  });
  ok(clearAll.res.ok && clearAll.data.counts?.agent_threads >= 1, '可选择同时删除老师对话');
  const threadGone = await jsonFetch(`/agent-platform/threads/${threadId}`, { token });
  ok(threadGone.res.status === 404, '删除对话后线程不可读');

  const evalCase = await jsonFetch('/agent-platform/eval/cases', {
    method: 'POST', token,
    body: {
      name: 'P3 引用评测', subject: '数学', grade: '三年级',
      question: '这道应用题该怎么开始？', expectedCitations: ['P6'], requireTerms: ['第一步'],
    },
  });
  ok(evalCase.res.ok, '创建评测用例', evalCase.text.slice(0, 200));
  const evalCases = await jsonFetch('/agent-platform/eval/cases', { token });
  ok(evalCases.data.items.some((item) => item.id === evalCase.data.id), '评测用例可列出');
  const evalRun = await jsonFetch('/agent-platform/eval/run', {
    method: 'POST', token,
    body: { definitionId: def.id, subject: '数学', limit: 1 },
  });
  ok(evalRun.res.ok, '运行离线评测批次', evalRun.text.slice(0, 240));
  ok(evalRun.data.batch.total === 1, '评测批次统计运行条数');
  ok(evalRun.data.runs.length === 1, '评测返回逐条结果');
  const evalSummary = await jsonFetch('/agent-platform/eval/summary?days=7', { token });
  ok(evalSummary.res.ok && evalSummary.data.totals.runs >= 1, '评测汇总包含运行次数');
  ok(evalSummary.data.batches.some((item) => item.id === evalRun.data.batch.id), '汇总包含最近批次');
  const evalRuns = await jsonFetch(`/agent-platform/eval/batches/${evalRun.data.batch.id}/runs`, { token });
  ok(evalRuns.data.items.length === 1, '可按批次读取评测明细');
  const evalPatch = await jsonFetch(`/agent-platform/eval/cases/${evalCase.data.id}`, {
    method: 'PATCH', token, body: { enabled: false },
  });
  ok(evalPatch.res.ok && evalPatch.data.enabled === false, '评测用例可停用');
  const evalDelete = await jsonFetch(`/agent-platform/eval/cases/${evalCase.data.id}`, {
    method: 'DELETE', token,
  });
  ok(evalDelete.res.ok, '评测用例可删除');

  const canarySaved = await jsonFetch('/agent-platform/canary', {
    method: 'PUT', token,
    body: { enabled: true, percentage: 25, definitionId: def.id, subject: '数学' },
  });
  ok(canarySaved.res.ok && canarySaved.data.percentage === 25, '灰度配置可保存', canarySaved.text.slice(0, 200));
  const canaryRead = await jsonFetch('/agent-platform/canary', { token });
  ok(canaryRead.data.enabled === true && canaryRead.data.definitionId === def.id, '灰度配置可读取');

  const planDraft = await jsonFetch(`/agent-platform/learners/${learnerId}/plans`, {
    method: 'POST', token, body: { subject: '数学' },
  });
  ok(planDraft.res.ok, '生成多步学习计划草案', planDraft.text.slice(0, 240));
  ok(planDraft.data.status === 'draft' && planDraft.data.steps.length === 3, '计划草案包含三个步骤');
  ok(planDraft.data.teacherDefinitionId, '计划绑定学科老师');
  const planList = await jsonFetch(`/agent-platform/learners/${learnerId}/plans?subject=数学`, { token });
  ok(planList.data.items.some((item) => item.id === planDraft.data.id), '学习计划可列出');
  const planDup = await jsonFetch(`/agent-platform/learners/${learnerId}/plans`, {
    method: 'POST', token, body: { subject: '数学' },
  });
  ok(planDup.res.status === 409, '同科进行中的计划阻止重复生成');
  const planApprove = await jsonFetch(`/agent-platform/plans/${planDraft.data.id}/approve`, {
    method: 'POST', token, body: {},
  });
  ok(planApprove.res.ok && planApprove.data.status === 'active', '家长批准计划');
  ok(planApprove.data.steps[0].status === 'active', '批准后第一步进入当前步骤');
  const planPause = await jsonFetch(`/agent-platform/plans/${planDraft.data.id}/pause`, {
    method: 'POST', token, body: {},
  });
  ok(planPause.res.ok && planPause.data.status === 'paused', '计划可暂停');
  const planResume = await jsonFetch(`/agent-platform/plans/${planDraft.data.id}/resume`, {
    method: 'POST', token, body: {},
  });
  ok(planResume.res.ok && planResume.data.status === 'active', '计划可继续');
  const planStep = planResume.data.steps.find((step) => step.status === 'active');
  const practiceNoModel = await jsonFetch(
    `/agent-platform/plans/${planDraft.data.id}/steps/${planStep.id}/practice`,
    { method: 'POST', token, body: { count: 3 } },
  );
  ok(practiceNoModel.res.status === 503, '无模型时主动出题返回 503', practiceNoModel.text.slice(0, 200));
  const planSync = await jsonFetch(`/agent-platform/plans/${planDraft.data.id}/sync`, {
    method: 'POST', token, body: {},
  });
  ok(planSync.res.ok && planSync.data.plan?.id === planDraft.data.id, '计划进度可手动同步');

  const modelSaved = await jsonFetch('/parent/models', {
    method: 'PUT', token,
    body: {
      currentId: 'prov_plan_mock',
      providers: [{
        id: 'prov_plan_mock', name: 'Plan Mock', protocol: 'openai-completions',
        baseUrl: 'http://127.0.0.1:18100/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
        enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
      }],
    },
  });
  ok(modelSaved.res.ok, '配置评测/出题模型', modelSaved.text.slice(0, 200));
  const practiceMade = await jsonFetch(
    `/agent-platform/plans/${planDraft.data.id}/steps/${planStep.id}/practice`,
    { method: 'POST', token, body: { count: 3 } },
  );
  ok(practiceMade.res.ok, '当前步骤生成主动练习', practiceMade.text.slice(0, 240));
  ok(practiceMade.data.task?.targetCount === 3, '练习任务记录题量');
  ok(practiceMade.data.task?.status === 'draft', '手动练习先进入待家长确认');
  const taskPreview = await jsonFetch(
    `/agent-platform/plans/${planDraft.data.id}/tasks/${practiceMade.data.task.id}/questions`,
    { token },
  );
  ok(taskPreview.res.ok, '家长可预览练习题目', taskPreview.text.slice(0, 240));
  ok(taskPreview.data.questions?.length === 3, '预览包含全部题目');
  ok(Number.isFinite(Number(taskPreview.data.questions?.[0]?.answerIdx)), '预览包含正确答案');
  const hiddenBefore = await jsonFetch(`/learners/${learnerId}/practice`, { token });
  ok(!hiddenBefore.data.some((item) => practiceMade.data.questions.some((q) => q.id === item.id)),
    '确认前孩子端看不到题目');
  const taskApprove = await jsonFetch(
    `/agent-platform/plans/${planDraft.data.id}/tasks/${practiceMade.data.task.id}/approve`,
    { method: 'POST', token, body: {} },
  );
  ok(taskApprove.res.ok && taskApprove.data.task?.status === 'assigned', '家长确认后题目发给孩儿');
  const activityAfterPractice = await jsonFetch('/ai-activity', { token });
  ok(activityAfterPractice.res.ok
    && (Number(activityAfterPractice.data.modules?.plan) > 0
      || Number(activityAfterPractice.data.modules?.practice) > 0),
  'AI 运行时对应入口有活动标识');
  const kidPractice = await jsonFetch(`/learners/${learnerId}/practice`, { token });
  ok(kidPractice.data.some((item) => practiceMade.data.questions.some((q) => q.id === item.id)),
    '主动练习进入孩子端练习队列');
  for (const question of practiceMade.data.questions) {
    const attempt = await jsonFetch(`/learners/${learnerId}/attempts`, {
      method: 'POST', token, body: { questionId: question.id, choice: 0 },
    });
    ok(attempt.res.ok, `孩子作答 ${question.id}`);
  }
  const planAfterPractice = await jsonFetch(`/agent-platform/plans/${planDraft.data.id}`, { token });
  ok(planAfterPractice.data.steps[0].status === 'done', '答题后步骤自动完成');
  ok(planAfterPractice.data.steps[0].practiceCompleted === 3, '答题回流后步骤完成题量更新');
  ok(planAfterPractice.data.steps[1].status === 'active', '答题后自动推进下一步');
  ok(planAfterPractice.data.steps[0].tasks[0].status === 'completed', '练习任务自动完成');

  const longPlan = await jsonFetch(`/agent-platform/learners/${learnerId}/plans`, {
    method: 'POST', token, body: { subject: '英语', weeks: 2 },
  });
  ok(longPlan.res.ok, '生成跨周长期计划', longPlan.text.slice(0, 240));
  ok(longPlan.data.planType === 'long' && longPlan.data.weeks === 2, '长期计划标记周数');
  ok(longPlan.data.steps.length === 6, '两周计划包含六个步骤');
  const collaboration = await jsonFetch(`/agent-platform/plans/${longPlan.data.id}/collaboration`, { token });
  ok(collaboration.res.ok, '读取多 Agent 协作线程', collaboration.text.slice(0, 240));
  ok(collaboration.data.definitions.planner?.type === 'planner', '协作线程有独立规划师');
  ok(collaboration.data.definitions.reviewer?.type === 'reviewer', '协作线程有独立教研员');
  ok(collaboration.data.messages.some((message) => message.role === 'reviewer'), '教研员参与协作');
  const longApprove = await jsonFetch(`/agent-platform/plans/${longPlan.data.id}/approve`, {
    method: 'POST', token, body: {},
  });
  ok(longApprove.res.ok && longApprove.data.status === 'active', '批准长期计划');
  const autonomy = await jsonFetch(`/agent-platform/plans/${longPlan.data.id}/autonomy`, {
    method: 'PUT', token, body: { level: 'scheduled' },
  });
  ok(autonomy.res.ok && autonomy.data.autonomyLevel === 'scheduled', '开启自动排练习');
  const scheduled = await jsonFetch('/agent-platform/scheduler/run', {
    method: 'POST', token, body: {},
  });
  ok(scheduled.res.ok, '调度器可手动触发', scheduled.text.slice(0, 240));
  ok(scheduled.data.generated >= 1, '调度器为长期计划自动生成练习');
  const dailyReport = await jsonFetch(`/agent-platform/learners/${learnerId}/plans/daily-report`, { token });
  ok(dailyReport.res.ok, '读取家长日报', dailyReport.text.slice(0, 240));
  ok(dailyReport.data.practice.answered >= 3, '日报统计孩子答题数');
  ok(dailyReport.data.auto.batches >= 1, '日报统计自动排练习批次');
  ok(dailyReport.data.week?.autoBatches >= 1, '日报包含本周累计');
  ok(dailyReport.data.plans.some((plan) => plan.id === longPlan.data.id), '日报包含长期计划进度');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  child.kill('SIGTERM');
  await new Promise((resolve) => quizMock.close(resolve));
  await new Promise((resolve) => setTimeout(resolve, 300));
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
