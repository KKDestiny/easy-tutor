import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-research-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

let passed = 0;
function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

async function throwsCode(fn, code, label) {
  try { await fn(); } catch (e) {
    ok(e.code === code, label, `${e.code}`);
    return;
  }
  ok(false, label, '没有抛出错误');
}

const prompts = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    let json = {};
    try { json = JSON.parse(body || '{}'); } catch { /* ignore */ }
    prompts.push(json);
    const content = '# 凑十法研究简报\n\n## 摘要\n教材用凑十法解释 9 加几。\n\n## 教材依据\n- 【来源：一年级数学（上）｜P6】先凑成十，再加剩下的数。\n\n## 教学建议\n先摆小棒，再写算式。';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 70, total_tokens: 190 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8093, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const {
  buildResearchPlan, collectResearchEvidence, fallbackReport, getResearchReport,
  listResearchReports, runResearch,
} = await import('../server/src/research.js');
const { syncAllSources } = await import('../server/src/kb/index.js');
const { upsertFact } = await import('../server/src/learner/memory.js');

const now = new Date().toISOString();
try {
  db.prepare(
    `INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'tb_research', '一年级', '上', '数学', '人教版', '一年级数学（上）', '2026', 1, '[]',
    JSON.stringify({
      P6: '9 加几：先凑成十，再加剩下的数。例如 9+7，把 7 分成 1 和 6，9+1=10，10+6=16。',
      P8: '练习：8+6，先想 8 加几等于 10，再把另一个数拆开。',
    }),
    'test', 'ready', now,
  );
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_research', 'tb_research', '第一单元', '1', '9加几', 'P6', 'P8', 1);
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_research', '小明', '小', '一年级', '上', '人教版', now);
  upsertFact({
    learnerId: 'lrn_research', domain: 'preference', key: 'explanation_style',
    value: '先摆小棒再写算式', confidence: 0.9, status: 'confirmed', source: 'parent',
  });
  syncAllSources();
  saveLlmSettings({
    currentId: 'prov_research',
    providers: [{
      id: 'prov_research', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8093/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const plan = buildResearchPlan('凑十法怎么教');
  ok(plan.length === 3, '研究计划 3 个检索角度');
  ok(plan[0].query.includes('核心概念') && plan[2].query.includes('常见错误'), '计划覆盖概念/依据/练习');

  const evidence = collectResearchEvidence('凑十法怎么教', {
    subject: '数学', grade: '一年级', term: '上', edition: '人教版',
  });
  ok(evidence.citations.length > 0, '多步检索收集到引用', String(evidence.citations.length));
  ok(evidence.context.includes('8+6') || evidence.context.includes('凑成十'), '证据上下文包含教材原文', JSON.stringify(evidence.context.slice(0, 300)));
  ok(evidence.plan.some((step) => step.resultCount > 0), '计划记录每步命中数');

  const out = await runResearch({
    query: '凑十法怎么教', learnerId: 'lrn_research', subject: '数学', owner: 'admin',
  });
  ok(out.status === 'done' && out.generatedBy === 'llm', '研究走模型并完成');
  ok(out.report.includes('凑十法研究简报'), '返回模型报告');
  ok(out.citations.length > 0, '报告带引用');
  ok(out.plan.length === 3, '保存研究计划');
  ok(prompts[0]?.messages?.[1]?.content.includes('先摆小棒再写算式'), '研究 prompt 带已确认偏好');
  const stored = getResearchReport(out.id);
  ok(stored?.report.includes('凑十法研究简报'), '报告可回查');
  ok(stored.citations[0].chunkId, '引用保留 chunkId');
  ok(listResearchReports().length === 1, '报告列表');

  const fallback = fallbackReport({ query: '没有资料的主题', evidence: { citations: [], plan: [] } });
  ok(fallback.includes('没有找到直接依据'), '无证据时明确说明');
  ok(fallback.includes('待验证问题'), '兜底报告包含待验证');

  saveLlmSettings({ currentId: null, providers: [] });
  const noModel = await runResearch({ query: '凑十法怎么教', subject: '数学' });
  ok(noModel.status === 'fallback' && noModel.generatedBy === 'template', '无模型回退本地证据简报');
  ok(noModel.warning.includes('没有可用模型'), '无模型有明确提示');
  ok(noModel.report.includes('教材依据'), '兜底报告包含教材依据');

  await throwsCode(() => runResearch({ query: '  ' }), 'query_required', '空研究问题被拒绝');
  await throwsCode(() => runResearch({ query: '凑十法', learnerId: 'missing' }), 'learner_not_found', '不存在的孩子被拒绝');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
