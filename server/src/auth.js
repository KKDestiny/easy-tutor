import crypto from 'node:crypto';
import { db, getSchoolDb, getSystemDb, getSystemSetting } from './db.js';
import { verifyPassword } from './passwords.js';
import { visibleToAdmin } from './school.js';
import { DEFAULT_TENANT_ID, tenantOf } from './tenant.js';
import { deploymentMode } from './setup.js';

const DEFAULT_SESSION_POLICY = { adminHours: 12, learnerHours: 168 };

function normalizeHours(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(24 * 30, Math.round(n))) : fallback;
}

/** 登录有效期是系统级设置：管理员较短，孩子端默认 7 天。 */
export function getSessionPolicy() {
  const raw = getSystemSetting('session_policy', {});
  const adminHours = normalizeHours(raw?.adminHours, DEFAULT_SESSION_POLICY.adminHours);
  const learnerHours = normalizeHours(raw?.learnerHours, DEFAULT_SESSION_POLICY.learnerHours);
  return { adminHours, learnerHours };
}

function sessionTtlMs(role) {
  const policy = getSessionPolicy();
  if (role === 'parent') return policy.adminHours * 3600 * 1000;
  if (role === 'learner' || role === 'guardian') return policy.learnerHours * 3600 * 1000;
  return 24 * 3600 * 1000;
}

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
  const stored = getSystemSetting('admin_password', null);
  if (stored) return verifyPassword(input || '', stored);
  // 旧库(已经初始化过、还没设置管理员密码)继续兼容 .env 密码
  return safeEqual(input || '', fallbackParentPassword());
}

/** 管理员账号：旧库没有记录时回退到 admin，保证升级后仍能登录。 */
export function adminUsername() {
  return String(getSystemSetting('admin_username', '') || 'admin');
}

/** 管理员昵称：只用于后台显示和审计，不参与登录。 */
export function adminNickname() {
  return String(getSystemSetting('admin_nickname', '') || '管理员').slice(0, 40);
}

export function checkParentLogin(username, password) {
  const input = String(username || '').trim();
  if (!input || input.length > 40) return false;
  if (input.toLowerCase() !== adminUsername().toLowerCase()) return false;
  return checkParentPassword(password);
}

export function createSession(role, learnerId = null, userId = '', tenantId = '') {
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  const expiresAt = new Date(now + sessionTtlMs(role)).toISOString();
  let tid = String(tenantId || '').trim();
  if (!tid && learnerId) {
    const learner = db.prepare('SELECT tenant_id FROM learners WHERE id=?').get(String(learnerId));
    tid = learner?.tenant_id || DEFAULT_TENANT_ID;
  }
  if (!tid) tid = DEFAULT_TENANT_ID;
  const insert = (conn) => conn.prepare(
    'INSERT INTO sessions(token, role, learner_id, user_id, tenant_id, created_at, expires_at) VALUES(?,?,?,?,?,?,?)',
  ).run(token, role, learnerId, userId || '', tid, new Date(now).toISOString(), expiresAt);
  if (role === 'parent') {
    // 管理员会话写入两个空间库：切换模式后无需重新登录。
    insert(getSystemDb());
    insert(getSchoolDb());
    return token;
  }
  insert(db);
  return token;
}

export function checkStaffLogin(username, password) {
  const row = db.prepare('SELECT * FROM staff_users WHERE username=?').get(String(username || '').trim());
  if (!row || row.disabled) return null;
  return verifyPassword(password || '', row.password_hash) ? row : null;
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
  if (['teacher', 'researcher', 'auditor'].includes(row.role) && row.user_id) {
    const staff = db.prepare('SELECT disabled FROM staff_users WHERE id = ?').get(row.user_id);
    if (!staff || staff.disabled) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
  }
  return row;
}

export function bearer(req) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  // iframe/图片/音视频标签带不了 Authorization 头，只对只读文件与封面路由允许 ?token=
  if ((String(req.path || '').endsWith('/pdf')
    || String(req.path || '').endsWith('/file')
    || String(req.path || '').endsWith('/cover')
    || String(req.originalUrl || '').split('?')[0].endsWith('/migration/export')) && req.query?.token) {
    return String(req.query.token);
  }
  return '';
}

export function auth(req, res, next) {
  const token = bearer(req);
  const session = resolveSession(token);
  if (!session) return res.status(401).json({ error: 'unauthorized' });
  req.token = token;
  req.session = session;
  req.tenantId = session.tenant_id || DEFAULT_TENANT_ID;
  if (session.user_id) {
    req.staff = db.prepare('SELECT * FROM staff_users WHERE id=?').get(session.user_id) || null;
  }
  next();
}

export function requireParent(req, res, next) {
  if (req.session?.role !== 'parent') return res.status(403).json({ error: 'parent_only' });
  next();
}

export function requireLearner(req, res, next) {
  if (req.session?.role !== 'learner' || !req.session.learner_id) {
    return res.status(403).json({ error: 'learner_only' });
  }
  next();
}

export function requireTeacher(req, res, next) {
  if (req.session?.role !== 'teacher') return res.status(403).json({ error: 'teacher_only' });
  if (!req.staff) return res.status(403).json({ error: 'teacher_only' });
  next();
}

export function requireGuardian(req, res, next) {
  if (req.session?.role !== 'guardian' || !req.session.learner_id) {
    return res.status(403).json({ error: 'guardian_only' });
  }
  next();
}

export function requireResearcher(req, res, next) {
  if (!['researcher', 'auditor'].includes(req.session?.role)) {
    return res.status(403).json({ error: 'researcher_only' });
  }
  next();
}

/**
 * 部署模式门禁：家庭模式与学校模式是两套系统，各自只挂载自己的管理接口。
 * 模式在初始化时确定，由服务端强制，浏览器无法绕过。
 */
export function requireMode(mode) {
  return (req, res, next) => {
    if (deploymentMode() === mode) return next();
    const message = mode === 'school'
      ? '当前系统为家庭模式，未启用学校功能'
      : '当前系统为学校模式，未启用家庭功能';
    return res.status(403).json({ error: 'mode_forbidden', message });
  };
}

/** 学习者本人或当前学校的管理员可以读；管理员不能跨学校读取孩子。 */
export function canAccessLearner(req, learnerId) {
  if (req.session?.role === 'parent') {
    const learner = db.prepare('SELECT school_id, tenant_id FROM learners WHERE id=?').get(String(learnerId || ''));
    return visibleToAdmin(learner, tenantOf(req));
  }
  return req.session?.role === 'learner' && req.session.learner_id === learnerId;
}

function pairKind(kind) {
  return kind === 'guardian' ? 'guardian' : 'learner';
}

function newPairCode() {
  for (let i = 0; i < 30; i += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!db.prepare('SELECT 1 FROM pair_codes WHERE code=?').get(code)) return code;
  }
  throw new Error('无法生成唯一配对码');
}

/** 读取或创建长期有效的配对码；只要家长不重置就一直不变。 */
export function ensurePairCode(learnerId, kind = 'learner') {
  const k = pairKind(kind);
  const existing = db.prepare('SELECT * FROM pair_codes WHERE learner_id=? AND kind=?').get(learnerId, k);
  if (existing) {
    return { code: existing.code, expires: null, learnerId, kind: k, persistent: true, created: false };
  }
  const code = newPairCode();
  db.prepare('INSERT INTO pair_codes(code,learner_id,kind,expires_at) VALUES(?,?,?,\'\')')
    .run(code, learnerId, k);
  return { code, expires: null, learnerId, kind: k, persistent: true, created: true };
}

/** 家长主动重置：旧码立即失效，新码长期有效。 */
export function resetPairCode(learnerId, kind = 'learner') {
  const k = pairKind(kind);
  const code = newPairCode();
  db.prepare('DELETE FROM pair_codes WHERE learner_id=? AND kind=?').run(learnerId, k);
  db.prepare('INSERT INTO pair_codes(code,learner_id,kind,expires_at) VALUES(?,?,?,\'\')')
    .run(code, learnerId, k);
  return { code, expires: null, learnerId, kind: k, persistent: true, created: true };
}

export function consumePairCode(code, kind = 'learner') {
  const row = db.prepare('SELECT * FROM pair_codes WHERE code = ?').get(String(code || ''));
  if (!row) return null;
  if (row.expires_at) {
    const expires = new Date(row.expires_at).getTime();
    if (!Number.isFinite(expires) || expires < Date.now()) return null;
  }
  if ((row.kind || 'learner') !== kind) return null;
  return row;
}
