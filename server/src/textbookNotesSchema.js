/** 孩子端教材逐页笔记。 */
export function ensureTextbookNotesSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS textbook_notes (
      id          TEXT PRIMARY KEY,
      tenant_id   TEXT NOT NULL DEFAULT 'default',
      learner_id  TEXT NOT NULL,
      textbook_id TEXT NOT NULL,
      page_key    TEXT NOT NULL,
      note        TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL,
      UNIQUE(learner_id, textbook_id, page_key)
    );
    CREATE INDEX IF NOT EXISTS idx_textbook_notes_book
      ON textbook_notes(learner_id, textbook_id, updated_at);
  `);
}
