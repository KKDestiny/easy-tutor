# P1 Agent Worker 运行时实施记录

> 对应《AI 老师 Agent 平台方案》P1：teaching/agent.js 迁到隔离 Worker，工具权限 allowlist、每孩子并发锁与配额计量。
> 日期：2026-12-03

## 1. 已落地

### 1.1 隔离 Worker

- `runTeachingAgent` 默认通过 `runTeachingAgentIsolated()` 启动独立子进程执行。
- 新增 [workerClient.js](../../../server/src/agent/workerClient.js)：
  - `fork` 独立 Node 进程
  - IPC 发送一次 run 任务
  - 180 秒超时，超时 SIGKILL
  - 收集 stderr，失败时返回 `agent_worker_failed`
  - 返回结果带 `workerPid`，可验证确实在子进程执行
- 新增 [teachingWorker.js](../../../server/src/agent/worker/teachingWorker.js)：
  - 只接受一次 `run` 消息
  - 学校空间调用 `applyModeDb('school')`
  - 执行 `runTeachingAgentInProcess()`，回传结果后退出
- `runTeachingAgentInProcess()` 保留作为核心执行函数，便于本地调试与测试。
- 设置 `AGENT_TEACHING_WORKER=off` 可回退进程内模式。

### 1.2 工作目录隔离

- Agent 工作目录从全局 `data/agent-home` 改为：
  `data/agent-home/runs/<tenant_id>/<learner_id>/<run_id>`
- 每次 run 结束删除该目录；Worker 崩溃时由租约/后续清理兜底。
- 模型配置/认证仍使用全局 `data/agent-home`，不随 run 删除。

### 1.3 工具权限 allowlist

- [tools.js](../../../server/src/teaching/tools.js) 新增：
  - `TEACHING_TOOL_REGISTRY`：`kb_search`、`read_textbook_page`、`get_learner_context`
  - `resolveTeachingTools(input)`：数组或 `{ allowedTools }`，过滤未注册工具
  - `buildTeachingTools({ allowedTools })`：只构建允许的工具
- `runTeachingAgentInProcess()` 接受 `allowedTools` / `toolPolicy`；空 allowlist 直接抛 `tools_not_allowed`。
- 工具查询接入租户：
  - `kb_search` → `kbRetrieve({ tenantId })`
  - `read_textbook_page` 教材回退查询带 `tenant_id`
  - `kbRetrieve` / `retrieveCards` 增加租户过滤

### 1.4 每孩子并发锁

- 新增 [locks.js](../../../server/src/agent/locks.js)：
  - `agent_locks(tenant_id, learner_id, owner, acquired_at, expires_at)`
  - `BEGIN IMMEDIATE` 原子抢锁
  - 租约 120 秒，可等待（默认 15 秒）；超时抛 `agent_busy`
  - 释放时校验 owner，避免误删别人的锁
- 教学 Agent 在锁内执行；平台线程 `sendThreadMessage` 也走同一把锁。
- 同一孩子并发进入被拒绝；不同孩子可并行。

### 1.5 配额计量

- 新增 `agent_quotas(tenant_id, learner_id, period_key, runs, prompt_tokens, completion_tokens, cost, updated_at)`。
- 新增 [quota.js](../../../server/src/agent/quota.js)：
  - 默认策略：100 次/天、200k prompt tokens、100k completion tokens、$1/天
  - `reserveAgentRun()`：运行前预占次数，超限抛 `agent_quota_exceeded`
  - `addAgentUsage()`：运行后累计 token / 成本
  - `getAgentQuota()`：查询当天用量
  - 策略可通过系统设置 `agent_quota` 覆盖
- 教学 Agent：锁内先预占，再执行；失败也计数；token 在 finally 累计。
- Agent 平台线程：发送消息前预占运行次数。
- QA 路由遇到 `agent_quota_exceeded` / `agent_busy` 返回 429，不再回退到无配额的 native 回答。

## 2. 验证

新增 [scripts/agent-p1-smoke.mjs](../../../scripts/agent-p1-smoke.mjs)：**15 项通过**

- 工具 allowlist 只保留注册工具
- 空 allowlist 不构建工具，教学 Agent 启动前被拒绝
- `buildTeachingTools` 只生成允许的工具
- 同一孩子并发锁 `agent_busy`
- 锁释放后可重新获取
- 不同孩子可并行
- 每日次数配额：第一次成功、第二次拒绝
- token 超限后拒绝新运行
- 配额按孩子隔离
- 次数配额耗尽时，教学 Agent 在调用模型前被拒绝

Worker 验证：

- [scripts/teaching-agent-smoke.mjs](../../../scripts/teaching-agent-smoke.mjs)：**11 项通过**
- 新增断言：`workerPid !== process.pid`，确认教学 Agent 在独立 Worker 进程执行
- 工具调用、token 累计、引用、知识卡注入、run 用量均正常

回归：

- `agent-platform-smoke`：52 项通过
- `tenant-isolation-smoke`：30 项通过
- `agent-runs-smoke`：18 项通过
- `agent-supervisor-smoke`：14 项通过
- `reading-detail-smoke`：14 项通过
- `preschool-smoke`：34 项通过
- `media-study-smoke`：14 项通过

## 3. 尚未完成

- **Worker 是每次 fork 一个进程，不是常驻 Worker Pool**：启动开销较高，缺少预热/复用/并发上限。
- **不是容器/沙箱级隔离**：Worker 仍有宿主文件系统与 DB 访问权限，只是进程级隔离。
- **工具仍在 Worker 内直连 DB**：没有独立工具服务或只读代理；跨租户安全依赖工具内的 tenant 过滤。
- **工具 allowlist 还没有 UI/Definition 绑定**：`ai_teacher_skills` 没有 `tool_policy` 字段，当前默认全开；Agent 平台 Definition 的 `tool_policy` 已预留但未接入教学 Agent。
- **配额策略是全局设置**：没有租户级配额管理界面；native chat 路径只计运行次数，没有 token/成本计量。
- **没有 Worker 重试/死信/取消**：超时直接 kill；没有断点续跑。
- **没有流式输出**：Worker 只回传最终结果。
- **没有评测与灰度**：P3 内容。

## 4. 下一步

1. Worker Pool：常驻进程 + 队列 + 并发上限 + 预热。
2. 工具策略绑定 Definition/Instance，并在管理端可配置。
3. 工具服务化：Worker 通过受限 RPC 调工具，不直连业务 DB。
4. 租户级配额策略与用量看板。
5. 容器/沙箱与网络白名单。
6. 流式事件、取消、重试与死信。
