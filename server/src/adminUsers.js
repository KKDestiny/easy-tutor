import { getSchoolDb, getSystemDb, nowIso, uid } from './db.js';
import { hashPassword, verifyPassword } from './passwords.js';

const PRIMARY_ID = 'admin_primary';

function readSetting(conn, key, fallback) {
  const row = conn.prepare('SELECT value FROM settings WHERE key=?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

function writeSetting(conn, key, value) {
  conn.prepare(
    `INSERT INTO settings(key,value) VALUES(?,?)
     ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
  ).run(key, JSON.stringify(value));
}

function cleanUsername(value) {
  const text = String(value || '').trim();
  return text.length >= 2 && text.length <= 40 ? text : '';
}

function cleanName(value) {
  const text = String(value || '').trim().slice(0, 40);
  return text;
}

function cleanAvatar(value) {
  return String(value || '').trim().slice(0, 400000);
}

export function adminView(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    nickname: row.name,
    avatar: row.avatar || '',
    isPrimary: Boolean(row.is_primary),
    disabled: Boolean(row.disabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function ensureAdminProfile(conn, admin) {
  if (!admin?.id) return null;
  const columns = conn.prepare('PRAGMA table_info(parent_profiles)').all();
  if (!columns.length) return null;
  const now = nowIso();
  const existing = conn.prepare('SELECT * FROM parent_profiles WHERE admin_user_id=?').get(admin.id);
  if (existing) {
    if (existing.name !== admin.name || String(existing.avatar || '') !== String(admin.avatar || '')) {
      conn.prepare(
        'UPDATE parent_profiles SET name=?, avatar=?, updated_at=? WHERE id=?',
      ).run(admin.name, admin.avatar || '', now, existing.id);
    }
    return conn.prepare('SELECT * FROM parent_profiles WHERE id=?').get(existing.id);
  }
  const id = `pp_${admin.id}`;
  conn.prepare(
    `INSERT OR IGNORE INTO parent_profiles(
       id,tenant_id,name,avatar,color,admin_user_id,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?)`,
  ).run(id, 'default', admin.name, admin.avatar || '', '', admin.id, now, now);
  return conn.prepare('SELECT * FROM parent_profiles WHERE admin_user_id=?').get(admin.id);
}

/** 创建管理员表并确保主管理员与共读档案存在；初始化未完成时不创建。 */
export function ensureAdminUsers(conn = getSystemDb()) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id            TEXT PRIMARY KEY,
      username      TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      name          TEXT NOT NULL,
      avatar        TEXT NOT NULL DEFAULT '',
      is_primary    INTEGER NOT NULL DEFAULT 0,
      disabled      INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_users_primary
      ON admin_users(is_primary) WHERE is_primary=1;
  `);

  const username = cleanUsername(readSetting(conn, 'admin_username', ''));
  if (!username) return null;
  let primary = conn.prepare('SELECT * FROM admin_users WHERE is_primary=1').get();
  if (!primary) {
    const now = nowIso();
    const name = cleanName(readSetting(conn, 'admin_nickname', '管理员')) || '管理员';
    const stored = readSetting(conn, 'admin_password', '');
    const passwordHash = stored || hashPassword(process.env.PARENT_PASSWORD || '8888');
    conn.prepare(
      `INSERT OR IGNORE INTO admin_users(
         id,username,password_hash,name,avatar,is_primary,disabled,created_at,updated_at
       ) VALUES(?,?,?,?,?,?,0,?,?)`,
    ).run(PRIMARY_ID, username, passwordHash, name, '', 1, now, now);
    primary = conn.prepare('SELECT * FROM admin_users WHERE id=?').get(PRIMARY_ID);
  }
  if (primary) ensureAdminProfile(conn, primary);
  return primary;
}

export function primaryAdminUser(conn = getSystemDb()) {
  ensureAdminUsers(conn);
  return conn.prepare('SELECT * FROM admin_users WHERE is_primary=1').get() || null;
}

export function getAdminUser(id, conn = getSystemDb()) {
  if (!id) return null;
  return conn.prepare('SELECT * FROM admin_users WHERE id=?').get(String(id)) || null;
}

export function findAdminByUsername(username, conn = getSystemDb()) {
  const input = String(username || '').trim();
  if (!input) return null;
  return conn.prepare('SELECT * FROM admin_users WHERE username=?').get(input) || null;
}

export function listAdminUsers(conn = getSystemDb()) {
  ensureAdminUsers(conn);
  return conn.prepare(
    'SELECT * FROM admin_users ORDER BY is_primary DESC, created_at, username',
  ).all();
}

export function checkAdminLogin(username, password, conn = getSystemDb()) {
  const user = findAdminByUsername(username, conn);
  if (!user || user.disabled) return null;
  return verifyPassword(password || '', user.password_hash) ? user : null;
}

function assertUniqueUsername(conn, username, exceptId = '') {
  const hit = conn.prepare(
    'SELECT id FROM admin_users WHERE username=? AND id<>?',
  ).get(username, exceptId);
  if (hit) throw Object.assign(new Error('登录账号已存在'), { status: 409 });
}

export function createAdminUser({ username, password, name, avatar } = {}) {
  const conn = getSystemDb();
  ensureAdminUsers(conn);
  const login = cleanUsername(username);
  if (!login) throw Object.assign(new Error('登录账号需为 2 至 40 位字符'), { status: 400 });
  const displayName = cleanName(name);
  if (!displayName) throw Object.assign(new Error('请填写家长名字'), { status: 400 });
  const pw = String(password || '');
  if (pw.length < 6) throw Object.assign(new Error('登录密码至少 6 位'), { status: 400 });
  if (pw.length > 128) throw Object.assign(new Error('登录密码不能超过 128 位'), { status: 400 });
  assertUniqueUsername(conn, login);
  const now = nowIso();
  const id = uid('au_');
  conn.prepare(
    `INSERT INTO admin_users(
       id,username,password_hash,name,avatar,is_primary,disabled,created_at,updated_at
     ) VALUES(?,?,?,?,?,0,0,?,?)`,
  ).run(id, login, hashPassword(pw), displayName, cleanAvatar(avatar), now, now);
  const row = getAdminUser(id, conn);
  ensureAdminProfile(conn, row);
  return row;
}

export function updateAdminUser(id, patch = {}) {
  const conn = getSystemDb();
  ensureAdminUsers(conn);
  const row = getAdminUser(id, conn);
  if (!row) throw Object.assign(new Error('管理员账号不存在'), { status: 404 });
  const primary = Boolean(row.is_primary);
  const username = primary
    ? row.username
    : (patch.username == null ? row.username : cleanUsername(patch.username));
  if (!username) throw Object.assign(new Error('登录账号需为 2 至 40 位字符'), { status: 400 });
  const name = patch.name == null ? row.name : cleanName(patch.name);
  if (!name) throw Object.assign(new Error('请填写家长名字'), { status: 400 });
  const avatar = patch.avatar == null ? (row.avatar || '') : cleanAvatar(patch.avatar);
  const disabled = primary ? 0 : (patch.disabled == null ? row.disabled : (patch.disabled ? 1 : 0));
  let passwordHash = row.password_hash;
  if (patch.password != null && String(patch.password) !== '') {
    const pw = String(patch.password);
    if (pw.length < 6) throw Object.assign(new Error('登录密码至少 6 位'), { status: 400 });
    if (pw.length > 128) throw Object.assign(new Error('登录密码不能超过 128 位'), { status: 400 });
    passwordHash = hashPassword(pw);
  }
  if (!primary && username.toLowerCase() !== row.username.toLowerCase()) {
    assertUniqueUsername(conn, username, row.id);
  }
  conn.prepare(
    `UPDATE admin_users
        SET username=?, password_hash=?, name=?, avatar=?, disabled=?, updated_at=?
      WHERE id=?`,
  ).run(username, passwordHash, name, avatar, disabled, nowIso(), row.id);
  if (primary) {
    writeSetting(conn, 'admin_username', username);
    writeSetting(conn, 'admin_nickname', name);
    if (patch.password != null && String(patch.password) !== '') {
      writeSetting(conn, 'admin_password', passwordHash);
    }
  }
  const updated = getAdminUser(row.id, conn);
  ensureAdminProfile(conn, updated);
  return updated;
}

export function deleteAdminUser(id) {
  const conn = getSystemDb();
  ensureAdminUsers(conn);
  const row = getAdminUser(id, conn);
  if (!row) throw Object.assign(new Error('管理员账号不存在'), { status: 404 });
  if (row.is_primary) throw Object.assign(new Error('主管理员不能删除'), { status: 400 });
  conn.prepare('DELETE FROM admin_users WHERE id=?').run(row.id);
  conn.prepare('DELETE FROM parent_profiles WHERE admin_user_id=?').run(row.id);
  return row;
}

/** 修改密码后吊销该账号的其他登录会话；主管理员同时清掉旧版无 user_id 的会话。 */
export function revokeAdminSessions(adminId, exceptToken = '') {
  const ids = [String(adminId || '')];
  const row = getAdminUser(adminId);
  if (row?.is_primary) ids.push('');
  let changes = 0;
  for (const conn of [getSystemDb(), getSchoolDb()]) {
    for (const userId of ids) {
      changes += conn.prepare(
        "DELETE FROM sessions WHERE role='parent' AND token<>? AND user_id=?",
      ).run(String(exceptToken || ''), userId).changes;
    }
  }
  return changes;
}

export function verifyAdminPassword(admin, password) {
  return Boolean(admin?.password_hash) && verifyPassword(password || '', admin.password_hash);
}
