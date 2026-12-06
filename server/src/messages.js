import { db, nowIso, uid } from './db.js';

export const MESSAGE_CATEGORIES = {
  usage_exhausted: '用量提醒',
  time_request: '加时申请',
  parent_note: '家长留言',
  reward: '奖励与惩罚',
  penalty: '奖励与惩罚',
  system: '系统消息',
};

export function messageView(row) {
  if (!row) return null;
  let meta = {};
  try { meta = JSON.parse(row.meta || '{}'); } catch { meta = {}; }
  return {
    id: row.id,
    learnerId: row.learner_id,
    learnerName: row.learner_name || '',
    category: row.category,
    categoryLabel: MESSAGE_CATEGORIES[row.category] || row.category,
    senderRole: row.sender_role,
    senderName: row.sender_name || '',
    recipientRole: row.recipient_role,
    title: row.title,
    body: row.body || '',
    meta,
    read: Boolean(row.read_at),
    readAt: row.read_at || '',
    createdAt: row.created_at,
  };
}

export function addMessage({
  learnerId, category = 'system', senderRole = 'system', senderName = '易生花',
  recipientRole = 'parent', title, body = '', meta = {}, tenantId = 'default',
}) {
  const id = uid('msg_');
  db.prepare(
    `INSERT INTO messages(id,learner_id,tenant_id,category,sender_role,sender_name,recipient_role,title,body,meta,read_at,created_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,'',?)`,
  ).run(
    id, learnerId, tenantId, category, senderRole, senderName.slice(0, 80),
    recipientRole, String(title || '').slice(0, 160), String(body || '').slice(0, 12000),
    JSON.stringify(meta || {}), nowIso(),
  );
  return id;
}

export function learnerUnreadCount(learnerId) {
  const row = db.prepare(
    "SELECT COUNT(*) AS c FROM messages WHERE learner_id=? AND recipient_role='learner' AND read_at=''",
  ).get(String(learnerId || ''));
  return Number(row?.c) || 0;
}
