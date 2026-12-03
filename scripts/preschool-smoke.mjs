import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-preschool-'));
const PORT = 18098;
const BASE = `http://127.0.0.1:${PORT}`;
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
  await waitFor(`${BASE}/api/setup/status`);
  const setup = await jsonFetch('/setup', {
    method: 'POST',
    body: {
      username: 'preschooladmin', password: 'accept123', mode: 'family',
      childName: '小芽', grade: '小班', term: '上', edition: '人教版',
    },
  });
  ok(setup.res.ok, '学前孩子初始化成功', setup.text.slice(0, 160));
  const token = setup.data.token;
  const learnerId = setup.data.learner.id;
  const learner = setup.data.learner;
  const domains = ['健康', '语言', '社会', '科学探究', '艺术'];

  ok(learner.grade === '小班', '年级保存为小班');
  ok(learner.edition === '通用', '学前教材版本自动使用通用');
  ok(JSON.stringify(learner.subjects.map((item) => item.key)) === JSON.stringify(domains), '学前默认开启五大领域', JSON.stringify(learner.subjects));

  const library = await jsonFetch('/library?edition=%E9%80%9A%E7%94%A8', { token });
  ok(library.res.ok, '读取学前教材库');
  ok(library.data.grades.map((item) => item.key).join(',') === '小班,中班,大班', '教材库只显示学前年级');
  ok(library.data.subjects.map((item) => item.key).join(',') === domains.join(','), '教材库提供五大领域列', library.data.subjects.map((item) => item.key).join(','));
  ok(library.data.subjects.find((item) => item.key === '科学探究')?.label === '科学', '科学领域对外显示为科学');
  ok(library.data.coverage.applicable === 15, '学前教材库覆盖 3 个年级 × 5 个领域');

  const primaryLibrary = await jsonFetch('/library?scope=primary&edition=%E4%BA%BA%E6%95%99%E7%89%88', { token });
  ok(primaryLibrary.res.ok, '读取小学教材库');
  ok(primaryLibrary.data.grades.length === 6 && primaryLibrary.data.grades.every((item) => item.stage === '小学'), '小学范围只显示一至六年级');
  const juniorLibrary = await jsonFetch('/library?scope=junior&edition=%E4%BA%BA%E6%95%99%E7%89%88', { token });
  ok(juniorLibrary.data.grades.map((item) => item.key).join(',') === '初一,初二,初三', '初中范围只显示初一至初三');
  const seniorLibrary = await jsonFetch('/library?scope=senior&edition=%E4%BA%BA%E6%95%99%E7%89%88', { token });
  ok(seniorLibrary.data.grades.map((item) => item.key).join(',') === '高一,高二,高三', '高中范围只显示高一至高三');
  ok(!primaryLibrary.data.subjects.some((item) => item.key === '健康'), '小学教材库不再混入学龄前领域');

  const teachers = await jsonFetch(`/learners/${learnerId}/ai-teachers`, { token });
  ok(teachers.res.ok, '读取学前 AI 老师');
  ok(teachers.data.stage === 'pre_k', '学前孩子匹配 pre_k 学段');
  ok(teachers.data.subjects.every((item) => item.teachers.length >= 1), '每个学前领域都有 AI 老师');
  ok(teachers.data.subjects.every((item) => item.teachers[0].stage === 'pre_k'), '学前老师不再复用小学低年级');
  ok(new Set(teachers.data.subjects.flatMap((item) => item.teachers.map((teacher) => teacher.name))).size >= 5, '五个领域使用不同的学前老师');

  const created = await jsonFetch('/learners', {
    method: 'POST', token,
    body: { name: '小树芽', grade: '中班', term: '下', edition: '人教版' },
  });
  ok(created.res.status === 201, '新建中班孩子成功');
  ok(created.data.edition === '通用', '新建中班孩子也使用通用版');
  ok(JSON.stringify(created.data.subjects.map((item) => item.key)) === JSON.stringify(domains), '新建中班孩子默认五大领域');
  const createdTeachers = await jsonFetch(`/learners/${created.data.id}/ai-teachers`, { token });
  ok(createdTeachers.data.stage === 'pre_k', '新建中班孩子匹配学前学段');
  ok(createdTeachers.data.subjects.every((item) => item.teachers[0].stage === 'pre_k'), '新建中班孩子自动授权学前老师');

  const orderBefore = await jsonFetch('/learners', { token });
  const reversedIds = orderBefore.data.map((item) => item.id).reverse();
  const reordered = await jsonFetch('/learners/order', {
    method: 'PATCH', token, body: { ids: reversedIds },
  });
  ok(reordered.res.ok, '孩子排序保存成功', reordered.text.slice(0, 120));
  const orderAfter = await jsonFetch('/learners', { token });
  ok(orderAfter.data.map((item) => item.id).join(',') === reversedIds.join(','), '孩子排序刷新后仍然保留');

  const plan = await jsonFetch(`/learners/${learnerId}/plan/ai`, {
    method: 'POST', token, body: { brief: '每天有 30 分钟亲子时间，以游戏为主' },
  });
  ok(plan.res.ok, 'AI 学期计划接口支持学前孩子');
  const planSubjects = new Set((plan.data.goals || []).map((goal) => goal.subject));
  ok(plan.data.goals.length >= 4, '学前学期计划有可执行目标');
  ok([...planSubjects].every((subject) => domains.includes(subject)), '学前学期计划只使用五大领域', [...planSubjects].join(','));

  const planBeforePreview = await jsonFetch(`/learners/${learnerId}/plan`, { token });
  const preview = await jsonFetch(`/learners/${learnerId}/plan/ai/preview`, {
    method: 'POST', token, body: { brief: '每天亲子 20 分钟' },
  });
  ok(preview.res.ok && preview.data.goals.length >= 4, 'AI 草案接口返回可确认目标');
  ok(preview.data.goals.every((goal) => domains.includes(goal.subject)), 'AI 草案只使用五大领域');
  const planAfterPreview = await jsonFetch(`/learners/${learnerId}/plan`, { token });
  ok(planAfterPreview.data.goals.length === planBeforePreview.data.goals.length, '生成草案不直接写库');
  const bulk = await jsonFetch(`/learners/${learnerId}/plan/goals/bulk`, {
    method: 'POST', token,
    body: { goals: preview.data.goals.slice(0, 5), replacePending: true },
  });
  ok(bulk.res.status === 201 && bulk.data.goals.length === 5, '确认草案后批量创建目标');
  ok(bulk.data.goals.every((goal) => typeof goal.guideArea === 'string'), '目标保存《指南》方面');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
