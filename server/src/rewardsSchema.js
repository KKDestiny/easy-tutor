/**
 * 家庭奖励与惩罚：约定、打卡、星星流水、发放记录、奖励商店、兑换申请、模板。
 * 奖励和惩罚共用 reward_contracts，用 kind 区分；打卡与流水单独记录，避免状态混在一起。
 */
export function ensureRewardsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reward_contracts (
      id                     TEXT PRIMARY KEY,
      tenant_id              TEXT NOT NULL DEFAULT 'default',
      learner_id             TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      kind                   TEXT NOT NULL DEFAULT 'reward',
      title                  TEXT NOT NULL,
      description            TEXT NOT NULL DEFAULT '',
      goal_mode              TEXT NOT NULL DEFAULT 'consecutive',
      target_count           INTEGER NOT NULL DEFAULT 1,
      checkin_frequency      TEXT NOT NULL DEFAULT 'daily',
      weekly_target          INTEGER NOT NULL DEFAULT 0,
      start_date             TEXT NOT NULL,
      end_date               TEXT NOT NULL DEFAULT '',
      status                 TEXT NOT NULL DEFAULT 'active',
      auto_source            TEXT NOT NULL DEFAULT 'manual',
      points_per_checkin     INTEGER NOT NULL DEFAULT 1,
      bonus_points           INTEGER NOT NULL DEFAULT 0,
      reward_name            TEXT NOT NULL DEFAULT '',
      reward_image           TEXT NOT NULL DEFAULT '',
      reward_price_cents     INTEGER NOT NULL DEFAULT 0,
      reward_price_visible   INTEGER NOT NULL DEFAULT 0,
      reward_note            TEXT NOT NULL DEFAULT '',
      penalty_type           TEXT NOT NULL DEFAULT '',
      penalty_amount         INTEGER NOT NULL DEFAULT 0,
      penalty_privilege      TEXT NOT NULL DEFAULT '',
      penalty_duration_days  INTEGER NOT NULL DEFAULT 0,
      penalty_reason         TEXT NOT NULL DEFAULT '',
      child_message          TEXT NOT NULL DEFAULT '',
      evidence_photos        TEXT NOT NULL DEFAULT '[]',
      source_template_id     TEXT NOT NULL DEFAULT '',
      created_by_profile_id  TEXT NOT NULL DEFAULT '',
      achieved_at            TEXT NOT NULL DEFAULT '',
      fulfilled_at           TEXT NOT NULL DEFAULT '',
      ended_at               TEXT NOT NULL DEFAULT '',
      archived_at            TEXT NOT NULL DEFAULT '',
      created_at             TEXT NOT NULL,
      updated_at             TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reward_contracts_learner
      ON reward_contracts(tenant_id, learner_id, kind, status, updated_at);
    CREATE INDEX IF NOT EXISTS idx_reward_contracts_status
      ON reward_contracts(tenant_id, status, updated_at);

    CREATE TABLE IF NOT EXISTS reward_checkins (
      id                    TEXT PRIMARY KEY,
      tenant_id             TEXT NOT NULL DEFAULT 'default',
      contract_id           TEXT NOT NULL REFERENCES reward_contracts(id) ON DELETE CASCADE,
      learner_id            TEXT NOT NULL,
      checkin_date          TEXT NOT NULL,
      result                TEXT NOT NULL DEFAULT 'done',
      status                TEXT NOT NULL DEFAULT 'approved',
      note                  TEXT NOT NULL DEFAULT '',
      photos                TEXT NOT NULL DEFAULT '[]',
      source                TEXT NOT NULL DEFAULT 'parent',
      recorded_by_profile_id TEXT NOT NULL DEFAULT '',
      recorded_at           TEXT NOT NULL,
      reviewed_by_profile_id TEXT NOT NULL DEFAULT '',
      reviewed_at           TEXT NOT NULL DEFAULT '',
      review_note           TEXT NOT NULL DEFAULT '',
      revoked_at            TEXT NOT NULL DEFAULT '',
      UNIQUE(contract_id, checkin_date)
    );
    CREATE INDEX IF NOT EXISTS idx_reward_checkins_contract
      ON reward_checkins(contract_id, checkin_date);
    CREATE INDEX IF NOT EXISTS idx_reward_checkins_learner
      ON reward_checkins(tenant_id, learner_id, checkin_date);

    CREATE TABLE IF NOT EXISTS reward_ledger (
      id                    TEXT PRIMARY KEY,
      tenant_id             TEXT NOT NULL DEFAULT 'default',
      learner_id            TEXT NOT NULL,
      contract_id           TEXT NOT NULL DEFAULT '',
      checkin_id            TEXT NOT NULL DEFAULT '',
      delta                 INTEGER NOT NULL,
      balance_after         INTEGER NOT NULL,
      reason                TEXT NOT NULL,
      ref_type              TEXT NOT NULL DEFAULT '',
      ref_id                TEXT NOT NULL DEFAULT '',
      created_by_profile_id TEXT NOT NULL DEFAULT '',
      created_at            TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reward_ledger_learner
      ON reward_ledger(tenant_id, learner_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_reward_ledger_ref
      ON reward_ledger(ref_type, ref_id);

    CREATE TABLE IF NOT EXISTS reward_fulfillments (
      id                    TEXT PRIMARY KEY,
      tenant_id             TEXT NOT NULL DEFAULT 'default',
      contract_id           TEXT NOT NULL REFERENCES reward_contracts(id) ON DELETE CASCADE,
      learner_id            TEXT NOT NULL,
      status                TEXT NOT NULL DEFAULT 'fulfilled',
      fulfilled_at          TEXT NOT NULL,
      note                  TEXT NOT NULL DEFAULT '',
      photos                TEXT NOT NULL DEFAULT '[]',
      fulfilled_by_profile_id TEXT NOT NULL DEFAULT '',
      created_at            TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reward_fulfillments_learner
      ON reward_fulfillments(tenant_id, learner_id, fulfilled_at);

    CREATE TABLE IF NOT EXISTS reward_items (
      id          TEXT PRIMARY KEY,
      tenant_id   TEXT NOT NULL DEFAULT 'default',
      name        TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      image       TEXT NOT NULL DEFAULT '',
      price_stars INTEGER NOT NULL DEFAULT 0,
      stock       INTEGER NOT NULL DEFAULT -1,
      active      INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reward_items_tenant
      ON reward_items(tenant_id, active, created_at);

    CREATE TABLE IF NOT EXISTS reward_redemptions (
      id                    TEXT PRIMARY KEY,
      tenant_id             TEXT NOT NULL DEFAULT 'default',
      learner_id            TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      item_id               TEXT NOT NULL DEFAULT '',
      item_name             TEXT NOT NULL DEFAULT '',
      price_stars           INTEGER NOT NULL DEFAULT 0,
      image                 TEXT NOT NULL DEFAULT '',
      status                TEXT NOT NULL DEFAULT 'requested',
      note                  TEXT NOT NULL DEFAULT '',
      requested_at          TEXT NOT NULL,
      reviewed_at           TEXT NOT NULL DEFAULT '',
      reviewed_by_profile_id TEXT NOT NULL DEFAULT '',
      fulfilled_at          TEXT NOT NULL DEFAULT '',
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reward_redemptions_learner
      ON reward_redemptions(tenant_id, learner_id, status, updated_at);

    CREATE TABLE IF NOT EXISTS reward_templates (
      id              TEXT PRIMARY KEY,
      tenant_id       TEXT NOT NULL DEFAULT '*',
      stage           TEXT NOT NULL DEFAULT 'all',
      kind            TEXT NOT NULL DEFAULT 'reward',
      title           TEXT NOT NULL,
      description     TEXT NOT NULL DEFAULT '',
      goal_mode       TEXT NOT NULL DEFAULT 'consecutive',
      target_count    INTEGER NOT NULL DEFAULT 7,
      checkin_frequency TEXT NOT NULL DEFAULT 'daily',
      auto_source     TEXT NOT NULL DEFAULT 'manual',
      points_per_checkin INTEGER NOT NULL DEFAULT 1,
      reward_name     TEXT NOT NULL DEFAULT '',
      penalty_type    TEXT NOT NULL DEFAULT '',
      child_message   TEXT NOT NULL DEFAULT '',
      sort            INTEGER NOT NULL DEFAULT 0,
      active          INTEGER NOT NULL DEFAULT 1,
      created_at      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reward_templates_stage
      ON reward_templates(stage, kind, sort);
  `);

  seedTemplates(db);
}

function seedTemplates(db) {
  const now = new Date().toISOString();
  const rows = [
    ['rwd_tpl_prek_tidy', 'pre_k', 'reward', '收好玩具', '每天玩完把玩具送回自己的位置。', 'consecutive', 5, 'daily', 'manual', 1, '一张小贴纸', '', '收好玩具，集满 5 颗星，换小贴纸。', 10],
    ['rwd_tpl_prek_tidy_repair', 'pre_k', 'penalty', '玩具回家计划', '连续 3 天把玩具送回原位。', 'consecutive', 3, 'daily', 'manual', 0, '', 'repair', '玩具还没回家，今天先一起送它回家；连续 3 天做到就恢复。', 11],
    ['rwd_tpl_primary_low_tidy', 'primary_low', 'reward', '自己整理书包', '每天睡前自己整理书包，家长检查。', 'consecutive', 5, 'daily', 'manual', 1, '挑一个小礼物', '', '连续 5 天自己整理书包，就能挑一个礼物。', 20],
    ['rwd_tpl_primary_low_read', 'primary_low', 'reward', '每天阅读 15 分钟', '每天固定时间读 15 分钟，家长记录。', 'consecutive', 7, 'daily', 'reading', 1, '周末去书店', '', '连续 7 天阅读 15 分钟，周末去书店挑一本书。', 21],
    ['rwd_tpl_primary_high_read', 'primary_high', 'reward', '7 天晨读挑战', '每天晨读 15 分钟。', 'consecutive', 7, 'daily', 'reading', 1, '一次周末活动', '', '7 天晨读挑战：每天读 15 分钟，达成后领取约定奖励。', 30],
    ['rwd_tpl_primary_high_homework', 'primary_high', 'reward', '连续 5 天完成作业', '当天作业在约定时间前完成。', 'consecutive', 5, 'daily', 'homework', 1, '一次电影之夜', '', '连续 5 天完成作业，周末一起看电影。', 31],
    ['rwd_tpl_junior_ontime', 'junior', 'reward', '连续 7 天 7:30 前到校', '早上 7:30 前到校，不迟到。', 'consecutive', 7, 'daily', 'manual', 1, '周末领取约定奖励', '', '本周目标：连续 7 天 7:30 前到校；达成后周末领取奖励。', 40],
    ['rwd_tpl_junior_read', 'junior', 'reward', '每日阅读 30 分钟', '每天自主阅读 30 分钟。', 'consecutive', 7, 'daily', 'reading', 1, '一本想买的书', '', '连续 7 天阅读 30 分钟，领取约定奖励。', 41],
    ['rwd_tpl_senior_ontime', 'senior', 'reward', '连续 7 天按时到校', '早上按约定时间到校。', 'consecutive', 7, 'daily', 'manual', 1, '周末自由安排', '', '约定：连续 7 天按时到校；达成后发放奖励。', 50],
    ['rwd_tpl_senior_review', 'senior', 'reward', '每日复盘 10 分钟', '每天睡前用 10 分钟整理当天学习。', 'consecutive', 7, 'daily', 'manual', 1, '一次自主安排', '', '连续 7 天完成每日复盘；达成后发放奖励。', 51],
  ];
  const insert = db.prepare(
    `INSERT OR IGNORE INTO reward_templates(
       id,tenant_id,stage,kind,title,description,goal_mode,target_count,checkin_frequency,
       auto_source,points_per_checkin,reward_name,penalty_type,child_message,sort,active,created_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`,
  );
  for (const row of rows) {
    insert.run(row[0], '*', ...row.slice(1), now);
  }
}
