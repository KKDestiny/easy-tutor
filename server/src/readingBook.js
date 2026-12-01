import { db, nowIso, uid } from './db.js';
import { chat, modelStatus } from './llm.js';
import { scheduleReview } from './learning/scheduler.js';

const BLOCK_TYPES = new Set(['summary', 'quote', 'vocabulary', 'question']);
const TYPE_LABELS = {
  summary: '章节摘要', quote: '金句', vocabulary: '词句积累', question: '讨论问题',
};

function clean(value, max = 2000) {
  return String(value ?? '').trim().slice(0, max);
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function extractJson(raw) {
  const text = String(raw || '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
}

export function chapterOf(book, index = 0) {
  const chapters = JSON.parse(book?.chapters || '[]');
  if (!chapters.length) return null;
  const idx = Math.max(0, Math.min(chapters.length - 1, Number(index) || 0));
  return {
    index: idx,
    title: clean(chapters[idx].title, 200),
    text: clean(chapters[idx].text, 20_000),
  };
}

function sentences(text) {
  return String(text || '')
    .split(/(?<=[。！？!?；;])/u)
    .map((line) => line.trim())
    .filter((line) => line.length >= 8)
    .slice(0, 30);
}

export function fallbackBookCards(chapter) {
  const lines = sentences(chapter.text);
  const summary = lines.slice(0, 2).join('') || chapter.text.slice(0, 160);
  const quote = [...lines].sort((a, b) => b.length - a.length)[0] || summary;
  const blocks = [
    { type: 'summary', title: TYPE_LABELS.summary, body: summary, quote: '' },
    { type: 'quote', title: TYPE_LABELS.quote, body: quote, quote },
    {
      type: 'question',
      title: TYPE_LABELS.question,
      body: `读完「${chapter.title || `第 ${chapter.index + 1} 章`}」，你觉得哪一处最值得停下来想一想？先说出你的理由。`,
      quote: '',
    },
  ];
  return {
    blocks,
    flashcards: [
      { front: `《${chapter.title || `第 ${chapter.index + 1} 章`}》主要讲了什么？`, back: summary, quote },
      { front: '这一章里最打动你的一句是什么？为什么？', back: quote, quote },
    ],
  };
}

export function normalizeBookCards(raw, chapter) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const inputBlocks = Array.isArray(data.blocks) ? data.blocks : [];
  const blocks = [];
  const push = (type, title, body, quote = '') => {
    const normalizedType = BLOCK_TYPES.has(type) ? type : 'summary';
    const text = clean(body, 3000);
    if (!text) return;
    blocks.push({
      type: normalizedType,
      title: clean(title, 120) || TYPE_LABELS[normalizedType],
      body: text,
      quote: clean(quote, 500),
    });
  };
  for (const block of inputBlocks.slice(0, 8)) {
    push(block?.type, block?.title, block?.body ?? block?.text, block?.quote);
  }
  if (data.summary) push('summary', TYPE_LABELS.summary, data.summary);
  if (data.quote) push('quote', TYPE_LABELS.quote, data.quote, data.quote);
  if (Array.isArray(data.vocabulary)) {
    const body = data.vocabulary
      .map((item) => `${clean(item?.term, 60)}：${clean(item?.meaning, 300)}`)
      .filter((line) => line !== '：')
      .join('\n');
    if (body) push('vocabulary', TYPE_LABELS.vocabulary, body);
  }
  if (data.question) push('question', TYPE_LABELS.question, data.question);
  if (!blocks.length) return fallbackBookCards(chapter);

  const flashcards = [];
  const seen = new Set();
  for (const card of Array.isArray(data.flashcards) ? data.flashcards.slice(0, 10) : []) {
    const front = clean(card?.front ?? card?.question, 500);
    const back = clean(card?.back ?? card?.answer, 2000);
    if (front.length < 4 || back.length < 2 || seen.has(front)) continue;
    seen.add(front);
    flashcards.push({ front, back, quote: clean(card?.quote, 500) });
  }
  if (!flashcards.length) return fallbackBookCards(chapter);
  return { blocks: blocks.slice(0, 8), flashcards };
}

export function buildBookCardsPrompt({ learner, book, chapter } = {}) {
  const system = `你是阅读课老师。只输出严格 JSON，不要 Markdown，不要解释。
把当前章节整理成孩子能用来复述和复习的学习卡。所有内容必须来自本章原文，不要补充书外知识。`;
  const user = [
    `孩子：${learner?.name || ''}（${learner?.grade || ''}）`,
    `书名：${book?.title || ''}`,
    `章节：第 ${chapter.index + 1} 章 ${chapter.title || ''}`,
    `章节原文：\n${chapter.text.slice(0, 7000)}`,
    '请输出：',
    '{"summary":"2-3 句话概括本章","quote":"本章最值得记住的原句","vocabulary":[{"term":"词或短语","meaning":"在本文中的意思"}],"question":"一个开放讨论问题","flashcards":[{"front":"回忆问题","back":"答案/提示","quote":"对应原文"}]}',
    'flashcards 给 2-4 张，front 不要直接抄 summary，要能帮助孩子主动回忆。',
  ].join('\n\n');
  return { system, user };
}

function saveCards(learnerId, bookId, chapterIndex, cards) {
  const now = nowIso();
  const blockStmt = db.prepare(
    `INSERT INTO book_blocks(id,book_id,chapter_index,type,title,body,quote,sort,created_at)
     VALUES(?,?,?,?,?,?,?,?,?)
     ON CONFLICT(book_id,chapter_index,type,title) DO UPDATE SET
       body=excluded.body, quote=excluded.quote, sort=excluded.sort`,
  );
  cards.blocks.forEach((block, index) => {
    blockStmt.run(uid('bb_'), bookId, chapterIndex, block.type, block.title, block.body, block.quote, index + 1, now);
  });
  const cardStmt = db.prepare(
    `INSERT INTO book_flashcards(id,learner_id,book_id,chapter_index,front,back,quote,due_at,interval_i,ease,lapses,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(learner_id,book_id,chapter_index,front) DO UPDATE SET
       back=excluded.back, quote=excluded.quote, updated_at=excluded.updated_at`,
  );
  cards.flashcards.forEach((card) => {
    cardStmt.run(
      uid('fc_'), learnerId, bookId, chapterIndex, card.front, card.back, card.quote,
      now, 0, 2.5, 0, now, now,
    );
  });
}

export async function generateBookCards({ learner, book, chapterIndex = 0 } = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  if (!book?.id) throw fail('book_required', '缺少书籍');
  const chapter = chapterOf(book, chapterIndex);
  if (!chapter) throw fail('chapter_text_required', '这本书没有可生成学习卡的章节文本');
  let cards;
  let generatedBy = 'template';
  let warning = '';
  if (modelStatus().usable) {
    try {
      const prompt = buildBookCardsPrompt({ learner, book, chapter });
      const raw = await chat({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.3,
        timeoutMs: 120000,
        trace: {
          feature: 'reading_cards',
          learnerId: learner.id,
          learnerName: learner.name,
          meta: { bookId: book.id, bookTitle: book.title, chapterIndex: chapter.index },
        },
      });
      cards = normalizeBookCards(extractJson(raw), chapter);
      generatedBy = 'llm';
    } catch (e) {
      warning = e.message || '学习卡生成失败';
      cards = fallbackBookCards(chapter);
    }
  } else {
    cards = fallbackBookCards(chapter);
    warning = '当前没有可用模型，已使用本地学习卡';
  }
  saveCards(learner.id, book.id, chapter.index, cards);
  return { ...listBookCards(learner.id, book.id, chapter.index), generatedBy, warning, chapter };
}

export function listBookCards(learnerId, bookId, chapterIndex) {
  const blocks = db.prepare(
    'SELECT * FROM book_blocks WHERE book_id=? AND chapter_index=? ORDER BY sort, created_at',
  ).all(bookId, Number(chapterIndex) || 0).map((row) => ({
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    quote: row.quote,
  }));
  const flashcards = db.prepare(
    'SELECT * FROM book_flashcards WHERE learner_id=? AND book_id=? AND chapter_index=? ORDER BY created_at',
  ).all(learnerId, bookId, Number(chapterIndex) || 0).map((row) => ({
    id: row.id,
    front: row.front,
    back: row.back,
    quote: row.quote,
    dueAt: row.due_at,
    intervalIndex: Number(row.interval_i) || 0,
    lapses: Number(row.lapses) || 0,
  }));
  return { blocks, flashcards };
}

export function reviewFlashcard(learnerId, cardId, { outcome = 'correct', now = Date.now() } = {}) {
  const card = db.prepare('SELECT * FROM book_flashcards WHERE id=? AND learner_id=?').get(String(cardId || ''), learnerId);
  if (!card) throw fail('flashcard_not_found', '记忆卡不存在');
  const normalized = outcome === 'wrong' ? 'wrong' : 'correct';
  const mastery = Math.min(1, (Number(card.interval_i) || 0) / 5);
  const scheduled = scheduleReview({
    outcome: normalized,
    mastery,
    lapses: card.lapses,
    previousIndex: card.interval_i,
    now,
  });
  db.prepare(
    'UPDATE book_flashcards SET due_at=?, interval_i=?, ease=?, lapses=lapses+?, updated_at=? WHERE id=?',
  ).run(
    scheduled.dueAt, scheduled.intervalIndex,
    Math.max(1.3, (Number(card.ease) || 2.5) + scheduled.easeDelta),
    normalized === 'wrong' ? 1 : 0, nowIso(), card.id,
  );
  return {
    id: card.id,
    outcome: normalized,
    nextDue: scheduled.dueAt,
    intervalDays: scheduled.intervalDays,
    intervalIndex: scheduled.intervalIndex,
  };
}

export function dueFlashcards(learnerId, { limit = 20, now = nowIso() } = {}) {
  return db.prepare(
    `SELECT f.*, b.title AS book_title
       FROM book_flashcards f JOIN reading_library b ON b.id=f.book_id
      WHERE f.learner_id=? AND f.due_at<=?
      ORDER BY f.due_at LIMIT ?`,
  ).all(learnerId, now, Math.min(100, Math.max(1, Number(limit) || 20))).map((row) => ({
    id: row.id,
    bookId: row.book_id,
    bookTitle: row.book_title,
    chapterIndex: Number(row.chapter_index) || 0,
    front: row.front,
    back: row.back,
    quote: row.quote,
    dueAt: row.due_at,
    intervalIndex: Number(row.interval_i) || 0,
  }));
}
