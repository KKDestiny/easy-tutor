import { db, logEvent, nowIso, uid } from './db.js';
import { chat, chatStream, modelStatus } from './llm.js';
import { learnerContext } from './learner/memory.js';

function clean(value, max = 2000) {
  return String(value ?? '').trim().slice(0, max);
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

export function readingChapter(book, index = 0) {
  const chapters = JSON.parse(book?.chapters || '[]');
  if (!chapters.length) return null;
  const idx = Math.max(0, Math.min(chapters.length - 1, Number(index) || 0));
  return {
    index: idx,
    total: chapters.length,
    title: clean(chapters[idx].title, 200),
    text: clean(chapters[idx].text, 20_000),
  };
}

function historyText(history = []) {
  return (Array.isArray(history) ? history : [])
    .slice(-6)
    .map((item) => `${item.role === 'me' ? '孩子' : '老师'}：${clean(item.text, 500)}`)
    .join('\n');
}

export function buildReadingPrompt({ learner, book, chapter, question, history, memory } = {}) {
  const facts = (memory?.facts || []).map((fact) => fact.value).filter(Boolean);
  const weak = (memory?.weakSkills || []).map((skill) => skill.skill).filter(Boolean);
  const system = `你是「易生花」的阅读陪伴老师，正在和孩子共读一本课外书。
规则：
- 只基于当前章节回答；孩子问到书里没有的内容，就说明“这一章没有写到”，不要编。
- 先接住孩子的感受或疑问，再用一个问题把思考推进一步；不要直接替孩子总结整章。
- 可以引用章节原句，但引用要短；回答控制在 160 字以内。
- 不评判孩子，不贴标签，不讨论与阅读无关的话题。`;
  const user = [
    `孩子：${learner?.name || ''}（${learner?.grade || ''}）`,
    `书名：${book?.title || ''}　章节：第 ${chapter.index + 1} 章 ${chapter.title || ''}`,
    `章节原文：\n${chapter.text.slice(0, 6000)}`,
    facts.length ? `已确认阅读偏好：${facts.join('；')}` : '',
    weak.length ? `近期需要支持的阅读点：${weak.join('、')}` : '',
    historyText(history) ? `刚才的对话：\n${historyText(history)}` : '',
    `孩子的问题：${question}`,
    '请用口语回答，最后留一个可执行的小问题或小动作。',
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

export async function askReading({
  learner, book, chapterIndex = 0, question = '', history = [], onDelta = null,
} = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const text = clean(question, 1000);
  if (!text) throw fail('question_required', '请输入问题');
  const chapter = readingChapter(book, chapterIndex);
  if (!chapter) throw fail('chapter_text_required', '这本书没有可对话的章节文本');
  if (!modelStatus().usable) throw fail('model_unavailable', '当前没有可用的 AI 模型');

  let memory = null;
  try { memory = learnerContext(learner, { type: 'reading' }); } catch { memory = null; }
  const prompt = buildReadingPrompt({ learner, book, chapter, question: text, history, memory });
  const call = onDelta ? chatStream : chat;
  const raw = await call({
    system: prompt.system,
    user: prompt.user,
    temperature: 0.4,
    timeoutMs: 90000,
    trace: {
      feature: 'reading_chat',
      learnerId: learner.id,
      learnerName: learner.name,
      meta: { bookId: book.id, bookTitle: book.title, chapterIndex: chapter.index },
    },
    ...(onDelta ? { onDelta } : {}),
  });
  if (!raw) throw fail('model_unavailable', '当前没有可用的 AI 模型');
  const answer = clean(raw, 4000);
  const citation = {
    kind: 'reading',
    sourceTitle: book.title,
    locator: { chapter: chapter.index + 1, title: chapter.title },
    quote: chapter.text.slice(0, 160),
  };
  const id = uid('qa_');
  const html = `<p>${answer.replace(/[<>]/g, '')}</p>`;
  db.prepare(
    'INSERT INTO qa(id,learner_id,subject,context,question,answer,citations,created_at) VALUES(?,?,?,?,?,?,?,?)',
  ).run(
    id, learner.id, '阅读', `reading:${book.id}:${chapter.index}`, text,
    JSON.stringify({ html, cite: `第 ${chapter.index + 1} 章 ${chapter.title || ''}`.trim() }),
    JSON.stringify([citation]), nowIso(),
  );
  logEvent({
    learnerId: learner.id, actor: 'learner', type: 'reading.ask',
    payload: { bookId: book.id, chapter: chapter.index, qaId: id },
  });
  return {
    id,
    html,
    answer,
    cite: `第 ${chapter.index + 1} 章`,
    citations: [citation],
    chapterIndex: chapter.index,
    chapterTitle: chapter.title,
  };
}
