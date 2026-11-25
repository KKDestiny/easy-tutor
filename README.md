# EasyTutor · 小灯学习台

家庭私有化 AI 家教。孩子用平板/电脑/手机浏览器打开,按课本目录学习、提问、练习、读课外书;家长在后台管理学习者、教材、备课、问答记录与教学报告。全部数据存放在家中一台电脑上。

- 前端:React + Vite(单页应用)
- 后端:Node.js + Express
- 数据库:**Node.js 内置 `node:sqlite`**(无第三方数据库依赖,单文件)
- 部署:Docker 单容器,Express 同时托管前端静态文件与 API

> 产品背景、需求与原型见 `docs/proposals/`(调研报告、部署方案书、产品规格书、两份可交互原型、备课能力草案、教师学生模式重构方案)。

## 目录

```
easy-tutor/
├── server/                 Express + node:sqlite
│   ├── src/
│   │   ├── index.js        入口(API + 静态托管)
│   │   ├── db.js           建表、连接、设置/事件
│   │   ├── seed.js         静态资料(课标条目/推荐书单),不生成演示孩子
│   │   ├── setup.js        首次初始化(管理员密码/唯一孩子/真实数学教材)
│   │   ├── auth.js         配对码、会话、管理员密码校验
│   │   ├── passwords.js    管理员密码 scrypt 哈希
│   │   ├── llm.js          多供应商/多模型调用与用量记录
│   │   ├── usage.js        AI Token 用量记录与聚合
│   │   ├── citations.js    备课卡结构与引用校验
│   │   ├── prep.js         备课:取料/生成/校验/缓存
│   │   └── routes/         setup / auth / learners / learn / qa / prep / reports / parent / usage / imports
│   └── data/               本地开发时的数据库(已忽略)
├── web/                    React + Vite
│   └── src/pages/          Setup / Pair / Kid / ParentLogin / Parent / Usage / ModelSettings
├── docs/
│   ├── DEPLOY-Windows.md   Windows 部署手册
│   └── proposals/          调研、方案、规格书、原型、备课能力草案
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

## 本地开发

要求 Node.js ≥ 22.5(`node:sqlite` 需 `--experimental-sqlite`)。

```bash
# 后端(8080)
cd server
npm install
npm run dev            # 已带 --experimental-sqlite

# 前端(5173,代理 /api 到 8080)
cd web
npm install
npm run dev
```

打开 http://localhost:5173 。

### 首次初始化

```text
空数据库第一次打开 → 初始化页
1. 设置管理员密码（至少 6 位，写入本机 SQLite 的 scrypt 哈希）
2. 建立唯一的孩子档案（称呼 / 年级 / 学期 / 教材版本）
3. 可选：自动从国家中小学智慧教育平台下载并解析真实的人教版一年级数学上册（7 个单元）
```

初始化完成后：

- 家长用刚设置的密码进入 `/parent/login`；
- 孩子的配对码由家长在后台「概览」生成，10 分钟内有效；
- 其他教材在「教材管理」按平台链接 / PDF 直链 / 本地上传导入。

旧库升级会保持原样，继续兼容 `.env` 的 `PARENT_PASSWORD`；不会重新弹出初始化页。

## Docker

```bash
cp .env.example .env      # 可选：时区；PARENT_PASSWORD 仅旧库兼容
docker compose up -d --build
# http://localhost:8080
```

数据持久化在 `./data/easy-tutor.db`(SQLite,WAL 模式)。

## API 一览

所有 `/api/*` 需要 `Authorization: Bearer <token>`(登录/配对接口除外)。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/setup/status` | 首次初始化状态与可选年级(公开) |
| POST | `/api/setup` | 设置管理员密码 + 创建唯一孩子(仅空库一次) |
| POST | `/api/setup/math` | 初始化时导入真实人教版一年级数学上册(家长) |
| POST | `/api/auth/pair` | 配对码换学习者 token |
| POST | `/api/auth/parent` | 管理员密码换 token |
| POST | `/api/auth/switch` | 家长切换到某位学习者 |
| GET | `/api/learners` | 学习者列表(家长) |
| PATCH | `/api/learners/:id` | 班级、年级/学期/版本、每日使用限额、科目开关、头像、AI 辅导提示词、禁用状态(家长) |
| DELETE | `/api/learners/:id` | 删除学习者(至少保留一个,相关学习记录级联删除) |
| GET/POST | `/api/learner-groups` | 班级列表 / 新建班级(家长) |
| PATCH/DELETE | `/api/learner-groups/:id` | 编辑 / 删除班级;删除后学生自动移到未分组(家长) |
| POST | `/api/learners/:id/heartbeat` | 孩子端每分钟上报，累计当天使用时长 |
| GET | `/api/learners/:id/today` | 今日任务、打卡进度、各科进度 |
| GET | `/api/learners/:id/curriculum` | 按孩子年级/学期/版本从公共库取书 |
| GET | `/api/library?edition=` | 课本库矩阵(年级×科目×上/下/全) |
| GET | `/api/textbooks/:id` | 单本教材与目录 |
| PATCH | `/api/textbooks/:id` | 修改教材名称 |
| GET | `/api/textbooks/:id/pages` | 教材逐页文本(后台阅读器) |
| GET | `/api/textbooks/:id/pdf` | 教材原始 PDF(阅读器内嵌,支持 `?token=` 供 iframe 使用) |
| GET | `/api/lessons/:id` | 课时内容(按页码) |
| POST | `/api/lessons/:id/checkin` | 课时打卡 |
| GET/POST | `/api/learners/:id/practice`、`/attempts` | 练习队列与判分 |
| GET/POST | `/api/learners/:id/reading`、`/api/reading/:bookId/chapter-done` | 按学段取书、按孩子记录阅读进度 |
| POST | `/api/learners/:id/ask` | 提问(带课时上下文) |
| GET | `/api/learners/:id/qa?date=` | 问答记录;不传 date 为全部,传 YYYY-MM-DD 按天筛选;返回记录与可用日期 |
| POST | `/api/imports/resolve-link` | 解析智慧教育平台教材页链接,返回书名与真实 PDF 地址 |
| POST | `/api/imports/preview` | 上传文件 / PDF 直链 / 平台页面链接,解析并预览目录 |
| GET | `/api/imports/textbooks/export?edition=` | 导出教材 ZIP 包;edition 传 `all` 导出全部版本 |
| POST | `/api/imports/textbooks/inspect` | 上传教材 ZIP 包,只比对并返回新增/更新/冲突/包外/相同差异 |
| POST | `/api/imports/textbooks/commit` | 按 `merge` 增量导入或 `overwrite` 全量覆盖确认导入 |
| GET | `/api/imports/reading/export?band=` | 导出课外书 ZIP 包;band 传 `all` 导出全部学段 |
| POST | `/api/imports/reading/inspect` | 上传课外书包,只比对并返回新增/更新/冲突/包外/相同差异 |
| POST | `/api/imports/reading/commit` | 按 `merge` 增量导入或 `overwrite` 全量覆盖课外书 |
| GET | `/api/imports/specials/export?category=` | 导出专项 ZIP 包;category 传 `all` 导出全部类别 |
| POST | `/api/imports/specials/inspect` | 上传专项包,只比对并返回差异 |
| POST | `/api/imports/specials/commit` | 按 `merge` 增量导入或 `overwrite` 全量覆盖专项 |
| POST | `/api/imports/commit` | 确认导入:教材需 grade+term+subject+edition;课外书需 band |
| GET | `/api/reading-library?band=` | 学段公共书库 |
| GET | `/api/recommended?band=` | 分学段推荐书单 |
| POST | `/api/reading-library/from-recommended` | 旧接口:仅创建待上传占位,界面已改为直接上传 |
| GET | `/api/reading/:bookId/chapter/:index` | 读某一章 |
| GET/POST | `/api/ai-apps` | AI 应用列表 / 新建应用(家长) |
| PATCH/DELETE | `/api/ai-apps/:id` | 编辑 / 删除 AI 应用(家长) |
| POST | `/api/ai-apps/:id/chat` | 自然语言生成或修改应用(家长) |
| GET | `/api/ai-apps/:id/messages` | 应用生成对话记录 |
| GET | `/api/ai-apps/:id/versions` | 应用版本列表 |
| POST | `/api/ai-apps/:id/deploy` | 部署应用版本 |
| POST | `/api/ai-apps/:id/offline` | 下线应用 |
| GET | `/api/ai-apps/:id/file` | 查看版本源码 |
| GET | `/api/ai-apps/:id/preview/:versionId/:token/` | 后台版本预览(iframe) |
| GET | `/api/ai-apps/:id/host/:token/` | 孩子端打开已部署应用 |
| GET | `/api/learners/:id/ai-apps` | 孩子可见的已上线应用 |
| GET/POST | `/api/specials` | 专项训练列表 / 新建专项(家长) |
| PATCH/DELETE | `/api/specials/:id` | 编辑 / 删除专项(家长) |
| GET | `/api/learners/:id/specials` | 按孩子学段取专项与完成状态 |
| POST | `/api/learners/:id/specials/:moduleId/complete` | 记录孩子完成专项 |
| GET | `/api/reading/:bookId` | 课外书信息与原文格式 |
| GET | `/api/reading/:bookId/file` | 课外书原文件(PDF/TXT/EPUB/MOBI/AZW3) |
| DELETE | `/api/textbooks/:id`、`/api/reading-library/:id` | 删除教材 / 课外书 |
| GET | `/api/learners/:id/prep` | 备课目录与状态 |
| GET/POST | `/api/learners/:id/prep/:lessonId`、`/generate` | 备课卡与生成 |
| PUT | `/api/learners/:id/prep/:lessonId/note` | 家长备注 |
| GET | `/api/learners/:id/report?period=` | 单个学习者的教学报告(day/week/month/term) |
| GET | `/api/learner-groups/:id/report?period=` | 班级教学报告,含班级汇总与每位学生明细 |
| GET/PUT | `/api/parent/models` | 多供应商/多模型配置(Key 只回掩码;留空表示不修改) |
| POST | `/api/parent/models/test` | 单模型或整条供应商的连接测试 |
| GET | `/api/parent/usage/overview` | AI 用量总览(可按时间/能力/供应商模型筛选) |
| GET | `/api/parent/usage/entities` | 按孩子汇总的 AI 用量 |
| GET | `/api/parent/usage/apps` | 按 AI 应用汇总的 AI 用量 |
| GET | `/api/parent/usage/options` | 用量筛选用的历史供应商/模型 |
| GET | `/api/parent/usage/daily?days=` | 近 N 天每日 Token |
| GET | `/api/parent/usage/entity?refId=&days=` | 单个孩子的能力/模型/每日/最近调用明细 |
| GET | `/api/parent/audit` | 审计日志 |
| PUT | `/api/parent/password` | 修改家长管理员密码(需当前密码,其他家长会话退出) |
| GET | `/api/health` | 健康检查 |

## 当前范围与已知边界

- 已实现:首次初始化与管理员密码、单孩子起步/可继续添加、配对码、教材/课时/打卡、练习与间隔复习、阅读进度、提问、备课卡生成与引用核对、教学报告、模型配置、AI 用量统计、审计日志、系统设置与管理员密码修改、学习者头像与家长辅导提示词、班级分组与班级报告、学习者禁用与删除、AI 应用生成与孩子端使用。
- **公共课本库**:教材按「年级 × 册次 × 科目 × 版本」存放,不属于任何孩子;矩阵页一眼看出缺口。**每格有上/下/全**:导入“全”后只显示全(上下学期都可见),导入上或下后不再显示全,二者不可并存。
- **内容导入**:教材可在[国家中小学智慧教育平台](https://basic.smartedu.cn/tchMaterial)按「学段 → 年级 → 学科 → 版本」查找。**直接粘贴平台教材详情页链接,系统会自动解析出真实 PDF 并下载解析**(平台详情接口公开、无需登录);原有的本地文件上传与 PDF 直链方式保留。每本教材会保存**用户提供的原始链接**和**实际 PDF 地址**,在课本详情里可直接打开。
- **课外书与专项包批量迁移**:课外书管理和专项训练同样支持导出 ZIP、上传比对差异、增量导入和全量覆盖。课外书包包含书目、讲法、章节文本与电子书原文件;专项包包含类别、学段、难度、目标、讲解和练习。导入前分别列出新增、有差异、冲突、包外和完全一致,确认后才写入;阅读进度、专项完成记录不会进入内容包。
- **教材包批量迁移**:教材管理支持导出 ZIP 教材包,包内包含目录、页面文本与原始 PDF,可直接导入另一套 EasyTutor。导入前先上传并比对,分别列出新增、有差异、册次冲突、当前库多出和完全一致;用户选择「增量导入」或「全量覆盖」后才写入。全量覆盖可选择同时删除包外教材,覆盖时按目录重建课时并尽量保留同序号课时的学习进度。
- **阅读教材**:后台课本详情里点「阅读教材 ↗」会在**新标签页**直接打开原始 PDF;左侧目录按单元/课时跳转,右侧原生 PDF 查看器按页码定位,支持上一页/下一页、页码跳转和键盘方向键;可切换文字版,旧数据没有 PDF 时才回退到提取文本。手机端目录收进抽屉。
- **孩子取书**:学习者只保存年级、学期、教材版本;换年级或换学期自动读库里对应的书。
- **课外书管理**:课外书按「学段」存放在公共书库(1-2 年级 / 3-4 年级 / 5-6 年级 / 初中 / 高中),不属于某个孩子;孩子在哪个学段就自动看到对应书库。推荐书单只提供书目与阅读建议;点「上传并加入」选择家庭合法拥有的电子书后才进入书库;PDF、TXT/Markdown、EPUB、MOBI、AZW/AZW3 支持在新标签页直接阅读原文件,DOCX/DOC 仍按章节文本导入。阅读进度按孩子单独记录。
- 教材保留**原始 PDF**(`data/books/`),课外书保留**原文件**(`data/reading/`),同时保存提取/章节文本;删除时同步删除文件。备份请连同整个 `data/` 目录一起备份。
- 备课生成:未配置模型时使用**本地模板**(引用仍逐条核对);配置模型后走模型生成,引用对不上的卡保存为 `draft`。模型返回空内容、超时或 JSON 不合法时会自动回退本地模板并在界面提示,不再直接报 502。
- **模型设置**:多供应商、每供应商多模型;支持 OpenAI Completions / Anthropic Messages / OpenAI Responses 三种 API 格式;自定义请求头、逐模型连接测试、显式设置默认模型;供应商与模型列表支持拖拽排序,松手自动保存;改动自动保存,Key 只存本机且接口只回掩码。供应商预设分「常用 / 全部」两组并带品牌图标;OpenCode 系预设默认带 `x-opencode-session=${session_id}` 请求头。
- **专项训练**:除教材和课外书外,按学段维护英语、奥数、写作、物理、科学、综合等专项。每个专项包含学习目标、专项讲解和练习任务;家长可新建、编辑、删除,孩子在自己学段自动看到,完成后按孩子记录进度。内置 11 个示例专项,可继续扩充。
- **班级与班级报告**:「用户」页支持创建、改名和删除班级，一个班级可以放多个学生，学习者可在自己的设置里切换班级。教学报告左栏按班级分组，点击班级即可查看全班汇总、完成课时、练习、正确率、错题、阅读与提问统计，以及每位学生的明细。删除班级不会删除学生或学习记录，学生只会移到未分组。
- **学习者头像与 AI 辅导提示词**:家长可在「用户」为孩子上传头像（自动裁成正方形并压缩，孩子端同步显示），并填写孩子的情况、学习习惯与薄弱点。孩子每次提问时，这段提示词会作为背景注入问答系统提示，仅用于调整讲解方式，不会显示在孩子端，也不会覆盖「先反问、不直接给答案」等教学规则。
- **AI 应用（第一阶段）**:概览页显示 AI 应用总数与已上线数量,点击进入管理;管理员用自然语言生成网页小应用，支持应用分组、应用新建/编辑/删除、应用级供应商与模型、生成对话、版本、源码查看、预览、部署/下线,并可开放给孩子;孩子端「应用」里只看到已上线且已开放的应。当前阶段生成的是无需构建的原生 HTML/CSS/JS 应用。访问密码、封面与分享图、附件、平台技能、服务端运行时、数据集合 API、应用包导入导出与流式生成将在后续阶段补齐。
- **AI 用量**:问答、备课、AI 应用等所有实际模型调用按一条记录写入 `ai_usage_events`(输入/输出 Token、供应商/模型、耗时、成功/失败);提供近一年热力图、7/30/90 天与全部范围、能力/供应商模型筛选、按模型、按孩子与按 AI 应用分别汇总,以及单个孩子/应用的明细。AI 应用消耗使用独立 `app` 作用域,不再混入孩子统计。以厂商响应里的 `usage` 为准,没有返回 usage 的调用不记录,连接测试不计入。
- 未实现:从教育部平台**批量自动抓取**教材(需要账号与授权,系统只支持你提供的合法链接)、扫描图片 OCR、语音/拍照提问、报告导出 PDF、多设备凭证吊销界面。这些在 `docs/proposals/小灯学习台-产品规格书.html` 中有条目,标为后续发布。
- 推荐书单是 21 本常用书目,不是官方 300 种全量;完整目录可按同一格式扩充 `server/seed/recommended.json`。
- 新库不包含演示教材/题库/备课卡;首次初始化只创建一个孩子,并可选导入真实的一年级数学上册。其他内容由家长按需导入。

## 部署

见 [docs/DEPLOY-Windows.md](docs/DEPLOY-Windows.md)。
