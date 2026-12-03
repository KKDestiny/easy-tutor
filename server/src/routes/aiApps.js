import crypto from 'node:crypto';
import { Router } from 'express';
import { db, getSchoolDb, logEvent, nowIso, uid } from '../db.js';
import { auth, requireParent, resolveSession } from '../auth.js';
import { chat, modelStatus } from '../llm.js';
import { createRun, finishRun } from '../agent/runs.js';
import { runAppAgent } from '../appAgent/engine.js';
import {
  AI_APP_MIME, appSummaryRow, filesOfVersion, findFile,
  safeFilePath, uniqueSlug, versionsFor,
} from '../aiApps.js';

const r = Router();
const THINKING_LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high']);
const thinkingOf = (value, fallback = 'medium') => (
  THINKING_LEVELS.has(String(value || '')) ? String(value) : fallback
);

function hashFiles(files) {
  return crypto.createHash('sha1').update(JSON.stringify(files)).digest('hex');
}

function latestVersion(appId) {
  return db.prepare(
    'SELECT * FROM ai_app_versions WHERE app_id=? ORDER BY version_no DESC LIMIT 1',
  ).get(appId);
}

function cleanFiles(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const files = [];
  let total = 0;
  for (const raw of value.slice(0, 24)) {
    const path = safeFilePath(raw?.path);
    const content = String(raw?.content ?? '');
    if (!path || seen.has(path)) continue;
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > 300 * 1024) continue;
    total += bytes;
    if (total > 3 * 1024 * 1024) break;
    seen.add(path);
    files.push({ path, content });
  }
  return files;
}

function parseGeneration(text) {
  const raw = String(text || '').trim();
  const unfenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型返回的内容不是应用 JSON');
  let obj;
  try { obj = JSON.parse(unfenced.slice(start, end + 1)); } catch { throw new Error('模型返回的应用 JSON 无法解析'); }
  const files = cleanFiles(obj?.files);
  const reply = String(obj?.reply || '').trim().slice(0, 2000);
  if (files.length && !files.some((f) => f.path === 'index.html')) {
    throw new Error('生成结果缺少 index.html');
  }
  return { reply: reply || (files.length ? '已生成应用文件。' : '已回复。'), files };
}

function fileResponse(res, file) {
  if (!file) return res.status(404).type('text/plain; charset=utf-8').send('没有找到这个文件');
  const mime = AI_APP_MIME[('.'.concat(file.path.split('.').pop() || '')).toLowerCase()] || 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'no-store');
  res.send(file.content);
}

function serveVersion(req, res, versionRow, rest = '') {
  const files = filesOfVersion(versionRow);
  const target = String(rest || '').replace(/^\/+/, '') || 'index.html';
  const file = findFile(files, target.endsWith('/') ? `${target}index.html` : target);
  return fileResponse(res, file);
}

/* ---------------- 后台：分组 ---------------- */
r.get('/', auth, requireParent, (req, res) => {
  const groups = db.prepare('SELECT * FROM ai_app_groups ORDER BY sort, created_at').all()
    .map((g) => ({ id: g.id, name: g.name, sort: g.sort }));
  const apps = db.prepare('SELECT * FROM ai_apps ORDER BY updated_at DESC').all().map(appSummaryRow);
  res.json({ groups, apps });
});

r.post('/groups', auth, requireParent, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 30);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '分组名称不能为空' });
  if (db.prepare('SELECT 1 FROM ai_app_groups WHERE name=?').get(name)) {
    return res.status(400).json({ error: 'bad_request', message: '已有同名分组' });
  }
  const id = uid('ag_');
  const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM ai_app_groups').get().s || 0) + 1;
  db.prepare('INSERT INTO ai_app_groups(id,name,sort,created_at) VALUES(?,?,?,?)').run(id, name, sort, nowIso());
  res.status(201).json({ id, name, sort });
});

r.patch('/groups/:groupId', auth, requireParent, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 30);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '分组名称不能为空' });
  const cur = db.prepare('SELECT * FROM ai_app_groups WHERE id=?').get(req.params.groupId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  db.prepare('UPDATE ai_app_groups SET name=? WHERE id=?').run(name, cur.id);
  res.json({ id: cur.id, name, sort: cur.sort });
});

r.delete('/groups/:groupId', auth, requireParent, (req, res) => {
  db.prepare('UPDATE ai_apps SET group_id=NULL WHERE group_id=?').run(req.params.groupId);
  db.prepare('DELETE FROM ai_app_groups WHERE id=?').run(req.params.groupId);
  res.json({ ok: true });
});

r.put('/groups/order', auth, requireParent, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  ids.forEach((id, i) => db.prepare('UPDATE ai_app_groups SET sort=? WHERE id=?').run(i + 1, String(id)));
  res.json({ ok: true });
});

/* ---------------- 后台：应用 ---------------- */
r.post('/', auth, requireParent, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '应用名称不能为空' });
  const description = String(req.body?.description || '').trim().slice(0, 300);
  const groupId = req.body?.groupId ? String(req.body.groupId) : null;
  if (groupId && !db.prepare('SELECT 1 FROM ai_app_groups WHERE id=?').get(groupId)) {
    return res.status(400).json({ error: 'bad_request', message: '分组不存在' });
  }
  const id = uid('app_');
  const slug = uniqueSlug(req.body?.slug || '');
  const providerId = String(req.body?.providerId || '').slice(0, 64);
  const model = String(req.body?.model || '').slice(0, 160);
  const thinkingLevel = thinkingOf(req.body?.thinkingLevel, 'medium');
  const learnerVisible = req.body?.learnerVisible === true ? 1 : 0;
  const now = nowIso();
  db.prepare(
    `INSERT INTO ai_apps(id,group_id,name,slug,description,status,learner_visible,provider_id,model,thinking_level,current_version_id,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, groupId, name, slug, description, 'draft', learnerVisible, providerId, model, thinkingLevel, '', now, now);
  logEvent({ actor: 'parent', type: 'ai_app.create', payload: { appId: id, name } });
  res.status(201).json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(id)));
});

r.patch('/:id', auth, requireParent, (req, res) => {
  const cur = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const name = req.body?.name != null ? String(req.body.name).trim().slice(0, 60) : cur.name;
  if (!name) return res.status(400).json({ error: 'bad_request', message: '应用名称不能为空' });
  const description = req.body?.description != null ? String(req.body.description).trim().slice(0, 300) : cur.description;
  const groupId = req.body?.groupId !== undefined ? (req.body.groupId ? String(req.body.groupId) : null) : cur.group_id;
  if (groupId && !db.prepare('SELECT 1 FROM ai_app_groups WHERE id=?').get(groupId)) {
    return res.status(400).json({ error: 'bad_request', message: '分组不存在' });
  }
  const learnerVisible = req.body?.learnerVisible !== undefined ? (req.body.learnerVisible ? 1 : 0) : cur.learner_visible;
  const providerId = req.body?.providerId !== undefined ? String(req.body.providerId).slice(0, 64) : cur.provider_id;
  const model = req.body?.model !== undefined ? String(req.body.model).slice(0, 160) : cur.model;
  const thinkingLevel = req.body?.thinkingLevel !== undefined
    ? thinkingOf(req.body.thinkingLevel, cur.thinking_level || 'medium')
    : (cur.thinking_level || 'medium');
  db.prepare(
    `UPDATE ai_apps SET name=?, description=?, group_id=?, learner_visible=?, provider_id=?, model=?, thinking_level=?, updated_at=?
      WHERE id=?`,
  ).run(name, description, groupId, learnerVisible, providerId, model, thinkingLevel, nowIso(), cur.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(cur.id)));
});

r.delete('/:id', auth, requireParent, (req, res) => {
  const cur = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM ai_apps WHERE id=?').run(cur.id);
  logEvent({ actor: 'parent', type: 'ai_app.delete', payload: { appId: cur.id, name: cur.name } });
  res.json({ ok: true });
});

r.get('/:id', auth, requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  res.json({ app: appSummaryRow(row), versions: versionsFor(row.id) });
});

r.get('/:id/messages', auth, requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  const messages = db.prepare(
    'SELECT * FROM ai_app_messages WHERE app_id=? ORDER BY created_at ASC LIMIT 200',
  ).all(row.id).map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    versionId: m.version_id,
    tools: (() => {
      try { return JSON.parse(m.tools || '[]'); } catch { return []; }
    })(),
    createdAt: m.created_at,
  }));
  res.json({ messages });
});

/* ---------------- 后台：生成对话 ---------------- */
r.post('/:id/chat', auth, requireParent, async (req, res, next) => {
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found', message: '应用不存在' });
  const message = String(req.body?.message || '').trim().slice(0, 20000);
  if (!message) return res.status(400).json({ error: 'bad_request', message: '请输入应用需求' });

  const userId = uid('am_');
  const now = nowIso();
  db.prepare('INSERT INTO ai_app_messages(id,app_id,role,content,version_id,created_at) VALUES(?,?,?,?,?,?)')
    .run(userId, app.id, 'user', message, '', now);

  const history = db.prepare(
    'SELECT role,content FROM ai_app_messages WHERE app_id=? AND role IN (\'user\',\'assistant\') ORDER BY created_at DESC LIMIT 14',
  ).all(app.id).reverse();
  const prev = latestVersion(app.id);
  const prevFiles = filesOfVersion(prev);
  const fileText = prevFiles.map((f) => `--- ${f.path} ---\n${f.content}`).join('\n\n').slice(0, 100000);
  const transcript = history.map((m) => `${m.role === 'user' ? '管理员' : '助手'}：${m.content}`).join('\n');
  const system = `你是一个面向家庭学习场景的前端应用生成器。根据管理员需求，创建或修改一个可直接在浏览器运行的小应用。
只输出一个 JSON 对象，不要 Markdown 代码围栏，不要输出 JSON 之外的文字。
JSON 格式：{"reply":"给管理员看的简短说明","files":[{"path":"index.html","content":"完整 HTML"}]}
规则：
- 必须包含 index.html，可从 index.html 使用相对路径引用 style.css、script.js 等。
- 最多 24 个文件，单文件不超过 300KB，总大小不超过 3MB。
- 只使用原生 HTML/CSS/JavaScript，不依赖 npm、构建工具或后端接口。
- 不访问外网 API；图片可用内联 SVG 或 CSS 绘制。
- 界面使用中文，适合孩子使用；不要使用 emoji，图标用简单 SVG 或 CSS。
- 适配手机、平板和电脑；同时支持浅色和深色系统主题。
- 若用户只是提问或讨论，不改文件，files 返回空数组。
- 回复要具体、简洁。`;
  const user = `应用名称：${app.name}\n应用简介：${app.description || '（暂无）'}\n\n当前文件：\n${fileText || '（还没有文件）'}\n\n最近对话：\n${transcript || '（无）'}\n\n本次需求：\n${message}`;

  // 第一优先：PI Agent（工具 + 自检 + 多轮修改）。失败再回退单次调用。
  let piOut = null;
  let piRun = null;
  try {
    piRun = createRun({
      runtime: 'pi',
      capability: 'app.generate',
      space: db === getSchoolDb() ? 'school' : 'family',
      input: { appId: app.id, message },
      traceId: uid('trace_'),
      providerId: app.provider_id || '',
    });
    piOut = await runAppAgent({
      app,
      message,
      history: history.slice(0, -1),
      previousFiles: prevFiles,
      runId: piRun.id,
      thinkingLevel: app.thinking_level || 'medium',
    });
    finishRun(piRun.id, {
      status: 'done',
      output: { reply: piOut.reply, files: piOut.files.length, turns: piOut.turns || 0 },
    });
  } catch (e) {
    if (piRun) finishRun(piRun.id, { status: 'failed', error: e.message || 'PI 生成失败' });
    console.warn(`[ai-apps] PI 生成失败，回退单次调用: ${e.message}`);
  }

  try {
    let out;
    if (piOut) {
      out = { reply: piOut.reply, files: piOut.files, tools: piOut.tools || [] };
    } else {
      const text = await chat({
        system,
        user,
        temperature: 0.25,
        timeoutMs: 180000,
        providerId: app.provider_id,
        modelId: app.model,
        trace: {
          feature: 'app',
          scope: 'app',
          refId: app.id,
          refTitle: app.name,
          meta: { appId: app.id, providerId: app.provider_id || '', model: app.model || '' },
        },
      });
      if (!text) throw new Error('当前没有可用的大模型，请先在「大模型设置」中完成配置');
      out = { ...parseGeneration(text), tools: [] };
    }
    let version = null;
    if (out.files.length) {
      const hash = hashFiles(out.files);
      const prevHash = prev ? hashFiles(prevFiles) : '';
      if (hash !== prevHash) {
        const versionNo = Number(prev?.version_no || 0) + 1;
        const versionId = uid('av_');
        const model = app.model || modelStatus().model || '';
        db.prepare(
          `INSERT INTO ai_app_versions(id,app_id,version_no,files,reply,model,created_at)
           VALUES(?,?,?,?,?,?,?)`,
        ).run(versionId, app.id, versionNo, JSON.stringify(out.files), out.reply, model, nowIso());
        version = { id: versionId, versionNo, fileCount: out.files.length, reply: out.reply, model };
      }
    }
    const assistantId = uid('am_');
    const tools = Array.isArray(out.tools) ? out.tools : [];
    db.prepare('INSERT INTO ai_app_messages(id,app_id,role,content,version_id,tools,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(assistantId, app.id, 'assistant', out.reply, version?.id || '', JSON.stringify(tools), nowIso());
    db.prepare('UPDATE ai_apps SET updated_at=? WHERE id=?').run(nowIso(), app.id);
    res.json({
      reply: out.reply,
      version,
      message: {
        id: assistantId, role: 'assistant', content: out.reply, versionId: version?.id || '', tools, createdAt: nowIso(),
      },
      app: appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(app.id)),
    });
  } catch (e) {
    e.status = e.status || 502;
    next(e);
  }
});

/* ---------------- 后台：版本 / 部署 / 预览 ---------------- */
r.get('/:id/versions', auth, requireParent, (req, res) => {
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  res.json({ versions: versionsFor(app.id), deployedId: app.current_version_id || null });
});

r.post('/:id/deploy', auth, requireParent, (req, res) => {
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const versionId = String(req.body?.versionId || app.current_version_id || '');
  let version = versionId
    ? db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(versionId, app.id)
    : latestVersion(app.id);
  if (!version) return res.status(400).json({ error: 'bad_request', message: '还没有可部署的版本' });
  db.prepare('UPDATE ai_apps SET status=?, current_version_id=?, updated_at=? WHERE id=?')
    .run('online', version.id, nowIso(), app.id);
  logEvent({ actor: 'parent', type: 'ai_app.deploy', payload: { appId: app.id, versionId: version.id } });
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(app.id)));
});

r.post('/:id/offline', auth, requireParent, (req, res) => {
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  db.prepare('UPDATE ai_apps SET status=?, updated_at=? WHERE id=?').run('offline', nowIso(), app.id);
  res.json(appSummaryRow(db.prepare('SELECT * FROM ai_apps WHERE id=?').get(app.id)));
});

r.get('/:id/file', auth, requireParent, (req, res) => {
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const version = req.query.versionId
    ? db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(String(req.query.versionId), app.id)
    : latestVersion(app.id);
  if (!version) return res.status(404).json({ error: 'not_found' });
  const file = findFile(filesOfVersion(version), String(req.query.path || 'index.html'));
  if (!file) return res.status(404).json({ error: 'not_found' });
  res.json({ path: file.path, content: file.content, versionNo: version.version_no });
});

/* ---------------- 预览 / 孩子端托管（token 在路径里，供 iframe 与新标签页使用） ---------------- */
function sessionFromPath(token) {
  return resolveSession(String(token || ''));
}

r.get('/:id/preview/:versionId/:token', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session || session.role !== 'parent') return res.status(401).json({ error: 'unauthorized' });
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const version = db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(req.params.versionId, app.id);
  if (!version) return res.status(404).json({ error: 'not_found' });
  serveVersion(req, res, version, 'index.html');
});

r.get('/:id/preview/:versionId/:token/*', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session || session.role !== 'parent') return res.status(401).json({ error: 'unauthorized' });
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  const version = db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(req.params.versionId, app.id);
  if (!version) return res.status(404).json({ error: 'not_found' });
  serveVersion(req, res, version, req.params[0] || '');
});

r.get('/:id/host/:token', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session) return res.status(401).json({ error: 'unauthorized' });
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  if (session.role === 'learner' && (!app.learner_visible || app.status !== 'online')) {
    return res.status(403).send('这个应用还没有开放');
  }
  const version = app.current_version_id
    ? db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(app.current_version_id, app.id)
    : null;
  if (!version) return res.status(404).send('应用还没有部署');
  serveVersion(req, res, version, 'index.html');
});

r.get('/:id/host/:token/*', (req, res) => {
  const session = sessionFromPath(req.params.token);
  if (!session) return res.status(401).json({ error: 'unauthorized' });
  const app = db.prepare('SELECT * FROM ai_apps WHERE id=?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'not_found' });
  if (session.role === 'learner' && (!app.learner_visible || app.status !== 'online')) {
    return res.status(403).send('这个应用还没有开放');
  }
  const version = app.current_version_id
    ? db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(app.current_version_id, app.id)
    : null;
  if (!version) return res.status(404).send('应用还没有部署');
  serveVersion(req, res, version, req.params[0] || '');
});

export default r;
