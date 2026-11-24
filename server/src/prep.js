import { db, nowIso, uid, logEvent } from './db.js';
import { chat, modelStatus } from './llm.js';
import { validateCard } from './citations.js';
import { editionFor, textbookVisibleTo } from './subjects.js';

function pageNum(p) {
  const m = String(p || '').match(/\d+/);
  return m ? Number(m[0]) : NaN;
}

export function pagesInRange(pages, from, to) {
  const a = pageNum(from);
  const b = pageNum(to);
  const out = {};
  for (const [key, text] of Object.entries(pages || {})) {
    const n = pageNum(key);
    if (!Number.isNaN(n) && n >= a && n <= b) out[key] = text;
  }
  return out;
}

export function getLessonContext(learnerId, lessonId) {
  const lesson = db.prepare(
    `SELECT l.*, t.title AS book_title, t.version, t.subject AS book_subject, t.pages,
            t.grade, t.term AS term, t.edition
       FROM lessons l JOIN textbooks t ON t.id = l.textbook_id WHERE l.id = ?`,
  ).get(lessonId);
  if (!lesson) return null;

  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  if (!learner) return null;
  const vis = { grade: lesson.grade, term: lesson.term, subject: lesson.book_subject, edition: lesson.edition };
  if (!textbookVisibleTo(vis, learner)) return null;
  const standards = db.prepare('SELECT ref, quote FROM standards').all();

  const mistakes = db.prepare(
    `SELECT q.tag FROM attempts a JOIN questions q ON q.id = a.question_id
      WHERE a.learner_id = ? AND a.correct = 0 ORDER BY a.created_at DESC LIMIT 5`,
  ).all(learnerId).map((r) => r.tag);

  return {
    lesson,
    learner,
    pages: pagesInRange(typeof lesson.pages === 'string' ? JSON.parse(lesson.pages || '{}') : lesson.pages, lesson.page_from, lesson.page_to),
    standards,
    student: { recent_mistakes: [...new Set(mistakes)] },
  };
}

function firstNameSentence(text) {
  return String(text || '').split(/[。!?]/)[0].trim();
}

/** 只引用同学段、同学科的课标;匹配不到就不硬套。 */
function standardFor(standards, lesson, learner) {
  const grade = learner?.grade || '';
  const stage = ['一年级', '二年级'].includes(grade) ? '第一学段'
    : ['三年级', '四年级'].includes(grade) ? '第二学段'
      : ['五年级', '六年级'].includes(grade) ? '第三学段'
        : ['初一', '初二', '初三'].includes(grade) ? '第四学段' : '';
  if (!stage) return null;
  const subject = lesson.book_subject || '';
  const families = subject === '语文'
    ? ['识字与写字', '阅读与鉴赏', '表达与交流', '梳理与探究']
    : subject === '数学'
      ? ['数与代数', '图形与几何', '统计与概率', '综合与实践']
      : [];
  if (!families.length) return null;
  return standards.find((s) => s.ref.includes(stage) && families.some((f) => s.ref.includes(f))) || null;
}

function templateCard(ctx, learnerId) {
  const { lesson, learner, pages, standards, student } = ctx;
  const pageKeys = Object.keys(pages);
  const firstPage = pageKeys[0] || lesson.page_from;
  const secondPage = pageKeys[pageKeys.length - 1] || firstPage;
  const quote1 = firstNameSentence(pages[firstPage]) || '教材本课原文';
  const quote2 = firstNameSentence(pages[secondPage]) || quote1;
  const std = standardFor(standards, lesson, learner);
  const mistakes = student.recent_mistakes.slice(0, 2);
  const citations = [
    { kind: 'textbook', page: firstPage, quote: quote1 },
    ...(secondPage !== firstPage ? [{ kind: 'textbook', page: secondPage, quote: quote2 }] : []),
    ...(std ? [{ kind: 'standard', ref: std.ref, quote: std.quote }] : []),
  ];
  if (citations.length < 2) {
    citations.push({ kind: 'textbook', page: secondPage, quote: quote2 || quote1 });
  }

  return {
    meta: {
      learner_id: learnerId,
      grade: learner?.grade || '',
      subject: lesson.book_subject || (lesson.book_title?.includes('数学') ? '数学' : '语文'),
      textbook: lesson.book_title,
      lesson: lesson.title,
      pages: `${lesson.page_from}-${lesson.page_to}`,
    },
    objective: `学完这节课,孩子能用自己的话说清「${lesson.title}」的主要内容,并完成课本上的对应练习。`,
    goals: {
      knowledge: `认识「${lesson.title}」的主要内容,知道它在本单元中的位置。`,
      ability: `能借助课本 ${lesson.page_from}-${lesson.page_to} 的例子完成同类任务,并说清自己的依据。`,
      literacy: '愿意表达自己的理解,在朗读、复述与练习中形成稳定的学习习惯。',
    },
    key_point: `「${lesson.title}」的主要内容与关键线索。`,
    difficulty: '孩子容易只记结论、说不清依据;需要让他把想法讲出来。',
    flow: [
      { stage: '情境导入', minutes: 5, how: `读 ${lesson.page_from} 的课文或例子,先让孩子猜一猜内容,再说理由。` },
      { stage: '追问引导', minutes: 10, how: '先问「这让你想到什么?和学过的有什么联系」,再一步步靠近本课重点。' },
      { stage: '变式练习', minutes: 8, how: `做课本 ${lesson.page_to} 的练习,重点看孩子在哪一步停住。` },
      { stage: '复述小结', minutes: 5, how: '让孩子用自己的话讲一遍:你是怎么想的?依据是什么?' },
    ],
    tone_rules: [
      '孩子答错时先问「你是怎么想的」,不要直接给正确答案。',
      '不要先给结论,让他在例子和练习里自己发现规律。',
    ],
    mistakes: ['只记结论、说不出依据。', '把本课的方法套到不适用的情境上。'],
    parent_selfcheck: [
      `你先读一遍 ${lesson.page_from}-${lesson.page_to},确认自己能讲清每个环节。`,
      '准备纸笔,让孩子边说边写。',
    ],
    personalized: {
      likely_block: mistakes.length
        ? `最近在「${mistakes[0]}」上出过错,这节课要留意同一类步骤。`
        : `还没有「${lesson.title}」相关错题;先按课本例题的节奏走,观察他在哪一步停住。`,
      review_back: mistakes.length ? mistakes.map((t) => `回扣「${t}」:先让他自己发现上次错在哪。`) : ['课前用 1 分钟复习上一课的关键内容。'],
    },
    citations,
    total_minutes: 28,
    _generated_by: 'template',
  };
}

const SYSTEM_PROMPT = `你是 DeepTutor 的备课教师,为一位具体的学生准备一节课。
硬性规则:
1. 只用给定材料,不要补充材料里没有的页码、知识点或课标表述。
2. citations[].quote 必须从对应材料原文逐字复制(不少于 8 个字),教材引用带 page,课标引用带 ref。
3. 不确定就写「待核对」,不要编。
4. personalized 必须写出这个学生具体的卡点或错题,不许写空话。
5. 任何环节都不直接给作业题或小测的最终答案;写清先问什么、再给什么。
6. 只输出 JSON,不要 markdown 代码块。字段:meta, objective, goals{knowledge,ability,literacy}, key_point, difficulty, flow[{stage,minutes,how}], tone_rules[], mistakes[], parent_selfcheck[], personalized{likely_block,review_back[]}, citations[], total_minutes。total_minutes 等于 flow 各段之和。`;

function buildUserPrompt(ctx) {
  const { lesson, pages, standards, student, learner } = ctx;
  const lines = [
    `年级:${learner?.grade || ''} 学科:${lesson.book_title} 课时:${lesson.title}(${lesson.page_from}-${lesson.page_to})`,
    '## 教材页原文(引用只能来自这里)',
  ];
  for (const [p, text] of Object.entries(pages)) lines.push(`<<<${p}>>>\n${text}\n<<<END ${p}>>>`);
  lines.push('## 课标条目(引用只能来自这里)');
  for (const s of standards) lines.push(`<<<${s.ref}>>>\n${s.quote}\n<<<END>>>`);
  lines.push('## 学生状态');
  lines.push(`最近错题:${JSON.stringify(student.recent_mistakes)}`);
  lines.push('请按系统提示的 JSON 结构输出。');
  return lines.join('\n');
}

function extractJson(text) {
  const t = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('模型没有返回 JSON');
  return JSON.parse(t.slice(a, b + 1));
}

/**
 * 生成备课卡。配置了模型则走模型,否则用本地模板(会明确标注 generated_by)。
 * 返回 { card, validation, generatedBy }
 */
export async function generatePrep(learnerId, lessonId) {
  const ctx = getLessonContext(learnerId, lessonId);
  if (!ctx) return null;
  const status = modelStatus();
  let card;
  let generatedBy = 'template';
  let warning = '';

  if (status.usable) {
    try {
      const raw = await chat({
        system: SYSTEM_PROMPT,
        user: buildUserPrompt(ctx),
        timeoutMs: 180000,
        trace: {
          feature: 'prep',
          learnerId,
          learnerName: ctx.learner?.name || '',
          lessonId,
          meta: { subject: ctx.lesson.book_subject, lesson: ctx.lesson.title },
        },
      });
      card = extractJson(raw);
      generatedBy = 'llm';
    } catch (e) {
      warning = e.message || '模型生成失败';
      console.warn(`[prep] 模型生成失败，回退本地模板: ${warning}`);
      card = templateCard(ctx, learnerId);
      generatedBy = 'template';
    }
  } else {
    card = templateCard(ctx, learnerId);
  }

  card.meta = {
    ...(card.meta || {}),
    learner_id: learnerId,
    grade: ctx.learner?.grade || '',
    textbook: ctx.lesson.book_title,
    lesson: ctx.lesson.title,
    pages: `${ctx.lesson.page_from}-${ctx.lesson.page_to}`,
  };
  // 模型有时漏写 kind;按 page/ref 自动补全,否则引用校验会把整张卡判成结构错误
  if (Array.isArray(card.citations)) {
    card.citations = card.citations.map((c) => ({
      ...c,
      kind: c.kind || (c.page ? 'textbook' : c.ref ? 'standard' : ''),
    }));
  }
  card.generated_at = nowIso();
  card.generated_by = generatedBy;

  const validation = validateCard(card, ctx);
  const dbCard = { ...card };
  delete dbCard._generated_by;
  db.prepare(
    `INSERT INTO prep_cards(learner_id,lesson_id,card,status,citations,note,generated_by,generated_at)
     VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(learner_id,lesson_id) DO UPDATE SET
       card=excluded.card, status=excluded.status, citations=excluded.citations,
       generated_by=excluded.generated_by, generated_at=excluded.generated_at`,
  ).run(
    learnerId, lessonId, JSON.stringify(dbCard),
    validation.ok ? 'verified' : 'draft',
    JSON.stringify(validation.verified.concat(validation.unverified)),
    '', generatedBy, card.generated_at,
  );

  logEvent({
    learnerId, actor: 'parent', type: 'prep.generate',
    payload: {
      lessonId, generatedBy, warning,
      verified: validation.verified.length, unverified: validation.unverified.length,
    },
  });

  return { card: dbCard, validation, generatedBy, warning };
}

export function listPrepLessons(learnerId, subject) {
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  if (!learner) return [];
  const rows = db.prepare(
    `SELECT l.*, t.subject, t.title AS book_title, t.version, t.term AS book_term, t.edition,
            p.status AS card_status, p.generated_by, p.generated_at
       FROM lessons l
       JOIN textbooks t ON t.id = l.textbook_id
       LEFT JOIN prep_cards p ON p.lesson_id = l.id AND p.learner_id = ?
      WHERE t.grade = ? AND (t.term = ? OR t.term = '全') ${subject ? 'AND t.subject = ?' : ''}
      ORDER BY t.subject, l.seq`,
  ).all(...(subject ? [learnerId, learner.grade, learner.term, subject] : [learnerId, learner.grade, learner.term]));
  const filtered = rows.filter((r) => r.edition === editionFor(r.subject, learner.edition));
  return filtered.map((r) => ({
    id: r.id, unit: r.unit, no: r.no, title: r.title,
    pageFrom: r.page_from, pageTo: r.page_to,
    subject: r.subject, book: r.book_title, version: r.version,
    status: r.card_status || 'none',
    generatedBy: r.generated_by || null,
    generatedAt: r.generated_at || null,
  }));
}

export function getPrepCard(learnerId, lessonId) {
  const row = db.prepare('SELECT * FROM prep_cards WHERE learner_id = ? AND lesson_id = ?').get(learnerId, lessonId);
  if (!row) return null;
  return {
    card: JSON.parse(row.card),
    status: row.status,
    citations: JSON.parse(row.citations),
    note: row.note,
    generatedBy: row.generated_by,
    generatedAt: row.generated_at,
  };
}

export function savePrepNote(learnerId, lessonId, note) {
  const row = db.prepare('SELECT 1 FROM prep_cards WHERE learner_id=? AND lesson_id=?').get(learnerId, lessonId);
  if (!row) return false;
  db.prepare('UPDATE prep_cards SET note = ? WHERE learner_id = ? AND lesson_id = ?').run(note || '', learnerId, lessonId);
  logEvent({ learnerId, actor: 'parent', type: 'prep.note', payload: { lessonId } });
  return true;
}

export { templateCard };
