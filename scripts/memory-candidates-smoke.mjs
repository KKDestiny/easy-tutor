import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-memory-candidates-'));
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

const prompts = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let json = {};
    try { json = JSON.parse(body || '{}'); } catch { /* ignore */ }
    prompts.push(json);
    const content = JSON.stringify({
      facts: [
        {
          domain: 'learning', key: '20以内进位加法',
          value: '在 20 以内进位加法上容易忘记加剩下的数，讲解时先让孩子说清凑十过程。',
          confidence: 0.66,
        },
        {
          domain: 'preference', key: '讲解方式',
          value: '重复已有事实，应当被跳过。',
          confidence: 0.8,
        },
        {
          domain: 'habit', key: '注意力时长',
          value: '连续练习 15 分钟后需要短休息。',
          confidence: 0.55,
        },
        {
          domain: 'learning', key: '负面标签',
          value: '孩子很笨，需要反复讲。',
          confidence: 0.9,
        },
      ],
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
    }));
  });
});
await new Promise((resolve) => mock.listen(18097, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const { listFacts, recordPracticeEvidence, upsertFact } = await import('../server/src/learner/memory.js');
const {
  generateFactCandidates, parseFactCandidates,
} = await import('../server/src/learner/factCandidates.js');

const now = new Date().toISOString();
function addLearner(id, name) {
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(id, name, '小', '一年级', '上', '人教版', now);
}

try {
  addLearner('lrn_ai', '小明');
  recordPracticeEvidence({
    learnerId: 'lrn_ai',
    question: { id: 'q_1', subject: '数学', tag: '20以内进位加法', stem: '9+7=?' },
    correct: false,
    choice: 1,
  });
  recordPracticeEvidence({
    learnerId: 'lrn_ai',
    question: { id: 'q_2', subject: '数学', tag: '20以内进位加法', stem: '8+6=?' },
    correct: true,
    choice: 0,
  });
  upsertFact({
    learnerId: 'lrn_ai', domain: 'preference', key: '讲解方式',
    value: '先看小棒图再讲算式', confidence: 0.9, status: 'confirmed', source: 'parent',
  });

  const parsed = parseFactCandidates(JSON.stringify({
    facts: [
      { domain: '偏好', key: '讲解方式', value: '先看例子再做题。', confidence: 0.7, evidenceIds: ['lev_1', 'lev_2'] },
      { domain: 'bad', key: '无效', value: '无效领域。', confidence: 0.5 },
      { domain: 'learning', key: '标签', value: '孩子注意力差。', confidence: 0.5 },
      { domain: 'habit', key: '休息', value: '连续 15 分钟需要休息。', confidence: 3 },
    ],
  }), { evidenceIds: ['lev_1'] });
  ok(parsed.length === 2, '候选事实解析会丢弃非法领域与负面标签', String(parsed.length));
  ok(parsed[0].domain === 'preference', '中文领域名可归一化');
  ok(parsed[0].evidenceIds.length === 1 && parsed[0].evidenceIds[0] === 'lev_1', '只保留请求范围内的证据 ID');
  ok(parsed[1].confidence === 0.95, '置信度会被限制在合理区间', String(parsed[1].confidence));

  saveLlmSettings({
    currentId: 'prov_memory',
    providers: [{
      id: 'prov_memory', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:18097/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const aiLearner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_ai');
  const out = await generateFactCandidates(aiLearner, { limit: 5 });
  ok(out.engine === 'ai', '有可用模型时走 AI 整理', out.engine);
  ok(out.generated === 2, '生成候选事实并跳过重复标签与负面标签', String(out.generated));
  const facts = listFacts('lrn_ai');
  ok(facts.length === 3, '已有事实加新增候选共 3 条', String(facts.length));
  ok(facts.filter((fact) => fact.status === 'candidate').length === 2, '新生成的事实状态为待确认');
  ok(facts.some((fact) => fact.key === '讲解方式' && fact.status === 'confirmed'), '不会把已有确认事实降级');
  const prompt = prompts[0]?.messages?.map((item) => item.content).join('\n') || '';
  ok(prompt.includes('先看小棒图再讲算式'), '模型提示词包含已有事实以避免重复');
  ok(prompt.includes('20以内进位加法'), '模型提示词包含知识点与证据');

  const again = await generateFactCandidates(aiLearner, { limit: 5 });
  ok(again.generated === 0 && again.reason === 'duplicates', '重复生成不会写入新事实');

  addLearner('lrn_rule', '小红');
  recordPracticeEvidence({
    learnerId: 'lrn_rule',
    question: { id: 'q_3', subject: '数学', tag: '退位减法', stem: '15-8=?' },
    correct: false,
    choice: 2,
  });
  saveLlmSettings({
    currentId: 'prov_bad',
    providers: [{
      id: 'prov_bad', name: 'Unavailable', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'sk-bad', currentModel: 'bad-model',
      enabled: true, headers: [], models: [{ id: 'bad-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });
  const ruleLearner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_rule');
  const fallback = await generateFactCandidates(ruleLearner, { limit: 5 });
  ok(fallback.engine === 'rules' && fallback.generated >= 1, '模型不可用时用规则兜底生成', JSON.stringify(fallback));
  ok(listFacts('lrn_rule').every((fact) => fact.status === 'candidate' && fact.source === 'rules'), '规则候选来源与状态正确');

  addLearner('lrn_empty', '小空');
  const emptyLearner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_empty');
  const empty = await generateFactCandidates(emptyLearner);
  ok(empty.generated === 0 && empty.reason === 'no_records', '没有学习记录时不编造事实');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
