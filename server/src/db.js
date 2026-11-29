import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'easy-tutor.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS learner_groups (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  grade      TEXT NOT NULL DEFAULT '',
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learners (
  id            TEXT PRIMARY KEY,
  group_id      TEXT NOT NULL DEFAULT '',
  name          TEXT NOT NULL,
  initial       TEXT NOT NULL,
  grade         TEXT NOT NULL,
  term          TEXT NOT NULL DEFAULT '上',
  edition       TEXT NOT NULL DEFAULT '人教版',
  daily_limit   INTEGER NOT NULL DEFAULT 30,
  used_minutes  INTEGER NOT NULL DEFAULT 0,
  hours         TEXT NOT NULL DEFAULT '["16:30","21:00"]',
  flags         TEXT NOT NULL DEFAULT '{}',
  subjects      TEXT NOT NULL DEFAULT '[]',
  avatar        TEXT NOT NULL DEFAULT '',
  ai_profile    TEXT NOT NULL DEFAULT '',
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS textbooks (
  id            TEXT PRIMARY KEY,
  grade         TEXT NOT NULL,
  term          TEXT NOT NULL CHECK(term IN ('上','下','全')),
  subject       TEXT NOT NULL,
  edition       TEXT NOT NULL,
  title         TEXT NOT NULL,
  version       TEXT NOT NULL DEFAULT '',
  total_lessons INTEGER NOT NULL DEFAULT 0,
  toc           TEXT NOT NULL DEFAULT '[]',
  pages         TEXT NOT NULL DEFAULT '{}',
  source        TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'ready',
  imported_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lessons (
  id           TEXT PRIMARY KEY,
  textbook_id  TEXT NOT NULL REFERENCES textbooks(id) ON DELETE CASCADE,
  unit         TEXT NOT NULL,
  no           TEXT NOT NULL,
  title        TEXT NOT NULL,
  page_from    TEXT NOT NULL,
  page_to      TEXT NOT NULL,
  seq          INTEGER NOT NULL,
  UNIQUE(textbook_id, seq)
);

CREATE TABLE IF NOT EXISTS progress (
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  lesson_id  TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'done',
  stars      INTEGER NOT NULL DEFAULT 2,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (learner_id, lesson_id)
);

CREATE TABLE IF NOT EXISTS questions (
  id          TEXT PRIMARY KEY,
  learner_id  TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject     TEXT NOT NULL,
  tag         TEXT NOT NULL,
  stem        TEXT NOT NULL,
  options     TEXT NOT NULL,
  answer_idx  INTEGER NOT NULL,
  explanation TEXT NOT NULL,
  due_at      TEXT,
  interval_i  INTEGER NOT NULL DEFAULT 0,
  ease        REAL NOT NULL DEFAULT 2.5,
  lapses      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS attempts (
  id          TEXT PRIMARY KEY,
  learner_id  TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  choice      INTEGER NOT NULL,
  correct     INTEGER NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reading_books (
  id         TEXT PRIMARY KEY,
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  author     TEXT NOT NULL,
  band       TEXT NOT NULL,
  mode       TEXT NOT NULL,
  total      INTEGER NOT NULL,
  chapter    INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'ready',
  color      TEXT NOT NULL DEFAULT '#2B5CA8',
  excerpt    TEXT NOT NULL DEFAULT '',
  question   TEXT NOT NULL DEFAULT '',
  sort       INTEGER NOT NULL DEFAULT 0
);

-- 学段公共书库:书不属于某个孩子,孩子按年级学段自动取书
CREATE TABLE IF NOT EXISTS reading_library (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  author     TEXT NOT NULL DEFAULT '',
  band       TEXT NOT NULL,
  mode       TEXT NOT NULL DEFAULT '讨论模式',
  total      INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'pending',
  color      TEXT NOT NULL DEFAULT '#2B5CA8',
  excerpt    TEXT NOT NULL DEFAULT '',
  question   TEXT NOT NULL DEFAULT '',
  chapters   TEXT NOT NULL DEFAULT '[]',
  sort       INTEGER NOT NULL DEFAULT 0,
  source     TEXT NOT NULL DEFAULT 'upload',
  created_at TEXT NOT NULL DEFAULT ''
);

-- 每个孩子在每本书上的独立进度
CREATE TABLE IF NOT EXISTS reading_progress (
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  book_id    TEXT NOT NULL REFERENCES reading_library(id) ON DELETE CASCADE,
  chapter    INTEGER NOT NULL DEFAULT 0,
  status     TEXT NOT NULL DEFAULT 'reading',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (learner_id, book_id)
);

-- 专项训练:英语、奥数、写作、物理原理等主题模块
CREATE TABLE IF NOT EXISTS special_modules (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  category   TEXT NOT NULL,
  band       TEXT NOT NULL,
  level      TEXT NOT NULL DEFAULT '基础',
  summary    TEXT NOT NULL DEFAULT '',
  goals      TEXT NOT NULL DEFAULT '[]',
  content    TEXT NOT NULL DEFAULT '',
  practice   TEXT NOT NULL DEFAULT '',
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS special_progress (
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  module_id  TEXT NOT NULL REFERENCES special_modules(id) ON DELETE CASCADE,
  status     TEXT NOT NULL DEFAULT 'done',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (learner_id, module_id)
);

-- AI 应用：管理员生成并开放给孩子使用的小应用
CREATE TABLE IF NOT EXISTS ai_app_groups (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_apps (
  id                 TEXT PRIMARY KEY,
  group_id           TEXT REFERENCES ai_app_groups(id) ON DELETE SET NULL,
  name               TEXT NOT NULL,
  slug               TEXT NOT NULL UNIQUE,
  description        TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'draft',
  learner_visible    INTEGER NOT NULL DEFAULT 0,
  provider_id        TEXT NOT NULL DEFAULT '',
  model              TEXT NOT NULL DEFAULT '',
  current_version_id TEXT NOT NULL DEFAULT '',
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_app_versions (
  id         TEXT PRIMARY KEY,
  app_id     TEXT NOT NULL REFERENCES ai_apps(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  files      TEXT NOT NULL DEFAULT '[]',
  reply      TEXT NOT NULL DEFAULT '',
  model      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(app_id, version_no)
);

CREATE TABLE IF NOT EXISTS ai_app_messages (
  id         TEXT PRIMARY KEY,
  app_id     TEXT NOT NULL REFERENCES ai_apps(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL DEFAULT '',
  version_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_app_messages ON ai_app_messages(app_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_app_versions ON ai_app_versions(app_id, version_no);

CREATE TABLE IF NOT EXISTS standards (
  id    TEXT PRIMARY KEY,
  ref   TEXT NOT NULL,
  quote TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prep_cards (
  learner_id   TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  lesson_id    TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  card         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft',
  citations    TEXT NOT NULL DEFAULT '[]',
  note         TEXT NOT NULL DEFAULT '',
  generated_by TEXT NOT NULL DEFAULT '',
  generated_at TEXT NOT NULL,
  PRIMARY KEY (learner_id, lesson_id)
);

CREATE TABLE IF NOT EXISTS qa (
  id          TEXT PRIMARY KEY,
  learner_id  TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject     TEXT NOT NULL DEFAULT '',
  context     TEXT NOT NULL DEFAULT '',
  question    TEXT NOT NULL,
  answer      TEXT NOT NULL,
  citations   TEXT NOT NULL DEFAULT '[]',
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  role       TEXT NOT NULL,
  learner_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pair_codes (
  code       TEXT PRIMARY KEY,
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id         TEXT PRIMARY KEY,
  learner_id TEXT,
  actor      TEXT NOT NULL DEFAULT 'system',
  type       TEXT NOT NULL,
  payload    TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recommended_books (
  id       TEXT PRIMARY KEY,
  title    TEXT NOT NULL,
  author   TEXT NOT NULL,
  band     TEXT NOT NULL,
  category TEXT NOT NULL,
  note     TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS import_jobs (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  meta       TEXT NOT NULL DEFAULT '{}',
  pages      TEXT NOT NULL DEFAULT '[]',
  toc        TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 学校版：学校、学期、教师与教学关系
CREATE TABLE IF NOT EXISTS schools (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS terms (
  id         TEXT PRIMARY KEY,
  school_id  TEXT NOT NULL DEFAULT 'school_default',
  name       TEXT NOT NULL,
  start_date TEXT NOT NULL DEFAULT '',
  end_date   TEXT NOT NULL DEFAULT '',
  is_current INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_terms_school ON terms(school_id, is_current);

-- 教研员/督导的学校授权。教师只看自己的学校，不依赖这张表。
CREATE TABLE IF NOT EXISTS staff_school_access (
  staff_id   TEXT NOT NULL,
  school_id  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(staff_id, school_id)
);

CREATE TABLE IF NOT EXISTS staff_users (
  id            TEXT PRIMARY KEY,
  school_id     TEXT NOT NULL DEFAULT 'school_default',
  username      TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'teacher',
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teacher_assignments (
  id         TEXT PRIMARY KEY,
  school_id  TEXT NOT NULL DEFAULT 'school_default',
  term_id    TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  group_id   TEXT NOT NULL,
  subject    TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL DEFAULT 'subject',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_teacher_assignment_unique
  ON teacher_assignments(term_id, teacher_id, group_id, subject, role);
CREATE INDEX IF NOT EXISTS idx_teacher_assignment_teacher
  ON teacher_assignments(teacher_id, term_id);

CREATE TABLE IF NOT EXISTS semester_comments (
  id          TEXT PRIMARY KEY,
  school_id   TEXT NOT NULL DEFAULT 'school_default',
  term_id     TEXT NOT NULL,
  learner_id  TEXT NOT NULL,
  group_id    TEXT NOT NULL DEFAULT '',
  type        TEXT NOT NULL DEFAULT 'homeroom',
  subject     TEXT NOT NULL DEFAULT '',
  author_id   TEXT NOT NULL,
  reviewer_id TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'draft',
  content     TEXT NOT NULL DEFAULT '',
  evidence    TEXT NOT NULL DEFAULT '[]',
  published_at TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_semester_comment_unique
  ON semester_comments(term_id, learner_id, type, subject);

CREATE TABLE IF NOT EXISTS feedback_campaigns (
  id            TEXT PRIMARY KEY,
  school_id     TEXT NOT NULL DEFAULT 'school_default',
  term_id       TEXT NOT NULL,
  title         TEXT NOT NULL,
  teacher_id    TEXT NOT NULL,
  group_id      TEXT NOT NULL,
  subject       TEXT NOT NULL DEFAULT '',
  questions     TEXT NOT NULL DEFAULT '[]',
  status        TEXT NOT NULL DEFAULT 'draft',
  min_responses INTEGER NOT NULL DEFAULT 5,
  starts_at     TEXT NOT NULL DEFAULT '',
  ends_at       TEXT NOT NULL DEFAULT '',
  created_by    TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_campaign_teacher
  ON feedback_campaigns(teacher_id, term_id, status);

CREATE TABLE IF NOT EXISTS feedback_responses (
  id              TEXT PRIMARY KEY,
  campaign_id     TEXT NOT NULL,
  answers         TEXT NOT NULL DEFAULT '[]',
  comment         TEXT NOT NULL DEFAULT '',
  respondent_hash TEXT NOT NULL,
  created_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_response_unique
  ON feedback_responses(campaign_id, respondent_hash);

CREATE TABLE IF NOT EXISTS interventions (
  id         TEXT PRIMARY KEY,
  school_id  TEXT NOT NULL DEFAULT 'school_default',
  learner_id TEXT NOT NULL,
  teacher_id TEXT NOT NULL,
  term_id    TEXT NOT NULL,
  title      TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS research_projects (
  id          TEXT PRIMARY KEY,
  school_id   TEXT NOT NULL DEFAULT 'school_default',
  term_id     TEXT NOT NULL,
  title       TEXT NOT NULL,
  subject     TEXT NOT NULL DEFAULT '',
  lead_id     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active',
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS research_activities (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL,
  type         TEXT NOT NULL DEFAULT 'prep',
  title        TEXT NOT NULL,
  scheduled_at TEXT NOT NULL DEFAULT '',
  notes        TEXT NOT NULL DEFAULT '',
  data         TEXT NOT NULL DEFAULT '{}',
  created_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS research_resources (
  id         TEXT PRIMARY KEY,
  school_id  TEXT NOT NULL DEFAULT 'school_default',
  project_id TEXT NOT NULL,
  title      TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'link',   -- file / link / note
  url        TEXT NOT NULL DEFAULT '',
  note       TEXT NOT NULL DEFAULT '',
  file_path  TEXT NOT NULL DEFAULT '',
  file_name  TEXT NOT NULL DEFAULT '',
  file_type  TEXT NOT NULL DEFAULT '',
  file_size  INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_research_resource_project
  ON research_resources(project_id, created_at);

CREATE TABLE IF NOT EXISTS guardian_codes (
  code       TEXT PRIMARY KEY,
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage_events (
  id                TEXT PRIMARY KEY,
  scope             TEXT NOT NULL,              -- learner / app / system
  feature           TEXT NOT NULL,              -- qa / prep / ...
  ref_id            TEXT NOT NULL,              -- 学习者 id(或 system)
  ref_title         TEXT NOT NULL DEFAULT '',
  provider_id       TEXT NOT NULL DEFAULT '',
  provider_name     TEXT NOT NULL DEFAULT '',
  model             TEXT NOT NULL DEFAULT '',
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  duration_ms       INTEGER NOT NULL DEFAULT 0,
  ok                INTEGER NOT NULL DEFAULT 1,
  meta              TEXT NOT NULL DEFAULT '{}',
  created_at        TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_questions_due ON questions(learner_id, due_at);
CREATE INDEX IF NOT EXISTS idx_qa_learner ON qa(learner_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);
CREATE INDEX IF NOT EXISTS idx_usage_created ON ai_usage_events(created_at);
CREATE INDEX IF NOT EXISTS idx_usage_ref ON ai_usage_events(scope, ref_id, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_feature ON ai_usage_events(feature, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_model ON ai_usage_events(provider_id, model, created_at);
CREATE INDEX IF NOT EXISTS idx_reading_library_band ON reading_library(band, sort);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reading_library_title_band ON reading_library(title, band);
CREATE INDEX IF NOT EXISTS idx_reading_progress_learner ON reading_progress(learner_id, updated_at);
`);

function hasTable(name) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

function hasColumn(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

ensureColumn('reading_books', 'chapters', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('textbooks', 'pdf_path', "TEXT NOT NULL DEFAULT ''");
ensureColumn('textbooks', 'source_url', "TEXT NOT NULL DEFAULT ''");
ensureColumn('textbooks', 'pdf_url', "TEXT NOT NULL DEFAULT ''");
ensureColumn('reading_library', 'file_path', "TEXT NOT NULL DEFAULT ''");
ensureColumn('reading_library', 'file_type', "TEXT NOT NULL DEFAULT ''");
ensureColumn('reading_library', 'file_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'edition', "TEXT NOT NULL DEFAULT '人教版'");
ensureColumn('learners', 'term', "TEXT NOT NULL DEFAULT '上'");
ensureColumn('learners', 'used_date', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'disabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('learners', 'avatar', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'ai_profile', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'group_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'school_id', "TEXT NOT NULL DEFAULT 'school_default'");
ensureColumn('learner_groups', 'school_id', "TEXT NOT NULL DEFAULT 'school_default'");
ensureColumn('sessions', 'user_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('pair_codes', 'kind', "TEXT NOT NULL DEFAULT 'learner'");

// 学校版默认学校与当前学期。旧数据自动归入默认学校，家庭版不受影响。
const defaultNow = new Date();
const defaultSchoolYear = defaultNow.getMonth() + 1 >= 9 ? defaultNow.getFullYear() : defaultNow.getFullYear() - 1;
db.prepare("INSERT OR IGNORE INTO schools(id,name,code,created_at) VALUES('school_default','本校','',?)").run(defaultNow.toISOString());
db.prepare(
  `INSERT OR IGNORE INTO terms(id,school_id,name,start_date,end_date,is_current,created_at)
   VALUES('term_current','school_default',?,?,?,1,?)`,
).run(
  `${defaultSchoolYear}-${defaultSchoolYear + 1} 学年第一学期`,
  `${defaultSchoolYear}-09-01`,
  `${defaultSchoolYear + 1}-01-31`,
  defaultNow.toISOString(),
);
db.prepare("UPDATE learners SET school_id='school_default' WHERE school_id=''").run();
db.prepare("UPDATE learner_groups SET school_id='school_default' WHERE school_id=''").run();
// 旧库已有的教研员/督导默认授权到自己的学校，之后可在教师页追加其他学校。
db.prepare(
  `INSERT OR IGNORE INTO staff_school_access(staff_id,school_id,created_at)
   SELECT id, school_id, created_at FROM staff_users WHERE role IN ('researcher','auditor')`,
).run();

// 旧版把 AI 应用消耗记在 system 下，归入 app 作用域后按应用单独统计
db.prepare("UPDATE ai_usage_events SET scope='app' WHERE feature='app' AND scope='system'").run();

/** 旧版把课本绑在孩子身上(books + lessons.book_id)。这里一次性迁移到公共课本库。 */
function migrateBooksToTextbooks() {
  if (!hasTable('books') || !hasColumn('lessons', 'book_id') || hasColumn('lessons', 'textbook_id')) return;
  console.log('[migrate] books → textbooks');
  const unified = new Set(['语文', '道德与法治', '思想政治', '历史']);
  const rows = db.prepare(
    `SELECT b.*, l.grade AS learner_grade FROM books b JOIN learners l ON l.id = b.learner_id`,
  ).all();
  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN;');
  try {
    const ins = db.prepare(
      `INSERT OR IGNORE INTO textbooks(id,grade,term,subject,edition,title,version,total_lessons,toc,pages,source,status,imported_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const b of rows) {
      const edition = unified.has(b.subject) ? '统编版' : (b.version || '人教版');
      ins.run(b.id, b.learner_grade, '上', b.subject, edition, b.title, b.version || '',
        b.total_lessons, b.toc, b.pages, 'migrated', 'ready', new Date().toISOString());
    }
    db.exec(`
      CREATE TABLE lessons_new (
        id TEXT PRIMARY KEY,
        textbook_id TEXT NOT NULL REFERENCES textbooks(id) ON DELETE CASCADE,
        unit TEXT NOT NULL, no TEXT NOT NULL, title TEXT NOT NULL,
        page_from TEXT NOT NULL, page_to TEXT NOT NULL, seq INTEGER NOT NULL,
        UNIQUE(textbook_id, seq)
      );
      INSERT INTO lessons_new(id,textbook_id,unit,no,title,page_from,page_to,seq)
        SELECT id, book_id, unit, no, title, page_from, page_to, seq FROM lessons;
      DROP TABLE lessons;
      ALTER TABLE lessons_new RENAME TO lessons;
    `);
    db.exec('CREATE INDEX IF NOT EXISTS idx_lessons_textbook ON lessons(textbook_id, seq);');
    db.exec('DROP TABLE books;');
    db.exec('COMMIT;');
    console.log(`[migrate] 完成:${rows.length} 册教材`);
  } catch (e) {
    db.exec('ROLLBACK;');
    console.error('[migrate] 失败', e);
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

migrateBooksToTextbooks();

/** 旧数据规范化:学期“上学期”→“上”;科目英文键→中文键;去掉科目里的 book 绑定 */
function normalizeLearnerSettings() {
  const map = {
    math: '数学', chinese: '语文', english: '英语',
    sci: '科学', moral: '道德与法治', physics: '物理',
    chemistry: '化学', biology: '生物', history: '历史',
    geography: '地理',
  };
  for (const l of db.prepare('SELECT id, term, subjects FROM learners').all()) {
    let term = l.term;
    if (/^上学/.test(term)) term = '上';
    if (/^下学/.test(term)) term = '下';
    let subs = [];
    try { subs = JSON.parse(l.subjects || '[]'); } catch { subs = []; }
    const seen = new Set();
    const next = subs.map((x) => {
      const label = map[x.key] || x.label || x.key;
      return { key: label, label, icon: '', on: x.on !== false };
    }).filter((x) => (seen.has(x.key) ? false : seen.add(x.key)));
    db.prepare('UPDATE learners SET term=?, subjects=? WHERE id=?').run(term, JSON.stringify(next), l.id);
  }
}

normalizeLearnerSettings();

db.exec('CREATE INDEX IF NOT EXISTS idx_lessons_textbook ON lessons(textbook_id, seq);');

export const nowIso = () => new Date().toISOString();
export const uid = (prefix = '') =>
  prefix + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

export function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, JSON.stringify(value));
}

/**
 * 旧版是单个 settings.model {provider,baseUrl,model,apiKey}。
 * 新版按「供应商 → 模型清单」存 settings.llm;首次启动时把旧配置无损搬过去,
 * 让已经填好的 Base URL / Key 不丢。旧键保留,不参与后续读写。
 */
function migrateLegacyModelSetting() {
  const cur = getSetting('llm', null);
  // 新版键已存在(哪怕是空供应商列表,也代表用户主动删空)就不再从旧键回填
  if (cur && Array.isArray(cur.providers)) return;
  const old = getSetting('model', null);
  if (!old || typeof old !== 'object') return;
  const baseUrl = String(old.baseUrl || '').trim();
  const modelId = String(old.model || '').trim();
  if (!baseUrl && !modelId) return;
  const names = { deepseek: 'DeepSeek', zhipu: '智谱 GLM', qwen: '阿里通义 Qwen', custom: '自定义供应商' };
  const id = 'prov_legacy';
  setSetting('llm', {
    currentId: id,
    providers: [{
      id,
      presetKey: old.provider || 'custom',
      name: names[old.provider] || old.provider || '默认供应商',
      protocol: 'openai-completions',
      baseUrl,
      apiKey: String(old.apiKey || ''),
      models: modelId ? [{ id: modelId, contextWindow: null, maxTokens: null }] : [],
      currentModel: '',
      headers: [],
      enabled: true,
      lastTest: '',
    }],
  });
  db.prepare('DELETE FROM settings WHERE key = ?').run('model');
}

migrateLegacyModelSetting();

/**
 * 旧库没有「首次初始化」概念,只要已经有学习者,就视为已经完成初始化,
 * 避免升级后突然被拦到设置密码页。全新空库保持未初始化,由 /api/setup 创建。
 */
function migrateLegacySetup() {
  if (getSetting('setup_complete', null) !== null) return;
  if (getSetting('admin_password', null)) {
    setSetting('setup_complete', true);
    return;
  }
  const row = db.prepare('SELECT COUNT(*) AS c FROM learners').get();
  if (Number(row.c) > 0) setSetting('setup_complete', true);
}

migrateLegacySetup();

/**
 * 升级迁移:旧库没有管理员账号与部署模式概念。
 * 账号回退为 admin(用原密码登录),模式默认 family(家庭部署先出现)。
 */
function migrateAdminIdentity() {
  if (getSetting('setup_complete', false) !== true) return;
  if (!getSetting('admin_username', '')) setSetting('admin_username', 'admin');
  if (!getSetting('mode', '')) setSetting('mode', 'family');
}

migrateAdminIdentity();

/** 旧书架是「每个孩子一份」;一次性搬进学段公共书库,进度拆到 reading_progress。 */
function migrateReadingToLibrary() {
  if (getSetting('reading_migrated_v1', false)) return;
  if (!hasTable('reading_books')) {
    setSetting('reading_migrated_v1', true);
    return;
  }
  const rows = db.prepare('SELECT * FROM reading_books ORDER BY learner_id, sort, title').all();
  if (!rows.length) {
    setSetting('reading_migrated_v1', true);
    return;
  }
  console.log(`[migrate] reading_books → reading_library (${rows.length} 条)`);
  const byTitle = new Map();
  try {
    db.exec('BEGIN');
    for (const r of rows) {
      const key = `${r.title}|${r.band}`;
      let bookId = byTitle.get(key);
      if (!bookId) {
        const existing = db.prepare('SELECT id FROM reading_library WHERE title=? AND band=?').get(r.title, r.band);
        if (existing) {
          bookId = existing.id;
        } else {
          bookId = uid('rl_');
          db.prepare(
            `INSERT INTO reading_library(id,title,author,band,mode,total,status,color,excerpt,question,chapters,sort,source,created_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ).run(
            bookId, r.title, r.author || '', r.band, r.mode || '讨论模式',
            Number(r.total) || 0, r.status || 'pending', r.color || '#2B5CA8',
            r.excerpt || '', r.question || '', r.chapters || '[]', Number(r.sort) || 0,
            'migrated', new Date().toISOString(),
          );
        }
        byTitle.set(key, bookId);
      } else if (r.status === 'ready') {
        db.prepare("UPDATE reading_library SET status='ready' WHERE id=?").run(bookId);
      }
      if (r.learner_id) {
        const total = Number(r.total) || 0;
        const chapter = Math.max(0, Math.min(total, Number(r.chapter) || 0));
        db.prepare(
          `INSERT INTO reading_progress(learner_id,book_id,chapter,status,updated_at)
           VALUES(?,?,?,?,?)
           ON CONFLICT(learner_id,book_id) DO UPDATE SET
             chapter=MAX(chapter, excluded.chapter), updated_at=excluded.updated_at`,
        ).run(r.learner_id, bookId, chapter, total > 0 && chapter >= total ? 'done' : 'reading', new Date().toISOString());
      }
    }
    db.exec('COMMIT');
    setSetting('reading_migrated_v1', true);
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    console.error('[migrate] 课外书迁移失败', e);
  }
}

migrateReadingToLibrary();

export function logEvent({ learnerId = null, actor = 'system', type, payload = {} }) {
  db.prepare(
    'INSERT INTO events(id, learner_id, actor, type, payload, created_at) VALUES(?,?,?,?,?,?)',
  ).run(uid('ev_'), learnerId, actor, type, JSON.stringify(payload), nowIso());
}

export const paths = {
  ROOT,
  DATA_DIR,
  DB_PATH,
  BOOKS_DIR: path.join(DATA_DIR, 'books'),
  READING_DIR: path.join(DATA_DIR, 'reading'),
  IMPORTS_DIR: path.join(DATA_DIR, 'imports'),
  RESEARCH_DIR: path.join(DATA_DIR, 'research'),
};
