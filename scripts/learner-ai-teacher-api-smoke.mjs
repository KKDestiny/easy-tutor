import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-teacherapi-'));
const PORT = 18096;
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
      username: 'authadmin', password: 'accept123', mode: 'family',
      childName: '小明', grade: '一年级', term: '上', edition: '人教版',
    },
  });
  ok(setup.res.ok, '临时服务完成初始化', setup.text.slice(0, 160));
  const token = setup.data.token;
  const learnerId = setup.data.learner.id;

  const initial = await jsonFetch(`/learners/${learnerId}/ai-teachers`, { token });
  ok(initial.res.ok, '读取孩子 AI 老师授权');
  ok(initial.data.subjects.length >= 2, '初始化孩子已有多个学科授权', String(initial.data.subjects.length));
  ok(initial.data.subjects.every((item) => item.teachers.length >= 1), '每学科默认至少 1 位');
  ok(initial.data.subjects.every((item) => item.teachers[0].stage === 'primary_low'), '初始化按一年级学段分配');

  const math = initial.data.subjects.find((item) => item.subject === '数学');
  const second = math.available.find((item) => item.id !== math.teachers[0].id);
  const save = await jsonFetch(`/learners/${learnerId}/ai-teachers`, {
    method: 'PUT', token, body: { assignments: [{ subject: '数学', teacherIds: [math.teachers[0].id, second.id] }] },
  });
  ok(save.res.ok, '保存多老师授权');
  ok(save.data.subjects.find((item) => item.subject === '数学').teachers.length === 2, '数学可授权两位老师');

  const sameStage = await jsonFetch(`/learners/${learnerId}`, {
    method: 'PATCH', token, body: { grade: '二年级' },
  });
  ok(sameStage.res.ok && sameStage.data.stageChange === null, '同学段修改不触发更换询问');

  const crossStage = await jsonFetch(`/learners/${learnerId}`, {
    method: 'PATCH', token, body: { grade: '四年级' },
  });
  ok(crossStage.res.ok && crossStage.data.stageChange, '跨学段修改返回更换确认');
  ok(crossStage.data.stageChange.defaultAction === 'switch', '默认建议更换');
  ok(crossStage.data.stageChange.canKeep === true, '允许家长选择不更换');

  const keep = await jsonFetch(`/learners/${learnerId}/ai-teachers/stage-switch`, {
    method: 'POST', token, body: { action: 'keep' },
  });
  ok(keep.res.ok && keep.data.action === 'keep', '家长选择保留');
  const afterKeep = await jsonFetch(`/learners/${learnerId}/ai-teachers`, { token });
  ok(afterKeep.data.subjects.find((item) => item.subject === '数学').teachers[0].stage === 'primary_low', '保留后老师未变化');

  const switched = await jsonFetch(`/learners/${learnerId}/ai-teachers/stage-switch`, {
    method: 'POST', token, body: { action: 'switch' },
  });
  ok(switched.res.ok && switched.data.action === 'switch', '家长选择更换');
  const afterSwitch = await jsonFetch(`/learners/${learnerId}/ai-teachers`, { token });
  ok(afterSwitch.data.subjects.every((item) => item.teachers.every((teacher) => teacher.stage === 'primary_high' || teacher.stage === 'all')), '更换后使用新学段老师');

  const created = await jsonFetch('/learners', {
    method: 'POST', token, body: { name: '小红', grade: '三年级', term: '上', edition: '人教版' },
  });
  ok(created.res.ok, '新建孩子');
  const createdAuth = await jsonFetch(`/learners/${created.data.id}/ai-teachers`, { token });
  ok(createdAuth.data.subjects.length >= 2, '新建孩子自动生成授权');
  ok(createdAuth.data.subjects.every((item) => item.teachers.length >= 1), '新建孩子每学科至少 1 位');
  ok(createdAuth.data.subjects.every((item) => item.teachers[0].stage === 'primary_high'), '新建孩子按三年级学段分配');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
