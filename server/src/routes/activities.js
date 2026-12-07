import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { db, logEvent, nowIso, paths, uid } from '../db.js';
import { auth } from '../auth.js';
import { tenantOf } from '../tenant.js';
import { draftItinerary, generateCaption } from '../activityAi.js';
import { activityDir, runVideoJob } from '../activityVideo.js';

const r = Router();
r.use(auth);

const ACTIVITY_TYPES = new Set(['travel', 'outdoor', 'school', 'other']);
const ITEM_CATEGORIES = new Set(['transport', 'hotel', 'spot', 'meal', 'free', 'other']);
const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic']);
const VIDEO_EXT = new Set(['.mp4', '.mov', '.webm', '.m4v']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 512 * 1024 * 1024 },
});

function tenantOfReq(req) { return tenantOf(req); }

function activityOr404(id, tenantId) {
  return db.prepare('SELECT * FROM activities WHERE id=? AND tenant_id=?').get(String(id || ''), tenantId) || null;
}
function dayOr404(id, activityId) {
  return db.prepare('SELECT * FROM activity_days WHERE id=? AND activity_id=?').get(String(id || ''), activityId) || null;
}

function participantsParse(row) {
  try { return JSON.parse(row.participants || '[]'); } catch { return []; }
}

function activityView(row) {
  if (!row) return null;
  const mediaCount = db.prepare('SELECT COUNT(*) AS c FROM activity_media WHERE activity_id=?').get(row.id).c;
  const logCount = db.prepare('SELECT COUNT(*) AS c FROM activity_logs WHERE activity_id=?').get(row.id).c;
  const dayCount = db.prepare('SELECT COUNT(*) AS c FROM activity_days WHERE activity_id=?').get(row.id).c;
  // 封面：显式指定的优先，否则取第一张照片，列表里能直接看到活动画面。
  const uploadedCover = Boolean(row.cover_path && fs.existsSync(row.cover_path));
  const explicitCover = row.cover
    ? db.prepare("SELECT id, kind FROM activity_media WHERE id=? AND activity_id=? AND kind='photo'").get(row.cover, row.id)
    : null;
  const cover = uploadedCover ? null : (explicitCover
    || db.prepare("SELECT id, kind FROM activity_media WHERE activity_id=? AND kind='photo' ORDER BY sort, created_at LIMIT 1").get(row.id));
  return {
    id: row.id, title: row.title, type: row.type, status: row.status,
    location: row.location, startDate: row.start_date, endDate: row.end_date,
    description: row.description, participants: participantsParse(row),
    coverMediaId: cover ? cover.id : '',
    coverKind: uploadedCover ? 'upload' : (cover ? cover.kind : ''),
    coverUrl: uploadedCover ? `/api/activities/${row.id}/cover/file` : '',
    coverIsCustom: Boolean(uploadedCover || explicitCover),
    dayCount, mediaCount, logCount,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function itemView(row) {
  return {
    id: row.id, activityId: row.activity_id, dayId: row.day_id,
    category: row.category, title: row.title,
    vehicleNo: row.vehicle_no, departPlace: row.depart_place, arrivePlace: row.arrive_place,
    departTime: row.depart_time, arriveTime: row.arrive_time,
    seat: row.seat, bookingNo: row.booking_no, place: row.place,
    startTime: row.start_time, endTime: row.end_time,
    notes: row.notes, done: Boolean(row.done), sort: row.sort,
  };
}

function dayView(row) {
  const mediaCount = db.prepare('SELECT COUNT(*) AS c FROM activity_media WHERE day_id=?').get(row.id).c;
  return {
    id: row.id, activityId: row.activity_id, dayIndex: row.day_index,
    date: row.date, title: row.title, weather: row.weather, location: row.location,
    notes: row.notes, mediaCount,
  };
}

function mediaView(row) {
  return {
    id: row.id, activityId: row.activity_id, dayId: row.day_id,
    kind: row.kind, caption: row.caption, fileSize: row.file_size,
    mime: row.mime, sort: row.sort, createdAt: row.created_at,
  };
}

/* ---------- 活动 CRUD ---------- */
r.get('/', (req, res) => {
  const tenantId = tenantOfReq(req);
  const rows = db.prepare('SELECT * FROM activities WHERE tenant_id=? ORDER BY start_date DESC, created_at DESC').all(tenantId);
  res.json({ activities: rows.map(activityView) });
});

r.post('/', (req, res) => {
  const tenantId = tenantOfReq(req);
  const title = String(req.body?.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: 'bad_request', message: '活动名称不能为空' });
  const type = ACTIVITY_TYPES.has(req.body?.type) ? req.body.type : 'travel';
  const status = ['planning', 'ongoing', 'done'].includes(req.body?.status) ? req.body.status : 'planning';
  const id = uid('act');
  db.prepare(
    'INSERT INTO activities (id, tenant_id, title, type, status, location, start_date, end_date, description, participants, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(
    id, tenantId, title, type, status,
    String(req.body?.location || '').trim().slice(0, 120),
    String(req.body?.startDate || '').slice(0, 10),
    String(req.body?.endDate || '').slice(0, 10),
    String(req.body?.description || '').slice(0, 2000),
    JSON.stringify(Array.isArray(req.body?.participants) ? req.body.participants.slice(0, 30) : []),
    nowIso(), nowIso(),
  );
  logEvent({ actor: 'parent', type: 'activity.create', payload: { id, title } });
  res.status(201).json(activityView(activityOr404(id, tenantId)));
});

r.patch('/:id', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};
  const title = b.title == null ? cur.title : String(b.title).trim().slice(0, 120) || cur.title;
  const type = b.type == null ? cur.type : (ACTIVITY_TYPES.has(b.type) ? b.type : cur.type);
  const status = b.status == null ? cur.status : (['planning', 'ongoing', 'done'].includes(b.status) ? b.status : cur.status);
  let cover = cur.cover;
  let coverPath = cur.cover_path;
  if (b.coverMediaId !== undefined) {
    const next = String(b.coverMediaId || '').trim();
    if (next) {
      const media = db.prepare("SELECT id FROM activity_media WHERE id=? AND activity_id=? AND kind='photo'").get(next, cur.id);
      if (!media) return res.status(400).json({ error: 'bad_cover', message: '封面必须是这个活动里的照片，或单独上传一张' });
    } else if (coverPath) {
      // 回到「自动」：删除单独上传的封面文件
      try { fs.unlinkSync(coverPath); } catch { /* ignore */ }
      coverPath = '';
    }
    cover = next;
  }
  db.prepare(
    'UPDATE activities SET title=?, type=?, status=?, location=?, start_date=?, end_date=?, description=?, participants=?, cover=?, cover_path=?, updated_at=? WHERE id=?',
  ).run(
    title, type, status,
    b.location == null ? cur.location : String(b.location).trim().slice(0, 120),
    b.startDate == null ? cur.start_date : String(b.startDate).slice(0, 10),
    b.endDate == null ? cur.end_date : String(b.endDate).slice(0, 10),
    b.description == null ? cur.description : String(b.description).slice(0, 2000),
    b.participants == null ? cur.participants : JSON.stringify(Array.isArray(b.participants) ? b.participants.slice(0, 30) : participantsParse(cur)),
    cover, coverPath, nowIso(), cur.id,
  );
  res.json(activityView(activityOr404(cur.id, tenantId)));
});

r.delete('/:id', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM activities WHERE id=?').run(cur.id);
  try { fs.rmSync(path.join(paths.ACTIVITIES_DIR, cur.id), { recursive: true, force: true }); } catch { /* ignore */ }
  logEvent({ actor: 'parent', type: 'activity.create', payload: { id: cur.id, deleted: true } });
  res.json({ ok: true });
});

/* ---------- 详情（聚合） ---------- */
r.get('/:id/full', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const days = db.prepare('SELECT * FROM activity_days WHERE activity_id=? ORDER BY day_index').all(cur.id).map(dayView);
  const items = db.prepare('SELECT * FROM activity_items WHERE activity_id=? ORDER BY sort, created_at').all(cur.id).map(itemView);
  const logs = db.prepare('SELECT * FROM activity_logs WHERE activity_id=? ORDER BY created_at DESC LIMIT 200').all(cur.id).map((l) => ({
    id: l.id, dayId: l.day_id, authorKind: l.author_kind, authorId: l.author_id,
    authorName: l.author_name, kind: l.kind, mood: l.mood, text: l.text, createdAt: l.created_at,
  }));
  const media = db.prepare('SELECT * FROM activity_media WHERE activity_id=? ORDER BY day_id, sort, created_at').all(cur.id).map(mediaView);
  const videoRows = db.prepare('SELECT * FROM activity_videos WHERE activity_id=? ORDER BY created_at DESC').all(cur.id);
  res.json({
    activity: activityView(cur),
    days, items, logs, media,
    videos: videoRows.map((v) => ({
      id: v.id, title: v.title, style: v.style, caption: v.caption,
      status: v.status, message: v.message,
      fileSize: v.file_size, photoCount: v.photo_count, duration: v.duration,
      createdAt: v.created_at,
      url: v.status === 'done' ? `/api/activities/${cur.id}/videos/${v.id}/file` : '',
    })),
  });
});

/** 单独上传一张活动封面（不必是相册里的照片）。 */
r.post('/:id/cover', upload.single('file'), (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const f = req.file;
  if (!f) return res.status(400).json({ error: 'bad_request', message: '请选择图片文件' });
  const ext = path.extname(f.originalname || '').toLowerCase();
  if (!PHOTO_EXT.has(ext)) return res.status(400).json({ error: 'bad_request', message: '封面只支持图片格式' });
  const dir = activityDir(cur.id);
  const filePath = path.join(dir, `cover-${Date.now()}${ext}`);
  fs.writeFileSync(filePath, f.buffer);
  if (cur.cover_path && cur.cover_path !== filePath) {
    try { fs.unlinkSync(cur.cover_path); } catch { /* ignore */ }
  }
  db.prepare("UPDATE activities SET cover_path=?, cover='', updated_at=? WHERE id=?").run(filePath, nowIso(), cur.id);
  res.status(201).json(activityView(activityOr404(cur.id, tenantId)));
});

r.get('/:id/cover/file', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur || !cur.cover_path || !fs.existsSync(cur.cover_path)) {
    return res.status(404).json({ error: 'not_found' });
  }
  res.setHeader('content-type', mimeOfCover(cur.cover_path));
  fs.createReadStream(cur.cover_path).pipe(res);
});

function mimeOfCover(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.heic') return 'image/heic';
  return 'image/jpeg';
}

/* ---------- 每日 ---------- */
r.post('/:id/days', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const max = db.prepare('SELECT COALESCE(MAX(day_index),0) AS m FROM activity_days WHERE activity_id=?').get(cur.id).m;
  const id = uid('aday');
  db.prepare('INSERT INTO activity_days (id, tenant_id, activity_id, day_index, date, title, weather, location, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, tenantId, cur.id, max + 1,
      String(req.body?.date || '').slice(0, 10),
      String(req.body?.title || '').trim().slice(0, 80),
      String(req.body?.weather || '').slice(0, 20),
      String(req.body?.location || '').trim().slice(0, 120),
      nowIso());
  res.status(201).json(dayView(db.prepare('SELECT * FROM activity_days WHERE id=?').get(id)));
});

r.patch('/:id/days/:dayId', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const day = dayOr404(req.params.dayId, cur.id);
  if (!day) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};
  db.prepare('UPDATE activity_days SET date=?, title=?, weather=?, location=?, notes=? WHERE id=?').run(
    b.date == null ? day.date : String(b.date).slice(0, 10),
    b.title == null ? day.title : String(b.title).trim().slice(0, 80),
    b.weather == null ? day.weather : String(b.weather).slice(0, 20),
    b.location == null ? day.location : String(b.location).trim().slice(0, 120),
    b.notes == null ? day.notes : String(b.notes).slice(0, 4000),
    day.id,
  );
  res.json(dayView(db.prepare('SELECT * FROM activity_days WHERE id=?').get(day.id)));
});

r.delete('/:id/days/:dayId', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const day = dayOr404(req.params.dayId, cur.id);
  if (!day) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM activity_days WHERE id=?').run(day.id);
  res.json({ ok: true });
});

/* ---------- 行程条目 ---------- */
r.post('/:id/items', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const title = String(req.body?.title || '').trim().slice(0, 120);
  if (!title) return res.status(400).json({ error: 'bad_request', message: '条目标题不能为空' });
  const dayId = req.body?.dayId ? (dayOr404(req.body.dayId, cur.id)?.id || '') : '';
  const category = ITEM_CATEGORIES.has(req.body?.category) ? req.body.category : 'spot';
  const sort = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM activity_items WHERE activity_id=?').get(cur.id).s) + 1;
  const id = uid('aitem');
  db.prepare(`INSERT INTO activity_items
    (id, tenant_id, activity_id, day_id, category, title, vehicle_no, depart_place, arrive_place, depart_time, arrive_time, seat, booking_no, place, start_time, end_time, notes, sort, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, tenantId, cur.id, dayId, category, title,
    String(req.body?.vehicleNo || '').slice(0, 40),
    String(req.body?.departPlace || '').slice(0, 80),
    String(req.body?.arrivePlace || '').slice(0, 80),
    String(req.body?.departTime || '').slice(0, 20),
    String(req.body?.arriveTime || '').slice(0, 20),
    String(req.body?.seat || '').slice(0, 40),
    String(req.body?.bookingNo || '').slice(0, 60),
    String(req.body?.place || '').slice(0, 120),
    String(req.body?.startTime || '').slice(0, 20),
    String(req.body?.endTime || '').slice(0, 20),
    String(req.body?.notes || '').slice(0, 500),
    sort, nowIso(),
  );
  res.status(201).json(itemView(db.prepare('SELECT * FROM activity_items WHERE id=?').get(id)));
});

r.patch('/:id/items/:itemId', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const item = db.prepare('SELECT * FROM activity_items WHERE id=? AND activity_id=?').get(req.params.itemId, cur.id);
  if (!item) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};
  const str = (v, curVal, max) => (v == null ? curVal : String(v).slice(0, max));
  db.prepare(`UPDATE activity_items SET
    day_id=?, category=?, title=?, vehicle_no=?, depart_place=?, arrive_place=?, depart_time=?, arrive_time=?,
    seat=?, booking_no=?, place=?, start_time=?, end_time=?, notes=?, done=? WHERE id=?`).run(
    b.dayId === undefined ? item.day_id : (b.dayId ? (dayOr404(b.dayId, cur.id)?.id || '') : ''),
    (b.category && ITEM_CATEGORIES.has(b.category)) ? b.category : item.category,
    b.title === undefined ? item.title : (String(b.title).trim().slice(0, 120) || item.title),
    str(b.vehicleNo, item.vehicle_no, 40),
    str(b.departPlace, item.depart_place, 80),
    str(b.arrivePlace, item.arrive_place, 80),
    str(b.departTime, item.depart_time, 20),
    str(b.arriveTime, item.arrive_time, 20),
    str(b.seat, item.seat, 40),
    str(b.bookingNo, item.booking_no, 60),
    str(b.place, item.place, 120),
    str(b.startTime, item.start_time, 20),
    str(b.endTime, item.end_time, 20),
    str(b.notes, item.notes, 500),
    b.done === undefined ? item.done : (b.done ? 1 : 0),
    item.id,
  );
  res.json(itemView(db.prepare('SELECT * FROM activity_items WHERE id=?').get(item.id)));
});

r.delete('/:id/items/:itemId', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM activity_items WHERE id=? AND activity_id=?').run(req.params.itemId, cur.id);
  res.json({ ok: true });
});

/* ---------- 记录与感想 ---------- */
r.post('/:id/logs', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const text = String(req.body?.text || '').trim().slice(0, 4000);
  if (!text) return res.status(400).json({ error: 'bad_request', message: '内容不能为空' });
  const dayId = req.body?.dayId ? (dayOr404(req.body.dayId, cur.id)?.id || '') : '';
  const kind = req.body?.kind === 'reflection' ? 'reflection' : 'log';
  const id = uid('alog');
  db.prepare('INSERT INTO activity_logs (id, tenant_id, activity_id, day_id, author_kind, author_id, author_name, kind, mood, text, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(
      id, tenantId, cur.id, dayId,
      req.body?.authorKind === 'learner' ? 'learner' : 'parent',
      String(req.body?.authorId || '').slice(0, 40),
      String(req.body?.authorName || '').slice(0, 40),
      kind,
      String(req.body?.mood || '').slice(0, 8),
      text, nowIso(),
    );
  res.status(201).json(db.prepare('SELECT * FROM activity_logs WHERE id=?').get(id));
});

r.delete('/:id/logs/:logId', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM activity_logs WHERE id=? AND activity_id=?').run(req.params.logId, cur.id);
  res.json({ ok: true });
});

/* ---------- 相册（照片/视频上传与访问） ---------- */
r.post('/:id/media', upload.array('files', 60), (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const dayId = req.body?.dayId ? (dayOr404(req.body.dayId, cur.id)?.id || '') : '';
  const files = req.files || [];
  if (!files.length) return res.status(400).json({ error: 'bad_request', message: '请选择文件' });
  const dir = activityDir(cur.id);
  const sortBase = Number(db.prepare('SELECT COALESCE(MAX(sort),0) AS s FROM activity_media WHERE activity_id=?').get(cur.id).s);
  const created = [];
  files.forEach((f, i) => {
    const ext = path.extname(f.originalname || '').toLowerCase() || '.bin';
    const kind = VIDEO_EXT.has(ext) ? 'video' : (PHOTO_EXT.has(ext) ? 'photo' : '');
    if (!kind) return;
    const id = uid('amed');
    const filePath = path.join(dir, `${id}${ext}`);
    fs.writeFileSync(filePath, f.buffer);
    db.prepare('INSERT INTO activity_media (id, tenant_id, activity_id, day_id, kind, file_path, file_size, mime, caption, sort, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, tenantId, cur.id, dayId, kind, filePath, f.size, f.mimetype || '',
        String(req.body?.caption || '').slice(0, 120), sortBase + i + 1, nowIso());
    created.push(mediaView(db.prepare('SELECT * FROM activity_media WHERE id=?').get(id)));
  });
  if (!created.length) return res.status(400).json({ error: 'bad_request', message: '只支持常见图片和视频格式' });
  res.status(201).json({ media: created });
});

r.patch('/:id/media/:mediaId', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const m = db.prepare('SELECT * FROM activity_media WHERE id=? AND activity_id=?').get(req.params.mediaId, cur.id);
  if (!m) return res.status(404).json({ error: 'not_found' });
  const b = req.body || {};
  db.prepare('UPDATE activity_media SET caption=?, day_id=? WHERE id=?').run(
    b.caption == null ? m.caption : String(b.caption).slice(0, 120),
    b.dayId === undefined ? m.day_id : (b.dayId ? (dayOr404(b.dayId, cur.id)?.id || '') : ''),
    m.id,
  );
  res.json(mediaView(db.prepare('SELECT * FROM activity_media WHERE id=?').get(m.id)));
});

r.delete('/:id/media/:mediaId', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const m = db.prepare('SELECT * FROM activity_media WHERE id=? AND activity_id=?').get(req.params.mediaId, cur.id);
  if (!m) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM activity_media WHERE id=?').run(m.id);
  try { fs.unlinkSync(m.file_path); } catch { /* ignore */ }
  res.json({ ok: true });
});

r.get('/:id/media/:mediaId/file', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const m = db.prepare('SELECT * FROM activity_media WHERE id=? AND activity_id=?').get(req.params.mediaId, cur.id);
  if (!m || !fs.existsSync(m.file_path)) return res.status(404).json({ error: 'not_found' });
  res.setHeader('content-type', m.mime || 'application/octet-stream');
  fs.createReadStream(m.file_path).pipe(res);
});

/* ---------- AI 行程草稿 / 文案 ---------- */
r.post('/:id/ai/itinerary', async (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const days = db.prepare('SELECT * FROM activity_days WHERE activity_id=? ORDER BY day_index').all(cur.id).map(dayView);
  const items = db.prepare('SELECT * FROM activity_items WHERE activity_id=?').all(cur.id).map(itemView);
  const out = await draftItinerary({
    activity: { ...activityView(cur), participants: participantsParse(cur) },
    days, preferences: String(req.body?.preferences || '').slice(0, 400),
  });
  res.json(out);
});

r.post('/:id/ai/caption', async (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const days = db.prepare('SELECT * FROM activity_days WHERE activity_id=? ORDER BY day_index').all(cur.id).map(dayView);
  const items = db.prepare('SELECT * FROM activity_items WHERE activity_id=?').all(cur.id).map(itemView);
  const logs = db.prepare('SELECT * FROM activity_logs WHERE activity_id=? ORDER BY created_at DESC').all(cur.id).map((l) => ({
    dayId: l.day_id, authorName: l.author_name, text: l.text,
  }));
  const out = await generateCaption({
    activity: { ...activityView(cur), participants: participantsParse(cur) },
    days, items, logs,
    style: ['moments', 'journal', 'diary'].includes(req.body?.style) ? req.body.style : 'moments',
  });
  res.json(out);
});

/* ---------- AI 视频生成 ---------- */
r.post('/:id/videos', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const photoCount = db.prepare("SELECT COUNT(*) AS c FROM activity_media WHERE activity_id=? AND kind='photo'").get(cur.id).c;
  if (!photoCount) return res.status(400).json({ error: 'bad_request', message: '先上传照片再生成视频' });
  const id = uid('avid');
  const spec = { photoIds: Array.isArray(req.body?.photoIds) ? req.body.photoIds.slice(0, 100) : [] };
  db.prepare('INSERT INTO activity_videos (id, tenant_id, activity_id, title, style, spec, caption, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, tenantId, cur.id,
      String(req.body?.title || `${cur.title} 的活动视频`).slice(0, 100),
      ['warm', 'lively', 'simple'].includes(req.body?.style) ? req.body.style : 'warm',
      JSON.stringify(spec),
      String(req.body?.caption || cur.title).slice(0, 160),
      'queued', nowIso(), nowIso());
  setImmediate(() => { runVideoJob(id).catch(() => {}); });
  res.status(201).json({ id, status: 'queued' });
});

r.get('/:id/videos/:videoId/status', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const v = db.prepare('SELECT id, status, message, file_size, photo_count, duration, updated_at FROM activity_videos WHERE id=? AND activity_id=?')
    .get(req.params.videoId, cur.id);
  if (!v) return res.status(404).json({ error: 'not_found' });
  res.json({
    id: v.id, status: v.status, message: v.message,
    fileSize: v.file_size, photoCount: v.photo_count, duration: v.duration,
    updatedAt: v.updated_at,
    url: v.status === 'done' ? `/api/activities/${cur.id}/videos/${v.id}/file` : '',
  });
});

r.get('/:id/videos/:videoId/file', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const v = db.prepare('SELECT * FROM activity_videos WHERE id=? AND activity_id=?').get(req.params.videoId, cur.id);
  if (!v || v.status !== 'done' || !fs.existsSync(v.file_path)) return res.status(404).json({ error: 'not_found' });
  res.setHeader('content-type', 'video/mp4');
  fs.createReadStream(v.file_path).pipe(res);
});

r.delete('/:id/videos/:videoId', (req, res) => {
  const tenantId = tenantOfReq(req);
  const cur = activityOr404(req.params.id, tenantId);
  if (!cur) return res.status(404).json({ error: 'not_found' });
  const v = db.prepare('SELECT * FROM activity_videos WHERE id=? AND activity_id=?').get(req.params.videoId, cur.id);
  if (!v) return res.status(404).json({ error: 'not_found' });
  db.prepare('DELETE FROM activity_videos WHERE id=?').run(v.id);
  try { fs.unlinkSync(v.file_path); } catch { /* ignore */ }
  res.json({ ok: true });
});

export default r;
