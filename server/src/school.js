import { AsyncLocalStorage } from 'node:async_hooks';
import { db, getSetting, setSetting } from './db.js';

const CURRENT_SCHOOL_KEY = 'current_school_id';

/** 请求级学校上下文：家庭模式用它固定绑定家庭空间，不影响其他请求。 */
const schoolScope = new AsyncLocalStorage();

export function runWithSchoolScope(schoolId, fn) {
  return schoolScope.run(String(schoolId || ''), fn);
}

export function schoolScopeId() {
  return schoolScope.getStore() || '';
}

export function schoolById(id) {
  return db.prepare('SELECT * FROM schools WHERE id=?').get(String(id || '')) || null;
}

/**
 * 管理员当前正在维护的学校。教师、学生、家长查看不走这个设置：
 * 他们始终从自己的 staff_users.school_id / learners.school_id 取学校。
 */
export function currentSchool() {
  const scoped = schoolById(schoolScopeId());
  if (scoped) return scoped;
  const saved = schoolById(getSetting(CURRENT_SCHOOL_KEY, ''));
  if (saved) return saved;
  return db.prepare('SELECT * FROM schools ORDER BY created_at LIMIT 1').get()
    || { id: 'school_default', name: '本校', code: '' };
}

/**
 * 管理端学校上下文：家庭部署由请求头固定绑定家庭学校；
 * 学校部署为空，管理员全局管理所有学校，数据行各自带 school_id。
 */
export function adminSchoolScope() {
  return schoolScopeId();
}

/** 管理端数据可见性守卫：带上下文时只允许该学校；全局管理员允许所有学校。 */
export function visibleToAdmin(row) {
  if (!row) return false;
  const scope = schoolScopeId();
  if (!scope) return true;
  return String(row.school_id || 'school_default') === scope;
}

/** 学校规模计数：学生 / 在职教师 / 班级。学校卡片、区域视图与总览共用同一口径。 */
export function schoolCounts(schoolId) {
  const one = (sql) => Number(db.prepare(sql).get(String(schoolId || ''))?.c) || 0;
  return {
    students: one('SELECT COUNT(*) AS c FROM learners WHERE school_id=?'),
    teachers: one("SELECT COUNT(*) AS c FROM staff_users WHERE school_id=? AND role='teacher' AND disabled=0"),
    classes: one('SELECT COUNT(*) AS c FROM learner_groups WHERE school_id=?'),
  };
}

/** 每个学校有自己的当前学期，避免切换学校后教师与学生落到别的学期。 */
export function currentTerm(schoolId = currentSchool().id) {
  const id = String(schoolId || currentSchool().id);
  return db.prepare('SELECT * FROM terms WHERE school_id=? AND is_current=1 ORDER BY created_at DESC LIMIT 1').get(id)
    || db.prepare('SELECT * FROM terms WHERE school_id=? ORDER BY created_at DESC LIMIT 1').get(id)
    || { id: 'term_current', name: '当前学期', school_id: id, start_date: '', end_date: '' };
}

export function schoolOfStaff(staff) {
  return schoolById(staff?.school_id) || currentSchool();
}

export function schoolOfLearner(learner) {
  return schoolById(learner?.school_id) || currentSchool();
}

/** 教研员/督导被授权的学校；未配置时退回账号所属学校。 */
export function staffSchoolIds(staff) {
  if (!staff?.id) return [];
  const rows = db.prepare('SELECT school_id FROM staff_school_access WHERE staff_id=? ORDER BY created_at').all(staff.id);
  if (rows.length) return rows.map((x) => x.school_id);
  return staff.school_id ? [staff.school_id] : [];
}

export function setStaffSchoolAccess(staffId, schoolIds = []) {
  const ids = Array.from(new Set((Array.isArray(schoolIds) ? schoolIds : [])
    .map((id) => String(id || '').trim())
    .filter((id) => Boolean(schoolById(id)))));
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM staff_school_access WHERE staff_id=?').run(staffId);
    const insert = db.prepare('INSERT OR IGNORE INTO staff_school_access(staff_id,school_id,created_at) VALUES(?,?,?)');
    const now = new Date().toISOString();
    for (const id of ids) insert.run(staffId, id, now);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  return ids;
}

export function publicStaff(row) {
  if (!row) return null;
  return {
    id: row.id,
    schoolId: row.school_id || 'school_default',
    username: row.username,
    name: row.name,
    role: row.role,
    disabled: Boolean(row.disabled),
    createdAt: row.created_at,
    ...(['researcher', 'auditor'].includes(row.role) ? { schoolIds: staffSchoolIds(row) } : {}),
  };
}

export function teacherAssignments(teacherId, termId = currentTerm().id) {
  return db.prepare(
    `SELECT ta.*, g.name AS group_name, g.grade AS group_grade
       FROM teacher_assignments ta
       JOIN learner_groups g ON g.id = ta.group_id
      WHERE ta.teacher_id = ? AND ta.term_id = ? AND ta.school_id = g.school_id
      ORDER BY g.name, ta.subject, ta.role`,
  ).all(teacherId, termId);
}

export function teacherGroups(teacherId, termId = currentTerm().id) {
  const rows = teacherAssignments(teacherId, termId);
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.group_id)) {
      map.set(row.group_id, {
        id: row.group_id,
        name: row.group_name,
        grade: row.group_grade,
        subjects: new Set(),
        isHomeroom: false,
        students: Number(db.prepare('SELECT COUNT(*) AS c FROM learners WHERE group_id=?').get(row.group_id)?.c) || 0,
      });
    }
    const group = map.get(row.group_id);
    if (row.role === 'homeroom') group.isHomeroom = true;
    if (row.subject) group.subjects.add(row.subject);
  }
  return Array.from(map.values()).map((g) => ({ ...g, subjects: Array.from(g.subjects) }));
}

/** 教师访问班级：学期按班级所在学校的当前学期解析，不依赖全局状态。 */
export function teacherCanAccessGroup(teacherId, groupId, termId = null) {
  const group = db.prepare('SELECT school_id FROM learner_groups WHERE id=?').get(String(groupId || ''));
  if (!group) return false;
  const term = termId || currentTerm(group.school_id).id;
  return Boolean(db.prepare(
    `SELECT 1 FROM teacher_assignments ta
       JOIN learner_groups g ON g.id=ta.group_id
      WHERE ta.teacher_id=? AND ta.group_id=? AND ta.term_id=? AND ta.school_id=g.school_id LIMIT 1`,
  ).get(teacherId, groupId, term));
}

/** 教师访问学生：学期按学生所在学校的当前学期解析。 */
export function teacherCanAccessLearner(teacherId, learnerId, termId = null) {
  const learner = db.prepare('SELECT group_id, school_id FROM learners WHERE id=?').get(learnerId);
  if (!learner?.group_id) return false;
  const term = termId || currentTerm(learner.school_id).id;
  return teacherAssignedInSchool(teacherId, learner.group_id, term, learner.school_id);
}

function teacherAssignedInSchool(teacherId, groupId, termId, schoolId) {
  return Boolean(db.prepare(
    `SELECT 1 FROM teacher_assignments ta
       JOIN learner_groups g ON g.id=ta.group_id
      WHERE ta.teacher_id=? AND ta.group_id=? AND ta.term_id=?
        AND ta.school_id=g.school_id AND g.school_id=? LIMIT 1`,
  ).get(teacherId, groupId, termId, schoolId));
}

/** 教师撰写评语权限：学期按学生所在学校的当前学期解析。 */
export function teacherCanWriteComment(teacherId, learner, type, subject, termId = null) {
  if (!teacherId || !learner?.group_id) return false;
  const term = termId || currentTerm(learner.school_id).id;
  if (type === 'homeroom' || type === 'comprehensive') {
    return Boolean(db.prepare(
      `SELECT 1 FROM teacher_assignments ta
         JOIN learner_groups g ON g.id=ta.group_id
        WHERE ta.teacher_id=? AND ta.group_id=? AND ta.term_id=? AND ta.role='homeroom'
          AND ta.school_id=g.school_id AND g.school_id=? LIMIT 1`,
    ).get(teacherId, learner.group_id, term, learner.school_id));
  }
  if (type === 'subject') {
    return Boolean(db.prepare(
      `SELECT 1 FROM teacher_assignments ta
         JOIN learner_groups g ON g.id=ta.group_id
        WHERE ta.teacher_id=? AND ta.group_id=? AND ta.term_id=? AND ta.role='subject' AND ta.subject=?
          AND ta.school_id=g.school_id AND g.school_id=? LIMIT 1`,
    ).get(teacherId, learner.group_id, term, String(subject || ''), learner.school_id));
  }
  return false;
}

export function feedbackSalt() {
  const existing = getSetting('feedback_salt', '');
  if (existing) return existing;
  const salt = `fs_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  setSetting('feedback_salt', salt);
  return salt;
}
