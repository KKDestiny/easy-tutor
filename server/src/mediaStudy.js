import { db, nowIso, uid } from './db.js';
import { chat, modelStatus } from './llm.js';

function clean(value, max = 2000) {
  return String(value ?? '').trim().slice(0, max);
}

function parseJson(value, fallback) {
  try { return JSON.parse(value || ''); } catch { return fallback; }
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function taskId(index, text) {
  return `t${index + 1}_${clean(text, 20).replace(/\W+/g, '') || index}`;
}

export function fallbackMediaPlan(item = {}) {
  const kind = item.kind === 'music' ? '听' : '看';
  const title = item.title || (kind === '听' ? '这段音频' : '这段视频');
  const tasks = [
    { text: `开始前先猜一猜：${title}可能会讲什么？写下一个预测。`, done: false },
    { text: `${kind}的时候暂停一次，记下一个新词、一个例子或一个没听懂的地方。`, done: false },
    { text: `${kind}完后合上屏幕，用两句话复述主要内容。`, done: false },
  ].map((task, index) => ({ id: taskId(index, task.text), ...task }));
  return {
    tasks,
    reflectionPrompt: `这次${kind}完，你最大的收获是什么？还有哪里想再看/再听一遍？`,
  };
}

export function normalizeMediaPlan(raw, item = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const input = Array.isArray(data.tasks) ? data.tasks : [];
  const tasks = input
    .map((task, index) => {
      const text = clean(typeof task === 'string' ? task : task?.text, 500);
      if (!text) return null;
      return { id: taskId(index, text), text, done: false };
    })
    .filter(Boolean)
    .slice(0, 6);
  if (!tasks.length) return fallbackMediaPlan(item);
  return {
    tasks,
    reflectionPrompt: clean(data.reflectionPrompt || data.reflection_prompt, 500)
      || fallbackMediaPlan(item).reflectionPrompt,
  };
}

export function buildMediaStudyPrompt({ learner, item } = {}) {
  const kind = item?.kind === 'music' ? '音频' : '视频';
  const system = `你是「易启学」的学习设计老师。只输出严格 JSON，不要 Markdown。
为一个${kind}设计 3 个观看/收听任务和 1 个反思问题。任务要具体、可暂停完成，不要泛泛写“认真看”。`;
  const user = [
    `孩子：${learner?.name || ''}（${learner?.grade || ''}${learner?.term || ''}学期）`,
    `${kind}标题：${item?.title || ''}`,
    `简介：${item?.description || '（没有简介）'}`,
    `时长：${Math.round((Number(item?.duration) || 0) / 60)} 分钟`,
    '输出格式：{"tasks":["任务1","任务2","任务3"],"reflectionPrompt":"反思问题"}',
  ].join('\n');
  return { system, user };
}

function savePlan(learnerId, item, plan, generatedBy) {
  const now = nowIso();
  const existing = db.prepare('SELECT * FROM media_study_plans WHERE item_id=? AND learner_id=?').get(item.id, learnerId);
  if (existing) {
    db.prepare(
      `UPDATE media_study_plans SET kind=?, tasks=?, reflection_prompt=?, generated_by=?, updated_at=? WHERE id=?`,
    ).run(item.kind || 'video', JSON.stringify(plan.tasks), plan.reflectionPrompt, generatedBy, now, existing.id);
    return existing.id;
  }
  const id = uid('msp_');
  db.prepare(
    `INSERT INTO media_study_plans(id,item_id,learner_id,kind,tasks,reflection_prompt,reflection,completed_at,generated_by,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, item.id, learnerId, item.kind || 'video', JSON.stringify(plan.tasks),
    plan.reflectionPrompt, '', '', generatedBy, now, now,
  );
  return id;
}

export async function generateMediaPlan({ learner, item } = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  if (!item?.id) throw fail('item_required', '缺少影音内容');
  let plan;
  let generatedBy = 'template';
  let warning = '';
  if (modelStatus().usable) {
    try {
      const prompt = buildMediaStudyPrompt({ learner, item });
      const raw = await chat({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.3,
        timeoutMs: 90000,
        trace: {
          feature: 'media_study',
          learnerId: learner.id,
          learnerName: learner.name,
          meta: { itemId: item.id, title: item.title, kind: item.kind },
        },
      });
      plan = normalizeMediaPlan(JSON.parse(String(raw).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')), item);
      generatedBy = 'llm';
    } catch (e) {
      warning = e.message || '学习任务生成失败';
      plan = fallbackMediaPlan(item);
    }
  } else {
    plan = fallbackMediaPlan(item);
    warning = '当前没有可用模型，已使用本地学习任务';
  }
  savePlan(learner.id, item, plan, generatedBy);
  return { ...getMediaPlan(learner.id, item.id), generatedBy, warning };
}

export function getMediaPlan(learnerId, itemId) {
  const row = db.prepare('SELECT * FROM media_study_plans WHERE item_id=? AND learner_id=?').get(itemId, learnerId);
  if (!row) return null;
  return {
    id: row.id,
    itemId: row.item_id,
    learnerId: row.learner_id,
    kind: row.kind,
    tasks: parseJson(row.tasks, []),
    reflectionPrompt: row.reflection_prompt,
    reflection: row.reflection,
    completedAt: row.completed_at,
    generatedBy: row.generated_by,
    updatedAt: row.updated_at,
  };
}

export function saveMediaProgress({ learnerId, itemId, checked = [], reflection = '', complete = false } = {}) {
  const plan = getMediaPlan(learnerId, itemId);
  if (!plan) throw fail('plan_not_found', '先为这条内容生成学习任务');
  const checkedSet = new Set((Array.isArray(checked) ? checked : []).map(String));
  const tasks = plan.tasks.map((task) => ({ ...task, done: checkedSet.has(task.id) || Boolean(task.done) }));
  const now = nowIso();
  db.prepare(
    `UPDATE media_study_plans SET tasks=?, reflection=?, completed_at=?, updated_at=? WHERE id=?`,
  ).run(
    JSON.stringify(tasks), clean(reflection, 4000),
    complete ? (plan.completedAt || now) : plan.completedAt, now, plan.id,
  );
  return getMediaPlan(learnerId, itemId);
}

export function mediaStudySummary(learnerId) {
  return db.prepare(
    `SELECT p.*, m.title, m.kind FROM media_study_plans p JOIN media_items m ON m.id=p.item_id
      WHERE p.learner_id=? ORDER BY p.updated_at DESC LIMIT 50`,
  ).all(learnerId).map((row) => ({
    itemId: row.item_id,
    title: row.title,
    kind: row.kind,
    completedAt: row.completed_at,
    reflection: row.reflection,
    updatedAt: row.updated_at,
  }));
}
