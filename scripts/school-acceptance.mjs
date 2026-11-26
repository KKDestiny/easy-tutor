const BASE = process.argv[2] || 'http://127.0.0.1:8098';
const ADMIN_PW = process.argv[3] || 'accept123';
const SUFFIX = Date.now().toString(36);
let pass = 0;
let fail = 0;

function ok(condition, name, extra = '') {
  if (condition) {
    pass += 1;
    console.log(`  ✓ ${name}${extra ? ` · ${extra}` : ''}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${extra ? ` · ${extra}` : ''}`);
  }
}

async function request(path, { method = 'GET', body, token, expect = 200 } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (expect !== null && res.status !== expect) {
    const err = new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 240)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return { status: res.status, data };
}

async function loginParent() {
  const out = await request('/auth/parent', { method: 'POST', body: { password: ADMIN_PW }, expect: 200 });
  return out.data.token;
}

console.log(`学校版验收：${BASE}`);
const status = (await request('/setup/status')).data;
let adminToken;
if (status.needsSetup) {
  const setup = (await request('/setup', {
    method: 'POST',
    body: { password: ADMIN_PW, childName: '验收学生甲', grade: '五年级', term: '上', edition: '人教版' },
    expect: 200,
  })).data;
  adminToken = setup.token;
  ok(Boolean(adminToken), '初始化管理员与首个学生');
} else {
  adminToken = await loginParent();
  ok(Boolean(adminToken), '管理员登录');
}

const school = (await request('/school', { token: adminToken })).data;
ok(Boolean(school.currentTerm?.id), '学校与当前学期', school.currentTerm?.name);

let learners = (await request('/learners', { token: adminToken })).data;
if (learners.length < 2) {
  const created = (await request('/learners', {
    method: 'POST',
    token: adminToken,
    body: { name: '验收学生乙', grade: '五年级', term: '上', edition: '人教版' },
    expect: 201,
  })).data;
  learners = (await request('/learners', { token: adminToken })).data;
  ok(Boolean(created.id), '新增第二个学生');
}
ok(learners.length >= 2, '至少两个学生', `${learners.length} 人`);

const group = (await request('/learner-groups', {
  method: 'POST',
  token: adminToken,
  body: { name: `验收班级${SUFFIX}`, grade: '五年级' },
  expect: 201,
})).data;
ok(Boolean(group.id), '创建班级', group.name);

for (const learner of learners.slice(0, 2)) {
  await request(`/learners/${learner.id}`, { method: 'PATCH', token: adminToken, body: { groupId: group.id } });
}
const grouped = (await request('/learners', { token: adminToken })).data;
ok(grouped.slice(0, 2).every((l) => l.groupId === group.id), '学生加入班级');

const teacherUsername = `teacher_${SUFFIX}`;
const teacher = (await request('/school/staff', {
  method: 'POST',
  token: adminToken,
  body: { username: teacherUsername, name: '验收教师', password: 'teacher123', role: 'teacher' },
  expect: 201,
})).data;
ok(Boolean(teacher.id), '创建教师账号', teacherUsername);

const homeroom = (await request('/school/assignments', {
  method: 'POST',
  token: adminToken,
  body: { teacherId: teacher.id, groupId: group.id, role: 'homeroom', termId: school.currentTerm.id },
  expect: 201,
})).data;
const subjectAssign = (await request('/school/assignments', {
  method: 'POST',
  token: adminToken,
  body: { teacherId: teacher.id, groupId: group.id, role: 'subject', subject: '数学', termId: school.currentTerm.id },
  expect: 201,
})).data;
ok(Boolean(homeroom.id && subjectAssign.id), '分配班主任与数学任课');

const teacherLogin = (await request('/auth/staff', {
  method: 'POST',
  body: { username: teacherUsername, password: 'teacher123' },
})).data;
const teacherToken = teacherLogin.token;
ok(teacherLogin.role === 'teacher' && Boolean(teacherToken), '教师登录');

const overview = (await request('/teacher/overview', { token: teacherToken })).data;
ok(overview.classes?.length === 1 && overview.classes[0].studentCount >= 2, '教师总览看到班级与学生', `${overview.classes?.[0]?.studentCount} 人`);
ok(overview.term?.id === school.currentTerm.id, '教师总览绑定当前学期');

const classData = (await request(`/teacher/classes/${group.id}/students`, { token: teacherToken })).data;
ok(classData.students?.length >= 2, '教师查看班级学生');
const learner = classData.students[0];
const detail = (await request(`/teacher/students/${learner.id}`, { token: teacherToken })).data;
ok(detail.learner?.id === learner.id && Array.isArray(detail.timeline), '教师查看学生学习状态');
ok(Boolean(detail.suggestion), '生成评语建议草稿');

const comment = (await request('/teacher/comments', {
  method: 'POST',
  token: teacherToken,
  body: {
    learnerId: learner.id,
    type: 'homeroom',
    content: `${learner.name}本学期能持续进入学习台，遇到问题时愿意留下记录。下一步建议先把每周的错题回看固定下来。`,
    evidence: ['完成课时记录', '练习记录'],
  },
  expect: 201,
})).data;
ok(Boolean(comment.id) && comment.status === 'draft', '教师保存评语草稿');
await request(`/teacher/comments/${comment.id}/submit`, { method: 'POST', token: teacherToken, body: {} });
const submitted = (await request('/admin/comments?status=submitted', { token: adminToken })).data;
ok(submitted.comments.some((c) => c.id === comment.id), '评语进入管理员审核队列');
await request(`/admin/comments/${comment.id}`, { method: 'PATCH', token: adminToken, body: { status: 'approved' } });
const published = (await request(`/admin/comments/${comment.id}`, { method: 'PATCH', token: adminToken, body: { status: 'published' } })).data;
ok(published.status === 'published' && Boolean(published.publishedAt), '管理员发布评语');

const pairOut = (await request(`/learners/${learner.id}/pair-code`, { method: 'POST', token: adminToken, body: {} })).data;
const studentLogin = (await request('/auth/pair', { method: 'POST', body: { code: pairOut.code } })).data;
const studentToken = studentLogin.token;
ok(studentLogin.role === 'learner', '学生配对登录');
const studentComments = (await request('/student/comments', { token: studentToken })).data;
ok(studentComments.comments.some((c) => c.id === comment.id), '学生看到已发布评语');

const campaign = (await request('/teacher/feedback', {
  method: 'POST',
  token: teacherToken,
  body: { groupId: group.id, subject: '数学', title: '验收数学评教', minResponses: 1 },
  expect: 201,
})).data;
ok(Boolean(campaign.id) && campaign.status === 'open', '教师发起学生评教');
const studentFeedback = (await request('/student/feedback', { token: studentToken })).data;
const target = studentFeedback.campaigns.find((c) => c.id === campaign.id);
ok(Boolean(target) && !target.submitted, '学生看到开放评教');
const answers = (target?.questions || []).map((q) => ({ key: q.key, value: 4 }));
await request(`/student/feedback/${campaign.id}`, {
  method: 'POST',
  token: studentToken,
  body: { answers, comment: '希望多给一个例子。' },
  expect: 201,
});
const afterFeedback = (await request('/student/feedback', { token: studentToken })).data;
ok(afterFeedback.campaigns.find((c) => c.id === campaign.id)?.submitted, '学生提交后标记已提交');
const results = (await request(`/teacher/feedback/${campaign.id}/results`, { token: teacherToken })).data;
ok(!results.insufficient && results.responseCount >= 1, '教师查看评教汇总');
ok(results.comments?.length === 1 && results.summary?.every((q) => q.average != null), '评教汇总包含均分与匿名文字');

const project = (await request('/teacher/research/projects', {
  method: 'POST',
  token: teacherToken,
  body: { title: `验收教研${SUFFIX}`, subject: '数学', description: '从班级错题出发，验证教研闭环。' },
  expect: 201,
})).data;
const activity = (await request(`/teacher/research/projects/${project.id}/activities`, {
  method: 'POST',
  token: teacherToken,
  body: { type: 'observation', title: '验收听评课', scheduledAt: new Date().toISOString(), notes: '观察学生是否先复述题意。' },
  expect: 201,
})).data;
const research = (await request('/admin/research', { token: adminToken })).data;
ok(Boolean(activity.id) && research.projects.some((p) => p.id === project.id), '教研项目与活动进入学校视图');

const guardianCode = (await request(`/learners/${learner.id}/pair-code`, {
  method: 'POST', token: adminToken, body: { kind: 'guardian' },
})).data;
const guardianLogin = (await request('/auth/guardian', { method: 'POST', body: { code: guardianCode.code } })).data;
ok(guardianLogin.role === 'guardian', '家长查看码登录');
const guardian = (await request('/guardian/overview', { token: guardianLogin.token })).data;
ok(guardian.learner?.id === learner.id && guardian.comments.some((c) => c.id === comment.id), '家长看到自己孩子的评语');
const guardianForbidden = await request(`/learners/${learner.id}`, { token: guardianLogin.token, expect: null });
ok(guardianForbidden.status === 403, '家长不能访问孩子端写接口');

const researcherUsername = `researcher_${SUFFIX}`;
const researcher = (await request('/school/staff', {
  method: 'POST', token: adminToken,
  body: { username: researcherUsername, name: '验收教研员', password: 'research123', role: 'researcher' },
  expect: 201,
})).data;
const researcherLogin = (await request('/auth/staff', {
  method: 'POST', body: { username: researcherUsername, password: 'research123' },
})).data;
const researcherOverview = (await request('/researcher/overview', { token: researcherLogin.token })).data;
ok(researcherOverview.totals?.schools >= 1 && researcherOverview.totals.students >= 2, '教研员查看区域聚合');
ok(researcherOverview.schools.every((s) => !('studentNames' in s)), '区域视图不含学生姓名');

const teacherForbidden = await request('/school', { token: teacherToken, expect: null });
const studentForbidden = await request('/teacher/overview', { token: studentToken, expect: null });
ok(teacherForbidden.status === 403, '教师不能访问学校管理接口');
ok(studentForbidden.status === 403, '学生不能访问教师工作台接口');

const aiUsage = (await request('/parent/usage/overview', { token: adminToken })).data;
ok(Boolean(aiUsage.total), '原有 AI 用量接口仍可用');

console.log('');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
if (fail) process.exitCode = 1;
