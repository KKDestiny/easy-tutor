import { db, nowIso, uid } from './db.js';
import { chat, modelStatus } from './llm.js';
import { kbRetrieve, learnerScope } from './kb/index.js';
import { learnerContext } from './learner/memory.js';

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

export function buildResearchPlan(query) {
  const topic = clean(query, 200);
  return [
    { key: 'concept', title: '核心概念', query: `${topic} 核心概念 定义` },
    { key: 'evidence', title: '教材依据', query: `${topic} 教材 例子 方法` },
    { key: 'practice', title: '常见错误与练习', query: `${topic} 常见错误 练习` },
  ];
}

function dedupeCitations(citations) {
  const seen = new Set();
  const out = [];
  for (const citation of citations) {
    const key = citation.chunkId || `${citation.sourceId}|${citation.locator?.page || ''}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(citation);
  }
  return out;
}

export function collectResearchEvidence(query, filters = {}, scope = null) {
  const plan = buildResearchPlan(query);
  const steps = [];
  const citations = [];
  const blocks = [];
  for (const step of plan) {
    let out = { items: [], context: '', citations: [] };
    try {
      out = kbRetrieve(step.query, filters, { usedIn: 'research', limit: 4, budgetChars: 1800, scope });
    } catch (e) {
      steps.push({ ...step, resultCount: 0, error: e.message });
      continue;
    }
    steps.push({ ...step, resultCount: out.items.length });
    if (out.context) blocks.push(`## ${step.title}\n${out.context}`);
    for (const citation of out.citations) citations.push({ ...citation, step: step.key });
  }
  return {
    plan: steps,
    context: blocks.join('\n\n').slice(0, 12000),
    citations: dedupeCitations(citations).slice(0, 24),
  };
}

export function buildResearchPrompt({ query, evidence, learner } = {}) {
  const facts = (learner?.memory?.facts || []).map((fact) => fact.value).filter(Boolean);
  const system = `你是「易生花」的研究助理，为家长/教师整理一份可核验的教学研究简报。
规则：
- 只基于给定教材/课标材料，不补充没有出处的结论；找不到证据就明确写“材料中没有找到”。
- 报告要有摘要、关键结论、教材依据、教学建议、待验证问题五部分。
- 引用用【来源：标题｜页码】的形式，引用内容必须来自材料原文。
- 不给孩子贴标签，不写与教学无关的内容。`;
  const user = [
    `研究问题：${query}`,
    learner ? `学生：${learner.name || ''}（${learner.grade || ''}${learner.term || ''}学期）` : '',
    facts.length ? `已确认的学习偏好：${facts.join('；')}` : '',
    `检索到的材料：\n${evidence.context || '（没有检索到材料）'}`,
    '请输出 Markdown 研究报告，控制在 1200 字以内。',
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

export function fallbackReport({ query, evidence } = {}) {
  const citations = evidence?.citations || [];
  const lines = [
    `# ${query}`,
    '',
    '## 摘要',
    citations.length
      ? `在知识库中找到 ${citations.length} 条可回查依据，下面按证据整理，未扩展知识库之外的内容。`
      : '知识库中没有找到直接依据，本报告只列出需要补充检索的方向。',
    '',
    '## 关键结论',
  ];
  if (!citations.length) {
    lines.push('- 当前教材/课标材料不足，暂时不能形成可靠结论。');
    lines.push('- 建议先补充对应课时的教材块或知识卡，再重新研究。');
  } else {
    lines.push(`- 已覆盖 ${(evidence.plan || []).filter((step) => step.resultCount > 0).length} 个检索角度。`);
    lines.push('- 结论以教材原文和课标条目为准，不使用未标注来源的推断。');
  }
  lines.push('', '## 教材依据');
  for (const citation of citations.slice(0, 8)) {
    const locator = citation.locator?.page || citation.locator?.ref || '';
    lines.push(`- 【来源：${citation.sourceTitle || citation.kind}${locator ? `｜${locator}` : ''}】${String(citation.quote || '').slice(0, 160)}`);
  }
  if (!citations.length) lines.push('- 暂无。');
  lines.push('', '## 教学建议');
  lines.push('- 先用教材原句确认概念，再让孩子用自己的话复述。');
  lines.push('- 把检索到的例子改成一个追问，先让孩子预测，再核对原文。');
  lines.push('- 如果两次以上出现同类错误，回到对应课时补一块知识卡。');
  lines.push('', '## 待验证问题');
  lines.push('- 这些结论是否覆盖了本班/本孩子的实际错误类型？');
  lines.push('- 是否需要补充练习或课标条目来增强证据？');
  return lines.join('\n');
}

export async function runResearch({
  query, learnerId = '', subject = '', grade = '', term = '', edition = '', owner = '',
} = {}) {
  const text = clean(query, 500);
  if (!text) throw fail('query_required', '请输入研究问题');
  const learner = learnerId ? db.prepare('SELECT * FROM learners WHERE id=?').get(learnerId) : null;
  if (learnerId && !learner) throw fail('learner_not_found', '孩子不存在');
  let memory = null;
  if (learner) {
    try { memory = learnerContext(learner, { type: 'research' }); } catch { memory = null; }
  }
  const evidence = collectResearchEvidence(text, {
    subject: subject || '',
    grade: grade || learner?.grade || '',
    term: term || learner?.term || '',
    edition: edition || learner?.edition || '',
  }, learner ? learnerScope(learner) : null);
  let report = '';
  let generatedBy = 'template';
  let warning = '';
  if (modelStatus().usable && evidence.context) {
    try {
      const prompt = buildResearchPrompt({ query: text, evidence, learner: { ...(learner || {}), memory } });
      report = await chat({
        system: prompt.system,
        user: prompt.user,
        temperature: 0.3,
        timeoutMs: 150000,
        trace: {
          feature: 'research',
          learnerId: learner?.id || null,
          learnerName: learner?.name || '',
          refId: learner?.id || 'research',
          refTitle: learner?.name || '深度研究',
          meta: { query: text, subject },
        },
      });
      generatedBy = 'llm';
    } catch (e) {
      warning = e.message || '研究生成失败';
      report = fallbackReport({ query: text, evidence });
    }
  } else {
    report = fallbackReport({ query: text, evidence });
    warning = modelStatus().usable ? '没有检索到可用于研究的材料，已输出待补充方向' : '当前没有可用模型，已输出本地证据简报';
  }
  const id = uid('rr_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO research_reports(
       id,learner_id,owner,query,subject,grade,term,edition,plan,report,citations,status,generated_by,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, learner?.id || '', clean(owner, 80), text, clean(subject, 40),
    clean(grade || learner?.grade || '', 40), clean(term || learner?.term || '', 20),
    clean(edition || learner?.edition || '', 40), JSON.stringify(evidence.plan),
    clean(report, 40_000), JSON.stringify(evidence.citations),
    generatedBy === 'llm' ? 'done' : 'fallback', generatedBy, now, now,
  );
  return {
    id,
    query: text,
    report,
    plan: evidence.plan,
    citations: evidence.citations,
    status: generatedBy === 'llm' ? 'done' : 'fallback',
    generatedBy,
    warning,
    learner: learner ? { id: learner.id, name: learner.name, grade: learner.grade } : null,
    createdAt: now,
  };
}

function summary(row) {
  return {
    id: row.id,
    learnerId: row.learner_id,
    query: row.query,
    subject: row.subject,
    grade: row.grade,
    term: row.term,
    status: row.status,
    generatedBy: row.generated_by,
    citationCount: parseJson(row.citations, []).length,
    createdAt: row.created_at,
  };
}

export function listResearchReports({ limit = 40, learnerId = '' } = {}) {
  const clauses = [];
  const params = [];
  if (learnerId) { clauses.push('learner_id=?'); params.push(learnerId); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return db.prepare(
    `SELECT * FROM research_reports ${where} ORDER BY created_at DESC LIMIT ?`,
  ).all(...params, Math.min(100, Math.max(1, Number(limit) || 40))).map(summary);
}

export function getResearchReport(id) {
  const row = db.prepare('SELECT * FROM research_reports WHERE id=?').get(String(id || ''));
  if (!row) return null;
  return {
    ...summary(row),
    report: row.report,
    plan: parseJson(row.plan, []),
    citations: parseJson(row.citations, []),
    updatedAt: row.updated_at,
  };
}
