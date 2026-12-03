# P0 租户隔离实施记录

> 对应《AI 老师 Agent 平台方案》P0：盘点现有表，落地 `tenant_id` 与租户过滤，先改 `visibleToAdmin` 与查询入口。
> 日期：2026-12-03

## 1. 现状盘点

当前部署仍然是“单部署、家庭/学校双空间”，不是真正的多租户 SaaS。P0 做的是把租户键和最小隔离边界先落下来，保证后续 Agent 平台不会跨租户读写。

### 1.1 身份与空间

| 表 | 作用 | 租户策略 |
|---|---|---|
| `tenants` | 租户注册表 | 新增；默认租户 `default` |
| `sessions` | 登录会话 | 新增 `tenant_id`；家长会话默认租户，孩子会话从孩子继承 |
| `schools` / `terms` / `staff_users` / `staff_school_access` | 学校空间 | 新增 `tenant_id`，默认租户；学校模式后续再按租户细分 |

### 1.2 孩子与学习数据

| 表 | 作用 | 租户策略 |
|---|---|---|
| `learners` / `learner_groups` | 孩子与班级 | `tenant_id`；列表、详情、创建全部接入 |
| `learner_ai_teachers` / `pair_codes` | 老师授权与配对 | 通过孩子/租户间接约束 |
| `progress` / `questions` / `attempts` | 学习进度与练习 | 通过孩子访问控制 |
| `homework_assignments` / `homework_questions` / `homework_evaluations` | 作业 | 新增 `tenant_id`；通过孩子访问控制 |
| `qa` | 问答记录 | `tenant_id`；列表与写入接入 |
| `learning_events` / `learning_evidence` / `learner_skill_state` / `learner_facts` | 学习记忆 | 新增 `tenant_id`；通过孩子访问控制 |
| `mistake_books` / `mistake_entries` / `book_blocks` / `book_flashcards` | 错题与学习卡 | 新增 `tenant_id` |
| `semester_plans` / `semester_plan_goals` / `semester_comments` | 学期计划与评语 | 新增 `tenant_id` |
| `exam_records` / `exam_scores` | 考试成绩 | 新增 `tenant_id` |
| `learner_usage_daily` / `usage_*` | 用时与提醒 | 新增 `tenant_id` |

### 1.3 内容与媒体

| 表 | 作用 | 租户策略 |
|---|---|---|
| `textbooks` / `lessons` | 教材与课时 | `tenant_id`；教材矩阵查询与导入接入 |
| `reading_library` / `reading_progress` | 课外书 | `tenant_id`；书库列表与导入接入 |
| `media_groups` / `media_items` | 音乐/视频 | `tenant_id`；列表、分组、详情 helper 与创建接入 |
| `special_modules` / `special_progress` | 专项训练 | 新增 `tenant_id` |
| `recommended_books` / `standards` | 公共推荐/课标 | 新增 `tenant_id`；当前仍按默认租户共享 |
| `ai_app_groups` / `ai_apps` / `ai_app_versions` / `ai_app_messages` | AI 应用 | 新增 `tenant_id` |
| `creative_projects` | 创作工坊 | 新增 `tenant_id` |

### 1.4 Agent 与专家

| 表 | 作用 | 租户策略 |
|---|---|---|
| `ai_teacher_skills` | 老师提示词/教研档案 | 新增 `tenant_id`；当前种子仍全局，Definition 同步时按租户复制 |
| `agent_definitions` / `agent_definition_versions` | Agent 定义与版本 | 已带 `tenant_id` |
| `agent_instances` | 孩子 Agent 实例 | 已带 `tenant_id` |
| `agent_threads` / `agent_messages` / `agent_thread_summaries` | 持久线程 | 已带 `tenant_id` |
| `expert_directives` | 专家教学方针 | 已带 `tenant_id` |
| `agent_runs` / `agent_events` | 运行与事件 | `agent_runs.tenant_id` + 索引；列表/详情接入 |
| `partner_threads` / `partner_messages` | AI 教育专家对话 | 新增 `tenant_id` |

### 1.5 知识库、研究与系统

| 表 | 作用 | 租户策略 |
|---|---|---|
| `kb_sources` / `kb_chunks` / `kb_postings` / `kb_embeddings` / `kb_queries` / `kb_cards` / `kb_card_refs` / `kb_card_versions` / `kb_eval_*` | 知识库 | 新增 `tenant_id`；检索仍走默认租户，后续做租户分区 |
| `research_*` | 深度研究 | 新增 `tenant_id` |
| `import_jobs` | 导入任务 | 新增 `tenant_id` |
| `settings` / `events` / `app_call_logs` / `mcp_call_logs` | 系统与审计 | 新增 `tenant_id`，当前默认租户 |

## 2. 已落地

### 2.1 Schema

- 新增 `tenants` 表，并写入默认租户 `default`。
- 所有业务表增加 `tenant_id TEXT NOT NULL DEFAULT 'default'`。
- 旧数据中 `tenant_id=''` 统一回填为 `default`。
- 核心查询表建立 `idx_<table>_tenant` 索引。
- `db.js` 在两个空间库的 `runAllMigrations()` 中执行租户迁移。

### 2.2 会话与可见性

- `sessions` 增加 `tenant_id`。
- `createSession()` 支持租户参数；孩子会话从 `learners.tenant_id` 继承。
- `auth` 中间件设置 `req.tenantId`。
- `visibleToAdmin(row, tenantId)` 从“行存在即可见”改为“同租户才可见”。
- 所有 `visibleToAdmin` 调用点传入 `tenantOf(req)`。

### 2.3 查询入口

已接入租户过滤：

- `GET /api/learners`
- `GET /api/learners/:id`（通过 `canAccessLearner`）
- `GET /api/learner-groups`
- `GET /api/library`（教材矩阵）
- `GET /api/reading-library`
- `GET /api/reading-library/groups`
- `GET /api/media/groups`
- `GET /api/media/items`
- `GET /api/messages`
- `GET /api/messages/my*`
- `GET /api/learners/:id/qa`
- `GET /api/agent/runs`
- `GET /api/agent/runs/:id`

### 2.4 写入传播

已接入租户写入：

- 新建孩子
- 新建班级
- 教材导入
- 课外书导入/文件夹
- 媒体分组/条目
- 家长留言
- 问答记录
- Agent 运行记录

## 3. 验证

新增 [scripts/tenant-isolation-smoke.mjs](../../../scripts/tenant-isolation-smoke.mjs)：

- 默认租户初始化
- **所有业务表都有 `tenant_id`**
- 默认租户 / 租户 B 各自只能看到自己的孩子
- 跨租户读取孩子被拒绝
- 班级、教材、课外书、媒体分组、留言、Agent Runs 均按租户隔离
- 租户 B 新建孩子写入 `tenant_id=tenant_b`，默认租户不可见

结果：**30 项全部通过**。

回归：

- `agent-platform-smoke`：52 项通过
- `reading-detail-smoke`：14 项通过
- `preschool-smoke`：34 项通过
- `agent-runs-smoke`：18 项通过
- `media-study-smoke`：14 项通过
- 真实数据副本迁移验证：服务健康，核心表旧数据全部回填 `default`

## 4. 尚未完成

- **没有数据库级 RLS**：当前是路由/仓储函数级过滤，SQLite 不支持 RLS；SaaS 化应迁移 PostgreSQL + RLS。
- **不是统一仓储层**：查询仍是各路由手写 SQL，P0 只覆盖了主要入口；后续应抽象 `tenantScope`/repository，避免新增查询漏过滤。
- **未全量审计**：学校模式的 staff/terms/comments/feedback、知识库、研究、AI 应用等表已有 `tenant_id`，但部分路由仍默认租户。
- **没有租户管理界面/登录租户选择**：测试通过直接写入租户 B 会话验证；正式 SaaS 需要租户注册、管理员绑定、租户切换。
- **公共数据策略未定**：`ai_teacher_skills`、`recommended_books`、`standards`、`kb_*` 目前仍按默认租户共享/复制，需要明确平台级模板与租户级副本。
- **索引/性能**：只给核心表建了租户索引，其他表后续按查询补。

## 5. 下一步

1. 抽象 `tenantScope` 查询构造器与租户仓储层，替换手写 WHERE。
2. 把学校域（staff/terms/comments/feedback）和知识库/研究域接入租户。
3. 增加租户注册、管理员绑定与租户切换。
4. PostgreSQL + RLS 迁移方案。
5. 继续 P1：Agent Worker、工具权限、配额与评测。
