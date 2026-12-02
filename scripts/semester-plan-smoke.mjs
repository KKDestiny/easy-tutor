import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-semester-plan-'));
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
    const content = '```json\n' + JSON.stringify({
      goals: [
        { subject: '数学', title: '20 以内进位加法正确率 90%', measure: '每周复测' },
        { subject: '语文', title: '完成 8 个单元识字', measure: '单元测' },
        { subject: '习惯', title: '每天阅读 20 分钟', measure: '每周 5 天' },
        { subject: '数学', title: '20 以内进位加法正确率 90%', measure: '重复项' },
        { subject: '英语', title: '', measure: '空目标' },
      ],
    }) + '\n```';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 70, completion_tokens: 45, total_tokens: 115 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8088, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const {
  addSemesterGoal, deleteSemesterGoal, generateSemesterPlan, getSemesterPlan,
  parsePlanGoals, updateSemesterGoal,
} = await import('../server/src/semesterPlan.js');

const now = new Date().toISOString();
try {
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,subjects,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run('lrn_plan', '小明', '小', '一年级', '上', '人教版', JSON.stringify([{ key: '语文', on: true }, { key: '数学', on: true }]), now);
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_plan');

  const empty = getSemesterPlan(learner);
  ok(empty.stats.total === 0 && empty.goals.length === 0, '没有目标时返回空计划');
  ok(empty.title.includes('一年级') && empty.title.includes('上'), '计划标题包含年级学期');

  const first = addSemesterGoal(learner, { subject: '数学', title: '进位加法正确率 90%', measure: '每周复测' });
  ok(first.stats.total === 1 && first.stats.done === 0, '新增目标进入待完成');
  const second = addSemesterGoal(learner, { subject: '习惯', title: '每天阅读 20 分钟' });
  ok(second.stats.total === 2, '可连续新增目标');
  throwsCode(() => addSemesterGoal(learner, { title: '  ' }), 'goal_title_required', '空目标被拒绝');

  const goalId = first.goals[0].id;
  const done = updateSemesterGoal(learner, goalId, { done: true });
  ok(done.stats.done === 1 && done.stats.percent === 50, '勾选目标更新完成率和成就率', JSON.stringify(done.stats));
  ok(done.goals.find((goal) => goal.id === goalId).completedAt, '完成时间落库');
  const restored = updateSemesterGoal(learner, goalId, { done: false });
  ok(restored.stats.done === 0 && !restored.goals.find((goal) => goal.id === goalId).completedAt, '取消勾选恢复待完成');
  const deleted = deleteSemesterGoal(learner, second.goals[1].id);
  ok(deleted.stats.total === 1, '删除目标后数量减少');

  const fake = '{"goals":[{"subject":"数学","title":"目标 A"},{"subject":"数学","title":"目标 A"},{"subject":"英语","title":""}]}';
  const parsed = parsePlanGoals(fake);
  ok(parsed.length === 1 && parsed[0].title === '目标 A', '解析并去重 AI 目标');
  ok(parsePlanGoals('not json').length === 0, '非 JSON 返回空');

  db.prepare('INSERT INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run('tb_plan', '一年级', '上', '数学', '人教版', '数学一上', '2026', 3, '[]', '{}', 'test', 'ready', now);
  db.prepare('INSERT INTO lessons(id,textbook_id,unit,no,title,page_from,page_to,seq) VALUES(?,?,?,?,?,?,?,?)')
    .run('ls_plan', 'tb_plan', '一', '1', '9加几', 'P1', 'P2', 1);
  db.prepare("INSERT INTO progress(learner_id,lesson_id,status,stars,updated_at) VALUES(?,?,?,?,?)")
    .run('lrn_plan', 'ls_plan', 'done', 2, now);

  saveLlmSettings({
    currentId: 'prov_plan',
    providers: [{
      id: 'prov_plan', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8088/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });
  const generated = await generateSemesterPlan(learner, { brief: '每天 30 分钟，先补数学' });
  ok(generated.generatedBy === 'llm', 'AI 生成学期计划');
  ok(generated.goals.length === 3, '保留有效 AI 目标并去重', String(generated.goals.length));
  ok(generated.goals.filter((goal) => goal.done).length === 0, 'AI 生成目标默认待完成');
  ok(prompts[0]?.messages?.[1]?.content.includes('每天 30 分钟'), 'AI prompt 包含家长补充');

  const kept = updateSemesterGoal(learner, generated.goals[0].id, { done: true });
  const regenerated = await generateSemesterPlan(learner, { brief: '继续' });
  ok(regenerated.goals.some((goal) => goal.done), '重新生成保留已完成目标');
  ok(regenerated.goals.filter((goal) => !goal.done).length >= 3, '重新生成补充新的待完成目标');

  saveLlmSettings({ currentId: null, providers: [] });
  const fallback = await generateSemesterPlan(learner, { brief: '无模型' });
  ok(fallback.generatedBy === 'template' && fallback.warning.includes('没有可用模型'), '无模型回退本地计划');
  ok(fallback.goals.length >= 3, '本地计划仍有可执行目标');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
