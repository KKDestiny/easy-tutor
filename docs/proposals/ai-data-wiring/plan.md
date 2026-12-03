# AI 断头路接入方案

状态：草案（待评审）
范围：`easy-tutor` 家庭模式 + 学校模式
目标版本：P0 先上线，P1/P2 滚动

## 1. 目标与非目标

### 目标

1. 把已经采集、但停在展示层的数据接进 `learning_evidence` / `learner_facts` 与 AI 上下文：作业 AI 批改、考试成绩与评语、家长评语、孩子提问、学期计划目标、个性化备课卡。
2. 建立一个统一的上下文装配层，结束“每条管线各自拼 prompt”的状态。
3. 补最低限度的结构化信号：提示级别、独立完成、AI 回答反馈、逐题对错、每题耗时。
4. 让 `context_packs`、`learning_events`、`agent_teaching_mode` 这些死代码/死开关真正可用，或明确删除。

### 非目标

- 不把所有数据都塞进 prompt；每个来源有上限与用途。
- 不做情绪识别、心理诊断、注意力评分。
- 不改变现有角色权限；家长专属数据仍然不对孩子展示。
- 不重写记忆算法（`estimateMastery` / SM-2 保持不变）。

## 2. 设计原则

1. **证据优先**：先写 `learning_evidence`，再由 evidence 派生 skill/fact；不要直接把评语塞进 facts。
2. **来源分级**：`fact`（家长确认）> `evidence`（行为）> `observation`（家长/老师文字）> `inference`（AI 推断）。Prompt 里必须标出来源，不能混成“事实”。
3. **单一装配入口**：新增 `buildLearnerBrief(learner, task)`，所有管线从它取上下文，禁止各自查表。
4. **非练习证据不污染技能状态**：作业/考试/问答/阅读证据写 `learning_evidence`，但 `skill=''`，不更新 `learner_skill_state`；技能状态仍只由练习驱动。
5. **默认保守**：新开关先 `shadow` 观测，再 `on`；所有写入可回滚、可重放。
6. **预算与隐私**：每个来源最多 3-5 条 / 固定字符预算；家长专属 AI 评价不进孩子 prompt。

## 3. 目标架构

```
写入层                         装配层                              消费层
practice ─┐
homework ─┤                 ┌─ facts (confirmed) ─┐
exam ─────┼→ learning_evidence → buildLearnerBrief → qa / teaching / homework
qa ───────┤   learner_facts      （来源+预算+权限）    prep / plan / quiz / reading
reading ──┤   observations                           research / partner / factCandidates
media ────┘   exam summary
              plan goals
```

### 3.1 新增/调整模块

| 模块 | 作用 |
|---|---|
| `server/src/learner/evidence.js`（新） | `recordHomeworkEvidence` / `recordExamEvidence` / `recordQaEvidence` / `recordReadingEvidence` / `recordMediaEvidence`，统一封装 `recordLearningEvidence` |
| `server/src/learner/context.js`（新） | `buildLearnerBrief(learner, { task, subject, lessonId, maxChars })`，返回带来源标记的结构化上下文 |
| `server/src/learner/contextPolicy.js`（新） | 每条管线允许读哪些来源、上限、脱敏规则 |
| `server/src/learner/redact.js`（新） | 评语/提问进 prompt 前去掉手机号、邮箱、身份证、地址 |
| `server/src/learner/memory.js` | 扩 `recordLearningEvidence` 参数：`hintLevel`、`durationMs`、`sourceRole` |
| `server/src/routes/parent.js` 或新 `routes/aiSettings.js` | `agent_teaching_mode` 与 `context_sources` 的设置读写 |

`buildLearnerBrief` 返回示例：

```js
{
  learner: { id, name, grade, term, edition, aiProfile },
  facts: [{ value, domain, confidence, source: 'parent' }],
  weakSkills: [{ skill, subject, mastery, errorPatterns }],
  recentMistakes: [{ skill, subject, errorType, at }],
  recentQuestions: [{ subject, question, at, hintLevel }],
  parentObservations: [{ kind: 'homework'|'exam', text, at }],
  teacherObservations: [{ kind, text, at }],      // 仅学校模式且授权
  examSummary: { subjects: [...], overall: {...} },
  homework: { open, averageScore, lastEvaluations: [...] },
  planGoals: [{ subject, title, measure }],
  reading: { chapter, lastCards },
  media: { completed, reflection },
  sources: ['facts','weakSkills','recentQuestions','examSummary'],
  tokenEstimate: 1234
}
```

## 4. 数据模型变更

全部走 `ensureColumn` / 新表，兼容旧库；不删列。

### 4.1 `learning_evidence`

```sql
ALTER TABLE learning_evidence ADD COLUMN hint_level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE learning_evidence ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE learning_evidence ADD COLUMN source_role TEXT NOT NULL DEFAULT '';
```

- `hint_level`：0 独立、1 一级提示、2 二级提示/检查思路。
- `duration_ms`：仅练习/作业逐题，前端计时；服务端夹在 0-30 分钟。
- `source_role`：`learner` / `parent` / `teacher` / `system`，用于区分证据来源。
- 非练习证据：`skill=''`，不触发 `updateSkillState`。

### 4.2 `qa`

```sql
ALTER TABLE qa ADD COLUMN feedback TEXT NOT NULL DEFAULT '';       -- understood / confused / helpful / unhelpful
ALTER TABLE qa ADD COLUMN feedback_note TEXT NOT NULL DEFAULT '';
ALTER TABLE qa ADD COLUMN feedback_at TEXT NOT NULL DEFAULT '';
ALTER TABLE qa ADD COLUMN hint_level INTEGER NOT NULL DEFAULT 0;
```

### 4.3 作业逐题结果

```sql
ALTER TABLE homework_questions ADD COLUMN tag TEXT NOT NULL DEFAULT '';
```

AI 拆题时让模型额外输出 `tag`（知识点），没有把握就留空；逐题 evidence 只在 `tag` 非空时写 skill，否则写 `skill=''`。

MVP 不改评价表：AI 评价 `result` JSON 增加可选字段：

```json
{
  "score": 85,
  "issues": ["..."],
  "questionResults": [
    { "seq": 1, "verdict": "correct", "errorType": "", "comment": "" },
    { "seq": 2, "verdict": "wrong", "errorType": "calculation", "comment": "..." }
  ]
}
```

P1 再落 `homework_question_results` 表，支持家长逐题覆盖。

### 4.4 考试逐题

```sql
CREATE TABLE IF NOT EXISTS exam_items (
  id           TEXT PRIMARY KEY,
  exam_id      TEXT NOT NULL REFERENCES exam_records(id) ON DELETE CASCADE,
  subject      TEXT NOT NULL DEFAULT '',
  seq          INTEGER NOT NULL DEFAULT 1,
  skill        TEXT NOT NULL DEFAULT '',
  score        REAL NOT NULL DEFAULT 0,
  full_score   REAL NOT NULL DEFAULT 100,
  error_type   TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exam_items_exam ON exam_items(exam_id, subject, seq);
```

录入 UI 默认仍按学科；展开“按题录入”时才写 `exam_items`。没有逐题数据时，分析退化为学科级。

### 4.5 阅读与媒体

```sql
ALTER TABLE reading_progress ADD COLUMN last_page TEXT NOT NULL DEFAULT '';
ALTER TABLE reading_progress ADD COLUMN dwell_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media_study_plans ADD COLUMN position_seconds INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media_study_plans ADD COLUMN duration_seconds INTEGER NOT NULL DEFAULT 0;
```

阅读页停留用 `events(type='reading.page', payload={page,dwellMs})` 节流写入（每 30 秒或翻页时），不新建大表。
媒体播放用 `timeupdate` 每 15 秒心跳更新 `position_seconds`，`ended` 时写 `completed_at`。

### 4.6 状态签到（可选，P2）

```sql
CREATE TABLE IF NOT EXISTS learner_checkins (
  id         TEXT PRIMARY KEY,
  learner_id TEXT NOT NULL REFERENCES learners(id) ON DELETE CASCADE,
  mood       TEXT NOT NULL DEFAULT '',   -- good / okay / tired / upset
  focus      TEXT NOT NULL DEFAULT '',   -- easy / okay / hard
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
```

只用于调整节奏（“今天先短一点”），不做诊断；家长可查看，AI prompt 里只出现“今天状态：疲劳”。

### 4.7 计划目标来源

```sql
ALTER TABLE semester_plan_goals ADD COLUMN proposed_by TEXT NOT NULL DEFAULT 'parent'; -- parent / ai / learner
```

孩子端只能“提议”，家长确认后才变 `pending`。

### 4.8 `context_packs` 复活

```sql
ALTER TABLE context_packs ADD COLUMN sources TEXT NOT NULL DEFAULT '[]';
ALTER TABLE context_packs ADD COLUMN pipeline TEXT NOT NULL DEFAULT '';
```

`buildLearnerBrief` 每次调用写一条（含 hash、来源、token 估算），用于调试“这次 AI 到底看到了什么”。保留 7 天，定时清理。

## 5. 分阶段实施

### Phase 0：开关与观测（0.5-1 天）

1. 新增 `/api/parent/ai-settings` GET/PUT：
   ```json
   { "agentTeachingMode": "off|shadow|on", "contextSources": { "qa": {...}, "homework": {...} } }
   ```
2. `ModelSettings.jsx` 增加“AI 教学”卡片：模式三选一、各来源开关、保存。
3. `routes/qa.js` 继续读该设置；默认 `shadow`（原生回答，PI 后台跑并记录 run），验收后切 `on`。
4. `buildLearnerBrief` 最小版本：facts + weakSkills + ai_profile；每次写 `context_packs`（先不改 prompt）。
5. 验收：设置持久化；`agent_runs` 有 shadow 记录；`context_packs` 每次问答一行。

### Phase 1（P0）：四个高价值断头（3-5 天）

#### 1. 作业 AI 批改 → 证据 + 下一次上下文

- `homework.js` 的 evaluation prompt 增加可选 `questionResults`（有题目时按 seq 输出）。
- `routes/homework.js` 评价成功后：
  - 写 `learning_evidence(type='homework', skill='', subject, outcome=score>=60?'correct':'wrong', score, meta={ homeworkId, evaluationId, issues, completion })`。
  - 逐题结果（若有）写 `meta.questionResults`；P1 再拆表。
- `homeworkTutorContext` 增加：
  - 最近 2 次 `homework_evaluations` 的 score/issues/suggestion；
  - `parent_comment` / `parent_note`（标“家长观察”）；
  - 已确认 facts + weakSkills（此前完全没读）。
- 验收：提交作业 → 批改 → 下一次打开作业辅导，prompt 里能看到上次评价；`learning_evidence` 有 homework 行。

#### 2. 考试 → 计划/备课/作业 + 证据

- `routes/semester.js` 创建/修改考试后按学科写 evidence：
  `type='exam', skill='', subject, score, meta={ examId, title, fullScore }`。
- `buildLearnerBrief.examSummary` 直接调用 `buildExamAnalysis`，取 `subjects[].latest/trend/weakSkills`。
- 注入：
  - `prep.js`：加“最近考试薄弱学科”；
  - `semesterPlan.js`：加考试趋势与风险学科；
  - `homeworkTutorContext`：加“本学科最近考试得分率”。
- `factCandidates.js`：prompt 增加考试趋势摘要（只作为证据，不直接生成结论）。
- 验收：录入一次考试 → 备课/计划/作业 prompt 均出现该学科趋势。

#### 3. 家长评语 → 上下文 + 候选事实

- `homeworkTutorContext`：`parent_comment` / `parent_note` 作为“家长观察”区块。
- 考试 `parent_comment` / `teacher_comment` 同理进入考试摘要。
- `factCandidates` 输入增加最近 10 条家长观察；prompt 明确：
  - 只能整理成 preference/habit/constraint/goal/learning；
  - 禁止标签词（沿用 `LABEL_RE`）；
  - 观察与证据冲突时，以证据为准，观察最多进候选。
- 验收：家长写评语 → 生成候选事实时能看到该评语来源；确认后进入 facts。

#### 4. 孩子提问 → 证据 + 教学上下文

- `routes/qa.js`、`readingTutor.js`、`routes/homework.js` 写 qa 后：
  - `recordQaEvidence({ learnerId, subject, question, lessonId, hintLevel, sourceRole })`；
  - `type='qa'`, `skill=''`, `outcome='asked'`, `meta={ question, lessonId, qaId }`。
- 前端提示按钮传 `hintLevel`：
  - “第 X 题…先给我一个提示” → 1；
  - “检查思路” → 2；
  - 普通提问 → 0。
- `buildLearnerBrief.recentQuestions` 取最近 5 条；原生 QA prompt 也注入（不再只靠 PI 工具）。
- 验收：问一次 → `learning_evidence` 有 qa 行；下一次提问 prompt 含最近问题；hint level 正确落库。

### Phase 2（P1）：计划、备课、阅读、媒体（约 1 周）

1. **学期计划目标进 AI**：`buildLearnerBrief.planGoals` 取当前学期 `status='pending'` 的前 5 条，注入 `prep` / `teaching` / `quiz`；计划不再只是勾选清单。
2. **个性化备课卡/学习建议进教学 Agent 与 TTS**：
   - `learner_prep_cards` 增加 `guide` JSON（个人学习建议），个人备课时持久化；
   - `teaching/agent.js` seed 增加“本课备课要点”；
   - `tts.js` 的 `guideHint` 优先读个人 guide，读不到再 fallback。
3. **阅读/学习卡/媒体写证据**：
   - `reviewFlashcard` 写 `type='reading'`, `skill=''`, `outcome`；
   - `askReading` 写 `type='qa'` + `subject='阅读'`；
   - `saveMediaProgress(complete=true)` 写 `type='media'`, `skill=''`, `meta={ itemId, reflection }`。
4. **到期复习队列**：Kid 阅读页增加“今日到期”卡，调用现有 `dueFlashcards`；没有到期时不显示。
5. **`kb_queries` 进质量回路**：每周离线任务统计 `result_count=0` 与低分查询，生成“待补知识卡/待补教材块”清单到 `reviewQueue`；不直接进 prompt。

### Phase 3（P1/P2）：结构化信号（3-5 天）

1. **每题耗时 + 提示级别**：
   - 练习页记录题目展示时间，提交 `durationMs` / `hintLevel`；
   - `routes/learn.js` 校验后写 evidence；
   - `learning_evidence.independence = hintLevel === 0`。
2. **AI 回答反馈**：
   - Kid 的 AI 回答下加“懂了 / 还没懂”；
   - `POST /qa/:id/feedback` 写 `qa.feedback`；
   - 下一次同一学科提问时，brief 带“上次同类问题孩子说没懂”，提示换讲法。
3. **逐题考试/作业**：
   - 考试录入“按题展开”（可选）；
   - 作业 AI 评价返回 `questionResults`；
   - `buildExamAnalysis` 优先用 `exam_items`，无逐题时退化。
4. **状态签到**：学习前一个 3 秒选择（状态/专注），写 `learner_checkins`；brief 只输出“今天状态：疲劳”，不输出诊断。

### Phase 4（清理，1-2 天）

1. `learning_events`：`buildLearnerBrief` 读最近 10 条，用于“最近学习事件”；仍无人用则删除写入。
2. `context_packs`：正式启用（Phase 0 已写），加 7 天清理任务。
3. `ai_teacher_skills.expertise`：要么注入 prompt（结构化教研档案），要么停止存储。
4. `prep_guide` / `lesson_prep_cards`：修个人路径或删除共享分支。
5. `markCardStale`：KB rebuild 后对引用失效的卡片置 stale。
6. `dueFlashcards`：Phase 2 已接 UI。
7. 回填脚本：见第 7 节。

## 6. 上下文策略（管线 × 来源）

| 管线 | facts | weakSkills | 最近提问 | 家长观察 | 考试摘要 | 计划目标 | 备课卡 | 教师评语 | AI 评价 |
|---|---|---|---|---|---|---|---|---|---|
| 原生 QA | ✅ | ✅ | ✅ | ✅（孩子可见的评语） | ✅ 学科趋势 | — | — | — | ❌ |
| 教学 Agent | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | 学校模式 ✅ | ❌ |
| 作业辅导 | ✅ | ✅ | ✅（同作业） | ✅ | ✅ 同学科 | — | — | — | ✅ 上次评价 |
| 作业批改 | ✅ | ✅ | — | ✅ | ✅ | — | — | — | ✅ 历史评价 |
| 备课 | ✅ | ✅ | — | ✅ | ✅ | ✅ | ✅ | 学校模式 ✅ | — |
| 学期计划 | ✅ | ✅ | — | ✅ | ✅ | ✅ | — | — | — |
| 出题 | ✅ | ✅ | — | — | ✅ 同学科 | ✅ | — | — | — |
| 阅读对话 | ✅ | ✅ | ✅ 阅读 | — | — | — | — | — | — |
| 研究/伙伴 | ✅ | ✅ | — | — | 可选 | — | — | — | — |
| 记忆候选 | ✅ 已有 | ✅ | ✅ | ✅ | ✅ | ✅ | — | — | — |

规则：
- 家长专属 AI 评价（`homework_evaluations`）只进“作业辅导/批改/备课”等家长侧或服务端上下文，**不进原生 QA / 教学 Agent 的孩子可见 prompt**。
- 教师评语只在 `space='school'` 且 `contextSources.teacherObservations=true` 时注入。
- 每条来源在 prompt 里带标签：`【家长观察】`、`【AI 批改】`、`【考试】`，避免模型当成教材事实。
- **证据配额**：`learnerContext.evidence` 不能简单取最近 12 条，否则作业/考试证据会把练习证据挤掉。建议按类型配额：practice 12 条、homework 3 条、exam 3 条、qa 5 条、reading/media 各 2 条；`recentQuestions` 单独最多 5 条。
- **候选事实配额**：每类来源最多贡献 2 条候选，避免一次生成全被某次作业占据。

## 7. 迁移与回填

脚本：`scripts/backfill-learning-evidence.mjs`

| 来源 | 映射 | 幂等键 |
|---|---|---|
| `homework_evaluations` | `type=homework, skill='', score, meta={evaluationId, issues}` | `(learner_id,type,source_id)` |
| `exam_scores` | `type=exam, skill='', subject, score/full_score` | `(learner_id,type,source_id=exam_id+subject)` |
| `qa` | `type=qa, skill='', subject, outcome='asked'` | `qa.id` |
| `reading_progress` | `type=reading, skill='', outcome='done'` | `book_id+chapter` |
| `media_study_plans` | `type=media, skill='', outcome=completed?'correct':'asked'` | `plan.id` |

要求：
- 默认 dry-run，打印将写入行数；`--apply` 才写。
- 不给历史数据编造 `hint_level`/`duration_ms`，这两列保持 0。
- 回填后不自动确认 facts；只让 `factCandidates` 下次生成候选，家长确认。
- 回填前后跑一次 `scripts/exam-analysis-smoke.mjs`、`quiz-smoke.mjs`、`prep-personal-smoke.mjs`。

## 8. 灰度、观测与回滚

### 灰度

1. `agent_teaching_mode=shadow`：原生照常回答，PI 后台跑；对比答案与成本，1 周。
2. P0 上下文接入先对 10% 家庭（`context_sources` 开关）开启，观察 token/延迟。
3. 稳定后 `on`；保留 `off` 一键回退。

### 观测指标

- 证据覆盖率：有非练习 evidence 的孩子占比。
- 上下文命中率：brief 中每个来源非空的比例。
- AI 回答反馈：`understood / (understood+confused)`。
- 作业评价一致性：同一份作业 AI 分数与家长分数的差值分布。
- Token/延迟：按 feature 分组的 `ai_usage_events`。
- 回滚：所有 evidence 写入是追加式，不回滚数据；只关开关。

### 日志

- `context_packs` 记录每次 brief 的来源与 hash；`ai_usage_events.meta.contextPackId` 关联。
- `agent_runs` 保留 shadow/on 的输入输出，便于对比。

## 9. 测试清单

### 单元

- `recordHomeworkEvidence` / `recordExamEvidence` / `recordQaEvidence` 不写 skill state。
- `buildLearnerBrief` 的来源上限、脱敏、权限（family vs school）。
- `redactPII` 去掉手机号/邮箱/身份证。
- `factCandidates` 对家长观察的标签过滤。

### 集成

1. 家长提交作业照片 → AI 批改 → evidence 行 → 下一次作业辅导 prompt 含上次 issues。
2. 录入考试 → 学期计划/备课/作业 prompt 含学科趋势。
3. 家长写作业评语 → 生成候选事实 → 确认 → 备课 prompt 含该事实。
4. 孩子提问（hintLevel=1）→ qa + evidence → 下次提问 brief 含最近问题。
5. 学校模式教师评语 → 教学 Agent prompt 含评语；家庭模式不出现。
6. 孩子端任何页面都不返回 `homework_evaluations` / 教师评语原文。

### 回归

- 现有 `scripts/*-smoke.mjs` 全跑。
- 记忆候选确认/退休流程不变。
- 关闭所有新开关时，行为与当前版本一致。

## 10. 风险与决策点

| 风险 | 处理 |
|---|---|
| 家长评语带标签/情绪 | 进 prompt 前过 `LABEL_RE` 与 `redactPII`；标“观察”不标“事实” |
| AI 评价是家长专属 | 只用于服务端上下文，绝不进孩子可见回答 |
| 教师评语跨角色泄露 | 仅 `space='school'` + 授权开关；家庭模式硬关闭 |
| 非练习证据污染技能状态 | 统一 `skill=''`，技能状态仍只由练习驱动 |
| Token 膨胀 | 每来源 3-5 条、总预算 2000-3000 字符；`context_packs` 监控 |
| 历史数据回填偏差 | 只回填结构化字段，不编造 timing/feedback；候选事实需家长确认 |
| PI Agent 成本/延迟 | 先 shadow；保留原生 fallback；按 feature 监控 |

### 需要产品确认的三件事

1. `agent_teaching_mode` 默认值：建议 `shadow` 一周后 `on`，还是一上线就 `on`？
2. 学校模式教师评语是否允许进入该孩子的 AI 教学上下文（涉及授权与审计）？
3. 孩子端是否展示“AI 批改结果”的任何摘要？当前设计是只给家长；如果希望孩子看到“老师建议”，需要单独脱敏。

## 11. 任务拆解（P0）

| # | 任务 | 文件 | 估时 |
|---|---|---|---|
| 1 | `agent_teaching_mode` 设置 API + UI | `routes/parent.js`、`ModelSettings.jsx` | 0.5d |
| 2 | `buildLearnerBrief` 最小版 + `context_packs` 写入 | `learner/context.js`、`memory.js` | 1d |
| 3 | 作业评价写 evidence + 上下文回读 | `homework.js`、`routes/homework.js` | 1d |
| 4 | 考试写 evidence + 注入计划/备课/作业 | `routes/semester.js`、`prep.js`、`semesterPlan.js` | 1d |
| 5 | 家长评语进上下文 + 候选事实 | `homework.js`、`factCandidates.js` | 0.5d |
| 6 | QA 写 evidence + 最近提问注入 | `routes/qa.js`、`readingTutor.js`、`teaching/agent.js` | 1d |
| 7 | 集成测试 + smoke | `scripts/*` | 0.5d |

P0 合计约 5-6 个工作日；P1 约 5 天；P2 约 3 天。

## 12. 验收标准（P0）

- [ ] 家长在设置页可切换 `off/shadow/on`，无需改数据库。
- [ ] 提交一份作业并批改后，`learning_evidence` 出现 `type=homework`；下一次作业辅导 prompt 含上次评价。
- [ ] 录入一次考试后，学期计划与备课 prompt 含该学科趋势。
- [ ] 家长写评语后，候选事实生成能看到该评语；确认后进入 facts。
- [ ] 孩子提问后，`learning_evidence` 出现 `type=qa`；下一次提问 prompt 含最近问题。
- [ ] 孩子端接口不返回 `homework_evaluations` 与教师评语。
- [ ] 关闭所有开关时，行为与当前版本一致；smoke 全绿。
