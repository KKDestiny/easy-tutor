import { db, nowIso, uid } from './db.js';

/**
 * AI 运行态：每次模型调用写一行活动记录，入口据此显示 AI 标识。
 * 记录跨进程可见（教学 Agent 的 Worker 也能写入），并在快照时清理过期行。
 */

const FEATURE_MODULES = {
  qa: ['qa'],
  prep: ['planning'],
  prep_guide: ['planning'],
  homework_parse: ['homework'],
  homework_evaluate: ['homework'],
  homework_tutor: ['homework'],
  textbook_toc: ['content', 'book'],
  semester_plan: ['semester'],
  research: ['research'],
  reading_chat: ['readinglib', 'shelf'],
  reading_cards: ['readinglib', 'shelf'],
  quiz: ['plan', 'practice'],
  partner: ['partners', 'expert'],
  memory_candidates: ['memory'],
  media_study: ['media'],
  creative_art: ['creative'],
  creative: ['creative'],
  visualize: ['visuals'],
  app: ['aiapps', 'apps'],
  agent_platform: ['agentchat', 'teachers'],
  agent_eval: ['agentquality'],
  tts_script: ['content', 'book'],
};

const LINGER_MS = 3000;
const STALE_MS = 10 * 60_000;

const CAPABILITY_MODULES = {
  tutor: ['qa'],
  'agent_platform.tutor': ['agentchat', 'teachers'],
  'app.generate': ['aiapps', 'apps'],
};

export function aiModulesForFeature(feature = '') {
  return FEATURE_MODULES[String(feature || '')] || ['ai'];
}

function tenantFor(tenantId, learnerId) {
  if (tenantId) return String(tenantId);
  if (!learnerId) return 'default';
  try {
    const row = db.prepare('SELECT tenant_id FROM learners WHERE id=?').get(String(learnerId));
    return row?.tenant_id || 'default';
  } catch {
    return 'default';
  }
}

/**
 * 开始一次 AI 活动；返回的函数可安全重复调用。
 * 写库失败时降级为 no-op，不能影响模型调用本身。
 */
export function beginAiActivity({
  feature = '', modules = null, learnerId = '', tenantId = '',
} = {}) {
  const list = Array.isArray(modules) && modules.length
    ? modules.map((item) => String(item || '').trim()).filter(Boolean)
    : aiModulesForFeature(feature);
  if (!list.length) return () => {};
  const id = uid('aia_');
  const startedAt = nowIso();
  try {
    db.prepare(
      `INSERT INTO ai_activity(id,tenant_id,feature,modules,started_at,process_id)
       VALUES(?,?,?,?,?,?)`,
    ).run(
      id, tenantFor(tenantId, learnerId), String(feature || ''), JSON.stringify(list),
      startedAt, String(process.pid || ''),
    );
  } catch {
    return () => {};
  }
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    try {
      db.prepare('UPDATE ai_activity SET finished_at=? WHERE id=?').run(nowIso(), id);
    } catch { /* 活动记录失败不影响主流程 */ }
  };
}

export function snapshotAiActivity(tenantId = 'default') {
  const now = Date.now();
  const cutoff = new Date(now - LINGER_MS).toISOString();
  const stale = new Date(now - STALE_MS).toISOString();
  try {
    db.prepare('DELETE FROM ai_activity WHERE started_at < ?').run(stale);
  } catch { /* ignore */ }
  let rows = [];
  try {
    rows = db.prepare(
      `SELECT modules, finished_at FROM ai_activity
        WHERE tenant_id=? AND (finished_at='' OR finished_at>=?)`,
    ).all(String(tenantId || 'default'), cutoff);
  } catch {
    rows = [];
  }
  const modules = {};
  for (const row of rows) {
    let list = [];
    try { list = JSON.parse(row.modules || '[]'); } catch { list = []; }
    for (const key of Array.isArray(list) ? list : []) {
      modules[key] = (Number(modules[key]) || 0) + 1;
    }
  }

  // PI/Worker 类 Agent 不一定经过 chat()，用运行中的 Run 补齐入口标识。
  try {
    const runs = db.prepare(
      `SELECT capability FROM agent_runs
        WHERE tenant_id=? AND status='running' AND started_at>=?`,
    ).all(String(tenantId || 'default'), stale);
    for (const run of runs) {
      for (const key of CAPABILITY_MODULES[run.capability] || []) {
        modules[key] = (Number(modules[key]) || 0) + 1;
      }
    }
  } catch { /* agent_runs 在部分旧库可能不存在 */ }

  return {
    modules,
    total: rows.length,
    active: rows.filter((row) => !row.finished_at).length,
    updatedAt: nowIso(),
  };
}
