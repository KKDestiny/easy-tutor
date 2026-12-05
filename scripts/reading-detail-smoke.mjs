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
  ok(detail.data.fileSize > 0, '详情接口返回文件大小', String(detail.data.fileSize));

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

  // GBK 编码 TXT：预览应按 gb18030 解码，章节正文不能是乱码
  const gbkHex = 'b5dad2bbd5c220d0c7c7f20ad0a1cdf5d7d3d7a1d4dabadcd0a1b5c4d0c7c7f2c9cfa3acc3bfccecb8f8c3b5b9e5bdbdcbaea1a30a0ab5dab6fed5c220b3f6b7a20acbfbc0ebbfaad0c7c7f2a3acc8a5b0ddb7c3b1f0b5c4d0c7c7f2a1a30a';
  const gbkForm = new FormData();
  gbkForm.append('kind', 'reading');
  gbkForm.append('file', new Blob([Buffer.from(gbkHex, 'hex')], { type: 'text/plain' }), '小王子GBK.txt');
  const gbkPreviewRes = await fetch(`${BASE}/api/imports/preview`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: gbkForm,
  });
  const gbkPreview = await gbkPreviewRes.json();
  ok(gbkPreviewRes.ok, 'GBK 课外书预览成功', JSON.stringify(gbkPreview).slice(0, 200));
  ok(gbkPreview.encoding === 'gb18030', 'GBK 编码被识别为 gb18030', gbkPreview.encoding);
  ok(gbkPreview.chapters?.[0]?.title?.includes('第一章'), 'GBK 章节标题正常', JSON.stringify(gbkPreview.chapters?.[0]));

  const gbkCommit = await jsonFetch('/imports/commit', {
    method: 'POST', token,
    body: {
      jobId: gbkPreview.jobId, title: '小王子GBK', author: '圣埃克苏佩里',
      band: '3-4 年级', mode: '复述模式',
    },
  });
  ok(gbkCommit.res.ok, 'GBK 课外书导入成功', gbkCommit.text.slice(0, 160));

  const gbkChapter = await jsonFetch(`/reading/${gbkCommit.data.bookId}/chapter/0`, { token });
  ok(gbkChapter.res.ok && gbkChapter.data.text.includes('小王子'), 'GBK 章节正文可读', gbkChapter.text.slice(0, 120));

  const gbkTextRes = await fetch(`${BASE}/api/reading/${gbkCommit.data.bookId}/text`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const gbkText = await gbkTextRes.text();
  ok(gbkTextRes.ok && gbkText.includes('小王子'), '原文接口返回解码后的 UTF-8 文本');

  const reparse = await jsonFetch(`/reading/${gbkCommit.data.bookId}/reparse`, {
    method: 'POST', token, body: {},
  });
  ok(reparse.res.ok && reparse.data.chapters >= 2, '重新解析正文成功', reparse.text.slice(0, 160));

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} catch (e) {
  console.error(serverLog.slice(-4000));
  throw e;
} finally {
  child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 300));
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
