# P4 更高自主性：长期计划、多 Agent 协作与 L2 自动排练习

> 对应《AI 老师 Agent 平台方案》P4：多步规划、主动生成练习、长期学习计划。
> 日期：2026-12-03
>
> 当前已落地 L1 引导式自主、L2 自动排练习基础版，以及规划师/学科老师/教研员独立 Definition 与协作线程。
> 多 Agent 的模型间对话与自我修正仍保留在后续。

## 1. 自主性范围

P4 不直接把“决定权”交给模型，而是按自主级别逐步放开：

| 级别 | 名称 | Agent 能做什么 | 家长角色 | 当前状态 |
| --- | --- | --- | --- | --- |
| L0 | 回答式 | 在对话中回答、讲解、检索教材 | 随时查看 | 已有 |
| L1 | 引导式自主 | 规划师拆步骤；老师按当前步骤生成练习；孩子完成后自动推进下一步 | 批准计划、暂停/继续 | **已落地** |
| L2 | 监督式自主 | 已批准计划可开启自动排练习，按每日额度衔接下一步；家长看日报与异常 | 开关自动排练习、看日报 | **基础版已落地** |
| L3 | 协作式自主 | 规划师、学科老师、教研员使用独立 Definition，在协作线程里接力 | 目标与边界审批 | **协作基础版已落地**；模型间自主协商待后续 |

本次按 L1 → L2 → L3 的顺序落地：

- 儿童场景下，“主动出题”必须先有家长批准的计划边界。
- 计划、练习、答题、证据回流、步骤推进形成可验证的闭环。
- 自动排练习有每日额度与单步上限，避免 Agent 无限消耗模型成本。
- 多 Agent 先用独立 Definition 与协作线程固定角色，不急着让模型互相辩论。

## 2. 数据模型

新增计划、步骤、练习任务与协作线程/消息五张表（`server/src/agentPlatform/schema.js`）：

> 代码与数据表里仍叫 `step`；家长界面统一显示为「学习环节」，避免被误解成天数或题数。

### `agent_plans`

- 所属租户、孩子、学科
- `goal`、`source`（`expert_directive` / `planner`）
- `source_directive_id`：来自哪份专家方针
- `planner_definition_id` / `teacher_definition_id`
- `status`：`draft` / `active` / `paused` / `done`
- `autonomy_level`：`guided` / `scheduled`
- `plan_type`：`short` / `long`
- `weeks`：计划跨度（1-8 周）
- `grade` / `term`：计划绑定的学期
- `horizon_days`
- 创建人、批准人、批准/暂停/完成时间

### `agent_plan_steps`

- 序号、所属周、标题、重点技能、执行动作、完成标准
- `practice_target`：本步骤目标练习量
- `practice_generated` / `practice_completed`
- `status`：`pending` / `active` / `done`

### `agent_practice_tasks`

- 计划、步骤、孩子、学科
- `question_ids`：本批生成的题目
- `target_count` / `completed_count`
- `source`：`manual` / `scheduler`
- `credited`：防止重复计入步骤进度
- `status`：`draft` / `assigned` / `completed`

### `agent_collab_threads` / `agent_collab_messages`

- 每个计划一条协作线程
- `role`：`planner` / `teacher` / `reviewer` / `parent` / `system`
- 每条消息记录 `definition_id`、内容、元数据与时间

## 3. 闭环

```text
专家方针 + 薄弱点
      ↓
规划师拆成按周步骤（草案）
      ↓
家长批准
      ↓
老师按当前步骤生成练习（进入孩子端练习队列）
      ↓
孩子答题
      ↓
练习证据回流掌握度 / 错因
      ↓
任务完成 → 步骤完成 → 自动推进下一步
      ↓
全部步骤完成 → 计划完成
```

### 计划生成

`generatePlan()`：

- 优先读取当前生效的 `expert_directive`，用它的 `focusSkills` 作为步骤重点。
- 没有方针时，用 `learner_skill_state` 中掌握度最低的技能。
- 每周固定 3 步：
  1. 找回起点：复述方法 + 基础题
  2. 变式练习：变式题 + 错因复述
  3. 迁移复盘：综合题 + 讲清步骤
- 支持 1-8 周：`weeks > 1` 时生成 `weeks × 3` 步的长期计划，步骤按周分组。
- 计划先落 `draft`，不会自动执行。
- 同一孩子同一学科已有 `draft/active/paused` 计划时拒绝重复生成。

### 长期计划

- `plan_type=long`、`weeks=1-8`、`horizon_days=weeks×7`（可覆盖）。
- 每周 3 步，复用同一套批准、暂停、练习、回流逻辑。
- 步骤记录 `week`，UI 按周分组展示。
- 不新增第二套长期计划表，避免计划/步骤/练习三套状态分裂。

### 批准与推进

- `approvePlan()`：草案 → 运行，第一步自动成为当前步骤。
- `pausePlan()` / `resumePlan()`：家长随时暂停；继续时若没有当前步骤，自动激活下一个待开始步骤。
- `activatePlanStep()`：没有当前步骤时，家长可手动切换。
- `deletePlan()`：只允许放弃草案，运行中的计划不能直接删。
- `setPlanAutonomy()`：在 `guided` / `scheduled` 间切换自动排练习。

### 主动练习

`generateStepPractice()`：

- 只允许当前步骤、计划运行中时生成。
- 每批 1-10 题，默认 5 题。
- 单步骤累计生成量不超过 `practice_target * 2`，防止无限出题。
- 支持 `source=manual`（家长触发）与 `source=scheduler`（L2 自动排练习）。
- 复用既有 `generateQuiz()`：
  - 走当前模型供应商；
  - 自动带入孩子年级、教材版本、薄弱点；
  - 题目写入 `questions`，直接进入孩子端「练习」。
- 生成失败不留下半成品任务。
- 手动生成先进入 `draft`，家长预览确认后才变成 `assigned`；
  孩子端练习队列只读取非 `draft` 任务，确认前看不到题目。

### 答题回流

`POST /learners/:id/attempts` 在原有答题逻辑后调用 `syncPracticeTaskProgress()`：

- 检查本孩子在途主动练习任务。
- 统计已作答题目数。
- 整批完成后任务标记完成，步骤累计完成题量。
- 达到步骤目标后步骤完成，自动激活下一步。
- 最后一步完成，计划标记 `done`。
- `credited` 保证重复同步不会重复计数。

### 与既有学习引擎的关系

- 不新建题库：复用 `questions` / `attempts`。
- 不新建掌握度模型：复用 `recordPracticeEvidence()` 与 `learner_skill_state`。
- 主动练习与孩子自己发起的练习走同一套批改、错题归集与复习调度。

### 与作业的关系

- **学习计划**：长期拆解“这周学什么、按什么顺序学”，产出短练习，进入孩子端「练习」。
- **作业**：需要提交、批改、反馈的任务，有独立的作业记录和 AI 辅导。
- 计划生成的练习不会自动变成作业；家长可另行在作业页布置作业。
- 计划页面明确提示这层关系，并提供「去作业页」入口。

## 4. L2 自动排练习

`runPlanScheduler()`：

- 只扫描 `status=active` 且 `autonomy_level=scheduled` 的计划。
- 当前步骤已有 `assigned` 任务时跳过，避免重复布置。
- 每日额度：每个孩子最多 2 批 / 12 题自动练习。
- 每周额度：每个孩子最多 10 批 / 60 题自动练习。
- 单批默认 5 题，且不超过步骤剩余上限。
- 步骤完成后，下一次调度自动为下一步生成练习。
- 调度失败写回错误，不生成半成品任务。
- 服务启动后每 30 分钟扫描一次（`AGENT_SCHEDULER_INTERVAL_MS` 可覆盖）；
  也可通过 `POST /api/agent-platform/scheduler/run` 手动触发。

### 家长日报

`buildDailyReport()`：

- 今日答题数、正确数、正确率。
- 练习任务总数、已完成、待完成、题量。
- 自动排练习批次数、题量、完成数。
- 今日完成步骤。
- 计划进度与当前步骤。
- 本周累计答题、自动批次数、完成步骤。
- `needsAttention`：有暂停计划或待完成任务时提示。

## 5. 多 Agent 角色

L3 协作基础版：不是让多个模型自由辩论，而是先把角色、Definition 和协作线程固定下来：

- **规划师**：独立 `agent_definitions.type='planner'`，负责拆周计划与步骤。
- **学科老师**：`type='tutor'`，按步骤出练习；计划记录 `teacher_definition_id`。
- **教研员**：独立 `type='reviewer'`，检查步骤完整性、练习量、专家方针与儿童安全边界。
- 每个计划一条 `agent_collab_threads`，消息按 `planner/teacher/reviewer/parent` 记录。
- 规划师提出计划 → 教研员检查 → 学科老师接手 → 家长批准 → 老师出题 → 老师回流步骤完成。
- 专家方针仍由 `expert_directives` 管理，不由 Agent 自行修改。
- 教研检查为确定性规则；P3 的评测集/质量看板作为离线质量层继续保留。

## 6. API

```text
GET    /api/agent-platform/learners/:id/plans?subject=数学
POST   /api/agent-platform/learners/:id/plans          # 生成草案（weeks=1-8，带 grade/term）
GET    /api/agent-platform/learners/:id/plans/daily-report?date=YYYY-MM-DD
GET    /api/agent-platform/plans/:id
GET    /api/agent-platform/plans/:id/collaboration
PUT    /api/agent-platform/plans/:id/autonomy         # guided / scheduled
POST   /api/agent-platform/plans/:id/approve
POST   /api/agent-platform/plans/:id/pause
POST   /api/agent-platform/plans/:id/resume
POST   /api/agent-platform/plans/:id/sync              # 手动同步练习进度
DELETE /api/agent-platform/plans/:id                   # 仅草案
POST   /api/agent-platform/plans/:id/steps/:stepId/activate
POST   /api/agent-platform/plans/:id/steps/:stepId/practice
GET    /api/agent-platform/plans/:id/tasks/:taskId/questions
POST   /api/agent-platform/plans/:id/tasks/:taskId/approve
POST   /api/agent-platform/plans/:id/tasks/:taskId/discard
POST   /api/agent-platform/scheduler/run               # 手动触发自动排练习
```

`POST .../practice` 参数：

```json
{ "count": 5 }
```

`POST .../plans` 额外参数：

```json
{ "subject": "数学", "weeks": 4 }
```

## 7. UI

孩子工作台「教学 → 学习计划」新增 `ChildLearningPlan`：

- 顶部按学期（复用学期切换条）和学科筛选；选择学科与计划跨度（1/2/4/8 周），生成计划草案。
- 展示计划来源（专家方针 / 规划师）、绑定老师、按周分组的步骤。
- 顶部「当前要做」卡：草案批准 / 当前环节出题 / 暂停继续。
- 题目先进入待确认队列，家长可查看题干、选项、正确答案和解析，确认后才发给孩子。
- 运行中：暂停、刷新进度、开启/关闭自动排练习；当前环节可生成 3/5/8/10 题练习。
- 每步显示重点技能、动作、完成标准、练习完成进度。
- 练习任务显示题量、已做数量、来源（手动/自动）、完成状态。
- 今日学习日报：答题、正确率、任务、自动批次、完成步骤。
- 多 Agent 协作卡：规划师/老师/教研员 Definition 与消息时间线。
- 计划完成后可生成下一轮。

练习本身仍在孩子端既有「练习」页完成，不新增第二套答题界面。

## 8. 安全与成本护栏

- 计划必须家长批准才执行。
- 同一学科只允许一个进行中的计划。
- 每步练习量硬上限 = 目标题量 × 2。
- 单批题量上限 10。
- 自动排练习每个孩子每天最多 2 批 / 12 题，每周最多 10 批 / 60 题。
- 当前步骤已有在途任务时不重复出题。
- 计划暂停后不能生成练习。
- 只有当前步骤能生成练习；不能跳过步骤。
- 草案可放弃，运行中不能直接删除。
- 所有计划/批准/暂停/步骤完成/自动排练习写 `learning_events`。
- 租户隔离：计划、步骤、练习任务、协作线程均按 `tenant_id` 查询。
- 主动练习复用既有 AI 用量统计，模型成本可在「AI 用量」查看。

## 9. 验证

新增 `scripts/agent-plan-smoke.mjs`，**90 项通过**：

- 草案生成、3 步骤、方针优先级、老师定义绑定、引导式级别
- 计划列表与租户隔离
- 草案阶段禁止出题、同科重复计划拦截
- 批准、第一步激活、重复批准拦截
- 非当前步骤禁止出题
- 主动练习入库、任务记录、题目进入孩子端题库
- 未答题不完成任务
- 答题后任务完成、步骤完成、自动推进下一步
- 重复同步不重复计数
- 三步全部完成后计划完成
- 练习量硬上限
- 无方针时按薄弱点生成
- 暂停/继续、暂停后禁止出题
- 暂停期间完成既有练习：只累计进度不推进，继续时补收并进入下一步
- 草案放弃、运行中不可删除
- 模型不可用时出题失败且不产生半成品任务
- 4 周长期计划：12 步、按周分组、28 天跨度
- 规划师/学科老师/教研员独立 Definition
- 协作线程包含规划师、教研员、老师发言，教研检查通过
- 自动排练习：初批生成、在途任务不重复、步骤完成后衔接下一步
- 每日 2 批 / 12 题额度
- 家长日报：答题、正确率、任务、自动批次、完成步骤、长期计划进度
- 自动排练习：在途任务不重复、步骤完成后衔接下一步、每日/每周额度
- 家长日报包含本周累计
- 计划绑定生成时的年级/学期，按学期筛选
- 家长可预览题目、正确答案与解析
- 待确认题目不会出现在孩子端练习队列
- 家长确认/放弃练习任务
- 自动出题写入协作线程、协作线程租户隔离

`scripts/agent-platform-smoke.mjs` 扩展到 **159 项**，新增 HTTP 端到端闭环：

- 计划草案/列表/重复生成拦截
- 批准、暂停、继续
- 无模型时主动出题返回 503
- 手动同步
- 配置模型后生成练习
- 练习进入孩子端练习队列
- 孩子逐题作答
- 答题后步骤自动完成、下一步自动激活
- 练习任务自动完成
- 生成 2 周长期计划
- 读取多 Agent 协作线程与独立 Definition
- 开启自动排练习、手动触发调度器
- 读取家长日报

回归：

- `agent-eval-smoke`：44 项通过
- `agent-p1-smoke`：15 项通过
- `teaching-agent-smoke`：11 项通过
- `tenant-isolation-smoke`：30 项通过
- `agent-runs-smoke`：18 项通过
- `agent-supervisor-smoke`：14 项通过
- `reading-detail-smoke`：14 项通过
- `preschool-smoke`：34 项通过
- `media-study-smoke`：14 项通过
- `npm run build` 通过

## 10. 尚未完成

- 长期计划最多 8 周，尚未覆盖完整学期与跨学科协调。
- L2 调度器默认 30 分钟扫描一次，没有按具体作息时间窗排课。
- 自动排练习只按“是否有在途任务 + 每日额度”判断，没有按孩子当天可用时长动态调整。
- 多 Agent 目前是独立 Definition + 协作线程的消息接力，没有模型间自主协商或投票。
- 教研评审是确定性规则，没有调用教研员 Definition 做 LLM 评审。
- 步骤拆分仍是确定性模板，没有让模型基于证据生成更细的步骤。
- 练习完成只按“作答过”计数，没有按正确率设门槛；掌握度回流已发生，但步骤完成不要求达标。
- 没有计划级成本预算；目前依赖单步题量上限、每日额度与既有 AI 用量统计。
- 没有对“主动练习”单独做 P3 评测集。

## 11. 下一步

1. 按作息时间窗与孩子可用时长动态排练习。
2. 步骤完成加入正确率/掌握度门槛。
3. 计划级 token/成本预算与超限暂停。
4. 教研员用独立 Definition 做 LLM 评审，规划师/老师/教研员多轮协商。
5. 完整学期计划与跨学科协调。


## 12. 教育专家 Agent 与老师协作补充

### 教育专家 Skill 管理

- 教育专家不再使用硬编码的 `PARTNER_PERSONAS`，而是落在 `agent_definitions(type='expert')`。
- 每个专家有独立 Definition、版本、头像和 Skill 提示词。
- AI 老师/专家默认按学科或角色映射到本地 AI 生成人像；管理页支持上传并裁剪方形头像。
- 支持新建、编辑、导入 SKILL.md；导入支持 YAML frontmatter / 一级标题。
- 后台「管理 → AI 教育专家」统一管理 Skill；卡片直接显示已分配孩子，并可在卡片上分配/取消。
- 孩子页「AI 教育专家」内提供授权勾选和「管理 / 授权」入口。
- 孩子页「AI 教育专家」只显示已授权专家。
- 专家对话线程继续使用 `partner_threads`，`persona_key` 指向专家 Definition。
- 专家的 Skill 修改生成新版本，不覆盖旧对话。

### 老师协作视角

- 孩子工作台的「老师对话」改名为「老师协作」。
- 该页面是**家长/管理员 ↔ AI 老师**的协作台，不是孩子端聊天。
- 后端提示词明确当前说话人是家长，回复面向成人，不再把孩子当作当前对话对象。
- 孩子端另有自己的学习对话；两套上下文不混用。
