import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-reading-'));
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
    const content = '你觉得小王子为什么想离开自己的星球？先说说你注意到的那一句。';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8095, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const { askReading, buildReadingPrompt, readingChapter } = await import('../server/src/readingTutor.js');
const { upsertFact } = await import('../server/src/learner/memory.js');

const now = new Date().toISOString();
try {
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_read', '小明', '小', '三年级', '上', '人教版', now);
  db.prepare(
    `INSERT INTO reading_library(id,title,author,band,mode,total,status,color,excerpt,question,chapters,sort,source,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'book_read', '小王子', '圣埃克苏佩里', '小学中段', '讨论模式', 2, 'ready', '#2B5CA8',
    '小王子离开了自己的星球。', '你觉得他为什么离开？',
    JSON.stringify([
      { title: '离开星球', text: '小王子给玫瑰浇水，罩上玻璃罩，然后决定离开。他有点难过，但还是走了。' },
      { title: '拜访国王', text: '小王子来到国王的星球，国王说自己是宇宙的国王。' },
    ]), 1, 'seed', now,
  );
  upsertFact({
    learnerId: 'lrn_read', domain: 'preference', key: 'reading_style',
    value: '喜欢先听问题再读原文', confidence: 0.9, status: 'confirmed', source: 'parent',
  });
  saveLlmSettings({
    currentId: 'prov_read',
    providers: [{
      id: 'prov_read', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8095/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get('book_read');
  ok(readingChapter(book, 0).title === '离开星球', '读取章节标题');
  ok(readingChapter(book, 99).index === 1, '章节下标越界时收敛到最后一章');
  ok(readingChapter({ chapters: '[]' }, 0) === null, '无章节返回 null');

  const prompt = buildReadingPrompt({
    learner: { name: '小明', grade: '三年级' },
    book,
    chapter: readingChapter(book, 0),
    question: '他为什么离开？',
    history: [{ role: 'me', text: '我读到玫瑰了' }],
    memory: { facts: [{ value: '喜欢先听问题再读原文' }], weakSkills: [{ skill: '人物动机' }] },
  });
  ok(prompt.user.includes('小王子给玫瑰浇水'), '阅读 prompt 包含章节原文');
  ok(prompt.user.includes('喜欢先听问题再读原文'), '阅读 prompt 包含已确认偏好');
  ok(prompt.user.includes('人物动机'), '阅读 prompt 包含支持点');
  ok(prompt.user.includes('我读到玫瑰了'), '阅读 prompt 包含对话历史');

  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_read');
  const out = await askReading({ learner, book, chapterIndex: 0, question: '他为什么离开？' });
  ok(out.answer.includes('小王子'), '返回阅读陪伴回答');
  ok(out.chapterTitle === '离开星球' && out.chapterIndex === 0, '返回章节定位');
  ok(out.citations[0].locator.chapter === 1 && out.citations[0].sourceTitle === '小王子', '引用带章节定位');
  ok(out.citations[0].quote.includes('玫瑰'), '引用来自章节原文');
  const stored = db.prepare('SELECT * FROM qa WHERE id=?').get(out.id);
  ok(Boolean(stored), '阅读问答已落库');
  ok(stored.context === 'reading:book_read:0', '问答上下文绑定书与章节');
  ok(JSON.parse(stored.answer).cite.includes('第 1 章'), '问答记录带引用说明');
  ok(prompts[0]?.messages?.[1]?.content.includes('他为什么离开'), '模型收到孩子的问题');

  await throwsCode(() => askReading({ learner, book, chapterIndex: 0, question: '' }), 'question_required', '空问题被拒绝');
  await throwsCode(() => askReading({ learner, book: { title: '空书', chapters: '[]' }, question: '你好' }), 'chapter_text_required', '无章节文本被拒绝');
  await throwsCode(() => askReading({ book, question: '你好' }), 'learner_required', '缺少孩子被拒绝');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
