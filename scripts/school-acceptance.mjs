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
const familyScoped = await (async () => {
  const res = await fetch(`${BASE}/api/learners`, {
    headers: { Authorization: `Bearer ${adminToken}`, 'x-et-school': 'school_default' },
  });
  return res.json();
})();
ok(Array.isArray(familyScoped) && familyScoped.length >= 2 && familyScoped.every((l) => l.id !== learnerB.id), '家庭上下文固定返回家庭学生');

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

const aiUsage = (await request('/parent/usage/overview', { token: adminToken })).data;
ok(Boolean(aiUsage.total), '原有 AI 用量接口仍可用');

console.log('');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
if (fail) process.exitCode = 1;
