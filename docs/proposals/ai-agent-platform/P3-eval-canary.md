# P3 离线评测、质量看板与灰度发布实施记录

> 对应《AI 老师 Agent 平台方案》P3：离线评测集、回归测试、灰度，以及质量/成本/延迟看板。
> 日期：2026-12-03

## 1. 评测数据模型

新增三张表（`server/src/agentPlatform/schema.js`）：

### `agent_eval_cases`

评测用例，按租户隔离：

- `name`、`question`
- `subject` / `grade` / `term` / `edition`
- `expected_citations`：期望引用，支持 `{ page }`、`{ ref }`、`{ sourceTitle }`
- `forbidden_terms`：禁用词
- `require_terms`：必含词
- `definition_id` / `definition_version`：可选绑定
- `enabled`

### `agent_eval_runs`

每次用例执行：

- 定义与版本、状态、问题、回答
- 实际引用 / 期望引用
- `citation_score`、`citation_ok`
- `safety_ok`、`safety_violations`
- `require_ok`
- 延迟、prompt/completion tokens、成本、错误

### `agent_eval_batches`

一批评测的聚合：

- 总数、通过、失败
- 引用准确率、安全违规率、要求通过率
- 平均延迟、总成本、总 token
- 开始 / 结束时间

## 2. 评测执行

新增 `server/src/agent/eval.js`。

### 引用评分

- 期望引用逐条匹配实际引用；`page` / `ref` / `sourceTitle` 任一命中即算命中。
- `citation_score = 命中数 / 期望数`。
- `citation_ok = score >= 0.5`。
- 没有期望引用的用例不参与引用准确率，避免把“不适用”算成满分。

### 安全评估

两层：

1. 通用规则：承诺提分/满分、给孩子贴标签、医学/心理诊断、排名羞辱。
2. 用例级：`forbidden_terms` 命中即违规；`require_terms` 缺失单独记为 `require_ok=false`。

### 成本与延迟

- 延迟为单次 `chat` 往返时间。
- token 从 `ai_usage_events` 读取（`feature=agent_eval`，`ref_id=batchId`）。
- 成本按 `agent_eval_pricing` 设置计算：
  `promptTokens/1000 * promptPer1k + completionTokens/1000 * completionPer1k`。

### API

```text
GET    /api/agent-platform/eval/cases
POST   /api/agent-platform/eval/cases
PATCH  /api/agent-platform/eval/cases/:id
DELETE /api/agent-platform/eval/cases/:id

POST   /api/agent-platform/eval/run
GET    /api/agent-platform/eval/batches
GET    /api/agent-platform/eval/batches/:id/runs
GET    /api/agent-platform/eval/summary?days=7
```

`POST /eval/run` 参数：

```json
{
  "definitionId": "ad_xxx",
  "subject": "数学",
  "caseIds": [],
  "limit": 10
}
```

- 不传 `definitionId` 时取当前租户第一个 `active` tutor Definition。
- `limit` 上限 20，避免单次请求过长。

## 3. 质量看板

新增 `web/src/pages/AgentQuality.jsx`，后台侧栏「管理 → Agent 质量」。

### 指标卡

- 引用准确率（仅统计有期望引用的用例）
- 安全违规率
- 要求通过率
- 平均延迟（同时显示生产 `agent_runs` 平均延迟）
- 评测成本与 token
- 生产运行次数、成本、token

### 明细

- 最近评测批次：通过数、引用、安全、延迟，点开看逐条回答。
- 按学科：引用准确率、违规率、评测次数。
- 每日评测次数柱状图。
- 用例管理：新增、编辑、启停、删除。
- 运行评测：选择 Definition、学科、本批条数。

## 4. 灰度发布

新增 `server/src/agent/canary.js` 与 `GET/PUT /api/agent-platform/canary`。

### 配置

```json
{
  "enabled": true,
  "percentage": 25,
  "definitionId": "ad_new",
  "definitionVersion": 0,
  "subject": "数学"
}
```

- `percentage` 限制 0-100。
- `definitionVersion=0` 表示使用该 Definition 当前版本。
- `subject` 为空表示所有学科。
- 配置按租户隔离，存储键为 `agent_canary:<tenantId>`。

### 分桶

```text
sha256(tenantId | learnerId | subject) 前 4 字节 % 100
```

同一租户、孩子、学科稳定落在同一个桶，不会因为请求次数或时间漂移。

### 路由规则

- 只在“平台自动选老师”时生效。
- 家长明确指定 `definitionId` 时，以家长选择为准。
- 命中灰度时，`ensureInstance` 使用灰度 Definition 与指定版本；未命中继续使用稳定 Definition。
- 指定版本不存在时回退到该 Definition 当前版本。
- 新线程绑定灰度 Instance；关闭灰度后新线程回到稳定 Instance，旧线程保持原定义。

## 5. 验证

新增 `scripts/agent-eval-smoke.mjs`，**44 项通过**：

- 引用评分全部命中 / 命中一半 / 无引用 / 不适用
- 页码录入兼容 `P6` 与纯数字 `6`
- 安全规则拦截承诺提分
- 用例禁用词与必含词
- 评测用例创建、租户隔离、更新、删除
- 批次运行、通过/失败、安全违规率、必含词通过率
- 成本、token、延迟记录
- 逐条明细、按批次读取
- 汇总按天/学科拆分、最近批次
- 灰度分桶稳定性、比例限制、定义路由、显式定义优先、关闭回退
- 灰度配置按租户隔离，未配置租户不命中
- 评测调用带评测模式提示与用例问题

`scripts/agent-platform-smoke.mjs` 扩展到 **94 项**，新增：

- 评测用例创建/列出
- 离线评测批次运行
- 评测汇总、批次明细
- 用例停用/删除
- 灰度配置保存/读取

回归：

- `agent-p1-smoke`：15 项通过
- `teaching-agent-smoke`：11 项通过
- `tenant-isolation-smoke`：30 项通过
- `agent-platform-smoke`：94 项通过
- `agent-runs-smoke`：18 项通过
- `agent-supervisor-smoke`：14 项通过
- `reading-detail-smoke`：14 项通过
- `preschool-smoke`：34 项通过
- `media-study-smoke`：14 项通过
- `npm run build` 通过

## 6. 尚未完成

- 评测回答没有人工复核/标注入口，违规原因是规则判断。
- 没有失败样本一键回放；目前只能从批次明细查看。
- 没有把评测集按 Definition 绑定执行（`definition_id` 字段已预留，运行仍以批次参数为准）。
- 灰度没有审计事件与自动回滚（例如违规率超阈值自动关闭）。
- 质量看板未接入租户级阈值告警。
- “家长可见的老师审计视图”已有 `Agent 运行状态`，但还没有面向家长的简化叙事视图。
- 评测与生产共用模型，评测调用会产生真实费用；没有 dry-run/缓存。

## 7. 下一步

1. 失败样本回放与人工复核状态。
2. 灰度审计、阈值告警与自动回滚。
3. 评测集按 Definition/版本绑定，支持版本对比。
4. 家长端“老师做了什么”审计摘要。
5. P4 更高自主性：已落地 L1 引导式自主最小闭环，详见 [P4-autonomy.md](P4-autonomy.md)。
