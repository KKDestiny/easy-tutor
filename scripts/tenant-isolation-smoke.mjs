import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = mkdtempSync(join(tmpdir(), 'easy-tutor-tenant-'));
const PORT = 18095;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_PATH = join(dir, 'easy-tutor.db');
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
    DB_PATH,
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
      username: 'tenantadmin', password: 'accept123', mode: 'family',
      childName: '默认孩子', grade: '三年级', term: '上', edition: '人教版',
    },
  });
  ok(setup.res.ok, '默认租户初始化成功', setup.text.slice(0, 160));
  const defaultToken = setup.data.token;
  const defaultLearner = setup.data.learner.id;

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA busy_timeout=5000');
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  const missingTenant = tables
    .filter((row) => row.name !== 'tenants')
    .filter((row) => !db.prepare(`PRAGMA table_info(${row.name})`).all().some((col) => col.name === 'tenant_id'))
    .map((row) => row.name);
  ok(missingTenant.length === 0, '所有业务表都有 tenant_id', missingTenant.join('、'));
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 86400_000).toISOString();
  db.prepare("INSERT OR IGNORE INTO tenants(id,name,status,created_at) VALUES('tenant_b','租户 B','active',?)").run(now);
  db.prepare(
    `INSERT INTO learners(id,group_id,tenant_id,name,initial,grade,term,edition,daily_limit,used_minutes,hours,flags,subjects,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    'learner_b', '', 'tenant_b', '租户B孩子', 'B', '三年级', '上', '人教版', 30, 0,
    '["16:30","21:00"]', '{}', '[]', now,
  );
  db.prepare('INSERT INTO learner_groups(id,tenant_id,name,grade,sort,created_at) VALUES(?,?,?,?,?,?)')
    .run('group_b', 'tenant_b', '租户B班级', '三年级', 1, now);
  db.prepare(
    `INSERT INTO textbooks(id,tenant_id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('textbook_b', 'tenant_b', '三年级', '上', '数学', '人教版', '租户B数学', '人教版', 0, '[]', '{}', 'upload', 'ready', now);
  db.prepare(
    `INSERT INTO reading_library(id,tenant_id,title,author,band,group_id,mode,total,status,color,excerpt,question,chapters,sort,source,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('reading_b', 'tenant_b', '租户B课外书', '', '3-4 年级', '', '讨论模式', 0, 'pending', '#2B5CA8', '', '', '[]', 1, 'upload', now);
  db.prepare('INSERT INTO media_groups(id,tenant_id,kind,parent_id,name,stage,stages,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run('media_group_b', 'tenant_b', 'music', '', '租户B音乐', '', '[]', 1, now);
  db.prepare(
    `INSERT INTO messages(id,learner_id,tenant_id,category,sender_role,sender_name,recipient_role,title,body,meta,read_at,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('msg_b', 'learner_b', 'tenant_b', 'parent_note', 'parent', '租户B管理员', 'learner', '租户B留言', '只属于租户B', '{}', '', now);
  db.prepare(
    `INSERT INTO agent_runs(id,runtime,capability,space,tenant_id,learner_id,status,input,output,error,created_at,started_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run('run_b', 'native', 'tenant.test', 'family', 'tenant_b', 'learner_b', 'done', '{}', '{}', '', now, now);
  db.prepare(
    'INSERT INTO sessions(token,role,learner_id,user_id,tenant_id,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',
  ).run('tenant-b-token', 'parent', '', '', 'tenant_b', now, future);
  db.close();

  const tenantB = 'tenant-b-token';

  const defaultList = await jsonFetch('/learners', { token: defaultToken });
  ok(defaultList.res.ok, '默认租户读取孩子列表');
  ok(defaultList.data.some((item) => item.id === defaultLearner), '默认租户看到自己的孩子');
  ok(!defaultList.data.some((item) => item.id === 'learner_b'), '默认租户看不到租户B孩子');

  const tenantBList = await jsonFetch('/learners', { token: tenantB });
  ok(tenantBList.res.ok, '租户B读取孩子列表');
  ok(tenantBList.data.some((item) => item.id === 'learner_b'), '租户B看到自己的孩子');
  ok(!tenantBList.data.some((item) => item.id === defaultLearner), '租户B看不到默认租户孩子');

  const crossRead = await jsonFetch(`/learners/${defaultLearner}`, { token: tenantB });
  ok(crossRead.res.status === 403 || crossRead.res.status === 404, '租户B不能读取默认租户孩子');

  const defaultGroups = await jsonFetch('/learner-groups', { token: defaultToken });
  ok(defaultGroups.res.ok, '默认租户读取班级');
  ok(!defaultGroups.data.groups.some((item) => item.id === 'group_b'), '默认租户看不到租户B班级');
  const tenantBGroups = await jsonFetch('/learner-groups', { token: tenantB });
  ok(tenantBGroups.data.groups.some((item) => item.id === 'group_b'), '租户B看到自己的班级');

  const defaultLibrary = await jsonFetch('/library?edition=人教版&scope=primary', { token: defaultToken });
  ok(defaultLibrary.res.ok, '默认租户读取教材矩阵');
  const defaultBooks = Object.values(defaultLibrary.data.cells || {}).flatMap((cell) => (
    Object.values(cell).flatMap((item) => item.books || [])
  ));
  ok(!defaultBooks.some((item) => item.id === 'textbook_b'), '默认租户看不到租户B教材');
  const tenantBLibrary = await jsonFetch('/library?edition=人教版&scope=primary', { token: tenantB });
  const tenantBBooks = Object.values(tenantBLibrary.data.cells || {}).flatMap((cell) => (
    Object.values(cell).flatMap((item) => item.books || [])
  ));
  ok(tenantBBooks.some((item) => item.id === 'textbook_b'), '租户B看到自己的教材');

  const defaultReading = await jsonFetch('/reading-library', { token: defaultToken });
  ok(defaultReading.res.ok, '默认租户读取课外书库');
  ok(!defaultReading.data.some((item) => item.id === 'reading_b'), '默认租户看不到租户B课外书');
  const tenantBReading = await jsonFetch('/reading-library', { token: tenantB });
  ok(tenantBReading.data.some((item) => item.id === 'reading_b'), '租户B看到自己的课外书');

  const defaultMedia = await jsonFetch('/media/groups?kind=music', { token: defaultToken });
  ok(defaultMedia.res.ok, '默认租户读取媒体分组');
  ok(!defaultMedia.data.groups.some((item) => item.id === 'media_group_b'), '默认租户看不到租户B媒体分组');
  const tenantBMedia = await jsonFetch('/media/groups?kind=music', { token: tenantB });
  ok(tenantBMedia.data.groups.some((item) => item.id === 'media_group_b'), '租户B看到自己的媒体分组');

  const defaultMessages = await jsonFetch('/messages?box=sent', { token: defaultToken });
  ok(defaultMessages.res.ok, '默认租户读取留言');
  ok(!defaultMessages.data.items.some((item) => item.id === 'msg_b'), '默认租户看不到租户B留言');
  const tenantBMessages = await jsonFetch('/messages?box=sent', { token: tenantB });
  ok(tenantBMessages.data.items.some((item) => item.id === 'msg_b'), '租户B看到自己的留言');

  const defaultRuns = await jsonFetch('/agent/runs', { token: defaultToken });
  ok(defaultRuns.res.ok, '默认租户读取 Agent Runs');
  ok(!defaultRuns.data.items.some((item) => item.id === 'run_b'), '默认租户看不到租户B运行记录');
  const tenantBRuns = await jsonFetch('/agent/runs', { token: tenantB });
  ok(tenantBRuns.data.items.some((item) => item.id === 'run_b'), '租户B看到自己的运行记录');

  const created = await jsonFetch('/learners', {
    method: 'POST', token: tenantB,
    body: { name: '租户B新孩子', grade: '三年级', term: '上', edition: '人教版' },
  });
  ok(created.res.ok, '租户B创建孩子', created.text.slice(0, 200));
  const createdId = created.data.id;
  const createdRow = new DatabaseSync(DB_PATH);
  const row = createdRow.prepare('SELECT tenant_id FROM learners WHERE id=?').get(createdId);
  createdRow.close();
  ok(row?.tenant_id === 'tenant_b', '新建孩子写入租户B');
  const defaultAfter = await jsonFetch('/learners', { token: defaultToken });
  ok(!defaultAfter.data.some((item) => item.id === createdId), '默认租户看不到租户B新建的孩子');

  console.log(`\n通过 ${passed} 项，失败 0 项`);
} finally {
  child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 300));
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
