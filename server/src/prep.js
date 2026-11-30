import { db, nowIso, logEvent } from './db.js';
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

/** 按年级/学期/版本取课时上下文；不读取任何孩子档案或错题。 */
export function getLessonContextByGrade(grade, term, edition, lessonId) {
  const lesson = db.prepare(
    `SELECT l.*, t.title AS book_title, t.version, t.subject AS book_subject, t.pages,
            t.grade, t.term AS term, t.edition
       FROM lessons l JOIN textbooks t ON t.id = l.textbook_id WHERE l.id = ?`,
  ).get(lessonId);
  if (!lesson) return null;
  if (lesson.grade !== grade) return null;
  if (lesson.term !== '全' && lesson.term !== term) return null;
  if (lesson.edition !== editionFor(lesson.book_subject, edition)) return null;
  const standards = db.prepare('SELECT ref, quote FROM standards').all();
  return {
    lesson,
    learner: { grade, term, edition },
    pages: pagesInRange(
      typeof lesson.pages === 'string' ? JSON.parse(lesson.pages || '{}') : lesson.pages,
      lesson.page_from, lesson.page_to,
    ),
    standards,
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

function templateCard(ctx) {
  const { lesson, learner, pages, standards } = ctx;
  const pageKeys = Object.keys(pages);
  const firstPage = pageKeys[0] || lesson.page_from;
  const secondPage = pageKeys[pageKeys.length - 1] || firstPage;
  const quote1 = firstNameSentence(pages[firstPage]) || '教材本课原文';
  const quote2 = firstNameSentence(pages[secondPage]) || quote1;
  const std = standardFor(standards, lesson, learner);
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
      grade: learner?.grade || '',
      subject: lesson.book_subject || (lesson.book_title?.includes('数学') ? '数学' : '语文'),
      textbook: lesson.book_title,
      lesson: lesson.title,
      pages: `${lesson.page_from}-${lesson.page_to}`,
    },
    objective: `学完这节课,学生能用自己的话说清「${lesson.title}」的主要内容,并完成课本上的对应练习。`,
    goals: {
      knowledge: `认识「${lesson.title}」的主要内容,知道它在本单元中的位置。`,
      ability: `能借助课本 ${lesson.page_from}-${lesson.page_to} 的例子完成同类任务,并说清自己的依据。`,
      literacy: '愿意表达自己的理解,在朗读、复述与练习中形成稳定的学习习惯。',
    },
    key_point: `「${lesson.title}」的主要内容与关键线索。`,
    difficulty: '学生容易只记结论、说不清依据;需要让学生把想法讲出来。',
    flow: [
      { stage: '情境导入', minutes: 5, how: `读 ${lesson.page_from} 的课文或例子,先让学生猜一猜内容,再说理由。` },
      { stage: '追问引导', minutes: 10, how: '先问「这让你想到什么?和学过的有什么联系」,再一步步靠近本课重点。' },
      { stage: '变式练习', minutes: 8, how: `做课本 ${lesson.page_to} 的练习,重点看学生在哪一步停住。` },
      { stage: '复述小结', minutes: 5, how: '让学生用自己的话讲一遍:你是怎么想的?依据是什么?' },
    ],
    tone_rules: [
      '学生答错时先问「你是怎么想的」,不要直接给正确答案。',
      '不要先给结论,让学生在例子和练习里自己发现规律。',
    ],
    mistakes: ['只记结论、说不出依据。', '把本课的方法套到不适用的情境上。'],
    parent_selfcheck: [
      `你先读一遍 ${lesson.page_from}-${lesson.page_to},确认自己能讲清每个环节。`,
      '准备纸笔,让学生边说边写。',
    ],
    citations,
    total_minutes: 28,
    _generated_by: 'template',
  };
}

const SYSTEM_PROMPT = `你是易启学的备课教师,按年级、学期、教材版本为一节教材课准备通用备课卡。
硬性规则:
1. 只用给定材料,不要补充材料里没有的页码、知识点或课标表述。
2. citations[].quote 必须从对应材料原文逐字复制(不少于 8 个字),教材引用带 page,课标引用带 ref。
3. 不确定就写「待核对」,不要编。
4. 不假设任何具体学生的姓名、错题或个人情况;备课卡面向该年级该课时的通用教学。
5. 任何环节都不直接给作业题或小测的最终答案;写清先问什么、再给什么。
6. 只输出 JSON,不要 markdown 代码块。字段:meta, objective, goals{knowledge,ability,literacy}, key_point, difficulty, flow[{stage,minutes,how}], tone_rules[], mistakes[], parent_selfcheck[], citations[], total_minutes。total_minutes 等于 flow 各段之和。`;

function buildUserPrompt(ctx) {
  const { lesson, pages, standards, learner } = ctx;
  const lines = [
    `年级:${learner?.grade || ''} 学期:${learner?.term || ''} 版本:${lesson.edition} 学科:${lesson.book_subject} 课时:${lesson.title}(${lesson.page_from}-${lesson.page_to})`,
    '## 教材页原文(引用只能来自这里)',
  ];
  for (const [p, text] of Object.entries(pages)) lines.push(`<<<${p}>>>\n${text}\n<<<END ${p}>>>`);
  lines.push('## 课标条目(引用只能来自这里)');
  for (const s of standards) lines.push(`<<<${s.ref}>>>\n${s.quote}\n<<<END>>>`);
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
async function generateFromContext(ctx, { lessonId, legacyLearnerId = null }) {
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
          learnerId: legacyLearnerId || null,
          learnerName: '',
          lessonId,
          meta: { grade: ctx.learner?.grade || '', subject: ctx.lesson.book_subject, lesson: ctx.lesson.title },
        },
      });
      card = extractJson(raw);
      generatedBy = 'llm';
    } catch (e) {
      warning = e.message || '模型生成失败';
      console.warn(`[prep] 模型生成失败，回退本地模板: ${warning}`);
      card = templateCard(ctx);
      generatedBy = 'template';
    }
  } else {
    card = templateCard(ctx);
  }

  card.meta = {
    ...(card.meta || {}),
    grade: ctx.learner?.grade || '',
    term: ctx.learner?.term || '',
    edition: ctx.lesson.edition || '',
    textbook: ctx.lesson.book_title,
    lesson: ctx.lesson.title,
    pages: `${ctx.lesson.page_from}-${ctx.lesson.page_to}`,
  };
  delete card.meta.learner_id;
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
    `INSERT INTO lesson_prep_cards(lesson_id,card,status,citations,note,generated_by,generated_at)
     VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(lesson_id) DO UPDATE SET
       card=excluded.card, status=excluded.status, citations=excluded.citations,
       generated_by=excluded.generated_by, generated_at=excluded.generated_at`,
  ).run(
    lessonId, JSON.stringify(dbCard),
    validation.ok ? 'verified' : 'draft',
    JSON.stringify(validation.verified.concat(validation.unverified)),
    '', generatedBy, card.generated_at,
  );

  logEvent({
    learnerId: legacyLearnerId || null, actor: 'parent', type: 'prep.generate',
    payload: {
      lessonId,
      grade: ctx.learner?.grade || '',
      term: ctx.learner?.term || '',
      edition: ctx.lesson.edition || '',
      generatedBy, warning,
      verified: validation.verified.length, unverified: validation.unverified.length,
    },
  });

  return { card: dbCard, validation, generatedBy, warning };
}

/** 兼容旧入口：按某个孩子的年级/学期/版本定位课时，但卡片写入共享备课库。 */
export async function generatePrep(learnerId, lessonId) {
  const ctx = getLessonContext(learnerId, lessonId);
  if (!ctx) return null;
  return generateFromContext(ctx, { lessonId, legacyLearnerId: learnerId });
}

/** 按年级、学期、版本生成备课卡。 */
export async function generatePrepByGrade({ grade, term, edition, lessonId }) {
  const ctx = getLessonContextByGrade(grade, term, edition, lessonId);
  if (!ctx) return null;
  return generateFromContext(ctx, { lessonId });
}

export function listPrepLessonsByGrade(grade, term, edition, subject = '') {
  if (!grade || !term) return [];
  const rows = db.prepare(
    `SELECT l.*, t.subject, t.title AS book_title, t.version, t.term AS book_term, t.edition,
            p.status AS card_status, p.generated_by, p.generated_at
       FROM lessons l
       JOIN textbooks t ON t.id = l.textbook_id
       LEFT JOIN lesson_prep_cards p ON p.lesson_id = l.id
      WHERE t.grade = ? AND (t.term = ? OR t.term = '全') ${subject ? 'AND t.subject = ?' : ''}
      ORDER BY t.subject, l.seq`,
  ).all(...(subject ? [grade, term, subject] : [grade, term]));
  return rows
    .filter((r) => r.edition === editionFor(r.subject, edition))
    .map((r) => ({
      id: r.id, unit: r.unit, no: r.no, title: r.title,
      pageFrom: r.page_from, pageTo: r.page_to,
      subject: r.subject, book: r.book_title, version: r.version,
      term: r.book_term,
      status: r.card_status || 'none',
      generatedBy: r.generated_by || null,
      generatedAt: r.generated_at || null,
    }));
}

/** 兼容旧入口：按孩子的年级/学期/版本列出课时，状态来自共享备课库。 */
export function listPrepLessons(learnerId, subject) {
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  if (!learner) return [];
  return listPrepLessonsByGrade(learner.grade, learner.term, learner.edition, subject);
}

export function getPrepCard(lessonId) {
  const row = db.prepare('SELECT * FROM lesson_prep_cards WHERE lesson_id = ?').get(lessonId);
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

export function savePrepNote(lessonId, note) {
  const row = db.prepare('SELECT 1 FROM lesson_prep_cards WHERE lesson_id=?').get(lessonId);
  if (!row) return false;
  db.prepare('UPDATE lesson_prep_cards SET note = ? WHERE lesson_id = ?').run(note || '', lessonId);
  logEvent({ actor: 'parent', type: 'prep.note', payload: { lessonId } });
  return true;
}

export { templateCard };
