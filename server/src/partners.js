import { db, nowIso, uid } from './db.js';
import { chat, modelStatus } from './llm.js';
import { learnerContext } from './learner/memory.js';

export const PARTNER_PERSONAS = [
  {
    key: 'planner',
    name: '学习规划师',
    description: '把目标拆成一周可执行的安排，结合孩子的薄弱点和注意力。',
    system: `你是家长的学习规划伙伴。你的读者是家长，不是孩子。
任务：把家长的目标拆成 1 周内可执行的小步骤，说明每天做什么、怎么判断完成、什么时候调整。
规则：
- 先给判断，再给 3 条以内的行动；不要一次给十几个任务。
- 使用孩子的已确认偏好和薄弱点；没有记忆就明确说“先观察 3 天”。
- 不给孩子贴标签，不承诺提分，不替代医生/心理老师。`,
  },
  {
    key: 'researcher',
    name: '教研员',
    description: '从教材、课标和常见错误出发，帮家长/教师看清一节课怎么讲。',
    system: `你是家长/教师的教研伙伴。你的读者是成人。
任务：解释一个知识点的教材逻辑、常见错误和讲解顺序。
规则：
- 区分“教材怎么写”和“我的建议”，不确定的地方标出来。
- 不编造页码或课标原文；需要证据时提醒对方去知识库核对。
- 给出可以直接用于家庭辅导的 2-3 个追问。`,
  },
  {
    key: 'communicator',
    name: '沟通顾问',
    description: '把反馈说得具体、可执行，避免比较、标签和情绪化表达。',
    system: `你是家校沟通顾问。你的读者是家长或教师。
任务：把一句可能伤人的反馈改写成具体、可执行、对事不对人的表达。
规则：
- 先指出事实，再说影响，最后给一个下一步；不比较兄弟姐妹或同学。
- 保留对方的面子，但不回避问题。
- 输出“可以直接说的一句话”和“不要说的话”。`,
  },
];

function personaOf(key) {
  return PARTNER_PERSONAS.find((persona) => persona.key === key) || null;
}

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

function mapThread(row, messages = []) {
  return {
    id: row.id,
    ownerRole: row.owner_role,
    ownerName: row.owner_name,
    learnerId: row.learner_id,
    personaKey: row.persona_key,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messages,
  };
}

function mapMessage(row) {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    citations: parseJson(row.citations, []),
    createdAt: row.created_at,
  };
}

export function listPersonas() {
  return PARTNER_PERSONAS.map(({ key, name, description }) => ({ key, name, description }));
}

export function createThread({
  personaKey = 'planner', learnerId = '', title = '', ownerRole = 'parent', ownerName = '',
} = {}) {
  const persona = personaOf(personaKey);
  if (!persona) throw fail('invalid_persona', '没有这个伙伴角色');
  const learner = learnerId ? db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId) : null;
  if (learnerId && !learner) throw fail('learner_not_found', '孩子不存在');
  const now = nowIso();
  const id = uid('pt_');
  const resolvedTitle = clean(title, 160) || `${persona.name}${learner ? ` · ${learner.name}` : ''}`;
  db.prepare(
    `INSERT INTO partner_threads(id,owner_role,owner_name,learner_id,persona_key,title,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).run(id, clean(ownerRole, 20) || 'parent', clean(ownerName, 80), learner?.id || '', persona.key, resolvedTitle, now, now);
  return getThread(id);
}

export function listThreads({ ownerRole = 'parent', learnerId = '', limit = 100 } = {}) {
  const clauses = ['owner_role=?'];
  const params = [ownerRole];
  if (learnerId) { clauses.push('learner_id=?'); params.push(learnerId); }
  const rows = db.prepare(
    `SELECT * FROM partner_threads WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC LIMIT ?`,
  ).all(...params, Math.min(200, Math.max(1, Number(limit) || 100)));
  return rows.map((row) => {
    const last = db.prepare('SELECT * FROM partner_messages WHERE thread_id=? ORDER BY created_at DESC LIMIT 1').get(row.id);
    const count = db.prepare('SELECT COUNT(*) AS c FROM partner_messages WHERE thread_id=?').get(row.id);
    return {
      ...mapThread(row),
      messageCount: Number(count?.c) || 0,
      lastMessage: last ? clean(last.content, 120) : '',
    };
  });
}

export function getThread(id) {
  const row = db.prepare('SELECT * FROM partner_threads WHERE id=?').get(String(id || ''));
  if (!row) return null;
  const messages = db.prepare('SELECT * FROM partner_messages WHERE thread_id=? ORDER BY created_at').all(row.id).map(mapMessage);
  return mapThread(row, messages);
}

export function deleteThread(id) {
  return db.prepare('DELETE FROM partner_threads WHERE id=?').run(String(id || '')).changes > 0;
}

function historyText(messages) {
  return messages.slice(-10).map((message) => `${message.role === 'user' ? '家长' : '伙伴'}：${clean(message.content, 800)}`).join('\n');
}

export function buildPartnerPrompt({ persona, learner, memory, messages, content } = {}) {
  const facts = (memory?.facts || []).map((fact) => fact.value).filter(Boolean);
  const weak = (memory?.weakSkills || []).map((skill) => `${skill.skill}（${Math.round((Number(skill.mastery) || 0) * 100)}%）`);
  const user = [
    learner ? `孩子：${learner.name}（${learner.grade || ''}${learner.term || ''}学期）` : '没有绑定具体孩子',
    facts.length ? `已确认的家庭偏好：${facts.join('；')}` : '',
    weak.length ? `近期薄弱点：${weak.join('、')}` : '',
    historyText(messages) ? `之前的对话：\n${historyText(messages)}` : '',
    `家长现在说：${content}`,
    '请用成人对成人的语气回答，给可执行建议。',
  ].filter(Boolean).join('\n\n');
  return { system: persona.system, user };
}

function fallbackReply({ persona, learner, memory, content } = {}) {
  const weak = (memory?.weakSkills || []).map((skill) => skill.skill).filter(Boolean).slice(0, 3);
  if (persona.key === 'communicator') {
    return `可以这样说：“我注意到${learner?.name || '孩子'}这次在${weak[0] || '这一类题'}上卡住了，我们先一起看看是哪一步没接上，再定一个小目标。”
不要这样说：“你怎么又错这么多。”`;
  }
  if (persona.key === 'researcher') {
    return `先核对教材里这一知识点的原句和例题，再区分“教材写法”和“家庭讲法”。${weak.length ? `优先看 ${weak.join('、')} 这三处。` : '没有足够记忆时，先观察孩子卡在哪一步。'} 需要我展开哪一步？`;
  }
  return `先做三件事：1）今天只选一个最薄弱的点：${weak[0] || '先观察孩子卡在哪一步'}；2）让孩子用自己的话讲一遍，不急着纠正；3）明天用一道同类题复测。连续 3 天再调整计划。`;
}

export async function sendPartnerMessage({ threadId, content, ownerRole = 'parent' } = {}) {
  const thread = getThread(threadId);
  if (!thread) throw fail('thread_not_found', '对话不存在');
  if (thread.ownerRole !== ownerRole) throw fail('forbidden', '无权访问这个对话');
  const text = clean(content, 4000);
  if (!text) throw fail('content_required', '请输入内容');
  const persona = personaOf(thread.personaKey);
  const learner = thread.learnerId
    ? db.prepare('SELECT * FROM learners WHERE id=?').get(thread.learnerId)
    : null;
  let memory = null;
  if (learner) {
    try { memory = learnerContext(learner, { type: 'partner' }); } catch { memory = null; }
  }
  const now = nowIso();
  const userMessage = { id: uid('pm_'), role: 'user', content: text, citations: [], createdAt: now };
  db.prepare('INSERT INTO partner_messages(id,thread_id,role,content,citations,created_at) VALUES(?,?,?,?,?,?)')
    .run(userMessage.id, thread.id, 'user', text, '[]', now);

  let reply = '';
  let generatedBy = 'template';
  if (modelStatus().usable) {
    try {
      const prompt = buildPartnerPrompt({ persona, learner, memory, messages: thread.messages, content: text });
      reply = await chat({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.4,
        timeoutMs: 90000,
        trace: {
          feature: 'partner',
          learnerId: learner?.id || null,
          learnerName: learner?.name || '',
          refId: thread.id,
          refTitle: thread.title,
          meta: { persona: persona.key },
        },
      });
      generatedBy = 'llm';
    } catch {
      reply = fallbackReply({ persona, learner, memory, content: text });
    }
  } else {
    reply = fallbackReply({ persona, learner, memory, content: text });
  }
  const assistant = {
    id: uid('pm_'),
    role: 'assistant',
    content: clean(reply, 8000),
    citations: [],
    createdAt: nowIso(),
  };
  db.prepare('INSERT INTO partner_messages(id,thread_id,role,content,citations,created_at) VALUES(?,?,?,?,?,?)')
    .run(assistant.id, thread.id, 'assistant', assistant.content, '[]', assistant.createdAt);
  db.prepare('UPDATE partner_threads SET updated_at=? WHERE id=?').run(assistant.createdAt, thread.id);
  return { thread: getThread(thread.id), reply: assistant, generatedBy };
}
