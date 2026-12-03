import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { currentSchool, schoolById, visibleToAdmin } from '../school.js';
import { GRADES } from '../subjects.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth, requireParent);

function normalized(body = {}, existing = {}) {
  const name = String(body.name ?? existing.name ?? '').trim().slice(0, 40);
  const grade = String(body.grade ?? existing.grade ?? '').trim();
  if (!name) throw Object.assign(new Error('班级名称不能为空'), { status: 400 });
  if (grade && !GRADES.some((g) => g.key === grade)) {
    throw Object.assign(new Error('班级年级不正确'), { status: 400 });
  }
  return { name, grade };
}

function duplicate(name, grade, schoolId, tenantId, excludeId = '') {
  return db.prepare(
    'SELECT id FROM learner_groups WHERE name=? AND grade=? AND school_id=? AND tenant_id=? AND id<>?',
  ).get(name, grade, schoolId, tenantId, excludeId);
}

r.get('/', (req, res) => {
  // 返回当前租户的班级（带 schoolId），支持 ?schoolId= 过滤；家庭空间只有家庭班级。
  const schoolFilter = String(req.query.schoolId || '');
  const tenantId = tenantOf(req);
  const rows = schoolFilter
    ? db.prepare(
      `SELECT g.*, s.name AS school_name,
              (SELECT COUNT(*) FROM learners l WHERE l.group_id=g.id AND l.tenant_id=g.tenant_id) AS learner_count
         FROM learner_groups g JOIN schools s ON s.id=g.school_id
        WHERE g.tenant_id=? AND g.school_id=?
        ORDER BY g.sort, g.created_at`,
    ).all(tenantId, schoolFilter)
    : db.prepare(
      `SELECT g.*, s.name AS school_name,
              (SELECT COUNT(*) FROM learners l WHERE l.group_id=g.id AND l.tenant_id=g.tenant_id) AS learner_count
         FROM learner_groups g JOIN schools s ON s.id=g.school_id
        WHERE g.tenant_id=?
        ORDER BY g.school_id, g.sort, g.created_at`,
    ).all(tenantId);
  res.json({
    groups: rows.map((g) => ({
      id: g.id,
      schoolId: g.school_id,
      schoolName: g.school_name,
      name: g.name,
      grade: g.grade || '',
      sort: Number(g.sort) || 0,
      learnerCount: Number(g.learner_count) || 0,
      createdAt: g.created_at,
    })),
  });
});

r.post('/', (req, res, next) => {
  try {
    const data = normalized(req.body || {});
    const tenantId = tenantOf(req);
    // 学校空间显式指定所属学校；家庭空间回退到内置家庭学校。
    const school = schoolById(req.body?.schoolId) || currentSchool();
    if (!school) throw Object.assign(new Error('请选择所属学校'), { status: 400 });
    if (duplicate(data.name, data.grade, school.id, tenantId)) {
      return res.status(409).json({ error: 'duplicate_group', message: '同年级下已有同名班级' });
    }
    const id = uid('lg_');
    const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM learner_groups WHERE school_id=? AND tenant_id=?').get(school.id, tenantId).s || 0) + 1;
    db.prepare('INSERT INTO learner_groups(id,name,grade,sort,school_id,tenant_id,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(id, data.name, data.grade, sort, school.id, tenantId, nowIso());
    logEvent({ actor: 'parent', type: 'learner_group.create', payload: { groupId: id, name: data.name, grade: data.grade, schoolId: school.id } });
    res.status(201).json({
      id, schoolId: school.id, schoolName: school.name, name: data.name,
      grade: data.grade, sort, learnerCount: 0,
    });
  } catch (e) { next(e); }
});

r.patch('/:id', (req, res, next) => {
  try {
    const cur = db.prepare('SELECT * FROM learner_groups WHERE id=?').get(req.params.id);
    if (!visibleToAdmin(cur, tenantOf(req))) {
      return res.status(404).json({ error: 'not_found', message: '班级不存在' });
    }
    const data = normalized(req.body || {}, cur);
    if (duplicate(data.name, data.grade, cur.school_id, cur.tenant_id || 'default', cur.id)) {
      return res.status(409).json({ error: 'duplicate_group', message: '同年级下已有同名班级' });
    }
    db.prepare('UPDATE learner_groups SET name=?, grade=? WHERE id=?')
      .run(data.name, data.grade, cur.id);
    logEvent({
      actor: 'parent', type: 'learner_group.update',
      payload: { groupId: cur.id, from: { name: cur.name, grade: cur.grade }, to: data },
    });
    res.json({
      id: cur.id, schoolId: cur.school_id, name: data.name, grade: data.grade,
      sort: Number(cur.sort) || 0,
      learnerCount: Number(db.prepare('SELECT COUNT(*) AS c FROM learners WHERE group_id=?').get(cur.id)?.c || 0),
    });
  } catch (e) { next(e); }
});

r.delete('/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM learner_groups WHERE id=?').get(req.params.id);
  if (!visibleToAdmin(cur, tenantOf(req))) {
    return res.status(404).json({ error: 'not_found', message: '班级不存在' });
  }
  const count = Number(db.prepare('SELECT COUNT(*) AS c FROM learners WHERE group_id=?').get(cur.id)?.c || 0);
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE learners SET group_id='' WHERE group_id=?").run(cur.id);
    db.prepare("DELETE FROM media_grants WHERE target_type='class' AND target_id=?").run(cur.id);
    db.prepare('DELETE FROM learner_groups WHERE id=?').run(cur.id);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ error: 'delete_failed', message: '删除班级失败' });
  }
  logEvent({
    actor: 'parent', type: 'learner_group.delete',
    payload: { groupId: cur.id, name: cur.name, ungroupedLearners: count },
  });
  res.json({ ok: true, ungroupedLearners: count });
});

export default r;
