import { Router } from 'express';
import { appAuth, requireAppScope } from '../appAuth.js';
import { spaceDb } from '../appCredentials.js';

const r = Router();
r.use(appAuth);

/** 凭证自查：不暴露 AppKey，只回公开标识与授权范围。 */
r.get('/me', (req, res) => {
  const c = req.appCredential;
  res.json({
    appId: c.appId,
    name: c.name,
    scopes: c.scopes,
    space: c.space,
    useCount: c.useCount,
    lastUsedAt: c.lastUsedAt,
    createdAt: c.createdAt,
  });
});

r.get('/learners', requireAppScope('learner:read'), (req, res) => {
  const db = spaceDb(req.appCredential.space);
  const rows = db.prepare(
    'SELECT id,name,grade,term,edition,group_id,school_id,disabled FROM learners ORDER BY created_at',
  ).all();
  res.json({
    learners: rows.map((x) => ({
      id: x.id, name: x.name, grade: x.grade, term: x.term, edition: x.edition,
      groupId: x.group_id || '', schoolId: x.school_id || '', disabled: Boolean(x.disabled),
    })),
  });
});

r.get('/textbooks', requireAppScope('textbook:read'), (req, res) => {
  const db = spaceDb(req.appCredential.space);
  const rows = db.prepare(
    `SELECT id,grade,term,subject,edition,title,version,total_lessons,status,imported_at
       FROM textbooks WHERE archived=0 ORDER BY grade, term, subject`,
  ).all();
  res.json({
    textbooks: rows.map((x) => ({
      id: x.id, grade: x.grade, term: x.term, subject: x.subject, edition: x.edition,
      title: x.title, version: x.version, totalLessons: Number(x.total_lessons) || 0,
      status: x.status, importedAt: x.imported_at,
    })),
  });
});

r.get('/reading', requireAppScope('reading:read'), (req, res) => {
  const db = spaceDb(req.appCredential.space);
  const rows = db.prepare(
    'SELECT id,title,author,band,total,status,source,created_at FROM reading_library ORDER BY band, sort',
  ).all();
  res.json({
    books: rows.map((x) => ({
      id: x.id, title: x.title, author: x.author || '', band: x.band,
      total: Number(x.total) || 0, status: x.status, source: x.source, createdAt: x.created_at,
    })),
  });
});

r.get('/media', requireAppScope('media:read'), (req, res) => {
  const db = spaceDb(req.appCredential.space);
  const groups = db.prepare('SELECT id,kind,parent_id,name,sort,created_at FROM media_groups ORDER BY kind, sort').all();
  const items = db.prepare(
    `SELECT id,kind,group_id,title,source,url,file_size,duration,created_at
       FROM media_items ORDER BY created_at DESC LIMIT 500`,
  ).all();
  res.json({
    groups: groups.map((x) => ({
      id: x.id, kind: x.kind, parentId: x.parent_id || '', name: x.name,
      sort: Number(x.sort) || 0, createdAt: x.created_at,
    })),
    items: items.map((x) => ({
      id: x.id, kind: x.kind, groupId: x.group_id || '', title: x.title, source: x.source,
      url: x.url || '', fileSize: Number(x.file_size) || 0, duration: Number(x.duration) || 0,
      createdAt: x.created_at,
    })),
    truncated: items.length >= 500,
  });
});

r.use((req, res) => res.status(404).json({ error: 'not_found', message: '接口不存在' }));

export default r;
