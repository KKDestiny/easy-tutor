import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-book-'));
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
    const content = '```json\n' + JSON.stringify({
      summary: '小王子给玫瑰浇水后离开星球，他有些难过。',
      quote: '他有点难过，但还是走了。',
      vocabulary: [{ term: '玻璃罩', meaning: '用来保护玫瑰的罩子' }],
      question: '你觉得他为什么还是走了？',
      flashcards: [
        { front: '小王子离开前为玫瑰做了什么？', back: '浇水、罩上玻璃罩。', quote: '小王子给玫瑰浇水，罩上玻璃罩' },
        { front: '小王子离开时的心情？', back: '有点难过，但还是走了。', quote: '他有点难过，但还是走了' },
        { front: '坏卡', back: '' },
      ],
    }) + '\n```';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 90, completion_tokens: 60, total_tokens: 150 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8094, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const {
  chapterOf, dueFlashcards, fallbackBookCards, generateBookCards, listBookCards,
  normalizeBookCards, reviewFlashcard,
} = await import('../server/src/readingBook.js');

const now = new Date().toISOString();
try {
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_book', '小明', '小', '三年级', '上', '人教版', now);
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_other', '小红', '小', '三年级', '上', '人教版', now);
  db.prepare(
    `INSERT INTO reading_library(id,title,author,band,mode,total,status,color,excerpt,question,chapters,sort,source,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'book_cards', '小王子', '圣埃克苏佩里', '小学中段', '讨论模式', 1, 'ready', '#2B5CA8',
    '小王子离开了自己的星球。', '你觉得他为什么离开？',
    JSON.stringify([{ title: '离开星球', text: '小王子给玫瑰浇水，罩上玻璃罩，然后决定离开。他有点难过，但还是走了。他相信玫瑰会照顾自己。' }]),
    1, 'seed', now,
  );
  saveLlmSettings({
    currentId: 'prov_book',
    providers: [{
      id: 'prov_book', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8094/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const book = db.prepare('SELECT * FROM reading_library WHERE id=?').get('book_cards');
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_book');
  const chapter = chapterOf(book, 0);
  ok(chapter.title === '离开星球' && chapter.index === 0, '读取章节');
  ok(chapterOf({ chapters: '[]' }, 0) === null, '空章节返回 null');

  const fallback = fallbackBookCards(chapter);
  ok(fallback.blocks.length === 3 && fallback.flashcards.length === 2, '本地兜底学习卡');
  ok(fallback.blocks.some((block) => block.type === 'summary' && block.body.includes('小王子')), '兜底摘要来自原文');
  ok(fallback.blocks.some((block) => block.type === 'question'), '兜底包含讨论问题');

  const normalized = normalizeBookCards({
    blocks: [{ type: 'summary', title: '', body: '摘要内容' }, { type: 'bad', body: '兜底类型' }],
    vocabulary: [{ term: '玫瑰', meaning: '花' }],
    flashcards: [{ front: '问题是什么？', back: '答案' }, { front: '坏', back: '' }],
  }, chapter);
  ok(normalized.blocks.length === 3, '规范化 blocks + vocabulary');
  ok(normalized.blocks.find((block) => block.body === '兜底类型')?.type === 'summary', '未知类型回落为摘要');
  ok(normalized.flashcards.length === 1, '过滤无效记忆卡');

  const out = await generateBookCards({ learner, book, chapterIndex: 0 });
  ok(out.generatedBy === 'llm', '生成学习卡走模型');
  ok(out.blocks.length === 4, '保存 4 个章节块', String(out.blocks.length));
  ok(out.flashcards.length === 2, '保存 2 张有效记忆卡');
  ok(prompts[0]?.messages?.[1]?.content.includes('章节原文'), '生成 prompt 包含章节原文');
  ok(db.prepare('SELECT COUNT(*) AS c FROM book_blocks WHERE book_id=?').get('book_cards').c === 4, '章节块落库');
  ok(db.prepare('SELECT COUNT(*) AS c FROM book_flashcards WHERE learner_id=?').get('lrn_book').c === 2, '记忆卡按孩子落库');

  const again = await generateBookCards({ learner, book, chapterIndex: 0 });
  ok(again.blocks.length === 4, '重复生成不重复章节块');
  ok(db.prepare('SELECT COUNT(*) AS c FROM book_flashcards WHERE learner_id=?').get('lrn_book').c === 2, '重复生成不重复记忆卡');

  const other = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_other');
  const otherCards = await generateBookCards({ learner: other, book, chapterIndex: 0 });
  ok(otherCards.flashcards.length === 2 && otherCards.flashcards.every((card) => !out.flashcards.some((own) => own.id === card.id)), '另一个孩子有独立记忆卡');

  const due = dueFlashcards('lrn_book');
  ok(due.length === 2 && due[0].bookTitle === '小王子', '到期记忆卡可查询');
  const review1 = reviewFlashcard('lrn_book', due[0].id, { outcome: 'correct' });
  ok(review1.intervalDays === 3 && review1.nextDue > now, '答对进入 3 天间隔');
  const review2 = reviewFlashcard('lrn_book', due[0].id, { outcome: 'correct' });
  ok(review2.intervalDays === 7, '连续答对进入 7 天间隔');
  const review3 = reviewFlashcard('lrn_book', due[0].id, { outcome: 'wrong' });
  ok(review3.intervalDays === 1, '答错回到 1 天');
  await throwsCode(() => reviewFlashcard('lrn_other', due[0].id, { outcome: 'correct' }), 'flashcard_not_found', '不能复习别人的记忆卡');

  const listed = listBookCards('lrn_book', 'book_cards', 0);
  ok(listed.blocks.length === 4 && listed.flashcards.length === 2, '按章节读取学习卡');
  await throwsCode(() => generateBookCards({ learner, book: { id: 'x', chapters: '[]' }, chapterIndex: 0 }), 'chapter_text_required', '无章节不能生成');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
