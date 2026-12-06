import { Router } from 'express';
import { db, logEvent, nowIso } from '../db.js';
import { adminNickname, auth, requireMode, requireParent } from '../auth.js';
import { addMessage, messageView } from '../messages.js';
import { tenantOf } from '../tenant.js';

const r = Router();
r.use(auth, requireMode('family'));

function joinedMessage(id, tenantId = 'default') {
  const row = db.prepare(
    `SELECT m.*, l.name AS learner_name FROM messages m
       LEFT JOIN learners l ON l.id=m.learner_id WHERE m.id=? AND m.tenant_id=?`,
  ).get(String(id || ''), tenantId);
  return messageView(row);
}

function parentQuery(req) {
  const box = req.query.box === 'sent' ? 'sent' : 'inbox';
  const learnerId = String(req.query.learnerId || '').trim();
  const tenantId = tenantOf(req);
  const where = ['m.tenant_id=?', box === 'sent' ? "m.sender_role='parent'" : "m.recipient_role='parent'"];
  const params = [tenantId];
  if (learnerId) { where.push('m.learner_id=?'); params.push(learnerId); }
  const rows = db.prepare(
    `SELECT m.*, l.name AS learner_name FROM messages m
       LEFT JOIN learners l ON l.id=m.learner_id
      WHERE ${where.join(' AND ')}
      ORDER BY m.created_at DESC LIMIT 300`,
  ).all(...params);
  const unread = db.prepare(
    "SELECT COUNT(*) AS c FROM messages WHERE tenant_id=? AND recipient_role='parent' AND read_at=''",
  ).get(tenantId);
  return { box, items: rows.map(messageView), unread: Number(unread?.c) || 0 };
}

/** 家长收件箱 / 已发送。box=inbox 包含用量提醒、加时申请；box=sent 是家长发给孩子的留言。 */
r.get('/', requireParent, (req, res) => {
  res.json(parentQuery(req));
});

/** 家长给孩子发任意站内信。 */
r.post('/', requireParent, (req, res) => {
  const tenantId = tenantOf(req);
  const learnerId = String(req.body?.learnerId || '').trim();
  const learner = db.prepare('SELECT id,name FROM learners WHERE id=? AND tenant_id=?').get(learnerId, tenantId);
  if (!learner) return res.status(404).json({ error: 'not_found', message: '孩子不存在' });
  const body = String(req.body?.body || '').trim().slice(0, 12000);
  if (!body) return res.status(400).json({ error: 'bad_body', message: '请输入站内信内容' });
  const title = String(req.body?.title || '').trim().slice(0, 160) || '家长留言';
  const id = addMessage({
    learnerId,
    tenantId,
    category: 'parent_note',
    senderRole: 'parent',
    senderName: adminNickname(req),
    recipientRole: 'learner',
    title,
    body,
  });
  logEvent({
    learnerId, actor: 'parent', type: 'message.parent.send',
    payload: { id, title, length: body.length, tenantId },
  });
  res.status(201).json(joinedMessage(id, tenantId));
});

/** 家长收件箱未读数，用于后台入口角标。 */
r.get('/unread', requireParent, (req, res) => {
  const row = db.prepare(
    "SELECT COUNT(*) AS c FROM messages WHERE tenant_id=? AND recipient_role='parent' AND read_at=''",
  ).get(tenantOf(req));
  res.json({ unread: Number(row?.c) || 0 });
});

/** 家长收件箱全部已读。 */
r.post('/read-all', requireParent, (req, res) => {
  const tenantId = tenantOf(req);
  const out = db.prepare(
    "UPDATE messages SET read_at=? WHERE tenant_id=? AND recipient_role='parent' AND read_at=''",
  ).run(nowIso(), tenantId);
  logEvent({ actor: 'parent', type: 'message.parent.read_all', payload: { count: out.changes, tenantId } });
  res.json({ ok: true, updated: out.changes });
});

/** 家长打开单封收件箱消息后标记已读。 */
r.post('/:id/read', requireParent, (req, res) => {
  const tenantId = tenantOf(req);
  const row = db.prepare('SELECT * FROM messages WHERE id=? AND tenant_id=?').get(String(req.params.id || ''), tenantId);
  if (!row || row.recipient_role !== 'parent') {
    return res.status(404).json({ error: 'not_found' });
  }
  if (!row.read_at) {
    db.prepare('UPDATE messages SET read_at=? WHERE id=?').run(nowIso(), row.id);
  }
  res.json({ ok: true, message: joinedMessage(row.id, tenantId) });
});

/* ---------- 孩子端 ---------- */
function learnerOnly(req, res, next) {
  if (req.session?.role !== 'learner' || !req.session.learner_id) {
    return res.status(403).json({ error: 'learner_only' });
  }
  return next();
}

r.get('/my/unread', learnerOnly, (req, res) => {
  const tenantId = tenantOf(req);
  const row = db.prepare(
    "SELECT COUNT(*) AS c FROM messages WHERE learner_id=? AND tenant_id=? AND recipient_role='learner' AND read_at=''",
  ).get(req.session.learner_id, tenantId);
  res.json({ unread: Number(row?.c) || 0 });
});

r.get('/my', learnerOnly, (req, res) => {
  const learnerId = req.session.learner_id;
  const tenantId = tenantOf(req);
  const received = db.prepare(
    `SELECT m.*, l.name AS learner_name FROM messages m
       LEFT JOIN learners l ON l.id=m.learner_id
      WHERE m.learner_id=? AND m.tenant_id=? AND m.recipient_role='learner'
      ORDER BY m.created_at DESC LIMIT 200`,
  ).all(learnerId, tenantId);
  const sent = db.prepare(
    `SELECT m.*, l.name AS learner_name FROM messages m
       LEFT JOIN learners l ON l.id=m.learner_id
      WHERE m.learner_id=? AND m.tenant_id=? AND m.sender_role='learner'
      ORDER BY m.created_at DESC LIMIT 200`,
  ).all(learnerId, tenantId);
  const unread = db.prepare(
    "SELECT COUNT(*) AS c FROM messages WHERE learner_id=? AND tenant_id=? AND recipient_role='learner' AND read_at=''",
  ).get(learnerId, tenantId);
  res.json({
    received: received.map(messageView),
    sent: sent.map(messageView),
    unread: Number(unread?.c) || 0,
  });
});

r.post('/my/read-all', learnerOnly, (req, res) => {
  const tenantId = tenantOf(req);
  const out = db.prepare(
    "UPDATE messages SET read_at=? WHERE learner_id=? AND tenant_id=? AND recipient_role='learner' AND read_at=''",
  ).run(nowIso(), req.session.learner_id, tenantId);
  logEvent({
    learnerId: req.session.learner_id, actor: 'learner',
    type: 'message.learner.read_all', payload: { count: out.changes },
  });
  res.json({ ok: true, updated: out.changes });
});

r.post('/my/:id/read', learnerOnly, (req, res) => {
  const tenantId = tenantOf(req);
  const row = db.prepare('SELECT * FROM messages WHERE id=? AND tenant_id=?').get(String(req.params.id || ''), tenantId);
  if (!row || row.learner_id !== req.session.learner_id || row.recipient_role !== 'learner') {
    return res.status(404).json({ error: 'not_found' });
  }
  if (!row.read_at) db.prepare('UPDATE messages SET read_at=? WHERE id=?').run(nowIso(), row.id);
  res.json({ ok: true, message: joinedMessage(row.id, tenantId) });
});

export default r;
