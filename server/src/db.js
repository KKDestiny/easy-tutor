import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { repairMojibake } from './textEncoding.js';
import { ensureAgentPlatformSchema } from './agentPlatform/schema.js';
import { ensureTenantSchema } from './tenantSchema.js';
import { GRADES, normalizeSubjectsForGrade } from './subjects.js';
import { backfillKbAudiences } from './kb/audience.js';

const ROOT = path.resolve(import.meta.dirname, '..');
// 本地直跑与 Docker 共用项目根目录的 data/，避免 server/data 分叉出第二套空库。
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, '..', 'data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'easy-tutor.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

function openConn(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const conn = new DatabaseSync(file);
  conn.exec('PRAGMA journal_mode = WAL;');
  conn.exec('PRAGMA busy_timeout = 5000;');
  conn.exec('PRAGMA foreign_keys = ON;');
  return conn;
}

// 一套部署、两个独立数据库空间：
//   easy-tutor.db = 家庭空间（孩子学习数据 + 系统级设置）
//   school.db     = 学校空间（学校、班级、师生、评价教研）
const SYSTEM_DB_PATH = DB_PATH;
export const SCHOOL_DB_PATH = process.env.SCHOOL_DB_PATH || path.join(DATA_DIR, 'school.db');

let systemConn = openConn(SYSTEM_DB_PATH);
let schoolConn = openConn(SCHOOL_DB_PATH);

/** 活动连接：随管理员切换模式指向不同数据库，全部业务代码无感知。 */
export let db = systemConn;

export function getSystemDb() { return systemConn; }
export function getSchoolDb() { return schoolConn; }
export function applyModeDb(mode) { db = mode === 'school' ? schoolConn : systemConn; }
export function getActiveDb() { return db; }
export function withEachDb(fn) {
  for (const conn of [systemConn, schoolConn]) { db = conn; fn(conn); }
  db = systemConn;
}

function runAllMigrations() {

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
  usage_limits  TEXT NOT NULL DEFAULT '{}',
  hours         TEXT NOT NULL DEFAULT '["16:30","21:00"]',
  flags         TEXT NOT NULL DEFAULT '{}',
  subjects      TEXT NOT NULL DEFAULT '[]',
  avatar        TEXT NOT NULL DEFAULT '',
  gender        TEXT NOT NULL DEFAULT '',
  birthday      TEXT NOT NULL DEFAULT '',
  native_place  TEXT NOT NULL DEFAULT '',
  ai_profile    TEXT NOT NULL DEFAULT '',
  disabled      INTEGER NOT NULL DEFAULT 0,
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

/* 学校里的真实科任老师：与 AI 老师完全分开，供家庭模式记录评语与家校沟通。 */
CREATE TABLE IF NOT EXISTS learner_school_teachers (
  id          TEXT PRIMARY KEY,
  learner_id  TEXT NOT NULL,
  grade       TEXT NOT NULL DEFAULT '',
  term        TEXT NOT NULL DEFAULT '上',
  subject     TEXT NOT NULL,
  name        TEXT NOT NULL,
  gender      TEXT NOT NULL DEFAULT '',
  teach_years INTEGER NOT NULL DEFAULT 0,
  is_head_teacher INTEGER NOT NULL DEFAULT 0,
  traits      TEXT NOT NULL DEFAULT '',
  contact     TEXT NOT NULL DEFAULT '',
  comment     TEXT NOT NULL DEFAULT '',
  advice      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_school_teachers_learner ON learner_school_teachers(learner_id);

CREATE TABLE IF NOT EXISTS learner_school_teacher_notes (
  id          TEXT PRIMARY KEY,
  teacher_id  TEXT NOT NULL,
  learner_id  TEXT NOT NULL,
  happened_at TEXT NOT NULL DEFAULT '',
  channel     TEXT NOT NULL DEFAULT '',
  content     TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_school_teacher_notes_teacher ON learner_school_teacher_notes(teacher_id);
CREATE INDEX IF NOT EXISTS idx_school_teacher_notes_learner ON learner_school_teacher_notes(learner_id);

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
  group_id   TEXT NOT NULL DEFAULT '',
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
  thinking_level     TEXT NOT NULL DEFAULT 'medium',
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
  tools      TEXT NOT NULL DEFAULT '[]',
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

-- 备课按教材课时共享，不绑定具体孩子；同一节课在年级/学期/版本下只有一张卡
CREATE TABLE IF NOT EXISTS lesson_prep_cards (
  lesson_id    TEXT PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,
  card         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft',
  citations    TEXT NOT NULL DEFAULT '[]',
  note         TEXT NOT NULL DEFAULT '',
  generated_by TEXT NOT NULL DEFAULT '',
  generated_at TEXT NOT NULL
);

-- 家庭模式按孩子备课：同一课时每个孩子一张，和共享备课卡互不覆盖。
CREATE TABLE IF NOT EXISTS learner_prep_cards (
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
CREATE INDEX IF NOT EXISTS idx_learner_prep_lesson ON learner_prep_cards(lesson_id);

-- 孩子端「本课学习建议」：随备课同步生成，按课时共享；孩子只读
CREATE TABLE IF NOT EXISTS lesson_learning_guides (
  lesson_id    TEXT PRIMARY KEY REFERENCES lessons(id) ON DELETE CASCADE,
  guide        TEXT NOT NULL,
  generated_by TEXT NOT NULL DEFAULT '',
  generated_at TEXT NOT NULL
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

-- AI 老师 Skill：按学科存放可编辑的辅导提示词；内置项可重置，自定义项可克隆/导入。
CREATE TABLE IF NOT EXISTS ai_teacher_skills (
  id            TEXT PRIMARY KEY,
  subject       TEXT NOT NULL DEFAULT '',
  stage         TEXT NOT NULL DEFAULT 'all',
  name          TEXT NOT NULL,
  profession    TEXT NOT NULL DEFAULT '',
  description   TEXT NOT NULL DEFAULT '',
  system_prompt TEXT NOT NULL,
  expertise     TEXT NOT NULL DEFAULT '{}',
  source        TEXT NOT NULL DEFAULT 'custom',
  builtin_key   TEXT NOT NULL DEFAULT '',
  version       TEXT NOT NULL DEFAULT '1.0',
  enabled       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_teacher_builtin
  ON ai_teacher_skills(builtin_key) WHERE builtin_key <> '';
CREATE INDEX IF NOT EXISTS idx_ai_teacher_subject ON ai_teacher_skills(subject, enabled);

-- 家长按孩子、按学科授权的 AI 老师；每个学科至少 1 位，可多选。
CREATE TABLE IF NOT EXISTS learner_ai_teachers (
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject    TEXT NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES ai_teacher_skills(id) ON DELETE CASCADE,
  source     TEXT NOT NULL DEFAULT 'auto',       -- auto / manual / stage_switch
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (learner_id, subject, teacher_id)
);
CREATE INDEX IF NOT EXISTS idx_learner_ai_teacher_subject
  ON learner_ai_teachers(learner_id, subject, sort);

-- 作业：按孩子、日期或周布置；AI 辅导开关按每条作业控制。
CREATE TABLE IF NOT EXISTS homework_assignments (
  id             TEXT PRIMARY KEY,
  learner_id     TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject        TEXT NOT NULL DEFAULT '',
  title          TEXT NOT NULL,
  scope          TEXT NOT NULL DEFAULT 'day',
  grade          TEXT NOT NULL DEFAULT '',
  term           TEXT NOT NULL DEFAULT '',
  due_date       TEXT NOT NULL,
  week_start     TEXT NOT NULL,
  due_end        TEXT NOT NULL,
  source         TEXT NOT NULL DEFAULT 'parent',
  teacher_name   TEXT NOT NULL DEFAULT '',
  ai_teacher_id  TEXT NOT NULL DEFAULT '',
  ai_help_enabled INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'assigned',
  score          INTEGER,
  parent_comment TEXT NOT NULL DEFAULT '',
  parent_note    TEXT NOT NULL DEFAULT '',
  original_file  TEXT NOT NULL DEFAULT '',
  file_type      TEXT NOT NULL DEFAULT '',
  parsed_text    TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_homework_learner_date ON homework_assignments(learner_id, due_date);
CREATE INDEX IF NOT EXISTS idx_homework_week ON homework_assignments(learner_id, week_start);

-- 考试成绩：每次考试一条记录，多个学科各一行分数；家长维护，孩子只读。
CREATE TABLE IF NOT EXISTS exam_records (
  id              TEXT PRIMARY KEY,
  learner_id      TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  grade           TEXT NOT NULL DEFAULT '',
  term            TEXT NOT NULL DEFAULT '',
  type            TEXT NOT NULL DEFAULT 'quiz',
  title           TEXT NOT NULL,
  exam_date       TEXT NOT NULL DEFAULT '',
  parent_comment  TEXT NOT NULL DEFAULT '',
  teacher_comment TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exam_learner_semester ON exam_records(learner_id, grade, term, exam_date);

CREATE TABLE IF NOT EXISTS exam_scores (
  id          TEXT PRIMARY KEY,
  exam_id     TEXT NOT NULL REFERENCES exam_records(id) ON DELETE CASCADE,
  subject     TEXT NOT NULL DEFAULT '',
  score       REAL NOT NULL DEFAULT 0,
  full_score  REAL NOT NULL DEFAULT 100,
  note        TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_exam_score_exam ON exam_scores(exam_id, sort);

-- 错题集只属于孩子：家长端不提供读取接口。
CREATE TABLE IF NOT EXISTS mistake_books (
  id          TEXT PRIMARY KEY,
  learner_id  TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  subject     TEXT NOT NULL DEFAULT '',
  grade       TEXT NOT NULL DEFAULT '',
  term        TEXT NOT NULL DEFAULT '',
  title       TEXT NOT NULL DEFAULT '',
  cover       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mistake_book_unique
  ON mistake_books(learner_id, subject, grade, term);

CREATE TABLE IF NOT EXISTS mistake_entries (
  id            TEXT PRIMARY KEY,
  book_id       TEXT NOT NULL REFERENCES mistake_books(id) ON DELETE CASCADE,
  learner_id    TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  question_id   TEXT NOT NULL DEFAULT '',
  stem          TEXT NOT NULL,
  options       TEXT NOT NULL DEFAULT '[]',
  answer_idx    INTEGER NOT NULL DEFAULT 0,
  chosen_idx    INTEGER NOT NULL DEFAULT -1,
  explanation   TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  wrong_count   INTEGER NOT NULL DEFAULT 1,
  mastered      INTEGER NOT NULL DEFAULT 0,
  last_wrong_at TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mistake_entry_question
  ON mistake_entries(book_id, question_id) WHERE question_id <> '';
CREATE INDEX IF NOT EXISTS idx_mistake_entry_book ON mistake_entries(book_id, mastered, last_wrong_at);

-- Book MVP：章节学习卡（摘要/金句/词句/讨论）与孩子自己的记忆卡。
CREATE TABLE IF NOT EXISTS book_blocks (
  id            TEXT PRIMARY KEY,
  book_id       TEXT NOT NULL REFERENCES reading_library(id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL DEFAULT 0,
  type          TEXT NOT NULL DEFAULT 'summary',
  title         TEXT NOT NULL DEFAULT '',
  body          TEXT NOT NULL DEFAULT '',
  quote         TEXT NOT NULL DEFAULT '',
  sort          INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_book_block_unique
  ON book_blocks(book_id, chapter_index, type, title);
CREATE INDEX IF NOT EXISTS idx_book_block_chapter ON book_blocks(book_id, chapter_index, sort);

CREATE TABLE IF NOT EXISTS book_flashcards (
  id            TEXT PRIMARY KEY,
  learner_id    TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  book_id       TEXT NOT NULL REFERENCES reading_library(id) ON DELETE CASCADE,
  chapter_index INTEGER NOT NULL DEFAULT 0,
  front         TEXT NOT NULL,
  back          TEXT NOT NULL,
  quote         TEXT NOT NULL DEFAULT '',
  due_at        TEXT NOT NULL,
  interval_i    INTEGER NOT NULL DEFAULT 0,
  ease          REAL NOT NULL DEFAULT 2.5,
  lapses        INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_book_flashcard_unique
  ON book_flashcards(learner_id, book_id, chapter_index, front);
CREATE INDEX IF NOT EXISTS idx_book_flashcard_due ON book_flashcards(learner_id, due_at);
CREATE INDEX IF NOT EXISTS idx_book_flashcard_book ON book_flashcards(book_id, chapter_index);

CREATE TABLE IF NOT EXISTS homework_questions (
  id          TEXT PRIMARY KEY,
  homework_id TEXT NOT NULL REFERENCES homework_assignments(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL DEFAULT 1,
  text        TEXT NOT NULL,
  answer      TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open',
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_homework_question ON homework_questions(homework_id, seq);

-- 家长提交的孩子作业照片与 AI 老师评价：仅家长后台可见，孩子端不返回。
CREATE TABLE IF NOT EXISTS homework_evaluations (
  id             TEXT PRIMARY KEY,
  homework_id    TEXT NOT NULL REFERENCES homework_assignments(id) ON DELETE CASCADE,
  learner_id     TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  files          TEXT NOT NULL DEFAULT '[]',
  extracted_text TEXT NOT NULL DEFAULT '',
  submitter_role TEXT NOT NULL DEFAULT 'parent',
  submitter_name TEXT NOT NULL DEFAULT '家长',
  status         TEXT NOT NULL DEFAULT 'evaluated',
  ai_teacher_id  TEXT NOT NULL DEFAULT '',
  ai_teacher_name TEXT NOT NULL DEFAULT '',
  score          INTEGER,
  difficulty     TEXT NOT NULL DEFAULT '',
  completion     TEXT NOT NULL DEFAULT '',
  result         TEXT NOT NULL DEFAULT '{}',
  created_at     TEXT NOT NULL,
  evaluated_at   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_homework_evaluation ON homework_evaluations(homework_id, created_at);
CREATE INDEX IF NOT EXISTS idx_homework_evaluation_learner ON homework_evaluations(learner_id, created_at);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  role       TEXT NOT NULL,
  learner_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS learner_usage_daily (
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  date       TEXT NOT NULL,
  category   TEXT NOT NULL,
  seconds    INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (learner_id, date, category)
);
CREATE INDEX IF NOT EXISTS idx_learner_usage_date ON learner_usage_daily(date, category);

-- 用量耗尽邮件：同一孩子、同一天、同一模块、同一限额只发一次；家长重置用量时清除
CREATE TABLE IF NOT EXISTS usage_mail_notices (
  learner_id    TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  date          TEXT NOT NULL,
  category      TEXT NOT NULL,
  limit_seconds INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (learner_id, date, category, limit_seconds)
);
CREATE INDEX IF NOT EXISTS idx_usage_mail_notice_date ON usage_mail_notices(date, category);

-- 孩子申请加时：每次申请都留一条，用于累计申请时长和次数
CREATE TABLE IF NOT EXISTS usage_time_requests (
  id                TEXT PRIMARY KEY,
  learner_id        TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  date              TEXT NOT NULL,
  category          TEXT NOT NULL,
  requested_minutes INTEGER NOT NULL DEFAULT 0,
  used_seconds      INTEGER NOT NULL DEFAULT 0,
  limit_seconds     INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_time_request_day ON usage_time_requests(learner_id, date, category);

-- 家庭站内信：系统提醒、加时申请、家长留言
CREATE TABLE IF NOT EXISTS messages (
  id             TEXT PRIMARY KEY,
  learner_id     TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  category       TEXT NOT NULL,
  sender_role    TEXT NOT NULL DEFAULT 'system',
  sender_name    TEXT NOT NULL DEFAULT '',
  recipient_role TEXT NOT NULL DEFAULT 'parent',
  title          TEXT NOT NULL,
  body           TEXT NOT NULL DEFAULT '',
  meta           TEXT NOT NULL DEFAULT '{}',
  read_at        TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_parent ON messages(recipient_role, read_at, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_learner ON messages(learner_id, recipient_role, read_at, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(learner_id, sender_role, created_at);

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

-- Agent 运行记录：PI / 教学 Agent 的每一次任务都有可追踪的 run 与事件流。
CREATE TABLE IF NOT EXISTS agent_runs (
  id                TEXT PRIMARY KEY,
  runtime           TEXT NOT NULL DEFAULT '',           -- pi / native
  capability        TEXT NOT NULL DEFAULT '',            -- app.generate / tutor / homework ...
  space             TEXT NOT NULL DEFAULT 'family',      -- family / school
  learner_id        TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'running',     -- running / done / failed / cancelled
  input             TEXT NOT NULL DEFAULT '{}',
  output            TEXT NOT NULL DEFAULT '{}',
  error             TEXT NOT NULL DEFAULT '',
  provider_id       TEXT NOT NULL DEFAULT '',
  provider_name     TEXT NOT NULL DEFAULT '',
  model             TEXT NOT NULL DEFAULT '',
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  cost              REAL NOT NULL DEFAULT 0,
  trace_id          TEXT NOT NULL DEFAULT '',
  started_at        TEXT NOT NULL,
  finished_at       TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_created ON agent_runs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_learner ON agent_runs(learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_runtime ON agent_runs(runtime, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_trace ON agent_runs(trace_id);

CREATE TABLE IF NOT EXISTS agent_events (
  id         TEXT PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  type       TEXT NOT NULL DEFAULT '',                   -- start / stage / tool / delta / result / error / done
  payload    TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_events_run_seq ON agent_events(run_id, seq);
CREATE INDEX IF NOT EXISTS idx_agent_events_created ON agent_events(created_at DESC);

-- 知识库 P0：来源 -> 检索块 -> 倒排表；纯 JS BM25，不依赖 FTS5/向量库。
CREATE TABLE IF NOT EXISTS kb_sources (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL DEFAULT '',            -- textbook / standard / reading / special / mistakes / qa / upload
  ref_id     TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL DEFAULT '',
  subject    TEXT NOT NULL DEFAULT '',
  grade      TEXT NOT NULL DEFAULT '',
  term       TEXT NOT NULL DEFAULT '',
  edition    TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'published',   -- published / draft / archived
  authority  INTEGER NOT NULL DEFAULT 50,
  meta       TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_source_scope ON kb_sources(subject, grade, term, edition, status);

-- 知识库文档：教师/班级/孩子自己上传的原文件与解析结果。
CREATE TABLE IF NOT EXISTS kb_documents (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL DEFAULT 'default',
  school_id      TEXT NOT NULL DEFAULT '',
  scope_type     TEXT NOT NULL DEFAULT 'global',   -- global / school / teacher / class / student
  scope_id       TEXT NOT NULL DEFAULT '',
  owner_id       TEXT NOT NULL DEFAULT '',
  title          TEXT NOT NULL DEFAULT '',
  subject        TEXT NOT NULL DEFAULT '',
  grade          TEXT NOT NULL DEFAULT '',
  term           TEXT NOT NULL DEFAULT '',
  edition        TEXT NOT NULL DEFAULT '',
  audience_grades TEXT NOT NULL DEFAULT '',        -- ",一年级,二年级,"；空=全年级
  file_name      TEXT NOT NULL DEFAULT '',
  file_type      TEXT NOT NULL DEFAULT '',
  file_path      TEXT NOT NULL DEFAULT '',
  file_size      INTEGER NOT NULL DEFAULT 0,
  chapters       TEXT NOT NULL DEFAULT '[]',
  status         TEXT NOT NULL DEFAULT 'ready',
  created_by     TEXT NOT NULL DEFAULT '',
  created_by_role TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_document_scope ON kb_documents(scope_type, scope_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_document_owner ON kb_documents(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS kb_chunks (
  id          TEXT PRIMARY KEY,
  source_id   TEXT NOT NULL REFERENCES kb_sources(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL DEFAULT 0,
  text        TEXT NOT NULL,
  locator     TEXT NOT NULL DEFAULT '{}',
  lesson_id   TEXT NOT NULL DEFAULT '',
  subject     TEXT NOT NULL DEFAULT '',
  grade       TEXT NOT NULL DEFAULT '',
  term        TEXT NOT NULL DEFAULT '',
  edition     TEXT NOT NULL DEFAULT '',
  authority   INTEGER NOT NULL DEFAULT 50,
  text_hash   TEXT NOT NULL DEFAULT '',
  token_count INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_chunk_hash ON kb_chunks(source_id, text_hash);
CREATE INDEX IF NOT EXISTS idx_kb_chunk_source ON kb_chunks(source_id, seq);
CREATE INDEX IF NOT EXISTS idx_kb_chunk_lesson ON kb_chunks(lesson_id);
CREATE INDEX IF NOT EXISTS idx_kb_chunk_scope ON kb_chunks(subject, grade, term, edition);

CREATE TABLE IF NOT EXISTS kb_postings (
  term     TEXT NOT NULL,
  chunk_id TEXT NOT NULL REFERENCES kb_chunks(id) ON DELETE CASCADE,
  tf       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (term, chunk_id)
);
CREATE INDEX IF NOT EXISTS idx_kb_postings_term ON kb_postings(term);
CREATE INDEX IF NOT EXISTS idx_kb_postings_chunk ON kb_postings(chunk_id);

-- 混合检索：本地哈希 embedding（可替换为远端向量模型），与 BM25 用 RRF 融合。
CREATE TABLE IF NOT EXISTS kb_embeddings (
  chunk_id   TEXT PRIMARY KEY REFERENCES kb_chunks(id) ON DELETE CASCADE,
  model      TEXT NOT NULL DEFAULT 'local-hash-256',
  dim        INTEGER NOT NULL DEFAULT 256,
  vector     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_embeddings_model ON kb_embeddings(model);

CREATE TABLE IF NOT EXISTS kb_queries (
  id           TEXT PRIMARY KEY,
  query        TEXT NOT NULL,
  filters      TEXT NOT NULL DEFAULT '{}',
  top_ids      TEXT NOT NULL DEFAULT '[]',
  used_in      TEXT NOT NULL DEFAULT '',
  latency_ms   INTEGER NOT NULL DEFAULT 0,
  result_count INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_queries_created ON kb_queries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_queries_used ON kb_queries(used_in, created_at DESC);

-- 知识库 P1：知识卡 + 可回查引用 + 版本快照。发布前必须所有引用校验通过。
CREATE TABLE IF NOT EXISTS kb_cards (
  id           TEXT PRIMARY KEY,
  subject      TEXT NOT NULL DEFAULT '',
  grade        TEXT NOT NULL DEFAULT '',
  term         TEXT NOT NULL DEFAULT '',
  edition      TEXT NOT NULL DEFAULT '',
  lesson_id    TEXT NOT NULL DEFAULT '',
  type         TEXT NOT NULL DEFAULT 'concept',    -- concept / example / misconception / method / exercise / standard
  title        TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'draft',      -- draft / review / published / stale / archived
  owner        TEXT NOT NULL DEFAULT '',
  reviewer     TEXT NOT NULL DEFAULT '',
  review_due_at TEXT NOT NULL DEFAULT '',
  version      INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_cards_status ON kb_cards(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_cards_scope ON kb_cards(subject, grade, lesson_id, status);

CREATE TABLE IF NOT EXISTS kb_card_refs (
  id         TEXT PRIMARY KEY,
  card_id    TEXT NOT NULL REFERENCES kb_cards(id) ON DELETE CASCADE,
  chunk_id   TEXT NOT NULL REFERENCES kb_chunks(id) ON DELETE CASCADE,
  quote      TEXT NOT NULL DEFAULT '',
  locator    TEXT NOT NULL DEFAULT '{}',
  verified   INTEGER NOT NULL DEFAULT 0,            -- 0 待校验 / 1 通过 / 2 不通过
  reason     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_card_refs_card ON kb_card_refs(card_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_card_refs_unique ON kb_card_refs(card_id, chunk_id, quote);

CREATE TABLE IF NOT EXISTS kb_card_versions (
  id         TEXT PRIMARY KEY,
  card_id    TEXT NOT NULL REFERENCES kb_cards(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  card       TEXT NOT NULL DEFAULT '{}',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_card_versions_unique ON kb_card_versions(card_id, version_no);
CREATE INDEX IF NOT EXISTS idx_kb_card_versions_card ON kb_card_versions(card_id, created_at DESC);

-- KB 质量：黄金评测集与每次评测结果。
CREATE TABLE IF NOT EXISTS kb_eval_cases (
  id               TEXT PRIMARY KEY,
  query            TEXT NOT NULL,
  subject          TEXT NOT NULL DEFAULT '',
  grade            TEXT NOT NULL DEFAULT '',
  term             TEXT NOT NULL DEFAULT '',
  edition          TEXT NOT NULL DEFAULT '',
  lesson_id        TEXT NOT NULL DEFAULT '',
  expected_chunk_id TEXT NOT NULL DEFAULT '',
  expected_source_id TEXT NOT NULL DEFAULT '',
  expected_page    TEXT NOT NULL DEFAULT '',
  notes            TEXT NOT NULL DEFAULT '',
  active           INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_eval_cases_active ON kb_eval_cases(active, created_at DESC);

CREATE TABLE IF NOT EXISTS kb_eval_runs (
  id           TEXT PRIMARY KEY,
  case_count   INTEGER NOT NULL DEFAULT 0,
  hit_count    INTEGER NOT NULL DEFAULT 0,
  recall_at_5  REAL NOT NULL DEFAULT 0,
  mrr          REAL NOT NULL DEFAULT 0,
  detail       TEXT NOT NULL DEFAULT '[]',
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kb_eval_runs_created ON kb_eval_runs(created_at DESC);

-- 深度研究：多步检索后的结构化报告，引用仍指回 KB 块。
CREATE TABLE IF NOT EXISTS research_reports (
  id          TEXT PRIMARY KEY,
  learner_id  TEXT NOT NULL DEFAULT '',
  owner       TEXT NOT NULL DEFAULT '',
  query       TEXT NOT NULL,
  subject     TEXT NOT NULL DEFAULT '',
  grade       TEXT NOT NULL DEFAULT '',
  term        TEXT NOT NULL DEFAULT '',
  edition     TEXT NOT NULL DEFAULT '',
  plan        TEXT NOT NULL DEFAULT '[]',
  report      TEXT NOT NULL DEFAULT '',
  citations   TEXT NOT NULL DEFAULT '[]',
  status      TEXT NOT NULL DEFAULT 'done',
  generated_by TEXT NOT NULL DEFAULT 'template',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_research_created ON research_reports(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_research_learner ON research_reports(learner_id, created_at DESC);

-- 成人协作：家长/教师的 AI 专家，只在成人端使用；不向孩子开放。
CREATE TABLE IF NOT EXISTS partner_threads (
  id          TEXT PRIMARY KEY,
  owner_role  TEXT NOT NULL DEFAULT 'parent',
  owner_name  TEXT NOT NULL DEFAULT '',
  learner_id  TEXT NOT NULL DEFAULT '',
  persona_key TEXT NOT NULL DEFAULT 'planner',
  title       TEXT NOT NULL DEFAULT '',
  provider_id TEXT NOT NULL DEFAULT '',
  model_id    TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_partner_threads_owner ON partner_threads(owner_role, updated_at DESC);

CREATE TABLE IF NOT EXISTS partner_messages (
  id         TEXT PRIMARY KEY,
  thread_id  TEXT NOT NULL REFERENCES partner_threads(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'user',
  content    TEXT NOT NULL DEFAULT '',
  citations  TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_partner_messages_thread ON partner_messages(thread_id, created_at);

-- 创作工坊：视频脚本/分镜项目；先生成可编辑文本，渲染能力后续接入。
CREATE TABLE IF NOT EXISTS creative_projects (
  id          TEXT PRIMARY KEY,
  owner       TEXT NOT NULL DEFAULT '',
  learner_id  TEXT NOT NULL DEFAULT '',
  title       TEXT NOT NULL,
  topic       TEXT NOT NULL DEFAULT '',
  subject     TEXT NOT NULL DEFAULT '',
  grade       TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL DEFAULT 'video',
  scenes      TEXT NOT NULL DEFAULT '[]',
  status      TEXT NOT NULL DEFAULT 'draft',
  generated_by TEXT NOT NULL DEFAULT 'template',
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_creative_created ON creative_projects(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_creative_learner ON creative_projects(learner_id, created_at DESC);

-- 学习记忆 MVP：事件 -> 证据 -> 知识点状态 -> 事实/上下文。
CREATE TABLE IF NOT EXISTS learning_events (
  id          TEXT PRIMARY KEY,
  learner_id  TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  subject     TEXT NOT NULL DEFAULT '',
  lesson_id   TEXT NOT NULL DEFAULT '',
  object_type TEXT NOT NULL DEFAULT '',
  object_id   TEXT NOT NULL DEFAULT '',
  payload     TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learning_events_learner ON learning_events(learner_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_learning_events_type ON learning_events(learner_id, type, occurred_at DESC);

CREATE TABLE IF NOT EXISTS learning_evidence (
  id            TEXT PRIMARY KEY,
  learner_id    TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  type          TEXT NOT NULL DEFAULT '',          -- practice / homework / exam / qa / explanation
  source_id     TEXT NOT NULL DEFAULT '',
  skill         TEXT NOT NULL DEFAULT '',
  lesson_id     TEXT NOT NULL DEFAULT '',
  subject       TEXT NOT NULL DEFAULT '',
  outcome       TEXT NOT NULL DEFAULT '',          -- correct / wrong / asked / partial
  score         REAL,
  error_type    TEXT NOT NULL DEFAULT '',
  independence  INTEGER NOT NULL DEFAULT 1,
  confidence    REAL NOT NULL DEFAULT 0.5,
  meta          TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_learning_evidence_learner ON learning_evidence(learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learning_evidence_skill ON learning_evidence(learner_id, skill, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_skill_state (
  learner_id       TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  skill            TEXT NOT NULL,
  subject          TEXT NOT NULL DEFAULT '',
  mastery          REAL NOT NULL DEFAULT 0,
  confidence       REAL NOT NULL DEFAULT 0,
  evidence_count   INTEGER NOT NULL DEFAULT 0,
  correct_count    INTEGER NOT NULL DEFAULT 0,
  error_patterns   TEXT NOT NULL DEFAULT '[]',
  last_practiced_at TEXT NOT NULL DEFAULT '',
  next_review_at   TEXT NOT NULL DEFAULT '',
  updated_at       TEXT NOT NULL,
  PRIMARY KEY (learner_id, skill)
);
CREATE INDEX IF NOT EXISTS idx_skill_state_learner ON learner_skill_state(learner_id, mastery, updated_at DESC);

CREATE TABLE IF NOT EXISTS learner_facts (
  id           TEXT PRIMARY KEY,
  learner_id   TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  domain       TEXT NOT NULL DEFAULT 'preference', -- preference / habit / constraint / goal
  key          TEXT NOT NULL,
  value        TEXT NOT NULL DEFAULT '',
  confidence   REAL NOT NULL DEFAULT 0.5,
  status       TEXT NOT NULL DEFAULT 'candidate',  -- candidate / confirmed / retired
  source       TEXT NOT NULL DEFAULT '',
  evidence_ids TEXT NOT NULL DEFAULT '[]',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_fact_unique ON learner_facts(learner_id, domain, key);
CREATE INDEX IF NOT EXISTS idx_learner_fact_status ON learner_facts(learner_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS context_packs (
  id         TEXT PRIMARY KEY,
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  task_type  TEXT NOT NULL DEFAULT '',
  task_id    TEXT NOT NULL DEFAULT '',
  hash       TEXT NOT NULL DEFAULT '',
  content    TEXT NOT NULL DEFAULT '{}',
  token_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_context_packs_learner ON context_packs(learner_id, created_at DESC);

-- 学期教学计划：每个孩子每个年级/学期一份，目标可勾选完成。
CREATE TABLE IF NOT EXISTS semester_plans (
  id         TEXT PRIMARY KEY,
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  grade      TEXT NOT NULL DEFAULT '',
  term       TEXT NOT NULL DEFAULT '',
  title      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_semester_plan_scope ON semester_plans(learner_id, grade, term);

CREATE TABLE IF NOT EXISTS semester_plan_goals (
  id           TEXT PRIMARY KEY,
  plan_id      TEXT NOT NULL REFERENCES semester_plans(id) ON DELETE CASCADE,
  subject      TEXT NOT NULL DEFAULT '',
  guide_area   TEXT NOT NULL DEFAULT '',
  title        TEXT NOT NULL,
  measure      TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'pending',   -- pending / done
  sort         INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_semester_goal_plan ON semester_plan_goals(plan_id, sort);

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

-- 音乐 / 视频 / 课外书：分组不限层级（parent_id 指向自身表）；stage 为学段（空=通用）
CREATE TABLE IF NOT EXISTS media_groups (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,                       -- music / video / reading
  parent_id  TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL,
  stage      TEXT NOT NULL DEFAULT '',
  stages     TEXT NOT NULL DEFAULT '[]',
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_group_kind ON media_groups(kind, parent_id);

CREATE TABLE IF NOT EXISTS media_items (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,                      -- music / video
  group_id    TEXT NOT NULL DEFAULT '',
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source      TEXT NOT NULL DEFAULT 'link',       -- upload / link / download
  url         TEXT NOT NULL DEFAULT '',
  file_path   TEXT NOT NULL DEFAULT '',
  file_name   TEXT NOT NULL DEFAULT '',
  file_type   TEXT NOT NULL DEFAULT '',
  file_size   INTEGER NOT NULL DEFAULT 0,
  duration    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_item_kind ON media_items(kind, group_id);

-- 影音学习：观看/收听任务、反思与完成记录；按孩子保存。
CREATE TABLE IF NOT EXISTS media_study_plans (
  id               TEXT PRIMARY KEY,
  item_id          TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  learner_id       TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL DEFAULT 'video',
  tasks            TEXT NOT NULL DEFAULT '[]',
  reflection_prompt TEXT NOT NULL DEFAULT '',
  reflection       TEXT NOT NULL DEFAULT '',
  completed_at     TEXT NOT NULL DEFAULT '',
  generated_by     TEXT NOT NULL DEFAULT 'template',
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_media_study_unique ON media_study_plans(item_id, learner_id);
CREATE INDEX IF NOT EXISTS idx_media_study_learner ON media_study_plans(learner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS media_jobs (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  mode       TEXT NOT NULL DEFAULT 'video',       -- video / audio
  url        TEXT NOT NULL,
  title      TEXT NOT NULL DEFAULT '',
  group_id   TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'queued',      -- queued / running / done / failed
  progress   REAL NOT NULL DEFAULT 0,
  message    TEXT NOT NULL DEFAULT '',
  item_id    TEXT NOT NULL DEFAULT '',
  playlist_all INTEGER NOT NULL DEFAULT 0,
  playlist_indices TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_job_status ON media_jobs(status, created_at);

-- 媒体授权：来源可以是单条内容或整个分组；对象可以是孩子或班级
CREATE TABLE IF NOT EXISTS media_grants (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  source_type TEXT NOT NULL,                -- item / group
  source_id   TEXT NOT NULL,
  target_type TEXT NOT NULL,                -- learner / class
  target_id   TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_media_grant_unique
  ON media_grants(source_type, source_id, target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_media_grant_target ON media_grants(target_type, target_id);

-- MCP 集成客户端：管理员签发给 AI Agent 的长期凭证。只存 SHA-256 哈希。
CREATE TABLE IF NOT EXISTS mcp_clients (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  token_hash      TEXT NOT NULL,
  token_prefix    TEXT NOT NULL DEFAULT '',
  prev_token_hash TEXT NOT NULL DEFAULT '',
  prev_expires_at TEXT NOT NULL DEFAULT '',
  scopes          TEXT NOT NULL DEFAULT '[]',
  space           TEXT NOT NULL DEFAULT 'family',
  disabled        INTEGER NOT NULL DEFAULT 0,
  expires_at      TEXT NOT NULL DEFAULT '',
  last_used_at    TEXT NOT NULL DEFAULT '',
  last_used_ip    TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_client_disabled ON mcp_clients(disabled);

-- AppId / AppKey：面向服务端接口调用的长期凭证；AppId 公开，AppKey 只存 SHA-256。
CREATE TABLE IF NOT EXISTS app_credentials (
  id           TEXT PRIMARY KEY,
  app_id       TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  key_hash     TEXT NOT NULL,
  key_prefix   TEXT NOT NULL,
  scopes       TEXT NOT NULL DEFAULT '["*"]',
  space        TEXT NOT NULL DEFAULT 'family',
  last_used_at TEXT NOT NULL DEFAULT '',
  use_count    INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL
);

-- AppId / AppKey 调用审计；保留最近 90 天。
CREATE TABLE IF NOT EXISTS app_call_logs (
  id          TEXT PRIMARY KEY,
  app_id      TEXT NOT NULL,
  method      TEXT NOT NULL DEFAULT '',
  path        TEXT NOT NULL DEFAULT '',
  ip          TEXT NOT NULL DEFAULT '',
  status_code INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_app_call_app ON app_call_logs(app_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_app_call_time ON app_call_logs(created_at);

-- MCP Server 调用审计
CREATE TABLE IF NOT EXISTS mcp_call_logs (
  id          TEXT PRIMARY KEY,
  client_id   TEXT NOT NULL,
  client_name TEXT NOT NULL DEFAULT '',
  method      TEXT NOT NULL DEFAULT '',
  ip          TEXT NOT NULL DEFAULT '',
  status_code INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mcp_call_client ON mcp_call_logs(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mcp_call_time ON mcp_call_logs(created_at);

-- 上次进程退出时未完成的下载任务不可能再继续，启动时标记失败
UPDATE media_jobs SET status='failed', message='服务重启，下载中断' WHERE status IN ('queued','running');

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

ensureAgentPlatformSchema(db);
ensureTenantSchema(db);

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
ensureColumn('textbooks', 'archived', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('textbooks', 'archived_at', "TEXT NOT NULL DEFAULT ''");
ensureColumn('reading_library', 'file_path', "TEXT NOT NULL DEFAULT ''");
ensureColumn('reading_library', 'file_type', "TEXT NOT NULL DEFAULT ''");
ensureColumn('reading_library', 'file_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('reading_library', 'group_id', "TEXT NOT NULL DEFAULT ''");

/* ---------- 知识库作用域（家庭模式：global + student；学校模式再启用 school/teacher/class） ---------- */
ensureColumn('kb_sources', 'scope_type', "TEXT NOT NULL DEFAULT 'global'");
ensureColumn('kb_sources', 'scope_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('kb_sources', 'school_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('kb_sources', 'owner_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('kb_sources', 'audience_grades', "TEXT NOT NULL DEFAULT ''");
ensureColumn('kb_cards', 'scope_type', "TEXT NOT NULL DEFAULT 'global'");
ensureColumn('kb_cards', 'scope_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('kb_cards', 'school_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('kb_cards', 'audience_grades', "TEXT NOT NULL DEFAULT ''");
ensureColumn('mistake_entries', 'curated', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('mistake_entries', 'origin', "TEXT NOT NULL DEFAULT 'practice'");
ensureColumn('mistake_entries', 'image_path', "TEXT NOT NULL DEFAULT ''");
try {
  db.exec('DROP INDEX IF EXISTS idx_kb_source_ref');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_source_scoped_ref
    ON kb_sources(tenant_id, scope_type, scope_id, kind, ref_id)`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_kb_source_scope_v2 ON kb_sources(scope_type, scope_id, status)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_kb_source_school ON kb_sources(school_id, scope_type, status)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_kb_cards_scope_v2 ON kb_cards(scope_type, scope_id, status)');
  // 老数据里手动录入的错题直接视为已整理；练习自动写入的条目保持待整理。
  db.exec("UPDATE mistake_entries SET curated=1, origin='manual' WHERE question_id='' AND curated=0");
  backfillKbAudiences(db);
} catch (e) {
  console.warn('[kb] 作用域迁移失败:', e.message);
}
ensureColumn('media_groups', 'stage', "TEXT NOT NULL DEFAULT ''");
ensureColumn('media_groups', 'stages', "TEXT NOT NULL DEFAULT '[]'");
// 干预记录默认只在教师端可见；勾选「同步到家长查看」的才会出现在家长页时间线。
ensureColumn('interventions', 'visibility', "TEXT NOT NULL DEFAULT 'internal'");
db.exec('CREATE INDEX IF NOT EXISTS idx_reading_library_group ON reading_library(group_id)');
// 兼容旧数据：把单值 stage 迁到 stages 数组；stage 仍保留为首个学段（空=通用）。
try {
  const groupRows = db.prepare('SELECT id, stage, stages FROM media_groups').all();
  const fixStages = db.prepare('UPDATE media_groups SET stages=? WHERE id=?');
  for (const row of groupRows) {
    if ((!row.stages || row.stages === '[]') && row.stage) {
      fixStages.run(JSON.stringify([row.stage]), row.id);
    }
  }
} catch { /* 旧库无 stage/stages 列时忽略 */ }
ensureColumn('semester_plan_goals', 'guide_area', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ai_apps', 'thinking_level', "TEXT NOT NULL DEFAULT 'medium'");
ensureColumn('ai_apps', 'cover_file', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ai_apps', 'logo_file', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ai_apps', 'share_file', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ai_apps', 'started_at', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ai_apps', 'session_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ai_apps', 'access_locked', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('ai_apps', 'access_passwords', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('ai_apps', 'ai_notice', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('ai_apps', 'ai_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('ai_apps', 'goal', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ai_apps', 'context_summary', "TEXT NOT NULL DEFAULT ''");
ensureColumn('ai_app_messages', 'session_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'edition', "TEXT NOT NULL DEFAULT '人教版'");
ensureColumn('learners', 'sort', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('learners', 'term', "TEXT NOT NULL DEFAULT '上'");
ensureColumn('learners', 'used_date', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'disabled', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('learners', 'avatar', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'gender', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'birthday', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'native_place', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'ai_profile', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'usage_limits', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('learners', 'group_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learners', 'school_id', "TEXT NOT NULL DEFAULT 'school_default'");
ensureColumn('learner_groups', 'school_id', "TEXT NOT NULL DEFAULT 'school_default'");
ensureColumn('learner_school_teachers', 'grade', "TEXT NOT NULL DEFAULT ''");
ensureColumn('learner_school_teachers', 'term', "TEXT NOT NULL DEFAULT '上'");
ensureColumn('learner_school_teachers', 'is_head_teacher', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`UPDATE learner_school_teachers
  SET grade=COALESCE(NULLIF(grade,''), (SELECT grade FROM learners WHERE learners.id=learner_school_teachers.learner_id), ''),
      term=CASE WHEN term IN ('上','下') THEN term ELSE COALESCE((SELECT term FROM learners WHERE learners.id=learner_school_teachers.learner_id),'上') END
  WHERE grade='' OR term NOT IN ('上','下')`);
db.exec('CREATE INDEX IF NOT EXISTS idx_school_teachers_semester ON learner_school_teachers(learner_id, grade, term)');
ensureColumn('sessions', 'user_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('agent_runs', 'tenant_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('agent_runs', 'agent_instance_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('agent_runs', 'thread_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('agent_runs', 'definition_version', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('agent_threads', 'subject', "TEXT NOT NULL DEFAULT ''");
ensureColumn('agent_threads', 'provider_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('agent_threads', 'model_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('partner_threads', 'provider_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('partner_threads', 'model_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('pair_codes', 'kind', "TEXT NOT NULL DEFAULT 'learner'");
// 配对码改为长期有效：清掉旧的临时码，并保证每个学习者/角色只有一条长期码。
db.exec(`
  DELETE FROM pair_codes WHERE expires_at <> '';
  DELETE FROM pair_codes WHERE rowid NOT IN (
    SELECT MAX(rowid) FROM pair_codes GROUP BY learner_id, kind
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_pair_codes_learner_kind ON pair_codes(learner_id, kind);
`);
ensureColumn('media_items', 'cover', "TEXT NOT NULL DEFAULT ''");
ensureColumn('media_jobs', 'playlist_all', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('media_jobs', 'playlist_indices', "TEXT NOT NULL DEFAULT ''");
// 剧集批量导入的逐条进度（JSON 数组：{index,title,status,error}）
ensureColumn('media_jobs', 'entries', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('ai_teacher_skills', 'stage', "TEXT NOT NULL DEFAULT 'all'");
ensureColumn('ai_teacher_skills', 'expertise', "TEXT NOT NULL DEFAULT '{}'");
ensureColumn('ai_teacher_skills', 'avatar', "TEXT NOT NULL DEFAULT ''");
// AI 应用生成的工具痕迹（时间线）：老库补列，默认空数组
ensureColumn('ai_app_messages', 'tools', "TEXT NOT NULL DEFAULT '[]'");
db.exec('CREATE INDEX IF NOT EXISTS idx_ai_teacher_stage ON ai_teacher_skills(subject, stage, enabled);');
ensureColumn('homework_evaluations', 'submitter_role', "TEXT NOT NULL DEFAULT 'parent'");
ensureColumn('homework_evaluations', 'submitter_name', "TEXT NOT NULL DEFAULT '家长'");
ensureColumn('homework_evaluations', 'status', "TEXT NOT NULL DEFAULT 'evaluated'");
ensureColumn('homework_evaluations', 'evaluated_at', "TEXT NOT NULL DEFAULT ''");
ensureColumn('homework_assignments', 'grade', "TEXT NOT NULL DEFAULT ''");
ensureColumn('homework_assignments', 'term', "TEXT NOT NULL DEFAULT ''");
// 旧作业没有学期快照，按孩子当前年级/学期补齐；此后新建作业固定记录当时学期。
db.exec(`UPDATE homework_assignments
  SET grade=COALESCE((SELECT grade FROM learners WHERE learners.id=homework_assignments.learner_id),''),
      term=COALESCE((SELECT term FROM learners WHERE learners.id=homework_assignments.learner_id),'')
  WHERE grade='' OR term=''`);
ensureColumn('qa', 'kind', "TEXT NOT NULL DEFAULT 'textbook'");
ensureColumn('qa', 'homework_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('qa', 'question_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('qa', 'ai_teacher_id', "TEXT NOT NULL DEFAULT ''");
ensureColumn('qa', 'grade', "TEXT NOT NULL DEFAULT ''");
ensureColumn('qa', 'term', "TEXT NOT NULL DEFAULT ''");
// 旧问答没有学期快照：优先取关联教材/作业的学期，再退回孩子当前学期。
db.exec(`UPDATE qa
  SET grade=COALESCE(
        (SELECT t.grade FROM lessons l JOIN textbooks t ON t.id=l.textbook_id WHERE l.id=qa.context),
        (SELECT h.grade FROM homework_assignments h WHERE h.id=qa.homework_id),
        (SELECT grade FROM learners WHERE learners.id=qa.learner_id),
        ''),
      term=COALESCE(
        (SELECT t.term FROM lessons l JOIN textbooks t ON t.id=l.textbook_id WHERE l.id=qa.context),
        (SELECT h.term FROM homework_assignments h WHERE h.id=qa.homework_id),
        (SELECT term FROM learners WHERE learners.id=qa.learner_id),
        '')
  WHERE grade='' OR term=''`);

// 旧孩子的单一时长限额迁移为四类：初始都沿用原来的每日限额，家长可再细分。
for (const row of db.prepare("SELECT id,daily_limit FROM learners WHERE usage_limits IS NULL OR usage_limits='' OR usage_limits='{}'").all()) {
  const limit = Math.max(0, Number(row.daily_limit) || 30);
  db.prepare('UPDATE learners SET usage_limits=? WHERE id=?')
    .run(JSON.stringify({ ai: limit, video: limit, audio: limit, reading: limit }), row.id);
}

// 已有孩子的科目校正：
// - 初高中按当前课程表重建，保留仍适用科目的 on/off，移除科学、道德与法治等非本学段科目，
//   并补上思想政治、物理、化学、生物等缺失科目；
// - 小学阶段继续只补心理健康教育，避免改动家长已有的科目选择。
for (const row of db.prepare('SELECT id, grade, subjects FROM learners').all()) {
  const grade = GRADES.find((item) => item.key === row.grade);
  if (!grade || grade.n === 0) continue;
  let subjects;
  try { subjects = JSON.parse(row.subjects || '[]'); } catch { continue; }
  if (!Array.isArray(subjects)) continue;
  if (grade.n >= 7) {
    const next = normalizeSubjectsForGrade(subjects, grade.n);
    if (JSON.stringify(subjects) !== JSON.stringify(next)) {
      db.prepare('UPDATE learners SET subjects=? WHERE id=?').run(JSON.stringify(next), row.id);
    }
    continue;
  }
  if (subjects.some((item) => (item?.key || item?.label || item) === '心理健康教育')) continue;
  subjects.push({ key: '心理健康教育', label: '心理健康教育', icon: '', on: true });
  db.prepare('UPDATE learners SET subjects=? WHERE id=?').run(JSON.stringify(subjects), row.id);
}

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

/** 旧备课卡按孩子保存；迁移为按课时共享，每节课保留最近生成的一张。 */
function migratePrepCardsToShared() {
  if (getSetting('prep_shared_migrated', false)) return;
  if (!hasTable('prep_cards')) {
    setSetting('prep_shared_migrated', true);
    return;
  }
  const rows = db.prepare('SELECT * FROM prep_cards ORDER BY generated_at DESC').all();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO lesson_prep_cards(lesson_id,card,status,citations,note,generated_by,generated_at)
     VALUES(?,?,?,?,?,?,?)`,
  );
  if (rows.length) {
    try {
      db.exec('BEGIN');
      for (const row of rows) {
        insert.run(row.lesson_id, row.card, row.status, row.citations, row.note, row.generated_by, row.generated_at);
      }
      db.exec('COMMIT');
      console.log(`[migrate] prep_cards → lesson_prep_cards (${rows.length} 条)`);
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      console.error('[migrate] 共享备课卡迁移失败', e);
      return;
    }
  }
  setSetting('prep_shared_migrated', true);
}

migratePrepCardsToShared();

/** 修复旧版 multipart 上传把中文文件名按 Latin-1 解码后留下的乱码标题。 */
function repairImportedTitles() {
  for (const table of ['textbooks', 'reading_library']) {
    if (!hasTable(table)) continue;
    const rows = db.prepare(`SELECT id,title FROM ${table}`).all();
    const update = db.prepare(`UPDATE ${table} SET title=? WHERE id=?`);
    let fixed = 0;
    for (const row of rows) {
      const title = repairMojibake(row.title);
      if (title !== row.title) { update.run(title, row.id); fixed += 1; }
    }
    if (fixed) console.log(`[migrate] 修复导入标题乱码 ${table}: ${fixed} 条`);
  }
}

repairImportedTitles();

/** AppId 调用日志只保留 90 天。 */
function pruneAppCallLogs() {
  const cutoff = new Date(Date.now() - 90 * 86400_000).toISOString();
  db.prepare('DELETE FROM app_call_logs WHERE created_at < ?').run(cutoff);
  db.prepare('DELETE FROM mcp_call_logs WHERE created_at < ?').run(cutoff);
}

pruneAppCallLogs();
}

// 两个空间各自建表与迁移（幂等，旧库升级安全）
db = systemConn;
runAllMigrations();
db = schoolConn;
runAllMigrations();
db = systemConn;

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

/** 系统级设置：只存家庭空间库，跨模式共享（部署模式、管理员身份）。 */
export function getSystemSetting(key, fallback = null) {
  const row = systemConn.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

export function setSystemSetting(key, value) {
  systemConn.prepare(
    'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, JSON.stringify(value));
}

/** 启动时按上次使用的模式恢复活动库。 */
if (getSystemSetting('mode', 'family') === 'school') db = schoolConn;

/** 数据迁移期间关闭两个连接，替换数据库文件后重新打开。 */
export function closeDatabases() {
  try { systemConn.close(); } catch { /* ignore */ }
  try { schoolConn.close(); } catch { /* ignore */ }
}

export function reopenDatabases() {
  systemConn = openConn(SYSTEM_DB_PATH);
  schoolConn = openConn(SCHOOL_DB_PATH);
  db = systemConn;
  runAllMigrations();
  db = schoolConn;
  runAllMigrations();
  db = systemConn;
  if (getSystemSetting('mode', 'family') === 'school') db = schoolConn;
  return deploymentModeFromDb();
}

function deploymentModeFromDb() {
  return getSystemSetting('mode', 'family') === 'school' ? 'school' : 'family';
}

export function logEvent({ learnerId = null, actor = 'system', type, payload = {} }) {
  db.prepare(
    'INSERT INTO events(id, learner_id, actor, type, payload, created_at) VALUES(?,?,?,?,?,?)',
  ).run(uid('ev_'), learnerId, actor, type, JSON.stringify(payload), nowIso());
}

/** 系统级事件（管理员登录、凭证管理）固定写系统库，切换空间后仍能在审计中看到。 */
export function logSystemEvent({ learnerId = null, actor = 'system', type, payload = {} }) {
  systemConn.prepare(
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
  MEDIA_DIR: path.join(DATA_DIR, 'media'),
  ACTIVITIES_DIR: path.join(DATA_DIR, 'activities'),
  HOMEWORK_DIR: path.join(DATA_DIR, 'homework'),
  REWARDS_DIR: path.join(DATA_DIR, 'rewards'),
  AI_APPS_DIR: path.join(DATA_DIR, 'ai-apps'),
  KB_DIR: path.join(DATA_DIR, 'kb'),
  MISTAKES_DIR: path.join(DATA_DIR, 'mistakes'),
};
