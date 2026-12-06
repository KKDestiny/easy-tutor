import { Router } from 'express';
import multer from 'multer';
import { db, nowIso, uid } from '../db.js';
import { auth, canAccessLearner, requireParent } from '../auth.js';
import { stageOfGrade } from '../aiTeachers.js';
import {
  actingProfile, addLedger, autoEvidence, checkinView, clampInt, clean, computeProgress,
  contractView, contractWithLearner, dateKey, evaluateAutoCheckins, expireLearnerContracts,
  fulfillmentView, ledgerBalance, monthlyReport, notifyLearner, notifyParent, photoAbsolute,
  photoLearnerId, recomputeContract, safeJson, savePhotoFiles, stageOfLearner, todayKey,
  withTransaction,
} from '../rewards.js';

const r = Router();
r.use(auth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
});

function tenantOf(req) {
  return req.tenantId || 'default';
}

function isParent(req) {
  return req.session?.role === 'parent';
}

function learnerFor(req, explicit = '') {
  const id = req.session?.role === 'learner'
    ? req.session.learner_id
    : String(explicit || '');
  if (!id || !canAccessLearner(req, id)) return null;
  return db.prepare('SELECT * FROM learners WHERE id=?').get(id) || null;
}

function contractFor(req, id, { parentOnly = false } = {}) {
  const row = contractWithLearner(id);
  if (!row) return null;
  if (parentOnly && !isParent(req)) return null;
  if (!canAccessLearner(req, row.learner_id)) return null;
  return row;
}

function json(res, status, body) {
  return res.status(status).json(body);
}

function parseBool(value) {
  return value === true || value === '1' || value === 'true' || value === 1;
}

function toCents(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(10000000, Math.round(n * 100)));
}

function cleanDate(value, fallback = '') {
  const text = clean(value, 20);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : fallback;
}

function parseContractBody(body, { creating = true } = {}) {
  const kind = creating ? clean(body.kind, 20) : '';
  if (creating && !['reward', 'penalty'].includes(kind)) {
    throw Object.assign(new Error('请选择奖励或惩罚'), { status: 400, code: 'bad_kind' });
  }
  const title = clean(body.title, 120);
  if (!title) throw Object.assign(new Error('请填写约定标题'), { status: 400, code: 'title_required' });
  const startDate = cleanDate(body.startDate, todayKey());
  const endDate = cleanDate(body.endDate, '');
  if (endDate && endDate < startDate) {
    throw Object.assign(new Error('结束日期不能早于开始日期'), { status: 400, code: 'bad_date' });
  }
  const goalMode = clean(body.goalMode, 20) === 'total' ? 'total' : 'consecutive';
  const targetCount = clampInt(body.targetCount, 1, 365, 1);
  const checkinFrequency = ['daily', 'weekly', 'once'].includes(clean(body.checkinFrequency, 20))
    ? clean(body.checkinFrequency, 20) : 'daily';
  const autoSource = ['manual', 'reading', 'practice', 'homework'].includes(clean(body.autoSource, 20))
    ? clean(body.autoSource, 20) : 'manual';
  const penaltyType = ['points', 'privilege', 'repair', 'custom'].includes(clean(body.penaltyType, 20))
    ? clean(body.penaltyType, 20) : '';
  const out = {
    kind: kind || 'reward',
    title,
    description: clean(body.description, 2000),
    goalMode,
    targetCount,
    checkinFrequency,
    weeklyTarget: clampInt(body.weeklyTarget, 0, 7, 0),
    startDate,
    endDate,
    autoSource,
    pointsPerCheckin: clampInt(body.pointsPerCheckin, 0, 100, kind === 'penalty' ? 0 : 1),
    bonusPoints: clampInt(body.bonusPoints, 0, 1000, 0),
    rewardName: clean(body.rewardName, 120),
    rewardPriceCents: toCents(body.rewardPrice),
    rewardPriceVisible: parseBool(body.rewardPriceVisible),
    rewardNote: clean(body.rewardNote, 500),
    penaltyType,
    penaltyAmount: clampInt(body.penaltyAmount, 0, 100, 0),
    penaltyPrivilege: clean(body.penaltyPrivilege, 120),
    penaltyDurationDays: clampInt(body.penaltyDurationDays, 0, 365, 0),
    penaltyReason: clean(body.penaltyReason, 1000),
    childMessage: clean(body.childMessage, 1000),
  };
  if (out.kind === 'reward' && !out.rewardName) {
    throw Object.assign(new Error('请填写礼物或奖励名称'), { status: 400, code: 'reward_required' });
  }
  if (out.kind === 'penalty') {
    if (!out.penaltyType) {
      throw Object.assign(new Error('请选择后果类型'), { status: 400, code: 'penalty_required' });
    }
    if (!out.penaltyReason) {
      throw Object.assign(new Error('请填写原因，孩子需要知道为什么'), { status: 400, code: 'reason_required' });
    }
    if (!out.childMessage) {
      throw Object.assign(new Error('请填写给孩子看的说明'), { status: 400, code: 'message_required' });
    }
    if (out.penaltyType === 'points' && out.penaltyAmount <= 0) {
      throw Object.assign(new Error('扣星数量至少为 1'), { status: 400, code: 'amount_required' });
    }
    if (out.penaltyType === 'repair' && out.targetCount < 1) {
      throw Object.assign(new Error('补做责任需要设置完成次数'), { status: 400, code: 'target_required' });
    }
  }
  return out;
}

function contractById(id) {
  return db.prepare('SELECT * FROM reward_contracts WHERE id=?').get(String(id || ''));
}

function saveGift(req, learnerId, contractId) {
  const files = req.files?.gift;
  const list = Array.isArray(files) ? files : [];
  return savePhotoFiles(learnerId, contractId, list, { gift: true })[0] || '';
}

function saveEvidence(req, learnerId, contractId) {
  return savePhotoFiles(learnerId, contractId, req.files?.photos, { gift: false });
}

function saveCheckinPhotos(req, learnerId, contractId) {
  const files = Array.isArray(req.files) ? req.files : req.files?.photos;
  return savePhotoFiles(learnerId, contractId, files, { gift: false });
}

function learnerPayload(id) {
  const learner = db.prepare('SELECT id,name,grade,avatar FROM learners WHERE id=?').get(String(id || ''));
  if (!learner) return null;
  return {
    id: learner.id,
    name: learner.name,
    grade: learner.grade || '',
    avatar: learner.avatar || '',
    stage: stageOfGrade(learner.grade),
  };
}

function checkinFor(contractId, checkinId) {
  return db.prepare('SELECT * FROM reward_checkins WHERE id=? AND contract_id=?')
    .get(String(checkinId || ''), String(contractId || ''));
}

function mapContractForAdmin(row) {
  return contractView(row, { forChild: false });
}

function mapContractForChild(row) {
  const view = contractView(row, { forChild: true });
  if (!view) return null;
  return {
    ...view,
    checkins: db.prepare(
      "SELECT * FROM reward_checkins WHERE contract_id=? AND revoked_at='' ORDER BY checkin_date DESC LIMIT 40",
    ).all(row.id).map((item) => checkinView(item, row)),
  };
}

function createPenaltyLedger(contract, profileId) {
  if (contract.kind !== 'penalty' || contract.penalty_type !== 'points' || contract.penalty_amount <= 0) return;
  addLedger({
    learnerId: contract.learner_id,
    contractId: contract.id,
    delta: -contract.penalty_amount,
    reason: `约定后果：${contract.title}`,
    refType: 'penalty',
    refId: contract.id,
    tenantId: contract.tenant_id,
    profileId,
  });
}

function reversePenaltyLedger(contract, profileId) {
  if (contract.kind !== 'penalty' || contract.penalty_type !== 'points' || contract.penalty_amount <= 0) return;
  const already = db.prepare(
    "SELECT 1 FROM reward_ledger WHERE ref_type='penalty_revoke' AND ref_id=?",
  ).get(contract.id);
  if (already) return;
  const rows = db.prepare(
    "SELECT * FROM reward_ledger WHERE ref_type='penalty' AND ref_id=?",
  ).all(contract.id);
  if (!rows.length) return;
  addLedger({
    learnerId: contract.learner_id,
    contractId: contract.id,
    delta: rows.reduce((sum, item) => sum + Number(item.delta), 0) * -1,
    reason: `撤销约定后果：${contract.title}`,
    refType: 'penalty_revoke',
    refId: contract.id,
    tenantId: contract.tenant_id,
    profileId,
  });
}

/* ---------- 家长端：约定列表 / 统计 ---------- */
r.get('/rewards/contracts', requireParent, (req, res) => {
  const learnerId = String(req.query.learnerId || '').trim();
  if (learnerId && !canAccessLearner(req, learnerId)) return json(res, 403, { error: 'forbidden' });
  expireLearnerContracts(learnerId, tenantOf(req));
  const kind = ['reward', 'penalty'].includes(String(req.query.kind || '')) ? String(req.query.kind) : '';
  const status = clean(req.query.status, 30);
  const where = ['c.tenant_id=?', 'c.archived_at=\'\''];
  const params = [tenantOf(req)];
  if (learnerId) { where.push('c.learner_id=?'); params.push(learnerId); }
  if (kind) { where.push('c.kind=?'); params.push(kind); }
  if (status && status !== 'all') {
    if (status === 'open') { where.push("c.status IN ('active','achieved')"); }
    else { where.push('c.status=?'); params.push(status); }
  }
  const rows = db.prepare(
    `SELECT c.*, l.name AS learner_name, l.grade AS learner_grade, l.avatar AS learner_avatar
       FROM reward_contracts c JOIN learners l ON l.id=c.learner_id
      WHERE ${where.join(' AND ')}
      ORDER BY CASE c.status WHEN 'achieved' THEN 0 WHEN 'active' THEN 1 WHEN 'fulfilled' THEN 2 ELSE 3 END,
               c.updated_at DESC
      LIMIT 200`,
  ).all(...params);
  const items = rows.map(mapContractForAdmin);
  const summary = {
    active: items.filter((item) => item.status === 'active').length,
    pending: items.filter((item) => item.status === 'achieved' && item.kind === 'reward').length,
    fulfilledMonth: db.prepare(
      "SELECT COUNT(*) AS c FROM reward_fulfillments WHERE tenant_id=? AND substr(fulfilled_at,1,7)=?",
    ).get(tenantOf(req), todayKey().slice(0, 7))?.c || 0,
    balance: learnerId ? ledgerBalance(learnerId) : null,
  };
  res.json({ items, summary, balance: learnerId ? ledgerBalance(learnerId) : null });
});

r.get('/rewards/contracts/:id', requireParent, (req, res) => {
  const row = contractFor(req, req.params.id, { parentOnly: true });
  if (!row) return json(res, 404, { error: 'not_found' });
  expireLearnerContracts(row.learner_id, tenantOf(req));
  const fresh = contractWithLearner(row.id) || row;
  const checkins = db.prepare(
    'SELECT * FROM reward_checkins WHERE contract_id=? ORDER BY checkin_date DESC, recorded_at DESC',
  ).all(row.id).map((item) => checkinView(item, fresh));
  const ledger = db.prepare(
    'SELECT * FROM reward_ledger WHERE contract_id=? ORDER BY created_at DESC LIMIT 100',
  ).all(row.id);
  const fulfillment = db.prepare(
    'SELECT * FROM reward_fulfillments WHERE contract_id=? ORDER BY fulfilled_at DESC LIMIT 1',
  ).get(row.id);
  res.json({
    contract: mapContractForAdmin(fresh),
    checkins,
    ledger,
    fulfillment: fulfillmentView(fulfillment),
    learner: learnerPayload(row.learner_id),
  });
});

r.post('/rewards/contracts', requireParent, upload.fields([{ name: 'gift', maxCount: 1 }, { name: 'photos', maxCount: 4 }]), (req, res) => {
  let body;
  try { body = parseContractBody(req.body || {}); } catch (e) { return json(res, e.status || 400, { error: e.code || 'bad_request', message: e.message }); }
  const learner = learnerFor(req, body.learnerId || req.body?.learnerId);
  if (!learner) return json(res, 404, { error: 'not_found', message: '孩子不存在' });
  const profile = actingProfile(req);
  const id = uid('rwd_');
  const now = nowIso();
  let giftImage = '';
  let evidence = [];
  try {
    giftImage = saveGift(req, learner.id, id);
    evidence = saveEvidence(req, learner.id, id);
  } catch {
    return json(res, 500, { error: 'save_failed', message: '图片保存失败' });
  }
  if (body.kind === 'penalty' && body.penaltyType === 'points') {
    const balance = ledgerBalance(learner.id);
    if (balance < body.penaltyAmount) {
      return json(res, 409, { error: 'insufficient_points', message: `当前只有 ${balance} 颗星，不能扣 ${body.penaltyAmount} 颗；可以改用暂停特权或补做责任。` });
    }
  }
  try {
    withTransaction(() => {
      db.prepare(
        `INSERT INTO reward_contracts(
           id,tenant_id,learner_id,kind,title,description,goal_mode,target_count,checkin_frequency,
           weekly_target,start_date,end_date,status,auto_source,points_per_checkin,bonus_points,
           reward_name,reward_image,reward_price_cents,reward_price_visible,reward_note,
           penalty_type,penalty_amount,penalty_privilege,penalty_duration_days,penalty_reason,child_message,
           evidence_photos,created_by_profile_id,created_at,updated_at
         ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        id, tenantOf(req), learner.id, body.kind, body.title, body.description, body.goalMode,
        body.targetCount, body.checkinFrequency, body.weeklyTarget, body.startDate, body.endDate,
        'active', body.autoSource, body.pointsPerCheckin, body.bonusPoints, body.rewardName,
        giftImage, body.rewardPriceCents, body.rewardPriceVisible ? 1 : 0, body.rewardNote,
        body.penaltyType, body.penaltyAmount, body.penaltyPrivilege, body.penaltyDurationDays,
        body.penaltyReason, body.childMessage, JSON.stringify(evidence), profile.id, now, now,
      );
      const created = contractById(id);
      if (created) createPenaltyLedger(created, profile.id);
    });
  } catch (e) {
    return json(res, 500, { error: 'create_failed', message: e.message || '创建失败' });
  }
  const created = contractWithLearner(id);
  let savedTemplate = null;
  if (parseBool(req.body?.saveAsTemplate)) {
    try { savedTemplate = createTemplateFromContract(created, profile.id, '我的模板'); } catch { /* 模板保存失败不影响约定创建 */ }
  }
  notifyLearner(created, body.kind === 'penalty' ? 'penalty' : 'reward',
    body.kind === 'penalty' ? '有一条新的约定' : '新的奖励约定',
    body.kind === 'penalty' ? `「${body.title}」：${body.childMessage}` : `「${body.title}」开始了，完成后可以得到「${body.rewardName}」。`);
  res.status(201).json({
    contract: mapContractForAdmin(created),
    learner: learnerPayload(learner.id),
    template: savedTemplate ? templateView(savedTemplate, tenantOf(req)) : null,
  });
});

r.patch('/rewards/contracts/:id', requireParent, upload.fields([{ name: 'gift', maxCount: 1 }]), (req, res) => {
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  if (['fulfilled', 'cancelled'].includes(fresh.status)) {
    return json(res, 409, { error: 'locked', message: '这个约定已经结束，不能再修改' });
  }
  const hasCheckins = Boolean(db.prepare('SELECT 1 FROM reward_checkins WHERE contract_id=? LIMIT 1').get(fresh.id));
  const body = req.body || {};
  const updates = [];
  const params = [];
  const set = (column, value) => { updates.push(`${column}=?`); params.push(value); };
  if (body.title !== undefined) set('title', clean(body.title, 120));
  if (body.description !== undefined) set('description', clean(body.description, 2000));
  if (body.rewardName !== undefined) set('reward_name', clean(body.rewardName, 120));
  if (body.rewardPrice !== undefined) set('reward_price_cents', toCents(body.rewardPrice));
  if (body.rewardPriceVisible !== undefined) set('reward_price_visible', parseBool(body.rewardPriceVisible) ? 1 : 0);
  if (body.rewardNote !== undefined) set('reward_note', clean(body.rewardNote, 500));
  if (body.childMessage !== undefined) set('child_message', clean(body.childMessage, 1000));

  // 开始/结束日期允许修改；已有打卡时不能把范围改到打卡记录之外，避免历史记录失去归属。
  let nextStart = fresh.start_date;
  if (body.startDate !== undefined) {
    nextStart = cleanDate(body.startDate, fresh.start_date);
    if (!nextStart) return json(res, 400, { error: 'bad_date', message: '请选择有效的开始日期' });
  }
  let nextEnd = fresh.end_date || '';
  if (body.endDate !== undefined) {
    nextEnd = cleanDate(body.endDate, '');
  }
  if (nextEnd && nextStart && nextEnd < nextStart) {
    return json(res, 400, { error: 'bad_date', message: '结束日期不能早于开始日期' });
  }
  if (hasCheckins) {
    const range = db.prepare(
      'SELECT MIN(checkin_date) AS earliest, MAX(checkin_date) AS latest FROM reward_checkins WHERE contract_id=?',
    ).get(fresh.id);
    if (range?.earliest && nextStart > range.earliest) {
      return json(res, 409, {
        error: 'date_conflict',
        message: `已有 ${range.earliest} 的打卡记录，开始日期不能晚于这一天。`,
      });
    }
    if (range?.latest && nextEnd && nextEnd < range.latest) {
      return json(res, 409, {
        error: 'date_conflict',
        message: `已有 ${range.latest} 的打卡记录，结束日期不能早于这一天。`,
      });
    }
  }
  if (body.startDate !== undefined) set('start_date', nextStart);
  if (body.endDate !== undefined) set('end_date', nextEnd);

  if (!hasCheckins) {
    if (body.targetCount !== undefined) set('target_count', clampInt(body.targetCount, 1, 365, fresh.target_count));
    if (body.goalMode !== undefined) set('goal_mode', clean(body.goalMode, 20) === 'total' ? 'total' : 'consecutive');
    if (body.autoSource !== undefined) {
      set('auto_source', ['manual', 'reading', 'practice', 'homework'].includes(clean(body.autoSource, 20))
        ? clean(body.autoSource, 20) : 'manual');
    }
    if (body.penaltyDurationDays !== undefined) set('penalty_duration_days', clampInt(body.penaltyDurationDays, 0, 365, 0));
  }
  const gift = saveGift(req, fresh.learner_id, fresh.id);
  if (gift) set('reward_image', gift);
  if (!updates.length) return json(res, 400, { error: 'empty', message: '没有可更新的内容' });
  set('updated_at', nowIso());
  db.prepare(`UPDATE reward_contracts SET ${updates.join(', ')} WHERE id=?`).run(...params, fresh.id);
  const updated = contractWithLearner(fresh.id);
  res.json({ contract: mapContractForAdmin(updated) });
});

r.post('/rewards/contracts/:id/cancel', requireParent, (req, res) => {
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  if (fresh.status === 'cancelled') return json(res, 409, { error: 'already_cancelled' });
  if (fresh.status === 'fulfilled') return json(res, 409, { error: 'already_fulfilled', message: '奖励已经发放，不能再撤销；如需更正请在发放记录里备注。' });
  const profile = actingProfile(req);
  withTransaction(() => {
    if (fresh.kind === 'penalty') reversePenaltyLedger(fresh, profile.id);
    db.prepare("UPDATE reward_contracts SET status='cancelled', ended_at=?, updated_at=? WHERE id=?")
      .run(nowIso(), nowIso(), fresh.id);
  });
  const updated = contractWithLearner(fresh.id);
  notifyLearner(updated, 'reward', '约定已取消', `「${fresh.title}」已取消。`);
  res.json({ contract: mapContractForAdmin(updated) });
});

r.post('/rewards/contracts/:id/end', requireParent, (req, res) => {
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  if (['ended', 'cancelled', 'fulfilled'].includes(fresh.status)) return json(res, 409, { error: 'already_ended' });
  db.prepare("UPDATE reward_contracts SET status='ended', ended_at=?, updated_at=? WHERE id=?")
    .run(nowIso(), nowIso(), fresh.id);
  const updated = contractWithLearner(fresh.id);
  notifyLearner(updated, fresh.kind === 'penalty' ? 'penalty' : 'reward',
    '约定结束', `「${fresh.title}」已经结束。`);
  res.json({ contract: mapContractForAdmin(updated) });
});

r.post('/rewards/contracts/:id/archive', requireParent, (req, res) => {
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  db.prepare("UPDATE reward_contracts SET archived_at=?, updated_at=? WHERE id=?")
    .run(nowIso(), nowIso(), fresh.id);
  res.json({ ok: true });
});

/* ---------- 家长端：打卡 / 审核 / 撤销 / 发放 ---------- */
r.post('/rewards/contracts/:id/checkins', requireParent, upload.array('photos', 4), (req, res) => {
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  expireLearnerContracts(fresh.learner_id, tenantOf(req));
  const latest = contractById(fresh.id);
  if (!latest || latest.status !== 'active') {
    return json(res, 409, { error: 'not_active', message: '这个约定当前不能打卡' });
  }
  if (latest.kind === 'penalty' && latest.penalty_type !== 'repair') {
    return json(res, 409, { error: 'not_checkinable', message: '这个后果不需要打卡，家长可以直接结束或撤销。' });
  }
  if (latest.start_date && todayKey() < latest.start_date) {
    return json(res, 409, { error: 'not_started', message: `这个约定从 ${latest.start_date} 开始。` });
  }
  const date = dateKey(req.body?.date, todayKey());
  if (date > todayKey()) return json(res, 400, { error: 'future_date', message: '不能给未来日期打卡' });
  if (latest.start_date && date < latest.start_date) {
    return json(res, 400, { error: 'before_start', message: `这个约定从 ${latest.start_date} 开始，不能补录更早的日期。` });
  }
  const result = ['done', 'missed', 'excused'].includes(String(req.body?.result || ''))
    ? String(req.body.result) : 'done';
  const note = clean(req.body?.note, 1000);
  const existing = db.prepare('SELECT * FROM reward_checkins WHERE contract_id=? AND checkin_date=?')
    .get(fresh.id, date);
  if (existing) {
    return json(res, 409, {
      error: existing.status === 'pending' ? 'pending_exists' : 'already_checked',
      message: existing.status === 'pending' ? '今天有孩子提交的打卡，请先审核。' : '这一天已经记录过了。',
      checkin: checkinView(existing, fresh),
    });
  }
  const profile = actingProfile(req);
  const photos = saveCheckinPhotos(req, fresh.learner_id, fresh.id);
  const id = uid('rch_');
  try {
    withTransaction(() => {
      db.prepare(
        `INSERT INTO reward_checkins(
           id,tenant_id,contract_id,learner_id,checkin_date,result,status,note,photos,source,
           recorded_by_profile_id,recorded_at,reviewed_by_profile_id,reviewed_at
         ) VALUES(?,?,?,?,?,?,'approved',?,?,'parent',?,?,?,?)`,
      ).run(
        id, tenantOf(req), fresh.id, fresh.learner_id, date, result, note, JSON.stringify(photos),
        profile.id, nowIso(), profile.id, nowIso(),
      );
      if (result === 'done' && Number(latest.points_per_checkin) > 0) {
        addLedger({
          learnerId: fresh.learner_id, contractId: fresh.id, checkinId: id,
          delta: Number(latest.points_per_checkin), reason: `打卡：${latest.title}`,
          refType: 'checkin', refId: id, tenantId: latest.tenant_id, profileId: profile.id,
        });
      }
      recomputeContract(fresh.id, { notify: true });
    });
  } catch (e) {
    return json(res, 500, { error: 'checkin_failed', message: e.message || '打卡失败' });
  }
  const updated = contractWithLearner(fresh.id);
  if (updated?.status === 'achieved') {
    notifyParent(updated, 'reward', '奖励待发放', `「${updated.title}」已达成，记得发放奖励。`);
  }
  res.status(201).json({
    contract: mapContractForAdmin(updated),
    checkin: checkinView(db.prepare('SELECT * FROM reward_checkins WHERE id=?').get(id), updated),
    balance: ledgerBalance(fresh.learner_id),
  });
});

r.post('/rewards/contracts/:id/checkins/:checkinId/approve', requireParent, (req, res) => {
  const row = checkinFor(req.params.id, req.params.checkinId);
  if (!row) return json(res, 404, { error: 'not_found' });
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  if (row.status !== 'pending') return json(res, 409, { error: 'not_pending' });
  const profile = actingProfile(req);
  withTransaction(() => {
    db.prepare(
      "UPDATE reward_checkins SET status='approved', reviewed_by_profile_id=?, reviewed_at=?, review_note=? WHERE id=?",
    ).run(profile.id, nowIso(), clean(req.body?.note, 500), row.id);
    if (row.result === 'done' && Number(fresh.points_per_checkin) > 0) {
      addLedger({
        learnerId: fresh.learner_id, contractId: fresh.id, checkinId: row.id,
        delta: Number(fresh.points_per_checkin), reason: `打卡：${fresh.title}`,
        refType: 'checkin', refId: row.id, tenantId: fresh.tenant_id, profileId: profile.id,
      });
    }
    recomputeContract(fresh.id, { notify: true });
  });
  const updated = contractWithLearner(fresh.id);
  res.json({ contract: mapContractForAdmin(updated), balance: ledgerBalance(fresh.learner_id) });
});

r.post('/rewards/contracts/:id/checkins/:checkinId/reject', requireParent, (req, res) => {
  const row = checkinFor(req.params.id, req.params.checkinId);
  if (!row) return json(res, 404, { error: 'not_found' });
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  if (row.status !== 'pending') return json(res, 409, { error: 'not_pending' });
  const profile = actingProfile(req);
  db.prepare(
    "UPDATE reward_checkins SET status='rejected', reviewed_by_profile_id=?, reviewed_at=?, review_note=? WHERE id=?",
  ).run(profile.id, nowIso(), clean(req.body?.note, 500), row.id);
  notifyLearner(fresh, 'reward', '打卡需要再确认', `「${fresh.title}」今天的打卡被退回，请和家长确认。`);
  res.json({ ok: true });
});

r.delete('/rewards/contracts/:id/checkins/:checkinId', requireParent, (req, res) => {
  const row = checkinFor(req.params.id, req.params.checkinId);
  if (!row) return json(res, 404, { error: 'not_found' });
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  if (row.revoked_at) return json(res, 409, { error: 'already_revoked' });
  const profile = actingProfile(req);
  withTransaction(() => {
    db.prepare('UPDATE reward_checkins SET revoked_at=?, review_note=? WHERE id=?')
      .run(nowIso(), clean(req.body?.note, 500), row.id);
    const ledgerRows = db.prepare(
      "SELECT * FROM reward_ledger WHERE ref_type='checkin' AND ref_id=?",
    ).all(row.id);
    const total = ledgerRows.reduce((sum, item) => sum + Number(item.delta), 0);
    if (total) {
      addLedger({
        learnerId: fresh.learner_id, contractId: fresh.id, checkinId: row.id,
        delta: -total, reason: `撤销打卡：${fresh.title}`,
        refType: 'checkin_revoke', refId: row.id, tenantId: fresh.tenant_id, profileId: profile.id,
      });
    }
    recomputeContract(fresh.id, { notify: true });
  });
  const updated = contractWithLearner(fresh.id);
  res.json({ contract: mapContractForAdmin(updated), balance: ledgerBalance(fresh.learner_id) });
});

r.post('/rewards/contracts/:id/fulfill', requireParent, upload.array('photos', 3), (req, res) => {
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  if (fresh.kind !== 'reward' || fresh.status !== 'achieved') {
    return json(res, 409, { error: 'not_achieved', message: '奖励还没有达成，或已经发放过' });
  }
  const profile = actingProfile(req);
  const photos = saveCheckinPhotos(req, fresh.learner_id, fresh.id);
  const fulfilledAt = clean(req.body?.fulfilledAt, 40) || nowIso();
  const id = uid('rfl_');
  try {
    withTransaction(() => {
      db.prepare(
        `INSERT INTO reward_fulfillments(
           id,tenant_id,contract_id,learner_id,status,fulfilled_at,note,photos,fulfilled_by_profile_id,created_at
         ) VALUES(?,?,?,?,'fulfilled',?,?,?,?,?)`,
      ).run(id, tenantOf(req), fresh.id, fresh.learner_id, fulfilledAt, clean(req.body?.note, 1000),
        JSON.stringify(photos), profile.id, nowIso());
      db.prepare("UPDATE reward_contracts SET status='fulfilled', fulfilled_at=?, updated_at=? WHERE id=?")
        .run(fulfilledAt, nowIso(), fresh.id);
    });
  } catch (e) {
    return json(res, 500, { error: 'fulfill_failed', message: e.message || '发放失败' });
  }
  const updated = contractWithLearner(fresh.id);
  notifyLearner(updated, 'reward', '奖励已发放', `「${fresh.title}」的奖励已经发放，记得谢谢自己。`);
  res.status(201).json({
    contract: mapContractForAdmin(updated),
    fulfillment: fulfillmentView(db.prepare('SELECT * FROM reward_fulfillments WHERE id=?').get(id)),
  });
});

/* ---------- 星星流水 / 月报 ---------- */
r.get('/rewards/ledger', requireParent, (req, res) => {
  const learnerId = String(req.query.learnerId || '').trim();
  if (!learnerId || !canAccessLearner(req, learnerId)) return json(res, 403, { error: 'forbidden' });
  const rows = db.prepare(
    `SELECT * FROM reward_ledger WHERE learner_id=? ORDER BY created_at DESC LIMIT 200`,
  ).all(learnerId);
  res.json({
    balance: ledgerBalance(learnerId),
    items: rows.map((row) => ({
      id: row.id,
      learnerId: row.learner_id,
      contractId: row.contract_id || '',
      checkinId: row.checkin_id || '',
      delta: Number(row.delta) || 0,
      balanceAfter: Number(row.balance_after) || 0,
      reason: row.reason || '',
      refType: row.ref_type || '',
      refId: row.ref_id || '',
      createdAt: row.created_at,
    })),
  });
});

r.get('/rewards/reports/monthly', requireParent, (req, res) => {
  const learnerId = String(req.query.learnerId || '').trim();
  if (!learnerId || !canAccessLearner(req, learnerId)) return json(res, 403, { error: 'forbidden' });
  res.json(monthlyReport(learnerId, clean(req.query.month, 7)));
});

/* ---------- 奖励商店（家长） ---------- */
r.get('/rewards/items', requireParent, (req, res) => {
  const includeInactive = req.query.all === '1';
  const rows = db.prepare(
    `SELECT * FROM reward_items WHERE tenant_id=? ${includeInactive ? '' : 'AND active=1'} ORDER BY created_at DESC`,
  ).all(tenantOf(req));
  res.json({ items: rows.map(itemView) });
});

r.post('/rewards/items', requireParent, upload.single('image'), (req, res) => {
  const name = clean(req.body?.name, 120);
  if (!name) return json(res, 400, { error: 'name_required', message: '请填写奖励名称' });
  const price = clampInt(req.body?.priceStars, 0, 100000, 0);
  const stock = clampInt(req.body?.stock, -1, 100000, -1);
  const id = uid('rit_');
  let image = '';
  if (req.file?.buffer?.length) {
    image = savePhotoFiles('items', id, [req.file], { gift: true })[0] || '';
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO reward_items(id,tenant_id,name,description,image,price_stars,stock,active,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,1,?,?)`,
  ).run(id, tenantOf(req), name, clean(req.body?.description, 1000), image, price, stock, now, now);
  res.status(201).json({ item: itemView(db.prepare('SELECT * FROM reward_items WHERE id=?').get(id)) });
});

r.patch('/rewards/items/:id', requireParent, upload.single('image'), (req, res) => {
  const row = db.prepare('SELECT * FROM reward_items WHERE id=? AND tenant_id=?')
    .get(String(req.params.id || ''), tenantOf(req));
  if (!row) return json(res, 404, { error: 'not_found' });
  const updates = [];
  const params = [];
  if (req.body?.name !== undefined) { updates.push('name=?'); params.push(clean(req.body.name, 120)); }
  if (req.body?.description !== undefined) { updates.push('description=?'); params.push(clean(req.body.description, 1000)); }
  if (req.body?.priceStars !== undefined) { updates.push('price_stars=?'); params.push(clampInt(req.body.priceStars, 0, 100000, 0)); }
  if (req.body?.stock !== undefined) { updates.push('stock=?'); params.push(clampInt(req.body.stock, -1, 100000, -1)); }
  if (req.body?.active !== undefined) { updates.push('active=?'); params.push(parseBool(req.body.active) ? 1 : 0); }
  if (req.file?.buffer?.length) {
    const image = savePhotoFiles('items', row.id, [req.file], { gift: true })[0] || '';
    if (image) { updates.push('image=?'); params.push(image); }
  }
  if (!updates.length) return json(res, 400, { error: 'empty' });
  updates.push('updated_at=?'); params.push(nowIso());
  db.prepare(`UPDATE reward_items SET ${updates.join(', ')} WHERE id=?`).run(...params, row.id);
  res.json({ item: itemView(db.prepare('SELECT * FROM reward_items WHERE id=?').get(row.id)) });
});

r.delete('/rewards/items/:id', requireParent, (req, res) => {
  db.prepare('UPDATE reward_items SET active=0, updated_at=? WHERE id=? AND tenant_id=?')
    .run(nowIso(), String(req.params.id || ''), tenantOf(req));
  res.json({ ok: true });
});

r.get('/rewards/redemptions', requireParent, (req, res) => {
  const learnerId = String(req.query.learnerId || '').trim();
  if (learnerId && !canAccessLearner(req, learnerId)) return json(res, 403, { error: 'forbidden' });
  const status = clean(req.query.status, 30);
  const where = ['tenant_id=?'];
  const params = [tenantOf(req)];
  if (learnerId) { where.push('learner_id=?'); params.push(learnerId); }
  if (status && status !== 'all') { where.push('status=?'); params.push(status); }
  const rows = db.prepare(
    `SELECT * FROM reward_redemptions WHERE ${where.join(' AND ')} ORDER BY requested_at DESC LIMIT 100`,
  ).all(...params);
  res.json({ items: rows.map(redemptionView) });
});

r.post('/rewards/redemptions/:id/approve', requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM reward_redemptions WHERE id=? AND tenant_id=?')
    .get(String(req.params.id || ''), tenantOf(req));
  if (!row) return json(res, 404, { error: 'not_found' });
  if (row.status !== 'requested') return json(res, 409, { error: 'not_requested' });
  if (!canAccessLearner(req, row.learner_id)) return json(res, 403, { error: 'forbidden' });
  const balance = ledgerBalance(row.learner_id);
  if (balance < row.price_stars) {
    return json(res, 409, { error: 'insufficient_points', message: `星星不够：需要 ${row.price_stars}，当前 ${balance}` });
  }
  const item = row.item_id ? db.prepare('SELECT * FROM reward_items WHERE id=?').get(row.item_id) : null;
  if (item && Number(item.stock) === 0) {
    return json(res, 409, { error: 'out_of_stock', message: '这个奖励已经没有库存了' });
  }
  const profile = actingProfile(req);
  withTransaction(() => {
    db.prepare(
      "UPDATE reward_redemptions SET status='approved', reviewed_at=?, reviewed_by_profile_id=? WHERE id=?",
    ).run(nowIso(), profile.id, row.id);
    if (item && Number(item.stock) > 0) {
      db.prepare('UPDATE reward_items SET stock=stock-1, updated_at=? WHERE id=? AND stock>0')
        .run(nowIso(), item.id);
    }
    addLedger({
      learnerId: row.learner_id, delta: -Number(row.price_stars || 0),
      reason: `兑换奖励：${row.item_name}`, refType: 'redemption', refId: row.id,
      tenantId: row.tenant_id, profileId: profile.id,
    });
  });
  notifyLearner({ learner_id: row.learner_id, tenant_id: row.tenant_id, id: row.id, title: row.item_name },
    'reward', '兑换已通过', `「${row.item_name}」已通过，等家长发放。`);
  res.json({ redemption: redemptionView(db.prepare('SELECT * FROM reward_redemptions WHERE id=?').get(row.id)) });
});

r.post('/rewards/redemptions/:id/reject', requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM reward_redemptions WHERE id=? AND tenant_id=?')
    .get(String(req.params.id || ''), tenantOf(req));
  if (!row) return json(res, 404, { error: 'not_found' });
  if (row.status !== 'requested') return json(res, 409, { error: 'not_requested' });
  if (!canAccessLearner(req, row.learner_id)) return json(res, 403, { error: 'forbidden' });
  const profile = actingProfile(req);
  db.prepare(
    "UPDATE reward_redemptions SET status='rejected', reviewed_at=?, reviewed_by_profile_id=?, note=? WHERE id=?",
  ).run(nowIso(), profile.id, clean(req.body?.note, 500), row.id);
  res.json({ ok: true });
});

r.post('/rewards/redemptions/:id/fulfill', requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM reward_redemptions WHERE id=? AND tenant_id=?')
    .get(String(req.params.id || ''), tenantOf(req));
  if (!row) return json(res, 404, { error: 'not_found' });
  if (row.status !== 'approved') return json(res, 409, { error: 'not_approved' });
  if (!canAccessLearner(req, row.learner_id)) return json(res, 403, { error: 'forbidden' });
  const profile = actingProfile(req);
  db.prepare(
    "UPDATE reward_redemptions SET status='fulfilled', fulfilled_at=?, reviewed_by_profile_id=?, note=? WHERE id=?",
  ).run(nowIso(), profile.id, clean(req.body?.note, 500), row.id);
  res.json({ redemption: redemptionView(db.prepare('SELECT * FROM reward_redemptions WHERE id=?').get(row.id)) });
});

/* ---------- 模板 ---------- */
function templateView(row, tenantId) {
  if (!row) return null;
  return {
    id: row.id,
    stage: row.stage,
    kind: row.kind,
    category: row.category || '',
    title: row.title,
    description: row.description || '',
    goalMode: row.goal_mode,
    targetCount: Number(row.target_count) || 1,
    checkinFrequency: row.checkin_frequency,
    autoSource: row.auto_source,
    pointsPerCheckin: Number(row.points_per_checkin) || 0,
    rewardName: row.reward_name || '',
    penaltyType: row.penalty_type || '',
    childMessage: row.child_message || '',
    builtin: row.tenant_id === '*',
    createdByProfileId: row.created_by_profile_id || '',
    sourceContractId: row.source_contract_id || '',
  };
}

function createTemplateFromContract(contract, profileId, category = '我的模板') {
  const id = uid('tpl_');
  const stage = stageOfGrade(contract.learner_grade || contract.grade || '');
  const now = nowIso();
  db.prepare(
    `INSERT INTO reward_templates(
       id,tenant_id,stage,kind,category,title,description,goal_mode,target_count,checkin_frequency,
       auto_source,points_per_checkin,reward_name,penalty_type,child_message,sort,active,
       created_by_profile_id,source_contract_id,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,1,?,?,?,?)`,
  ).run(
    id, contract.tenant_id || 'default', stage, contract.kind, category || '我的模板',
    contract.title, contract.description || '', contract.goal_mode,
    Number(contract.target_count) || 1, contract.checkin_frequency,
    contract.auto_source || 'manual', Number(contract.points_per_checkin) || 0,
    contract.reward_name || '', contract.penalty_type || '', contract.child_message || '',
    profileId, contract.id, now, now,
  );
  return db.prepare('SELECT * FROM reward_templates WHERE id=?').get(id);
}

r.get('/rewards/templates', requireParent, (req, res) => {
  const stage = clean(req.query.stage, 30);
  const rows = db.prepare(
    `SELECT * FROM reward_templates WHERE active=1 AND (tenant_id='*' OR tenant_id=?)
       AND (?='' OR stage=? OR stage='all')
      ORDER BY CASE WHEN tenant_id='*' THEN 1 ELSE 0 END, sort, title`,
  ).all(tenantOf(req), stage, stage);
  res.json({ items: rows.map((row) => templateView(row, tenantOf(req))) });
});

r.delete('/rewards/templates/:id', requireParent, (req, res) => {
  const row = db.prepare('SELECT * FROM reward_templates WHERE id=? AND tenant_id=?')
    .get(String(req.params.id || ''), tenantOf(req));
  if (!row) return json(res, 404, { error: 'not_found', message: '模板不存在或不是自定义模板' });
  db.prepare('DELETE FROM reward_templates WHERE id=? AND tenant_id=?').run(row.id, tenantOf(req));
  res.json({ ok: true });
});

r.post('/rewards/contracts/:id/save-template', requireParent, (req, res) => {
  const fresh = contractFor(req, req.params.id, { parentOnly: true });
  if (!fresh) return json(res, 404, { error: 'not_found' });
  const existing = db.prepare(
    "SELECT * FROM reward_templates WHERE tenant_id=? AND source_contract_id=? AND active=1",
  ).get(tenantOf(req), fresh.id);
  if (existing) {
    return json(res, 409, { error: 'already_saved', message: '这个约定已经在模板库里了。', template: templateView(existing, tenantOf(req)) });
  }
  try {
    const template = createTemplateFromContract(fresh, actingProfile(req).id, clean(req.body?.category, 40) || '我的模板');
    res.status(201).json({ template: templateView(template, tenantOf(req)) });
  } catch (e) {
    res.status(500).json({ error: 'save_template_failed', message: e.message || '保存模板失败' });
  }
});

/* ---------- 孩子端：汇总 / 详情 / 申请 / 兑换 ---------- */
r.get('/learners/:id/rewards', (req, res) => {
  const learner = learnerFor(req, req.params.id);
  if (!learner) return json(res, 403, { error: 'forbidden' });
  expireLearnerContracts(learner.id, tenantOf(req));
  evaluateAutoCheckins(learner.id);
  const rows = db.prepare(
    `SELECT c.*, l.name AS learner_name, l.grade AS learner_grade, l.avatar AS learner_avatar
       FROM reward_contracts c JOIN learners l ON l.id=c.learner_id
      WHERE c.learner_id=? AND c.archived_at=''
      ORDER BY CASE c.status WHEN 'achieved' THEN 0 WHEN 'active' THEN 1 WHEN 'fulfilled' THEN 2 ELSE 3 END,
               c.updated_at DESC LIMIT 60`,
  ).all(learner.id);
  const contracts = rows.map(mapContractForChild).filter(Boolean);
  const items = db.prepare(
    "SELECT * FROM reward_items WHERE tenant_id=? AND active=1 ORDER BY created_at DESC LIMIT 40",
  ).all(tenantOf(req)).map(itemView);
  const redemptions = db.prepare(
    "SELECT * FROM reward_redemptions WHERE learner_id=? AND tenant_id=? ORDER BY updated_at DESC LIMIT 30",
  ).all(learner.id, tenantOf(req)).map(redemptionView);
  const ledger = db.prepare(
    'SELECT * FROM reward_ledger WHERE learner_id=? ORDER BY created_at DESC LIMIT 30',
  ).all(learner.id).map((row) => ({
    id: row.id, delta: Number(row.delta) || 0, balanceAfter: Number(row.balance_after) || 0,
    reason: row.reason || '', refType: row.ref_type || '', createdAt: row.created_at,
  }));
  res.json({
    learner: learnerPayload(learner.id),
    balance: ledgerBalance(learner.id),
    contracts,
    items,
    redemptions,
    ledger,
    templates: db.prepare(
      `SELECT id,stage,title,kind,category FROM reward_templates
        WHERE active=1 AND (tenant_id='*' OR tenant_id=?) AND (stage=? OR stage='all')
        ORDER BY CASE WHEN tenant_id='*' THEN 1 ELSE 0 END, sort, title LIMIT 8`,
    ).all(tenantOf(req), stageOfLearner(learner)).map((row) => ({
      id: row.id, stage: row.stage, title: row.title, kind: row.kind, category: row.category || '',
    })),
  });
});

r.get('/learners/:id/rewards/ledger', (req, res) => {
  const learner = learnerFor(req, req.params.id);
  if (!learner) return json(res, 403, { error: 'forbidden' });
  const rows = db.prepare(
    'SELECT * FROM reward_ledger WHERE learner_id=? ORDER BY created_at DESC LIMIT 200',
  ).all(learner.id);
  res.json({
    balance: ledgerBalance(learner.id),
    items: rows.map((row) => ({
      id: row.id, delta: Number(row.delta) || 0, balanceAfter: Number(row.balance_after) || 0,
      reason: row.reason || '', refType: row.ref_type || '', createdAt: row.created_at,
    })),
  });
});

r.get('/learners/:id/rewards/:contractId', (req, res) => {
  const learner = learnerFor(req, req.params.id);
  if (!learner) return json(res, 403, { error: 'forbidden' });
  const row = contractFor(req, req.params.contractId);
  if (!row || row.learner_id !== learner.id) return json(res, 404, { error: 'not_found' });
  const fresh = contractWithLearner(row.id) || row;
  const checkins = db.prepare(
    "SELECT * FROM reward_checkins WHERE contract_id=? AND revoked_at='' ORDER BY checkin_date DESC, recorded_at DESC",
  ).all(row.id).map((item) => checkinView(item, fresh));
  const fulfillment = db.prepare(
    'SELECT * FROM reward_fulfillments WHERE contract_id=? ORDER BY fulfilled_at DESC LIMIT 1',
  ).get(row.id);
  res.json({
    contract: mapContractForChild(fresh),
    checkins,
    fulfillment: fulfillmentView(fulfillment),
    learner: learnerPayload(learner.id),
  });
});

r.post('/learners/:id/rewards/:contractId/checkins', upload.array('photos', 4), (req, res) => {
  const learner = learnerFor(req, req.params.id);
  if (!learner) return json(res, 403, { error: 'forbidden' });
  if (req.session.role !== 'learner') return json(res, 403, { error: 'learner_only' });
  const row = contractFor(req, req.params.contractId);
  if (!row || row.learner_id !== learner.id) return json(res, 404, { error: 'not_found' });
  const fresh = contractById(row.id);
  if (!fresh || fresh.status !== 'active') return json(res, 409, { error: 'not_active' });
  if (fresh.kind === 'penalty' && fresh.penalty_type !== 'repair') {
    return json(res, 409, { error: 'not_checkinable', message: '这个后果不需要打卡。' });
  }
  if (fresh.start_date && todayKey() < fresh.start_date) {
    return json(res, 409, { error: 'not_started', message: `这个约定从 ${fresh.start_date} 开始。` });
  }
  const date = todayKey();
  const existing = db.prepare('SELECT * FROM reward_checkins WHERE contract_id=? AND checkin_date=?')
    .get(row.id, date);
  if (existing) return json(res, 409, { error: 'already_checked', message: '今天已经提交过打卡了' });
  const photos = saveCheckinPhotos(req, learner.id, row.id);
  const id = uid('rch_');
  db.prepare(
    `INSERT INTO reward_checkins(
       id,tenant_id,contract_id,learner_id,checkin_date,result,status,note,photos,source,
       recorded_by_profile_id,recorded_at
     ) VALUES(?,?,?,?,?,'done','pending',?,?,'child_request','',?)`,
  ).run(id, tenantOf(req), row.id, learner.id, date, clean(req.body?.note, 500),
    JSON.stringify(photos), nowIso());
  notifyParent(fresh, 'reward', '孩子提交了打卡', `「${fresh.title}」今天完成了，请确认。`);
  res.status(201).json({ checkin: checkinView(db.prepare('SELECT * FROM reward_checkins WHERE id=?').get(id), fresh) });
});

r.post('/learners/:id/rewards/redemptions', (req, res) => {
  const learner = learnerFor(req, req.params.id);
  if (!learner) return json(res, 403, { error: 'forbidden' });
  if (req.session.role !== 'learner') return json(res, 403, { error: 'learner_only' });
  const itemId = String(req.body?.itemId || '').trim();
  const item = db.prepare('SELECT * FROM reward_items WHERE id=? AND tenant_id=? AND active=1')
    .get(itemId, tenantOf(req));
  if (!item) return json(res, 404, { error: 'not_found', message: '奖励不存在' });
  if (Number(item.stock) === 0) return json(res, 409, { error: 'out_of_stock', message: '这个奖励暂时没有库存' });
  const balance = ledgerBalance(learner.id);
  if (balance < Number(item.price_stars || 0)) {
    return json(res, 409, { error: 'insufficient_points', message: `还差 ${Number(item.price_stars) - balance} 颗星` });
  }
  const existing = db.prepare(
    "SELECT 1 FROM reward_redemptions WHERE learner_id=? AND item_id=? AND status IN ('requested','approved')",
  ).get(learner.id, item.id);
  if (existing) return json(res, 409, { error: 'already_requested', message: '这个奖励已经申请过了' });
  const id = uid('rdm_');
  const now = nowIso();
  db.prepare(
    `INSERT INTO reward_redemptions(
       id,tenant_id,learner_id,item_id,item_name,price_stars,image,status,note,requested_at,created_at,updated_at
     ) VALUES(?,?,?,?,?,?,?,'requested',?,?,?,?)`,
  ).run(id, tenantOf(req), learner.id, item.id, item.name, item.price_stars, item.image,
    clean(req.body?.note, 300), now, now, now);
  notifyParent({ learner_id: learner.id, tenant_id: tenantOf(req), id, title: item.name }, 'reward',
    '兑换申请', `孩子想用 ${item.price_stars} 颗星兑换「${item.name}」。`);
  res.status(201).json({ redemption: redemptionView(db.prepare('SELECT * FROM reward_redemptions WHERE id=?').get(id)) });
});

/* ---------- 照片 ---------- */
r.get('/rewards/photo', (req, res) => {
  const rel = String(req.query.path || '');
  const abs = photoAbsolute(rel);
  if (!abs) return json(res, 404, { error: 'not_found' });
  const learnerId = photoLearnerId(rel);
  if (learnerId !== 'items' && !canAccessLearner(req, learnerId)) {
    return json(res, 403, { error: 'forbidden' });
  }
  res.sendFile(abs);
});

/* ---------- helpers ---------- */
function itemView(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name || '',
    description: row.description || '',
    image: row.image || '',
    priceStars: Number(row.price_stars) || 0,
    stock: Number(row.stock) || 0,
    active: Boolean(row.active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function redemptionView(row) {
  if (!row) return null;
  return {
    id: row.id,
    learnerId: row.learner_id,
    itemId: row.item_id || '',
    itemName: row.item_name || '',
    priceStars: Number(row.price_stars) || 0,
    image: row.image || '',
    status: row.status,
    note: row.note || '',
    requestedAt: row.requested_at,
    reviewedAt: row.reviewed_at || '',
    fulfilledAt: row.fulfilled_at || '',
  };
}

export default r;
