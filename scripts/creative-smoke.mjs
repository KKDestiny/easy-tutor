import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-creative-'));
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
      title: '认识分数 · 微课',
      scenes: [
        { title: '分披萨', narration: '把一块披萨平均分成 4 份。', visual: '披萨被切成四等份，其中一份高亮。', duration: 12 },
        { title: '写分数', narration: '涂色的 1 份，就是四分之一。', visual: '分数 1/4 从披萨上飞出来。', duration: 15 },
        { title: '轮到你了', narration: '如果涂 3 份呢？先自己说。', visual: '披萨空白，等待孩子作答。', duration: 10 },
        { title: '坏分镜' },
      ],
    }) + '\n```';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: json.model || 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 70, completion_tokens: 50, total_tokens: 120 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8090, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const {
  deleteCreativeProject, fallbackCreativeProject, generateCreativeProject, getCreativeProject,
  listCreativeProjects, normalizeCreativeProject,
} = await import('../server/src/creative.js');

const now = new Date().toISOString();
try {
  db.prepare('INSERT INTO learners(id,name,initial,grade,term,edition,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('lrn_creative', '小明', '小', '三年级', '上', '人教版', now);
  saveLlmSettings({
    currentId: 'prov_creative',
    providers: [{
      id: 'prov_creative', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8090/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });

  const fallback = fallbackCreativeProject('认识分数', { subject: '数学', grade: '三年级' });
  ok(fallback.scenes.length === 4 && fallback.title.includes('认识分数'), '本地分镜模板');
  ok(fallback.scenes.every((scene) => scene.narration && scene.visual && scene.duration > 0), '兜底分镜字段完整');

  const normalized = normalizeCreativeProject({
    title: '分数',
    scenes: [
      { title: '一', narration: '旁白', visual: '画面', duration: 999 },
      { title: '坏', narration: '', visual: '' },
    ],
  }, '分数');
  ok(normalized.scenes.length === 1, '过滤空分镜');
  ok(normalized.scenes[0].duration === 120, '时长上限收敛到 120 秒');

  const project = await generateCreativeProject({
    topic: '认识分数', subject: '数学', grade: '三年级', learnerId: 'lrn_creative', owner: 'admin',
  });
  ok(project.generatedBy === 'llm', '分镜生成走模型');
  ok(project.scenes.length === 3, '过滤无效分镜后保留 3 个');
  ok(project.totalDuration === 37, '总时长汇总', String(project.totalDuration));
  ok(project.title.includes('认识分数'), '项目标题');
  ok(prompts[0]?.messages?.[1]?.content.includes('认识分数'), 'prompt 包含主题');
  ok(getCreativeProject(project.id)?.scenes.length === 3, '项目可回读');
  ok(listCreativeProjects({ learnerId: 'lrn_creative' }).length === 1, '项目列表按孩子过滤');

  await throwsCode(() => generateCreativeProject({ topic: '  ' }), 'topic_required', '空主题被拒绝');
  await throwsCode(
    () => generateCreativeProject({ topic: '分数', learnerId: 'missing' }),
    'learner_not_found',
    '不存在的孩子被拒绝',
  );

  saveLlmSettings({ currentId: null, providers: [] });
  const local = await generateCreativeProject({ topic: '认识钟表', subject: '数学' });
  ok(local.generatedBy === 'template' && local.scenes.length === 4, '无模型回退本地分镜');
  ok(local.warning.includes('没有可用模型'), '无模型有明确提示');

  ok(deleteCreativeProject(project.id), '可删除项目');
  ok(getCreativeProject(project.id) === null, '删除后不可回读');
  ok(deleteCreativeProject('missing') === false, '删除不存在项目返回 false');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
