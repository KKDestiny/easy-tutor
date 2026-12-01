import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-media-study-'));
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
    const content = JSON.stringify({
      tasks: ['看之前先猜：水的三态会怎么变化？', '看到实验时暂停，记下温度变化。', '看完用自己的话说一遍水循环。'],
      reflectionPrompt: '哪个实验最让你意外？为什么？',
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 60, completion_tokens: 30, total_tokens: 90 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8091, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const {
  fallbackMediaPlan, generateMediaPlan, getMediaPlan, mediaStudySummary, normalizeMediaPlan, saveMediaProgress,
} = await import('../server/src/mediaStudy.js');
const { upsertFact } = await import('../server/src/learner/memory.js');

const now = new Date().toISOString();
try {
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_media', '小明', '小', '三年级', '上', '人教版', now);
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_media2', '小红', '小', '三年级', '上', '人教版', now);
  db.prepare(
    `INSERT INTO media_items(id,kind,group_id,title,description,source,url,file_path,file_name,file_type,file_size,duration,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'mi_water', 'video', '', '水的三态变化', '通过实验观察水、冰、水蒸气之间的转换。', 'link',
    'https://example.com/water', '', '', '', 0, 420, now, now,
  );
  const item = db.prepare('SELECT * FROM media_items WHERE id=?').get('mi_water');
  const learner = db.prepare('SELECT * FROM learners WHERE id=?').get('lrn_media');
  upsertFact({
    learnerId: 'lrn_media', domain: 'preference', key: 'media_style',
    value: '喜欢先看实验再听讲解', confidence: 0.9, status: 'confirmed', source: 'parent',
  });
  saveLlmSettings({
    currentId: 'prov_media',
    providers: [{
      id: 'prov_media', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8091/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const fallback = fallbackMediaPlan(item);
  ok(fallback.tasks.length === 3 && fallback.tasks.every((task) => !task.done), '本地兜底 3 个任务');
  ok(fallback.reflectionPrompt.includes('收获'), '兜底含反思问题');
  const normalized = normalizeMediaPlan({ tasks: ['任务一', '', '任务二'] }, item);
  ok(normalized.tasks.length === 2 && normalized.tasks[0].done === false, '规范化任务并过滤空项');

  const plan = await generateMediaPlan({ learner, item });
  ok(plan.generatedBy === 'llm', '学习任务走模型');
  ok(plan.tasks.length === 3 && plan.tasks[0].text.includes('水的三态'), '返回模型任务');
  ok(prompts[0]?.messages?.[1]?.content.includes('水的三态变化'), 'prompt 包含影音标题');
  ok(getMediaPlan('lrn_media', 'mi_water')?.tasks.length === 3, '任务按孩子落库');
  ok(getMediaPlan('lrn_media2', 'mi_water') === null, '另一个孩子没有任务');

  const firstId = plan.tasks[0].id;
  const progress = saveMediaProgress({
    learnerId: 'lrn_media', itemId: 'mi_water', checked: [firstId], reflection: '水蒸气遇到冷玻璃变成水滴。', complete: true,
  });
  ok(progress.tasks[0].done === true && progress.tasks[1].done === false, '勾选状态保存');
  ok(progress.reflection.includes('水蒸气') && Boolean(progress.completedAt), '反思与完成时间保存');
  const summary = mediaStudySummary('lrn_media');
  ok(summary.length === 1 && summary[0].completedAt, '学习记录可按孩子汇总');

  await throwsCode(() => generateMediaPlan({ learner, item: null }), 'item_required', '缺少影音内容被拒绝');
  await throwsCode(() => saveMediaProgress({ learnerId: 'lrn_media2', itemId: 'mi_water' }), 'plan_not_found', '没有任务不能保存进度');

  saveLlmSettings({ currentId: null, providers: [] });
  const fallbackPlan = await generateMediaPlan({ learner, item });
  ok(fallbackPlan.generatedBy === 'template' && fallbackPlan.warning.includes('没有可用模型'), '无模型回退本地任务');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
