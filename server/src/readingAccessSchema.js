/** 课外书文件夹/书籍的独立授权范围。 */
export function ensureReadingAccessSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reading_grants (
      tenant_id   TEXT NOT NULL DEFAULT 'default',
      source_type TEXT NOT NULL,
      source_id   TEXT NOT NULL,
      learner_ids TEXT NOT NULL DEFAULT '[]',
      class_ids   TEXT NOT NULL DEFAULT '[]',
      default_open INTEGER NOT NULL DEFAULT 0,
      updated_at  TEXT NOT NULL,
      PRIMARY KEY (tenant_id, source_type, source_id)
    );
    CREATE INDEX IF NOT EXISTS idx_reading_grants_source
      ON reading_grants(tenant_id, source_type, source_id);
  `);
}
