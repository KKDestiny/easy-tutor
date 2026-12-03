import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-teach-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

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
    requests.push({ path: req.url, stream: json.stream, tools: json.tools?.length || 0, body });
    const created = Math.floor(Date.now() / 1000);
    const plan = requests.length === 1 ? { tool: 'get_learner_context', args: {} } : null;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    if (plan) {
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: plan.tool, arguments: JSON.stringify(plan.args) } }] }, finish_reason: null }] });
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
    } else {
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: { role: 'assistant', content: '先别急着算。先摆 9 根小棒，再拿 7 根，试着凑成一捆。' }, finish_reason: null }] });
      send({ id: 'mock', object: 'chat.completion.chunk', created, model: json.model || 'mock', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
});
await new Promise((resolve) => mock.listen(8098, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const { createCard, addCardRef, submitCard, publishCard, syncAllSources } = await import('../server/src/kb/index.js');
const { createRun, getRun } = await import('../server/src/agent/runs.js');
const { runTeachingAgent } = await import('../server/src/teaching/agent.js');

const now = new Date().toISOString();
try {
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_teach', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 1, '[]',
    JSON.stringify({ P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6，9+1=10，10+6=16。' }),
    'test', 'ready', now,
  );
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_teach', 'tb_teach', '第一单元', '1', '9加几', 'P6', 'P6', 1);
  db.prepare('INSERT INTO standards(id,ref,quote) VALUES(?,?,?)')
    .run('std_teach', '第一学段 数与代数', '能熟练口算20以内加减法，经历凑十的过程。');
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_teach', '小明', '小', '一年级', '上', '人教版', now);
  syncAllSources();
  const chunk = db.prepare("SELECT * FROM kb_chunks WHERE lesson_id='ls_teach' LIMIT 1").get();
  const card = createCard({
    subject: '数学', grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_teach',
    type: 'method', title: '凑十法', body: '先把 9 凑成 10，再加剩下的数。',
  }, 'teacher');
  addCardRef(card.id, { chunkId: chunk.id, quote: '把 7 分成 1 和 6' });
  submitCard(card.id, 'teacher');
  publishCard(card.id, 'admin');

  saveLlmSettings({
    currentId: 'prov_mock',
    providers: [{
      id: 'prov_mock', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8098/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_teach');
  const run = createRun({ runtime: 'pi', capability: 'tutor', space: 'family', learnerId: learner.id, input: { message: '9+7怎么算' } });
  const out = await runTeachingAgent({
    learner,
    message: '9+7怎么算？为什么要进位？',
    subject: '数学',
    lessonId: 'ls_teach',
    runId: run.id,
  });
  ok(out.answer.includes('小棒') || out.answer.includes('凑成一捆'), '返回教学回答');
  ok(out.workerPid && out.workerPid !== process.pid, '教学 Agent 在独立 Worker 进程执行', String(out.workerPid));
  ok(out.turns === 2, 'Agent 调用 2 轮（工具 + 回答）', String(out.turns));
  ok(out.promptTokens === 20 && out.completionTokens === 10, '累计 token', `${out.promptTokens}/${out.completionTokens}`);
  ok(out.citations.some((c) => c.page === 'P6'), '引用课时页码', JSON.stringify(out.citations));
  ok(requests.length === 2 && requests.every((r) => r.stream && r.tools === 3), 'PI 流式且带 3 个教学工具');
  ok(out.citations.some((c) => c.kind === 'card'), '已发布知识卡进入教学引用');
  ok(requests[0].body.includes('凑十法') && requests[0].body.includes('先把 9 凑成 10'), '知识卡正文进入教学 prompt');

  const saved = getRun(run.id);
  ok(saved.status === 'running', 'run 仍为 running（由路由负责收口）');
  ok(saved.promptTokens === 20 && saved.completionTokens === 10, '教学用量写入 agent_runs');
  ok(saved.model === 'mock-model' && saved.providerName === 'Mock', 'run 记录模型/供应商');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
