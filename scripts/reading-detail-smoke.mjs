import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-reading-detail-'));
const PORT = 18099;
const BASE = `http://127.0.0.1:${PORT}`;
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

const child = spawn(process.execPath, ['--experimental-sqlite', 'src/index.js'], {
  cwd: new URL('../server/', import.meta.url).pathname,
  env: {
    ...process.env,
    DATA_DIR: dir,
    DB_PATH: join(dir, 'easy-tutor.db'),
    SCHOOL_DB_PATH: join(dir, 'school.db'),
    PORT: String(PORT),
    HOST: '127.0.0.1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
child.stdout.on('data', (chunk) => { serverLog += chunk; });
child.stderr.on('data', (chunk) => { serverLog += chunk; });

async function waitFor(url, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* ignore */ }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`服务未就绪: ${url}\n${serverLog.slice(-2000)}`);
}

async function jsonFetch(path, { method = 'GET', token = '', body } = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { res, data, text };
}

try {
  await waitFor(`${BASE}/api/setup/status`);
  const setup = await jsonFetch('/setup', {
    method: 'POST',
    body: {
      username: 'readingadmin', password: 'accept123', mode: 'family',
      childName: '小读', grade: '三年级', term: '上', edition: '人教版',
    },
  });
  ok(setup.res.ok, '初始化成功', setup.text.slice(0, 160));
  const token = setup.data.token;

  const form = new FormData();
  form.append('kind', 'reading');
  form.append('file', new Blob([
    '第一章 星球\n小王子住在很小的星球上，每天给玫瑰浇水。\n\n第二章 出发\n他离开星球，去拜访别的星球。\n',
  ], { type: 'text/plain' }), '小王子.txt');
  const previewRes = await fetch(`${BASE}/api/imports/preview`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const preview = await previewRes.json();
  ok(previewRes.ok, '课外书预览成功', JSON.stringify(preview).slice(0, 160));

  const commit = await jsonFetch('/imports/commit', {
    method: 'POST',
    token,
    body: {
      jobId: preview.jobId, title: '小王子', author: '圣埃克苏佩里',
      band: '3-4 年级', mode: '复述模式',
    },
  });
  ok(commit.res.ok, '课外书导入成功', commit.text.slice(0, 160));
  const bookId = commit.data.bookId;

  const detail = await jsonFetch(`/reading/${bookId}`, { token });
  ok(detail.res.ok && detail.data.chapterTitles?.length, '详情接口返回章节标题');
  ok(detail.data.title === '小王子', '详情接口返回书名');

  const chapter = await jsonFetch(`/reading/${bookId}/chapter/0`, { token });
  ok(chapter.res.ok && chapter.data.text.includes('小王子'), '章节正文可读');

  const updated = await jsonFetch(`/reading-library/${bookId}`, {
    method: 'PATCH', token,
    body: { title: '小王子（导读版）', author: '安托万', mode: '讨论模式' },
  });
  ok(updated.res.ok, '书籍信息更新成功', updated.text.slice(0, 160));
  ok(updated.data.title === '小王子（导读版）', '书名已更新');
  ok(updated.data.author === '安托万', '作者已更新');
  ok(updated.data.mode === '讨论模式', '讲法已更新');

  const moved = await jsonFetch(`/reading-library/${bookId}`, {
    method: 'PATCH', token, body: { band: '5-6 年级' },
  });
  ok(moved.res.ok && moved.data.band === '5-6 年级', '学段已更新');
  ok(moved.data.groupId === '', '换学段后清空旧文件夹');

  const badMode = await jsonFetch(`/reading-library/${bookId}`, {
    method: 'PATCH', token, body: { mode: '不存在模式' },
  });
  ok(badMode.res.status === 400, '非法讲法被拒绝');

  const badBand = await jsonFetch(`/reading-library/${bookId}`, {
    method: 'PATCH', token, body: { band: '大学' },
  });
  ok(badBand.res.status === 400, '非法学段被拒绝');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 300));
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
