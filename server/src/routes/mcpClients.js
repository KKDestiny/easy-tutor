import { Router } from 'express';
import { getSystemDb, logSystemEvent, nowIso, uid } from '../db.js';
import { auth, checkParentPassword, requireParent } from '../auth.js';
import { deploymentMode } from '../setup.js';
import { clientStatus, issueToken, MCP_SCOPES, sanitizeScopes } from '../mcp/tokens.js';
import { buildMcpBundle } from '../mcp/bundle.js';

const r = Router();
r.use(auth, requireParent);

function parseScopes(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function clientView(row) {
  const status = clientStatus(row);
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    scopes: parseScopes(row.scopes),
    space: row.space,
    disabled: Boolean(row.disabled),
    status,
    expiresAt: row.expires_at || '',
    lastUsedAt: row.last_used_at || '',
    lastUsedIp: row.last_used_ip || '',
    createdAt: row.created_at,
    graceUntil: row.prev_token_hash && row.prev_expires_at && Date.now() < Date.parse(row.prev_expires_at)
      ? row.prev_expires_at : '',
  };
}

function normalizeExpiry(value) {
  if (!value) return '';
  const raw = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T23:59:59.999Z`)
    : new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw Object.assign(new Error('到期时间格式不正确'), { status: 400 });
  }
  return date.toISOString();
}

function clientOr404(id) {
  return getSystemDb().prepare('SELECT * FROM mcp_clients WHERE id=?').get(String(id || '')) || null;
}

r.get('/scopes', (req, res) => {
  res.json({ scopes: MCP_SCOPES });
});

r.get('/', (req, res) => {
  const rows = getSystemDb().prepare(
    'SELECT * FROM mcp_clients ORDER BY created_at DESC',
  ).all();
  res.json({ clients: rows.map(clientView), endpoint: '/mcp' });
});

r.post('/', (req, res) => {
  if (!checkParentPassword(req.body?.password, req.admin)) {
    return res.status(400).json({ error: 'wrong_password', message: '管理员密码不正确' });
  }
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '请填写客户端名称' });
  const scopes = sanitizeScopes(req.body?.scopes);
  if (!scopes.length) {
    return res.status(400).json({ error: 'scopes_required', message: '至少选择一个权限' });
  }
  let expiresAt = '';
  try { expiresAt = normalizeExpiry(req.body?.expiresAt); } catch (e) {
    return res.status(e.status || 400).json({ error: 'bad_expiry', message: e.message });
  }

  const id = uid('mc_');
  const issued = issueToken(id);
  const now = nowIso();
  getSystemDb().prepare(
    `INSERT INTO mcp_clients(id,name,token_hash,token_prefix,scopes,space,expires_at,created_at)
     VALUES(?,?,?,?,?,?,?,?)`,
  ).run(id, name, issued.hash, issued.prefix, JSON.stringify(scopes), deploymentMode(), expiresAt, now);

  logSystemEvent({
    actor: 'parent', type: 'mcp_client.create',
    payload: { clientId: id, name, scopes, expiresAt },
  });
  res.setHeader('Cache-Control', 'no-store');
  res.status(201).json({
    ok: true,
    token: issued.token,
    client: clientView(clientOr404(id)),
  });
});

/** 下载 MCP 配置包。签发/轮换后的弹窗携带 Token；列表下载时 Token 留空。 */
r.post('/:id/bundle', (req, res) => {
  const row = clientOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  let endpoint = String(req.body?.endpoint || '').trim();
  if (!endpoint) endpoint = `${req.protocol}://${req.get('host')}/mcp`;
  if (!/^https?:\/\//i.test(endpoint)) {
    return res.status(400).json({ error: 'bad_endpoint', message: '连接地址格式不正确' });
  }
  const token = String(req.body?.token || '').trim();
  let bundle;
  try {
    bundle = buildMcpBundle({ client: row, endpoint, token });
  } catch (e) {
    return res.status(500).json({ error: 'bundle_failed', message: e.message });
  }
  logSystemEvent({
    actor: 'parent', type: 'mcp_client.bundle',
    payload: { clientId: row.id, hasToken: Boolean(token), tools: bundle.toolCount },
  });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="easy-tutor-mcp.zip"; filename*=UTF-8''${encodeURIComponent(bundle.filename)}`,
  );
  res.setHeader('Cache-Control', 'no-store');
  res.send(bundle.buffer);
});

r.post('/:id/rotate', (req, res) => {
  if (!checkParentPassword(req.body?.password, req.admin)) {
    return res.status(400).json({ error: 'wrong_password', message: '管理员密码不正确' });
  }
  const row = clientOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });

  const graceHours = Math.min(168, Math.max(0, Number(req.body?.graceHours ?? 24) || 0));
  const issued = issueToken(row.id);
  const graceUntil = graceHours
    ? new Date(Date.now() + graceHours * 3600_000).toISOString()
    : '';
  getSystemDb().prepare(
    `UPDATE mcp_clients
        SET token_hash=?, token_prefix=?, prev_token_hash=?, prev_expires_at=?
      WHERE id=?`,
  ).run(
    issued.hash, issued.prefix,
    graceUntil ? row.token_hash : '',
    graceUntil,
    row.id,
  );

  logSystemEvent({
    actor: 'parent', type: 'mcp_client.rotate',
    payload: { clientId: row.id, graceHours, graceUntil },
  });
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    ok: true,
    token: issued.token,
    graceUntil,
    client: clientView(clientOr404(row.id)),
  });
});

r.post('/:id/revoke-old', (req, res) => {
  const row = clientOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  getSystemDb().prepare(
    "UPDATE mcp_clients SET prev_token_hash='', prev_expires_at='' WHERE id=?",
  ).run(row.id);
  logSystemEvent({ actor: 'parent', type: 'mcp_client.revoke_old', payload: { clientId: row.id } });
  res.json({ ok: true, client: clientView(clientOr404(row.id)) });
});

r.post('/:id/disable', (req, res) => {
  const row = clientOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  getSystemDb().prepare('UPDATE mcp_clients SET disabled=1 WHERE id=?').run(row.id);
  logSystemEvent({ actor: 'parent', type: 'mcp_client.disable', payload: { clientId: row.id } });
  res.json({ ok: true, client: clientView(clientOr404(row.id)) });
});

r.post('/:id/enable', (req, res) => {
  const row = clientOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  getSystemDb().prepare('UPDATE mcp_clients SET disabled=0 WHERE id=?').run(row.id);
  logSystemEvent({ actor: 'parent', type: 'mcp_client.enable', payload: { clientId: row.id } });
  res.json({ ok: true, client: clientView(clientOr404(row.id)) });
});

r.delete('/:id', (req, res) => {
  const row = clientOr404(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found' });
  getSystemDb().prepare('DELETE FROM mcp_clients WHERE id=?').run(row.id);
  logSystemEvent({ actor: 'parent', type: 'mcp_client.delete', payload: { clientId: row.id, name: row.name } });
  res.json({ ok: true });
});

export default r;
