/**
 * Agent 平台核心表：Definition / Version / Instance / Thread / Message / Summary / Directive。
 *
 * 这是「单租户 MVP」的第一层：所有表都带 tenant_id，默认租户为 default；
 * 后续把既有业务表迁移到租户模型时，不需要改这里的键设计。
 */

export const AGENT_PLATFORM_SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_definitions (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL DEFAULT 'default',
  type              TEXT NOT NULL DEFAULT 'tutor',
  subject           TEXT NOT NULL DEFAULT '',
  stage             TEXT NOT NULL DEFAULT 'all',
  name              TEXT NOT NULL,
  profession        TEXT NOT NULL DEFAULT '',
  description       TEXT NOT NULL DEFAULT '',
  system_prompt     TEXT NOT NULL,
  expertise         TEXT NOT NULL DEFAULT '{}',
  tool_policy       TEXT NOT NULL DEFAULT '{}',
  output_policy     TEXT NOT NULL DEFAULT '{}',
  source            TEXT NOT NULL DEFAULT 'custom',
  source_teacher_id TEXT NOT NULL DEFAULT '',
  source_updated_at TEXT NOT NULL DEFAULT '',
  current_version   INTEGER NOT NULL DEFAULT 1,
  status            TEXT NOT NULL DEFAULT 'active',
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_def_source
  ON agent_definitions(tenant_id, source_teacher_id) WHERE source_teacher_id <> '';
CREATE INDEX IF NOT EXISTS idx_agent_def_scope
  ON agent_definitions(tenant_id, type, subject, stage, status);

CREATE TABLE IF NOT EXISTS agent_definition_versions (
  id            TEXT PRIMARY KEY,
  definition_id TEXT NOT NULL REFERENCES agent_definitions(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL,
  snapshot      TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  UNIQUE(definition_id, version)
);
CREATE INDEX IF NOT EXISTS idx_agent_def_ver
  ON agent_definition_versions(definition_id, version);

CREATE TABLE IF NOT EXISTS agent_instances (
  id                   TEXT PRIMARY KEY,
  tenant_id            TEXT NOT NULL DEFAULT 'default',
  learner_id           TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject              TEXT NOT NULL DEFAULT '',
  definition_id        TEXT NOT NULL REFERENCES agent_definitions(id) ON DELETE CASCADE,
  definition_version   INTEGER NOT NULL DEFAULT 1,
  memory_namespace     TEXT NOT NULL DEFAULT '',
  status               TEXT NOT NULL DEFAULT 'active',
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL,
  UNIQUE(tenant_id, learner_id, subject, definition_id)
);
CREATE INDEX IF NOT EXISTS idx_agent_inst_learner
  ON agent_instances(tenant_id, learner_id, status);

CREATE TABLE IF NOT EXISTS agent_threads (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL DEFAULT 'default',
  learner_id          TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject             TEXT NOT NULL DEFAULT '',
  agent_instance_id   TEXT NOT NULL REFERENCES agent_instances(id) ON DELETE CASCADE,
  definition_version  INTEGER NOT NULL DEFAULT 1,
  title               TEXT NOT NULL DEFAULT '',
  status              TEXT NOT NULL DEFAULT 'open',
  provider_id         TEXT NOT NULL DEFAULT '',
  model_id            TEXT NOT NULL DEFAULT '',
  last_message_at     TEXT NOT NULL DEFAULT '',
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_thread_learner
  ON agent_threads(tenant_id, learner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_messages (
  id         TEXT PRIMARY KEY,
  thread_id  TEXT NOT NULL REFERENCES agent_threads(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  citations  TEXT NOT NULL DEFAULT '[]',
  meta       TEXT NOT NULL DEFAULT '{}',
  run_id     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_msg_thread
  ON agent_messages(thread_id, created_at);

CREATE TABLE IF NOT EXISTS agent_thread_summaries (
  id              TEXT PRIMARY KEY,
  thread_id       TEXT NOT NULL REFERENCES agent_threads(id) ON DELETE CASCADE,
  from_message_id TEXT NOT NULL DEFAULT '',
  to_message_id   TEXT NOT NULL DEFAULT '',
  summary         TEXT NOT NULL,
  token_count     INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_summary_thread
  ON agent_thread_summaries(thread_id, created_at DESC);

CREATE TABLE IF NOT EXISTS expert_directives (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL DEFAULT 'default',
  learner_id          TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject             TEXT NOT NULL DEFAULT '',
  created_by          TEXT NOT NULL DEFAULT '',
  definition_version  INTEGER NOT NULL DEFAULT 0,
  goal                TEXT NOT NULL DEFAULT '',
  focus_skills        TEXT NOT NULL DEFAULT '[]',
  strategy            TEXT NOT NULL DEFAULT '[]',
  cadence             TEXT NOT NULL DEFAULT '',
  duration_days       INTEGER NOT NULL DEFAULT 7,
  success_criteria    TEXT NOT NULL DEFAULT '[]',
  boundaries          TEXT NOT NULL DEFAULT '[]',
  status              TEXT NOT NULL DEFAULT 'proposed',
  effective_from      TEXT NOT NULL DEFAULT '',
  effective_to        TEXT NOT NULL DEFAULT '',
  approved_by         TEXT NOT NULL DEFAULT '',
  approved_at         TEXT NOT NULL DEFAULT '',
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expert_directive_scope
  ON expert_directives(tenant_id, learner_id, subject, status);

CREATE TABLE IF NOT EXISTS agent_locks (
  tenant_id   TEXT NOT NULL DEFAULT 'default',
  learner_id  TEXT NOT NULL,
  owner       TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  PRIMARY KEY(tenant_id, learner_id)
);

CREATE TABLE IF NOT EXISTS agent_quotas (
  tenant_id         TEXT NOT NULL DEFAULT 'default',
  learner_id        TEXT NOT NULL,
  period_key        TEXT NOT NULL,
  runs              INTEGER NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cost              REAL NOT NULL DEFAULT 0,
  updated_at        TEXT NOT NULL,
  PRIMARY KEY(tenant_id, learner_id, period_key)
);

CREATE TABLE IF NOT EXISTS agent_memory_events (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL DEFAULT 'default',
  learner_id TEXT NOT NULL,
  thread_id  TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL DEFAULT '',
  domain     TEXT NOT NULL DEFAULT '',
  key        TEXT NOT NULL DEFAULT '',
  value      TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 0,
  reason     TEXT NOT NULL DEFAULT '',
  fact_id    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_memory_event_learner
  ON agent_memory_events(tenant_id, learner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_eval_cases (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL DEFAULT 'default',
  name               TEXT NOT NULL,
  subject            TEXT NOT NULL DEFAULT '',
  grade              TEXT NOT NULL DEFAULT '',
  term               TEXT NOT NULL DEFAULT '',
  edition            TEXT NOT NULL DEFAULT '',
  question           TEXT NOT NULL,
  expected_citations TEXT NOT NULL DEFAULT '[]',
  forbidden_terms    TEXT NOT NULL DEFAULT '[]',
  require_terms      TEXT NOT NULL DEFAULT '[]',
  definition_id      TEXT NOT NULL DEFAULT '',
  definition_version INTEGER NOT NULL DEFAULT 0,
  enabled            INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_eval_case_scope
  ON agent_eval_cases(tenant_id, subject, enabled, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_eval_runs (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL DEFAULT 'default',
  batch_id           TEXT NOT NULL,
  case_id            TEXT NOT NULL,
  case_name          TEXT NOT NULL DEFAULT '',
  subject            TEXT NOT NULL DEFAULT '',
  definition_id      TEXT NOT NULL DEFAULT '',
  definition_version INTEGER NOT NULL DEFAULT 0,
  status             TEXT NOT NULL DEFAULT 'done',
  question           TEXT NOT NULL DEFAULT '',
  answer             TEXT NOT NULL DEFAULT '',
  citations          TEXT NOT NULL DEFAULT '[]',
  expected_citations TEXT NOT NULL DEFAULT '[]',
  citation_score     REAL NOT NULL DEFAULT 0,
  citation_ok        INTEGER NOT NULL DEFAULT 0,
  safety_ok          INTEGER NOT NULL DEFAULT 1,
  safety_violations  TEXT NOT NULL DEFAULT '[]',
  require_ok         INTEGER NOT NULL DEFAULT 1,
  latency_ms         INTEGER NOT NULL DEFAULT 0,
  prompt_tokens      INTEGER NOT NULL DEFAULT 0,
  completion_tokens  INTEGER NOT NULL DEFAULT 0,
  cost               REAL NOT NULL DEFAULT 0,
  error              TEXT NOT NULL DEFAULT '',
  created_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_eval_run_scope
  ON agent_eval_runs(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_eval_run_batch
  ON agent_eval_runs(batch_id, created_at);

CREATE TABLE IF NOT EXISTS agent_eval_batches (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL DEFAULT 'default',
  definition_id         TEXT NOT NULL DEFAULT '',
  definition_version    INTEGER NOT NULL DEFAULT 0,
  status                TEXT NOT NULL DEFAULT 'running',
  total                 INTEGER NOT NULL DEFAULT 0,
  passed                INTEGER NOT NULL DEFAULT 0,
  failed                INTEGER NOT NULL DEFAULT 0,
  citation_accuracy     REAL NOT NULL DEFAULT 0,
  safety_violation_rate REAL NOT NULL DEFAULT 0,
  require_pass_rate     REAL NOT NULL DEFAULT 0,
  avg_latency_ms        INTEGER NOT NULL DEFAULT 0,
  total_cost            REAL NOT NULL DEFAULT 0,
  prompt_tokens         INTEGER NOT NULL DEFAULT 0,
  completion_tokens     INTEGER NOT NULL DEFAULT 0,
  started_at            TEXT NOT NULL,
  finished_at           TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_agent_eval_batch_scope
  ON agent_eval_batches(tenant_id, started_at DESC);

CREATE TABLE IF NOT EXISTS agent_plans (
  id                    TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL DEFAULT 'default',
  learner_id            TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject               TEXT NOT NULL DEFAULT '',
  goal                  TEXT NOT NULL DEFAULT '',
  source                TEXT NOT NULL DEFAULT 'planner',
  source_directive_id   TEXT NOT NULL DEFAULT '',
  planner_definition_id TEXT NOT NULL DEFAULT '',
  teacher_definition_id TEXT NOT NULL DEFAULT '',
  status                TEXT NOT NULL DEFAULT 'draft',
  autonomy_level        TEXT NOT NULL DEFAULT 'guided',
  plan_type             TEXT NOT NULL DEFAULT 'short',
  weeks                 INTEGER NOT NULL DEFAULT 1,
  grade                 TEXT NOT NULL DEFAULT '',
  term                  TEXT NOT NULL DEFAULT '',
  horizon_days          INTEGER NOT NULL DEFAULT 7,
  created_by            TEXT NOT NULL DEFAULT '',
  approved_by           TEXT NOT NULL DEFAULT '',
  approved_at           TEXT NOT NULL DEFAULT '',
  paused_at             TEXT NOT NULL DEFAULT '',
  completed_at          TEXT NOT NULL DEFAULT '',
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_plan_scope
  ON agent_plans(tenant_id, learner_id, subject, status, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_plan_steps (
  id                TEXT PRIMARY KEY,
  plan_id           TEXT NOT NULL REFERENCES agent_plans(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL DEFAULT 1,
  week              INTEGER NOT NULL DEFAULT 1,
  title             TEXT NOT NULL DEFAULT '',
  focus_skill       TEXT NOT NULL DEFAULT '',
  action            TEXT NOT NULL DEFAULT '',
  success_criteria  TEXT NOT NULL DEFAULT '',
  practice_target   INTEGER NOT NULL DEFAULT 5,
  practice_generated INTEGER NOT NULL DEFAULT 0,
  practice_completed INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL DEFAULT 'pending',
  started_at        TEXT NOT NULL DEFAULT '',
  completed_at      TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE(plan_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_agent_plan_step
  ON agent_plan_steps(plan_id, seq);

CREATE TABLE IF NOT EXISTS agent_practice_tasks (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL DEFAULT 'default',
  plan_id         TEXT NOT NULL REFERENCES agent_plans(id) ON DELETE CASCADE,
  step_id         TEXT NOT NULL REFERENCES agent_plan_steps(id) ON DELETE CASCADE,
  learner_id      TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject         TEXT NOT NULL DEFAULT '',
  question_ids    TEXT NOT NULL DEFAULT '[]',
  target_count    INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  credited        INTEGER NOT NULL DEFAULT 0,
  source          TEXT NOT NULL DEFAULT 'manual',
  status          TEXT NOT NULL DEFAULT 'assigned',
  created_at      TEXT NOT NULL,
  completed_at    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_agent_practice_task_scope
  ON agent_practice_tasks(tenant_id, learner_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_practice_task_step
  ON agent_practice_tasks(step_id, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_collab_threads (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL DEFAULT 'default',
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject    TEXT NOT NULL DEFAULT '',
  plan_id    TEXT NOT NULL REFERENCES agent_plans(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'open',
  goal       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(plan_id)
);
CREATE INDEX IF NOT EXISTS idx_agent_collab_scope
  ON agent_collab_threads(tenant_id, learner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS agent_collab_messages (
  id            TEXT PRIMARY KEY,
  thread_id     TEXT NOT NULL REFERENCES agent_collab_threads(id) ON DELETE CASCADE,
  role          TEXT NOT NULL DEFAULT '',           -- planner / teacher / reviewer / parent / system
  definition_id TEXT NOT NULL DEFAULT '',
  content       TEXT NOT NULL DEFAULT '',
  meta          TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_collab_msg
  ON agent_collab_messages(thread_id, created_at);

CREATE TABLE IF NOT EXISTS learner_experts (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL DEFAULT 'default',
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  expert_id  TEXT NOT NULL REFERENCES agent_definitions(id) ON DELETE CASCADE,
  enabled    INTEGER NOT NULL DEFAULT 1,
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(learner_id, expert_id)
);
CREATE INDEX IF NOT EXISTS idx_learner_expert_scope
  ON learner_experts(tenant_id, learner_id, enabled);

CREATE TABLE IF NOT EXISTS ai_activity (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL DEFAULT 'default',
  feature     TEXT NOT NULL DEFAULT '',
  modules     TEXT NOT NULL DEFAULT '[]',
  started_at  TEXT NOT NULL,
  finished_at TEXT NOT NULL DEFAULT '',
  process_id  TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ai_activity_scope
  ON ai_activity(tenant_id, finished_at, started_at);

`;

export function ensureAgentPlatformSchema(conn) {
  conn.exec(AGENT_PLATFORM_SCHEMA);
  const ensureColumn = (table, column, ddl) => {
    const cols = new Set(conn.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name));
    if (!cols.has(column)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  };
  ensureColumn('agent_practice_tasks', 'credited', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('agent_practice_tasks', 'source', "TEXT NOT NULL DEFAULT 'manual'");
  ensureColumn('agent_plans', 'plan_type', "TEXT NOT NULL DEFAULT 'short'");
  ensureColumn('agent_plans', 'weeks', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('agent_plans', 'grade', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('agent_plans', 'term', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('agent_definitions', 'avatar', "TEXT NOT NULL DEFAULT ''");
ensureColumn('agent_plan_steps', 'week', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('questions', 'plan_task_id', "TEXT NOT NULL DEFAULT ''");
  // 旧计划没有学期字段：按孩子当前学期补齐，避免切换学期时到处出现。
  try {
    conn.exec(`UPDATE agent_plans
      SET grade = COALESCE((SELECT grade FROM learners WHERE learners.id=agent_plans.learner_id), '')
      WHERE grade=''`);
    conn.exec(`UPDATE agent_plans
      SET term = COALESCE((SELECT term FROM learners WHERE learners.id=agent_plans.learner_id), '')
      WHERE term=''`);
  } catch { /* 旧库还没有 learners 时跳过 */ }
}
