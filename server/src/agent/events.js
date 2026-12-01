import { db, nowIso, uid } from '../db.js';

const MAX_PAYLOAD = 200_000;

/** 把任意值安全地转成数据库里的 JSON 文本；过大的内容截断并标记。 */
export function jsonText(value, max = MAX_PAYLOAD) {
  if (value == null) return '{}';
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    text = JSON.stringify({ error: 'unserializable' });
  }
  if (text.length <= max) return text;
  return JSON.stringify({ truncated: true, preview: text.slice(0, max) });
}

export function parseJson(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/** 追加一条 Agent 事件；seq 在单个 run 内递增。 */
export function appendEvent(runId, type, payload = {}) {
  const run = db.prepare('SELECT id FROM agent_runs WHERE id=?').get(String(runId || ''));
  if (!run) return null;
  const seq = Number(
    db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS seq FROM agent_events WHERE run_id=?').get(run.id).seq,
  );
  const id = uid('ae_');
  const now = nowIso();
  db.prepare(
    'INSERT INTO agent_events(id,run_id,seq,type,payload,created_at) VALUES(?,?,?,?,?,?)',
  ).run(id, run.id, seq, String(type || '').slice(0, 40), jsonText(payload), now);
  return { id, runId: run.id, seq, type: String(type || ''), payload, createdAt: now };
}

export function listEvents(runId, { after = 0, limit = 200 } = {}) {
  const afterSeq = Math.max(0, Number(after) || 0);
  const take = Math.min(500, Math.max(1, Number(limit) || 200));
  return db.prepare(
    `SELECT * FROM agent_events WHERE run_id=? AND seq>? ORDER BY seq ASC LIMIT ?`,
  ).all(String(runId || ''), afterSeq, take).map((row) => ({
    id: row.id,
    runId: row.run_id,
    seq: Number(row.seq),
    type: row.type,
    payload: parseJson(row.payload, {}),
    createdAt: row.created_at,
  }));
}
