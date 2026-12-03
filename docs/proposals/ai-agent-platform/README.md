# AI 老师 Agent 平台方案

> 范围：把现有「AI 老师」升级为真正的执行型 Agent，并建立「AI 教育专家 → AI 老师」的教学方针交接通道。
> 目标环境：多租户、多用户的 SaaS；同时兼容当前单部署的家庭/学校空间。
> 本文是方案，不包含实现代码。

## 图目录

| 图 | 类型 | 回答的问题 |
|---|---|---|
| [01 数据流转图](01-dataflow.html) | dataflow | 请求、记忆、知识、模型和运行记录如何流动？ |
| [02 专家 → 老师交互时序](02-expert-teacher-sequence.html) | sequence | 专家如何诊断、交接，老师如何执行并回流数据？ |

JSON 源文件与 HTML 同目录，便于后续修改重生成。

---

## 0. 结论摘要

1. **可行，而且现有代码已经完成了约 60%**：PI Agent 运行时、工具调用、`agent_runs` / `agent_events`、`kbRetrieve()`、`learnerContext()`、`ai_teacher_skills` 都已经存在。
2. **真正缺的不是“让模型会调工具”**，而是四件事：多租户隔离、持久化线程与记忆、执行层隔离、权限/成本/评测治理。
3. **粒度不是三选一**：共享 Agent Definition；每个孩子一个逻辑 Agent Instance；每次对话一条持久 Thread；每轮一次临时 Run。
4. **专家和老师必须是两个角色，共用一套平台**：专家面向成人做诊断、方针和复盘；老师面向孩子做学科执行。两者之间用结构化的「教学方针」交接，而不是复制聊天记录。
5. **先补租户，再做 Agent 平台**。当前 `visibleToAdmin(row) { return Boolean(row); }` 和全局 SQLite 会放大记忆、检索和工具的跨租户泄漏风险。

---

## 1. 现状调研

### 1.1 已有的 Agent 能力

| 能力 | 现状 | 位置 |
|---|---|---|
| Agent 运行时 | PI SDK，工具型 Agent，最多 8 轮 | `server/src/teaching/agent.js` |
| 工具 | `kb_search`、`read_textbook_page`、`get_learner_context` | `server/src/teaching/tools.js` |
| 运行记录 | `agent_runs` + `agent_events`，含状态、token、成本、trace | `server/src/agent/runs.js`、`server/src/db.js` |
| 知识检索 | `kbRetrieve()`，按学科/年级/学期/版本过滤，带 citations | `server/src/kb/index.js` |
| 孩子记忆 | 确认事实、技能掌握度、薄弱点、学习事件、证据 | `server/src/learner/memory.js` |
| 角色配置 | `ai_teacher_skills`：学科/学段/提示词/结构化 expertise | `server/src/db.js`、`server/src/aiTeachers.js` |
| 技能包 | 支持 SKILL.md / Markdown / ZIP 导入，解析 frontmatter，正文作为系统提示词 | `server/src/routes/homework.js` |
| 策略检查 | 回答后检、家长偏好注入、儿童安全规则 | `server/src/agent/policy.js`、`server/src/qaPrompt.js` |

### 1.2 当前并不是真正的多租户 SaaS

- 一次部署只属于一个「家庭空间」或一个「学校空间」，由 `setup.js` 一次性决定。
- 两个 SQLite 文件：`easy-tutor.db`（家庭/系统）和 `school.db`（学校），是部署级，不是租户级。
- 学校相关表有 `school_id`，但 `visibleToAdmin(row)` 直接返回 `Boolean(row)`，管理员可见全部行。
- `sessions`、`agent_runs` 是全局表，没有 `tenant_id`。
- 没有 RLS、没有仓储层强制租户过滤、没有平台管理员与租户管理员的分离。

这意味着：**如果“多租户”指多个学校共用一个部署，目前只是多学校数据 + 一个全局管理员；如果指多个家庭/客户共用一个 SaaS，目前还没有租户模型。**

### 1.3 当前执行层的限制

- `teaching/agent.js` 的工作目录固定为 `data/agent-home`，全局共享。
- `SessionManager.inMemory(...)`，会话不持久化。
- 每个孩子一个进程内 FIFO 队列，多实例部署会失效。
- `noSkills: true`，PI 的 Skill 加载关闭；AI 老师的“技能包”只是数据库里的提示词/教研档案。
- 每次问答新建 AgentSession，没有跨轮持久线程。
- 工具直接查全局 DB，没有 tenant context。

### 1.4 两个角色的差异

| 维度 | AI 老师 | AI 教育专家 |
|---|---|---|
| 本质 | 教学执行者 / 学科教练 | 决策顾问 / 成人参谋 |
| 服务对象 | 孩子 | 家长、教师、学校管理者 |
| 知识基础 | 教材、课标、知识库、孩子掌握度 | 孩子数据、家庭偏好、教育经验、跨学段大纲 |
| 输出 | 讲解、追问、提示、练习、评价 | 诊断、方针、计划、沟通话术、复盘建议 |
| 权限 | 可在授权范围内影响孩子学习状态 | 只给建议，不直接改孩子状态 |
| 记忆 | 每个孩子 + 学科/老师 | 每个家庭/孩子 + 议题 |
| 成功指标 | 正确率、掌握度、完成率、引用准确、安全 | 建议采纳、执行跟进、决策质量、时间节省 |
| 频率 | 高频，嵌入每天学习/作业 | 低频，事件驱动 |

结论：**老师靠证据和教学策略，专家靠判断和行动设计。两者可以共用平台，但不能混成一个角色。**

---

## 2. 目标模型

### 2.1 三个层次

```text
Agent Definition（共享、版本化）
  └─ Agent Instance（每孩子一个逻辑实例）
       └─ Agent Thread（持久对话）
            └─ Agent Run（每轮临时执行会话）
```

| 层 | 内容 | 生命周期 |
|---|---|---|
| **Definition** | 角色、提示词、expertise、工具 allowlist、输出策略、模型策略、最大轮数 | 版本化，可灰度/回滚 |
| **Instance** | `(tenant_id, learner_id, subject, definition_id)`、记忆命名空间、权限、配额、状态 | 长期，随孩子存在 |
| **Thread** | 对话消息、摘要、引用、状态 | 长期，可归档 |
| **Run** | 本轮工作上下文、工具结果、模型输出 | 临时，结束销毁 |

### 2.2 为什么不是三选一

| 方案 | 适合 | 问题 |
|---|---|---|
| 一个全局 Agent | 共享角色定义 | 记忆污染、上下文泄漏、无法按孩子/租户治理 |
| 每个孩子一个常驻 Agent | 个性化记忆 | 进程/资源成本高、升级/迁移/删除困难、并发冲突 |
| 每次对话清空记忆 | 隔离 | 丢失连续性、重复提问、无法积累掌握度 |

正确组合：**共享 Definition + 每孩子 Instance + 每对话 Thread + 每轮 Run**。

### 2.3 两个角色，一套平台

```text
Definition.type = tutor   → AI 老师
Definition.type = advisor → AI 教育专家
```

- 共用：Definition/Instance/Thread/Run、记忆、检索、模型网关、审计、配额。
- 分开：工具权限、输出契约、评测指标、UI 入口、儿童安全策略。
- 专家默认只读；老师可执行但受家长授权和配额约束。

### 2.4 专家 → 老师通道：教学方针（Directive）

专家不直接对孩子说话，也不复制聊天记录。它输出一份结构化的 **Teaching Directive**，由编排器绑定到具体的孩子、学科和老师版本。

```json
{
  "id": "dir_...",
  "tenantId": "tenant_...",
  "learnerId": "learner_...",
  "createdBy": "parent:...",
  "subject": "数学",
  "goal": "减少应用题漏条件",
  "focusSkills": ["读题标记条件", "数量关系图"],
  "strategy": ["先复述题意", "再画图", "最后列式"],
  "cadence": "每天 10 分钟，连续 7 天",
  "durationDays": 7,
  "successCriteria": ["连续 3 天独立标出全部条件", "同类题正确率 ≥ 80%"],
  "boundaries": ["不直接给答案", "不跨学科", "不贴标签"],
  "definitionVersion": "math-primary-3-v3",
  "status": "proposed | approved | active | completed | revoked",
  "effectiveFrom": "2026-12-04",
  "effectiveTo": "2026-12-10"
}
```

生命周期：

```text
专家生成 proposed
  → 家长/教师确认 approved
  → 编排器创建/更新老师的 Instance Directive active
  → 老师按 Directive 执行
  → 到期/达成 completed
  → 专家复盘，生成下一份 Directive
```

关键原则：

- **Directive 是契约，不是聊天记录。** 老师拿到的是目标、重点、策略、周期、成功标准、边界。
- **专家不能直接改孩子状态。** 写操作必须经过家长/教师确认。
- **Directive 绑定 Definition 版本。** 老师提示词升级后，旧 Directive 继续用旧版，或显式迁移。
- **数据回流最小化。** 回流掌握度、错因、引用和完成情况，不回流原始对话全文。

### 2.5 记忆模型

| 层 | 内容 | 存储 | 生命周期 |
|---|---|---|---|
| Procedural | Definition、提示词、工具策略 | `agent_definitions` / versions | 版本化 |
| Semantic | 孩子事实、偏好、掌握度、薄弱点 | `learner_facts` / `learner_skill_state` | 长期，需确认 |
| Episodic | 线程摘要、关键事件、引用 | `agent_thread_summaries` | 按线程保留，可压缩 |
| Working | 当前 Run 的对话与工具结果 | Worker 内存 | Run 结束销毁 |

写入规则：

- 不是每句话都写长期记忆；只写有证据、可确认、对后续教学有用的事实。
- 敏感事实需要家长确认；事实带来源、置信度、时间。
- 新对话 ≠ 清空记忆；新对话只新建 Thread，长期记忆继续加载。
- “清空孩子记忆”是单独的破坏性操作，需要确认和导出。
- 并发写同一孩子记忆时，用 per-learner 锁或版本号串行化。

### 2.6 线程与会话

- **Thread**：持久对话，保存消息、摘要、引用、状态；可归档、可恢复。
- **Run**：每轮执行会话；从 Definition + Instance 记忆 + Thread 摘要 + 最近消息 + 检索结果重建上下文。
- **压缩**：按 token 阈值自动摘要，或用户手动触发；旧消息归档，摘要保留。
- **新对话**：新 Thread，工作上下文从零开始；长期记忆保留。
- **版本固定**：Thread 创建时固定 Definition 版本。

---

## 3. 目标架构

### 3.1 控制面 / 数据面

| 控制面 | 数据面 |
|---|---|
| 租户、用户、角色、家长授权 | 孩子档案、学习记忆、对话、运行记录、文件 |
| Agent Definition / 版本 | Thread / Message / Summary |
| 模型供应商、配额、计费 | KB 索引、教材页、引用 |
| 工具注册表与权限 | 工具调用、事件、成本 |
| 审计、合规、数据保留 | 对象存储、备份、导出 |

### 3.2 数据流转

见 [01 数据流转图](01-dataflow.html)。主链路：

```text
家长/教师/孩子
  → Agent 编排器（租户 + 角色 + 任务路由）
  → 专家 Agent 或 老师 Agent
  → Agent Worker（PI Runtime + 工具调用）
  → 模型网关 / 记忆与知识
  → Runs / Events
```

关键约束：

- 所有请求先过租户与权限校验。
- Worker 无状态，每次 Run 使用隔离工作目录。
- 工具调用强制带 `tenant_id + learner_id + agent_instance_id`。
- 记忆与知识按租户/孩子分区；引用随回答落库。
- 专家与老师通过 Directive 交接，不共享原始对话。

### 3.3 Agent 交互时序

见 [02 专家 → 老师交互时序](02-expert-teacher-sequence.html)。核心步骤：

```text
家长/教师 → 专家：跨学段问题
专家 → 孩子画像/课标：读画像、查各学段大纲
专家 → 家长/教师：诊断 + 教育方针 + 一周方案
家长/教师 → 专家：确认方针
专家 → 老师：交接教学方针（Directive）
孩子 → 老师：提问/作业卡住
老师 → 孩子画像/课标：读记忆、检索教材页
老师 → 孩子：引导、追问、下一步
老师 → 孩子画像：写回掌握度/错因
老师 → 专家：学习数据回流
专家 → 家长/教师：周期复盘、调整建议
```

### 3.4 多租户隔离

- 所有业务表加 `tenant_id`；学校场景再加 `school_id`。
- 仓储层统一注入 TenantContext，禁止裸 SQL 跨租户查询。
- PostgreSQL 优先用 RLS；继续 SQLite 则一租户一库 + 加密 + 租户路由。
- 知识库/向量索引按租户分区，不能共享检索结果。
- 对象存储按 `tenant/learner/run` 分前缀；加密密钥按租户隔离。
- 平台管理员与租户管理员分离；`visibleToAdmin` 改成租户内可见。
- 日志、trace、缓存、队列都不能跨租户复用。

### 3.5 执行层

```text
API 接收请求
  → 校验租户/角色/家长授权
  → 创建 agent_run（queued）
  → 队列分发到无状态 Worker
  → Worker 创建隔离工作目录
  → 加载 Definition + Instance + Thread 摘要 + 检索
  → 调用模型/工具
  → 写回消息、事件、引用、摘要、用量
  → 销毁工作目录，run 结束
```

- Run 状态机：`queued → running → succeeded | failed | cancelled`。
- 按 learner/thread 加锁；幂等键防重复提交。
- 超时、最大轮数、最大工具调用次数、取消、重试、死信队列。
- Worker 沙箱：容器/microVM，临时文件系统，默认无外网，只有 allowlist 工具。
- 多实例部署时，进程内队列要换成 Redis/消息队列 + 分布式锁。

### 3.6 工具与权限

- 工具注册表：名称、schema、读写级别、所需权限、是否可对外。
- Agent Definition 上配置 allowlist；学生端默认只读。
- 写操作（记录掌握度、生成练习、改计划）需要家长/教师授权或二次确认。
- 工具适配器强制带 tenant/learner context；不接受任意 SQL、shell、URL。
- 每次工具调用写审计事件；限制返回大小、调用次数、超时。
- 检索内容视为不可信输入，防提示词注入；输出后检。

### 3.7 模型网关与成本

- 租户/孩子/老师/天四级预算：token、成本、工具调用、最大轮数、最大时长。
- 小模型做分类/路由/摘要；大模型做辅导与诊断。
- 缓存系统提示词、检索结果、线程摘要。
- 超预算降级或拒绝，不能静默烧钱。
- 成本从 `agent_runs` 计量，按租户/孩子/学科聚合。

### 3.8 可观测与评测

- 每次 Run 记录：Definition 版本、模型、prompt hash、工具调用、引用、token、成本、延迟。
- 按租户/学段/学科做质量看板。
- 离线评测集：教材问答、作业辅导、安全拒答、引用准确、Directive 执行。
- 灰度：先一个租户/一个学科/一个 Definition 版本，再放量。
- 失败样本可回放，但生产儿童数据不出域。

### 3.9 安全与合规

- 儿童数据最小化、加密存储、传输加密。
- 数据驻留、保留期限、导出/删除。
- 家长同意与授权记录。
- 专家不做医学/心理诊断，不给排名、羞辱、焦虑话术。
- 老师不直接给作业/测试最终答案，不贴标签。
- 跨租户检索、跨租户缓存是红线。

---

## 4. 数据模型（草案）

### 4.1 租户与身份

```sql
tenants(id, name, type, status, created_at)
tenant_members(tenant_id, user_id, role, status)
```

### 4.2 Agent 定义与实例

```sql
agent_definitions(
  id, tenant_id, type,             -- tutor | advisor
  subject, stage, name, profession, description,
  system_prompt, expertise,        -- expertise JSON
  tool_policy, output_policy, model_policy,
  source, status, created_at, updated_at
)

agent_definition_versions(
  id, definition_id, version, snapshot, created_at
)

agent_instances(
  id, tenant_id, learner_id, subject, definition_id,
  definition_version_id, memory_namespace,
  status, created_at, updated_at
)
```

### 4.3 线程与消息

```sql
agent_threads(
  id, tenant_id, learner_id, agent_instance_id,
  title, status, definition_version_id,
  last_message_at, created_at, updated_at
)

agent_thread_summaries(
  id, thread_id, from_message_id, to_message_id,
  summary, token_count, created_at
)

agent_messages(
  id, thread_id, role, content, citations, meta,
  run_id, created_at
)
```

### 4.4 运行与事件

在现有 `agent_runs` / `agent_events` 上扩展：

```sql
ALTER TABLE agent_runs ADD COLUMN tenant_id TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN agent_instance_id TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN thread_id TEXT NOT NULL DEFAULT '';
ALTER TABLE agent_runs ADD COLUMN definition_version_id TEXT NOT NULL DEFAULT '';
```

### 4.5 专家方针

```sql
expert_directives(
  id, tenant_id, learner_id, subject,
  created_by, definition_version_id,
  goal, focus_skills, strategy, cadence, duration_days,
  success_criteria, boundaries, status,
  effective_from, effective_to,
  approved_by, approved_at, created_at, updated_at
)
```

### 4.6 记忆与用量

- 复用 `learner_facts`、`learner_skill_state`、`learning_evidence`。
- 新增 `agent_memory_events`（谁在什么时候写入/修改/删除了哪条记忆）。
- 新增 `agent_usage`（tenant/learner/run/model/token/cost）或从 `agent_runs` 聚合。
- 新增 `agent_quotas`（tenant/learner/day/token/cost/tool_calls）。

---

## 5. API 草案

```text
POST   /api/agent/threads
POST   /api/agent/threads/:id/messages      -- 流式
POST   /api/agent/threads/:id/summarize
POST   /api/agent/threads/:id/close
GET    /api/agent/threads/:id
GET    /api/agent/instances/:id/context
POST   /api/agent/expert/directives          -- 专家生成方针
POST   /api/agent/expert/directives/:id/approve
POST   /api/agent/expert/directives/:id/revoke
GET    /api/agent/runs/:id
GET    /api/agent/runs/:id/events
```

所有接口从会话/Token 解析 `tenant_id`、`user_id`、`role`，不接受客户端直接传 tenant_id 作为授权依据。

---

## 6. 关键流程

### 6.1 专家诊断与方针

1. 家长/教师提出跨学段问题。
2. 专家读取孩子长期画像、各学段表现、课标/大纲。
3. 专家输出诊断、教育方针、一周方案、家长沟通建议。
4. 家长/教师确认或调整。
5. 生成 `expert_directive`，状态 `approved`。

### 6.2 交接

1. 编排器校验租户、孩子、学科、老师授权。
2. 绑定 `definition_version`，创建/更新 `agent_instance` 的 active directive。
3. 通知老师 Agent：下一次 Run 加载该 Directive。
4. 记录审计事件：谁批准、何时生效、有效期。

### 6.3 老师执行

1. 孩子提问/作业卡住。
2. 老师加载 Directive + 孩子记忆 + Thread 摘要 + 最近消息。
3. 调用 `kb_search` / `read_textbook_page` / `get_learner_context`。
4. 对孩子输出引导、追问、下一步；不直接给答案。
5. 写回掌握度、错因、引用、Run 事件。

### 6.4 数据回流与复盘

1. 汇总老师执行数据：完成率、掌握度变化、错因、引用。
2. 回流给专家（摘要 + 证据，不传原始对话全文）。
3. 专家判断：继续、调整、结束。
4. 生成下一份 Directive 或关闭。

---

## 7. 分阶段落地

### P0：租户与边界（先做）

- 盘点所有表，设计 `tenant_id` / `school_id` / `user_id`。
- 决定数据库策略：PostgreSQL + RLS 优先；SQLite 则一租户一库。
- 改 `visibleToAdmin`，区分平台管理员与租户管理员。
- 威胁模型：跨租户泄漏、儿童隐私、工具滥用。
- 验收：任意 API 不能跨租户读取；越权测试通过。

### P1：Agent 三层模型 + 持久线程

- `agent_definitions` / versions；把 `ai_teacher_skills` 迁移为 Definition。
- `agent_instances`；`agent_threads` / summaries / messages。
- 扩展 `agent_runs` 关联 tenant/instance/thread/version。
- 把 `teaching/agent.js` 从进程内迁到 Worker；工作目录按租户/孩子/Run 隔离。
- 验收：同一孩子多轮对话可恢复；不同孩子上下文不串；重启后线程仍在。

### P2：专家 → 老师通道 + 记忆 + 工具治理

- `expert_directives` schema、审批、生效/失效。
- 老师加载 Directive；专家读回流数据。
- 记忆写入规则、压缩、清空、导出。
- 工具注册表、allowlist、读写权限、审计。
- 配额与成本计量。
- 验收：专家方针可被老师执行；数据可回流；预算超限可阻断。

### P3：评测与运营

- 离线评测集、回归测试、灰度。
- 质量/成本/延迟看板。
- 家长可见的“老师做了什么”审计视图。
- 数据保留、导出、删除流程。
- 验收：引用准确率、安全违规率、成本/孩子/天达标。

### P4：更高自主性

- 多步规划、主动生成练习、长期学习计划。
- 多 Agent 协作（学科老师 + 规划师 + 教研员）。
- 前提：P2/P3 的权限、评测、成本护栏已稳定。
- **已落地 L1 引导式自主、L2 自动排练习与 L3 协作基础版**：规划师拆周计划 → 教研员检查 → 家长批准 → 老师按步骤主动出练习 → 孩子答题 → 自动推进；支持按学期绑定的 1-8 周长期计划、题目家长预览确认、家长日报与规划师/老师/教研员独立 Definition + 协作线程。详见 [P4-autonomy.md](P4-autonomy.md)。
- **AI 教育专家**已改为独立 `expert` Definition，支持新建、编辑、导入 Skill；孩子工作台原「老师对话」明确为家长 ↔ AI 老师的协作台。
- 模型间自主协商、完整学期计划与动态作息排课仍待后续。

---

## 8. MVP 边界

建议 MVP 只做：

1. 一个租户/一个孩子/一个学科。
2. Definition 版本化 + Instance + Thread + Run。
3. 老师 Agent 持久线程，能恢复上下文。
4. 专家生成一份 Directive，家长确认后老师执行。
5. 老师读记忆/教材，写回掌握度与引用。
6. `agent_runs` 记录成本、引用、状态。
7. 不做多 Agent 协作、不做自主规划、不做跨租户分析。

---

## 9. 风险与对策

| 风险 | 对策 |
|---|---|
| 跨租户泄漏 | `tenant_id` + RLS/仓储层 + 越权测试；KB/缓存/对象存储分区 |
| 记忆污染 | 证据、置信度、家长确认；写入审计；可回滚 |
| 提示词注入 | 检索内容视为数据；工具 allowlist；输出后检 |
| 成本失控 | 配额、最大轮数、模型路由、缓存、超限阻断 |
| 儿童安全 | 儿童端输出策略；不贴标签、不排名、不替代医疗/心理 |
| 长会话膨胀 | 摘要 + 归档 + 检索；不把全文塞回模型 |
| 多实例并发 | 分布式锁/队列；per-learner 串行写 |
| 模型错误 | 离线评测、引用校验、失败回退、人工复核 |

---

## 10. 验收指标

**隔离**

- 跨租户读取 = 0。
- 越权工具调用 = 0。

**质量**

- 教材引用准确率 ≥ 95%。
- 作业/测试答案泄漏 = 0（评测集）。
- Directive 执行率、家长采纳率。

**学习效果**

- 目标技能掌握度提升。
- 同类题正确率提升。
- 完成率/连续学习天数。

**成本与稳定性**

- 每次 Run 成本、每个孩子每天 token。
- p95 延迟、Run 成功率、超时率、取消率。

**安全**

- 儿童安全违规 = 0。
- 敏感事实未经确认写入 = 0。

---

## 11. 待决策

1. **数据库**：PostgreSQL + RLS，还是继续 SQLite 一租户一库？
2. **Worker**：继续进程内 PI，还是独立 Worker/容器？
3. **专家工具范围**：只读孩子数据 + 课标，还是也读老师线程摘要？
4. **专家权限**：只能“提议 Directive”，还是可以在家长预授权下直接生效？
5. **记忆保留**：线程原文保留多久？摘要保留多久？删除策略？
6. **多老师记忆**：孩子级事实共享，学科记忆隔离，边界怎么定？
7. **计费**：按孩子/按 token/按功能包，如何与配额绑定？

---

## 12. 一句话总结

**AI 老师是“把课教好”的执行 Agent，AI 教育专家是“把决定做对”的顾问 Agent；底层共用 Definition / Instance / Thread / Run / Memory / Tools，产品上保持两个角色、两套权限、两套评测。专家通过结构化的教学方针指导老师，老师通过掌握度和错因回流数据，形成闭环。**
