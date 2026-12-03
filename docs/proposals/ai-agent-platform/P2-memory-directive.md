# P2 记忆写入规则与专家下一轮 Directive 实施记录

> 对应《AI 老师 Agent 平台方案》P2：记忆写入规则、清空/导出，以及 AI 教育专家读取老师回流数据生成下一轮 Directive。
> 日期：2026-12-03

## 1. 记忆写入规则

新增 [agentPlatform/memory.js](../../../server/src/agentPlatform/memory.js) 与 `agent_memory_events` 审计表。

### 规则

1. **Agent 只能写 candidate，不能自动 confirmed。**
2. 只从结构化信号推导：
   - 当前生效的 `expert_directive` 重点技能
   - 该学科掌握度低于 55% 的知识点
   - 对应知识点的 `learning_evidence`
3. **不覆盖已确认事实。** 已 confirmed 的 key 再次生成时只记 skipped，不降级、不改写。
4. **不写标签、性格、疾病、家庭情况。** value 由固定模板生成，不直接复述聊天原文。
5. 每条写入或跳过都写 `agent_memory_events`，包含 tenant、learner、thread、domain、key、value、confidence、reason、fact_id。

### 触发方式

- `POST /api/agent-platform/threads/:id/memory/candidates`
- 孩子工作台「老师对话」新增「整理记忆」按钮。
- 生成后进入 `learner_facts`，状态为 `candidate`；家长在「学习画像」确认后才会进入 AI 教学上下文。

## 2. 记忆导出与清空

### API

```text
GET    /api/learners/:id/memory/export
GET    /api/learners/:id/memory/events
DELETE /api/learners/:id/memory
```

导出内容：

- 孩子基础信息
- 全部记忆事实（含 candidate / confirmed / retired）
- 技能状态、学习证据、学习事件
- `agent_memory_events` 审计
- 教学方针
- 老师线程元数据与摘要（不含完整对话原文）

清空规则：

- 必须 `confirm: "CLEAR"`。
- 默认删除：`learner_facts`、`learner_skill_state`、`learning_evidence`、`learning_events`、`agent_thread_summaries`、`agent_memory_events`。
- 默认保留老师对话原文；`includeTranscripts: true` 时一并删除 `agent_threads`（级联消息）。
- 教学方针不清空，属于计划而非记忆。
- 操作写审计事件 `memory.clear`。

### UI

「学习画像」页新增：

- 导出记忆（JSON 下载）
- 清空记忆（输入 CLEAR 确认，可选同时删除老师对话原文）

## 3. 专家读取老师回流生成下一轮 Directive

### 回流包

新增 `buildTeacherReview({ tenantId, learnerId, subject })`：

- 老师线程：标题、消息数、最近消息、最新摘要、定义版本
- Run：状态、能力、token、成本
- 学习证据：最近 20 条
- 技能状态：掌握度、错因
- 薄弱点：mastery < 55%
- 已确认记忆事实
- 当前 / 历史教学方针

API：

```text
GET /api/agent-platform/learners/:id/review?subject=数学
```

### 下一轮 Directive 草案

`draftDirective()` 现在会自动调用 `buildTeacherReview()`：

- `origin`: `teacher_review`（有老师数据）或 `expert_thread`
- 目标：有上一轮方针时生成「在上一轮基础上，根据老师反馈调整」
- 重点：薄弱技能 + 上一轮方针重点，去重
- 策略：加入「参考老师最近 N 个对话、M 次执行」
- 返回 `review` 摘要：
  - 线程数、消息数、Run 数、证据数
  - 薄弱点
  - 上一轮生效方针
  - 最近线程时间

### UI

AI 教育专家「生成教学方针」弹窗：

- 显示已读取的老师反馈：对话数、消息数、执行次数
- 显示上一轮方针与薄弱点
- 家长确认后创建并批准 Directive，老师下一次对话自动加载

## 4. 验证

`agent-platform-smoke.mjs` 扩展到 **76 项**，新增：

- 从老师对话生成记忆候选
- 候选来自方针重点
- 候选写入 `learner_facts`，状态 candidate
- 记忆写入有 `agent_memory_events` 审计
- 家长确认候选后可正常确认
- 再次生成时已确认事实不降级
- 专家草案标记 `origin=teacher_review`
- 专家读取老师线程、消息、上一轮方针、薄弱点
- 记忆导出包含事实、方针、线程摘要
- 清空记忆后事实为 0
- 默认清空保留老师对话原文

回归：

- `agent-p1-smoke`：15 项通过
- `teaching-agent-smoke`：11 项通过
- `tenant-isolation-smoke`：30 项通过
- `agent-runs-smoke`：18 项通过
- `agent-supervisor-smoke`：14 项通过
- `reading-detail-smoke`：14 项通过
- `preschool-smoke`：34 项通过
- `media-study-smoke`：14 项通过
- `npm run build` 通过

## 5. 尚未完成

- 记忆候选生成仍是规则/固定模板，没有用 LLM 从对话中抽取更细的事实。
- 清空记忆默认保留老师对话原文；如果生产要求“删记忆即删对话”，需要租户级策略。
- 没有记忆保留期限、自动归档、单条导出。
- 专家下一轮 Directive 仍是确定性生成，没有调用 LLM 做诊断/拆解。
- 没有周期复盘任务（定时读取老师回流并生成下一轮 Directive）。
- 没有 P3 的评测、灰度、质量看板。

## 6. 下一步

1. 用 LLM 生成更细的候选事实，但继续只写 candidate。
2. 周期复盘：按 Directive 到期自动生成下一轮草案。
3. 记忆保留期限与自动归档。
4. 记忆导出格式版本化与导入恢复。
5. P3 评测与灰度。
