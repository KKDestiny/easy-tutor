/**
 * 家庭活动：户外活动、旅游、学校活动等家长或孩子参与的活动记录。
 * 结构：活动 activities → 每天记录 activity_days → 行程条目 activity_items；
 * 文字记录与感想 activity_logs；照片视频 activity_media；AI 生成视频 activity_videos。
 */
export function ensureActivitySchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activities (
      id           TEXT PRIMARY KEY,
      tenant_id    TEXT NOT NULL DEFAULT 'default',
      title        TEXT NOT NULL,
      type         TEXT NOT NULL DEFAULT 'travel',   -- travel 旅游 / outdoor 户外 / school 学校活动 / other 其他
      status       TEXT NOT NULL DEFAULT 'planning', -- planning 规划中 / ongoing 进行中 / done 已完成
      location     TEXT NOT NULL DEFAULT '',
      start_date   TEXT NOT NULL DEFAULT '',         -- YYYY-MM-DD
      end_date     TEXT NOT NULL DEFAULT '',
      description  TEXT NOT NULL DEFAULT '',
      cover        TEXT NOT NULL DEFAULT '',         -- activity_media.id 或 ''
      participants TEXT NOT NULL DEFAULT '[]',       -- JSON: [{ kind: 'learner'|'parent', id, name }]
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activities_tenant
      ON activities(tenant_id, start_date);

    CREATE TABLE IF NOT EXISTS activity_days (
      id         TEXT PRIMARY KEY,
      tenant_id  TEXT NOT NULL DEFAULT 'default',
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      day_index  INTEGER NOT NULL DEFAULT 1,
      date       TEXT NOT NULL DEFAULT '',            -- YYYY-MM-DD，可空（规划期未定）
      title      TEXT NOT NULL DEFAULT '',
      weather    TEXT NOT NULL DEFAULT '',
      location   TEXT NOT NULL DEFAULT '',
      notes      TEXT NOT NULL DEFAULT '',            -- 当天文字记录
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_days_activity
      ON activity_days(activity_id, day_index);

    CREATE TABLE IF NOT EXISTS activity_items (
      id           TEXT PRIMARY KEY,
      tenant_id    TEXT NOT NULL DEFAULT 'default',
      activity_id  TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      day_id       TEXT NOT NULL DEFAULT '',          -- 软引用 activity_days.id，'' 表示不属于某一天
      category     TEXT NOT NULL DEFAULT 'spot',     -- transport 交通 / hotel 住宿 / spot 景点·活动 / meal 餐饮 / free 自由安排 / other 其他
      title        TEXT NOT NULL,
      vehicle_no   TEXT NOT NULL DEFAULT '',         -- 车次 / 航班号
      depart_place TEXT NOT NULL DEFAULT '',
      arrive_place TEXT NOT NULL DEFAULT '',
      depart_time  TEXT NOT NULL DEFAULT '',         -- HH:mm 或完整时间
      arrive_time  TEXT NOT NULL DEFAULT '',
      seat         TEXT NOT NULL DEFAULT '',         -- 座位 / 舱位 / 登机口
      booking_no   TEXT NOT NULL DEFAULT '',         -- 预订号 / 确认码
      place        TEXT NOT NULL DEFAULT '',         -- 地点（住宿/景点/餐厅）
      start_time   TEXT NOT NULL DEFAULT '',
      end_time     TEXT NOT NULL DEFAULT '',
      notes        TEXT NOT NULL DEFAULT '',
      done         INTEGER NOT NULL DEFAULT 0,
      sort         INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_items_activity
      ON activity_items(activity_id, sort);

    CREATE TABLE IF NOT EXISTS activity_logs (
      id          TEXT PRIMARY KEY,
      tenant_id   TEXT NOT NULL DEFAULT 'default',
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      day_id      TEXT NOT NULL DEFAULT '',          -- 软引用 activity_days.id，'' 表示不属于某一天
      author_kind TEXT NOT NULL DEFAULT 'parent',    -- parent / learner
      author_id   TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '',
      kind        TEXT NOT NULL DEFAULT 'log',       -- log 记录 / reflection 感想
      mood        TEXT NOT NULL DEFAULT '',          -- 😊😍😂😐😴 等
      text        TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_logs_activity
      ON activity_logs(activity_id, created_at);

    CREATE TABLE IF NOT EXISTS activity_media (
      id          TEXT PRIMARY KEY,
      tenant_id   TEXT NOT NULL DEFAULT 'default',
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      day_id      TEXT NOT NULL DEFAULT '',          -- 软引用 activity_days.id，'' 表示不属于某一天
      kind        TEXT NOT NULL DEFAULT 'photo',     -- photo / video
      file_path   TEXT NOT NULL,
      file_size   INTEGER NOT NULL DEFAULT 0,
      mime        TEXT NOT NULL DEFAULT '',
      caption     TEXT NOT NULL DEFAULT '',
      sort        INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_media_activity
      ON activity_media(activity_id, sort);

    CREATE TABLE IF NOT EXISTS activity_videos (
      id          TEXT PRIMARY KEY,
      tenant_id   TEXT NOT NULL DEFAULT 'default',
      activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      title       TEXT NOT NULL DEFAULT '',
      style       TEXT NOT NULL DEFAULT 'warm',      -- warm 温馨 / lively 活泼 / simple 简洁
      spec        TEXT NOT NULL DEFAULT '[]',        -- JSON: { photoIds: [...] }
      caption     TEXT NOT NULL DEFAULT '',          -- 生成视频时用的文案（字幕开头）
      status      TEXT NOT NULL DEFAULT 'queued',    -- queued / running / done / failed
      message     TEXT NOT NULL DEFAULT '',
      file_path   TEXT NOT NULL DEFAULT '',
      file_size   INTEGER NOT NULL DEFAULT 0,
      photo_count INTEGER NOT NULL DEFAULT 0,
      duration    REAL NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_videos_activity
      ON activity_videos(activity_id, created_at);
  `);

  // 支持单独上传活动封面（不必来自相册照片）。
  const cols = db.prepare('PRAGMA table_info(activities)').all();
  if (!cols.some((c) => c.name === 'cover_path')) {
    db.exec("ALTER TABLE activities ADD COLUMN cover_path TEXT NOT NULL DEFAULT ''");
  }
}
