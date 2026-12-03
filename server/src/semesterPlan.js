import { db, nowIso, uid } from './db.js';
import { chat, modelStatus } from './llm.js';
import { learnerContext } from './learner/memory.js';
import { enabledSubjects, gradeOf, textbookVisibleTo } from './subjects.js';
import {
  PRESCHOOL_GUIDE_DOMAINS, guideDomain, preschoolStageOf, preschoolSubjectKey,
} from '../../shared/preschoolGuide.js';

function clean(value, max = 500) {
  return String(value ?? '').trim().slice(0, max);
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function planScope(learner, grade, term) {
  return {
    grade: clean(grade || learner?.grade || '', 40),
    term: clean(term || learner?.term || '', 20),
  };
}

function ensurePlan(learner, grade, term) {
  const scope = planScope(learner, grade, term);
  let row = db.prepare('SELECT * FROM semester_plans WHERE learner_id=? AND grade=? AND term=?')
    .get(learner.id, scope.grade, scope.term);
  if (row) return row;
  const id = uid('sp_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO semester_plans(id,learner_id,grade,term,title,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?)`,
  ).run(id, learner.id, scope.grade, scope.term, `${scope.grade}${scope.term}学期教学计划`, now, now);
  row = db.prepare('SELECT * FROM semester_plans WHERE id=?').get(id);
  return row;
}

function goalsOf(planId) {
  return db.prepare(
    'SELECT * FROM semester_plan_goals WHERE plan_id=? ORDER BY sort, created_at',
  ).all(planId).map((row) => ({
    id: row.id,
    subject: row.subject,
    guideArea: row.guide_area || '',
    title: row.title,
    measure: row.measure,
    status: row.status,
    done: row.status === 'done',
    completedAt: row.completed_at,
    createdAt: row.created_at,
  }));
}

function planView(plan) {
  const goals = goalsOf(plan.id);
  const done = goals.filter((goal) => goal.done).length;
  return {
    id: plan.id,
    learnerId: plan.learner_id,
    grade: plan.grade,
    term: plan.term,
    title: plan.title,
    guideStage: preschoolStageOf(plan.grade)?.key || '',
    goals,
    stats: {
      total: goals.length,
      done,
      pending: goals.length - done,
      percent: goals.length ? Math.round((done / goals.length) * 100) : 0,
    },
    updatedAt: plan.updated_at,
  };
}

export function getSemesterPlan(learner, { grade = '', term = '' } = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  return planView(ensurePlan(learner, grade, term));
}

/** 把前端/模型给的目标规范成入库字段；学前目标统一落到五大领域。 */
function normalizeGoalInput(goal = {}, stage = null) {
  const title = clean(goal.title || goal.goal, 200);
  if (!title) throw fail('goal_title_required', '目标不能为空');
  let subject = clean(goal.subject || goal.domain, 40) || '其他';
  let guideArea = clean(goal.guideArea || goal.area, 40);
  if (stage && !['其他', '习惯'].includes(subject)) {
    const domain = guideDomain(subject);
    if (!domain) {
      const guess = PRESCHOOL_GUIDE_DOMAINS.find((item) => item.areas.some((area) => area.key === guideArea));
      subject = guess?.key || '健康';
    } else {
      subject = domain.key;
    }
    const finalDomain = guideDomain(subject);
    if (guideArea && !finalDomain?.areas.some((area) => area.key === guideArea)) guideArea = '';
    subject = preschoolSubjectKey(subject);
  } else if (stage) {
    guideArea = '';
  }
  return {
    subject,
    guideArea,
    title,
    measure: clean(goal.measure || goal.how, 200),
  };
}

function insertGoals(plan, goals, { replacePending = false } = {}) {
  if (!Array.isArray(goals) || !goals.length) throw fail('goals_required', '没有可创建的目标');
  if (goals.length > 40) throw fail('too_many_goals', '一次最多创建 40 个目标');
  const now = nowIso();
  db.exec('BEGIN');
  try {
    if (replacePending) {
      db.prepare("DELETE FROM semester_plan_goals WHERE plan_id=? AND status<>'done'").run(plan.id);
    }
    const maxSort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS n FROM semester_plan_goals WHERE plan_id=?').get(plan.id).n) || 0;
    const insert = db.prepare(
      `INSERT INTO semester_plan_goals(id,plan_id,subject,guide_area,title,measure,status,sort,completed_at,created_at,updated_at)
       VALUES(?,?,?,?,?,?, 'pending', ?, '', ?, ?)`,
    );
    goals.forEach((goal, index) => {
      insert.run(
        uid('sg_'), plan.id, goal.subject, goal.guideArea, goal.title, goal.measure,
        maxSort + index + 1, now, now,
      );
    });
    db.prepare('UPDATE semester_plans SET title=?, updated_at=? WHERE id=?')
      .run(`${plan.grade}${plan.term}学期教学计划`, now, plan.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

export function addSemesterGoal(learner, {
  subject = '', guideArea = '', title = '', measure = '', grade = '', term = '',
} = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const plan = ensurePlan(learner, grade, term);
  const stage = preschoolStageOf(plan.grade);
  const goal = normalizeGoalInput({ subject, guideArea, title, measure }, stage);
  insertGoals(plan, [goal]);
  return planView(plan);
}

/** 家长确认 AI 草案后批量创建；replacePending=true 时沿用旧行为替换未完成目标。 */
export function addSemesterGoals(learner, {
  goals = [], replacePending = false, grade = '', term = '',
} = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const plan = ensurePlan(learner, grade, term);
  const stage = preschoolStageOf(plan.grade);
  const normalized = (Array.isArray(goals) ? goals : []).map((goal) => normalizeGoalInput(goal, stage));
  insertGoals(plan, normalized, { replacePending: Boolean(replacePending) });
  return planView(plan);
}

export function updateSemesterGoal(learner, goalId, patch = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const plan = ensurePlan(learner, patch.grade, patch.term);
  const goal = db.prepare('SELECT * FROM semester_plan_goals WHERE id=? AND plan_id=?').get(String(goalId || ''), plan.id);
  if (!goal) throw fail('goal_not_found', '目标不存在');
  const stage = preschoolStageOf(plan.grade);
  const status = patch.done == null
    ? (['pending', 'done'].includes(patch.status) ? patch.status : goal.status)
    : (patch.done ? 'done' : 'pending');
  let subject = patch.subject == null ? goal.subject : clean(patch.subject, 40) || goal.subject;
  let guideArea = patch.guideArea == null ? (goal.guide_area || '') : clean(patch.guideArea, 40);
  if (stage) {
    const domain = guideDomain(subject);
    if (domain) {
      subject = preschoolSubjectKey(domain.key);
      if (guideArea && !domain.areas.some((area) => area.key === guideArea)) guideArea = '';
    }
  }
  const now = nowIso();
  db.prepare(
    `UPDATE semester_plan_goals SET title=?,measure=?,subject=?,guide_area=?,status=?,completed_at=?,updated_at=? WHERE id=?`,
  ).run(
    patch.title == null ? goal.title : clean(patch.title, 200) || goal.title,
    patch.measure == null ? goal.measure : clean(patch.measure, 200),
    subject,
    guideArea,
    status,
    status === 'done' ? (goal.completed_at || now) : '',
    now,
    goal.id,
  );
  db.prepare('UPDATE semester_plans SET updated_at=? WHERE id=?').run(now, plan.id);
  return planView(plan);
}

export function deleteSemesterGoal(learner, goalId, { grade = '', term = '' } = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const plan = ensurePlan(learner, grade, term);
  const changes = db.prepare('DELETE FROM semester_plan_goals WHERE id=? AND plan_id=?').run(String(goalId || ''), plan.id).changes;
  if (!changes) throw fail('goal_not_found', '目标不存在');
  db.prepare('UPDATE semester_plans SET updated_at=? WHERE id=?').run(nowIso(), plan.id);
  return planView(plan);
}

function progressSnapshot(learner) {
  const books = db.prepare('SELECT * FROM textbooks WHERE grade=? AND archived=0')
    .all(learner.grade)
    .filter((book) => textbookVisibleTo(book, learner));
  if (!books.length) return [];
  const placeholders = books.map(() => '?').join(',');
  return db.prepare(
    `SELECT t.subject,
            COUNT(DISTINCT l.id) AS lessons,
            COUNT(DISTINCT CASE WHEN p.status='done' THEN l.id END) AS done
       FROM textbooks t
       LEFT JOIN lessons l ON l.textbook_id=t.id
       LEFT JOIN progress p ON p.lesson_id=l.id AND p.learner_id=?
      WHERE t.id IN (${placeholders})
      GROUP BY t.subject`,
  ).all(learner.id, ...books.map((book) => book.id)).map((row) => ({
    subject: row.subject,
    done: Number(row.done) || 0,
    total: Number(row.lessons) || 0,
  }));
}

function guidePromptBlock(stage) {
  return PRESCHOOL_GUIDE_DOMAINS.map((domain) => {
    const areas = domain.areas.map((area) => {
      const goals = area.goals.map((goal) => (
        `目标${goal.no} ${goal.title}：${String(goal.ages[stage.ageIndex] || '').replace(/\n+/g, '；')}`
      )).join(' / ');
      return `${area.key}（${goals}）`;
    }).join('；');
    return `${domain.key}：${areas}`;
  }).join('\n');
}

function buildPrompt(learner, brief) {
  const memory = (() => {
    try { return learnerContext(learner, { type: 'semester_plan' }); } catch { return null; }
  })();
  const facts = (memory?.facts || []).map((fact) => fact.value).filter(Boolean);
  const weak = (memory?.weakSkills || []).map((skill) => `${skill.skill}（${Math.round((Number(skill.mastery) || 0) * 100)}%）`);
  const progress = progressSnapshot(learner).map((item) => `${item.subject} ${item.done}/${item.total} 课`);
  const stage = preschoolStageOf(learner.grade);
  const preschool = Boolean(stage) || gradeOf(learner.grade)?.n === 0;
  const subjects = enabledSubjects(learner);
  const subjectHint = subjects.length
    ? subjects.join('/')
    : (preschool ? '健康/语言/社会/科学/艺术' : '语文/数学/英语/科学/习惯');
  const system = preschool
    ? `你是易启学的学前儿童发展顾问，熟悉《3-6岁儿童学习与发展指南》。只输出严格 JSON，不要 Markdown。
为${stage?.key || '学龄前'}孩子制定本学期可在家庭/园所日常中执行、可观察记录的发展目标。
目标必须对应指南的领域和方面，以游戏、生活体验、亲子互动为主；不设书面作业、考试、拼音默写、超前算术或技能训练目标。
目标要具体、温和、可观察，不制造焦虑，不承诺提分。`
    : `你是易启学的学期教学规划专家。只输出严格 JSON，不要 Markdown。
为一个孩子制定本学期可执行、可勾选评估的教学目标。目标要具体、可衡量，优先参考当前教材进度和薄弱点，不要制造焦虑，不要承诺提分。`;
  const preschoolLines = stage ? [
    `发展阶段：${stage.key}（${stage.age}，${stage.note}）。`,
    `本年龄段《指南》要求：\n${guidePromptBlock(stage)}`,
    '请从上述五个领域各选 1-2 个方面，共生成 8-10 条目标；每条目标只落实一个具体方面，优先选择日常容易观察到的行为。',
    `输出格式：{"goals":[{"domain":"健康","area":"身心状况","title":"可观察、可执行的目标","measure":"家长怎么记录/判断"}]}`,
    'domain 只能是 健康/语言/社会/科学/艺术；area 必须是该领域下列出的方面名称。',
    `家长补充：${brief || '无'}`,
  ] : [];
  const user = [
    `孩子：${learner.name || ''}（${learner.grade || ''}${learner.term || ''}学期，${learner.edition || ''}）`,
    stage ? preschoolLines.join('\n') : '',
    !stage && preschool ? '学龄前目标以游戏、生活体验、自理和习惯为主；不设书面作业、考试、拼音默写或超前算术目标。' : '',
    progress.length ? `当前教材进度：${progress.join('；')}` : '',
    facts.length ? `已确认学习偏好：${facts.join('；')}` : '',
    weak.length ? `薄弱点：${weak.join('、')}` : '',
    !stage && brief ? `家长补充：${brief}` : '',
    !stage ? `输出格式：{"goals":[{"subject":"${subjectHint}","title":"可验收的目标","measure":"怎么衡量"}]}` : '',
    !stage ? `给 4-6 条，覆盖 ${subjectHint}；不要重复已完成目标。` : '',
  ].filter(Boolean).join('\n');
  return { system, user };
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

export function parsePlanGoals(raw, { limit = 8, stage = null } = {}) {
  const data = extractJson(raw);
  const rows = Array.isArray(data) ? data : Array.isArray(data?.goals) ? data.goals : [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const title = clean(row?.title || row?.goal, 200);
    if (!title || seen.has(title)) continue;
    seen.add(title);
    if (stage) {
      const domain = guideDomain(row?.domain || row?.subject);
      if (!domain) continue;
      const areaKey = clean(row?.area || row?.guideArea, 40);
      const area = domain.areas.some((item) => item.key === areaKey) ? areaKey : '';
      out.push({
        subject: preschoolSubjectKey(domain.key),
        guideArea: area,
        title,
        measure: clean(row?.measure || row?.how, 200),
      });
    } else {
      out.push({
        subject: clean(row?.subject, 40) || '其他',
        guideArea: '',
        title,
        measure: clean(row?.measure || row?.how, 200),
      });
    }
    if (out.length >= limit) break;
  }
  return out;
}

function fallbackGoals(learner) {
  if (preschoolStageOf(learner.grade) || gradeOf(learner.grade)?.n === 0) {
    return [
      { subject: '健康', guideArea: '身心状况', title: '每天户外活动或大肌肉游戏 20 分钟', measure: '每周至少 5 天，记录情绪与睡眠' },
      { subject: '健康', guideArea: '生活习惯与生活能力', title: '练习自己穿衣、收拾玩具等生活自理', measure: '每周选择 2 项，家长观察记录' },
      { subject: '语言', guideArea: '倾听与表达', title: '每天亲子共读 10-15 分钟，并让孩子复述一页', measure: '每周 5 次' },
      { subject: '社会', guideArea: '人际交往', title: '每周安排一次同伴游戏，练习轮流和表达需求', measure: '家长观察记录' },
      { subject: '科学探究', guideArea: '科学探究', title: '每周用身边材料做 2 次观察、比较或分类游戏', measure: '每周 2 次，记录孩子的发现' },
      { subject: '艺术', guideArea: '表现与创造', title: '每周自由涂鸦、手工或音乐律动 2 次', measure: '不评价像不像，记录孩子讲述' },
    ];
  }
  const progress = progressSnapshot(learner);
  const math = progress.find((item) => item.subject === '数学');
  const chinese = progress.find((item) => item.subject === '语文');
  const english = progress.find((item) => item.subject === '英语');
  return [
    math ? { subject: '数学', title: `完成数学教材 ${math.total} 个课时，进位加法正确率达到 90%`, measure: `当前 ${math.done}/${math.total} 课` } : null,
    chinese ? { subject: '语文', title: `完成语文教材 ${chinese.total} 个课时，每周朗读 1 篇`, measure: `当前 ${chinese.done}/${chinese.total} 课` } : null,
    english ? { subject: '英语', title: '掌握本学期核心单词，每周听读 3 次', measure: `当前 ${english.done}/${english.total} 课` } : null,
    { subject: '习惯', title: '每天阅读 20 分钟', measure: '每周至少 5 天' },
    { subject: '习惯', title: '每周复盘一次错题与目标', measure: '周日晚 10 分钟' },
  ].filter(Boolean).slice(0, 5);
}

/** 只生成草案，不写库；家长确认/调整后再调用 addSemesterGoals。 */
export async function generateSemesterDrafts(learner, { brief = '', grade = '', term = '' } = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const scopedLearner = {
    ...learner,
    grade: grade || learner.grade,
    term: term || learner.term,
  };
  const stage = preschoolStageOf(scopedLearner.grade);
  let goals;
  let generatedBy = 'template';
  let warning = '';
  if (modelStatus().usable) {
    try {
      const prompt = buildPrompt(scopedLearner, clean(brief, 1000));
      const raw = await chat({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.3,
        timeoutMs: 120000,
        trace: {
          feature: 'semester_plan',
          learnerId: learner.id,
          learnerName: learner.name,
          refId: learner.id,
          refTitle: learner.name,
          meta: { grade: scopedLearner.grade, term: scopedLearner.term, stage: stage?.key || '' },
        },
      });
      goals = parsePlanGoals(raw, { limit: stage ? 10 : 8, stage });
      if (goals.length) generatedBy = 'llm';
    } catch (e) {
      warning = e.message || 'AI 计划生成失败';
    }
  } else {
    warning = '当前没有可用模型，已使用本地计划模板';
  }
  if (!goals?.length) goals = fallbackGoals(scopedLearner);
  return {
    goals,
    generatedBy,
    warning,
    stage: stage?.key || '',
    age: stage?.age || '',
    guideLabel: stage ? '《3-6岁儿童学习与发展指南》' : '',
  };
}

/** 兼容旧接口：生成并直接替换未完成目标。 */
export async function generateSemesterPlan(learner, { brief = '', grade = '', term = '' } = {}) {
  const drafts = await generateSemesterDrafts(learner, { brief, grade, term });
  const plan = ensurePlan(learner, grade, term);
  const stage = preschoolStageOf(plan.grade);
  const goals = drafts.goals.map((goal) => normalizeGoalInput(goal, stage));
  insertGoals(plan, goals, { replacePending: true });
  return { ...planView(plan), generatedBy: drafts.generatedBy, warning: drafts.warning };
}
