import { db, nowIso, logEvent } from './db.js';
import { chat, modelStatus } from './llm.js';
import { validateCard } from './citations.js';
import { editionFor, gradeOf, textbookVisibleTo } from './subjects.js';
import { kbRetrieve, learnerScope, retrieveCards } from './kb/index.js';
import { learnerContext } from './learner/memory.js';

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

export function getLessonContext(learnerId, lessonId, { grade = '', term = '' } = {}) {
  const lesson = db.prepare(
    `SELECT l.*, t.title AS book_title, t.version, t.subject AS book_subject, t.pages,
            t.grade, t.term AS term, t.edition
       FROM lessons l JOIN textbooks t ON t.id = l.textbook_id WHERE l.id = ?`,
  ).get(lessonId);
  if (!lesson) return null;

  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  if (!learner) return null;
  const scoped = { ...learner, grade: grade || learner.grade, term: term || learner.term };
  const vis = { grade: lesson.grade, term: lesson.term, subject: lesson.book_subject, edition: lesson.edition };
  if (!textbookVisibleTo(vis, scoped)) return null;
  const standards = db.prepare('SELECT ref, quote FROM standards').all();

  const mistakes = db.prepare(
    `SELECT q.tag FROM attempts a JOIN questions q ON q.id = a.question_id
      WHERE a.learner_id = ? AND a.correct = 0 ORDER BY a.created_at DESC LIMIT 5`,
  ).all(learnerId).map((r) => r.tag);

  return {
    lesson,
    learner: scoped,
    pages: pagesInRange(typeof lesson.pages === 'string' ? JSON.parse(lesson.pages || '{}') : lesson.pages, lesson.page_from, lesson.page_to),
    standards,
    student: { recent_mistakes: [...new Set(mistakes)] },
    memory: (() => {
      try { return learnerContext(learner, { type: 'prep' }); } catch { return null; }
    })(),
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

const SYSTEM_PROMPT = `你是易生花的备课教师,按年级、学期、教材版本为一节教材课准备通用备课卡。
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
  if (ctx.cards?.context) {
    lines.push('## 已审核知识卡(可作为讲解组织参考，仍须用教材原文回查)');
    lines.push(ctx.cards.context);
  }
  if (ctx.baselineCard) {
    const base = ctx.baselineCard;
    lines.push('## 本课通用备课底稿（可复用组织方式，但必须按这个孩子的记忆、薄弱点与进度调整；不要照抄）');
    if (base.objective) lines.push(`目标:${String(base.objective).slice(0, 300)}`);
    if (base.key_point) lines.push(`重点:${String(base.key_point).slice(0, 300)}`);
    if (base.difficulty) lines.push(`难点:${String(base.difficulty).slice(0, 300)}`);
    const flow = (base.flow || []).slice(0, 8).map((step) => `${step.stage || ''}(${step.minutes || 0}分钟):${String(step.how || '').slice(0, 200)}`).join('；');
    if (flow) lines.push(`流程:${flow}`);
    const mistakes = (base.mistakes || []).slice(0, 6).map((item) => String(item).slice(0, 120)).join('；');
    if (mistakes) lines.push(`常见误区:${mistakes}`);
    lines.push('底稿只作为组织参考；引用仍必须来自上面的教材页/课标原文，不确定就写「待核对」。');
  }
  if (ctx.memory) {
    const facts = (ctx.memory.facts || []).map((f) => f.value).filter(Boolean);
    const weak = (ctx.memory.weakSkills || [])
      .map((s) => `${s.skill}(${Math.round((Number(s.mastery) || 0) * 100)}%)`);
    lines.push('## 这个孩子的学习记忆(只在个性化备课时使用)');
    if (facts.length) lines.push(`已确认偏好:${facts.join('；')}`);
    if (weak.length) lines.push(`近期薄弱点:${weak.join('、')}`);
    if (!facts.length && !weak.length) lines.push('暂无已确认记忆，按年级通用节奏准备。');
  }
  lines.push('请按系统提示的 JSON 结构输出。');
  return lines.join('\n');
}

function extractJson(text) {
  const t = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('模型没有返回 JSON');
  const body = t.slice(a, b + 1);
  try {
    return JSON.parse(body);
  } catch {
    // 常见小问题：对象/数组末尾多一个逗号。修一次再试，避免整张卡浪费。
    return JSON.parse(body.replace(/,\s*([}\]])/g, '$1'));
  }
}

/* ---------- 孩子端「本课学习建议」 ---------- */

const GUIDE_SYSTEM_PROMPT = `你是易生花的学习教练,把一节课教材和家长备课卡整理成孩子看得懂、能照着做的学习建议。
读者是学生本人,不是家长。硬性规则:
1. 用孩子听得懂的口语短句;出现术语要当场用一句话解释。低年级尽量不用术语。
2. 只讲本课教材里出现的内容,不补充课外知识,不编页码,不直接给课本练习的答案。
3. 按科学的学习顺序组织:预习(激活旧知、先猜后看) → 学习(图文对应、边读边想、自我解释) → 复习(合书回忆、提取练习、间隔复习、变式应用)。
4. keyPoints 给 3-5 个,每个说清「是什么、怎么用」;小学低年级给 2-4 个。
5. 每个阶段 2-4 步,每步一句话,孩子能直接照着做。
6. selfCheck 用「我能……」句式,3-4 条。
7. 语气温和、具体,不空喊「认真听讲」「好好学习」。
8. 字符串内部不要出现英文双引号;需要引用时用中文引号「」或“”。
9. 只输出 JSON,不要 markdown 代码块。字段:headline, summary, keyPoints[{name,explain,use}], preview{goal,steps[]}, learn{goal,steps[]}, review{goal,steps[]}, selfCheck[], encouragement。`;

function guideText(value, max = 800) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function guideSteps(value, max = 6) {
  return (Array.isArray(value) ? value : [])
    .map((item) => guideText(item, 300))
    .filter(Boolean)
    .slice(0, max);
}

/** 备课卡面向家长/教师，转成孩子能直接读的第二人称。 */
function kidFacing(value) {
  return guideText(value, 800)
    .replace(/^学完(这节)?课[，,、]?\s*/, '')
    .replace(/^学生能/, '你要能')
    .replace(/^学生/, '你');
}

function lessonRange(lesson) {
  const from = guideText(lesson?.page_from || lesson?.pageFrom, 20);
  const to = guideText(lesson?.page_to || lesson?.pageTo, 20);
  return { from, to: to && to !== from ? to : '' };
}

function stageBlock(key, label, goal, steps) {
  return { key, label, goal: guideText(goal, 260), steps: guideSteps(steps, 5) };
}

/** 没有备课卡时的通用自学路径：不编知识点，只给可执行的学习方法。 */
function starterGuide(lesson) {
  const { from, to } = lessonRange(lesson);
  const pages = `${from}${to ? `–${to}` : ''}`;
  return {
    available: false,
    headline: `先自己认识《${lesson?.title || '这一课'}》`,
    summary: `这一课在课本 ${pages}。先看图猜一猜，再出声读一遍，最后合上书自己讲一遍。`,
    keyPoints: [],
    stages: [
      stageBlock('preview', '预习', '先猜一猜这节课讲什么，带着问题去读。', [
        `看 ${pages} 的标题、插图和加粗的字，猜一猜这一课讲什么。`,
        '出声读一遍，把不认识的字词圈出来。',
        '想一想：这一课和上一课有什么联系？',
      ]),
      stageBlock('learn', '学习', '边读边想，把图和文字对起来。', [
        '一边读一边用手指着课本，把图和文字对起来。',
        '遇到不懂的地方先自己猜，再把想法说给老师听。',
        '用自己的话讲一遍这一页在说什么。',
      ]),
      stageBlock('review', '复习', '合上书先回忆，再动手练。', [
        `合上课本，用自己的话讲一遍《${lesson?.title || '这一课'}》。`,
        `做课本 ${pages} 的练习，每一步都说清为什么。`,
        '明天再回想一次；想不起来的，翻回课本再看。',
      ]),
    ],
    selfCheck: [
      '我能说出这一课主要讲了什么。',
      '我能指出课本上的关键图和例子。',
      '我能讲清自己是怎么想的。',
    ],
    encouragement: '先自己想，再问老师；能用自己的话讲出来，才是真的学会。',
  };
}

/** 有备课卡但没有模型时的本地建议：从备课卡的目标、重难点和教学流程整理。 */
function guideFromCard(lesson, card) {
  const { from, to } = lessonRange(lesson);
  const pages = `${from}${to ? `–${to}` : ''}`;
  const title = lesson?.title || '这一课';
  const flow = Array.isArray(card?.flow) ? card.flow : [];
  const learnSteps = flow
    .slice(0, 4)
    .map((item) => [guideText(item?.stage, 30), guideText(item?.how, 240)].filter(Boolean).join('：'))
    .filter(Boolean);
  const keyPoints = [];
  if (card?.key_point) {
    keyPoints.push({ name: '本课重点', explain: kidFacing(card.key_point), use: '先用自己的话说一遍，再回到课本对照。' });
  }
  if (card?.goals?.knowledge) {
    keyPoints.push({ name: '要记住的内容', explain: kidFacing(card.goals.knowledge), use: '合上课本后，试着回忆并说出来。' });
  }
  if (card?.goals?.ability) {
    keyPoints.push({ name: '要会做的事', explain: kidFacing(card.goals.ability), use: `用课本 ${pages} 的例子练一遍，再换一个例子试试。` });
  }
  if (card?.difficulty) {
    keyPoints.push({ name: '容易卡住的地方', explain: kidFacing(card.difficulty), use: '卡住时停下来，先说自己的想法，再找线索。' });
  }
  const objective = kidFacing(card?.objective) || kidFacing(card?.goals?.knowledge);
  return {
    available: true,
    headline: `今天学《${title}》`,
    summary: objective ? `这一课在课本 ${pages}。${objective}` : `这一课在课本 ${pages}，先读一遍再动手。`,
    keyPoints: keyPoints.slice(0, 4),
    stages: [
      stageBlock('preview', '预习', '带着问题去看课本，先猜后看。', [
        `看 ${pages} 的标题、插图和加粗的字，猜一猜这一课讲什么。`,
        '出声读一遍，把不认识的字词圈出来。',
        '想一想：这一课和上一课有什么联系？',
      ]),
      stageBlock('learn', '学习', '边读边想，把图和文字对起来。', learnSteps.length ? learnSteps : [
        '一边读一边用手指着课本，把图和文字对起来。',
        '遇到不懂的地方先自己猜，再把想法说给老师听。',
        '用自己的话讲一遍这一页在说什么。',
      ]),
      stageBlock('review', '复习', '合上书先回忆，再动手练。', [
        `合上课本，用自己的话讲一遍《${title}》。`,
        `做课本 ${pages} 的练习，每一步都说清为什么。`,
        '明天再回想一次；想不起来的，翻回课本再看。',
      ]),
    ],
    selfCheck: [
      `我能用自己的话讲清《${title}》主要讲了什么。`,
      '我能用课本里的方法完成任务，并说出为什么这样做。',
      '遇到不懂的地方，我能先说自己的想法，再问老师。',
    ],
    encouragement: '先想再问，能用自己的话讲出来才算真的会。',
  };
}

function normalizeGuide(raw, fallback) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const stageKeys = [['preview', '预习'], ['learn', '学习'], ['review', '复习']];
  const stages = stageKeys.map(([key, label], index) => {
    const src = input[key] && typeof input[key] === 'object' ? input[key] : {};
    const fb = fallback.stages[index];
    const steps = guideSteps(src.steps, 5);
    return {
      key,
      label,
      goal: guideText(src.goal, 260) || fb.goal,
      steps: steps.length ? steps : fb.steps,
    };
  });
  const keyPoints = (Array.isArray(input.keyPoints) ? input.keyPoints : [])
    .slice(0, 6)
    .map((item) => ({
      name: guideText(item?.name, 60),
      explain: guideText(item?.explain, 400),
      use: guideText(item?.use, 300),
    }))
    .filter((item) => item.name || item.explain);
  const selfCheck = guideSteps(input.selfCheck, 8);
  return {
    available: true,
    headline: guideText(input.headline, 80) || fallback.headline,
    summary: guideText(input.summary, 800) || fallback.summary,
    keyPoints: keyPoints.length ? keyPoints : fallback.keyPoints,
    stages,
    selfCheck: selfCheck.length ? selfCheck : fallback.selfCheck,
    encouragement: guideText(input.encouragement, 200) || fallback.encouragement,
  };
}

function buildGuidePrompt(ctx, card) {
  const { lesson, pages, learner } = ctx;
  const lines = [
    `年级:${learner?.grade || ''} 学期:${learner?.term || ''} 版本:${lesson.edition} 学科:${lesson.book_subject} 课时:${lesson.title}(${lesson.page_from}-${lesson.page_to})`,
    '## 教材本课原文',
  ];
  let budget = 6000;
  for (const [p, text] of Object.entries(pages || {})) {
    const body = String(text || '').slice(0, 1500);
    if (budget <= 0) break;
    lines.push(`<<<${p}>>>\n${body.slice(0, budget)}\n<<<END ${p}>>>`);
    budget -= body.length;
  }
  const brief = { ...card };
  delete brief.citations;
  delete brief.parent_selfcheck;
  delete brief.generated_at;
  delete brief.generated_by;
  lines.push('## 家长备课卡(参考,不要照抄给家长看)');
  lines.push(JSON.stringify(brief).slice(0, 7000));
  lines.push('请按系统提示的 JSON 结构输出孩子端学习建议。');
  return lines.join('\n');
}

function saveLessonGuide(lessonId, guide, generatedBy) {
  const at = nowIso();
  const stored = { ...guide, available: true, generatedBy, generatedAt: at };
  db.prepare(
    `INSERT INTO lesson_learning_guides(lesson_id,guide,generated_by,generated_at)
     VALUES(?,?,?,?)
     ON CONFLICT(lesson_id) DO UPDATE SET
       guide=excluded.guide, generated_by=excluded.generated_by, generated_at=excluded.generated_at`,
  ).run(lessonId, JSON.stringify(stored), generatedBy, at);
  return stored;
}

async function generateLearningGuide(ctx, card, { lessonId, legacyLearnerId = null }) {
  const fallback = guideFromCard(ctx.lesson, card);
  if (!modelStatus().usable) return saveLessonGuide(lessonId, fallback, 'template');
  const user = buildGuidePrompt(ctx, card);
  const learnerName = ctx.learner?.name || '';
  const traceRefId = legacyLearnerId || `guide:${lessonId}`;
  const traceTitle = legacyLearnerId
    ? (learnerName || '孩子')
    : `学习建议 · ${ctx.lesson.book_subject || ''} · ${ctx.lesson.title || ''}`;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await chat({
        system: attempt
          ? `${GUIDE_SYSTEM_PROMPT}\n上一次输出不是合法 JSON。这次务必只输出一个合法 JSON 对象,字符串内不要出现英文双引号。`
          : GUIDE_SYSTEM_PROMPT,
        user,
        temperature: attempt ? 0.1 : 0.3,
        timeoutMs: 120000,
        trace: {
          scope: legacyLearnerId ? 'learner' : 'system',
          feature: 'prep_guide',
          learnerId: legacyLearnerId || null,
          learnerName,
          refId: traceRefId,
          refTitle: traceTitle,
          lessonId,
          meta: { grade: ctx.learner?.grade || '', subject: ctx.lesson.book_subject, lesson: ctx.lesson.title },
        },
      });
      return saveLessonGuide(lessonId, normalizeGuide(extractJson(raw), fallback), 'llm');
    } catch (e) {
      lastError = e;
      // 只有 JSON 解析问题值得重试；网络或模型错误直接回退，避免重复等待。
      if (!/JSON|Unexpected|Expected|position/i.test(e.message || '')) break;
      console.warn(`[prep] 学习建议 JSON 解析失败，重试一次: ${e.message}`);
    }
  }
  console.warn(`[prep] 学习建议生成失败，回退本地模板: ${lastError?.message || '未知错误'}`);
  return saveLessonGuide(lessonId, fallback, 'template');
}

/** 孩子端读取：优先已生成建议，其次从备课卡整理，最后给通用自学路径。 */
export function getLessonGuide(lesson) {
  if (!lesson?.id) return null;
  const row = db.prepare('SELECT * FROM lesson_learning_guides WHERE lesson_id = ?').get(lesson.id);
  if (row) {
    try {
      return {
        ...JSON.parse(row.guide),
        available: true,
        generatedBy: row.generated_by,
        generatedAt: row.generated_at,
      };
    } catch { /* fall through */ }
  }
  const cardRow = db.prepare('SELECT card, generated_at FROM lesson_prep_cards WHERE lesson_id = ?').get(lesson.id);
  if (cardRow) {
    try {
      return {
        ...guideFromCard(lesson, JSON.parse(cardRow.card)),
        generatedBy: 'prep',
        generatedAt: cardRow.generated_at,
      };
    } catch { /* fall through */ }
  }
  return { ...starterGuide(lesson), generatedBy: 'starter', generatedAt: '' };
}

/**
 * 旧数据升级：已有备课卡但还没有学习建议的课时，启动后按顺序补生成。
 * 家庭部署通常只有几十节课，顺序执行避免同时打满模型接口。
 */
export async function backfillLearningGuides({ limit = 50 } = {}) {
  const rows = db.prepare(
    `SELECT p.lesson_id, p.card, t.grade, t.term, t.edition
       FROM lesson_prep_cards p
       JOIN lessons l ON l.id = p.lesson_id
       JOIN textbooks t ON t.id = l.textbook_id
       LEFT JOIN lesson_learning_guides g ON g.lesson_id = p.lesson_id
      WHERE g.lesson_id IS NULL
      ORDER BY p.generated_at DESC
      LIMIT ?`,
  ).all(limit);
  let done = 0;
  for (const row of rows) {
    const ctx = getLessonContextByGrade(row.grade, row.term, row.edition, row.lesson_id);
    if (!ctx) continue;
    try {
      await generateLearningGuide(ctx, JSON.parse(row.card), { lessonId: row.lesson_id });
      done += 1;
    } catch (e) {
      console.warn(`[prep] 补生成学习建议失败 ${row.lesson_id}: ${e.message}`);
    }
  }
  if (done) console.log(`[prep] 已补生成学习建议 ${done} 节`);
  return done;
}

/**
 * 用 KB P0 给课时补充同主题教材页。只合并 textbook 块，且跳过已有页，
 * 这样模型可以引用补充页，validateCard 也能在合并后的 pages 里逐字回查。
 */
export function augmentPrepContext(ctx) {
  if (!ctx?.lesson) return ctx;
  const lesson = ctx.lesson;
  const filters = {
    subject: lesson.book_subject || '',
    grade: lesson.grade || ctx.learner?.grade || '',
    term: lesson.term || ctx.learner?.term || '',
    edition: lesson.edition || '',
  };
  const query = [lesson.title, lesson.unit, lesson.book_title].filter(Boolean).join(' ');
  if (!query.trim()) return ctx;
  let cards = { context: '', items: [], citations: [] };
  try {
    cards = retrieveCards(query, filters, { limit: 3, scope: learnerScope(ctx.learner) });
  } catch (e) {
    console.warn(`[kb] prep 知识卡取料失败: ${e.message}`);
  }
  try {
    const kb = kbRetrieve(query, filters, { usedIn: 'prep', limit: 6, budgetChars: 1600, scope: learnerScope(ctx.learner) });
    const pages = { ...(ctx.pages || {}) };
    let added = 0;
    for (const item of kb.items) {
      if (item.kind !== 'textbook') continue;
      const page = item.locator?.page;
      const text = String(item.text || '').trim();
      if (!page || !text || pages[page]) continue;
      pages[page] = text;
      added += 1;
    }
    return {
      ...ctx,
      pages,
      cards,
      kbSupplement: { added, citations: kb.citations },
    };
  } catch (e) {
    console.warn(`[kb] prep 补充取料失败: ${e.message}`);
    return { ...ctx, cards };
  }
}

/**
 * 生成备课卡。配置了模型则走模型,否则用本地模板(会明确标注 generated_by)。
 * 返回 { card, validation, generatedBy }
 */
async function generateFromContext(rawCtx, { lessonId, legacyLearnerId = null, persist = 'shared' } = {}) {
  const ctx = augmentPrepContext(rawCtx);
  const status = modelStatus();
  const learnerName = ctx.learner?.name || '';
  const personal = persist === 'learner' && Boolean(legacyLearnerId);
  const traceRefId = legacyLearnerId || `prep:${lessonId}`;
  const traceTitle = legacyLearnerId
    ? (learnerName || '孩子')
    : `备课 · ${ctx.lesson.book_subject || ''} · ${ctx.lesson.title || ''}`;
  let card;
  let generatedBy = 'template';
  let warning = '';

  if (status.usable) {
    try {
      const personalRules = personal
        ? `\n7. 这是给「${learnerName || '这个孩子'}」的个性化备课：可用「这个孩子的学习记忆」里的已确认偏好和薄弱点调整讲解顺序、例子与追问；不要编造记忆里没有的信息，也不要把孩子的隐私写进引用。`
        : '';
      const preschoolRules = gradeOf(ctx.learner?.grade)?.n === 0
        ? '\n8. 这是学龄前孩子：以游戏、生活体验和动手操作为主，不设计书面作业、考试、拼音默写或超前算术训练；单次活动 5-10 分钟，并提醒家长陪同。'
        : '';
      const raw = await chat({
        system: `${SYSTEM_PROMPT}${personalRules}${preschoolRules}`,
        user: buildUserPrompt(ctx),
        timeoutMs: 180000,
        trace: {
          scope: legacyLearnerId ? 'learner' : 'system',
          feature: 'prep',
          learnerId: legacyLearnerId || null,
          learnerName,
          refId: traceRefId,
          refTitle: traceTitle,
          lessonId,
          meta: {
            grade: ctx.learner?.grade || '', subject: ctx.lesson.book_subject,
            lesson: ctx.lesson.title, personalized: personal, baseline: Boolean(ctx.baselineCard),
          },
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
  if (personal) {
    db.prepare(
      `INSERT INTO learner_prep_cards(learner_id,lesson_id,card,status,citations,note,generated_by,generated_at)
       VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT(learner_id,lesson_id) DO UPDATE SET
         card=excluded.card, status=excluded.status, citations=excluded.citations,
         generated_by=excluded.generated_by, generated_at=excluded.generated_at`,
    ).run(
      legacyLearnerId, lessonId, JSON.stringify(dbCard),
      validation.ok ? 'verified' : 'draft',
      JSON.stringify(validation.verified.concat(validation.unverified)),
      '', generatedBy, card.generated_at,
    );
  } else {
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
  }

  logEvent({
    learnerId: legacyLearnerId || null, actor: 'parent', type: 'prep.generate',
    payload: {
      lessonId,
      grade: ctx.learner?.grade || '',
      term: ctx.learner?.term || '',
      edition: ctx.lesson.edition || '',
      generatedBy, warning,
      verified: validation.verified.length, unverified: validation.unverified.length,
      kbAdded: ctx.kbSupplement?.added || 0,
    },
  });

  // 备课卡生成后同步生成孩子端学习建议；个性化备课不写共享学习建议，避免串孩子。
  let guide;
  if (personal) {
    guide = { ...guideFromCard(ctx.lesson, dbCard), generatedBy, generatedAt: nowIso() };
  } else {
    try {
      guide = await generateLearningGuide(ctx, dbCard, { lessonId, legacyLearnerId });
    } catch (e) {
      console.warn('[prep] 学习建议保存失败:', e.message);
      guide = { ...guideFromCard(ctx.lesson, dbCard), generatedBy: 'template', generatedAt: nowIso() };
    }
  }

  return { card: dbCard, validation, generatedBy, warning, guide };
}

/** 兼容旧入口：按某个孩子的年级/学期/版本定位课时，写入这个孩子的个性化备课卡。 */
export async function generatePrep(learnerId, lessonId, { grade = '', term = '' } = {}) {
  const ctx = getLessonContext(learnerId, lessonId, { grade, term });
  if (!ctx) return null;
  // 通用备课不再单独提供入口，但历史共享卡作为个性化生成的底稿继续复用。
  try {
    const shared = getPrepCard(lessonId);
    if (shared?.card) ctx.baselineCard = shared.card;
  } catch { /* 历史共享卡损坏时忽略，不影响孩子专属生成 */ }
  return generateFromContext(ctx, { lessonId, legacyLearnerId: learnerId, persist: 'learner' });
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
      WHERE t.grade = ? AND t.archived=0 AND (t.term = ? OR t.term = '全') ${subject ? 'AND t.subject = ?' : ''}
      ORDER BY t.subject, l.seq`,
  ).all(...(subject ? [grade, term, subject] : [grade, term]));
  return rows
    .filter((r) => r.edition === editionFor(r.subject, edition))
    .map((r) => ({
      id: r.id, unit: r.unit, no: r.no, title: r.title,
      textbookId: r.textbook_id,
      pageFrom: r.page_from, pageTo: r.page_to,
      subject: r.subject, book: r.book_title, version: r.version,
      term: r.book_term,
      status: r.card_status || 'none',
      generatedBy: r.generated_by || null,
      generatedAt: r.generated_at || null,
    }));
}

/** 兼容旧入口：按孩子的年级/学期/版本列出课时，状态来自这个孩子的个性化备课卡。 */
export function listPrepLessons(learnerId, subject, { grade = '', term = '' } = {}) {
  const learner = db.prepare('SELECT * FROM learners WHERE id = ?').get(learnerId);
  if (!learner) return [];
  const base = listPrepLessonsByGrade(
    grade || learner.grade,
    term || learner.term,
    learner.edition,
    subject,
  );
  const own = new Map(
    db.prepare(
      'SELECT lesson_id, status, generated_by, generated_at FROM learner_prep_cards WHERE learner_id=?',
    ).all(learnerId).map((row) => [row.lesson_id, row]),
  );
  return base.map((item) => {
    const card = own.get(item.id);
    return {
      ...item,
      status: card?.status || 'none',
      generatedBy: card?.generated_by || null,
      generatedAt: card?.generated_at || null,
    };
  });
}

export function getPrepCard(lessonId, learnerId = '') {
  const row = learnerId
    ? db.prepare('SELECT * FROM learner_prep_cards WHERE learner_id=? AND lesson_id=?').get(learnerId, lessonId)
    : db.prepare('SELECT * FROM lesson_prep_cards WHERE lesson_id = ?').get(lessonId);
  if (!row) return null;
  return {
    card: JSON.parse(row.card),
    status: row.status,
    citations: JSON.parse(row.citations),
    note: row.note,
    generatedBy: row.generated_by,
    generatedAt: row.generated_at,
    personalized: Boolean(learnerId),
  };
}

export function savePrepNote(lessonId, note, learnerId = '') {
  const row = learnerId
    ? db.prepare('SELECT 1 FROM learner_prep_cards WHERE learner_id=? AND lesson_id=?').get(learnerId, lessonId)
    : db.prepare('SELECT 1 FROM lesson_prep_cards WHERE lesson_id=?').get(lessonId);
  if (!row) return false;
  if (learnerId) {
    db.prepare('UPDATE learner_prep_cards SET note=? WHERE learner_id=? AND lesson_id=?').run(note || '', learnerId, lessonId);
  } else {
    db.prepare('UPDATE lesson_prep_cards SET note = ? WHERE lesson_id = ?').run(note || '', lessonId);
  }
  logEvent({ learnerId: learnerId || null, actor: 'parent', type: 'prep.note', payload: { lessonId } });
  return true;
}

export { templateCard };
