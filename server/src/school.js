import { db, getSetting, setSetting } from './db.js';

export function currentSchool() {
  return db.prepare('SELECT * FROM schools ORDER BY created_at LIMIT 1').get()
    || { id: 'school_default', name: '本校' };
}

export function currentTerm() {
  return db.prepare('SELECT * FROM terms WHERE is_current=1 ORDER BY created_at DESC LIMIT 1').get()
    || db.prepare('SELECT * FROM terms ORDER BY created_at DESC LIMIT 1').get()
    || { id: 'term_current', name: '当前学期', school_id: 'school_default', start_date: '', end_date: '' };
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
  };
}

export function teacherAssignments(teacherId, termId = currentTerm().id) {
  return db.prepare(
    `SELECT ta.*, g.name AS group_name, g.grade AS group_grade
       FROM teacher_assignments ta
       JOIN learner_groups g ON g.id = ta.group_id
      WHERE ta.teacher_id = ? AND ta.term_id = ?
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

export function teacherCanAccessGroup(teacherId, groupId, termId = currentTerm().id) {
  return Boolean(db.prepare(
    'SELECT 1 FROM teacher_assignments WHERE teacher_id=? AND group_id=? AND term_id=? LIMIT 1',
  ).get(teacherId, groupId, termId));
}

export function teacherCanAccessLearner(teacherId, learnerId, termId = currentTerm().id) {
  const learner = db.prepare('SELECT group_id FROM learners WHERE id=?').get(learnerId);
  if (!learner?.group_id) return false;
  return teacherCanAccessGroup(teacherId, learner.group_id, termId);
}

export function teacherCanWriteComment(teacherId, learner, type, subject, termId = currentTerm().id) {
  if (!teacherId || !learner?.group_id) return false;
  if (type === 'homeroom' || type === 'comprehensive') {
    return Boolean(db.prepare(
      "SELECT 1 FROM teacher_assignments WHERE teacher_id=? AND group_id=? AND term_id=? AND role='homeroom' LIMIT 1",
    ).get(teacherId, learner.group_id, termId));
  }
  if (type === 'subject') {
    return Boolean(db.prepare(
      "SELECT 1 FROM teacher_assignments WHERE teacher_id=? AND group_id=? AND term_id=? AND role='subject' AND subject=? LIMIT 1",
    ).get(teacherId, learner.group_id, termId, String(subject || '')));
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
