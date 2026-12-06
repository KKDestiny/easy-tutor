/**
 * 孩子端阅读进度、书签与划线笔记的增量表结构。
 * 放在独立模块里，避免动到主 schema 的大段迁移。
 */
export function ensureReadingNotesSchema(db) {
  const progressCols = new Set(
    db.prepare('PRAGMA table_info(reading_progress)').all().map((col) => col.name),
  );
  const addProgressColumn = (name, ddl) => {
    if (progressCols.has(name)) return;
    db.exec(`ALTER TABLE reading_progress ADD COLUMN ${name} ${ddl}`);
    progressCols.add(name);
  };

  // chapter 保持“已完成章数”的旧语义；这里单独记录“最后停留位置”。
  addProgressColumn('position_chapter', 'INTEGER NOT NULL DEFAULT -1');
  addProgressColumn('page_index', 'INTEGER NOT NULL DEFAULT 0');
  addProgressColumn('scroll_ratio', 'REAL NOT NULL DEFAULT 0');

  db.exec(`
    CREATE TABLE IF NOT EXISTS reading_bookmarks (
      id            TEXT PRIMARY KEY,
      learner_id    TEXT NOT NULL,
      book_id       TEXT NOT NULL REFERENCES reading_library(id) ON DELETE CASCADE,
      chapter_index INTEGER NOT NULL DEFAULT 0,
      page_index    INTEGER NOT NULL DEFAULT 0,
      scroll_ratio  REAL NOT NULL DEFAULT 0,
      chapter_title TEXT NOT NULL DEFAULT '',
      excerpt       TEXT NOT NULL DEFAULT '',
      created_at    TEXT NOT NULL,
      tenant_id     TEXT NOT NULL DEFAULT 'default'
    );
    CREATE INDEX IF NOT EXISTS idx_reading_bookmark_learner
      ON reading_bookmarks(learner_id, book_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_reading_bookmark_chapter
      ON reading_bookmarks(learner_id, book_id, chapter_index);

    CREATE TABLE IF NOT EXISTS reading_annotations (
      id            TEXT PRIMARY KEY,
      learner_id    TEXT NOT NULL,
      book_id       TEXT NOT NULL REFERENCES reading_library(id) ON DELETE CASCADE,
      chapter_index INTEGER NOT NULL DEFAULT 0,
      chapter_title TEXT NOT NULL DEFAULT '',
      start_offset  INTEGER NOT NULL DEFAULT 0,
      end_offset    INTEGER NOT NULL DEFAULT 0,
      quote         TEXT NOT NULL DEFAULT '',
      note          TEXT NOT NULL DEFAULT '',
      thought       TEXT NOT NULL DEFAULT '',
      color         TEXT NOT NULL DEFAULT 'yellow',
      page_index    INTEGER NOT NULL DEFAULT 0,
      scroll_ratio  REAL NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL,
      tenant_id     TEXT NOT NULL DEFAULT 'default'
    );
    CREATE INDEX IF NOT EXISTS idx_reading_annotation_learner
      ON reading_annotations(learner_id, book_id, chapter_index, start_offset);
    CREATE INDEX IF NOT EXISTS idx_reading_annotation_updated
      ON reading_annotations(learner_id, book_id, updated_at);
  `);
}
