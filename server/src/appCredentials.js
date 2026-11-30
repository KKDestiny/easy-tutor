import crypto from 'node:crypto';
import { getSchoolDb, getSystemDb } from './db.js';
import { MCP_SCOPES } from './mcp/tokens.js';

export const APP_ALL_SCOPE = '*';
export const APP_SCOPES = [
  { key: APP_ALL_SCOPE, group: '全部', short: '允许全部操作', label: '允许全部操作，包括以后新增的模块' },
  ...MCP_SCOPES,
];

const SCOPE_KEYS = new Set(APP_SCOPES.map((s) => s.key));

export function normalizeAppScopes(input) {
  const list = Array.isArray(input) ? input : (input == null ? [APP_ALL_SCOPE] : [input]);
  const scopes = Array.from(new Set(list.map((v) => String(v).trim()).filter(Boolean)));
  if (!scopes.length) return [APP_ALL_SCOPE];
  if (scopes.includes(APP_ALL_SCOPE)) return [APP_ALL_SCOPE];
  const bad = scopes.find((key) => !SCOPE_KEYS.has(key));
  if (bad) throw Object.assign(new Error(`不支持的授权范围：${bad}`), { status: 400 });
  return scopes;
}

/** AppId 公开；AppKey 只在创建或重置时返回一次。 */
export function issueAppCredential() {
  const appId = `app_${crypto.randomBytes(12).toString('hex')}`;
  const appKey = `ak_${crypto.randomBytes(24).toString('hex')}`;
  return {
    appId,
    appKey,
    keyHash: crypto.createHash('sha256').update(appKey).digest('hex'),
    keyPrefix: appKey.slice(0, 11),
  };
}

export function hashAppKey(appKey) {
  return crypto.createHash('sha256').update(String(appKey || '')).digest('hex');
}

export function verifyAppKey(appKey, expectedHash) {
  if (!appKey || !expectedHash) return false;
  const actual = Buffer.from(hashAppKey(appKey), 'hex');
  const expected = Buffer.from(String(expectedHash), 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function parseAppScopes(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) && list.length ? list.map(String) : [APP_ALL_SCOPE];
  } catch {
    return [APP_ALL_SCOPE];
  }
}

export function publicAppCredential(row) {
  return {
    appId: row.app_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: parseAppScopes(row.scopes),
    space: row.space || 'family',
    useCount: Number(row.use_count) || 0,
    lastUsedAt: row.last_used_at || '',
    createdAt: row.created_at,
  };
}

/** AppId/AppKey 存在于系统库；业务数据按凭证签发时的空间读取。 */
export function appCredentialDb() {
  return getSystemDb();
}

export function spaceDb(space) {
  return space === 'school' ? getSchoolDb() : getSystemDb();
}
