import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { hashPassword } from '../passwords.js';
import {
  currentSchool, currentTerm, publicStaff, setCurrentSchool, setStaffSchoolAccess, staffSchoolIds,
} from '../school.js';

const r = Router();
r.use(auth, requireParent);

function staffRole(value) {
  return ['teacher', 'researcher', 'auditor'].includes(value) ? value : '';
}

function schoolCard(s) {
  const count = (sql) => Number(db.prepare(sql).get(s.id)?.c) || 0;
  return {
    id: s.id,
    name: s.name,
    code: s.code || '',
    createdAt: s.created_at,
    studentCount: count('SELECT COUNT(*) AS c FROM learners WHERE school_id=?'),
    teacherCount: count("SELECT COUNT(*) AS c FROM staff_users WHERE school_id=? AND role='teacher' AND disabled=0"),
    classCount: count('SELECT COUNT(*) AS c FROM learner_groups WHERE school_id=?'),
    isCurrent: s.id === currentSchool().id,
  };
}

r.get('/', (req, res) => {
  const school = currentSchool();
  const term = currentTerm(school.id);
  const terms = db.prepare('SELECT * FROM terms WHERE school_id=? ORDER BY created_at DESC').all(school.id);
  res.json({
    school: { id: school.id, name: school.name, code: school.code || '' },
    currentTerm: term,
    terms: terms.map((t) => ({
      id: t.id, name: t.name, startDate: t.start_date, endDate: t.end_date,
      isCurrent: Boolean(t.is_current),
    })),
    schools: db.prepare('SELECT * FROM schools ORDER BY created_at').all().map(schoolCard),
  });
});

r.post('/', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const code = String(req.body?.code || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '学校名称不能为空' });
  if (code && db.prepare('SELECT 1 FROM schools WHERE code=?').get(code)) {
    return res.status(409).json({ error: 'duplicate_code', message: '学校编码已存在' });
  }
  const id = uid('school_');
  const now = new Date();
  const year = now.getMonth() + 1 >= 9 ? now.getFullYear() : now.getFullYear() - 1;
  const termName = String(req.body?.termName || `${year}-${year + 1} 学年第一学期`).trim().slice(0, 80);
  db.exec('BEGIN');
  try {
    db.prepare('INSERT INTO schools(id,name,code,created_at) VALUES(?,?,?,?)').run(id, name, code, nowIso());
    db.prepare(
      'INSERT INTO terms(id,school_id,name,start_date,end_date,is_current,created_at) VALUES(?,?,?,?,?,1,?)',
    ).run(uid('term_'), id, termName, `${year}-09-01`, `${year + 1}-01-31`, nowIso());
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'create_failed', message: '创建学校失败' });
  }
  setCurrentSchool(id);
  logEvent({ actor: 'parent', type: 'school.create', payload: { schoolId: id, name, code } });
  res.status(201).json({
    school: { ...schoolCard(db.prepare('SELECT * FROM schools WHERE id=?').get(id)), isCurrent: true },
    currentTerm: currentTerm(id),
  });
});

r.post('/switch', (req, res) => {
  const school = setCurrentSchool(req.body?.schoolId);
  if (!school) return res.status(404).json({ error: 'not_found', message: '学校不存在' });
  logEvent({ actor: 'parent', type: 'school.switch', payload: { schoolId: school.id } });
  res.json({ school, currentTerm: currentTerm(school.id) });
});

r.patch('/', (req, res) => {
  const school = currentSchool();
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const code = req.body?.code == null ? (school.code || '') : String(req.body.code).trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '学校名称不能为空' });
  db.prepare('UPDATE schools SET name=?, code=? WHERE id=?').run(name, code, school.id);
  logEvent({ actor: 'parent', type: 'school.update', payload: { schoolId: school.id, name, code } });
  res.json({ ok: true, school: { id: school.id, name, code } });
});

r.get('/terms', (req, res) => {
  const rows = db.prepare('SELECT * FROM terms WHERE school_id=? ORDER BY created_at DESC').all(currentSchool().id);
  res.json(rows.map((t) => ({
    id: t.id, name: t.name, startDate: t.start_date, endDate: t.end_date,
    isCurrent: Boolean(t.is_current),
  })));
});

r.post('/terms', (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const startDate = String(req.body?.startDate || '').slice(0, 10);
  const endDate = String(req.body?.endDate || '').slice(0, 10);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '学期名称不能为空' });
  if (startDate && !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return res.status(400).json({ error: 'bad_date' });
  if (endDate && !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return res.status(400).json({ error: 'bad_date' });
  const makeCurrent = req.body?.isCurrent === true;
  const id = uid('term_');
  const school = currentSchool();
  db.exec('BEGIN');
  try {
    if (makeCurrent) db.prepare('UPDATE terms SET is_current=0 WHERE school_id=?').run(school.id);
    db.prepare(
      'INSERT INTO terms(id,school_id,name,start_date,end_date,is_current,created_at) VALUES(?,?,?,?,?,?,?)',
    ).run(id, school.id, name, startDate, endDate, makeCurrent ? 1 : 0, nowIso());
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'create_failed' });
  }
  res.status(201).json({ id, name, startDate, endDate, isCurrent: makeCurrent });
});

r.patch('/terms/:id/current', (req, res) => {
  const row = db.prepare('SELECT * FROM terms WHERE id=?').get(req.params.id);
  if (!row || row.school_id !== currentSchool().id) return res.status(404).json({ error: 'not_found' });
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE terms SET is_current=0 WHERE school_id=?').run(row.school_id);
    db.prepare('UPDATE terms SET is_current=1 WHERE id=?').run(row.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'update_failed' });
  }
  res.json({ ok: true, id: row.id });
});

r.get('/staff', (req, res) => {
  const schoolId = currentSchool().id;
  const rows = db.prepare('SELECT * FROM staff_users WHERE school_id=? ORDER BY created_at').all(schoolId);
  const assignments = db.prepare(
    `SELECT ta.*, g.name AS group_name, g.grade AS group_grade
       FROM teacher_assignments ta JOIN learner_groups g ON g.id=ta.group_id
      WHERE ta.school_id=? AND g.school_id=?
      ORDER BY ta.created_at`,
  ).all(schoolId, schoolId);
  const byTeacher = new Map();
  for (const a of assignments) {
    if (!byTeacher.has(a.teacher_id)) byTeacher.set(a.teacher_id, []);
    byTeacher.get(a.teacher_id).push({
      id: a.id, termId: a.term_id, groupId: a.group_id, groupName: a.group_name,
      groupGrade: a.group_grade, subject: a.subject, role: a.role,
    });
  }
  res.json({
    staff: rows.map((row) => ({
      ...publicStaff(row),
      assignments: byTeacher.get(row.id) || [],
    })),
  });
});

r.post('/staff', (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase().slice(0, 40);
  const name = String(req.body?.name || '').trim().slice(0, 40);
  const password = String(req.body?.password || '');
  const role = staffRole(req.body?.role);
  if (!username || !/^[a-z0-9._-]{2,40}$/.test(username)) {
    return res.status(400).json({ error: 'bad_username', message: '账号需为 2 至 40 位字母、数字、点、下划线或短横线' });
  }
  if (!name) return res.status(400).json({ error: 'bad_request', message: '姓名不能为空' });
  if (password.length < 6) return res.status(400).json({ error: 'bad_password', message: '密码至少 6 位' });
  if (!role) return res.status(400).json({ error: 'bad_role', message: '角色不正确' });
  if (db.prepare('SELECT 1 FROM staff_users WHERE username=?').get(username)) {
    return res.status(409).json({ error: 'duplicate_username', message: '这个账号已存在' });
  }
  const id = uid('staff_');
  const schoolId = currentSchool().id;
  db.prepare(
    'INSERT INTO staff_users(id,school_id,username,name,password_hash,role,disabled,created_at) VALUES(?,?,?,?,?,?,0,?)',
  ).run(id, schoolId, username, name, hashPassword(password), role, nowIso());
  if (['researcher', 'auditor'].includes(role)) {
    const requested = Array.isArray(req.body?.schoolIds) && req.body.schoolIds.length ? req.body.schoolIds : [schoolId];
    setStaffSchoolAccess(id, requested);
  }
  logEvent({ actor: 'parent', type: 'staff.create', payload: { staffId: id, username, role, schoolId } });
  res.status(201).json({ ...publicStaff(db.prepare('SELECT * FROM staff_users WHERE id=?').get(id)), assignments: [] });
});

r.patch('/staff/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM staff_users WHERE id=?').get(req.params.id);
  if (!cur || cur.school_id !== currentSchool().id) {
    return res.status(404).json({ error: 'not_found', message: '教师不存在' });
  }
  const name = req.body?.name != null ? String(req.body.name).trim().slice(0, 40) : cur.name;
  const role = req.body?.role != null ? staffRole(req.body.role) : cur.role;
  const disabled = req.body?.disabled == null ? cur.disabled : (req.body.disabled ? 1 : 0);
  const password = req.body?.password == null ? '' : String(req.body.password);
  if (!name) return res.status(400).json({ error: 'bad_request', message: '姓名不能为空' });
  if (!role) return res.status(400).json({ error: 'bad_role', message: '角色不正确' });
  if (password && password.length < 6) return res.status(400).json({ error: 'bad_password', message: '密码至少 6 位' });
  if (password) {
    db.prepare('UPDATE staff_users SET name=?, role=?, disabled=?, password_hash=? WHERE id=?')
      .run(name, role, disabled, hashPassword(password), cur.id);
  } else {
    db.prepare('UPDATE staff_users SET name=?, role=?, disabled=? WHERE id=?')
      .run(name, role, disabled, cur.id);
  }
  if (['researcher', 'auditor'].includes(role)) {
    const existing = staffSchoolIds({ ...cur, role });
    const ids = Array.isArray(req.body?.schoolIds) ? req.body.schoolIds : existing;
    setStaffSchoolAccess(cur.id, ids.length ? ids : [cur.school_id]);
  } else {
    db.prepare('DELETE FROM staff_school_access WHERE staff_id=?').run(cur.id);
  }
  if (disabled) db.prepare("DELETE FROM sessions WHERE user_id=?").run(cur.id);
  logEvent({
    actor: 'parent', type: 'staff.update',
    payload: { staffId: cur.id, name, role, disabled: Boolean(disabled), passwordChanged: Boolean(password) },
  });
  res.json(publicStaff(db.prepare('SELECT * FROM staff_users WHERE id=?').get(cur.id)));
});

r.delete('/staff/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM staff_users WHERE id=?').get(req.params.id);
  if (!cur || cur.school_id !== currentSchool().id) return res.status(404).json({ error: 'not_found' });
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM teacher_assignments WHERE teacher_id=?').run(cur.id);
    db.prepare('DELETE FROM staff_school_access WHERE staff_id=?').run(cur.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(cur.id);
    db.prepare('DELETE FROM staff_users WHERE id=?').run(cur.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'delete_failed' });
  }
  logEvent({ actor: 'parent', type: 'staff.delete', payload: { staffId: cur.id, username: cur.username } });
  res.json({ ok: true });
});

r.get('/assignments', (req, res) => {
  const school = currentSchool();
  const term = String(req.query.termId || currentTerm(school.id).id);
  const rows = db.prepare(
    `SELECT ta.*, s.name AS teacher_name, s.username, g.name AS group_name, g.grade AS group_grade
       FROM teacher_assignments ta
       JOIN staff_users s ON s.id=ta.teacher_id
       JOIN learner_groups g ON g.id=ta.group_id
      WHERE ta.term_id=? AND ta.school_id=? AND g.school_id=? AND s.school_id=?
      ORDER BY g.name, ta.subject, s.name`,
  ).all(term, school.id, school.id, school.id);
  res.json({
    termId: term,
    assignments: rows.map((a) => ({
      id: a.id, termId: a.term_id, teacherId: a.teacher_id, teacherName: a.teacher_name,
      username: a.username, groupId: a.group_id, groupName: a.group_name,
      groupGrade: a.group_grade, subject: a.subject, role: a.role,
    })),
  });
});

r.post('/assignments', (req, res) => {
  const school = currentSchool();
  const teacherId = String(req.body?.teacherId || '');
  const groupId = String(req.body?.groupId || '');
  const termId = String(req.body?.termId || currentTerm(school.id).id);
  const role = req.body?.role === 'homeroom' ? 'homeroom' : 'subject';
  const subject = role === 'homeroom' ? '' : String(req.body?.subject || '').trim().slice(0, 30);
  const teacher = db.prepare("SELECT * FROM staff_users WHERE id=? AND role='teacher' AND school_id=?").get(teacherId, school.id);
  if (!teacher || teacher.disabled) return res.status(400).json({ error: 'bad_teacher', message: '请选择可用的教师' });
  const group = db.prepare('SELECT * FROM learner_groups WHERE id=? AND school_id=?').get(groupId, school.id);
  if (!group) return res.status(400).json({ error: 'bad_group', message: '请选择班级' });
  const term = db.prepare('SELECT * FROM terms WHERE id=? AND school_id=?').get(termId, school.id);
  if (!term) return res.status(400).json({ error: 'bad_term', message: '学期不属于当前学校' });
  if (role === 'subject' && !subject) return res.status(400).json({ error: 'subject_required', message: '请填写任教学科' });
  try {
    const id = uid('ta_');
    db.prepare(
      'INSERT INTO teacher_assignments(id,school_id,term_id,teacher_id,group_id,subject,role,created_at) VALUES(?,?,?,?,?,?,?,?)',
    ).run(id, school.id, termId, teacherId, groupId, subject, role, nowIso());
    logEvent({
      actor: 'parent', type: 'teacher_assignment.create',
      payload: { assignmentId: id, teacherId, groupId, subject, role, termId },
    });
    res.status(201).json({
      id, termId, teacherId, teacherName: teacher.name, groupId,
      groupName: group.name, groupGrade: group.grade, subject, role,
    });
  } catch (e) {
    if (String(e.message || '').includes('UNIQUE')) {
      return res.status(409).json({ error: 'duplicate_assignment', message: '这条任课关系已经存在' });
    }
    res.status(500).json({ error: 'create_failed' });
  }
});

r.delete('/assignments/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM teacher_assignments WHERE id=?').get(req.params.id);
  if (!row || row.school_id !== currentSchool().id) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM teacher_assignments WHERE id=?').run(row.id);
  logEvent({ actor: 'parent', type: 'teacher_assignment.delete', payload: { assignmentId: row.id } });
  res.json({ ok: true });
});

export default r;
