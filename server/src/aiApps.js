import crypto from 'node:crypto';
import path from 'node:path';
import { db } from './db.js';

export const AI_APP_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

export function safeFilePath(value) {
  const raw = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!raw || raw.includes('\0')) return '';
  const normalized = path.posix.normalize(raw);
  if (normalized.startsWith('..') || normalized.includes('/../') || normalized === '.') return '';
  return normalized;
}

export function parseFiles(value) {
  let files = [];
  try { files = JSON.parse(value || '[]'); } catch { files = []; }
  if (!Array.isArray(files)) return [];
  return files
    .map((f) => ({ path: safeFilePath(f?.path), content: String(f?.content ?? '') }))
    .filter((f) => f.path && Buffer.byteLength(f.content, 'utf8') <= 400 * 1024)
    .slice(0, 32);
}

export function filesOfVersion(row) {
  return row ? parseFiles(row.files) : [];
}

export function findFile(files, requestPath) {
  const raw = String(requestPath || '').replace(/^\/+/, '') || 'index.html';
  const wanted = safeFilePath(raw);
  if (!wanted) return null;
  return files.find((f) => f.path === wanted) || null;
}

export function randomSlug() {
  return `app-${crypto.randomBytes(4).toString('hex')}`;
}

export function uniqueSlug(preferred = '', excludeId = '') {
  const base = String(preferred || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  let slug = /^[a-z0-9][a-z0-9-]{1,40}$/.test(base) ? base : randomSlug();
  for (let i = 0; i < 50; i += 1) {
    const clash = excludeId
      ? db.prepare('SELECT 1 FROM ai_apps WHERE slug=? AND id<>?').get(slug, excludeId)
      : db.prepare('SELECT 1 FROM ai_apps WHERE slug=?').get(slug);
    if (!clash) return slug;
    slug = randomSlug();
  }
  return `app-${crypto.randomBytes(8).toString('hex')}`;
}

/** 后台地址同时兼容应用 id 与 slug（改地址后旧 id 链接仍然可用）。 */
export function findAiApp(idOrSlug) {
  const key = String(idOrSlug || '');
  if (!key) return null;
  return db.prepare('SELECT * FROM ai_apps WHERE id=?').get(key)
    || db.prepare('SELECT * FROM ai_apps WHERE slug=?').get(key)
    || null;
}

function accessOf(row) {
  let passwords = [];
  try { passwords = JSON.parse(row.access_passwords || '[]'); } catch { passwords = []; }
  if (!Array.isArray(passwords)) passwords = [];
  return {
    locked: Boolean(row.access_locked),
    passwords: passwords.slice(0, 30).map((p) => ({
      id: String(p?.id || ''),
      value: String(p?.value || ''),
      label: String(p?.label || ''),
      expiresAt: p?.expiresAt || null,
    })).filter((p) => p.id && p.value),
  };
}

export function publicApp(row, extra = {}) {
  if (!row) return null;
  return {
    id: row.id,
    groupId: row.group_id || null,
    name: row.name,
    slug: row.slug,
    description: row.description || '',
    status: row.status,
    learnerVisible: Boolean(row.learner_visible),
    providerId: row.provider_id || '',
    model: row.model || '',
    thinkingLevel: row.thinking_level || 'medium',
    currentVersionId: row.current_version_id || '',
    coverFile: row.cover_file || '',
    logoFile: row.logo_file || '',
    shareFile: row.share_file || '',
    startedAt: row.started_at || null,
    sessionId: row.session_id || '',
    access: accessOf(row),
    aiNotice: row.ai_notice !== 0,
    aiEnabled: row.ai_enabled !== 0,
    goal: row.goal || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...extra,
  };
}

export function appSummaryRow(row) {
  const version = row.current_version_id
    ? db.prepare('SELECT version_no FROM ai_app_versions WHERE id=?').get(row.current_version_id)
    : null;
  const latest = db.prepare('SELECT MAX(version_no) AS v FROM ai_app_versions WHERE app_id=?').get(row.id);
  const first = db.prepare('SELECT MIN(created_at) AS t FROM ai_app_messages WHERE app_id=?').get(row.id);
  return publicApp(row, {
    currentVersionNo: version ? Number(version.version_no) : null,
    latestVersionNo: latest?.v == null ? null : Number(latest.v),
    messageCount: Number(db.prepare('SELECT COUNT(*) AS c FROM ai_app_messages WHERE app_id=?').get(row.id)?.c) || 0,
    firstMessageAt: first?.t || null,
  });
}

export function versionsFor(appId) {
  return db.prepare(
    'SELECT * FROM ai_app_versions WHERE app_id=? ORDER BY version_no DESC',
  ).all(appId).map((v) => {
    const files = parseFiles(v.files);
    return {
      id: v.id,
      versionNo: Number(v.version_no),
      files: files.map((f) => ({ path: f.path, size: Buffer.byteLength(f.content, 'utf8') })),
      fileCount: files.length,
      reply: v.reply,
      model: v.model,
      createdAt: v.created_at,
    };
  });
}

/** 孩子可见：已部署、未加锁且在后台开放 */
export function aiAppsForLearner() {
  return db.prepare(
    `SELECT * FROM ai_apps
      WHERE learner_visible=1 AND status='online' AND access_locked=0 AND current_version_id<>''
      ORDER BY updated_at DESC, name`,
  ).all().map((row) => {
    const app = appSummaryRow(row);
    if (app?.access) delete app.access.passwords;
    return app;
  });
}

export function aiAppVersion(app, versionId) {
  if (!app) return null;
  const id = versionId || app.current_version_id;
  if (!id) return null;
  return db.prepare('SELECT * FROM ai_app_versions WHERE id=? AND app_id=?').get(id, app.id);
}
