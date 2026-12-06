/**
 * 家庭共读：家长身份、共读房间、共享笔记。
 * 管理员仍是一个登录账号，parent_profiles 只是共读时使用的家庭身份（名字 + 头像）。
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
      created_by_profile_id TEXT NOT NULL DEFAULT '',
      status                TEXT NOT NULL DEFAULT 'active',
      created_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL,
      UNIQUE(learner_id, book_id)
    );
    CREATE INDEX IF NOT EXISTS idx_co_reads_tenant
      ON reading_co_reads(tenant_id, status, updated_at);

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
}
