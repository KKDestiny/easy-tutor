import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-partners-'));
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

async function throwsCode(fn, code, label) {
  try { await fn(); } catch (e) {
    ok(e.code === code, label, `${e.code}`);
    return;
  }
  ok(false, label, '没有抛出错误');
}

const prompts = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let json = {};
    try { json = JSON.parse(body || '{}'); } catch { /* ignore */ }
    prompts.push(json);
    const content = '先选一个最薄弱的点，今天只做 15 分钟；明天用一道同类题复测，再决定是否加量。';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 80, completion_tokens: 30, total_tokens: 110 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8092, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const {
  buildPartnerPrompt, createThread, getThread, listPersonas, listThreads, sendPartnerMessage,
} = await import('../server/src/partners.js');
const { upsertFact } = await import('../server/src/learner/memory.js');

const now = new Date().toISOString();
try {
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_partner', '小明', '小', '三年级', '上', '人教版', now);
  upsertFact({
    learnerId: 'lrn_partner', domain: 'preference', key: 'explanation_style',
    value: '先看例子再做题', confidence: 0.9, status: 'confirmed', source: 'parent',
  });
  db.prepare(
    `INSERT INTO learner_skill_state(learner_id,skill,subject,mastery,confidence,evidence_count,correct_count,error_patterns,last_practiced_at,next_review_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('lrn_partner', '两位数乘法', '数学', 0.35, 0.6, 3, 1, '["calculation"]', now, now, now);
  saveLlmSettings({
    currentId: 'prov_partner',
    providers: [{
      id: 'prov_partner', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8092/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const personas = listPersonas();
  ok(personas.length === 3, '内置 3 个成人伙伴角色');
  ok(personas.some((item) => item.key === 'planner'), '包含学习规划师');
  ok(personas.every((item) => !item.system), '接口不泄露 system prompt');

  await throwsCode(() => createThread({ personaKey: 'bad' }), 'invalid_persona', '非法角色被拒绝');
  await throwsCode(() => createThread({ personaKey: 'planner', learnerId: 'missing' }), 'learner_not_found', '不存在的孩子被拒绝');

  const thread = createThread({
    personaKey: 'planner', learnerId: 'lrn_partner', ownerRole: 'parent', ownerName: 'admin',
  });
  ok(thread.id && thread.title.includes('小明'), '创建伙伴对话');
  ok(thread.messages.length === 0, '新对话没有消息');
  ok(listThreads().length === 1, '对话列表');

  const sent = await sendPartnerMessage({
    threadId: thread.id, content: '这周数学怎么安排？', ownerRole: 'parent',
  });
  ok(sent.generatedBy === 'llm', '伙伴回复走模型');
  ok(sent.reply.content.includes('最薄弱'), '返回可执行建议');
  ok(sent.thread.messages.length === 2, '用户与伙伴消息都落库');
  ok(sent.thread.messages[0].role === 'user' && sent.thread.messages[1].role === 'assistant', '消息顺序正确');
  ok(prompts[0]?.messages?.[0]?.content.includes('读者是家长'), 'system prompt 明确成人读者');
  ok(prompts[0]?.messages?.[1]?.content.includes('先看例子再做题'), 'prompt 包含已确认偏好');
  ok(prompts[0]?.messages?.[1]?.content.includes('两位数乘法'), 'prompt 包含薄弱点');

  const second = await sendPartnerMessage({
    threadId: thread.id, content: '那明天呢？', ownerRole: 'parent',
  });
  ok(second.thread.messages.length === 4, '多轮消息累加');
  ok(prompts[1]?.messages?.[1]?.content.includes('这周数学怎么安排'), '第二轮带历史上下文');

  await throwsCode(
    () => sendPartnerMessage({ threadId: thread.id, content: '你好', ownerRole: 'learner' }),
    'forbidden',
    '非家长不能写入伙伴对话',
  );

  const prompt = buildPartnerPrompt({
    persona: { system: '测试系统' },
    learner: { name: '小明', grade: '三年级' },
    memory: { facts: [{ value: '先看例子再做题' }], weakSkills: [{ skill: '两位数乘法', mastery: 0.35 }] },
    messages: [],
    content: '怎么安排？',
  });
  ok(prompt.user.includes('先看例子再做题') && prompt.user.includes('两位数乘法'), '单独构建 prompt 也带记忆');

  saveLlmSettings({ currentId: null, providers: [] });
  const fallbackThread = createThread({ personaKey: 'communicator', learnerId: 'lrn_partner' });
  const fallback = await sendPartnerMessage({
    threadId: fallbackThread.id, content: '怎么跟孩子说这次考差了？', ownerRole: 'parent',
  });
  ok(fallback.generatedBy === 'template', '无模型时回退本地建议');
  ok(fallback.reply.content.includes('可以这样说') && fallback.reply.content.includes('不要这样说'), '沟通顾问兜底包含正反表达');

  const fetched = getThread(thread.id);
  ok(fetched.messages.length === 4, '对话可按 id 回读');
  ok(listThreads({ learnerId: 'lrn_partner' }).length === 2, '按孩子过滤对话');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
