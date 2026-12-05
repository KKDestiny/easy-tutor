# AI 应用：个人网站 ↔ 易生花 对账清单

> 对账日期：2026-12-05
> 测试方式：两边各创建一个同名同简介的测试应用，写入同一份 `index.html`，用同一组操作调用后台接口，记录状态码与返回字段。
> 个人网站跑在本地隔离环境（内存 MongoDB + 本地个人网站 server），易生花跑在本地 `8099`。不写生产库。

## 已对齐

| 功能 | 个人网站 | 易生花 | 结果 |
| --- | --- | --- | --- |
| 应用列表 | `GET /apps` | `GET /ai-apps` | 200 / 200 |
| 重命名 | `PUT /:id` | `PATCH /:id` | 200 / 200 |
| 简介 | `PUT /:id` | `PATCH /:id` | 200 / 200 |
| 修改创建时间 | `PUT /:id/started-at` | 同 | 200 / 200 |
| 可见性 | `PUT /:id/visibility` | `PATCH learnerVisible` | 200 / 200 |
| 加锁 | `PUT /:id/access` | 同 | 200 / 200 |
| 密码 | `PUT /:id/passwords` | 同 | 200 / 200 |
| AI 生成声明 | `PUT /:id/ai-notice` | 同 | 200 / 200 |
| 分组创建/改名/排序/删除 | `/groups` | `/groups` | 基本对齐（易生花创建响应结构不同） |
| 版本列表 | `GET /:id/versions` | 同 | 200 / 200 |
| 部署 / 下线 | `POST deploy/offline` | 同 | 200 / 200 |
| 对话数据统计 | `GET /conversation-stats` | 同 | 200 / 200 |
| 开启新会话 | `POST /session/new` | `POST /new-session` | 200 / 200 |
| 导出应用 | `GET /:id/export` | 同 | 200 / 200（包格式不同） |
| 导出数据 | `GET /:id/export-data` | `GET /:id/export?data=1` | 200 / 200 |
| 删除应用 | `DELETE /:id` | 同 | 200 / 200 |
| 封面 AI 设计 | `POST /:id/cover/design` | 同 | 已实现 |
| 封面/Logo/分享图上传 | `POST /:id/cover` | 同 | 已实现 |
| SSE 对话 | `POST /:id/chat` | `POST /:id/chat/stream` | 已实现 |
| 预览元素选取 | 十字光标、tag.class 标签、选择器胶囊、hover 高亮 | 同 | 已对齐（选择器带 id/class，消息引用可回看） |

## 待同步

### 1. 上下文与压缩（已完成）

- 个人网站：`GET /:id/context`、`POST /:id/context/compact`
- 易生花：已补同路径接口；返回 tokens/contextWindow/percent/breakdown；压缩生成确定性摘要，后续 Prompt 只带摘要 + 最近 6 条消息

### 2. 中断当前生成（已完成）

- 个人网站：`POST /:id/stop`，能真正停服务端这一轮
- 易生花：已补 `POST /:id/stop`；引擎维护活动 session，调用 `session.abort()`；前端停止按钮同时请求服务端

### 3. 目标设置（已完成）

- 个人网站：`PUT /:id/goal`，目标注入每轮 Prompt
- 易生花：已补 `ai_apps.goal`、`PUT /:id/goal`、右键「设置应用目标」、每轮 Prompt 注入

### 4. 旁问 /btw（已完成）

- 个人网站：`POST /:id/btw`，不落主线程的一次性提问
- 易生花：已补 `POST /:id/btw`，复用应用级模型，返回 `{ answer }`，不写入主会话

### 5. 对话附件

- 个人网站：`POST /:id/attachments`、`GET /:id/attachments/:attachmentId`，支持图片/PDF/txt
- 易生花：404
- 需要：附件表/磁盘目录、上传/读取接口、输入框附件 chip、消息附件展示

### 6. 断线重连

- 个人网站：`GET /:id/live`，重进页面能重放正在跑的一轮
- 易生花：没有
- 需要：每应用 live 缓冲 + SSE 重放

### 7. 批量迁移接口（部分完成）

- 个人网站：`GET /export`（批量导出）、`POST /import-batch`（批量导入）
- 易生花：已补 `GET /export-batch`（含数据可选）；`POST /import-batch` 与 ZIP 应用包仍未补

### 8. 模型配置 / 技能接口（部分完成）

- 个人网站：`GET/PUT /llm-config`、`POST /llm-config/test`、`GET/POST/DELETE /skills`
- 易生花：已补 `GET/PUT /llm-config`、`POST /llm-config/test`（复用全局模型设置）、`GET /skills`（返回启用中的 AI 老师定义）；技能的增删改仍未补

### 9. 预览票据（已完成）

- 个人网站：`GET /:id/preview-ticket` 返回短时 `{ url, expiresAt }`
- 易生花：已补同路径接口，返回当前 token 预览地址与 2 小时过期时间

### 10. AI 能力声明

- 个人网站：没有 `server.json` 声明 AI 的应用，菜单显示「AI 能力（未声明）」且不可开启
- 易生花：所有应用默认 `aiEnabled=true`
- 需要：补 `aiDeclared` 语义，或统一产品口径并在文档中说明

### 11. 应用包格式

- 个人网站：ZIP（应用包 / 数据包）
- 易生花：JSON
- 需要：ZIP 导出/导入，或明确只支持 JSON 并同步 UI 文案

### 12. 响应结构

多处状态码一致，但返回结构不同（个人网站 `{ app, ... }`，易生花部分接口直接返回 app）。前端已各自适配，后端契约层面仍需决定是否统一。

## 下一步（未完成）

2. 对话附件（上传/读取/输入框 chip/消息展示）
3. 断线重连 `/live`
4. `POST /import-batch` 与 ZIP 应用包
5. `/skills` 增删改接口
6. AI 能力声明语义
7. 响应结构统一

每完成一项，在本文件勾掉并补充验证结果。完成前不宣布“全部同步”。
