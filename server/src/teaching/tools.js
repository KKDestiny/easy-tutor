import { Type } from 'typebox';
import { db } from '../db.js';
import { kbRetrieve, learnerScope } from '../kb/index.js';
import { getLessonContext } from '../prep.js';
import { learnerContext as buildLearnerMemory } from '../learner/memory.js';

export const TEACHING_TOOL_REGISTRY = {
  kb_search: { level: 'read', label: '查知识库' },
  read_textbook_page: { level: 'read', label: '读教材页' },
  get_learner_context: { level: 'read', label: '看学习者状态' },
};

export const TEACHING_TOOL_NAMES = Object.keys(TEACHING_TOOL_REGISTRY);

/** 只接受注册表里的工具；input 可以是数组或 { allowedTools }。 */
export function resolveTeachingTools(input) {
  const requested = Array.isArray(input)
    ? input
    : (input && Array.isArray(input.allowedTools) ? input.allowedTools : TEACHING_TOOL_NAMES);
  const names = [...new Set(requested.map((item) => String(item || '').trim()))];
  return names.filter((name) => Boolean(TEACHING_TOOL_REGISTRY[name]));
}

function toolOk(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }], details: {} };
}

function toolFail(reason) {
  return { content: [{ type: 'text', text: JSON.stringify({ error: String(reason || '工具失败') }) }], details: {} };
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function learnerContext(learner) {
  const progress = db.prepare(
    `SELECT p.updated_at, l.title, t.subject
       FROM progress p JOIN lessons l ON l.id=p.lesson_id JOIN textbooks t ON t.id=l.textbook_id
      WHERE p.learner_id=? ORDER BY p.updated_at DESC LIMIT 6`,
  ).all(learner.id);
  const mistakes = db.prepare(
    `SELECT q.tag, COUNT(*) AS c FROM attempts a JOIN questions q ON q.id=a.question_id
      WHERE a.learner_id=? AND a.correct=0 GROUP BY q.tag ORDER BY c DESC LIMIT 6`,
  ).all(learner.id);
  const recentWrong = db.prepare(
    `SELECT q.stem, q.tag, a.created_at FROM attempts a JOIN questions q ON q.id=a.question_id
      WHERE a.learner_id=? AND a.correct=0 ORDER BY a.created_at DESC LIMIT 5`,
  ).all(learner.id);
  const recentQa = db.prepare(
    'SELECT subject, question, created_at FROM qa WHERE learner_id=? ORDER BY created_at DESC LIMIT 3',
  ).all(learner.id);
  const practice = db.prepare(
    'SELECT COUNT(*) AS total, COALESCE(SUM(correct),0) AS right FROM attempts WHERE learner_id=?',
  ).get(learner.id);
  return {
    learner: {
      name: learner.name,
      grade: learner.grade,
      term: learner.term,
      edition: learner.edition,
      aiProfile: learner.ai_profile || '',
    },
    progress: progress.map((row) => ({ subject: row.subject, lesson: row.title, at: row.updated_at })),
    mistakes: mistakes.map((row) => ({ tag: row.tag, count: Number(row.c) || 0 })),
    recentWrong: recentWrong.map((row) => ({ stem: String(row.stem || '').slice(0, 200), tag: row.tag })),
    recentQa: recentQa.map((row) => ({ subject: row.subject, question: String(row.question || '').slice(0, 200) })),
    practice: {
      total: Number(practice?.total) || 0,
      correct: Number(practice?.right) || 0,
      accuracy: Number(practice?.total) ? Math.round((Number(practice.right) / Number(practice.total)) * 100) : null,
    },
  };
}

export function buildTeachingTools(pi, {
  learner, lessonId = '', tenantId = 'default', allowedTools = TEACHING_TOOL_NAMES,
} = {}) {
  if (!learner?.id) throw new Error('learner_required');
  const allowed = resolveTeachingTools(allowedTools);
  const baseFilters = {
    grade: learner.grade || '',
    term: learner.term || '',
    edition: learner.edition || '',
  };

  const kbSearch = pi.defineTool({
    name: 'kb_search',
    label: '查知识库',
    description: '按问题检索已发布的教材页、课标与专项材料；返回可引用的页码/出处',
    parameters: Type.Object({
      query: Type.String({ description: '检索词或学生问题' }),
      subject: Type.Optional(Type.String({ description: '学科，如数学、语文' })),
    }),
    execute: async (_id, p) => {
      try {
        const out = kbRetrieve(p.query, { ...baseFilters, subject: p.subject || '', tenantId }, {
          scope: learnerScope(learner),
          usedIn: 'teaching.tool', limit: 6, budgetChars: 2200,
        });
        return toolOk({ context: out.context, citations: out.citations });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const readPage = pi.defineTool({
    name: 'read_textbook_page',
    label: '读教材页',
    description: '读取当前课时或指定页码的教材原文；用于核对引用和讲解依据',
    parameters: Type.Object({
      lessonId: Type.Optional(Type.String({ description: '课时 id；不传则用当前课时' })),
      page: Type.Optional(Type.String({ description: '页码，如 P6；不传返回整课页' })),
    }),
    execute: async (_id, p) => {
      try {
        const targetLesson = p.lessonId || lessonId;
        if (targetLesson) {
          const ctx = getLessonContext(learner.id, targetLesson);
          if (!ctx) return toolFail('找不到这个课时');
          if (p.page) {
            const text = ctx.pages[p.page];
            return text ? toolOk({ page: p.page, text }) : toolFail(`课时里没有页 ${p.page}`);
          }
          return toolOk({
            lesson: ctx.lesson.title,
            pages: Object.entries(ctx.pages).map(([page, text]) => ({ page, text })),
          });
        }
        const books = db.prepare(
          `SELECT id,title,subject,pages FROM textbooks
            WHERE tenant_id=? AND grade=? AND archived=0 AND (term=? OR term='全')
            ORDER BY CASE WHEN edition=? THEN 0 ELSE 1 END, imported_at DESC LIMIT 1`,
        ).all(tenantId, learner.grade, learner.term || '', learner.edition || '');
        const book = books[0];
        if (!book) return toolFail('还没有可用的教材');
        const pages = parseJson(book.pages, {});
        if (p.page) {
          const text = pages[p.page];
          return text ? toolOk({ page: p.page, book: book.title, text }) : toolFail(`教材里没有页 ${p.page}`);
        }
        return toolOk({
          book: book.title,
          pages: Object.entries(pages).slice(0, 20).map(([page, text]) => ({ page, text: String(text).slice(0, 1200) })),
        });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  const learnerCtx = pi.defineTool({
    name: 'get_learner_context',
    label: '看学习者状态',
    description: '读取这个孩子的年级、近期进度、易错点与最近提问；用于判断卡点',
    parameters: Type.Object({}),
    execute: async () => {
      try {
        const memory = buildLearnerMemory(learner, { type: 'teaching' });
        return toolOk({
          ...learnerContext(learner),
          facts: memory.facts,
          weakSkills: memory.weakSkills,
          skills: memory.skills.slice(0, 8),
          evidence: memory.evidence.slice(0, 6),
        });
      } catch (e) {
        return toolFail(e.message);
      }
    },
  });

  return [
    ['kb_search', kbSearch],
    ['read_textbook_page', readPage],
    ['get_learner_context', learnerCtx],
  ].filter(([name]) => allowed.includes(name)).map(([, tool]) => tool);
}
