import { getSystemDb, nowIso, uid } from './db.js';
import { parseAppScopes, verifyAppKey } from './appCredentials.js';

function requestIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.ip || req.socket?.remoteAddress || '';
}

/**
 * /api/open/* 使用 X-App-Id / X-App-Key 鉴权。
 * AppId 公开；AppKey 只存哈希。识别出 AppId 后的失败调用也会写审计日志。
 */
export function appAuth(req, res, next) {
  const startedAt = Date.now();
  const appId = String(req.get('X-App-Id') || '').trim();
  const appKey = String(req.get('X-App-Key') || '').trim();
  if (!appId || !appKey) {
    return res.status(401).json({ error: 'unauthorized', message: '缺少 X-App-Id 或 X-App-Key 请求头' });
  }

  const db = getSystemDb();
  const row = db.prepare('SELECT * FROM app_credentials WHERE app_id=?').get(appId);
  if (!row) {
    return res.status(401).json({ error: 'unauthorized', message: 'AppId 或 AppKey 不正确' });
  }

  let logged = false;
  const record = () => {
    if (logged) return;
    logged = true;
    try {
      db.prepare(
        `INSERT INTO app_call_logs(id,app_id,method,path,ip,status_code,duration_ms,created_at)
         VALUES(?,?,?,?,?,?,?,?)`,
      ).run(
        uid('acl_'), row.app_id, req.method,
        String(req.originalUrl || req.url || '').split('?')[0],
        requestIp(req), res.statusCode || 0,
        Math.max(0, Date.now() - startedAt), nowIso(),
      );
    } catch { /* 审计写入失败不影响接口 */ }
  };
  res.on('finish', record);
  res.on('close', record);

  if (!verifyAppKey(appKey, row.key_hash)) {
    return res.status(401).json({ error: 'unauthorized', message: 'AppId 或 AppKey 不正确' });
  }

  const scopes = parseAppScopes(row.scopes);
  const now = nowIso();
  db.prepare(
    'UPDATE app_credentials SET last_used_at=?, use_count=use_count+1 WHERE app_id=?',
  ).run(now, row.app_id);
  req.appCredential = {
    appId: row.app_id,
    name: row.name,
    scopes,
    space: row.space || 'family',
    keyPrefix: row.key_prefix,
    useCount: Number(row.use_count) + 1,
    lastUsedAt: now,
    createdAt: row.created_at,
  };
  next();
}

export function requireAppScope(scope) {
  return (req, res, next) => {
    const scopes = req.appCredential?.scopes || [];
    if (scopes.includes('*') || scopes.includes(scope)) return next();
    return res.status(403).json({ error: 'forbidden', message: `缺少授权范围：${scope}` });
  };
}
