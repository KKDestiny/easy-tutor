import { chat, modelStatus } from '../llm.js';
import { learnerContext, listFacts, upsertFact } from './memory.js';

const DOMAINS = new Set(['preference', 'habit', 'constraint', 'goal', 'learning']);
const DOMAIN_ALIASES = {
  偏好: 'preference',
  习惯: 'habit',
  限制: 'constraint',
  目标: 'goal',
  学习情况: 'learning',
  学习: 'learning',
};
const LABEL_RE = /(笨|懒惰|不自律|差生|学渣|注意力差|内向|多动|自闭)/;
const ERROR_LABELS = {
  calculation: '计算失误',
  comprehension: '理解或审题偏差',
  concept: '概念不清',
  procedure: '步骤或方法不熟',
  unanswered: '未作答',
};
const MAX_CANDIDATES = 5;

function clean(value, max = 1000) {
  return String(value ?? '').trim().slice(0, max);
}

function pct(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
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
  const starts = [candidate.indexOf('{'), candidate.indexOf('[')].filter((index) => index >= 0);
  if (!starts.length) return null;
  const start = Math.min(...starts);
  const end = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'));
  if (end <= start) return null;
  try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
}

function normalizeDomain(value) {
  const raw = clean(value, 40).toLowerCase();
  if (DOMAINS.has(raw)) return raw;
  return DOMAIN_ALIASES[clean(value, 40)] || '';
}

export function parseFactCandidates(raw, { evidenceIds = [] } = {}) {
  const data = extractJson(raw);
  const rows = Array.isArray(data) ? data : Array.isArray(data?.facts) ? data.facts : [];
  const allowedEvidence = new Set((evidenceIds || []).map(String));
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const domain = normalizeDomain(row.domain);
    const value = clean(row.value || row.fact || row.content, 1000);
    if (!DOMAINS.has(domain) || value.length < 4) continue;
    if (LABEL_RE.test(value)) continue;
    const key = clean(row.key || row.tag || row.label, 80) || value.slice(0, 24);
    if (!key) continue;
    const dedupeKey = `${domain}:${key}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const ids = (Array.isArray(row.evidenceIds) ? row.evidenceIds : [])
      .map(String)
      .filter((id) => allowedEvidence.has(id))
      .slice(0, 8);
    const confidence = Number(row.confidence);
    out.push({
      domain,
      key,
      value,
      confidence: Number.isFinite(confidence) ? Math.max(0.3, Math.min(0.95, confidence)) : 0.6,
      evidenceIds: ids,
    });
    if (out.length >= MAX_CANDIDATES) break;
  }
  return out;
}

export function buildFactCandidatePrompt({ learner, context, existingFacts = [] } = {}) {
  const skills = (context?.skills || []).map((skill) => (
    `- ${skill.skill}｜${skill.subject || '未分学科'}｜掌握度 ${pct(skill.mastery)}｜证据 ${skill.evidenceCount} 条｜常见错因 ${(skill.errorPatterns || []).map((item) => ERROR_LABELS[item] || item).join('、') || '暂无'}`
  ));
  const evidence = (context?.evidence || []).map((item) => (
    `- ${item.createdAt || ''}｜${item.type || '学习'}｜${item.skill || '未标知识点'}｜${item.outcome === 'correct' ? '答对' : item.outcome === 'wrong' ? '答错' : (item.outcome || '已记录')}｜${item.errorType ? (ERROR_LABELS[item.errorType] || item.errorType) : '无错因'}`
  ));
  const facts = (existingFacts || []).map((fact) => `- ${fact.value}`).filter(Boolean);
  const system = `你是「易生花」的学习记忆整理助手，负责从孩子的学习记录中整理可供家长确认的“记忆事实”。
只输出严格 JSON，不要 Markdown，不要解释。
规则：
- 只能依据提供的学习记录，不得编造性格、疾病、家庭情况或没有证据的结论。
- 不得使用给孩子贴标签的词（如笨、懒、不自律、差生、注意力差、内向）。
- 每条事实必须具体、可执行，能帮助 AI 老师调整讲解方式或练习安排。
- 最多 5 条；没有可靠依据时返回空数组。
- domain 只能取 preference、habit、constraint、goal、learning。
- key 用简短中文标签；confidence 表示证据强度，0 到 1。
输出格式：{"facts":[{"domain":"learning","key":"分数计算","value":"在分数计算上容易漏掉约分，讲解时先让孩子说清每一步。","confidence":0.65,"evidenceIds":["lev_x"]}]}`;
  const user = [
    `孩子：${learner?.name || ''}（${learner?.grade || ''}）`,
    skills.length ? `知识点状态：\n${skills.join('\n')}` : '',
    evidence.length ? `最近学习证据：\n${evidence.join('\n')}` : '',
    facts.length ? `已有记忆事实（不要重复）：\n${facts.join('\n')}` : '',
    '请只整理能从上述记录中直接推断的候选事实，不要泛泛而谈。',
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

export function buildRuleCandidates(context = {}) {
  const out = [];
  const skills = Array.isArray(context.skills) ? context.skills : [];
  const evidence = Array.isArray(context.evidence) ? context.evidence : [];
  const weak = skills.filter((skill) => Number(skill.mastery) < 0.55).slice(0, 2);
  for (const skill of weak) {
    if (!skill.skill) continue;
    const ids = evidence
      .filter((item) => item.skill === skill.skill)
      .map((item) => item.id)
      .filter(Boolean)
      .slice(0, 8);
    out.push({
      domain: 'learning',
      key: `薄弱点：${skill.skill}`.slice(0, 80),
      value: `「${skill.skill}」目前掌握度约 ${pct(skill.mastery)}，建议先用具体例子复习，再安排 3-5 道短练习。`,
      confidence: 0.6,
      evidenceIds: ids,
    });
  }
  const withError = skills.find((skill) => (skill.errorPatterns || []).length);
  if (withError) {
    const pattern = withError.errorPatterns[0];
    const ids = evidence
      .filter((item) => item.skill === withError.skill && item.errorType === pattern)
      .map((item) => item.id)
      .filter(Boolean)
      .slice(0, 8);
    out.push({
      domain: 'learning',
      key: `错因：${withError.skill}`.slice(0, 80),
      value: `在「${withError.skill}」练习中常出现${ERROR_LABELS[pattern] || pattern}，讲解时可以重点拆解这一步。`,
      confidence: 0.62,
      evidenceIds: ids,
    });
  }
  return out;
}

function factKey(fact) {
  return `${fact.domain}:${fact.key}`.toLowerCase();
}

/**
 * 从学习记录生成候选记忆事实。
 * 优先让模型基于证据整理；模型不可用或返回不可解析时，用可解释规则兜底。
 */
export async function generateFactCandidates(learner, { limit = MAX_CANDIDATES } = {}) {
  if (!learner?.id) throw fail('learner_required', '缺少孩子');
  const context = learnerContext(learner, { type: 'memory.candidates' });
  const evidenceIds = (context.evidence || []).map((item) => item.id).filter(Boolean);
  const existing = listFacts(learner.id);
  const existingKeys = new Set(existing.map(factKey));
  const hasRecords = Boolean((context.skills || []).length || (context.evidence || []).length);
  if (!hasRecords) {
    return {
      generated: 0,
      engine: 'none',
      reason: 'no_records',
      candidates: [],
    };
  }

  let engine = 'rules';
  let proposed = [];
  if (modelStatus().usable) {
    try {
      const prompt = buildFactCandidatePrompt({ learner, context, existingFacts: existing });
      const raw = await chat({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.2,
        timeoutMs: 60000,
        trace: {
          feature: 'memory_candidates',
          learnerId: learner.id,
          learnerName: learner.name,
        },
      });
      if (raw) {
        proposed = parseFactCandidates(raw, { evidenceIds });
        if (proposed.length) engine = 'ai';
      }
    } catch {
      // 模型不可用时不影响家长继续生成，规则兜底。
    }
  }
  if (!proposed.length) proposed = buildRuleCandidates(context);

  const created = [];
  const take = Math.max(1, Math.min(MAX_CANDIDATES, Number(limit) || MAX_CANDIDATES));
  for (const candidate of proposed) {
    if (created.length >= take) break;
    const key = factKey(candidate);
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    const id = upsertFact({
      learnerId: learner.id,
      domain: candidate.domain,
      key: candidate.key,
      value: candidate.value,
      confidence: candidate.confidence,
      status: 'candidate',
      source: engine === 'ai' ? 'ai' : 'rules',
      evidenceIds: candidate.evidenceIds || [],
    });
    if (id) created.push(id);
  }

  return {
    generated: created.length,
    engine,
    reason: created.length ? '' : 'duplicates',
    candidates: created,
  };
}
