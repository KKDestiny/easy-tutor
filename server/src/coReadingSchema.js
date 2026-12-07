/**
 * 家庭共读：家长档案、共读房间、参与家长与共享笔记。
 * parent_profiles 由系统设置里的「家长管理员」维护，共读时从中选择一位或多位家长。
 */
export function ensureCoReadingSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS parent_profiles (
      id         TEXT PRIMARY KEY,
      tenant_id  TEXT NOT NULL DEFAULT 'default',
      name       TEXT NOT NULL,
      avatar     TEXT NOT NULL DEFAULT '',
      color      TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_parent_profiles_tenant
      ON parent_profiles(tenant_id, created_at);

    CREATE TABLE IF NOT EXISTS reading_co_reads (
      id                    TEXT PRIMARY KEY,
      tenant_id             TEXT NOT NULL DEFAULT 'default',
      learner_id            TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      book_id               TEXT NOT NULL REFERENCES reading_library(id) ON DELETE CASCADE,
      title                 TEXT NOT NULL DEFAULT '',
      start_date            TEXT NOT NULL DEFAULT '',
      end_date              TEXT NOT NULL DEFAULT '',
      created_by_profile_id TEXT NOT NULL DEFAULT '',
      status                TEXT NOT NULL DEFAULT 'active',
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL,
      UNIQUE(learner_id, book_id)
    );
    CREATE INDEX IF NOT EXISTS idx_co_reads_tenant
      ON reading_co_reads(tenant_id, status, updated_at);

    CREATE TABLE IF NOT EXISTS reading_co_read_parents (
      co_read_id        TEXT NOT NULL REFERENCES reading_co_reads(id) ON DELETE CASCADE,
      parent_profile_id TEXT NOT NULL REFERENCES parent_profiles(id) ON DELETE CASCADE,
      created_at        TEXT NOT NULL,
      PRIMARY KEY(co_read_id, parent_profile_id)
    );
    CREATE INDEX IF NOT EXISTS idx_co_read_parents_profile
      ON reading_co_read_parents(parent_profile_id, co_read_id);

    CREATE TABLE IF NOT EXISTS reading_co_read_learners (
      co_read_id  TEXT NOT NULL REFERENCES reading_co_reads(id) ON DELETE CASCADE,
      learner_id  TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
      created_at  TEXT NOT NULL,
      PRIMARY KEY(co_read_id, learner_id)
    );
    CREATE INDEX IF NOT EXISTS idx_co_read_learners_learner
      ON reading_co_read_learners(learner_id, co_read_id);

    CREATE TABLE IF NOT EXISTS reading_co_read_books (
      co_read_id  TEXT NOT NULL REFERENCES reading_co_reads(id) ON DELETE CASCADE,
      book_id     TEXT NOT NULL REFERENCES reading_library(id) ON DELETE CASCADE,
      created_at  TEXT NOT NULL,
      PRIMARY KEY(co_read_id, book_id)
    );
    CREATE INDEX IF NOT EXISTS idx_co_read_books_book
      ON reading_co_read_books(book_id, co_read_id);

    CREATE TABLE IF NOT EXISTS reading_co_read_notes (
      id                TEXT PRIMARY KEY,
      co_read_id        TEXT NOT NULL REFERENCES reading_co_reads(id) ON DELETE CASCADE,
      tenant_id         TEXT NOT NULL DEFAULT 'default',
      learner_id        TEXT NOT NULL,
      book_id           TEXT NOT NULL,
      chapter_index     INTEGER NOT NULL DEFAULT 0,
      chapter_title     TEXT NOT NULL DEFAULT '',
      start_offset      INTEGER NOT NULL DEFAULT 0,
      end_offset        INTEGER NOT NULL DEFAULT 0,
      quote             TEXT NOT NULL DEFAULT '',
      note              TEXT NOT NULL DEFAULT '',
      thought           TEXT NOT NULL DEFAULT '',
      color             TEXT NOT NULL DEFAULT 'blue',
      author_kind       TEXT NOT NULL DEFAULT 'parent',
      parent_profile_id TEXT NOT NULL DEFAULT '',
      author_name       TEXT NOT NULL DEFAULT '',
      author_avatar     TEXT NOT NULL DEFAULT '',
      page_index        INTEGER NOT NULL DEFAULT 0,
      scroll_ratio      REAL NOT NULL DEFAULT 0,
      created_at        TEXT NOT NULL,
      updated_at        TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_co_read_notes_room
      ON reading_co_read_notes(co_read_id, chapter_index, start_offset, created_at);
    CREATE INDEX IF NOT EXISTS idx_co_read_notes_author
      ON reading_co_read_notes(co_read_id, parent_profile_id, created_at);
  `);

  // 家长档案与管理员账号关联：账号是登录主体，档案只负责共读署名。
  const columns = db.prepare('PRAGMA table_info(parent_profiles)').all();
  if (!columns.some((column) => column.name === 'admin_user_id')) {
    db.exec("ALTER TABLE parent_profiles ADD COLUMN admin_user_id TEXT NOT NULL DEFAULT ''");
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_parent_profiles_admin
      ON parent_profiles(admin_user_id) WHERE admin_user_id <> '';
  `);

  // 共读频道补充标题和起止日期；旧频道用创建日期作为开始日期。
  const roomColumns = db.prepare('PRAGMA table_info(reading_co_reads)').all();
  if (!roomColumns.some((column) => column.name === 'title')) {
    db.exec("ALTER TABLE reading_co_reads ADD COLUMN title TEXT NOT NULL DEFAULT ''");
  }
  if (!roomColumns.some((column) => column.name === 'start_date')) {
    db.exec("ALTER TABLE reading_co_reads ADD COLUMN start_date TEXT NOT NULL DEFAULT ''");
  }
  if (!roomColumns.some((column) => column.name === 'end_date')) {
    db.exec("ALTER TABLE reading_co_reads ADD COLUMN end_date TEXT NOT NULL DEFAULT ''");
  }
  db.exec(`
    UPDATE reading_co_reads
       SET start_date = substr(created_at, 1, 10)
     WHERE start_date = '';
  `);

  // 旧房间只有一个创建者，首次升级时为没有任何参与记录的旧房间补一位家长；
  // 不覆盖之后家长主动调整过的参与名单。
  db.exec(`
    INSERT OR IGNORE INTO reading_co_read_parents(co_read_id, parent_profile_id, created_at)
    SELECT r.id, r.created_by_profile_id, COALESCE(r.updated_at, r.created_at)
      FROM reading_co_reads r
      JOIN parent_profiles p ON p.id = r.created_by_profile_id
     WHERE r.created_by_profile_id <> ''
       AND NOT EXISTS (
         SELECT 1 FROM reading_co_read_parents cp WHERE cp.co_read_id = r.id
       );
  `);

  // 旧房间只有一个孩子；升级时把原孩子写入参与名单。
  db.exec(`
    INSERT OR IGNORE INTO reading_co_read_learners(co_read_id, learner_id, created_at)
    SELECT r.id, r.learner_id, COALESCE(r.updated_at, r.created_at)
      FROM reading_co_reads r
      JOIN learners l ON l.id = r.learner_id;
  `);

  // 旧房间只有一本书；升级时把原书写入书籍清单。
  db.exec(`
    INSERT OR IGNORE INTO reading_co_read_books(co_read_id, book_id, created_at)
    SELECT r.id, r.book_id, COALESCE(r.updated_at, r.created_at)
      FROM reading_co_reads r
      JOIN reading_library b ON b.id = r.book_id;
  `);

  // 孩子在这个共读里最后读的是哪本书；跨设备/重开都能回到同一本。
  db.exec(`
    CREATE TABLE IF NOT EXISTS reading_co_read_learner_state (
      co_read_id   TEXT NOT NULL,
      learner_id   TEXT NOT NULL,
      last_book_id TEXT NOT NULL DEFAULT '',
      updated_at   TEXT NOT NULL,
      PRIMARY KEY (co_read_id, learner_id)
    );
  `);

  // 家长阅读进度：成员列表里与孩子的进度并列展示。
  db.exec(`
    CREATE TABLE IF NOT EXISTS reading_co_read_parent_progress (
      co_read_id        TEXT NOT NULL,
      parent_profile_id TEXT NOT NULL,
      book_id           TEXT NOT NULL,
      chapter_index     INTEGER NOT NULL DEFAULT 0,
      percent           INTEGER NOT NULL DEFAULT 0,
      updated_at        TEXT NOT NULL,
      PRIMARY KEY (co_read_id, parent_profile_id, book_id)
    );
  `);
  // 记录家长在章节内停留的页码/比例，重新打开时能回到原处。
  const parentProgressCols = db.prepare('PRAGMA table_info(reading_co_read_parent_progress)').all();
  if (!parentProgressCols.some((c) => c.name === 'page_index')) {
    db.exec("ALTER TABLE reading_co_read_parent_progress ADD COLUMN page_index INTEGER NOT NULL DEFAULT 0");
  }
  if (!parentProgressCols.some((c) => c.name === 'scroll_ratio')) {
    db.exec("ALTER TABLE reading_co_read_parent_progress ADD COLUMN scroll_ratio REAL NOT NULL DEFAULT 0");
  }
}
