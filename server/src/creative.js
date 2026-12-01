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

function extractJson(raw) {
  const text = String(raw || '').trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
}

export function fallbackCreativeProject(topic, { subject = '', grade = '' } = {}) {
  const t = clean(topic, 120) || '这个知识点';
  return {
    title: `${t} · 3 分钟微课`,
    scenes: [
      {
        title: '开场：先猜一猜',
        narration: `先不看答案。你觉得“${t}”可能和什么有关？说出一个猜测。`,
        visual: `一个孩子面对“${t}”的问题，画面上出现一个问号和一个空白的思考框。`,
        duration: 15,
      },
      {
        title: '教材里的关键句',
        narration: `回到课本，找出解释“${t}”的那一句，圈出关键词，再读一遍。`,
        visual: `教材页面特写，关键词被高亮，旁边出现页码标签。`,
        duration: 20,
      },
      {
        title: '一个例子',
        narration: `用一个最简单的例子走一遍：先做什么，再做什么，最后检查什么。`,
        visual: `分三步的动画：第一步圈条件，第二步写算式，第三步回头检查。`,
        duration: 25,
      },
      {
        title: '轮到你了',
        narration: `现在换一道同类题。先自己说思路，再动手写；卡住了就回到关键句。`,
        visual: `一道变式题出现，旁边留出三步提示框，不直接显示答案。`,
        duration: 20,
      },
    ],
    subject,
    grade,
  };
}

export function normalizeCreativeProject(raw, topic, meta = {}) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const scenes = (Array.isArray(data.scenes) ? data.scenes : [])
    .map((scene, index) => {
      const narration = clean(scene?.narration ?? scene?.voiceover, 1500);
      const visual = clean(scene?.visual ?? scene?.image_prompt ?? scene?.shot, 1000);
      if (!narration && !visual) return null;
      return {
        id: `s${index + 1}`,
        title: clean(scene?.title, 100) || `分镜 ${index + 1}`,
        narration,
        visual,
        duration: Math.max(5, Math.min(120, Number(scene?.duration) || 15)),
      };
    })
    .filter(Boolean)
    .slice(0, 10);
  if (!scenes.length) return fallbackCreativeProject(topic, meta);
  return {
    title: clean(data.title, 160) || `${clean(topic, 120)} · 微课`,
    scenes,
    subject: clean(data.subject || meta.subject, 40),
    grade: clean(data.grade || meta.grade, 20),
  };
}

export function buildCreativePrompt({ topic, subject, grade } = {}) {
  const system = `你是「易启学」的微课导演。只输出严格 JSON，不要 Markdown。
把一个知识点拆成 3-6 个 10-30 秒的分镜，面向小学孩子；不要直接给作业答案，要留出让孩子思考的停顿。`;
  const user = [
    `主题：${topic}`,
    subject ? `学科：${subject}` : '',
    grade ? `年级：${grade}` : '',
    '输出格式：{"title":"微课标题","scenes":[{"title":"分镜标题","narration":"旁白/老师说的话","visual":"画面提示，供后续绘图或动画使用","duration":15}]}',
    '旁白要口语、短句；visual 要具体到画面元素和动作。',
  ].filter(Boolean).join('\n');
  return { system, user };
}

function mapProject(row) {
  return {
    id: row.id,
    owner: row.owner,
    learnerId: row.learner_id,
    title: row.title,
    topic: row.topic,
    subject: row.subject,
    grade: row.grade,
    kind: row.kind,
    scenes: parseJson(row.scenes, []),
    status: row.status,
    generatedBy: row.generated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    totalDuration: parseJson(row.scenes, []).reduce((sum, scene) => sum + (Number(scene.duration) || 0), 0),
  };
}

export async function generateCreativeProject({
  topic, subject = '', grade = '', learnerId = '', owner = '',
} = {}) {
  const value = clean(topic, 300);
  if (!value) throw fail('topic_required', '请输入创作主题');
  const learner = learnerId ? db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId) : null;
  if (learnerId && !learner) throw fail('learner_not_found', '孩子不存在');
  let project;
  let generatedBy = 'template';
  let warning = '';
  if (modelStatus().usable) {
    try {
      const prompt = buildCreativePrompt({ topic: value, subject, grade: grade || learner?.grade || '' });
      const raw = await chat({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.5,
        timeoutMs: 120000,
        trace: {
          feature: 'creative',
          learnerId: learner?.id || null,
          learnerName: learner?.name || '',
          refId: learner?.id || 'creative',
          refTitle: learner?.name || value,
          meta: { topic: value, subject, grade },
        },
      });
      project = normalizeCreativeProject(extractJson(raw), value, { subject, grade: grade || learner?.grade || '' });
      generatedBy = 'llm';
    } catch (e) {
      warning = e.message || '分镜生成失败';
      project = fallbackCreativeProject(value, { subject, grade: grade || learner?.grade || '' });
    }
  } else {
    project = fallbackCreativeProject(value, { subject, grade: grade || learner?.grade || '' });
    warning = '当前没有可用模型，已使用本地分镜模板';
  }
  const now = nowIso();
  const id = uid('cp_');
  db.prepare(
    `INSERT INTO creative_projects(id,owner,learner_id,title,topic,subject,grade,kind,scenes,status,generated_by,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, clean(owner, 80), learner?.id || '', project.title, value,
    clean(project.subject, 40), clean(project.grade, 20), 'video',
    JSON.stringify(project.scenes), generatedBy === 'llm' ? 'draft' : 'fallback', generatedBy, now, now,
  );
  return { ...getCreativeProject(id), warning };
}

export function getCreativeProject(id) {
  const row = db.prepare('SELECT * FROM creative_projects WHERE id=?').get(String(id || ''));
  return row ? mapProject(row) : null;
}

export function listCreativeProjects({ limit = 40, learnerId = '' } = {}) {
  const clauses = [];
  const params = [];
  if (learnerId) { clauses.push('learner_id=?'); params.push(learnerId); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(
    `SELECT * FROM creative_projects ${where} ORDER BY created_at DESC LIMIT ?`,
  ).all(...params, Math.min(100, Math.max(1, Number(limit) || 40))).map(mapProject);
}

export function deleteCreativeProject(id) {
  return db.prepare('DELETE FROM creative_projects WHERE id=?').run(String(id || '')).changes > 0;
}
