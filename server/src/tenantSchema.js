import { DEFAULT_TENANT_ID } from './tenant.js';

/**
 * P0 租户 schema：
 * - 建立 tenants；
 * - 给所有业务表补 tenant_id（默认 default）；
 * - 给主要查询入口建租户索引。
 *
 * 这是“先让所有行都有归属”的迁移，不会改动既有默认租户行为。
 */
export function ensureTenantSchema(conn) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );
  `);
  const now = new Date().toISOString();
  conn.prepare(
    'INSERT OR IGNORE INTO tenants(id,name,status,created_at) VALUES(?,?,?,?)',
  ).run(DEFAULT_TENANT_ID, '默认空间', 'active', now);

  const tables = conn.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'",
  ).all().map((row) => row.name);
  for (const table of tables) {
    if (table === 'tenants') continue;
    const cols = conn.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((col) => col.name === 'tenant_id')) {
      try {
        conn.exec(`ALTER TABLE ${table} ADD COLUMN tenant_id TEXT NOT NULL DEFAULT '${DEFAULT_TENANT_ID}'`);
      } catch (e) {
        console.warn(`[tenant] ${table} 添加 tenant_id 失败: ${e.message}`);
        continue;
      }
    }
    // 早期 agent_runs 等列默认是空串；统一回填，避免旧数据被租户过滤掉。
    try {
      conn.prepare(`UPDATE ${table} SET tenant_id=? WHERE tenant_id=''`).run(DEFAULT_TENANT_ID);
    } catch (e) {
      console.warn(`[tenant] ${table} 回填 tenant_id 失败: ${e.message}`);
    }
  }

  const indexes = [
    'learners', 'learner_groups', 'textbooks', 'reading_library',
    'media_groups', 'media_items', 'homework_assignments', 'qa',
    'messages', 'partner_threads', 'sessions', 'agent_runs',
    'agent_definitions', 'agent_instances', 'agent_threads', 'expert_directives',
  ];
  for (const table of indexes) {
    try {
      conn.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_tenant ON ${table}(tenant_id)`);
    } catch { /* 旧库可能缺少该表，跳过 */ }
  }
}
