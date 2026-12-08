import { db, nowIso, uid } from '../db.js';
import { chat } from '../llm.js';
import { learnerScope, retrieveCards } from '../kb/index.js';
import { getLessonContext } from '../prep.js';
import { normalizeChoice } from './grading.js';

const MAX_COUNT = 10;

function clean(value, max = 500) {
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

export function buildQuizPrompt({ learner, lessonContext, cards, weakSkills, subject, count = 5 } = {}) {
  const lesson = lessonContext?.lesson;
  const pages = lessonContext?.pages
    ? Object.entries(lessonContext.pages).map(([page, text]) => `【${page}】${String(text).slice(0, 800)}`).join('\n')
    : '';
  const cardText = cards?.context ? cards.context.slice(0, 1800) : '';
  const weakText = (weakSkills || [])
    .map((item) => `${item.skill}（掌握度 ${Math.round((Number(item.mastery) || 0) * 100)}%）`)
    .join('、');
  const system = `你是小学 AI 出题老师。只输出严格 JSON，不要 Markdown，不要解释。
题目必须符合孩子年级与教材范围，四个选项只有一个正确答案，干扰项要像真实错误而不是胡编。
题干不出现“根据上文”这类依赖页面的表述；每题给出可解释的解析和知识点标签。`;
  const user = [
    `孩子：${learner?.name || ''}，${learner?.grade || ''}${learner?.term || ''}学期，${learner?.edition || ''}`,
    `学科：${subject || lesson?.book_subject || ''}`,
    lesson ? `课时：${lesson.title}（${lesson.unit || ''}）` : '',
    pages ? `教材原文：\n${pages}` : '',
    cardText ? `已审核知识卡：\n${cardText}` : '',
    weakText ? `近期薄弱点：${weakText}` : '',
    `请生成 ${count} 道单项选择题，难度从基础到变式，覆盖本课核心概念与常见错误。`,
    `输出格式：{"questions":[{"tag":"知识点","stem":"题干","options":["A内容","B内容","C内容","D内容"],"answerIdx":0,"explanation":"解析"}]}`,
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

export function parseQuizJson(raw, { count = 5, fallbackTag = '' } = {}) {
  const data = extractJson(raw);
  const rows = Array.isArray(data) ? data : Array.isArray(data?.questions) ? data.questions : [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const stem = clean(row.stem || row.question || row.title, 1000);
    const options = (Array.isArray(row.options) ? row.options : [])
      .map((option) => clean(option, 300))
      .filter(Boolean);
    if (stem.length < 4 || options.length < 2 || options.length > 6) continue;
    if (seen.has(stem)) continue;
    let answerIdx = row.answerIdx ?? row.answer_idx ?? row.answer;
    if (typeof answerIdx === 'string' && /^[A-Za-z]$/.test(answerIdx.trim())) {
      answerIdx = normalizeChoice(answerIdx, options.length);
    } else {
      answerIdx = Number(answerIdx);
      if (answerIdx === options.length) answerIdx -= 1; // 兼容 1-based 输出
    }
    if (!Number.isInteger(answerIdx) || answerIdx < 0 || answerIdx >= options.length) continue;
    seen.add(stem);
    out.push({
      tag: clean(row.tag || fallbackTag || '本课知识点', 120),
      stem,
      options,
      answerIdx,
      explanation: clean(row.explanation || row.analysis || '', 800) || '先回到教材中的方法，再检查每一步。',
    });
    if (out.length >= Math.min(MAX_COUNT, Math.max(1, Number(count) || 5))) break;
  }
  return out;
}

export function saveQuizQuestions(learnerId, questions = [], { dueAt = nowIso() } = {}) {
  if (!learnerId) throw fail('learner_required', '缺少孩子');
  const inserted = [];
  let skipped = 0;
  for (const question of Array.isArray(questions) ? questions : []) {
    const existing = db.prepare('SELECT id FROM questions WHERE learner_id=? AND stem=?').get(learnerId, question.stem);
    if (existing) { skipped += 1; continue; }
    const id = uid('q_');
    db.prepare(
      `INSERT INTO questions(id,learner_id,subject,tag,stem,options,answer_idx,explanation,due_at,interval_i,ease,lapses)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id, learnerId, clean(question.subject, 40), clean(question.tag, 120), clean(question.stem, 1000),
      JSON.stringify(question.options), Number(question.answerIdx) || 0, clean(question.explanation, 800),
      dueAt, 0, 2.5, 0,
    );
    inserted.push({ id, ...question, dueAt });
  }
  return { inserted, skipped };
}

export async function generateQuiz({
  learner, lessonId = '', subject = '', count = 5,
} = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const take = Math.min(MAX_COUNT, Math.max(1, Number(count) || 5));
  const lessonContext = lessonId ? getLessonContext(learner.id, lessonId) : null;
  if (lessonId && !lessonContext) throw fail('lesson_not_found', '这节课不在孩子的可用教材里');
  const resolvedSubject = clean(subject, 40) || lessonContext?.lesson?.book_subject || '';
  if (!resolvedSubject) throw fail('subject_required', '请指定学科或课时');

  const filters = {
    subject: resolvedSubject,
    grade: learner.grade || '',
    term: learner.term || '',
    edition: learner.edition || '',
    lessonId: lessonId || '',
  };
  let cards = { context: '', items: [], citations: [] };
  try {
    cards = retrieveCards(lessonContext?.lesson?.title || resolvedSubject, filters, { limit: 3, scope: learnerScope(learner) });
  } catch { /* 知识卡不是出题必需项 */ }
  const weakSkills = db.prepare(
    'SELECT skill, subject, mastery FROM learner_skill_state WHERE learner_id=? AND subject=? ORDER BY mastery ASC LIMIT 5',
  ).all(learner.id, resolvedSubject);

  const prompt = buildQuizPrompt({
    learner, lessonContext, cards, weakSkills, subject: resolvedSubject, count: take,
  });
  let raw = '';
  try {
    raw = await chat({
      system: prompt.system,
      user: prompt.user,
      temperature: 0.2,
      timeoutMs: 120000,
      trace: {
        feature: 'quiz',
        learnerId: learner.id,
        learnerName: learner.name,
        meta: { subject: resolvedSubject, lessonId, count: take },
      },
    });
  } catch (e) {
    throw fail('model_unavailable', `AI 出题失败：${e.message || '模型不可用'}`);
  }
  if (!raw) throw fail('model_unavailable', '当前没有可用的 AI 模型，请先配置供应商');
  const parsed = parseQuizJson(raw, { count: take, fallbackTag: lessonContext?.lesson?.title || resolvedSubject });
  if (!parsed.length) throw fail('no_questions', 'AI 没有返回可用的题目，请稍后重试');
  const questions = parsed.map((question) => ({ ...question, subject: resolvedSubject }));
  const saved = saveQuizQuestions(learner.id, questions);
  return {
    questions: saved.inserted,
    skipped: saved.skipped,
    source: lessonContext ? 'lesson' : 'subject',
    lessonId: lessonId || '',
    subject: resolvedSubject,
    cards: cards.items?.length || 0,
    weakSkills: weakSkills.map((item) => item.skill),
  };
}
