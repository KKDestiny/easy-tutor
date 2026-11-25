import crypto from 'node:crypto';
import { db, getSetting, nowIso, uid } from './db.js';
import { verifyPassword } from './passwords.js';

const TTL_MS = 24 * 3600 * 1000;

function fallbackParentPassword() {
  return process.env.PARENT_PASSWORD || '8888';
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function checkParentPassword(input) {
  const stored = getSetting('admin_password', null);
  if (stored) return verifyPassword(input || '', stored);
  // 旧库(已经初始化过、还没设置管理员密码)继续兼容 .env 密码
  return safeEqual(input || '', fallbackParentPassword());
}

export function createSession(role, learnerId = null) {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  db.prepare(
    'INSERT INTO sessions(token, role, learner_id, created_at, expires_at) VALUES(?,?,?,?,?)',
  ).run(token, role, learnerId, new Date(now).toISOString(), new Date(now + TTL_MS).toISOString());
  return token;
}

export function resolveSession(token) {
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  if (row.role === 'learner' && row.learner_id) {
    const learner = db.prepare('SELECT disabled FROM learners WHERE id = ?').get(row.learner_id);
    if (!learner || learner.disabled) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
  }
  return row;
}

export function bearer(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  // iframe 里的原生 PDF 查看器带不了 Authorization 头,只对 PDF 文件路由允许 ?token=
  if ((String(req.path || '').endsWith('/pdf') || String(req.path || '').endsWith('/file')) && req.query?.token) {
    return String(req.query.token);
  }
  return '';
}

export function auth(req, res, next) {
  const session = resolveSession(bearer(req));
  if (!session) return res.status(401).json({ error: 'unauthorized' });
  req.session = session;
  next();
}

export function requireParent(req, res, next) {
  if (req.session?.role !== 'parent') return res.status(403).json({ error: 'parent_only' });
  next();
}

/** 学习者本人或家长都可以读；家长可以读任何孩子。 */
export function canAccessLearner(req, learnerId) {
  if (req.session?.role === 'parent') return true;
  return req.session?.role === 'learner' && req.session.learner_id === learnerId;
}

export function issuePairCode(learnerId, ttlMinutes = 10) {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expires = new Date(Date.now() + ttlMinutes * 60_000).toISOString();
  db.prepare('INSERT INTO pair_codes(code, learner_id, expires_at) VALUES(?,?,?)').run(
    code, learnerId, expires,
  );
  return { code, expires, learnerId };
}

export function consumePairCode(code) {
  const row = db.prepare('SELECT * FROM pair_codes WHERE code = ?').get(String(code || ''));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row.learner_id;
}

export const sessionTtl = TTL_MS;
export const _uid = uid;
export const _nowIso = nowIso;
