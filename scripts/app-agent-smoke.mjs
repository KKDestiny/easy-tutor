import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-appagent-'));
process.env.DATA_DIR = dir;
process.env.DB_PATH = join(dir, 'easy-tutor.db');
process.env.SCHOOL_DB_PATH = join(dir, 'school.db');

const { loadPi } = await import('../server/src/agent/model.js');
const { buildAppTools } = await import('../server/src/appAgent/tools.js');
const { checkAppErrors, stagingDir, clearStaging } = await import('../server/src/appAgent/check.js');
const { runAppAgent } = await import('../server/src/appAgent/engine.js');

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

function resultOf(out) {
  const text = out?.content?.[0]?.text || '{}';
  return JSON.parse(text);
}

try {
  const pi = await loadPi();
  ok(Boolean(pi.defineTool), 'PI 定义工具可用');

  const staging = stagingDir('app_test');
  await mkdir(staging, { recursive: true });
  const tools = new Map(buildAppTools(pi, staging).map((tool) => [tool.name, tool]));
  ok(tools.size === 6, '注册 6 个应用工具', String(tools.size));
  for (const name of ['file_read', 'file_write', 'file_edit', 'file_glob', 'file_grep', 'check_app']) {
    ok(tools.has(name), `包含工具 ${name}`);
  }

  const html = '<!doctype html><html><head><link rel="stylesheet" href="css/style.css"></head><body><h1>口算</h1><script>console.log("ok")</script></body></html>';
  const writeHtml = resultOf(await tools.get('file_write').execute('1', { path: 'index.html', content: html }));
  ok(writeHtml.path === 'index.html', 'file_write 写入口文件');
  const writeCss = resultOf(await tools.get('file_write').execute('2', { path: 'css/style.css', content: 'body{font-family:sans-serif}' }));
  ok(writeCss.bytes > 0, 'file_write 自动建目录');

  const read = resultOf(await tools.get('file_read').execute('3', { path: 'index.html' }));
  ok(read.content.includes('口算'), 'file_read 读回内容');
  const edit = resultOf(await tools.get('file_edit').execute('4', { path: 'index.html', oldString: '口算', newString: '口算练习' }));
  ok(edit.path === 'index.html', 'file_edit 精确替换');
  const afterEdit = resultOf(await tools.get('file_read').execute('5', { path: 'index.html' }));
  ok(afterEdit.content.includes('口算练习'), 'file_edit 结果已写入');

  const glob = resultOf(await tools.get('file_glob').execute('6', { pattern: '**/*.css' }));
  ok(glob.files.includes('css/style.css'), 'file_glob 匹配 CSS');
  const grep = resultOf(await tools.get('file_grep').execute('7', { pattern: '口算练习' }));
  ok(grep.matches.some((m) => m.path === 'index.html'), 'file_grep 搜到内容');

  const check = resultOf(await tools.get('check_app').execute('8', {}));
  ok(check.ok === true, 'check_app 通过', JSON.stringify(check.errors));

  await writeFile(join(staging, 'bad.js'), 'function {', 'utf8');
  const badCheck = resultOf(await tools.get('check_app').execute('9', {}));
  ok(badCheck.ok === false && badCheck.errors.some((e) => e.includes('bad.js')), 'check_app 捕获 JS 语法错误');
  rmSync(join(staging, 'bad.js'));

  const traversal = resultOf(await tools.get('file_write').execute('10', { path: '../escape.txt', content: 'x' }));
  ok(Boolean(traversal.error), 'file_write 拒绝路径穿越', JSON.stringify(traversal));

  const errors = await checkAppErrors(staging);
  ok(errors.length === 0, 'checkAppErrors 直接调用通过', JSON.stringify(errors));

  let engineError = null;
  try {
    await runAppAgent({ app: { id: 'app_no_model', name: '测试' }, message: '做一个口算应用' });
  } catch (e) {
    engineError = e;
  }
  ok(Boolean(engineError), '无模型时引擎抛错');
  ok(/还没有配置|model/i.test(engineError.message), '无模型错误信息明确', engineError.message);

  await clearStaging('app_test');
  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
