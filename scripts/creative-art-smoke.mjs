import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-creative-art-'));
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

const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const svg = `<svg viewBox="0 0 800 450" onload="alert(1)">
      <script>alert('x')</script>
      <rect x="10" y="10" width="200" height="100" fill="#f5b544"/>
      <a href="javascript:alert(2)"><text x="40" y="200">分镜插图</text></a>
      <foreignObject><div>bad</div></foreignObject>
    </svg>`;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      id: 'mock', object: 'chat.completion', model: 'mock',
      choices: [{ index: 0, message: { role: 'assistant', content: svg }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 40, completion_tokens: 40, total_tokens: 80 },
    }));
  });
});
await new Promise((resolve) => mock.listen(8089, '127.0.0.1', resolve));

const { db } = await import('../server/src/db.js');
const { saveLlmSettings } = await import('../server/src/llm.js');
const { fallbackCreativeProject } = await import('../server/src/creative.js');
const { generateSceneArt, sanitizeSvg } = await import('../server/src/creativeArt.js');

const now = new Date().toISOString();
try {
  const bad = sanitizeSvg('<svg><script>alert(1)</script><rect onload="x" width="10"/><a href="javascript:x">x</a></svg>');
  ok(!bad.includes('script') && !bad.includes('onload') && !bad.includes('javascript:'), 'SVG sanitizer 移除危险内容', bad);
  ok(bad.includes('viewBox'), '缺少 viewBox 时自动补全');
  ok(!sanitizeSvg('not svg') && !sanitizeSvg('<svg>' + 'x'.repeat(40_000) + '</svg>'), '非 SVG/超长内容被拒绝');

  saveLlmSettings({ currentId: null, providers: [] });
  const project = fallbackCreativeProject('认识分数', { subject: '数学' });
  const id = 'cp_art';
  db.prepare(
    `INSERT INTO creative_projects(id,owner,learner_id,title,topic,subject,grade,kind,scenes,status,generated_by,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, 'admin', '', project.title, '认识分数', '数学', '三年级', 'video', JSON.stringify(project.scenes), 'fallback', 'template', now, now);

  saveLlmSettings({
    currentId: 'prov_art',
    providers: [{
      id: 'prov_art', name: 'Mock', protocol: 'openai-completions',
      baseUrl: 'http://127.0.0.1:8089/v1', apiKey: 'sk-mock', currentModel: 'mock-model',
      enabled: true, headers: [], models: [{ id: 'mock-model', contextWindow: 128000, maxTokens: 4096 }],
    }],
  });
  const art = await generateSceneArt(id, 0);
  ok(art.generatedBy === 'llm', '分镜插图走模型');
  ok(art.svg.includes('<rect') && art.svg.includes('分镜插图'), '保留合法 SVG 内容');
  ok(!art.svg.includes('script') && !art.svg.includes('onload') && !art.svg.includes('foreignObject'), '模型 SVG 被清洗');
  ok(art.dataUrl.startsWith('data:image/svg+xml;base64,'), '返回可直接展示的 data URL');
  const row = db.prepare('SELECT scenes FROM creative_projects WHERE id=?').get(id);
  const scenes = JSON.parse(row.scenes);
  ok(scenes[0].svg === art.svg && scenes[0].svgGeneratedBy === 'llm', '插图写回项目分镜');

  await throwsCode(() => generateSceneArt('missing', 0), 'project_not_found', '项目不存在被拒绝');
  await throwsCode(() => generateSceneArt(id, 99), 'scene_not_found', '分镜不存在被拒绝');

  saveLlmSettings({ currentId: null, providers: [] });
  const fallback = await generateSceneArt(id, 1);
  ok(fallback.generatedBy === 'template' && fallback.svg.includes('<svg'), '无模型回退本地 SVG');
  ok(fallback.svg.includes('<text') && fallback.svg.includes('教材里的关键句'), '兜底 SVG 带分镜文字');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  mock.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
