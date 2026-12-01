import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-appaccept-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const PORT = 8099;
const BASE = `http://127.0.0.1:${PORT}`;
const MOCK_PORT = 8098;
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

const html = '<!doctype html><html><head><meta charset="utf-8"><title>口算</title></head><body><h1>口算练习</h1><script>console.log("ready")</script></body></html>';
const requests = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let json = {};
    try { json = JSON.parse(body || '{}'); } catch { /* ignore */ }
    requests.push({ path: req.url, stream: json.stream, tools: json.tools?.length || 0 });
    const created = Math.floor(Date.now() / 1000);
    const plan = requests.length === 1
      ? { tool: 'file_write', args: { path: 'index.html', content: html } }
      : requests.length === 2
        ? { tool: 'check_app', args: {} }
        : null;
    if (json.stream === false) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'mock', object: 'chat.completion', created, model: json.model || 'mock',
        choices: [{ index: 0, message: plan ? {
          role: 'assistant', content: null,
          tool_calls: [{ id: `call_${requests.length}`, type: 'function', function: { name: plan.tool, arguments: JSON.stringify(plan.args) } }],
        } : { role: 'assistant', content: '应用已生成并通过自检。' }, finish_reason: plan ? 'tool_calls' : 'stop' }],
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
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: { role: 'assistant', content: '应用已生成并通过自检。' }, finish_reason: null }] });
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
      if (res.ok) return res;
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
    body: { username: 'accepttest', password: 'accept123', mode: 'family', childName: '测试孩子', grade: '一年级', term: '上', edition: '人教版' },
  });
  ok(setup.res.ok && setup.data.token, '初始化并拿到管理员 token');
  const token = setup.data.token;

  // 子进程服务与验收脚本共用同一 DB；脚本进程配置模型，服务端下一次调用即可读到。
  const { saveLlmSettings } = await import('../server/src/llm.js');
  saveLlmSettings({
    currentId: 'prov_mock',
    providers: [{
      id: 'prov_mock', name: 'Mock', protocol: 'openai-completions',
      baseUrl: `http://127.0.0.1:${MOCK_PORT}/v1`, apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const created = await jsonFetch('/api/ai-apps', {
    method: 'POST', token,
    body: { name: '口算小应用', description: '一年级口算', providerId: 'prov_mock', model: 'mock-model' },
  });
  ok(created.res.ok && created.data.id, '创建 AI 应用');
  const appId = created.data.id;

  const chat = await jsonFetch(`/api/ai-apps/${appId}/chat`, {
    method: 'POST', token, body: { message: '做一个20以内口算小应用' },
  });
  ok(chat.res.ok, 'PI 生成请求成功', chat.text.slice(0, 300));
  ok(chat.data.reply?.includes('应用已生成'), '返回模型回复');
  ok(chat.data.version?.id && chat.data.version.fileCount === 1, '生成并保存版本', JSON.stringify(chat.data.version));

  const versions = await jsonFetch(`/api/ai-apps/${appId}/versions`, { token });
  ok(versions.data.versions.length === 1, '版本列表可读', String(versions.data.versions.length));

  const deploy = await jsonFetch(`/api/ai-apps/${appId}/deploy`, {
    method: 'POST', token, body: { versionId: chat.data.version.id },
  });
  ok(deploy.res.ok && deploy.data.status === 'online', '部署版本');

  const preview = await fetch(`${BASE}/api/ai-apps/${appId}/preview/${chat.data.version.id}/${encodeURIComponent(token)}/`);
  const previewText = await preview.text();
  ok(preview.ok, '预览可访问');
  ok(previewText.includes('口算练习'), '预览返回生成的 HTML');

  const runs = await jsonFetch('/api/agent/runs?runtime=pi', { token });
  const run = runs.data.items?.[0];
  ok(run?.status === 'done', 'Agent run 记录为 done', JSON.stringify(run));
  ok(run.promptTokens === 30 && run.completionTokens === 15, 'run 记录 token 用量', `${run.promptTokens}/${run.completionTokens}`);

  ok(requests.length === 3, 'PI 完成 3 轮模型调用', String(requests.length));
  ok(requests.every((r) => r.stream === true && r.tools === 6), 'PI 请求为流式且带 6 个工具');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { child.kill('SIGTERM'); } catch { /* ignore */ }
  await new Promise((r) => setTimeout(r, 300));
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
