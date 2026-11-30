import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || 'http://127.0.0.1:8095';
const ADMIN_PW = process.argv[3] || 'accept123';
const ADMIN_USER = process.argv[4] || 'admin';
const MODEL_URL_HOST = process.env.MODEL_URL_HOST || '127.0.0.1';
const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
let n = 0;
const ok = (cond, name, extra = '') => {
  if (!cond) throw new Error(`FAIL ${name} ${extra}`);
  console.log(`  ✓ ${name}${extra ? ` · ${extra}` : ''}`); n += 1;
};
async function api(method, path, { token, body, form, expect = 200 } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + path, { method, headers, body: payload });
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (res.status !== expect) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return { status: res.status, data, headers: res.headers };
}

let captured = null;
const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    try { captured = JSON.parse(raw); } catch { captured = { raw }; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        subject: '数学', title: 'AI 识别的作业',
        questions: [{ text: '25 + 37 =' }, { text: '84 - 29 =' }, { text: '46 + 28 =' }],
      }) } }],
      usage: { prompt_tokens: 800, completion_tokens: 120 },
    }));
  });
});
await new Promise((resolve) => mock.listen(0, '0.0.0.0', resolve));
const modelPort = mock.address().port;

const status = await api('GET', '/api/setup/status');
if (!status.data.needsSetup) {
  console.error('验收库已经初始化过，请换一个空 DATA_DIR 后重试。');
  process.exit(1);
}
const setup = await api('POST', '/api/setup', { body: { username: ADMIN_USER, password: ADMIN_PW, mode: 'family', childName: '小识', grade: '三年级', term: '上', edition: '人教版' } });
const token = setup.data.token;
const learner = (await api('GET', '/api/learners', { token })).data[0];

const noModel = new FormData();
noModel.append('file', new Blob([fs.readFileSync(fixture('homework-ocr.png'))], { type: 'image/png' }), 'homework.png');
const rejected = await api('POST', `/api/learners/${learner.id}/homework/import`, { token, form: noModel, expect: 503 });
ok(rejected.data.error === 'homework_parse_failed' && String(rejected.data.message).includes('大模型'),
  '未配置模型时明确要求先配置，不再用 OCR 假装 AI 解析');

await api('PUT', '/api/parent/models', {
  token,
  body: {
    currentId: 'prov_ai_parse',
    providers: [{
      id: 'prov_ai_parse', name: 'AI 解析验收模型', protocol: 'openai-completions',
      baseUrl: `http://${MODEL_URL_HOST}:${modelPort}`, apiKey: 'mock-key',
      models: [{ id: 'mock-vision-model', maxTokens: 4096 }], currentModel: 'mock-vision-model', enabled: true,
    }],
  },
});
const health = (await api('GET', '/api/health')).data;
ok(health.model.usable === true, 'AI 解析模型已配置');

for (const [file, type, label] of [
  [fixture('homework-ocr.png'), 'image/png', '作业照片'],
  [fixture('homework-ocr.pdf'), 'application/pdf', '扫描 PDF'],
]) {
  captured = null;
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(file)], { type }), file.split('/').pop());
  form.append('scope', 'day');
  form.append('source', 'teacher');
  form.append('teacherName', '王老师');
  form.append('aiHelpEnabled', '1');
  const out = (await api('POST', `/api/learners/${learner.id}/homework/import`, { token, form, expect: 201 })).data;
  const userContent = captured?.messages?.find((m) => m.role === 'user')?.content;
  const imageParts = Array.isArray(userContent) ? userContent.filter((part) => part?.type === 'image_url') : [];
  const userText = Array.isArray(userContent)
    ? userContent.filter((part) => part?.type === 'text').map((part) => part.text || '').join('')
    : String(userContent || '');
  ok(imageParts.length >= 1, `${label} 由 AI 直接读取图片`, `${imageParts.length} 张`);
  ok(!userText.includes('作业文本：'), `${label} 请求中不附带 OCR 文本`);
  ok(out.subject === '数学' && out.title === 'AI 识别的作业', `${label} 使用 AI 返回的学科与标题`, `${out.subject}/${out.title}`);
  ok(out.questions.length === 3, `${label} 拆出题目`, `${out.questions.length} 题`);
  ok(out.questions.map((q) => q.text.replace(/\s/g, '')).join('|') === '25+37=|84-29=|46+28=', `${label} 题目内容正确`);
  ok(out.hasOriginal === true && out.aiHelpEnabled === true, `${label} 保留原文件与 AI 开关`);
  const fileRes = await fetch(`${BASE}/api/homework/${out.id}/file?token=${encodeURIComponent(token)}`);
  ok(fileRes.status === 200, `${label} 原文件可下载`, fileRes.headers.get('content-type'));
}
console.log(`\n通过 ${n} 项，失败 0 项（AI 解析）`);
mock.close();
