import fs from 'node:fs';
import path from 'node:path';
import { db, nowIso, paths, uid } from './db.js';
import { stageOfGrade } from './aiTeachers.js';
import { ensureAdminProfile } from './adminUsers.js';
import { addMessage } from './messages.js';

export const REWARD_KINDS = new Set(['reward', 'penalty']);
export const REWARD_STATUSES = new Set(['active', 'achieved', 'fulfilled', 'ended', 'cancelled', 'expired']);
export const CHECKIN_RESULTS = new Set(['done', 'missed', 'excused']);
export const CHECKIN_STATUSES = new Set(['pending', 'approved', 'rejected']);

const PHOTO_DIR = path.join(paths.REWARDS_DIR);

export function clean(value, max = 2000) {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

export function clampInt(value, min, max, fallback = 0) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function todayKey(date = new Date()) {
  const d = new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function dateKey(value, fallback = todayKey()) {
  const text = clean(value, 20);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return fallback;
  const date = new Date(`${text}T12:00:00`);
  return Number.isNaN(date.getTime()) ? fallback : text;
}

export function daysBetween(a, b) {
  const x = new Date(`${a}T12:00:00`);
  const y = new Date(`${b}T12:00:00`);
  if (Number.isNaN(x.getTime()) || Number.isNaN(y.getTime())) return 0;
  return Math.round((y.getTime() - x.getTime()) / 86400000);
}

export function stageOfLearner(learner) {
  return stageOfGrade(learner?.grade);
}

export function actingProfile(req) {
  const admin = req?.admin;
  if (!admin?.id) return { id: '', name: '家长', avatar: '' };
  try {
    const row = ensureAdminProfile(db, admin);
    if (row) return { id: row.id, name: row.name || '家长', avatar: row.avatar || '' };
  } catch { /* ignore */ }
  return { id: '', name: admin.name || '家长', avatar: admin.avatar || '' };
}

export function ledgerBalance(learnerId) {
  const row = db.prepare(
    'SELECT COALESCE(SUM(delta), 0) AS balance FROM reward_ledger WHERE learner_id=?',
  ).get(String(learnerId || ''));
  return Number(row?.balance) || 0;
}

export function addLedger({
  learnerId, contractId = '', checkinId = '', delta, reason,
  refType = '', refId = '', tenantId = 'default', profileId = '',
}) {
  const amount = Math.trunc(Number(delta) || 0);
  if (!learnerId || !amount) return null;
  const balance = ledgerBalance(learnerId) + amount;
  const id = uid('rlg_');
  db.prepare(
    `INSERT INTO reward_ledger(
       id,tenant_id,learner_id,contract_id,checkin_id,delta,balance_after,reason,
       ref_type,ref_id,created_by_profile_id,created_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, tenantId, learnerId, contractId, checkinId, amount, balance,
    clean(reason, 160), refType, refId, profileId, nowIso(),
  );
  return { id, delta: amount, balanceAfter: balance };
}

export function withTransaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}

export function checkinRows(contractId, { includeRevoked = false } = {}) {
  const where = includeRevoked ? '' : 'AND revoked_at=\'\'';
  return db.prepare(
    `SELECT * FROM reward_checkins
      WHERE contract_id=? ${where}
      ORDER BY checkin_date DESC, recorded_at DESC`,
  ).all(String(contractId || ''));
}

export function computeProgress(row) {
  const all = db.prepare(
    `SELECT checkin_date,result,status,revoked_at FROM reward_checkins
      WHERE contract_id=? AND status='approved' AND revoked_at='' ORDER BY checkin_date`,
  ).all(row.id);
  const done = all.filter((item) => item.result === 'done');
  const missed = all.filter((item) => item.result === 'missed');
  const excused = all.filter((item) => item.result === 'excused');
  const doneDates = [...new Set(done.map((item) => item.checkin_date))].sort();
  let streak = 0;
  if (doneDates.length) {
    let cursor = doneDates[doneDates.length - 1];
    for (let i = doneDates.length - 1; i >= 0; i -= 1) {
      if (doneDates[i] !== cursor) break;
      streak += 1;
      const d = new Date(`${cursor}T12:00:00`);
      d.setDate(d.getDate() - 1);
      cursor = dateKey(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    }
  }
  const value = row.goal_mode === 'consecutive' ? streak : doneDates.length;
  const target = Math.max(1, Number(row.target_count) || 1);
  const today = todayKey();
  const todayRows = db.prepare(
    `SELECT * FROM reward_checkins WHERE contract_id=? AND checkin_date=? ORDER BY recorded_at DESC`,
  ).all(row.id, today);
  const todayRow = todayRows.find((item) => !item.revoked_at) || null;
  const pending = db.prepare(
    `SELECT COUNT(*) AS c FROM reward_checkins
      WHERE contract_id=? AND status='pending' AND revoked_at=''`,
  ).get(row.id);
  return {
    value,
    target,
    percent: Math.min(100, Math.round((value / target) * 100)),
    doneCount: doneDates.length,
    missedCount: missed.length,
    excusedCount: excused.length,
    streak,
    today: todayRow ? checkinView(todayRow, row) : null,
    todayRows: todayRows.map((item) => checkinView(item, row)),
    pendingCount: Number(pending?.c) || 0,
  };
}

export function effectiveStatus(row) {
  if (!row) return '';
  const today = todayKey();
  if (row.status === 'active' && row.end_date && row.end_date < today) return 'expired';
  if (row.kind === 'penalty' && row.status === 'active' && row.penalty_duration_days > 0) {
    const end = new Date(`${row.start_date || today}T12:00:00`);
    end.setDate(end.getDate() + Number(row.penalty_duration_days || 0));
    const endKey = dateKey(`${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`);
    if (endKey < today) return 'ended';
  }
  return row.status;
}

export function checkinView(row, contract = null) {
  if (!row) return null;
  return {
    id: row.id,
    contractId: row.contract_id,
    learnerId: row.learner_id,
    date: row.checkin_date,
    result: row.result,
    status: row.status,
    note: row.note || '',
    photos: safeJson(row.photos, []),
    source: row.source || 'parent',
    recordedByProfileId: row.recorded_by_profile_id || '',
    recordedAt: row.recorded_at,
    reviewedByProfileId: row.reviewed_by_profile_id || '',
    reviewedAt: row.reviewed_at || '',
    reviewNote: row.review_note || '',
    revokedAt: row.revoked_at || '',
    canRevoke: Boolean(contract && contract.status !== 'cancelled' && !row.revoked_at && row.status === 'approved'),
  };
}

export function fulfillmentView(row) {
  if (!row) return null;
  return {
    id: row.id,
    contractId: row.contract_id,
    learnerId: row.learner_id,
    status: row.status,
    fulfilledAt: row.fulfilled_at,
    note: row.note || '',
    photos: safeJson(row.photos, []),
    fulfilledByProfileId: row.fulfilled_by_profile_id || '',
    createdAt: row.created_at,
  };
}

export function contractView(row, { forChild = false } = {}) {
  if (!row) return null;
  const progress = computeProgress(row);
  const fulfillmentRow = db.prepare(
    'SELECT * FROM reward_fulfillments WHERE contract_id=? ORDER BY fulfilled_at DESC LIMIT 1',
  ).get(row.id);
  const profile = row.created_by_profile_id
    ? db.prepare('SELECT id,name,avatar FROM parent_profiles WHERE id=?').get(row.created_by_profile_id)
    : null;
  const state = effectiveStatus(row);
  const savedTemplate = !forChild
    ? db.prepare(
      "SELECT id FROM reward_templates WHERE tenant_id=? AND source_contract_id=? AND active=1 LIMIT 1",
    ).get(row.tenant_id, row.id)
    : null;
  return {
    id: row.id,
    learnerId: row.learner_id,
    learnerName: row.learner_name || '',
    learnerGrade: row.learner_grade || '',
    learnerAvatar: row.learner_avatar || '',
    kind: row.kind,
    title: row.title,
    description: row.description || '',
    goalMode: row.goal_mode,
    targetCount: Number(row.target_count) || 1,
    checkinFrequency: row.checkin_frequency,
    weeklyTarget: Number(row.weekly_target) || 0,
    startDate: row.start_date,
    endDate: row.end_date || '',
    status: state,
    autoSource: row.auto_source || 'manual',
    pointsPerCheckin: Number(row.points_per_checkin) || 0,
    bonusPoints: Number(row.bonus_points) || 0,
    reward: {
      name: row.reward_name || '',
      image: row.reward_image || '',
      priceCents: forChild && !row.reward_price_visible ? 0 : Number(row.reward_price_cents) || 0,
      priceVisible: Boolean(row.reward_price_visible),
      note: row.reward_note || '',
    },
    penalty: {
      type: row.penalty_type || '',
      amount: Number(row.penalty_amount) || 0,
      privilege: row.penalty_privilege || '',
      durationDays: Number(row.penalty_duration_days) || 0,
      reason: forChild ? '' : (row.penalty_reason || ''),
      childMessage: row.child_message || '',
      evidencePhotos: forChild ? [] : safeJson(row.evidence_photos, []),
    },
    createdByProfileId: row.created_by_profile_id || '',
    createdByName: profile?.name || '',
    createdByAvatar: profile?.avatar || '',
    achievedAt: row.achieved_at || '',
    fulfilledAt: row.fulfilled_at || '',
    endedAt: row.ended_at || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    stage: stageOfGrade(row.learner_grade || ''),
    progress,
    fulfillment: fulfillmentView(fulfillmentRow),
    templateId: savedTemplate?.id || '',
  };
}

export function contractWithLearner(contractId) {
  return db.prepare(
    `SELECT c.*, l.name AS learner_name, l.grade AS learner_grade, l.avatar AS learner_avatar
       FROM reward_contracts c JOIN learners l ON l.id=c.learner_id
      WHERE c.id=?`,
  ).get(String(contractId || ''));
}

export function safeJson(value, fallback) {
  try {
    const parsed = JSON.parse(value || 'null');
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

export function expireLearnerContracts(learnerId = '', tenantId = '') {
  const today = todayKey();
  const params = [nowIso(), today];
  let where = "kind='reward' AND status='active' AND end_date<>'' AND end_date<?";
  if (learnerId) { where += ' AND learner_id=?'; params.push(learnerId); }
  if (tenantId) { where += ' AND tenant_id=?'; params.push(tenantId); }
  db.prepare(`UPDATE reward_contracts SET status='expired', updated_at=? WHERE ${where}`).run(...params);
  let pWhere = "kind='penalty' AND status='active' AND penalty_duration_days>0";
  const pArgs = [];
  if (learnerId) { pWhere += ' AND learner_id=?'; pArgs.push(learnerId); }
  if (tenantId) { pWhere += ' AND tenant_id=?'; pArgs.push(tenantId); }
  const rows = db.prepare(`SELECT id,start_date,penalty_duration_days FROM reward_contracts WHERE ${pWhere}`).all(...pArgs);
  for (const row of rows) {
    const end = new Date(`${row.start_date || today}T12:00:00`);
    end.setDate(end.getDate() + Number(row.penalty_duration_days || 0));
    const endKey = dateKey(`${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`);
    if (endKey < today) {
      db.prepare("UPDATE reward_contracts SET status='ended', ended_at=?, updated_at=? WHERE id=?")
        .run(nowIso(), nowIso(), row.id);
    }
  }
}

export function recomputeContract(contractId, { notify = true } = {}) {
  const row = db.prepare('SELECT * FROM reward_contracts WHERE id=?').get(String(contractId || ''));
  if (!row || row.status === 'cancelled' || row.status === 'fulfilled' || row.status === 'archived') return row;
  const progress = computeProgress(row);
  const now = nowIso();
  if (row.kind === 'reward') {
    if (progress.value >= progress.target && row.status === 'active') {
      db.prepare("UPDATE reward_contracts SET status='achieved', achieved_at=?, updated_at=? WHERE id=?")
        .run(now, now, row.id);
      if (Number(row.bonus_points) > 0) {
        const hasBonus = db.prepare(
          "SELECT 1 FROM reward_ledger WHERE ref_type='achievement' AND ref_id=?",
        ).get(row.id);
        if (!hasBonus) {
          addLedger({
            learnerId: row.learner_id, contractId: row.id, delta: Number(row.bonus_points),
            reason: `达成约定：${row.title}`, refType: 'achievement', refId: row.id,
            tenantId: row.tenant_id, profileId: row.created_by_profile_id,
          });
        }
      }
      if (notify) notifyLearner(row, 'reward', '奖励达成啦', `「${row.title}」已经达成，等家长发放奖励。`);
    } else if (progress.value < progress.target && row.status === 'achieved') {
      db.prepare("UPDATE reward_contracts SET status='active', achieved_at='', updated_at=? WHERE id=?")
        .run(now, row.id);
      const bonusRows = db.prepare(
        "SELECT * FROM reward_ledger WHERE ref_type='achievement' AND ref_id=?",
      ).all(row.id);
      for (const bonus of bonusRows) {
        if (bonus.delta !== 0 && !db.prepare(
          "SELECT 1 FROM reward_ledger WHERE ref_type='achievement_revoke' AND ref_id=?",
        ).get(row.id)) {
          addLedger({
            learnerId: row.learner_id, contractId: row.id, delta: -Number(bonus.delta),
            reason: `撤销达成：${row.title}`, refType: 'achievement_revoke', refId: row.id,
            tenantId: row.tenant_id, profileId: row.created_by_profile_id,
          });
        }
      }
    }
  } else if (row.kind === 'penalty' && row.penalty_type === 'repair') {
    if (progress.value >= progress.target && row.status === 'active') {
      db.prepare("UPDATE reward_contracts SET status='ended', ended_at=?, updated_at=? WHERE id=?")
        .run(now, now, row.id);
      if (notify) notifyLearner(row, 'penalty', '约定完成了', `「${row.title}」已经完成，约定结束。`);
    } else if (progress.value < progress.target && row.status === 'ended') {
      db.prepare("UPDATE reward_contracts SET status='active', ended_at='', updated_at=? WHERE id=?")
        .run(now, row.id);
    }
  }
  return db.prepare('SELECT * FROM reward_contracts WHERE id=?').get(row.id);
}

export function notifyLearner(contract, category, title, body) {
  try {
    addMessage({
      learnerId: contract.learner_id,
      tenantId: contract.tenant_id || 'default',
      category,
      senderRole: 'system',
      senderName: '奖励与惩罚',
      recipientRole: 'learner',
      title,
      body,
      meta: { contractId: contract.id },
    });
  } catch { /* 站内信失败不影响主流程 */ }
}

export function notifyParent(contract, category, title, body) {
  try {
    addMessage({
      learnerId: contract.learner_id,
      tenantId: contract.tenant_id || 'default',
      category,
      senderRole: 'system',
      senderName: '奖励与惩罚',
      recipientRole: 'parent',
      title,
      body,
      meta: { contractId: contract.id },
    });
  } catch { /* ignore */ }
}

export function savePhotoFiles(learnerId, contractId, files, { gift = false } = {}) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) return [];
  const folder = path.join(PHOTO_DIR, String(learnerId), gift ? 'gifts' : String(contractId));
  fs.mkdirSync(folder, { recursive: true });
  const out = [];
  for (const file of list) {
    const mime = String(file.mimetype || '');
    if (!/^image\/(jpeg|png|webp|gif)$/i.test(mime)) continue;
    if (!file.buffer?.length) continue;
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('gif') ? 'gif' : 'jpg';
    const name = `${gift ? 'gift' : 'photo'}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    fs.writeFileSync(path.join(folder, name), file.buffer);
    out.push(`rewards/${learnerId}/${gift ? 'gifts' : contractId}/${name}`);
  }
  return out;
}

export function photoAbsolute(rel) {
  const text = String(rel || '').replace(/\\/g, '/');
  if (!text.startsWith('rewards/') || text.includes('..') || text.includes('\0')) return '';
  const abs = path.resolve(paths.DATA_DIR, text);
  const root = path.resolve(paths.DATA_DIR, 'rewards');
  if (!abs.startsWith(`${root}${path.sep}`)) return '';
  return fs.existsSync(abs) ? abs : '';
}

export function photoLearnerId(rel) {
  const parts = String(rel || '').split('/');
  return parts[0] === 'rewards' ? (parts[1] || '') : '';
}

export function autoEvidence(learnerId, source) {
  const today = todayKey();
  if (source === 'reading') {
    return Boolean(db.prepare(
      "SELECT 1 FROM reading_progress WHERE learner_id=? AND substr(updated_at,1,10)=? LIMIT 1",
    ).get(learnerId, today));
  }
  if (source === 'practice') {
    return Boolean(db.prepare(
      "SELECT 1 FROM learning_events WHERE learner_id=? AND type='practice.completed' AND substr(occurred_at,1,10)=? LIMIT 1",
    ).get(learnerId, today));
  }
  if (source === 'homework') {
    return Boolean(db.prepare(
      "SELECT 1 FROM homework_evaluations WHERE learner_id=? AND substr(created_at,1,10)=? LIMIT 1",
    ).get(learnerId, today));
  }
  return false;
}

/** 主动检查自动打卡来源，写入待家长确认的打卡。返回新建条数。 */
export function evaluateAutoCheckins(learnerId) {
  const today = todayKey();
  const contracts = db.prepare(
    "SELECT * FROM reward_contracts WHERE learner_id=? AND kind='reward' AND status='active' AND auto_source<>'manual' AND auto_source<>''",
  ).all(String(learnerId || ''));
  let created = 0;
  for (const contract of contracts) {
    if (!autoEvidence(contract.learner_id, contract.auto_source)) continue;
    const exists = db.prepare(
      'SELECT 1 FROM reward_checkins WHERE contract_id=? AND checkin_date=?',
    ).get(contract.id, today);
    if (exists) continue;
    const id = uid('rch_');
    db.prepare(
      `INSERT INTO reward_checkins(
         id,tenant_id,contract_id,learner_id,checkin_date,result,status,note,photos,source,
         recorded_by_profile_id,recorded_at
       ) VALUES(?,?,?,?,?,'done','pending',?,'[]','auto','',?)`,
    ).run(
      id, contract.tenant_id || 'default', contract.id, contract.learner_id, today,
      '系统检测到今日学习记录，请家长确认。', nowIso(),
    );
    notifyParent(contract, 'reward', '有一条待确认打卡', `「${contract.title}」检测到今日学习记录，请确认打卡。`);
    created += 1;
  }
  return created;
}

export function monthlyReport(learnerId, month = '') {
  const prefix = /^\d{4}-\d{2}$/.test(month) ? month : todayKey().slice(0, 7);
  const checkins = db.prepare(
    `SELECT * FROM reward_checkins WHERE learner_id=? AND substr(checkin_date,1,7)=? AND revoked_at=''`,
  ).all(learnerId, prefix);
  const contracts = db.prepare(
    `SELECT * FROM reward_contracts WHERE learner_id=? AND substr(created_at,1,7)=?`,
  ).all(learnerId, prefix);
  const fulfillments = db.prepare(
    `SELECT * FROM reward_fulfillments WHERE learner_id=? AND substr(fulfilled_at,1,7)=?`,
  ).all(learnerId, prefix);
  const ledger = db.prepare(
    `SELECT * FROM reward_ledger WHERE learner_id=? AND substr(created_at,1,7)=? ORDER BY created_at`,
  ).all(learnerId, prefix);
  const penalties = contracts.filter((row) => row.kind === 'penalty');
  const byDate = {};
  for (const row of checkins) {
    if (row.result !== 'done' || row.status !== 'approved') continue;
    byDate[row.checkin_date] = (byDate[row.checkin_date] || 0) + 1;
  }
  return {
    month: prefix,
    checkinDays: Object.keys(byDate).length,
    doneCount: checkins.filter((row) => row.result === 'done' && row.status === 'approved').length,
    missedCount: checkins.filter((row) => row.result === 'missed').length,
    penaltyCount: penalties.length,
    fulfilledCount: fulfillments.length,
    earned: ledger.filter((row) => row.delta > 0).reduce((sum, row) => sum + row.delta, 0),
    spent: -ledger.filter((row) => row.delta < 0).reduce((sum, row) => sum + row.delta, 0),
    balance: ledgerBalance(learnerId),
    byDate,
  };
}
