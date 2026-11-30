const BASE = process.argv[2] || 'http://127.0.0.1:8098';
const ADMIN_PW = process.argv[3] || 'accept123';
const ADMIN_USER = process.argv[4] || 'admin';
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

async function requestForm(path, { method = 'POST', token, form, expect = 200 } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: form,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (expect !== null && res.status !== expect) {
    throw Object.assign(new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 240)}`), {
      status: res.status, data,
    });
  }
  return { status: res.status, data };
}

async function requestBinary(path, { token } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  return { status: res.status, bytes: buffer.length, type: res.headers.get('content-type') || '' };
}

async function loginParent() {
  const out = await request('/auth/parent', {
    method: 'POST',
    body: { username: ADMIN_USER, password: ADMIN_PW },
    expect: 200,
  });
  return out.data.token;
}

console.log(`学校版验收：${BASE}`);
const status = (await request('/setup/status')).data;
let adminToken;
if (status.needsSetup) {
  const setup = (await request('/setup', {
    method: 'POST',
    body: { username: ADMIN_USER, password: ADMIN_PW, mode: 'school', schoolName: `验收本校${SUFFIX}` },
    expect: 200,
  })).data;
  adminToken = setup.token;
  ok(Boolean(adminToken) && setup.mode === 'school', '初始化管理员并选择学校模式');
} else {
  adminToken = await loginParent();
  ok(Boolean(adminToken), '管理员登录');
}

const wrongUser = await request('/auth/parent', {
  method: 'POST',
  body: { username: 'nobody_here', password: ADMIN_PW },
  expect: null,
});
ok(wrongUser.status === 401, '管理员账号错误被拒绝');

const me = (await request('/auth/me', { token: adminToken })).data;
ok(me.mode === 'school' || me.mode === 'family', '管理端返回部署模式', `mode=${me.mode}`);

const school = (await request('/school', { token: adminToken })).data;
ok(Boolean(school.currentTerm?.id), '学校与当前学期', school.currentTerm?.name);

let learners = (await request('/learners', { token: adminToken })).data;
if (!learners.length) {
  const first = (await request('/learners', {
    method: 'POST',
    token: adminToken,
    body: { name: '验收学生甲', grade: '五年级', term: '上', edition: '人教版' },
    expect: 201,
  })).data;
  learners = (await request('/learners', { token: adminToken })).data;
  ok(Boolean(first.id), '创建首个学生');
}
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
const prepActivity = (await request(`/teacher/research/projects/${project.id}/activities`, {
  method: 'POST',
  token: teacherToken,
  body: { type: 'prep', title: '验收集体备课', scheduledAt: new Date().toISOString(), notes: '共备应用题条件提取的教学顺序。' },
  expect: 201,
})).data;
const activity = (await request(`/teacher/research/projects/${project.id}/activities`, {
  method: 'POST',
  token: teacherToken,
  body: { type: 'observation', title: '验收听评课', scheduledAt: new Date().toISOString(), notes: '观察学生是否先复述题意。' },
  expect: 201,
})).data;
const seminarActivity = (await request(`/teacher/research/projects/${project.id}/activities`, {
  method: 'POST',
  token: teacherToken,
  body: { type: 'seminar', title: '验收课后复盘', scheduledAt: new Date().toISOString(), notes: '复盘共备目标是否在课堂落地。' },
  expect: 201,
})).data;

const linkForm = new FormData();
linkForm.append('kind', 'link');
linkForm.append('title', '共备参考资料');
linkForm.append('url', 'https://basic.smartedu.cn/');
linkForm.append('note', '课程标准和教材页面。');
const linkResource = (await requestForm(`/teacher/research/projects/${project.id}/resources`, {
  token: teacherToken, form: linkForm, expect: 201,
})).data;
const fileForm = new FormData();
fileForm.append('kind', 'file');
fileForm.append('title', '验收复盘记录');
fileForm.append('note', '共备、观课与复盘的会议纪要。');
fileForm.append('file', new Blob(['验收教研复盘记录\n共备、观课、复盘、沉淀。'], { type: 'text/plain' }), '复盘记录.txt');
const fileResource = (await requestForm(`/teacher/research/projects/${project.id}/resources`, {
  token: teacherToken, form: fileForm, expect: 201,
})).data;
const detailAfter = (await request(`/teacher/research/projects/${project.id}`, { token: teacherToken })).data;
const activityTypes = new Set(detailAfter.activities.map((a) => a.type));
ok(prepActivity.id && activity.id && seminarActivity.id && ['prep', 'observation', 'seminar'].every((t) => activityTypes.has(t)), '完成共备、观课、复盘完整周期');
ok(detailAfter.resources?.some((r) => r.id === linkResource.id) && detailAfter.resources?.some((r) => r.id === fileResource.id), '教研资源库包含链接与文件');
const fileDownload = await requestBinary(`/teacher/research/resources/${fileResource.id}/file`, { token: teacherToken });
ok(fileDownload.status === 200 && fileDownload.bytes > 0, '教研资源文件可下载');
const research = (await request('/admin/research', { token: adminToken })).data;
ok(Boolean(activity.id) && research.projects.some((p) => p.id === project.id && p.resourceCount >= 2), '教研项目与资源进入学校视图');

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

/* ---------- 部署模式门禁：学校模式禁用家庭专属管理接口 ---------- */
const prepBlocked = await request(`/learners/${learner.id}/prep`, { token: adminToken, expect: null });
ok(prepBlocked.status === 403, '学校模式禁用家庭备课接口');
const gradePrepBlocked = await request('/prep/lessons?grade=一年级&term=上&edition=人教版', { token: adminToken, expect: null });
ok(gradePrepBlocked.status === 403, '学校模式禁用年级备课接口');
const reportBlocked = await request(`/learners/${learner.id}/report?period=week`, { token: adminToken, expect: null });
ok(reportBlocked.status === 403, '学校模式禁用家庭教学报告接口');

/* ---------- 多学校：显式归属，无全局切换 ---------- */
const schoolAId = school.school.id;
const schoolB = (await request('/school', {
  method: 'POST', token: adminToken,
  body: { name: `验收分校${SUFFIX}`, code: `B_${SUFFIX}`, termName: '2026-2027 学年第一学期' },
  expect: 201,
})).data;
const schoolBId = schoolB.school.id;
const schoolBTermId = schoolB.currentTerm.id;
ok(schoolBId !== schoolAId, '创建第二所学校');

const learnerB = (await request('/learners', {
  method: 'POST', token: adminToken,
  body: { name: '验收学生丙', grade: '五年级', term: '上', edition: '人教版', schoolId: schoolBId },
  expect: 201,
})).data;
ok(learnerB.schoolId === schoolBId, '学生创建时指定所属学校');
const groupB = (await request('/learner-groups', {
  method: 'POST', token: adminToken,
  body: { name: `验收分校班级${SUFFIX}`, grade: '五年级', schoolId: schoolBId },
  expect: 201,
})).data;
await request(`/learners/${learnerB.id}`, { method: 'PATCH', token: adminToken, body: { groupId: groupB.id } });
const learnersB = (await request(`/learners?schoolId=${schoolBId}`, { token: adminToken })).data;
ok(learnersB.length === 1 && learnersB[0].id === learnerB.id, '按学校过滤学生列表只含分校学生');
const groupsB = (await request(`/learner-groups?schoolId=${schoolBId}`, { token: adminToken })).data;
ok(groupsB.groups.length === 1 && groupsB.groups[0].id === groupB.id, '按学校过滤班级列表只含分校班级');

const teacherBUsername = `teacher_b_${SUFFIX}`;
const teacherB = (await request('/school/staff', {
  method: 'POST', token: adminToken,
  body: { username: teacherBUsername, name: '分校验收教师', password: 'teacher123', role: 'teacher', schoolId: schoolBId },
  expect: 201,
})).data;
ok(teacherB.schoolId === schoolBId, '教师创建时指定所属学校');
await request('/school/assignments', {
  method: 'POST', token: adminToken,
  body: { teacherId: teacherB.id, groupId: groupB.id, role: 'homeroom' },
  expect: 201,
});
await request('/school/assignments', {
  method: 'POST', token: adminToken,
  body: { teacherId: teacherB.id, groupId: groupB.id, role: 'subject', subject: '数学' },
  expect: 201,
});
const crossAssign = await request('/school/assignments', {
  method: 'POST', token: adminToken,
  body: { teacherId: teacher.id, groupId: groupB.id, role: 'subject', subject: '数学' },
  expect: null,
});
ok(crossAssign.status === 400, '教师不能任课到其他学校的班级');
const teacherBLogin = (await request('/auth/staff', {
  method: 'POST', body: { username: teacherBUsername, password: 'teacher123' },
})).data;
const teacherBToken = teacherBLogin.token;
const overviewB = (await request('/teacher/overview', { token: teacherBToken })).data;
ok(overviewB.school?.id === schoolBId && overviewB.term?.id === schoolBTermId, '分校教师绑定本校与本校学期');
ok(overviewB.classes?.length === 1 && overviewB.classes[0].id === groupB.id, '分校教师只看到本校班级');

const commentB = (await request('/teacher/comments', {
  method: 'POST', token: teacherBToken,
  body: { learnerId: learnerB.id, type: 'homeroom', content: '分校学生的学期评语。' },
  expect: 201,
})).data;
await request(`/teacher/comments/${commentB.id}/submit`, { method: 'POST', token: teacherBToken, body: {} });
const campaignB = (await request('/teacher/feedback', {
  method: 'POST', token: teacherBToken,
  body: { groupId: groupB.id, subject: '数学', title: `分校评教${SUFFIX}`, minResponses: 2 },
  expect: 201,
})).data;
const projectB = (await request('/teacher/research/projects', {
  method: 'POST', token: teacherBToken,
  body: { title: `分校教研${SUFFIX}`, subject: '数学', description: '分校独立教研项目。' },
  expect: 201,
})).data;

const commentsB = (await request(`/admin/comments?status=submitted&schoolId=${schoolBId}`, { token: adminToken })).data;
ok(commentsB.comments.some((c) => c.id === commentB.id) && !commentsB.comments.some((c) => c.id === comment.id), '按学校过滤的评语列表只含分校评语');
const feedbackB = (await request(`/admin/feedback?schoolId=${schoolBId}`, { token: adminToken })).data;
ok(feedbackB.campaigns.some((c) => c.id === campaignB.id) && !feedbackB.campaigns.some((c) => c.id === campaign.id), '按学校过滤的评教列表只含分校活动');
const researchB = (await request(`/admin/research?schoolId=${schoolBId}`, { token: adminToken })).data;
ok(researchB.projects.some((p) => p.id === projectB.id) && !researchB.projects.some((p) => p.id === project.id), '按学校过滤的教研列表只含分校项目');
const adminOverviewB = (await request(`/admin/overview?schoolId=${schoolBId}`, { token: adminToken })).data;
ok(adminOverviewB.counts?.students === 1 && adminOverviewB.counts?.teachers === 1 && adminOverviewB.counts?.classes === 1, '学校总览按 schoolId 只统计分校');

const researcherBUsername = `researcher_b_${SUFFIX}`;
const researcherB = (await request('/school/staff', {
  method: 'POST', token: adminToken,
  body: { username: researcherBUsername, name: '分校教研员', password: 'research123', role: 'researcher', schoolId: schoolBId, schoolIds: [schoolBId] },
  expect: 201,
})).data;
const researcherBLogin = (await request('/auth/staff', {
  method: 'POST', body: { username: researcherBUsername, password: 'research123' },
})).data;
const researcherBOverview = (await request('/researcher/overview', { token: researcherBLogin.token })).data;
ok(researcherBOverview.schools?.length === 1 && researcherBOverview.schools[0].id === schoolBId, '分校教研员只看到授权学校');
const researcherBDetailA = await request(`/researcher/schools/${schoolAId}`, { token: researcherBLogin.token, expect: null });
ok(researcherBDetailA.status === 404, '教研员不能查看未授权学校详情');

const teacherAForbiddenB = await request(`/teacher/classes/${groupB.id}/students`, { token: teacherToken, expect: null });
const teacherBForbiddenA = await request(`/teacher/classes/${group.id}/students`, { token: teacherBToken, expect: null });
ok(teacherAForbiddenB.status === 403 && teacherBForbiddenA.status === 403, '教师不能跨校访问班级');

const researcherAOverview = (await request('/researcher/overview', { token: researcherLogin.token })).data;
ok(researcherAOverview.schools?.length === 1 && researcherAOverview.schools[0].id === schoolAId, '已有教研员未被自动授权新学校');
const researcherADetailB = await request(`/researcher/schools/${schoolBId}`, { token: researcherLogin.token, expect: null });
ok(researcherADetailB.status === 404, '已有教研员不能查看新学校详情');

const learnersA = (await request(`/learners?schoolId=${schoolAId}`, { token: adminToken })).data;
ok(learnersA.every((l) => l.id !== learnerB.id) && learnersA.length >= 2, '按学校过滤本校学生不含分校学生');
const groupsA = (await request(`/learner-groups?schoolId=${schoolAId}`, { token: adminToken })).data;
ok(groupsA.groups.every((g) => g.id !== groupB.id), '按学校过滤本校班级不含分校班级');
const commentsA = (await request(`/admin/comments?status=submitted&schoolId=${schoolAId}`, { token: adminToken })).data;
ok(commentsA.comments.every((c) => c.id !== commentB.id), '本校评语列表不含分校评语');
const feedbackA = (await request(`/admin/feedback?schoolId=${schoolAId}`, { token: adminToken })).data;
ok(feedbackA.campaigns.every((c) => c.id !== campaignB.id), '本校评教列表不含分校活动');
const researchA = (await request(`/admin/research?schoolId=${schoolAId}`, { token: adminToken })).data;
ok(researchA.projects.every((p) => p.id !== projectB.id), '本校教研列表不含分校项目');
const crossReview = await request(`/admin/comments/${commentB.id}`, {
  method: 'PATCH', token: adminToken, body: { status: 'approved' },
});
ok(crossReview.status === 200 && crossReview.data.status === 'approved', '全局管理员可跨校审核评语');
const adminOverviewA = (await request(`/admin/overview?schoolId=${schoolAId}`, { token: adminToken })).data;
ok(adminOverviewA.counts?.students >= 2 && (adminOverviewA.comments?.published || 0) >= 1, '学校总览按 schoolId 统计本校');

const grantOut = (await request(`/school/staff/${researcher.id}`, {
  method: 'PATCH', token: adminToken, body: { schoolIds: [schoolAId, schoolBId] },
})).data;
ok(grantOut.schoolIds?.includes(schoolBId), '管理员可追加教研员授权学校');
const researcherAGranted = (await request('/researcher/overview', { token: researcherLogin.token })).data;
ok(researcherAGranted.schools?.length === 2, '追加授权后教研员看到两所学校');
const researcherBGranted = (await request('/researcher/overview', { token: researcherBLogin.token })).data;
ok(researcherBGranted.schools?.length === 1 && researcherBGranted.schools[0].id === schoolBId, '分校教研员仍只看到授权学校');

/* ---------- 音乐 / 视频媒体库 ---------- */
const mediaRoot = (await request('/media/groups?kind=music', { token: adminToken })).data;
ok(Array.isArray(mediaRoot.groups), '媒体库分组接口可用', `yt-dlp=${mediaRoot.downloadsAvailable}`);
const musicGroup = (await request('/media/groups', {
  method: 'POST', token: adminToken, body: { kind: 'music', name: '验收音乐' }, expect: 201,
})).data;
const musicChild = (await request('/media/groups', {
  method: 'POST', token: adminToken, body: { kind: 'music', name: '单元一', parentId: musicGroup.id }, expect: 201,
})).data;
const mediaCycle = await request(`/media/groups/${musicGroup.id}`, {
  method: 'PATCH', token: adminToken, body: { parentId: musicChild.id }, expect: null,
});
ok(mediaCycle.status === 409, '媒体分组拒绝移动到自身子分组');

const audioForm = new FormData();
audioForm.append('kind', 'music');
audioForm.append('title', '验收音频');
audioForm.append('groupId', musicChild.id);
audioForm.append('file', new Blob([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00', 'binary')], { type: 'audio/mpeg' }), 'accept.mp3');
const audioItem = (await requestForm('/media/items/upload', { token: adminToken, form: audioForm, expect: 201 })).data;
ok(Boolean(audioItem.id) && audioItem.hasFile, '上传音频文件到分组');
const mediaFile = await fetch(`${BASE}/api/media/items/${audioItem.id}/file`, {
  headers: { Authorization: `Bearer ${adminToken}`, Range: 'bytes=0-7' },
});
ok(mediaFile.status === 206, '媒体文件支持 Range 读取');

const mediaLink = (await request('/media/items/link', {
  method: 'POST', token: adminToken,
  body: { kind: 'music', title: '验收外链', url: 'https://example.com/music', groupId: musicGroup.id },
  expect: 201,
})).data;
ok(mediaLink.source === 'link' && mediaLink.url.startsWith('https://'), '新增外链媒体');

const pageOne = (await request('/media/items?kind=music&limit=1&offset=0&sort=name&order=asc', { token: adminToken })).data;
ok(pageOne.total === 2 && pageOne.items.length === 1 && pageOne.limit === 1, '所有文件接口返回分页信息');
const pageTwo = (await request('/media/items?kind=music&limit=1&offset=1&sort=name&order=asc', { token: adminToken })).data;
ok(pageTwo.items.length === 1 && pageTwo.items[0].id !== pageOne.items[0].id, '所有文件接口第二页返回不同内容');
const bySize = (await request('/media/items?kind=music&sort=size&order=desc&limit=10', { token: adminToken })).data;
ok(bySize.items[0]?.id === audioItem.id, '媒体文件支持按大小排序');

const videoForm = new FormData();
videoForm.append('kind', 'video');
videoForm.append('title', '验收视频');
videoForm.append('file', new Blob([Buffer.from('\x00\x00\x00\x18ftypmp42', 'binary')], { type: 'video/mp4' }), 'accept.mp4');
const videoItem = (await requestForm('/media/items/upload', { token: adminToken, form: videoForm, expect: 201 })).data;
ok(videoItem.kind === 'video' && videoItem.hasFile, '上传视频文件');

const audioCover = await requestBinary(`/media/items/${audioItem.id}/cover`, { token: adminToken });
ok(audioItem.hasCover && audioCover.status === 200 && audioCover.type.startsWith('image/'), '上传后自动生成封面缩略图', audioCover.type);
const videoCover = await requestBinary(`/media/items/${videoItem.id}/cover`, { token: adminToken });
ok(videoItem.hasCover && videoCover.status === 200 && videoCover.type.startsWith('image/'), '视频上传后自动生成封面缩略图');

const studentMediaBefore = (await request('/media/my', { token: studentToken })).data;
ok(Array.isArray(studentMediaBefore.items) && studentMediaBefore.items.length === 0, '未授权时学生看不到媒体');
const groupGrant = (await request('/media/grants', {
  method: 'PUT', token: adminToken,
  body: { sourceType: 'group', sourceId: musicGroup.id, learnerIds: [], classIds: [group.id] },
})).data;
ok(groupGrant.classIds?.includes(group.id), '媒体分组按班级授权');
const studentMediaClass = (await request('/media/my', { token: studentToken })).data;
ok(studentMediaClass.items.some((x) => x.id === audioItem.id) && studentMediaClass.items.some((x) => x.id === mediaLink.id)
  && !studentMediaClass.items.some((x) => x.id === videoItem.id), '班级授权含子分组内容且不含未授权视频');
const deniedVideo = await request(`/media/items/${videoItem.id}/file`, { token: studentToken, expect: null });
ok(deniedVideo.status === 404, '未授权的媒体文件接口被拒绝');
await request('/media/grants', {
  method: 'PUT', token: adminToken,
  body: { sourceType: 'item', sourceId: videoItem.id, learnerIds: [learner.id], classIds: [] },
});
const studentMediaAll = (await request('/media/my', { token: studentToken })).data;
ok(studentMediaAll.items.some((x) => x.id === videoItem.id), '单个视频按学生授权');
const mediaSummary = (await request('/media/grant-summary?kind=music', { token: adminToken })).data;
ok(mediaSummary.groups[musicGroup.id] === 1 && mediaSummary.items[videoItem.id] === undefined, '授权数量按来源分组统计');

await request(`/media/groups/${musicChild.id}`, { method: 'DELETE', token: adminToken });
const movedItems = (await request(`/media/items?kind=music&groupId=${musicGroup.id}`, { token: adminToken })).data;
ok(movedItems.items.some((x) => x.id === audioItem.id), '删除分组后内容上移到父分组');

const mediaJobs = (await request('/media/jobs', { token: adminToken })).data;
ok(Array.isArray(mediaJobs.jobs), '媒体下载任务接口可用');

const aiUsage = (await request('/parent/usage/overview', { token: adminToken })).data;
ok(Boolean(aiUsage.total), '原有 AI 用量接口仍可用');

/* ---------- 管理员随时切换模式：家庭/学校各用独立数据库 ---------- */
await request('/auth/mode', { method: 'POST', token: adminToken, body: { mode: 'family' } });
const meAfterSwitch = (await request('/auth/me', { token: adminToken })).data;
ok(meAfterSwitch.mode === 'family', '管理员切换到家庭模式');
const schoolBlockedAfterSwitch = await request('/school', { token: adminToken, expect: null });
ok(schoolBlockedAfterSwitch.status === 403, '家庭模式下学校接口不可用');
const familyLearners = (await request('/learners', { token: adminToken })).data;
ok(Array.isArray(familyLearners) && familyLearners.length === 0, '家庭空间数据独立（无学校学生）');
const familyMedia = (await request('/media/groups?kind=music', { token: adminToken })).data;
ok(Array.isArray(familyMedia.groups) && familyMedia.groups.length === 0, '家庭空间媒体库独立（无学校分组）');
const prepAlive = await request('/learners/space-check/prep', { token: adminToken });
ok(prepAlive.status === 200, '家庭模式备课接口恢复可用');
const gradePrep = await request('/prep/lessons?grade=一年级&term=上&edition=人教版', { token: adminToken });
ok(Array.isArray(gradePrep.data), '年级备课目录无需孩子档案即可读取');

await request('/auth/mode', { method: 'POST', token: adminToken, body: { mode: 'school' } });
const meAfterBack = (await request('/auth/me', { token: adminToken })).data;
ok(meAfterBack.mode === 'school', '管理员切回学校模式');
const schoolAlive = (await request('/school', { token: adminToken })).data;
ok(Boolean(schoolAlive.school?.id) && schoolAlive.schools.length >= 2, '切回学校模式数据完整保留');
const schoolMedia = (await request('/media/groups?kind=music', { token: adminToken })).data;
ok(schoolMedia.groups.some((x) => x.id === musicGroup.id), '切回学校模式媒体库保留');
const prepBlockedAgain = await request(`/learners/${learner.id}/prep`, { token: adminToken, expect: null });
ok(prepBlockedAgain.status === 403, '学校模式备课接口重新禁用');
const adminSurvives = (await request('/auth/me', { token: adminToken })).data;
ok(Boolean(adminSurvives.role === 'parent'), '管理员会话跨模式保持登录');

const networkInfo = (await request('/parent/network', { token: adminToken })).data;
ok(networkInfo.addresses?.some((a) => a.host === '127.0.0.1'), '访问地址包含本机地址');
const contentStats = (await request('/parent/overview/content', { token: adminToken })).data;
ok(['textbooks', 'reading', 'media', 'specials', 'apps', 'prep', 'qa']
  .every((key) => contentStats[key] && typeof contentStats[key] === 'object'), '概览资源统计接口可用');
ok(Number(contentStats.media?.music?.items) >= 1 && Number(contentStats.media?.video?.items) >= 1, '概览统计包含音乐与视频数量');

/* ---------- MCP Token 签发、轮换、禁用 ---------- */
const mcpInit = async (token) => {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
};
const mcpScopes = (await request('/mcp-clients/scopes', { token: adminToken })).data;
ok(mcpScopes.scopes?.length >= 11, 'MCP 权限目录可用');
ok(['media:read', 'media:write', 'media:delete', 'media:grant']
  .every((key) => mcpScopes.scopes?.some((s) => s.key === key)), 'MCP 权限目录包含音乐/视频读写、删除与授权');
const mcpCreated = (await request('/mcp-clients', {
  method: 'POST', token: adminToken,
  body: { name: '验收 MCP Agent', scopes: ['textbook:read'], expiresAt: '', password: ADMIN_PW },
  expect: 201,
})).data;
ok(String(mcpCreated.token || '').startsWith('etm_') && mcpCreated.client?.status === 'active', '签发 MCP Token');
const mcpList = (await request('/mcp-clients', { token: adminToken })).data;
ok(mcpList.clients?.length === 1 && !JSON.stringify(mcpList).includes(mcpCreated.token), 'MCP 列表不回显明文 Token');
const mcpInitCurrent = await mcpInit(mcpCreated.token);
ok(mcpInitCurrent.status === 200 && mcpInitCurrent.data?.result?.serverInfo?.name === 'easy-tutor', 'MCP 端点接受已签发 Token');
const mcpRpc = async (token, method, params = {}) => {
  const res = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const mcpTools = await mcpRpc(mcpCreated.token, 'tools/list');
const toolNames = (mcpTools.data?.result?.tools || []).map((tool) => tool.name);
ok(['textbook_library_overview', 'textbook_get', 'textbook_pages'].every((name) => toolNames.includes(name)), 'MCP 按权限返回教材只读工具');
const mcpOverview = await mcpRpc(mcpCreated.token, 'tools/call', { name: 'textbook_library_overview', arguments: {} });
let mcpOverviewBody = null;
try { mcpOverviewBody = JSON.parse(mcpOverview.data?.result?.content?.[0]?.text || 'null'); } catch { mcpOverviewBody = null; }
ok(mcpOverview.status === 200 && mcpOverviewBody?.coverage && Array.isArray(mcpOverviewBody.books), 'MCP 教材库概览工具可调用');
const mcpDenied = await mcpRpc(mcpCreated.token, 'tools/call', { name: 'textbook_delete', arguments: { bookId: 'none', confirm: true } });
ok(mcpDenied.data?.result?.isError === true, 'MCP 工具按 scope 拒绝未授权调用');
const bundleRes = await fetch(`${BASE}/api/mcp-clients/${mcpCreated.client.id}/bundle`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
  body: JSON.stringify({ endpoint: 'http://127.0.0.1:8098/mcp', token: mcpCreated.token }),
});
const bundleBuf = Buffer.from(await bundleRes.arrayBuffer());
ok(bundleRes.status === 200 && /application\/zip/.test(bundleRes.headers.get('content-type') || '')
  && bundleBuf.slice(0, 2).toString() === 'PK', 'MCP 配置包包含 Token 并可下载');
const emptyBundleRes = await fetch(`${BASE}/api/mcp-clients/${mcpCreated.client.id}/bundle`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
  body: JSON.stringify({ endpoint: 'http://127.0.0.1:8098/mcp' }),
});
ok(emptyBundleRes.status === 200 && /attachment/.test(emptyBundleRes.headers.get('content-disposition') || ''), 'MCP 配置包可下载空 Token 版本');
const mcpRotated = (await request(`/mcp-clients/${mcpCreated.client.id}/rotate`, {
  method: 'POST', token: adminToken,
  body: { password: ADMIN_PW, graceHours: 24 },
})).data;
ok(String(mcpRotated.token || '').startsWith('etm_') && Boolean(mcpRotated.graceUntil), '平滑轮换 MCP Token');
const mcpOldInGrace = await mcpInit(mcpCreated.token);
const mcpNewWorks = await mcpInit(mcpRotated.token);
ok(mcpOldInGrace.status === 200 && mcpNewWorks.status === 200, '轮换后新 Token 生效且旧 Token 处于宽限期');
await request(`/mcp-clients/${mcpCreated.client.id}/disable`, { method: 'POST', token: adminToken, body: {} });
const mcpDisabledOld = await mcpInit(mcpCreated.token);
const mcpDisabledNew = await mcpInit(mcpRotated.token);
ok(mcpDisabledOld.status === 401 && mcpDisabledNew.status === 401, '禁用后所有 MCP Token 立即失效');
await request(`/mcp-clients/${mcpCreated.client.id}/enable`, { method: 'POST', token: adminToken, body: {} });
ok((await mcpInit(mcpRotated.token)).status === 200, '重新启用 MCP 客户端');
await request(`/mcp-clients/${mcpCreated.client.id}/revoke-old`, { method: 'POST', token: adminToken, body: {} });
ok((await mcpInit(mcpCreated.token)).status === 401 && (await mcpInit(mcpRotated.token)).status === 200, '旧 Token 可提前结束宽限期');
await request(`/mcp-clients/${mcpCreated.client.id}`, { method: 'DELETE', token: adminToken });
ok((await mcpInit(mcpRotated.token)).status === 401, '删除 MCP 客户端后 Token 永久失效');

/* ---------- AppId / AppKey 签发、授权范围与重置 ---------- */
const openCall = async (appId, appKey, path) => {
  const res = await fetch(`${BASE}/api/open${path}`, {
    headers: { 'X-App-Id': appId, 'X-App-Key': appKey },
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
};
const appScopes = (await request('/app-credentials/scopes', { token: adminToken })).data;
ok(appScopes.scopes?.some((s) => s.key === '*') && appScopes.scopes?.some((s) => s.key === 'media:read'), 'AppId 权限目录包含全部权限与模块权限');
const appCreated = (await request('/app-credentials', {
  method: 'POST', token: adminToken,
  body: { name: '验收接口脚本', scopes: ['textbook:read'], password: ADMIN_PW },
  expect: 201,
})).data;
ok(String(appCreated.appKey || '').startsWith('ak_') && String(appCreated.credential?.appId || '').startsWith('app_'), '签发 AppId / AppKey');
const appList = (await request('/app-credentials', { token: adminToken })).data;
ok(appList.credentials?.length === 1 && !JSON.stringify(appList).includes(appCreated.appKey), 'AppId 列表不回显 AppKey 明文');
const appMe = await openCall(appCreated.credential.appId, appCreated.appKey, '/me');
ok(appMe.status === 200 && appMe.data?.appId === appCreated.credential.appId, 'X-App-Id / X-App-Key 鉴权可用');
const appTextbook = await openCall(appCreated.credential.appId, appCreated.appKey, '/textbooks');
const appLearnerDenied = await openCall(appCreated.credential.appId, appCreated.appKey, '/learners');
ok(appTextbook.status === 200 && appLearnerDenied.status === 403, 'AppId 按 scope 放行与拒绝');
await request(`/app-credentials/${appCreated.credential.appId}`, {
  method: 'PUT', token: adminToken,
  body: { scopes: ['learner:read'], password: ADMIN_PW },
});
const appTextbookDenied = await openCall(appCreated.credential.appId, appCreated.appKey, '/textbooks');
const appLearner = await openCall(appCreated.credential.appId, appCreated.appKey, '/learners');
ok(appTextbookDenied.status === 403 && appLearner.status === 200, '修改授权范围立即生效');
const appReset = (await request(`/app-credentials/${appCreated.credential.appId}/reset`, {
  method: 'POST', token: adminToken, body: { password: ADMIN_PW },
})).data;
const oldAppCall = await openCall(appCreated.credential.appId, appCreated.appKey, '/me');
const newAppCall = await openCall(appCreated.credential.appId, appReset.appKey, '/me');
ok(oldAppCall.status === 401 && newAppCall.status === 200, '重置 AppKey 后旧 Key 立即失效');
const appLogs = (await request(`/app-credentials/${appCreated.credential.appId}/logs`, { token: adminToken })).data;
ok(Number(appLogs.total) >= 5 && appLogs.logs?.length >= 1, 'AppId 调用日志可查询');
await request(`/app-credentials/${appCreated.credential.appId}`, { method: 'DELETE', token: adminToken });
ok((await openCall(appCreated.credential.appId, appReset.appKey, '/me')).status === 401, '删除 AppId 后凭证永久失效');

/* ---------- 管理员昵称 ---------- */
const profileBefore = (await request('/parent/profile', { token: adminToken })).data;
ok(profileBefore.username === ADMIN_USER && Boolean(profileBefore.nickname), '管理员资料包含账号和昵称');
const profileUpdated = (await request('/parent/profile', {
  method: 'PUT', token: adminToken, body: { nickname: '验收管理员' },
})).data;
const meAfterNickname = (await request('/auth/me', { token: adminToken })).data;
ok(profileUpdated.nickname === '验收管理员' && meAfterNickname.nickname === '验收管理员', '管理员昵称修改后跨接口生效');
const auditNickname = (await request('/parent/audit?category=settings&limit=10', { token: adminToken })).data;
ok(auditNickname.items?.some((item) => item.type === 'admin.nickname.change' && item.actorName === '验收管理员'), '审计日志显示管理员昵称');

/* ---------- 审计日志分类 ---------- */
const auditAll = (await request('/parent/audit?limit=1', { token: adminToken })).data;
ok(auditAll.categories?.length === 8, '审计日志提供八类筛选');
const auditAuth = (await request('/parent/audit?category=auth&limit=5', { token: adminToken })).data;
ok(Number(auditAuth.total) >= 1, '审计日志记录用户登录');
const auditCred = (await request('/parent/audit?category=credentials&limit=5', { token: adminToken })).data;
ok(Number(auditCred.total) >= 1, '审计日志记录凭证管理');
const auditMcp = (await request('/parent/audit?category=mcp&limit=5', { token: adminToken })).data;
ok(Number(auditMcp.total) >= 1, '审计日志记录 MCP 调用');
const auditApi = (await request('/parent/audit?category=api&limit=5', { token: adminToken })).data;
ok(Number(auditApi.total) >= 1, '审计日志记录 API Key 调用');

/* ---------- 管理员账号密码跨模式共用 ---------- */
const nextAdminPw = `${ADMIN_PW}_new`;
const changedPw = (await request('/parent/password', {
  method: 'PUT', token: adminToken,
  body: { currentPassword: ADMIN_PW, newPassword: nextAdminPw },
})).data;
ok(changedPw.ok === true, '学校模式下修改管理员密码');
const oldPwLogin = await request('/auth/parent', {
  method: 'POST', body: { username: ADMIN_USER, password: ADMIN_PW }, expect: null,
});
ok(oldPwLogin.status === 401, '改密后旧密码立即失效');
const newPwSchool = (await request('/auth/parent', {
  method: 'POST', body: { username: ADMIN_USER, password: nextAdminPw },
})).data;
ok(Boolean(newPwSchool.token), '学校模式使用新密码登录');
await request('/auth/mode', { method: 'POST', token: adminToken, body: { mode: 'family' } });
const newPwFamily = (await request('/auth/parent', {
  method: 'POST', body: { username: ADMIN_USER, password: nextAdminPw },
})).data;
ok(Boolean(newPwFamily.token), '家庭模式沿用同一管理员密码');

console.log('');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
if (fail) process.exitCode = 1;
