import { db, nowIso, uid } from './db.js';
import { chat, modelStatus } from './llm.js';
import { learnerContext } from './learner/memory.js';
import { textbookVisibleTo } from './subjects.js';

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

export function addSemesterGoal(learner, { subject = '', title = '', measure = '', grade = '', term = '' } = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const value = clean(title, 200);
  if (!value) throw fail('goal_title_required', '目标不能为空');
  const plan = ensurePlan(learner, grade, term);
  const now = nowIso();
  const id = uid('sg_');
  const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS n FROM semester_plan_goals WHERE plan_id=?').get(plan.id).n) + 1;
  db.prepare(
    `INSERT INTO semester_plan_goals(id,plan_id,subject,title,measure,status,sort,completed_at,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,'',?,?)`,
  ).run(id, plan.id, clean(subject, 40) || '其他', value, clean(measure, 200), 'pending', sort, now, now);
  db.prepare('UPDATE semester_plans SET updated_at=? WHERE id=?').run(now, plan.id);
  return planView(plan);
}

export function updateSemesterGoal(learner, goalId, patch = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const plan = ensurePlan(learner, patch.grade, patch.term);
  const goal = db.prepare('SELECT * FROM semester_plan_goals WHERE id=? AND plan_id=?').get(String(goalId || ''), plan.id);
  if (!goal) throw fail('goal_not_found', '目标不存在');
  const status = patch.done == null
    ? (['pending', 'done'].includes(patch.status) ? patch.status : goal.status)
    : (patch.done ? 'done' : 'pending');
  const now = nowIso();
  db.prepare(
    `UPDATE semester_plan_goals SET title=?,measure=?,subject=?,status=?,completed_at=?,updated_at=? WHERE id=?`,
  ).run(
    patch.title == null ? goal.title : clean(patch.title, 200) || goal.title,
    patch.measure == null ? goal.measure : clean(patch.measure, 200),
    patch.subject == null ? goal.subject : clean(patch.subject, 40) || goal.subject,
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

function buildPrompt(learner, brief) {
  const memory = (() => {
    try { return learnerContext(learner, { type: 'semester_plan' }); } catch { return null; }
  })();
  const facts = (memory?.facts || []).map((fact) => fact.value).filter(Boolean);
  const weak = (memory?.weakSkills || []).map((skill) => `${skill.skill}（${Math.round((Number(skill.mastery) || 0) * 100)}%）`);
  const progress = progressSnapshot(learner).map((item) => `${item.subject} ${item.done}/${item.total} 课`);
  const system = `你是易启学的学期教学规划专家。只输出严格 JSON，不要 Markdown。
为一个孩子制定本学期可执行、可勾选评估的教学目标。目标要具体、可衡量，优先参考当前教材进度和薄弱点，不要制造焦虑，不要承诺提分。`;
  const user = [
    `孩子：${learner.name || ''}（${learner.grade || ''}${learner.term || ''}学期，${learner.edition || ''}）`,
    progress.length ? `当前教材进度：${progress.join('；')}` : '',
    facts.length ? `已确认学习偏好：${facts.join('；')}` : '',
    weak.length ? `薄弱点：${weak.join('、')}` : '',
    brief ? `家长补充：${brief}` : '',
    '输出格式：{"goals":[{"subject":"语文/数学/英语/科学/习惯","title":"可验收的目标","measure":"怎么衡量"}]}',
    '给 4-6 条，覆盖学科和习惯；不要重复已完成目标。',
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

export function parsePlanGoals(raw, { limit = 8 } = {}) {
  const data = extractJson(raw);
  const rows = Array.isArray(data) ? data : Array.isArray(data?.goals) ? data.goals : [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const title = clean(row?.title || row?.goal, 200);
    if (!title || seen.has(title)) continue;
    seen.add(title);
    out.push({
      subject: clean(row?.subject, 40) || '其他',
      title,
      measure: clean(row?.measure || row?.how, 200),
    });
    if (out.length >= limit) break;
  }
  return out;
}

function fallbackGoals(learner) {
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

export async function generateSemesterPlan(learner, { brief = '', grade = '', term = '' } = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const scopedLearner = {
    ...learner,
    grade: grade || learner.grade,
    term: term || learner.term,
  };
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
          meta: { grade: scopedLearner.grade, term: scopedLearner.term },
        },
      });
      goals = parsePlanGoals(raw, { limit: 8 });
      if (goals.length) generatedBy = 'llm';
    } catch (e) {
      warning = e.message || 'AI 计划生成失败';
    }
  } else {
    warning = '当前没有可用模型，已使用本地计划模板';
  }
  if (!goals?.length) goals = fallbackGoals(scopedLearner);
  const plan = ensurePlan(learner, scopedLearner.grade, scopedLearner.term);
  const now = nowIso();
  db.exec('BEGIN');
  try {
    db.prepare("DELETE FROM semester_plan_goals WHERE plan_id=? AND status<>'done'").run(plan.id);
    const maxSort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS n FROM semester_plan_goals WHERE plan_id=?').get(plan.id).n) || 0;
    const insert = db.prepare(
      `INSERT INTO semester_plan_goals(id,plan_id,subject,title,measure,status,sort,completed_at,created_at,updated_at)
       VALUES(?,?,?,?,?, 'pending', ?, '', ?, ?)`,
    );
    goals.forEach((goal, index) => {
      insert.run(uid('sg_'), plan.id, goal.subject, goal.title, goal.measure, maxSort + index + 1, now, now);
    });
    db.prepare('UPDATE semester_plans SET title=?, updated_at=? WHERE id=?')
      .run(`${plan.grade}${plan.term}学期教学计划`, now, plan.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  return { ...planView(plan), generatedBy, warning };
}
