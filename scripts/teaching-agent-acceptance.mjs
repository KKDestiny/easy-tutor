import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-teachaccept-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const PORT = 8099;
const BASE = `http://127.0.0.1:${PORT}`;
const MOCK_PORT = 8090;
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

const requests = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let json = {};
    try { json = JSON.parse(body || '{}'); } catch { /* ignore */ }
    requests.push({ path: req.url, stream: json.stream === true, tools: json.tools?.length || 0 });
    const created = Math.floor(Date.now() / 1000);
    const hasToolResult = Array.isArray(json.messages) && json.messages.some((m) => m.role === 'tool');
    const plan = json.stream === true && !hasToolResult ? { tool: 'get_learner_context', args: {} } : null;
    if (json.stream !== true) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'mock', object: 'chat.completion', created, model: json.model || 'mock',
        choices: [{ index: 0, message: { role: 'assistant', content: '先摆 9 根小棒，再拿 7 根，试着凑成一捆。' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    if (plan) {
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: plan.tool, arguments: JSON.stringify(plan.args) } }] }, finish_reason: null }] });
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
    } else {
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: { role: 'assistant', content: '先摆 9 根小棒，再拿 7 根，试着凑成一捆。' }, finish_reason: null }] });
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
});
await new Promise((resolve) => mock.listen(MOCK_PORT, '127.0.0.1', resolve));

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
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`服务未就绪: ${url}\n${serverLog.slice(-2000)}`);
}

async function jsonFetch(path, { method = 'GET', token = '', body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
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
  ok(true, '临时 EasyTutor 服务启动');

  const setup = await jsonFetch('/api/setup', {
    method: 'POST',
    body: { username: 'teachtest', password: 'accept123', mode: 'family', childName: '小明', grade: '一年级', term: '上', edition: '人教版' },
  });
  ok(setup.res.ok && setup.data.token && setup.data.learner?.id, '初始化并拿到孩子');
  const token = setup.data.token;
  const learnerId = setup.data.learner.id;

  const { db, setSetting } = await import('../server/src/db.js');
  const { saveLlmSettings } = await import('../server/src/llm.js');
  const { syncAllSources } = await import('../server/src/kb/index.js');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_teach_http', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 1, '[]',
    JSON.stringify({ P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6，9+1=10，10+6=16。' }),
    'test', 'ready', now,
  );
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_teach_http', 'tb_teach_http', '第一单元', '1', '9加几', 'P6', 'P6', 1);
  db.prepare('INSERT INTO standards(id,ref,quote) VALUES(?,?,?)')
    .run('std_teach_http', '第一学段 数与代数', '能熟练口算20以内加减法，经历凑十的过程。');
  syncAllSources();

  saveLlmSettings({
    currentId: 'prov_mock',
    providers: [{
      id: 'prov_mock', name: 'Mock', protocol: 'openai-completions',
      baseUrl: `http://127.0.0.1:${MOCK_PORT}/v1`, apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });
  setSetting('agent_teaching_mode', 'on');

  const askOn = await jsonFetch(`/api/learners/${learnerId}/ask`, {
    method: 'POST', token,
    body: { text: '9+7怎么算？为什么要进位？', lessonId: 'ls_teach_http' },
  });
  ok(askOn.res.ok, '/ask（on）成功', askOn.text.slice(0, 300));
  ok(askOn.data.html?.includes('小棒') || askOn.data.html?.includes('凑成一捆'), 'on 模式使用教学 Agent 回答');
  ok(Array.isArray(askOn.data.citations) && askOn.data.citations.some((c) => c.page === 'P6'), '回答带教材引用');

  const runsOn = await jsonFetch(`/api/agent/runs?runtime=pi&learnerId=${learnerId}`, { token });
  const runOn = runsOn.data.items?.[0];
  ok(runOn?.status === 'done' && runOn.capability === 'tutor', 'on 模式 run 记录完成', JSON.stringify(runOn));
  ok(runOn.promptTokens === 20 && runOn.completionTokens === 10, 'on 模式 token 记录', `${runOn.promptTokens}/${runOn.completionTokens}`);

  setSetting('agent_teaching_mode', 'shadow');
  const askShadow = await jsonFetch(`/api/learners/${learnerId}/ask`, {
    method: 'POST', token,
    body: { text: '再讲讲 8+6 怎么凑十？', lessonId: 'ls_teach_http' },
  });
  ok(askShadow.res.ok, '/ask（shadow）原生回答成功');
  await new Promise((r) => setTimeout(r, 1500));
  const runsShadow = await jsonFetch(`/api/agent/runs?runtime=pi&learnerId=${learnerId}`, { token });
  ok(runsShadow.data.items?.length >= 2, 'shadow 模式后台产生 run', String(runsShadow.data.items?.length));
  ok(runsShadow.data.items.some((r) => r.status === 'done' && r.capability === 'tutor'), 'shadow run 完成');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { child.kill('SIGTERM'); } catch { /* ignore */ }
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 5000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
