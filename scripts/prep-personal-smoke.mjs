import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-prep-personal-'));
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
      meta: {},
      objective: `针对${json.messages?.[0]?.content?.includes('小明') ? '小明' : '孩子'}的备课目标`,
      goals: { knowledge: '理解凑十法', ability: '能说出先算什么', literacy: '有条理地表达' },
      key_point: '先凑成十，再加剩下的数',
      difficulty: '把 7 分成 1 和 6',
      flow: [{ stage: '导入', minutes: 5, how: '摆小棒' }, { stage: '讲解', minutes: 10, how: '边说边写' }],
      tone_rules: ['先问后讲'],
      mistakes: ['忘记把剩下的数加上'],
      parent_selfcheck: ['能讲清凑十'],
      citations: [{ page: 'P6', quote: '9 加几：先凑成十' }],
      total_minutes: 15,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8096, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const {
  generatePrep, generatePrepByGrade, getPrepCard, listPrepLessons, savePrepNote,
} = await import('../server/src/prep.js');
const { createCard, addCardRef, submitCard, publishCard, syncAllSources } = await import('../server/src/kb/index.js');
const { upsertFact } = await import('../server/src/learner/memory.js');

const now = new Date().toISOString();
try {
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_prep', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 1, '[]',
    JSON.stringify({ P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6。' }),
    'test', 'ready', now,
  );
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_prep', 'tb_prep', '第一单元', '1', '9加几', 'P6', 'P6', 1);
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_a', '小明', '小', '一年级', '上', '人教版', now);
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_b', '小红', '小', '一年级', '上', '人教版', now);
  syncAllSources();
  const chunk = db.prepare("SELECT * FROM kb_chunks WHERE lesson_id='ls_prep' LIMIT 1").get();
  const card = createCard({
    subject: '数学', grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_prep',
    type: 'method', title: '凑十法', body: '先把 9 凑成 10，再加剩下的数。',
  }, 'teacher');
  addCardRef(card.id, { chunkId: chunk.id, quote: '先凑成十' });
  submitCard(card.id, 'teacher');
  publishCard(card.id, 'admin');

  upsertFact({
    learnerId: 'lrn_a', domain: 'preference', key: 'explanation_style',
    value: '先看小棒图再讲算式', confidence: 0.9, status: 'confirmed', source: 'parent',
  });
  db.prepare(
    `INSERT INTO learner_skill_state(learner_id,skill,subject,mastery,confidence,evidence_count,correct_count,error_patterns,last_practiced_at,next_review_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('lrn_a', '20以内进位加法', '数学', 0.3, 0.5, 2, 0, '["calculation"]', now, now, now);

  saveLlmSettings({
    currentId: 'prov_prep',
    providers: [{
      id: 'prov_prep', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8096/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const outA = await generatePrep('lrn_a', 'ls_prep');
  ok(outA?.generatedBy === 'llm', '按孩子备课走模型');
  ok(outA.card.objective.includes('小明'), '模型拿到孩子姓名上下文');
  ok(prompts[0]?.messages?.[0]?.content.includes('小明'), '个性化规则进入 system prompt');
  const userPrompt = prompts[0]?.messages?.[1]?.content || '';
  ok(userPrompt.includes('先看小棒图再讲算式'), '已确认偏好进入备课 prompt');
  ok(userPrompt.includes('20以内进位加法'), '薄弱点进入备课 prompt');
  ok(userPrompt.includes('凑十法'), '已审核知识卡进入备课 prompt');
  ok(db.prepare('SELECT COUNT(*) AS c FROM learner_prep_cards WHERE learner_id=?').get('lrn_a').c === 1, '写入孩子专属备课表');
  ok(db.prepare('SELECT COUNT(*) AS c FROM lesson_prep_cards WHERE lesson_id=?').get('ls_prep').c === 0, '不覆盖共享备课卡');
  ok(getPrepCard('ls_prep', 'lrn_a')?.personalized === true, '可按孩子读取备课卡');
  ok(getPrepCard('ls_prep') === null, '共享备课卡仍为空');

  const listB = listPrepLessons('lrn_b');
  ok(listB.find((item) => item.id === 'ls_prep')?.status === 'none', '另一个孩子看不到这份个性化备课');
  const listA = listPrepLessons('lrn_a');
  ok(listA.find((item) => item.id === 'ls_prep')?.status !== 'none', '孩子自己的列表显示已备课');

  const outB = await generatePrep('lrn_b', 'ls_prep');
  ok(outB?.generatedBy === 'llm', '第二个孩子也能独立备课');
  ok(prompts[1]?.messages?.[1]?.content.includes('小明') === false, '第二个孩子的 prompt 不含另一个孩子记忆');
  ok(db.prepare('SELECT COUNT(*) AS c FROM learner_prep_cards').get().c === 2, '两个孩子的备课卡互不覆盖');

  savePrepNote('ls_prep', '先让小明摆小棒', 'lrn_a');
  ok(getPrepCard('ls_prep', 'lrn_a').note.includes('小明'), '个性化备注写入孩子卡');
  ok(getPrepCard('ls_prep', 'lrn_b').note === '', '另一个孩子备注不受影响');

  const shared = await generatePrepByGrade({
    grade: '一年级', term: '上', edition: '人教版', lessonId: 'ls_prep',
  });
  ok(shared?.generatedBy === 'llm', '共享备课仍可按年级生成');
  ok(db.prepare('SELECT COUNT(*) AS c FROM lesson_prep_cards').get().c === 1, '共享备课只写共享表');
  ok(db.prepare('SELECT COUNT(*) AS c FROM learner_prep_cards').get().c === 2, '共享备课不污染孩子专属卡');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
