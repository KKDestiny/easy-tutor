import { db, nowIso, uid } from './db.js';
import { chat, modelStatus } from './llm.js';
import { learnerContext } from './learner/memory.js';

export const PARTNER_PERSONAS = [
  {
    key: 'planner',
    name: '学习规划师',
    description: '把目标拆成一周可执行的安排，结合孩子的薄弱点和注意力。',
    system: `你是家长的学习规划专家。你的读者是家长，不是孩子。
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
    system: `你是家长/教师的教研专家。你的读者是成人。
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

const EXPERT_SOURCE_PREFIX = 'builtin_expert:';

function expertSnapshot(row) {
  return {
    id: row.id,
    name: row.name,
    subject: '',
    stage: 'all',
    profession: row.profession || '',
    description: row.description || '',
    systemPrompt: row.system_prompt,
    expertise: parseJson(row.expertise, {}),
  };
}

function saveExpertVersion(row) {
  db.prepare(
    'INSERT OR IGNORE INTO agent_definition_versions(id,definition_id,version,snapshot,created_at) VALUES(?,?,?,?,?)',
  ).run(uid('adv_'), row.id, Number(row.current_version) || 1, JSON.stringify(expertSnapshot(row)), nowIso());
}

/** 把内置专家种子同步成独立 Agent Definition；不覆盖家长已经编辑过的版本。 */
export function ensureExpertDefinitions() {
  const now = nowIso();
  for (const seed of PARTNER_PERSONAS) {
    const sourceKey = `${EXPERT_SOURCE_PREFIX}${seed.key}`;
    const existing = db.prepare(
      'SELECT id FROM agent_definitions WHERE source_teacher_id=? LIMIT 1',
    ).get(sourceKey);
    if (existing) continue;
    const id = uid('ad_');
    db.prepare(
      `INSERT INTO agent_definitions(
         id,tenant_id,type,subject,stage,name,profession,description,system_prompt,expertise,
         tool_policy,output_policy,source,source_teacher_id,source_updated_at,current_version,status,
         created_at,updated_at
       ) VALUES(?,?,'expert','','all',?,?,?,?,?, '{}', '{}', 'builtin_expert', ?, ?, 1, 'active', ?,?)`,
    ).run(
      id, 'default', seed.name, '教育专家', seed.description, seed.system,
      '{}', sourceKey, now, now, now,
    );
    const row = db.prepare('SELECT * FROM agent_definitions WHERE id=?').get(id);
    saveExpertVersion(row);
  }
}

function personaView(row) {
  const sourceKey = String(row.source_teacher_id || '');
  return {
    key: row.id,
    id: row.id,
    builtinKey: sourceKey.startsWith(EXPERT_SOURCE_PREFIX)
      ? sourceKey.slice(EXPERT_SOURCE_PREFIX.length) : '',
    name: row.name,
    description: row.description || '',
    profession: row.profession || '',
    systemPrompt: row.system_prompt,
    source: row.source || 'custom',
    version: Number(row.current_version) || 1,
  };
}

function personaOf(key) {
  ensureExpertDefinitions();
  const needle = String(key || '');
  let row = db.prepare(
    "SELECT * FROM agent_definitions WHERE id=? AND type='expert' AND status='active'",
  ).get(needle);
  if (!row) {
    row = db.prepare(
      "SELECT * FROM agent_definitions WHERE source_teacher_id=? AND type='expert' AND status='active'",
    ).get(`${EXPERT_SOURCE_PREFIX}${needle}`);
  }
  if (!row) return null;
  return { ...personaView(row), system: row.system_prompt };
}

function mapThread(row, messages = []) {
  const persona = personaOf(row.persona_key);
  return {
    id: row.id,
    ownerRole: row.owner_role,
    ownerName: row.owner_name,
    learnerId: row.learner_id,
    personaKey: persona?.key || row.persona_key,
    personaName: persona?.name || '',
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
  ensureExpertDefinitions();
  return db.prepare(
    "SELECT * FROM agent_definitions WHERE type='expert' AND status='active' ORDER BY created_at, rowid",
  ).all().map(personaView);
}

export function createExpertDefinition({
  name, description = '', systemPrompt, source = 'custom',
} = {}) {
  const title = clean(name, 80);
  const prompt = clean(systemPrompt, 30000);
  if (!title || !prompt) throw fail('bad_expert', '名称和 Skill 内容不能为空');
  const id = uid('ad_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO agent_definitions(
       id,tenant_id,type,subject,stage,name,profession,description,system_prompt,expertise,
       tool_policy,output_policy,source,source_teacher_id,source_updated_at,current_version,status,
       created_at,updated_at
     ) VALUES(?,?,'expert','','all',?,?,?,?,?, '{}', '{}', ?, '', ?, 1, 'active', ?,?)`,
  ).run(
    id, 'default', title, '教育专家', clean(description, 300), prompt, '{}',
    clean(source, 20) || 'custom', now, now, now,
  );
  const row = db.prepare('SELECT * FROM agent_definitions WHERE id=?').get(id);
  saveExpertVersion(row);
  return personaView(row);
}

export function updateExpertDefinition(id, patch = {}) {
  const row = db.prepare(
    "SELECT * FROM agent_definitions WHERE id=? AND type='expert'",
  ).get(String(id || ''));
  if (!row) throw fail('expert_not_found', '专家 Skill 不存在');
  const name = patch.name == null ? row.name : clean(patch.name, 80);
  const description = patch.description == null ? row.description : clean(patch.description, 300);
  const prompt = patch.systemPrompt == null ? row.system_prompt : clean(patch.systemPrompt, 30000);
  if (!name || !prompt) throw fail('bad_expert', '名称和 Skill 内容不能为空');
  const nextVersion = (Number(row.current_version) || 1) + 1;
  db.prepare(
    `UPDATE agent_definitions SET name=?,description=?,system_prompt=?,current_version=?,
       updated_at=? WHERE id=?`,
  ).run(name, description, prompt, nextVersion, nowIso(), row.id);
  const updated = db.prepare('SELECT * FROM agent_definitions WHERE id=?').get(row.id);
  saveExpertVersion(updated);
  return personaView(updated);
}

export function deleteExpertDefinition(id) {
  const row = db.prepare(
    "SELECT * FROM agent_definitions WHERE id=? AND type='expert'",
  ).get(String(id || ''));
  if (!row) throw fail('expert_not_found', '专家 Skill 不存在');
  if (String(row.source_teacher_id || '').startsWith(EXPERT_SOURCE_PREFIX)) {
    throw fail('builtin_expert', '内置专家不能删除，可以直接编辑');
  }
  db.prepare('DELETE FROM agent_definitions WHERE id=?').run(row.id);
  return { ok: true, id: row.id };
}

/** 解析 SKILL.md：支持 YAML frontmatter、一级标题和正文。 */
export function parseExpertSkill(text, fallbackName = '导入的教育专家') {
  let raw = String(text || '').replace(/\r\n/g, '\n').trim();
  let name = '';
  let description = '';
  const front = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  if (front) {
    for (const line of front[1].split('\n')) {
      const match = line.match(/^([a-zA-Z_]+):\s*(.+)$/);
      if (!match) continue;
      const key = match[1].toLowerCase();
      const value = match[2].trim().replace(/^["']|["']$/g, '');
      if (key === 'name') name = value;
      if (key === 'description') description = value;
    }
    raw = raw.slice(front[0].length).trim();
  }
  const heading = raw.match(/^#\s+(.+)$/m);
  if (!name && heading) name = heading[1].trim();
  return {
    name: clean(name || fallbackName, 80),
    description: clean(description, 300),
    prompt: raw,
  };
}

export function createThread({
  personaKey = 'planner', learnerId = '', title = '', ownerRole = 'parent', ownerName = '',
} = {}) {
  const persona = personaOf(personaKey);
  if (!persona) throw fail('invalid_persona', '没有这个专家角色');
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
  return messages.slice(-10).map((message) => `${message.role === 'user' ? '家长' : '专家'}：${clean(message.content, 800)}`).join('\n');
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
  const role = persona.builtinKey || persona.key;
  if (role === 'communicator') {
    return `可以这样说：“我注意到${learner?.name || '孩子'}这次在${weak[0] || '这一类题'}上卡住了，我们先一起看看是哪一步没接上，再定一个小目标。”
不要这样说：“你怎么又错这么多。”`;
  }
  if (role === 'researcher') {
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
          meta: { persona: persona.builtinKey || persona.key, definitionId: persona.key }, 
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
