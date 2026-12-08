import { db } from '../db.js';
import { removeSourceByRef, replaceSourceChunks, upsertSource } from './indexer.js';

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function optionLine(options, index) {
  const list = Array.isArray(options) ? options : [];
  if (!list.length) return '';
  return list.map((item, i) => {
    const text = typeof item === 'string' ? item : item?.text || item?.label || '';
    if (!text) return '';
    return `${String.fromCharCode(65 + i)}. ${text}${i === index ? '（正确）' : ''}`;
  }).filter(Boolean).join('\n');
}

function entryText(entry) {
  const options = parseJson(entry.options, []);
  const answer = Number(entry.answer_idx);
  const lines = [`题目：${entry.stem || ''}`];
  const opts = optionLine(options, Number.isFinite(answer) ? answer : -1);
  if (opts) lines.push(opts);
  if (entry.explanation) lines.push(`解析：${entry.explanation}`);
  if (entry.note) lines.push(`我的笔记：${entry.note}`);
  if (Number(entry.wrong_count) > 1) lines.push(`累计错误：${entry.wrong_count} 次`);
  return lines.join('\n\n').trim();
}

/**
 * 把一本错题集里“孩子自己整理过”的条目同步成孩子私有检索来源。
 * 只有 curated=1 才进入知识库；练习错题本身不算错题集。
 */
export function syncMistakeBook(bookId) {
  const book = db.prepare('SELECT * FROM mistake_books WHERE id=?').get(String(bookId || ''));
  if (!book) return { sourceId: '', chunks: 0, removed: true };
  const learner = db.prepare('SELECT id,grade,term,edition FROM learners WHERE id=?').get(book.learner_id);
  if (!learner) return { sourceId: '', chunks: 0, removed: true };
  const entries = db.prepare(
    'SELECT * FROM mistake_entries WHERE book_id=? AND curated=1 ORDER BY created_at, id',
  ).all(book.id);
  const chunks = entries.map((entry) => ({
    text: entryText(entry),
    locator: {
      mistakeBookId: book.id,
      entryId: entry.id,
      questionId: entry.question_id || '',
      title: String(entry.stem || '').slice(0, 40),
    },
    subject: book.subject || '',
    grade: book.grade || learner.grade || '',
    term: book.term || learner.term || '',
    edition: learner.edition || '',
  })).filter((chunk) => chunk.text.length >= 10);
  if (!chunks.length) {
    removeSourceByRef('mistake', book.id, { scopeType: 'student', scopeId: learner.id });
    return { sourceId: '', chunks: 0, removed: true };
  }
  const sourceId = upsertSource({
    kind: 'mistake',
    refId: book.id,
    title: book.title || `${book.subject || '综合'}错题集`,
    subject: book.subject || '',
    grade: book.grade || learner.grade || '',
    term: book.term || learner.term || '',
    edition: learner.edition || '',
    authority: 95,
    scopeType: 'student',
    scopeId: learner.id,
    ownerId: learner.id,
    audienceGrades: '',
    meta: { learnerId: learner.id, bookId: book.id, subject: book.subject || '' },
  });
  const out = replaceSourceChunks(sourceId, chunks);
  return { sourceId, chunks: out.chunks, removed: false };
}

export function scheduleMistakeSync(bookId) {
  const id = String(bookId || '');
  if (!id) return;
  setImmediate(() => {
    try {
      const out = syncMistakeBook(id);
      console.log(`[kb] 已同步错题集 ${id} / ${out.chunks} 个块`);
    } catch (e) {
      console.warn(`[kb] 同步错题集失败 ${id}: ${e.message}`);
    }
  });
}

export function removeMistakeSource(bookId, learnerId) {
  return removeSourceByRef('mistake', String(bookId || ''), {
    scopeType: 'student',
    scopeId: String(learnerId || ''),
  });
}
