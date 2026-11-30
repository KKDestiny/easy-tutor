import { Router } from 'express';
import { getSystemDb, logSystemEvent, nowIso, uid } from '../db.js';
import { auth, checkParentPassword, requireParent } from '../auth.js';
import { deploymentMode } from '../setup.js';
import {
  APP_SCOPES, issueAppCredential, normalizeAppScopes, publicAppCredential,
} from '../appCredentials.js';

const r = Router();
r.use(auth, requireParent);

const MAX_APPS = 20;

function appOr404(appId) {
  return getSystemDb().prepare('SELECT * FROM app_credentials WHERE app_id=?').get(String(appId || '')) || null;
}

function readName(value) {
  const name = String(value == null ? '' : value).trim();
  if (!name) throw Object.assign(new Error('名称不能为空'), { status: 400 });
  if (name.length > 60) throw Object.assign(new Error('名称不能超过 60 个字符'), { status: 400 });
  return name;
}

function readScopes(value) {
  try { return normalizeAppScopes(value); } catch (e) { throw Object.assign(new Error(e.message), { status: 400 }); }
}

function requirePassword(value) {
  if (!checkParentPassword(String(value || ''))) {
    throw Object.assign(new Error('管理员密码不正确'), { status: 400, code: 'wrong_password' });
  }
}

r.get('/scopes', (req, res) => {
  res.json({ scopes: APP_SCOPES });
});

r.get('/', (req, res) => {
  const rows = getSystemDb().prepare(
    'SELECT * FROM app_credentials ORDER BY created_at DESC',
  ).all();
  res.json({ credentials: rows.map(publicAppCredential) });
});

r.post('/', (req, res) => {
  try {
    requirePassword(req.body?.password);
    const name = readName(req.body?.name);
    const scopes = readScopes(req.body?.scopes);
    const db = getSystemDb();
    const count = Number(db.prepare('SELECT COUNT(*) AS c FROM app_credentials').get().c) || 0;
    if (count >= MAX_APPS) {
      return res.status(400).json({ error: 'limit_reached', message: `最多创建 ${MAX_APPS} 个 AppId` });
    }
    const issued = issueAppCredential();
    db.prepare(
      `INSERT INTO app_credentials(id,app_id,name,key_hash,key_prefix,scopes,space,created_at)
       VALUES(?,?,?,?,?,?,?,?)`,
    ).run(
      uid('ac_'), issued.appId, name, issued.keyHash, issued.keyPrefix,
      JSON.stringify(scopes), deploymentMode(), nowIso(),
    );
    logSystemEvent({
      actor: 'parent', type: 'app_credential.create',
      payload: { appId: issued.appId, name, scopes, space: deploymentMode() },
    });
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({
      ok: true,
      appKey: issued.appKey,
      credential: publicAppCredential(appOr404(issued.appId)),
    });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.code || 'bad_request', message: e.message });
  }
});

r.put('/:appId', (req, res) => {
  try {
    requirePassword(req.body?.password);
    const row = appOr404(req.params.appId);
    if (!row) return res.status(404).json({ error: 'not_found', message: 'AppId 不存在' });
    const name = req.body?.name === undefined ? row.name : readName(req.body.name);
    const scopes = req.body?.scopes === undefined ? undefined : readScopes(req.body.scopes);
    if (name === row.name && scopes === undefined) {
      return res.status(400).json({ error: 'bad_request', message: '没有需要更新的字段' });
    }
    getSystemDb().prepare(
      'UPDATE app_credentials SET name=?, scopes=? WHERE app_id=?',
    ).run(name, scopes === undefined ? row.scopes : JSON.stringify(scopes), row.app_id);
    logSystemEvent({
      actor: 'parent', type: 'app_credential.update',
      payload: { appId: row.app_id, name, scopes: scopes || undefined },
    });
    res.json({ ok: true, credential: publicAppCredential(appOr404(row.app_id)) });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.code || 'bad_request', message: e.message });
  }
});

r.post('/:appId/reset', (req, res) => {
  try {
    requirePassword(req.body?.password);
    const row = appOr404(req.params.appId);
    if (!row) return res.status(404).json({ error: 'not_found', message: 'AppId 不存在' });
    const issued = issueAppCredential();
    // 重置时保持 AppId 不变，只更换 AppKey；旧 Key 立即失效。
    getSystemDb().prepare(
      `UPDATE app_credentials
          SET key_hash=?, key_prefix=?, use_count=0, last_used_at=''
        WHERE app_id=?`,
    ).run(issued.keyHash, issued.keyPrefix, row.app_id);
    logSystemEvent({ actor: 'parent', type: 'app_credential.reset', payload: { appId: row.app_id } });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      appKey: issued.appKey,
      credential: publicAppCredential(appOr404(row.app_id)),
    });
  } catch (e) {
    res.status(e.status || 400).json({ error: e.code || 'bad_request', message: e.message });
  }
});

r.delete('/:appId', (req, res) => {
  const row = appOr404(req.params.appId);
  if (!row) return res.status(404).json({ error: 'not_found', message: 'AppId 不存在' });
  const db = getSystemDb();
  // 调用日志属于审计记录，保留到 90 天清理，不随 AppId 删除。
  db.prepare('DELETE FROM app_credentials WHERE app_id=?').run(row.app_id);
  logSystemEvent({ actor: 'parent', type: 'app_credential.delete', payload: { appId: row.app_id, name: row.name } });
  res.json({ ok: true });
});

r.get('/:appId/logs', (req, res) => {
  const row = appOr404(req.params.appId);
  if (!row) return res.status(404).json({ error: 'not_found', message: 'AppId 不存在' });
  const page = Math.max(0, Number(req.query.page) || 0);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
  const db = getSystemDb();
  const total = Number(db.prepare('SELECT COUNT(*) AS c FROM app_call_logs WHERE app_id=?').get(row.app_id).c) || 0;
  const logs = db.prepare(
    `SELECT * FROM app_call_logs WHERE app_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
  ).all(row.app_id, limit, page * limit).map((log) => ({
    id: log.id,
    method: log.method,
    path: log.path,
    ip: log.ip,
    statusCode: Number(log.status_code) || 0,
    durationMs: Number(log.duration_ms) || 0,
    createdAt: log.created_at,
  }));
  res.json({
    appId: row.app_id,
    name: row.name,
    total,
    page,
    limit,
    logs,
  });
});

export default r;
