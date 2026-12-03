import { db, nowIso, uid } from '../db.js';

/**
 * 每孩子并发锁：同一孩子同一时间只跑一个 Agent Run。
 * SQLite 用 agent_locks 的租约实现，多进程/多 Worker 共享同一把锁。
 */
export function learnerLockOwner(prefix = 'lk') {
  return `${process.pid}:${uid(`${prefix}_`)}`;
}

function acquire({ tenantId, learnerId, owner, ttlMs }) {
  const now = new Date();
  const nowIsoText = now.toISOString();
  const expires = new Date(now.getTime() + ttlMs).toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare(
      'SELECT * FROM agent_locks WHERE tenant_id=? AND learner_id=?',
    ).get(tenantId, learnerId);
    if (row && row.expires_at > nowIsoText) {
      db.exec('ROLLBACK');
      return false;
    }
    db.prepare(
      `INSERT INTO agent_locks(tenant_id,learner_id,owner,acquired_at,expires_at)
       VALUES(?,?,?,?,?)
       ON CONFLICT(tenant_id,learner_id) DO UPDATE SET
         owner=excluded.owner, acquired_at=excluded.acquired_at, expires_at=excluded.expires_at`,
    ).run(tenantId, learnerId, owner, nowIsoText, expires);
    db.exec('COMMIT');
    return true;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

function release({ tenantId, learnerId, owner }) {
  db.prepare(
    'DELETE FROM agent_locks WHERE tenant_id=? AND learner_id=? AND owner=?',
  ).run(tenantId, learnerId, owner);
}

export async function withLearnerLock({
  tenantId = 'default', learnerId, owner = '', ttlMs = 120000, waitMs = 0,
} = {}, fn) {
  if (!learnerId) throw Object.assign(new Error('learner_required'), { code: 'learner_required' });
  const lockOwner = owner || learnerLockOwner();
  const deadline = Date.now() + Math.max(0, Number(waitMs) || 0);
  while (!acquire({ tenantId, learnerId, owner: lockOwner, ttlMs })) {
    if (Date.now() >= deadline) {
      throw Object.assign(new Error('这个孩子的另一个 Agent 任务还在运行，请稍后再试'), { code: 'agent_busy' });
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  try {
    return await fn();
  } finally {
    try { release({ tenantId, learnerId, owner: lockOwner }); } catch { /* ignore */ }
  }
}
