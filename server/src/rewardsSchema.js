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
      category        TEXT NOT NULL DEFAULT '',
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
      created_by_profile_id TEXT NOT NULL DEFAULT '',
      source_contract_id TEXT NOT NULL DEFAULT '',
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_reward_templates_stage
      ON reward_templates(stage, kind, sort);
  `);

  seedTemplates(db);
}

function seedTemplates(db) {
  // 模板库按学段组织：同一套字段，不同年龄给不同难度、礼物和后果表达。
  // 模板是“快速填充”，不是必选项；每次启动重建全局模板，保证内容随版本更新。
  const columns = db.prepare('PRAGMA table_info(reward_templates)').all();
  if (!columns.some((column) => column.name === 'category')) {
    db.exec("ALTER TABLE reward_templates ADD COLUMN category TEXT NOT NULL DEFAULT ''");
  }
  if (!columns.some((column) => column.name === 'created_by_profile_id')) {
    db.exec("ALTER TABLE reward_templates ADD COLUMN created_by_profile_id TEXT NOT NULL DEFAULT ''");
  }
  if (!columns.some((column) => column.name === 'updated_at')) {
    db.exec("ALTER TABLE reward_templates ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
  }
  if (!columns.some((column) => column.name === 'source_contract_id')) {
    db.exec("ALTER TABLE reward_templates ADD COLUMN source_contract_id TEXT NOT NULL DEFAULT ''");
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_templates_source
      ON reward_templates(tenant_id, source_contract_id)
      WHERE source_contract_id <> '';
  `);
  db.prepare("DELETE FROM reward_templates WHERE tenant_id='*'").run();

  const rows = [
    // 学龄前
    ['tpl_prek_tidy', 'pre_k', 'reward', '生活自理', '收好玩具', '每天玩完把玩具送回自己的位置。', 'consecutive', 5, 'daily', 'manual', 1, '一张小贴纸', '', '', 10],
    ['tpl_prek_dress', 'pre_k', 'reward', '生活自理', '自己穿衣服', '早上自己穿好衣服和鞋子。', 'consecutive', 7, 'daily', 'manual', 1, '一个小玩具', '', '', 20],
    ['tpl_prek_brush', 'pre_k', 'reward', '健康作息', '早晚刷牙', '早晚各刷一次牙，家长检查。', 'consecutive', 7, 'daily', 'manual', 1, '一本绘本', '', '', 30],
    ['tpl_prek_sleep', 'pre_k', 'reward', '健康作息', '按时睡觉', '晚上按约定时间上床，不拖延。', 'consecutive', 7, 'daily', 'manual', 1, '睡前多讲一个故事', '', '', 40],
    ['tpl_prek_read', 'pre_k', 'reward', '阅读', '亲子阅读 10 分钟', '每天和爸爸妈妈一起读 10 分钟绘本。', 'consecutive', 7, 'daily', 'reading', 1, '周末去书店', '', '', 50],
    ['tpl_prek_outdoor', 'pre_k', 'reward', '运动', '户外活动 30 分钟', '每天到户外跑跳、玩耍 30 分钟。', 'consecutive', 5, 'daily', 'manual', 1, '周末去公园', '', '', 60],
    ['tpl_prek_manners', 'pre_k', 'reward', '品格', '有礼貌、会分享', '每天主动说谢谢，愿意和同伴分享。', 'consecutive', 5, 'daily', 'manual', 1, '一张小贴纸', '', '', 70],
    ['tpl_prek_tidy_repair', 'pre_k', 'penalty', '责任修复', '玩具回家计划', '连续 3 天把玩具送回原位。', 'consecutive', 3, 'daily', 'manual', 0, '', 'repair', '玩具还没回家，今天先一起送它回家；连续 3 天做到就恢复。', 80],
    ['tpl_prek_brush_repair', 'pre_k', 'penalty', '责任修复', '刷牙补做计划', '连续 2 天认真刷牙。', 'consecutive', 2, 'daily', 'manual', 0, '', 'repair', '今天没有好好刷牙，接下来 2 天一起认真刷，做到就恢复。', 90],
    ['tpl_prek_screen_pause', 'pre_k', 'penalty', '特权调整', '动画片暂停 1 天', '暂停一次动画片时间。', 'total', 1, 'once', 'manual', 0, '', 'privilege', '今天没有按约定收好玩具，动画片暂停 1 天；明天收好就恢复。', 100],

    // 小学低年级
    ['tpl_low_bag', 'primary_low', 'reward', '生活自理', '自己整理书包', '每天睡前自己整理书包，家长检查。', 'consecutive', 5, 'daily', 'manual', 1, '挑一个小礼物', '', '', 110],
    ['tpl_low_wake', 'primary_low', 'reward', '健康作息', '按时起床', '早上按约定时间起床，不赖床。', 'consecutive', 7, 'daily', 'manual', 1, '周末多玩 30 分钟', '', '', 120],
    ['tpl_low_read', 'primary_low', 'reward', '阅读', '每天晨读 10 分钟', '每天固定时间读 10 分钟。', 'consecutive', 7, 'daily', 'reading', 1, '周末去书店', '', '', 130],
    ['tpl_low_practice', 'primary_low', 'reward', '学习', '每天口算练习', '每天完成一组口算或练习。', 'consecutive', 5, 'daily', 'practice', 1, '一次公园野餐', '', '', 140],
    ['tpl_low_homework', 'primary_low', 'reward', '学习', '连续 5 天完成作业', '当天作业在约定时间前完成。', 'consecutive', 5, 'daily', 'homework', 1, '一次电影之夜', '', '', 150],
    ['tpl_low_sport', 'primary_low', 'reward', '运动', '每天跳绳 100 下', '每天完成跳绳或户外运动。', 'consecutive', 5, 'daily', 'manual', 1, '一套拼装玩具', '', '', 160],
    ['tpl_low_desk', 'primary_low', 'reward', '生活自理', '收拾书桌', '每天写完作业后把书桌收拾干净。', 'consecutive', 5, 'daily', 'manual', 1, '一本喜欢的书', '', '', 170],
    ['tpl_low_desk_repair', 'primary_low', 'penalty', '责任修复', '书桌整理计划', '连续 3 天整理书桌。', 'consecutive', 3, 'daily', 'manual', 0, '', 'repair', '这周有 2 次没有收书桌，连续整理 3 天就恢复。', 180],
    ['tpl_low_homework_repair', 'primary_low', 'penalty', '责任修复', '作业补做计划', '连续 3 天按时完成作业。', 'consecutive', 3, 'daily', 'manual', 0, '', 'repair', '作业没有按约定完成，接下来 3 天按时完成就恢复。', 190],
    ['tpl_low_screen_pause', 'primary_low', 'penalty', '特权调整', '周末动画片暂停 1 次', '暂停一次周末动画片。', 'total', 1, 'once', 'manual', 0, '', 'privilege', '这周有 2 次没有收玩具，周末动画片暂停 1 次；收好 3 天就恢复。', 200],

    // 小学中高年级
    ['tpl_high_morning', 'primary_high', 'reward', '阅读', '7 天晨读挑战', '每天晨读 15 分钟。', 'consecutive', 7, 'daily', 'reading', 1, '一次周末活动', '', '', 210],
    ['tpl_high_read', 'primary_high', 'reward', '阅读', '每天阅读 30 分钟', '每天自主阅读 30 分钟。', 'consecutive', 7, 'daily', 'reading', 1, '一本想买的书', '', '', 220],
    ['tpl_high_homework', 'primary_high', 'reward', '学习', '连续 5 天完成作业', '当天作业在约定时间前完成。', 'consecutive', 5, 'daily', 'homework', 1, '一次电影之夜', '', '', 230],
    ['tpl_high_mistakes', 'primary_high', 'reward', '学习', '错题整理 5 天', '每天整理当天错题。', 'consecutive', 5, 'daily', 'manual', 1, '一次户外活动', '', '', 240],
    ['tpl_high_english', 'primary_high', 'reward', '学习', '英语听读 7 天', '每天完成英语听读 15 分钟。', 'consecutive', 7, 'daily', 'manual', 1, '一套运动装备', '', '', 250],
    ['tpl_high_sport', 'primary_high', 'reward', '运动', '运动 30 分钟', '每天运动 30 分钟。', 'consecutive', 5, 'daily', 'manual', 1, '周末去打球', '', '', 260],
    ['tpl_high_room', 'primary_high', 'reward', '生活自理', '自己整理房间', '每天整理床铺和书桌。', 'consecutive', 5, 'daily', 'manual', 1, '一次自主布置房间', '', '', 270],
    ['tpl_high_homework_repair', 'primary_high', 'penalty', '责任修复', '作业补做计划', '连续 3 天按时完成作业。', 'consecutive', 3, 'daily', 'manual', 0, '', 'repair', '本周 3 次未按时完成作业，完成 3 天按时作业后恢复。', 280],
    ['tpl_high_desk_repair', 'primary_high', 'penalty', '责任修复', '书桌整理计划', '连续 3 天整理书桌。', 'consecutive', 3, 'daily', 'manual', 0, '', 'repair', '本周 3 次未整理书桌，完成 3 天整理后恢复。', 290],
    ['tpl_high_game_pause', 'primary_high', 'penalty', '特权调整', '周末游戏暂停 1 天', '暂停周末游戏 1 天。', 'total', 1, 'once', 'manual', 0, '', 'privilege', '本周 3 次未整理书包，周末游戏暂停 1 天；完成 3 天整理后恢复。', 300],

    // 初中
    ['tpl_junior_ontime', 'junior', 'reward', '健康作息', '连续 7 天 7:30 前到校', '早上 7:30 前到校，不迟到。', 'consecutive', 7, 'daily', 'manual', 1, '周末领取约定奖励', '', '', 310],
    ['tpl_junior_read', 'junior', 'reward', '阅读', '每日阅读 30 分钟', '每天自主阅读 30 分钟。', 'consecutive', 7, 'daily', 'reading', 1, '一本想买的书', '', '', 320],
    ['tpl_junior_homework', 'junior', 'reward', '学习', '连续 5 天完成作业', '当天作业在约定时间前完成。', 'consecutive', 5, 'daily', 'homework', 1, '一次周末外出', '', '', 330],
    ['tpl_junior_mistakes', 'junior', 'reward', '学习', '错题复盘 5 天', '每天整理错题并写一句原因。', 'consecutive', 5, 'daily', 'practice', 1, '一套学习用品', '', '', 340],
    ['tpl_junior_sport', 'junior', 'reward', '运动', '运动 30 分钟', '每天运动 30 分钟。', 'consecutive', 7, 'daily', 'manual', 1, '一次运动装备', '', '', 350],
    ['tpl_junior_sleep', 'junior', 'reward', '健康作息', '23:00 前睡觉', '按约定时间上床睡觉。', 'consecutive', 7, 'daily', 'manual', 1, '周末自由安排', '', '', 360],
    ['tpl_junior_screen', 'junior', 'reward', '屏幕管理', '手机/屏幕管理 5 天', '完成学习任务后再使用娱乐屏幕。', 'consecutive', 5, 'daily', 'manual', 1, '一次电影/展览', '', '', 370],
    ['tpl_junior_homework_repair', 'junior', 'penalty', '责任修复', '作业补做计划', '连续 3 天按时完成作业。', 'consecutive', 3, 'daily', 'manual', 0, '', 'repair', '约定后果：本周 3 次未按时完成作业；完成 3 天按时作业后恢复。', 380],
    ['tpl_junior_game_pause', 'junior', 'penalty', '特权调整', '暂停游戏 1 天', '暂停周末游戏 1 天。', 'total', 1, 'once', 'manual', 0, '', 'privilege', '约定后果：本周 3 次未整理书包，周末游戏暂停 1 天；完成 3 天整理后恢复。', 390],
    ['tpl_junior_points', 'junior', 'penalty', '星星调整', '扣 1 颗星星', '按约定扣减 1 颗星星。', 'total', 1, 'once', 'manual', 0, '', 'points', '这次没有按约定完成，扣 1 颗星星；下次做到可以继续攒。', 400],

    // 高中
    ['tpl_senior_ontime', 'senior', 'reward', '健康作息', '连续 7 天按时到校', '早上按约定时间到校。', 'consecutive', 7, 'daily', 'manual', 1, '周末自由安排', '', '', 410],
    ['tpl_senior_review', 'senior', 'reward', '学习', '每日复盘 10 分钟', '每天睡前用 10 分钟整理当天学习。', 'consecutive', 7, 'daily', 'manual', 1, '一次自主安排', '', '', 420],
    ['tpl_senior_mistakes', 'senior', 'reward', '学习', '错题整理 5 天', '每天整理当天错题。', 'consecutive', 5, 'daily', 'manual', 1, '一套学习用品', '', '', 430],
    ['tpl_senior_read', 'senior', 'reward', '阅读', '每日阅读 30 分钟', '每天自主阅读 30 分钟。', 'consecutive', 7, 'daily', 'reading', 1, '一本想买的书', '', '', 440],
    ['tpl_senior_sport', 'senior', 'reward', '运动', '运动 30 分钟', '每天运动 30 分钟。', 'consecutive', 5, 'daily', 'manual', 1, '一次运动装备', '', '', 450],
    ['tpl_senior_sleep', 'senior', 'reward', '健康作息', '23:30 前睡觉', '按约定时间上床睡觉。', 'consecutive', 7, 'daily', 'manual', 1, '周末自由安排', '', '', 460],
    ['tpl_senior_plan', 'senior', 'reward', '学习', '每周复盘计划', '每周完成一次学习复盘和下周计划。', 'total', 4, 'weekly', 'manual', 1, '一次展览/音乐会', '', '', 470],
    ['tpl_senior_repair', 'senior', 'penalty', '责任修复', '补做责任 3 天', '连续 3 天完成约定的补做事项。', 'consecutive', 3, 'daily', 'manual', 0, '', 'repair', '约定后果：本周 3 次未整理书包；完成 3 天整理后恢复。', 480],
    ['tpl_senior_privilege', 'senior', 'penalty', '特权调整', '暂停周末特权 1 天', '暂停一次周末娱乐安排。', 'total', 1, 'once', 'manual', 0, '', 'privilege', '约定后果：本周 3 次未按约定完成；暂停一次周末娱乐安排，完成约定后恢复。', 490],
    ['tpl_senior_points', 'senior', 'penalty', '星星调整', '扣 1 颗星星', '按约定扣减 1 颗星星。', 'total', 1, 'once', 'manual', 0, '', 'points', '这次没有按约定完成，扣 1 颗星星；下次做到可以继续攒。', 500],
  ];

  const insert = db.prepare(
    `INSERT INTO reward_templates(
       id,tenant_id,stage,kind,category,title,description,goal_mode,target_count,checkin_frequency,
       auto_source,points_per_checkin,reward_name,penalty_type,child_message,sort,active,created_at
     ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`,
  );
  const now = new Date().toISOString();
  for (const row of rows) {
    insert.run(row[0], '*', ...row.slice(1), now);
  }
}
