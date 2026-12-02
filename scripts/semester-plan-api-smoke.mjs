import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-planapi-'));
const PORT = 18097;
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

async function jsonFetch(path, { method = 'GET', token = '', body, headers = {} } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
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
      username: 'planadmin', password: 'accept123', mode: 'family',
      childName: '小禾', grade: '二年级', term: '上', edition: '人教版',
    },
  });
  ok(setup.res.ok, '临时服务完成初始化', setup.text.slice(0, 160));
  const token = setup.data.token;
  const learnerId = setup.data.learner.id;

  const empty = await jsonFetch(`/learners/${learnerId}/plan`, { token });
  ok(empty.res.ok, '读取学期计划');
  ok(empty.data.stats.total === 0 && empty.data.goals.length === 0, '新学期没有预置目标');

  const added = await jsonFetch(`/learners/${learnerId}/plan/goals`, {
    method: 'POST', token,
    body: { subject: '数学', title: '20 以内退位减法正确率 90%', measure: '每周复测' },
  });
  ok(added.res.status === 201, '新增学期目标返回 201');
  ok(added.data.stats.total === 1 && added.data.stats.pending === 1, '新增目标计入进行中');
  const goalId = added.data.goals[0].id;

  const bad = await jsonFetch(`/learners/${learnerId}/plan/goals`, {
    method: 'POST', token, body: { subject: '数学', title: '  ' },
  });
  ok(bad.res.status === 400 && bad.data.error === 'goal_title_required', '空目标被 API 拒绝');

  const done = await jsonFetch(`/learners/${learnerId}/plan/goals/${goalId}`, {
    method: 'PATCH', token, body: { done: true },
  });
  ok(done.res.ok && done.data.stats.done === 1 && done.data.stats.percent === 100, '勾选目标后达成率更新');
  ok(Boolean(done.data.goals[0].completedAt), '完成时间写入');

  const generated = await jsonFetch(`/learners/${learnerId}/plan/ai`, {
    method: 'POST', token, body: { brief: '每天 30 分钟，优先补数学' },
  });
  ok(generated.res.ok, 'AI 生成学期计划接口可用');
  ok(generated.data.stats.done === 1, 'AI 生成保留已完成目标');
  ok(generated.data.stats.pending >= 2, 'AI 生成补充新的进行中目标');
  ok(generated.data.generatedBy === 'template' && generated.data.warning, '无模型时回退本地模板并给出提示');

  const pair = await jsonFetch(`/learners/${learnerId}/pair-code`, { token });
  ok(pair.res.ok && /^\d{6}$/.test(pair.data.code || ''), '读取孩子长期配对码');
  const login = await jsonFetch('/auth/pair', {
    method: 'POST',
    body: { code: pair.data.code },
    headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' },
  });
  ok(login.res.ok && login.data.role === 'learner', '孩子端用配对码登录');

  const forbidden = await jsonFetch(`/learners/${learnerId}/audit`, { token: login.data.token });
  ok(forbidden.res.status === 403, '孩子端不能读取家长审计日志');

  const audit = await jsonFetch(`/learners/${learnerId}/audit`, { token });
  ok(audit.res.ok, '家长读取登录审计');
  const entry = (audit.data.items || []).find((item) => item.type === 'auth.learner.login');
  ok(entry && entry.status === 'success', '审计包含孩子登录成功记录');
  ok(entry.device && entry.device !== '未知设备', '审计识别孩子登录设备', entry.device);
  ok(entry.ip === '127.0.0.1' || entry.ip === '::1' || entry.ip === '::ffff:127.0.0.1', '审计记录来源 IP', entry.ip);

  const removed = await jsonFetch(`/learners/${learnerId}/plan/goals/${goalId}`, { method: 'DELETE', token });
  ok(removed.res.ok && removed.data.stats.total === generated.data.stats.total - 1, '删除目标后统计减少');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
