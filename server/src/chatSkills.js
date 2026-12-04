import { db } from './db.js';

const MAX_SKILLS = 4;
const MAX_SKILL_PROMPT_CHARS = 4000;
const MAX_TOTAL_CHARS = 16000;

function clip(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

export function normalizeSkillIds(value) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(value) ? value : []) {
    const id = clip(item, 120);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_SKILLS) break;
  }
  return out;
}

/** 读取本轮附加技能；只返回当前租户已启用的 Agent Definition。 */
export function resolveChatSkills({ tenantId = 'default', skillIds = [] } = {}) {
  const ids = normalizeSkillIds(skillIds);
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT id,name,description,system_prompt FROM agent_definitions
      WHERE tenant_id=? AND status='active' AND id IN (${placeholders})`,
  ).all(String(tenantId || 'default'), ...ids);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter(Boolean).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description || '',
    systemPrompt: clip(row.system_prompt, MAX_SKILL_PROMPT_CHARS),
  }));
}

/** 把技能内容拼成一次性的系统提示附加块。 */
export function skillPromptBlock(skills = []) {
  const text = (Array.isArray(skills) ? skills : []).map((skill) => (
    `【附加技能：${skill.name}】${skill.description ? `\n${skill.description}` : ''}\n${skill.systemPrompt}`
  )).join('\n\n');
  return clip(text, MAX_TOTAL_CHARS);
}
