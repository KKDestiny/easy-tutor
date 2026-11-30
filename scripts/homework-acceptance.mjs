import http from 'node:http';

const BASE = process.argv[2] || 'http://127.0.0.1:8096';
const ADMIN_PW = process.argv[3] || 'accept123';
const ADMIN_USER = process.argv[4] || 'admin';
const SKILL_URL_HOST = process.env.SKILL_URL_HOST || '127.0.0.1';
let pass = 0;
function ok(cond, name, extra = '') {
  if (!cond) throw new Error(`FAIL: ${name} ${extra}`);
  pass += 1;
  console.log(`  ✓ ${name}${extra ? ` · ${extra}` : ''}`);
}
async function req(method, path, { token, body, form, expect = 200 } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(`${BASE}/api${path}`, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (res.status !== expect) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return { status: res.status, data };
}
function dkey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function shift(key, days) {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, d); date.setDate(date.getDate() + days); return dkey(date);
}

const today = dkey();
const status = await req('GET', '/setup/status');
if (!status.data.needsSetup) {
  console.error('验收库已经初始化过，请换一个空 DATA_DIR 后重试。');
  process.exit(1);
}
console.log('初始化家庭空间');
const setup = await req('POST', '/setup', { body: { username: ADMIN_USER, password: ADMIN_PW, mode: 'family', childName: '小易', grade: '三年级', term: '上', edition: '人教版' } });
let token = setup.data.token;
const learners = (await req('GET', '/learners', { token })).data;
const learner = learners[0];
ok(learners.length === 1 && learner.name === '小易', '家庭初始化并创建孩子', learner.name);

const pair1 = (await req('GET', `/learners/${learner.id}/pair-code`, { token })).data;
const pair2 = (await req('GET', `/learners/${learner.id}/pair-code`, { token })).data;
ok(pair1.code === pair2.code && pair1.persistent === true && pair2.created === false, '配对码长期有效，刷新不会变化', pair1.code);
const pairReset = (await req('POST', `/learners/${learner.id}/pair-code`, { token, body: {} })).data;
ok(pairReset.code !== pair1.code, '家长可以主动重置配对码');
const oldPair = await req('POST', '/auth/pair', { body: { code: pair1.code }, expect: 400 });
ok(oldPair.data.error === 'invalid_code', '重置后旧配对码立即失效');
const newPair = (await req('POST', '/auth/pair', { body: { code: pairReset.code } })).data;
ok(newPair.role === 'learner' && newPair.learner.id === learner.id, '新配对码可以登录孩子端');
const secondDevice = (await req('POST', '/auth/pair', { body: { code: pairReset.code } })).data;
ok(secondDevice.role === 'learner' && secondDevice.token !== newPair.token, '同一配对码可登录多台设备');
const pair3 = (await req('GET', `/learners/${learner.id}/pair-code`, { token })).data;
ok(pair3.code === pairReset.code, '重置后重复读取保持不变');

console.log('AI 老师');
let teachers = (await req('GET', '/ai-teachers', { token })).data.teachers;
ok(teachers.length === 20 && new Set(teachers.map((t) => t.subject)).size === 5 && new Set(teachers.map((t) => t.stage)).size === 4,
  '内置 5 个学科 × 4 个学段的 AI 老师', [...new Set(teachers.map((t) => t.stage))].join('/'));
ok(new Set(teachers.map((t) => t.name)).size === 20, '20 位内置老师各有独立姓名', teachers.slice(0, 4).map((t) => t.name).join(' / '));
ok(teachers.every((t) => t.source === 'builtin' && t.enabled && t.systemPrompt
  && t.expertise?.domains?.length && t.expertise?.methods?.length
  && t.expertise?.errorPatterns?.length && t.expertise?.qualityChecks?.length
  && t.systemPrompt.includes('专业教研档案')),
  '每位内置老师都有结构化教研档案而非只有提示词');
const math = teachers.find((t) => t.subject === '数学' && t.stage === 'primary_high');
const originalMathName = math.name;

console.log('布置与查看作业');
const created = (await req('POST', `/learners/${learner.id}/homework`, {
  token, body: { subject: '数学', title: '两位数的加减法', date: today, scope: 'day', source: 'teacher', teacherName: '王老师', text: '1. 25+37=\n2. 84-29=' }, expect: 201,
})).data;
ok(created.id && created.questions.length === 2, '按题号自动拆题', `${created.questions.length} 题`);
ok(created.aiHelpEnabled === false, 'AI 辅导默认关闭');
ok(created.aiTeacher?.id === math.id && created.aiTeacher?.stage === 'primary_high', '自动匹配同学科、同学段 AI 老师', created.aiTeacher?.name);

let list = (await req('GET', `/learners/${learner.id}/homework?from=${today}&to=${today}`, { token })).data;
ok(list.assignments.length === 1 && list.assignments[0].id === created.id, '家长按天读取作业');
const emptyEvals = (await req('GET', `/homework/${created.id}/evaluations`, { token })).data;
ok(Array.isArray(emptyEvals.items) && emptyEvals.items.length === 0, '新作业默认没有 AI 评价记录');
const noFiles = await req('POST', `/homework/${created.id}/evaluations`, { token, form: new FormData(), expect: 400 });
ok(noFiles.data.error === 'files_required', 'AI 评价必须提交孩子作业照片');
const photoForm = new FormData();
photoForm.append('photos', new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }), 'work.png');
const noModel = await req('POST', `/homework/${created.id}/evaluations`, { token, form: photoForm, expect: 503 });
ok(noModel.data.error === 'model_required', '未配置模型时明确提示，不生成假评分');

const kidAuth = (await req('POST', '/auth/switch', { token, body: { learnerId: learner.id } })).data;
const kidToken = kidAuth.token;
list = (await req('GET', `/learners/${learner.id}/homework?from=${today}&to=${today}`, { token: kidToken })).data;
ok(list.assignments.length === 1 && list.assignments[0].questions.length === 2, '孩子能读取自己的作业和题目');
await req('GET', `/homework/${created.id}/evaluations`, { token: kidToken, expect: 403 });
ok(true, '孩子不能读取家长专属的 AI 作业评价');

const kidSubmit = new FormData();
kidSubmit.append('photos', new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' }), 'my-work.png');
const kidSubmission = (await req('POST', `/learners/${learner.id}/homework/${created.id}/submissions`, {
  token: kidToken, form: kidSubmit, expect: 201,
})).data;
ok(kidSubmission.status === 'submitted' && kidSubmission.submitterRole === 'learner' && kidSubmission.submitterName === '小易',
  '孩子可以自己拍照提交作业并记录提交人');
let parentEvals = (await req('GET', `/homework/${created.id}/evaluations`, { token })).data;
ok(parentEvals.items.length === 1 && parentEvals.items[0].status === 'submitted'
  && parentEvals.items[0].submitterRole === 'learner' && parentEvals.items[0].submitterName === '小易',
  '家长看到孩子提交且显示提交人');
list = (await req('GET', `/learners/${learner.id}/homework?from=${today}&to=${today}`, { token: kidToken })).data;
ok(list.assignments[0].submissionCount === 1 && list.assignments[0].lastSubmitterName === '小易', '孩子端显示自己的提交次数');
const pendingNoModel = await req('POST', `/homework/${created.id}/submissions/${kidSubmission.id}/evaluate`, { token, body: {}, expect: 503 });
ok(pendingNoModel.data.error === 'evaluation_failed', '未配置模型时孩子提交保持待评价，不生成假分数');
parentEvals = (await req('GET', `/homework/${created.id}/evaluations`, { token })).data;
ok(parentEvals.items[0].status === 'submitted' && parentEvals.items[0].score == null, '评价失败后提交照片与待评价状态仍保留');

const blocked = await req('POST', `/learners/${learner.id}/homework/${created.id}/tutor`, {
  token: kidToken, body: { questionId: created.questions[0].id, text: '不会做' }, expect: 403,
});
ok(blocked.data.error === 'ai_help_disabled', '未打开开关时孩子不能请教 AI 老师');

const editedOn = (await req('PATCH', `/homework/${created.id}`, { token, body: { aiHelpEnabled: true } })).data;
ok(editedOn.aiHelpEnabled === true, '编辑作业时可以直接打开 AI 辅导');
const answer = (await req('POST', `/learners/${learner.id}/homework/${created.id}/tutor`, {
  token: kidToken, body: { questionId: created.questions[0].id, text: '这道题我不知道从哪里开始' },
})).data;
ok(answer.answer?.html && answer.teacher?.name === originalMathName, '孩子发起 AI 辅导得到分步提示', answer.teacher?.name);
ok(!/答案[:：]\s*\d+/.test(answer.answer.html), '辅导回复不直接代写答案');
const history = (await req('GET', `/learners/${learner.id}/homework/${created.id}/tutor`, { token })).data;
ok(history.items.length === 1 && history.items[0].question.includes('第 1 题'), '辅导记录回读并绑定题号');
const toggledOff = (await req('PATCH', `/homework/${created.id}/ai-help`, { token, body: { enabled: false } })).data;
ok(toggledOff.aiHelpEnabled === false, '布置后可在作业卡片关闭 AI 辅导');
const toggledOn = (await req('PATCH', `/homework/${created.id}/ai-help`, { token, body: { enabled: true } })).data;
ok(toggledOn.aiHelpEnabled === true, '布置后可重新打开 AI 辅导');

const qaHw = (await req('GET', `/learners/${learner.id}/qa?date=${today}&kind=homework`, { token })).data;
const qaBook = (await req('GET', `/learners/${learner.id}/qa?date=${today}&kind=textbook`, { token })).data;
ok(qaHw.items.length === 1 && qaHw.items[0].kind === 'homework' && qaHw.items[0].homeworkTitle === '两位数的加减法',
  '作业辅导进入问答记录并标记作业类型');
ok(qaBook.items.length === 0, '课本辅导筛选不会混入作业记录');

console.log('批改与报告');
const reviewed = (await req('PATCH', `/homework/${created.id}/review`, {
  token, body: { score: 92, comment: '第二步退位记得很清楚，继续保持。', note: '下周加练退位减法。', status: 'reviewed' },
})).data;
ok(reviewed.score === 92 && reviewed.status === 'reviewed', '家长打分、评语与笔记保存');
list = (await req('GET', `/learners/${learner.id}/homework?from=${today}&to=${today}`, { token: kidToken })).data;
ok(list.assignments[0].score === 92 && list.assignments[0].parentComment.includes('退位'), '孩子能看到分数与家长评语');
ok(list.assignments[0].parentNote.includes('下周加练'), '孩子能看到家长笔记');

const report = (await req('GET', `/learners/${learner.id}/report?period=day&date=${today}`, { token })).data;
ok(report.metrics.homeworkTotal === 1 && report.metrics.homeworkReviewed === 1, '报告包含作业总量与已批改数');
ok(report.metrics.homeworkAvgScore === 92 && report.metrics.homeworkCompletionRate === 100, '报告计算作业均分与完成率', `${report.metrics.homeworkAvgScore} 分`);
ok(report.metrics.homeworkTutorQuestions === 1 && report.homework.tutorQuestions === 1, '报告统计 AI 作业辅导次数');
const group = (await req('POST', '/learner-groups', { token, body: { name: '三年级一班', grade: '三年级' }, expect: 201 })).data;
await req('PATCH', `/learners/${learner.id}`, { token, body: { groupId: group.id } });
const groupReport = (await req('GET', `/learner-groups/${group.id}/report?period=day&date=${today}`, { token })).data;
ok(groupReport.metrics.homeworkTotal === 1 && groupReport.metrics.homeworkReviewed === 1, '班级报告汇总作业总量与已批改数');
ok(groupReport.students[0].homeworkAvgScore === 92 && groupReport.students[0].homeworkTutorQuestions === 1,
  '班级报告学生明细包含作业均分与 AI 问答');

const teachingAudit = (await req('GET', '/parent/audit?category=teaching&limit=200', { token })).data;
ok(teachingAudit.items.some((item) => item.type === 'homework.tutor'), '作业辅导事件进入教学活动审计');
ok(teachingAudit.items.some((item) => item.type === 'homework.review'), '作业批改事件进入教学活动审计');

console.log('周作业跨天');
const week = (await req('POST', `/learners/${learner.id}/homework`, {
  token, body: { subject: '语文', title: '本周阅读记录', date: today, scope: 'week', aiHelpEnabled: true, text: '1. 每天读 20 分钟课外书\n2. 写一句读后感' }, expect: 201,
})).data;
ok(week.scope === 'week' && week.dueEnd === shift(week.weekStart, 6), '周作业自动计算周一至周日', `${week.weekStart}~${week.dueEnd}`);
ok(week.aiHelpEnabled === true, '手动布置作业时可直接设置 AI 辅导开关');
const nextDay = shift(today, 1);
if (nextDay <= week.dueEnd) {
  const nextList = (await req('GET', `/learners/${learner.id}/homework?from=${nextDay}&to=${nextDay}`, { token })).data;
  ok(nextList.assignments.some((a) => a.id === week.id), '周作业在本周内每天都能看到');
} else {
  ok(true, '周作业跨天范围正确（今天为周日，跳过次日显示）');
}
const [calYear, calMonth] = today.split('-').map(Number);
const monthStart = `${calYear}-${String(calMonth).padStart(2, '0')}-01`;
const monthEnd = dkey(new Date(calYear, calMonth, 0));
const monthSummary = (await req('GET', `/learners/${learner.id}/homework/summary?from=${monthStart}&to=${monthEnd}`, { token })).data;
ok(monthSummary.days.length === new Date(calYear, calMonth, 0).getDate() && monthSummary.total === 2,
  '月历汇总返回当月每天与作业总量', `${monthSummary.days.length} 天 / ${monthSummary.total} 份`);
const todaySummary = (await req('GET', `/learners/${learner.id}/homework/summary?from=${today}&to=${today}`, { token })).data;
ok(todaySummary.days[0].count === 2 && todaySummary.days[0].subjects.includes('数学') && todaySummary.days[0].subjects.includes('语文'),
  '日汇总包含当天作业数量与学科');

console.log('AI 老师管理');
const custom = (await req('POST', '/ai-teachers', {
  token, body: { subject: '编程', stage: 'senior', name: '代码小导师', profession: '少儿编程老师', description: '用积木式问题引导', systemPrompt: '你是少儿编程老师，先问孩子想做什么，再给一个小步骤。' }, expect: 201,
})).data;
ok(custom.id && custom.source === 'custom' && custom.enabled && custom.stage === 'senior', '新建带学段的自定义 AI 老师');
const clone = (await req('POST', `/ai-teachers/${math.id}/clone`, { token, expect: 201 })).data;
ok(clone.name.includes('副本') && clone.source === 'custom' && clone.stage === math.stage && clone.expertise?.domains?.length, '克隆内置 AI 老师并保留学段与专业档案');
const patched = (await req('PATCH', `/ai-teachers/${clone.id}`, { token, body: { name: '我的数学老师', enabled: false } })).data;
ok(patched.name === '我的数学老师' && patched.enabled === false, '编辑并禁用自定义老师');
const reset = (await req('POST', `/ai-teachers/${math.id}/reset`, { token })).data;
ok(reset.name === originalMathName && reset.enabled === true && reset.stage === 'primary_high', '内置老师可重置回默认提示词和学段');

const md = new Blob(['---\nname: 科学实验导师\ndescription: 带孩子做小实验\n---\n你是科学实验导师。先让孩子猜结果，再一起验证。'], { type: 'text/markdown' });
let form = new FormData();
form.append('file', md, 'SKILL.md');
form.append('subject', '科学');
form.append('stage', 'junior');
const imported = (await req('POST', '/ai-teachers/import', { token, form, expect: 201 })).data;
ok(imported.source === 'imported' && imported.name === '科学实验导师' && imported.stage === 'junior' && imported.systemPrompt.includes('先让孩子猜结果'), '从 SKILL.md 导入外部 AI 老师并指定学段');

const skillServer = http.createServer((req, res) => {
  if (req.url === '/skill.md') {
    res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
    res.end('---\nname: 阅读引导老师\ndescription: 从下载地址导入\n---\n你是阅读引导老师，先让孩子预测情节，再回到文本找依据。');
    return;
  }
  res.writeHead(404).end();
});
await new Promise((resolve) => skillServer.listen(0, '0.0.0.0', resolve));
const importedUrl = (await req('POST', '/ai-teachers/import', {
  token,
  body: { url: `http://${SKILL_URL_HOST}:${skillServer.address().port}/skill.md`, subject: '语文', stage: 'senior' },
  expect: 201,
})).data;
skillServer.close();
ok(importedUrl.source === 'imported' && importedUrl.name === '阅读引导老师' && importedUrl.stage === 'senior' && importedUrl.systemPrompt.includes('预测情节'), '从下载地址导入外部 AI 老师并指定学段');

const delBuiltin = await req('DELETE', `/ai-teachers/${math.id}`, { token, expect: 400 });
ok(delBuiltin.data.error === 'builtin_readonly', '内置老师不可删除');
for (const id of [custom.id, clone.id, imported.id, importedUrl.id]) {
  await req('DELETE', `/ai-teachers/${id}`, { token, expect: 200 });
}
teachers = (await req('GET', '/ai-teachers', { token })).data.teachers;
ok(teachers.length === 20, '删除自定义/克隆/导入老师后恢复 20 个内置');
const teacherAudit = (await req('GET', '/parent/audit?category=teaching&limit=200', { token })).data;
ok(teacherAudit.items.some((item) => item.type === 'ai_teacher.import'), 'AI 老师管理事件进入教学活动审计');
const overview = (await req('GET', '/parent/overview/content', { token })).data;
ok(overview.homework.total === 2 && overview.homework.reviewed === 1, '概览摘要统计作业总量与待批改/已批改',
  `total=${overview.homework.total} reviewed=${overview.homework.reviewed}`);
ok(overview.aiTeachers.total === 20 && overview.aiTeachers.enabled === 20 && overview.aiTeachers.stages === 4,
  '概览摘要统计 AI 老师、学段与启用数量');

console.log('模式隔离与清理');
await req('POST', '/auth/mode', { token, body: { mode: 'school' } });
const schoolAi = await req('GET', '/ai-teachers', { token, expect: 403 });
ok(schoolAi.data.error === 'forbidden' || schoolAi.status === 403, '学校模式不能访问家庭作业与 AI 老师');
await req('POST', '/auth/mode', { token, body: { mode: 'family' } });
await req('DELETE', `/homework/${created.id}`, { token });
await req('DELETE', `/homework/${week.id}`, { token });
list = (await req('GET', `/learners/${learner.id}/homework?from=${today}&to=${week.dueEnd}`, { token })).data;
ok(list.assignments.length === 0, '删除作业后列表清空');
const qaAfterDelete = (await req('GET', `/learners/${learner.id}/qa?date=${today}&kind=homework`, { token })).data;
ok(qaAfterDelete.items.length === 0, '删除作业时同步清理其辅导问答');

console.log(`\n通过 ${pass} 项，失败 0 项`);
