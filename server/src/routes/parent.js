import { Router } from 'express';
import { db, getSystemDb, logEvent, logSystemEvent, setSystemSetting } from '../db.js';
import {
  adminNickname, adminUsername, auth, checkParentPassword, getSessionPolicy, requireMode, requireParent,
} from '../auth.js';
import {
  adminView, createAdminUser, deleteAdminUser, getAdminUser, listAdminUsers, revokeAdminSessions,
  updateAdminUser,
} from '../adminUsers.js';
import { getLlmSettings, saveLlmSettings, testLlmProvider } from '../llm.js';
import { getMailSettings, saveMailSettings, sendTestMail } from '../mail.js';
import { AUDIT_CATEGORIES, auditRangeWhere, categoryOfEvent, parseAuditRange } from '../audit.js';
import { networkAddresses } from '../network.js';
import { restartServer } from '../restart.js';

const r = Router();
r.use(auth, requireParent);

r.get('/models', (req, res) => res.json(getLlmSettings()));

/** 管理员主动重启本机服务；用于加载新安装的二进制或配置。 */
r.post('/restart', (req, res) => {
  const httpServer = req.socket?.server;
  logSystemEvent({
    actor: 'parent',
    type: 'system.restart',
    payload: { host: req.hostname || '' },
  });
  res.json({ ok: true });
  setTimeout(() => restartServer(httpServer), 200);
});

r.put('/models', (req, res) => {
  try {
    res.json(saveLlmSettings(req.body));
  } catch (e) {
    res.status(e.status || 400).json({ error: 'bad_request', message: e.message });
  }
});

r.post('/models/test', async (req, res) => {
  try {
    res.json(await testLlmProvider(req.body));
  } catch (e) {
    res.status(e.status || 400).json({ error: 'test_failed', message: e.message });
  }
});

/** 登录有效期：系统级设置，管理员后台默认 12 小时，孩子配对默认 7 天。 */
r.get('/session-policy', (req, res) => {
  res.json(getSessionPolicy());
});

r.put('/session-policy', (req, res) => {
  const adminHours = Math.round(Number(req.body?.adminHours));
  const learnerHours = Math.round(Number(req.body?.learnerHours));
  if (!Number.isFinite(adminHours) || adminHours < 1 || adminHours > 24 * 7) {
    return res.status(400).json({ error: 'bad_request', message: '后台登录有效期需在 1 到 168 小时之间' });
  }
  if (!Number.isFinite(learnerHours) || learnerHours < 24 || learnerHours > 24 * 30) {
    return res.status(400).json({ error: 'bad_request', message: '孩子端登录有效期需在 24 到 720 小时之间' });
  }
  if (adminHours >= learnerHours) {
    return res.status(400).json({ error: 'bad_request', message: '后台登录有效期应短于孩子端，避免后台长期保持登录' });
  }
  const before = getSessionPolicy();
  setSystemSetting('session_policy', { adminHours, learnerHours });
  logEvent({
    actor: 'parent', type: 'admin.session_policy.change',
    payload: { before, after: { adminHours, learnerHours } },
  });
  res.json({ adminHours, learnerHours });
});

/* 邮件通知：家庭模式专用；SMTP 密码只保存在本机数据库，不向前端回显。 */
const familyOnly = requireMode('family');

r.get('/mail', familyOnly, (req, res) => {
  res.json(getMailSettings());
});

r.put('/mail', familyOnly, (req, res) => {
  try {
    res.json(saveMailSettings(req.body));
  } catch (e) {
    res.status(e.status || 400).json({ error: 'bad_mail_settings', message: e.message });
  }
});

r.post('/mail/test', familyOnly, async (req, res) => {
  try {
    const out = await sendTestMail(String(req.body?.toEmail || '').trim());
    res.json({ ok: true, ...out });
  } catch (e) {
    res.status(e.status || 502).json({
      error: e.status === 400 ? 'mail_not_configured' : 'mail_failed',
      message: e.message,
    });
  }
});

/** 当前管理员显示资料：昵称用于后台顶部和审计日志，不参与登录。 */
r.get('/profile', (req, res) => {
  res.json({
    username: adminUsername(req),
    nickname: adminNickname(req),
    avatar: req.admin?.avatar || '',
    isPrimary: Boolean(req.admin?.is_primary),
    adminId: req.admin?.id || '',
  });
});

r.put('/profile', (req, res) => {
  const nickname = String(req.body?.nickname || '').trim().slice(0, 40);
  if (!nickname) {
    return res.status(400).json({ error: 'bad_request', message: '昵称不能为空' });
  }
  const before = adminNickname(req);
  try {
    if (req.admin) {
      const updated = updateAdminUser(req.admin.id, {
        name: nickname,
        avatar: req.body?.avatar == null ? req.admin.avatar : req.body.avatar,
      });
      logSystemEvent({
        actor: 'parent', type: 'admin.nickname.change',
        payload: { before, nickname, adminId: updated.id },
      });
      return res.json({
        ok: true, username: updated.username, nickname: updated.name,
        avatar: updated.avatar || '', isPrimary: Boolean(updated.is_primary),
      });
    }
    setSystemSetting('admin_nickname', nickname);
    logSystemEvent({
      actor: 'parent', type: 'admin.nickname.change',
      payload: { before, nickname },
    });
    res.json({ ok: true, username: adminUsername(req), nickname });
  } catch (e) {
    res.status(e.status || 400).json({ error: 'bad_request', message: e.message });
  }
});

/** 管理员账号：主管理员是系统 owner，家长管理员与主管理员拥有同样的家庭空间权限。 */
r.get('/admins', (req, res) => {
  res.json({
    items: listAdminUsers().map(adminView),
    currentId: req.admin?.id || '',
  });
});

r.post('/admins', (req, res) => {
  try {
    const user = createAdminUser({
      name: req.body?.name,
      username: req.body?.username,
      password: req.body?.password,
      avatar: req.body?.avatar,
    });
    logSystemEvent({
      actor: 'parent', type: 'admin.user.create',
      payload: { adminId: user.id, username: user.username, name: user.name },
    });
    res.status(201).json({ account: adminView(user) });
  } catch (e) {
    res.status(e.status || 400).json({ error: 'bad_request', message: e.message });
  }
});

r.patch('/admins/:id', (req, res) => {
  const id = String(req.params.id || '');
  if (req.admin?.id === id && req.body?.disabled) {
    return res.status(400).json({ error: 'bad_request', message: '不能停用当前登录账号' });
  }
  try {
    const user = updateAdminUser(id, {
      name: req.body?.name,
      username: req.body?.username,
      password: req.body?.password,
      avatar: req.body?.avatar,
      disabled: req.body?.disabled,
    });
    if (req.body?.password) revokeAdminSessions(id, req.session.token);
    logSystemEvent({
      actor: 'parent', type: 'admin.user.update',
      payload: { adminId: user.id, username: user.username, name: user.name, disabled: Boolean(user.disabled) },
    });
    res.json({ account: adminView(user) });
  } catch (e) {
    res.status(e.status || 400).json({ error: 'bad_request', message: e.message });
  }
});

r.delete('/admins/:id', (req, res) => {
  const id = String(req.params.id || '');
  if (req.admin?.id === id) {
    return res.status(400).json({ error: 'bad_request', message: '不能删除当前登录账号' });
  }
  try {
    const removed = deleteAdminUser(id);
    revokeAdminSessions(id);
    logSystemEvent({
      actor: 'parent', type: 'admin.user.delete',
      payload: { adminId: removed.id, username: removed.username, name: removed.name },
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(e.status || 400).json({ error: 'bad_request', message: e.message });
  }
});

r.put('/password', (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  if (!currentPassword) {
    return res.status(400).json({ error: 'bad_request', message: '请输入当前密码' });
  }
  if (!req.admin) {
    return res.status(401).json({ error: 'unauthorized', message: '当前管理员账号不存在，请重新登录' });
  }
  if (!checkParentPassword(currentPassword, req.admin)) {
    return res.status(400).json({ error: 'wrong_current_password', message: '当前密码不正确' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'bad_request', message: '新密码至少需要 6 位' });
  }
  if (newPassword.length > 128) {
    return res.status(400).json({ error: 'bad_request', message: '新密码不能超过 128 位' });
  }
  if (checkParentPassword(newPassword, req.admin)) {
    return res.status(400).json({ error: 'bad_request', message: '新密码不能与当前密码相同' });
  }

  try {
    updateAdminUser(req.admin.id, { password: newPassword });
    const revokedSessions = revokeAdminSessions(req.admin.id, req.session.token);
    logEvent({
      actor: 'parent',
      type: 'admin.password.change',
      payload: { revokedSessions, adminId: req.admin.id },
    });
    res.json({ ok: true, revokedSessions });
  } catch (e) {
    res.status(e.status || 400).json({ error: 'bad_request', message: e.message });
  }
});

/** 当前可用的访问地址：本机、环境配置、网卡 IP 与实际访问过的主机名。 */
r.get('/network', (req, res) => {
  res.json({ addresses: networkAddresses() });
});

/** 概览页资源统计：教材、课外书、音视频、专项、AI 应用、备课与问答。 */
r.get('/overview/content', (req, res) => {
  const textbook = db.prepare(
    `SELECT COUNT(*) AS books, COALESCE(SUM(total_lessons),0) AS lessons,
            COUNT(DISTINCT grade) AS grades, COUNT(DISTINCT subject) AS subjects
       FROM textbooks WHERE archived=0`,
  ).get();
  const reading = db.prepare(
    `SELECT COUNT(*) AS books,
            COALESCE(SUM(CASE WHEN status='ready' THEN 1 ELSE 0 END),0) AS ready,
            COALESCE(SUM(total),0) AS chapters
       FROM reading_library`,
  ).get();
  const mediaKind = (kind) => {
    const items = db.prepare(
      `SELECT COUNT(*) AS items, COALESCE(SUM(file_size),0) AS size,
              COALESCE(SUM(duration),0) AS duration
         FROM media_items WHERE kind=?`,
    ).get(kind);
    const groups = db.prepare('SELECT COUNT(*) AS c FROM media_groups WHERE kind=?').get(kind);
    const grants = db.prepare('SELECT COUNT(*) AS c FROM media_grants WHERE kind=?').get(kind);
    return {
      items: Number(items.items) || 0,
      groups: Number(groups.c) || 0,
      size: Number(items.size) || 0,
      duration: Number(items.duration) || 0,
      grants: Number(grants.c) || 0,
    };
  };
  const specials = db.prepare(
    'SELECT COUNT(*) AS modules, COUNT(DISTINCT category) AS categories FROM special_modules',
  ).get();
  const apps = db.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status='online' THEN 1 ELSE 0 END),0) AS online,
            COALESCE(SUM(CASE WHEN learner_visible=1 THEN 1 ELSE 0 END),0) AS visible
       FROM ai_apps`,
  ).get();
  const prep = db.prepare(
    `SELECT COUNT(*) AS cards,
            COALESCE(SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END),0) AS verified,
            COALESCE(SUM(CASE WHEN status='draft' THEN 1 ELSE 0 END),0) AS drafts
       FROM lesson_prep_cards`,
  ).get();
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const qa = db.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END),0) AS week
       FROM qa`,
  ).get(since);
  const homework = db.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status IN ('assigned','tutoring') THEN 1 ELSE 0 END),0) AS open,
            COALESCE(SUM(CASE WHEN status='reviewed' THEN 1 ELSE 0 END),0) AS reviewed,
            COALESCE(SUM(CASE WHEN ai_help_enabled=1 THEN 1 ELSE 0 END),0) AS ai_help,
            COALESCE(SUM(CASE WHEN due_date<=date('now','localtime') AND due_end>=date('now','localtime') THEN 1 ELSE 0 END),0) AS today
       FROM homework_assignments`,
  ).get();
  const aiTeachers = db.prepare(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN enabled=1 THEN 1 ELSE 0 END),0) AS enabled,
            COUNT(DISTINCT subject) AS subjects,
            COUNT(DISTINCT stage) AS stages
       FROM ai_teacher_skills`,
  ).get();

  res.json({
    textbooks: {
      books: Number(textbook.books) || 0,
      lessons: Number(textbook.lessons) || 0,
      grades: Number(textbook.grades) || 0,
      subjects: Number(textbook.subjects) || 0,
    },
    reading: {
      books: Number(reading.books) || 0,
      ready: Number(reading.ready) || 0,
      chapters: Number(reading.chapters) || 0,
    },
    media: { music: mediaKind('music'), video: mediaKind('video') },
    specials: {
      modules: Number(specials.modules) || 0,
      categories: Number(specials.categories) || 0,
    },
    apps: {
      total: Number(apps.total) || 0,
      online: Number(apps.online) || 0,
      visible: Number(apps.visible) || 0,
    },
    prep: {
      cards: Number(prep.cards) || 0,
      verified: Number(prep.verified) || 0,
      drafts: Number(prep.drafts) || 0,
    },
    qa: { total: Number(qa.total) || 0, week: Number(qa.week) || 0 },
    homework: {
      total: Number(homework.total) || 0,
      open: Number(homework.open) || 0,
      reviewed: Number(homework.reviewed) || 0,
      aiHelp: Number(homework.ai_help) || 0,
      today: Number(homework.today) || 0,
    },
    aiTeachers: {
      total: Number(aiTeachers.total) || 0,
      enabled: Number(aiTeachers.enabled) || 0,
      subjects: Number(aiTeachers.subjects) || 0,
      stages: Number(aiTeachers.stages) || 0,
    },
  });
});

const AUDIT_MAX = 5000;

function auditEvents(conn, space, allowAll, range = {}) {
  const where = auditRangeWhere('e', range);
  const rows = conn.prepare(
    `SELECT e.*, l.name AS learner_name FROM events e
       LEFT JOIN learners l ON l.id = e.learner_id
      ${where.sql}
      ORDER BY e.created_at DESC LIMIT ?`,
  ).all(...where.params, AUDIT_MAX);
  return rows
    .map((e) => {
      const category = categoryOfEvent(e.type);
      let payload = {};
      try { payload = JSON.parse(e.payload || '{}'); } catch { payload = {}; }
      return {
        id: e.id,
        category,
        source: 'event',
        space,
        type: e.type,
        actor: e.actor,
        actorName: e.actor === 'parent'
          ? (getAdminUser(payload.adminId)?.name || adminNickname())
          : (e.actor === 'system' ? '系统' : e.actor),
        learnerId: e.learner_id || '',
        learnerName: e.learner_name || '',
        payload,
        createdAt: e.created_at,
      };
    })
    .filter((item) => allowAll || ['auth', 'credentials', 'settings'].includes(item.category));
}

r.get('/audit', (req, res) => {
  const requested = String(req.query.category || 'all');
  const category = AUDIT_CATEGORIES.some((c) => c.key === requested) ? requested : 'all';
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const range = parseAuditRange(req.query.from, req.query.to);

  const systemDb = getSystemDb();
  const activeSpace = systemDb === db ? 'family' : 'school';
  const events = auditEvents(db, activeSpace, true, range);
  if (systemDb !== db) events.push(...auditEvents(systemDb, 'system', false, range));
  const seen = new Set();
  const uniqueEvents = events.filter((e) => {
    if (seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });

  const appWhere = auditRangeWhere('l', range);
  const appLogs = systemDb.prepare(
    `SELECT l.*, c.name AS app_name FROM app_call_logs l
       LEFT JOIN app_credentials c ON c.app_id = l.app_id
      ${appWhere.sql}
      ORDER BY l.created_at DESC LIMIT ?`,
  ).all(...appWhere.params, AUDIT_MAX).map((log) => ({
    id: log.id,
    category: 'api',
    source: 'api_call',
    space: 'system',
    type: 'api.call',
    actor: `app:${log.app_name || log.app_id}`,
    actorName: `应用：${log.app_name || log.app_id}`,
    learnerId: '',
    learnerName: '',
    payload: {
      appId: log.app_id, appName: log.app_name || '', method: log.method,
      path: log.path, ip: log.ip, statusCode: Number(log.status_code) || 0,
      durationMs: Number(log.duration_ms) || 0,
    },
    createdAt: log.created_at,
  }));

  const mcpWhere = auditRangeWhere('mcp_call_logs', range);
  const mcpLogs = systemDb.prepare(
    `SELECT * FROM mcp_call_logs ${mcpWhere.sql} ORDER BY created_at DESC LIMIT ?`,
  ).all(...mcpWhere.params, AUDIT_MAX).map((log) => ({
    id: log.id,
    category: 'mcp',
    source: 'mcp_call',
    space: 'system',
    type: 'mcp.call',
    actor: `mcp:${log.client_name || log.client_id}`,
    actorName: `MCP：${log.client_name || log.client_id}`,
    learnerId: '',
    learnerName: '',
    payload: {
      clientId: log.client_id, clientName: log.client_name || '',
      method: log.method, ip: log.ip,
      statusCode: Number(log.status_code) || 0,
      durationMs: Number(log.duration_ms) || 0,
    },
    createdAt: log.created_at,
  }));

  const all = [...uniqueEvents, ...appLogs, ...mcpLogs]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const counts = Object.fromEntries(AUDIT_CATEGORIES.map((c) => [c.key, 0]));
  for (const item of all) if (counts[item.category] !== undefined) counts[item.category] += 1;
  const filtered = category === 'all' ? all : all.filter((item) => item.category === category);

  res.json({
    categories: AUDIT_CATEGORIES.map((c) => ({ ...c, count: counts[c.key] || 0 })),
    total: filtered.length,
    limit,
    offset,
    from: range.from,
    to: range.to,
    items: filtered.slice(offset, offset + limit),
  });
});

export default r;
