import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { currentSchool } from '../school.js';
import { GRADES } from '../subjects.js';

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

function duplicate(name, grade, excludeId = '') {
  return db.prepare(
    'SELECT id FROM learner_groups WHERE name=? AND grade=? AND school_id=? AND id<>?',
  ).get(name, grade, currentSchool().id, excludeId);
}

r.get('/', (req, res) => {
  const rows = db.prepare(
    `SELECT g.*,
            (SELECT COUNT(*) FROM learners l WHERE l.group_id=g.id) AS learner_count
       FROM learner_groups g
      WHERE g.school_id=?
      ORDER BY g.sort, g.created_at`,
  ).all(currentSchool().id).map((g) => ({
    id: g.id,
    name: g.name,
    grade: g.grade || '',
    sort: Number(g.sort) || 0,
    learnerCount: Number(g.learner_count) || 0,
    createdAt: g.created_at,
  }));
  res.json({ groups: rows });
});

r.post('/', (req, res, next) => {
  try {
    const data = normalized(req.body || {});
    if (duplicate(data.name, data.grade)) {
      return res.status(409).json({ error: 'duplicate_group', message: '同年级下已有同名班级' });
    }
    const id = uid('lg_');
    const school = currentSchool();
    const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM learner_groups WHERE school_id=?').get(school.id).s || 0) + 1;
    db.prepare('INSERT INTO learner_groups(id,name,grade,sort,school_id,created_at) VALUES(?,?,?,?,?,?)')
      .run(id, data.name, data.grade, sort, school.id, nowIso());
    logEvent({ actor: 'parent', type: 'learner_group.create', payload: { groupId: id, name: data.name, grade: data.grade, schoolId: school.id } });
    res.status(201).json({ id, name: data.name, grade: data.grade, sort, learnerCount: 0 });
  } catch (e) { next(e); }
});

r.patch('/:id', (req, res, next) => {
  try {
    const cur = db.prepare('SELECT * FROM learner_groups WHERE id=?').get(req.params.id);
    if (!cur || (cur.school_id || 'school_default') !== currentSchool().id) {
      return res.status(404).json({ error: 'not_found', message: '班级不存在' });
    }
    const data = normalized(req.body || {}, cur);
    if (duplicate(data.name, data.grade, cur.id)) {
      return res.status(409).json({ error: 'duplicate_group', message: '同年级下已有同名班级' });
    }
    db.prepare('UPDATE learner_groups SET name=?, grade=? WHERE id=?')
      .run(data.name, data.grade, cur.id);
    logEvent({
      actor: 'parent', type: 'learner_group.update',
      payload: { groupId: cur.id, from: { name: cur.name, grade: cur.grade }, to: data },
    });
    res.json({
      id: cur.id, name: data.name, grade: data.grade, sort: Number(cur.sort) || 0,
      learnerCount: Number(db.prepare('SELECT COUNT(*) AS c FROM learners WHERE group_id=?').get(cur.id)?.c || 0),
    });
  } catch (e) { next(e); }
});

r.delete('/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM learner_groups WHERE id=?').get(req.params.id);
  if (!cur || (cur.school_id || 'school_default') !== currentSchool().id) {
    return res.status(404).json({ error: 'not_found', message: '班级不存在' });
  }
  const count = Number(db.prepare('SELECT COUNT(*) AS c FROM learners WHERE group_id=?').get(cur.id)?.c || 0);
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE learners SET group_id='' WHERE group_id=?").run(cur.id);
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
