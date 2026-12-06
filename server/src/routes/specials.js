import { Router } from 'express';
import { db, logEvent, nowIso, uid } from '../db.js';
import { auth, requireParent } from '../auth.js';
import { READING_BANDS } from '../subjects.js';
import { SPECIAL_LEVELS, publicSpecial } from '../specials.js';
import { scheduleSourceRemoval, scheduleSourceSync } from '../kb/index.js';

const r = Router();
r.use(auth);

function goalList(value, fallback = []) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return value.split('\n');
  return fallback;
}

function normalized(body, existing = {}) {
  const title = String(body.title ?? existing.title ?? '').trim().slice(0, 80);
  const category = String(body.category ?? existing.category ?? '').trim().slice(0, 20);
  const band = String(body.band ?? existing.band ?? '');
  const level = String(body.level ?? existing.level ?? '基础');
  const summary = String(body.summary ?? existing.summary ?? '').trim().slice(0, 300);
  let prevGoals = [];
  try { prevGoals = JSON.parse(existing.goals || '[]'); } catch { prevGoals = []; }
  const goals = goalList(body.goals, prevGoals).map((g) => String(g).trim().slice(0, 200)).filter(Boolean).slice(0, 20);
  const content = String(body.content ?? existing.content ?? '').slice(0, 30000);
  const practice = String(body.practice ?? existing.practice ?? '').slice(0, 3000);
  if (!title) throw Object.assign(new Error('专项名称不能为空'), { status: 400 });
  if (!category) throw Object.assign(new Error('请选择或填写专项类别'), { status: 400 });
  if (!READING_BANDS.includes(band)) throw Object.assign(new Error('学段不正确'), { status: 400 });
  if (!SPECIAL_LEVELS.includes(level)) throw Object.assign(new Error('难度不正确'), { status: 400 });
  return { title, category, band, level, summary, goals, content, practice };
}

r.get('/', requireParent, (req, res) => {
  const rows = db.prepare(
    'SELECT * FROM special_modules ORDER BY sort, category, title',
  ).all();
  res.json(rows.map(publicSpecial));
});

r.post('/', requireParent, (req, res, next) => {
  try {
    const data = normalized(req.body || {});
    const id = uid('sp_');
    const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM special_modules').get().s || 0) + 1;
    db.prepare(
      `INSERT INTO special_modules(id,title,category,band,level,summary,goals,content,practice,sort,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      id, data.title, data.category, data.band, data.level, data.summary,
      JSON.stringify(data.goals), data.content, data.practice, sort, nowIso(),
    );
    logEvent({ actor: 'parent', type: 'special.create', payload: { moduleId: id, title: data.title, band: data.band } });
    scheduleSourceSync('special', id);
    res.status(201).json(publicSpecial(db.prepare('SELECT * FROM special_modules WHERE id=?').get(id)));
  } catch (e) { next(e); }
});

r.patch('/:id', requireParent, (req, res, next) => {
  try {
    const cur = db.prepare('SELECT * FROM special_modules WHERE id=?').get(req.params.id);
    if (!cur) return res.status(404).json({ error: 'not_found', message: '专项不存在' });
    const data = normalized(req.body || {}, cur);
    db.prepare(
      `UPDATE special_modules SET title=?, category=?, band=?, level=?, summary=?, goals=?, content=?, practice=?
        WHERE id=?`,
    ).run(
      data.title, data.category, data.band, data.level, data.summary,
      JSON.stringify(data.goals), data.content, data.practice, cur.id,
    );
    logEvent({ actor: 'parent', type: 'special.update', payload: { moduleId: cur.id, title: data.title } });
    scheduleSourceSync('special', cur.id);
    res.json(publicSpecial(db.prepare('SELECT * FROM special_modules WHERE id=?').get(cur.id)));
  } catch (e) { next(e); }
});

r.delete('/:id', requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM special_modules WHERE id=?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'not_found', message: '专项不存在' });
  db.prepare('DELETE FROM special_modules WHERE id=?').run(row.id);
  logEvent({ actor: 'parent', type: 'special.delete', payload: { moduleId: row.id, title: row.title } });
  scheduleSourceRemoval('special', row.id);
  res.json({ ok: true });
});

export default r;
