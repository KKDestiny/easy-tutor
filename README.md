# EasyTutor · 易生花

<p align="center">
  <a href="./README.md">简体中文</a> | <a href="./README.en.md">English</a>
</p>

<p align="center">
  <a href="https://github.com/KKDestiny/easy-tutor/blob/master/LICENSE">
    <img src="https://img.shields.io/github/license/KKDestiny/easy-tutor" alt="License">
  </a>
  <a href="https://github.com/KKDestiny/easy-tutor/actions/workflows/build.yml">
    <img src="https://github.com/KKDestiny/easy-tutor/actions/workflows/build.yml/badge.svg?branch=master" alt="Build">
  </a>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22.5-339933?logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white" alt="Docker">
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20%7C%20macOS-555" alt="Platform">
  <a href="./docs/DEPLOY-Windows.md">
    <img src="https://img.shields.io/badge/docs-deploy-2c5f8a" alt="Deploy docs">
  </a>
</p>

<p align="center">
  <img src="./docs/assets/readme-cover.png" alt="EasyTutor 首页" width="960">
</p>

家庭私有化 AI 家教，同时支持学校“老师-学生”模式。孩子用平板/电脑/手机浏览器打开，按课本目录学习、提问、练习、完成作业、读课外书、听音乐、看视频；家长在后台管理学习者、教材、备课、作业、问答记录与统计报告；学校可配置学期、班级、教师任课、学期评语、学生评教与教研协作。全部数据存放在家中或学校的一台电脑上。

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
│   │   ├── setup.js        首次初始化(管理员账号/可选孩子与教材导入)
│   │   ├── auth.js         配对码、会话、管理员/教师密码校验
│   │   ├── passwords.js    管理员密码 scrypt 哈希
│   │   ├── school.js       学校、学期、任课关系与数据范围
│   │   ├── schoolAnalytics.js 学生学习指标、班级聚合、时间线与评语建议
│   │   ├── feedback.js     评教题目、匿名回答与最小样本
│   │   ├── llm.js          多供应商/多模型调用与用量记录
│   │   ├── usage.js        AI Token 用量记录与聚合
│   │   ├── citations.js    备课卡结构与引用校验
│   │   ├── prep.js         备课:取料/生成/校验/缓存
│   │   ├── homework.js     作业:OCR/拆题/辅导上下文
│   │   ├── aiTeachers.js   内置学科 AI 老师 Skill 与种子数据
│   │   └── routes/         setup / auth / learners / learnerGroups / learn / qa / prep / reports / homework / parent / usage / imports / school / teacher / student / guardian / researcher / evaluation
│   └── data/               本地开发时的数据库(已忽略)
├── web/                    React + Vite
│   └── src/pages/          Setup / Pair / Kid / ParentLogin / Parent / Teacher / Guardian / Researcher / Usage / ModelSettings
├── scripts/
│   ├── school-acceptance.mjs 学校模式端到端 API 验收
│   ├── homework-acceptance.mjs 作业与 AI 老师端到端 API 验收
│   ├── homework-ai-parse-acceptance.mjs 作业照片/PDF 的 AI 直读验收
│   └── usage-acceptance.mjs 分类使用时长与限额验收
├── docs/
│   ├── DEPLOY-Windows.md   Windows 部署手册
│   └── proposals/          调研、方案、规格书、原型、备课能力草案、教师学生模式重构方案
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
1. 选择使用模式：家庭模式 / 学校模式（初始化后固定，服务端下发）
2. 设置管理员账号和密码（账号至少 2 位，密码至少 6 位，scrypt 哈希写入本机 SQLite）
3. 孩子档案与教材不在初始化时填写：
   家庭模式进入后台「孩子」添加，学校模式在「学校设置」改名，
   班级、学生、教师进后台再建
```

初始化完成后：

- 管理员用刚设置的**账号 + 密码**进入 `/parent/login`；
- 孩子的配对码由管理员在后台「孩子」页直接查看，长期有效；可在同一位置重置，重置后旧码立即失效；
- 其他教材在「教材管理」按平台链接 / PDF 直链 / 本地上传导入。

旧库升级会保持原样，不会重新弹出初始化页；管理员账号自动补为 `admin`（用原密码登录），部署模式默认 `family`。仍兼容 `.env` 的 `PARENT_PASSWORD`。

### 双模式管理后台

一套部署、两个完全独立的数据空间：**家庭空间**（`easy-tutor.db`）和**学校空间**（`school.db`）。管理员登录后可在「系统设置 → 运行模式」**随时切换**模式，系统整体在两个空间之间切换——每个空间有自己独立的数据库、用户层级和数据，互不相通：

- **家庭空间**：「家长管理员 → 孩子」，备课、问答记录、统计报告、家庭教材库。
- **学校空间**：「学校管理员 → 教师 / 学生（班级）→ 教研员 / 督导」，多学校、学期评语、评教、教研、学校教材库。

切换由服务端强制：活动空间决定所有接口的读写目标，另一侧接口直接 403（如学校空间下备课接口禁用，家庭空间下学校管理接口禁用）；教师/家长查看登录也只在学校空间可用。切换不影响另一侧已落库的数据，随时切回即恢复；另一侧已登录的用户端会话需重新登录。管理员身份（账号密码）跨空间共享，切换后无需重新登录。初始化时选择初始使用模式，之后切换不删任何数据。

| 模式 | 导航 | 谁在用 |
| --- | --- | --- |
| 家庭模式（暖色） | 概览 / 孩子 / 教材 / 课外书 / 音乐 / 视频 / 专项训练 / 实验室 / AI 应用 / AI 老师 / 站内信 / 知识库 / AI 用量 / Agent 运行状态 / 审计日志 / 系统设置（大模型、MCP、AppId / AppKey、管理员、运行模式） | 家长管理自己孩子的学习；作业、问答、深度研究、创作、统计报告与 AI 教育专家统一在孩子工作台使用 |
| 学校模式（校务蓝） | 学校概览 / 学生 / 教师 / 评价中心 / 教材 / 课外书 / 音乐 / 视频 / 专项训练 / AI 应用 / AI 用量 / 审计日志 / 学校设置 / 系统设置（大模型、MCP、AppId / AppKey、管理员、运行模式） | 学校管理班级、教师、评价与教研 |

家庭部署只有内置学校 `school_default`，数据就是家庭自己的。学校部署支持**多所学校**：管理员全局管理所有学校，没有“切换学校”这种隐藏状态——学生、班级、教师在创建时**显式指定所属学校**（学生之后也可调整），用户、班级、评语、评教、教研与学校概览都提供按学校过滤的视图；教师只能任课本校班级。

### 页面状态记忆

刷新页面后回到刷新前所在的页面与子模块，不需要重新点一遍：

- 管理后台按模式分别记住最后打开的导航项、选中的孩子、系统设置的子页，以及备课课时、作业日期/视图、问答筛选、报告周期、媒体库目录/视图/排序、AI 老师筛选等。
- 孩子端记住页签、课本学科与课时、书架选书与章节、影音分类、专项分类和作业日期/视图。
- 教师工作台记住当前分区、班级、学生详情与教研项目；教材/课外书阅读器记住阅读位置。
- 状态按浏览器标签页保存，并在身份、模式、孩子之间隔离；退出或换人不会串到另一个账号。弹窗、未保存的表单编辑和临时操作不会在刷新后强制重开。

### 管理员账号与家庭共读

- **主管理员与家长管理员**：主管理员是系统 owner，保留初始化时创建的登录账号，不能停用或删除；家长管理员在「系统设置 → 管理员 → 管理员账号」中新增，拥有独立登录账号、密码和头像，登录后拥有与主管理员相同的家庭空间权限。
- **登录**：主管理员和家长管理员都从同一个管理后台登录；顶部显示当前登录账号的昵称和头像。每个账号可以单独重置密码、停用或删除，修改密码只退出该账号的其他会话。
- **家庭共读**：共读页不创建家长身份；家长候选人直接来自管理员账号。创建共读房间时可以选择一位或多位家长，笔记会记录当前记录人，孩子端看到的是同一条共享笔记。家长端阅读器与孩子端课外书共用同一套阅读设置：进度、阅读背景、字体/行距/版心/段间距、上下滚动与左右翻页，翻页模式也能选中文字写共读笔记。结束共读会移入历史共读：家长端有历史共读列表，孩子端书架固定显示共读模块、打开对应书籍显示「历史共读」；双方仍可查看和修改笔记。家长可以永久删除一次共读，删除后双方都不再可见，笔记从数据库删除。

### 知识库资料与原始数据

- **全部资料**：知识库页面的「资料与原始数据」列出所有已进入索引的教材、课标、课外书与专项，显示类型、学科、年级/册次、分块数、更新时间，并可按类型或关键词筛选。
- **原始数据**：点击「查看原文」可查看该资料的全部分块和页码/章节定位，支持在资料内搜索与分页加载；教材和课外书还可直接打开原文件。
- **跨来源浏览**：切换到「原始数据」页签，可按来源、类型检索全部原始分块，适合核对索引内容、排查导入错误或确认某段原文是否已进入知识库。

### 作业与 AI 老师

家庭空间的教学分组包含「作业」与「AI 老师」两个模块，仅家庭模式可用；学校空间访问这些接口会直接 403。

- **每天 / 每周作业与历史视图**：家长可按孩子、按天或按周布置，来源可以是家长或老师；作业页还提供**月历视图**和**近一年热力图**，点击日期或格子即可在下方查看当天作业，随时用「今天」按钮回到今天。布置只有一个入口，照片/PDF 是可选附件：上传后**优先把图片直接交给配置好的大模型识别和拆题**；文字版 PDF 取文字层后交给 AI 结构化，扫描版 PDF 转成页面图片交给 AI。只有模型不支持视觉或视觉调用失败时才退回 OCR，再让 AI 结构化。未配置可用模型时明确提示先配置，不再假装“AI 解析”；不上传附件也可以直接填写题目。学科从下拉菜单选择，也可选「自动识别」由内容判断。原文件保存在 `data/homework/`，孩子端可查看原题。周作业自动换算为周一至周日，并在这周的每一天出现在孩子的作业列表里。
- **家长批改**：每份作业可打分（0-100）、写给孩子看的评语、写家长笔记，并更新状态（待完成 / 辅导中 / 已批改）。家长可查看每道题的 AI 辅导问答原文；作业删除时同步删除它的辅导问答。
- **孩子自己提交作业**：每份作业在孩子端都有「提交作业」入口，孩子可以用手机拍下完成后的一页或多页作业（也可选 PDF，最多 6 个文件）。提交记录会标明 **孩子提交 / 家长提交** 和提交人姓名，孩子端只显示自己的提交次数，不显示任何 AI 评价。
- **AI 作业评价（仅家长可见）**：家长可以自己上传孩子完成的作业照片并立即评价，也可以对孩子已经提交的作业点「AI 评价这份提交」补做评价。系统优先把孩子提交的照片直接交给 AI 评价；PDF 文字层和 OCR 只作为补充或视觉调用失败时的兜底。评价会结合孩子近期课时与练习、学期和累计正确率、作业历史、家长填写的性格与学习特点、本次题目难度与完成度，返回 **AI 参考分、难度、完成度、置信度、做得好的地方、需要关注的问题、完整评价和下一步建议**。原始照片、OCR 文字和评价结果都保存在数据库与 `data/homework/evaluations/`，孩子端接口不会返回任何 AI 评价字段；孩子只能看到家长自己写的评语、笔记和分数。未配置可用大模型时明确报错，不生成假评分。
- **AI 辅导开关**：每份作业默认关闭 AI 辅导。开关就在布置/编辑弹窗的「AI 老师」后面，布置时可以顺手打开；布置后也可以在作业卡片上随时打开或关闭。打开后，孩子才能在作业页点击「问这题」或「请 AI 老师辅导」。关闭时后端仍强制返回 403，不能靠前端绕过。
- **学科 AI 老师 Skill**：按学段和学科内置 **37 位老师**，**每位都有独立姓名**。小学低年级与中高年级各 6 科（语文、数学、英语、科学、道德与法治、心理健康教育）；初中 10 科（语文、数学、英语、道德与法治、物理、化学、生物、历史、地理、心理健康教育）；高中 10 科（语文、数学、英语、思想政治、物理、化学、生物、历史、地理、心理健康教育）；学龄前 5 大领域。学段划分为 **学龄前、小学低年级（一至二年级）、小学中高年级（三至六年级）、初中、高中**；低年级强调具体实物、短句和 10 分钟以内的小步引导，中高年级强调复述题意与多步检查，初中强调方法选择、错因归类和衔接，高中强调模型、假设、边界与规范表达。
  不只是提示词：每位内置老师都有结构化**专业教研档案**（学段知识领域、学科方法、常见错误、回答前自检、教研依据），后台可打开「专业档案」查看；档案底部提供「与 xx 老师对话」，点击后会切到 AI 老师页、选中这位老师并新建协作对话，输入框自动聚焦。辅导和作业评价时会优先检索本家庭已导入的同年级同学科教材页面作为事实与方法依据，找不到教材时明确说明，不假装引用。内置老师的学科与学段锁定，需要跨学科改造请先克隆。AI 老师页可按学科和学段筛选，支持新建、编辑、克隆、启用/禁用、重置内置、删除自定义；也可标记为「全学段」作为通用后备。布置作业时按孩子的年级自动选择同学段、同学科老师。支持上传 `SKILL.md` / ZIP，或填写下载地址导入外部 Skill（读取 frontmatter 的 `name` / `description`，正文作为提示词）。
- **辅导上下文**：每次辅导把孩子的 AI 辅导提示词、本学期课时/练习/阅读/作业完成情况、近 30 天与累计练习、近期易错点、最近阅读和作业历史一起交给对应学科的老师；提示词统一要求先判断卡点、小步提问、不代写整份作业、一次只给一个下一步。
- **科任老师与家校沟通**：孩子工作台「教学」分组新增「科任老师」，按「年级 + 学期」记录学校真实任课老师的基本信息、评语与建议。幼儿园按岗位记录：主班教师（班主任）、配班教师、保育员，班级默认「两教一保」，也可录入园长、副园长、保教主任、保健医等园所其他岗位；选择「其他岗位」时可填写具体岗位名称并按该名称显示。中小学按学科记录。每学期可设置一位班主任，支持维护多条沟通记录（日期、沟通方式、内容）并编辑删除。新学期可从上一学期导入老师基本资料，评语、建议与沟通记录不会一起导入。与 AI 老师完全分开，仅家庭模式可用，孩子端不可见。
- **心理健康教育课程**：小学一年级至高中三年级新增「心理健康教育」科目，覆盖教材库、科目开关、作业和真实科任老师学科清单。依据《中小学心理健康教育指导纲要（2012 年修订）》与《全面加强和改进新时代学生心理健康工作专项行动计划（2023—2025 年）》，中小学需开展心理健康课程；国家没有统一教材，因此教材统一按「通用版」导入和管理。
- **问答与报告**：作业辅导记录写入统一问答库，`kind='homework'`，在「问答记录」中有「作业辅导 / 课本辅导」类型筛选和专属标签。统计报告按所选周期汇总作业总量、已批改数、完成率、平均分、辅导中数量与 AI 问答次数；班级报告的学生明细也增加作业列。

作业验收（隔离空库）：

```bash
mkdir -p /tmp/easy-homework
cd server
DATA_DIR=/tmp/easy-homework DB_PATH=/tmp/easy-homework/easy-tutor.db PORT=8096 HOST=127.0.0.1 \
  node --experimental-sqlite src/index.js

# 另开终端
node scripts/homework-acceptance.mjs http://127.0.0.1:8096 accept123 admin
```

脚本覆盖作业布置/拆题、周作业跨天、家长开关、AI 直读作业文件、孩子端辅导、孩子提交与提交人显示、AI 作业评价的隐私与模型门禁、问答类型筛选、批改与报告、AI 老师新建/克隆/编辑/重置/文件与下载地址导入、删除级联、概览摘要、班级报告、教学活动审计以及学校模式隔离，预期输出 `通过 62 项，失败 0 项`。脚本只操作隔离库，每次请从空库运行。

作业文件解析优先由 AI 视觉模型直接读取图片；扫描 PDF 用 `poppler-utils` 转页面图片后交给 AI，`tesseract` 只在 AI 视觉失败时兜底。用 Docker 起一个空库容器，并用脚本内置的模拟视觉模型验收照片与扫描 PDF：

```bash
docker run -d --rm --name et-ocr-check -p 8095:8080 \
  -v /tmp/easy-ocr:/data -e TZ=Asia/Shanghai easy-tutor:0.1.0
MODEL_URL_HOST=host.docker.internal node scripts/homework-ai-parse-acceptance.mjs http://127.0.0.1:8095 accept123 admin
```

样张在 `scripts/fixtures/`。脚本会先验证未配置模型时导入被拒绝，再配置模拟视觉模型并检查 AI 请求中直接携带图片、不使用 OCR 文本链路。预期输出 `通过 16 项，失败 0 项（AI 解析）`。

### 学校“老师-学生”模式

学校模式在同一个登录入口里提供以下角色入口：

| 入口 | 路径 | 能做什么 |
| --- | --- | --- |
| 管理员 | `/parent/login` | 创建学校，给学生、班级、教师设置所属学校；维护各校学期与任课；审核发布评语；查看评教汇总与教研项目 |
| 教师 | `/teacher/login` | 查看自己的班级和学生学习状态；记录干预；起草并提交评语；发起学生评教；参与教研项目 |
| 学生 | `/pair` | 用配对码进入原有学习台；在「我的」查看已发布评语、匿名评价老师 |
| 家长查看 | `/guardian/login` | 用 6 位家长查看码只读查看自己孩子的指标、评语与学习记录 |
| 教研员/督导 | `/teacher/login` | 登录后进入区域视图，只看授权学校的班级、学科和聚合数量，不含学生姓名与评教原文 |

推荐启用顺序：

1. 「学校设置」创建学校并选定要维护的学校，确认学校名称和当前学期；
2. 「用户」创建班级并把学生分班；
3. 「教师」创建教师账号，分配班主任或学科任课；教研员/督导在账号里勾选授权学校；
4. 教师登录工作台，在「学期评语」起草并提交，管理员在「评价中心」审核发布；
5. 教师在「学生评教」发起活动，学生在学习台匿名填写，达到最小样本后教师与管理员查看汇总；
6. 家长用管理员生成的家长查看码登录，只读查看自己孩子。

数据权限在接口层校验：管理员接口支持按 `schoolId` 过滤，数据行各自带所属学校，没有全局切换状态；教师只能访问自己任课的班级和学生，且不能跨校任课或访问；家长只能访问关联孩子；学生只能看到自己的已发布评语和开放中的评教；教研员/督导只拿被授权学校的聚合数据，新学校不会自动授权。

### 学校模式验收

先启动一个隔离数据库的临时服务：

```bash
mkdir -p /tmp/easy-accept
cd server
DATA_DIR=/tmp/easy-accept DB_PATH=/tmp/easy-accept/easy-tutor.db PORT=8098 HOST=127.0.0.1 \
  node --experimental-sqlite src/index.js
```

另开终端运行：

```bash
node scripts/school-acceptance.mjs http://127.0.0.1:8098 accept123 admin
```

脚本会从空库按**学校模式**初始化（管理员账号 `admin`），创建两所学校、学生、班级、教师、任课关系、评语、评教与教研项目，验证初始化模式选择、登录账号校验、学生/教师/班级显式指定所属学校、按学校过滤与隔离、教师跨校拒绝、教研员未授权学校拒绝与追加授权、管理员随时切换家庭/学校空间（两套独立数据库、接口互斥、数据互不干扰），以及“共备、观课、复盘、资源沉淀”教研闭环，预期最后输出 `通过 137 项，失败 0 项`。脚本只操作隔离库，不会写入 `data/` 下的正式数据库；每次请从空库运行。

学校模式各角色的操作说明见 [学校模式用户手册](docs/学校模式用户手册.md)，实测发现的问题与优化计划见 [学校模式优化方案](docs/学校模式优化方案.md)。


分类时长验收（隔离空库）：

```bash
mkdir -p /tmp/easy-usage
cd server
DATA_DIR=/tmp/easy-usage PORT=8094 HOST=127.0.0.1 \
  node --experimental-sqlite src/index.js
# 另开终端
node scripts/usage-acceptance.mjs http://127.0.0.1:8094 accept123 admin
```

验证打开页面不计时、四类独立累计、单类重置、每孩子独立限额、0 分钟禁止、空值不限、AI 超限拦截以及近一年逐日历史，预期输出 `通过 14 项，失败 0 项（分类时长）`。

## Docker

```bash
cp .env.example .env      # 可选：时区；PARENT_PASSWORD 仅旧库兼容
docker compose up -d --build
# http://localhost:8080
```

数据持久化在 `./data/` 下（`easy-tutor.db` 家庭空间、`school.db` 学校空间、`media/` 音视频、`homework/` 作业原文件、`books/` 教材 PDF、`reading/` 课外书原文件）。生产镜像内置 `yt-dlp`、`ffmpeg`、`tesseract`（简体中文）与 `poppler-utils`，可直接解析 B 站等网页音视频，也能对作业照片和扫描 PDF 做 OCR；首次构建需要联网安装这些系统包，镜像体积会相应增大。

## API 一览

所有 `/api/*` 需要 `Authorization: Bearer <token>`(登录/配对接口除外)。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/setup/status` | 首次初始化状态与可选年级(公开) |
| POST | `/api/setup` | 设置管理员账号密码(仅空库一次;仍兼容可选孩子字段) |
| POST | `/api/setup/math` | 导入真实人教版一年级数学上册(家长) |
| POST | `/api/auth/pair` | 配对码换学习者 token |
| POST | `/api/auth/parent` | 主管理员或家长管理员账号 + 密码换 token |
| POST | `/api/auth/mode` | 管理员切换家庭/学校空间（独立数据库，随时可切回） |
| GET | `/api/auth/me` | 当前会话身份；管理员会话返回部署模式（family / school）与当前管理员资料 |
| GET / POST | `/api/parent/admins` | 管理员账号列表 / 新增家长管理员（独立登录账号与密码） |
| PATCH / DELETE | `/api/parent/admins/:id` | 编辑或删除家长管理员；主管理员与当前登录账号不可删除 |
| POST | `/api/auth/staff` | 教师/教研员/督导账号密码换 token |
| POST | `/api/auth/guardian` | 家长查看码换只读 token |
| POST | `/api/auth/switch` | 家长切换到某位学习者 |
| GET | `/api/learners/:id/pair-code` | 读取长期配对码；不存在时自动创建，重复读取不变 |
| POST | `/api/learners/:id/pair-code` | 家长主动重置配对码，旧码立即失效 |
| GET/POST | `/api/learners/:id/school-teachers?grade=&term=` | 某一学期的真实科任老师列表 / 新增(家庭模式，家长) |
| POST | `/api/learners/:id/school-teachers/import` | 从上一学期导入老师基本资料(家庭模式，家长) |
| PATCH/DELETE | `/api/school-teachers/:id` | 编辑 / 删除科任老师及其沟通记录(家庭模式，家长) |
| POST | `/api/school-teachers/:id/notes` | 新增家校沟通记录(家庭模式，家长) |
| PATCH/DELETE | `/api/school-teacher-notes/:id` | 编辑 / 删除家校沟通记录(家庭模式，家长) |
| GET/PATCH | `/api/school` | 当前学校、学校列表、当前学期与学期列表 / 修改当前学校(家长) |
| POST | `/api/school` | 新建学校并创建首个学期(家长) |
| GET/POST | `/api/school/terms` | 当前学校的学期列表 / 新建学期(家长) |
| PATCH | `/api/school/terms/:id/current` | 设为当前学期(家长) |
| GET/POST | `/api/school/staff` | 教师、教研员、督导账号列表 / 新建(家长) |
| PATCH/DELETE | `/api/school/staff/:id` | 编辑 / 停用 / 删除员工账号(家长) |
| GET/POST | `/api/school/assignments` | 任课关系列表 / 新增(家长) |
| DELETE | `/api/school/assignments/:id` | 移除任课关系(家长) |
| GET | `/api/teacher/overview` | 教师总览:班级、待关注学生、评语与评教数量 |
| GET | `/api/teacher/classes` | 教师任课班级 |
| GET | `/api/teacher/classes/:groupId/students` | 班级学生与学习指标 |
| GET | `/api/teacher/students/:learnerId` | 单个学生详情、时间线与评语建议 |
| POST | `/api/teacher/interventions` | 记录教师干预 |
| GET/POST | `/api/teacher/comments` | 评语列表 / 起草评语 |
| PATCH | `/api/teacher/comments/:id` | 修改草稿或被退回的评语 |
| POST | `/api/teacher/comments/:id/submit` | 提交评语审核 |
| GET/POST | `/api/teacher/feedback` | 评教活动列表 / 发起评教 |
| PATCH | `/api/teacher/feedback/:id` | 开启或结束评教 |
| GET | `/api/teacher/feedback/:id/results` | 评教汇总(达到最小样本才展示) |
| GET/POST | `/api/teacher/research/projects` | 教研项目列表 / 新建 |
| GET | `/api/teacher/research/projects/:id` | 教研项目、活动与资源库 |
| POST/DELETE | `/api/teacher/research/projects/:id/activities`、`/api/teacher/research/activities/:id` | 新增 / 删除教研活动 |
| POST | `/api/teacher/research/projects/:id/resources` | 上传文件、外部链接或文字记录到资源库 |
| GET/DELETE | `/api/teacher/research/resources/:id/file`、`/api/teacher/research/resources/:id` | 下载 / 删除教研资源 |
| GET | `/api/student/comments` | 学生查看自己的已发布评语 |
| GET/POST | `/api/student/feedback` | 学生查看开放评教 / 匿名提交 |
| GET | `/api/guardian/overview` | 家长查看码对应的孩子概览(只读) |
| GET | `/api/researcher/overview` | 教研员区域聚合 |
| GET | `/api/researcher/schools/:id` | 教研员查看学校班级与学科结构 |
| GET | `/api/admin/overview` | 学校模式总览:班级、学生、教师、评语状态、评教与教研统计 |
| GET/PATCH | `/api/admin/comments`、`/api/admin/comments/:id` | 管理员审核、退回、发布评语 |
| GET | `/api/admin/feedback`、`/api/admin/feedback/:id/results` | 管理员查看评教活动与汇总 |
| GET | `/api/admin/research` | 管理员查看教研项目 |
| GET | `/api/learners` | 学习者列表(家长，按侧栏拖拽顺序) |
| PATCH | `/api/learners/order` | 保存学习者拖拽排序（按 ids 顺序写入 sort） |
| PATCH | `/api/learners/:id` | 班级、年级/学期/版本、分类使用限额（usageLimits）、科目开关、头像、AI 辅导提示词、禁用状态(家长) |
| DELETE | `/api/learners/:id` | 删除学习者(相关学习记录级联删除,可删除全部) |
| GET/POST | `/api/learner-groups` | 班级列表 / 新建班级(家长) |
| PATCH/DELETE | `/api/learner-groups/:id` | 编辑 / 删除班级;删除后学生自动移到未分组(家长) |
| POST | `/api/learners/:id/heartbeat` | 孩子端上报主动使用秒数（category + seconds），打开页面不计时 |
| GET | `/api/learners/:id/usage` | 当天 AI / 视频 / 音频 / 课外阅读四类已用时长、限额与剩余 |
| POST | `/api/learners/:id/usage/reset` | 家长重置某个孩子的某一类或全部当天时长 |
| POST | `/api/learners/:id/usage/request` | 孩子本人申请更多某一类使用时间（每次记录并累计当天申请分钟数） |
| GET | `/api/messages?box=inbox`（或 `sent`） | 家长站内信收件箱 / 已发送，含用量提醒、加时申请与家长留言 |
| POST | `/api/messages` | 家长给孩子发送任意站内信 |
| POST | `/api/messages/read-all`、`/api/messages/:id/read` | 家长收件箱全部/单封已读 |
| GET | `/api/messages/my` | 孩子消息中心：收到的站内信与自己发出的加时申请 |
| POST | `/api/messages/my/read-all`、`/api/messages/my/:id/read` | 孩子全部/单封已读 |
| GET | `/api/learners/:id/today` | 今日任务、打卡进度、各科进度 |
| GET | `/api/learners/:id/audit?limit=&offset=&status=&from=&to=` | 孩子端登录与账号操作审计（状态筛选、时间范围、分页） |
| GET | `/api/learners/:id/curriculum` | 按孩子年级/学期/版本从公共库取书 |
| GET | `/api/library?edition=` | 课本库矩阵(年级×科目×上/下/全) |
| GET | `/api/textbooks/:id` | 单本教材与目录 |
| PATCH | `/api/textbooks/:id` | 修改教材名称 |
| GET | `/api/textbooks/:id/pages` | 教材逐页文本(后台阅读器) |
| GET | `/api/textbooks/:id/pdf` | 教材原始 PDF(阅读器内嵌,支持 `?token=` 供 iframe 使用) |
| GET | `/api/learners/:id/textbooks/:bookId/pages` | 孩子端课本逐页文本(校验年级/学期/版本/科目,含目录与 `hasPdf`) |
| GET | `/api/learners/:id/textbooks/:bookId/pdf` | 孩子端课本原始 PDF(支持 `?token=` 供 iframe 使用) |
| GET | `/api/lessons/:id` | 课时内容(按页码,含孩子端学习建议 `guide`) |
| POST | `/api/lessons/:id/checkin` | 课时打卡 |
| GET/POST | `/api/learners/:id/practice`、`/attempts` | 练习队列与判分 |
| GET/POST | `/api/learners/:id/reading`、`/api/reading/:bookId/chapter-done` | 按学段取书、按孩子记录阅读进度 |
| POST | `/api/learners/:id/ask` | 提问(带课时上下文) |
| GET/POST | `/api/learners/:id/homework` | 按天/周读取作业 / 手动布置作业（家长） |
| GET | `/api/learners/:id/homework/summary?from=&to=` | 月历/热力图用的每日作业数量、学科与完成状态汇总 |
| POST | `/api/learners/:id/homework/import` | 上传作业照片或 PDF，OCR、拆题并创建作业（家长，multipart 字段 file） |
| GET | `/api/homework/:id/file` | 查看作业原文件 |
| PATCH/DELETE | `/api/homework/:id` | 编辑 / 删除作业（删除时级联辅导问答） |
| PATCH | `/api/homework/:id/ai-help` | 打开或关闭该次作业的 AI 辅导 |
| PATCH | `/api/homework/:id/review` | 打分、评语、家长笔记与状态 |
| GET/POST | `/api/learners/:id/homework/:homeworkId/tutor` | 查看 / 发起 AI 作业辅导（孩子需先由家长打开开关） |
| GET/POST | `/api/homework/:id/evaluations` | 家长读取 / 提交孩子作业照片并调用 AI 评价（仅家长） |
| POST | `/api/learners/:id/homework/:homeworkId/submissions` | 孩子拍照提交自己的作业（只返回提交摘要，不返回 AI 信息） |
| POST | `/api/homework/:id/submissions/:submissionId/evaluate` | 家长对孩子已有提交补做 AI 评价 |
| GET | `/api/homework/:id/evaluations/:evaluationId/files/:index/file` | 家长查看孩子提交的作业原文件（支持 `?token=`） |
| GET/POST | `/api/ai-teachers` | AI 老师列表 / 新建自定义老师（家长） |
| PATCH/DELETE | `/api/ai-teachers/:id` | 编辑或启停 / 删除自定义老师 |
| POST | `/api/ai-teachers/:id/clone`、`/reset` | 克隆老师 / 重置内置老师提示词 |
| POST | `/api/ai-teachers/import` | 从 SKILL.md、ZIP 或下载地址导入 AI 老师 |
| GET | `/api/learners/:id/qa?date=&kind=` | 问答记录;可按日期与 `kind=textbook/homework` 筛选;返回记录与可用日期 |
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
| GET | `/api/reading-library?band=` | 学段公共书库（含文件夹 groupId） |
| GET/POST | `/api/reading-library/groups` | 课外书文件夹列表 / 新建文件夹（band + parentId，可无限嵌套） |
| PATCH/DELETE | `/api/reading-library/groups/:id` | 重命名 / 移动 / 删除文件夹（keep 内容上移，purge 连书与进度一起删除） |
| PATCH | `/api/reading-library/:id` | 移动书籍到文件夹（groupId，空字符串表示根目录） |
| GET | `/api/recommended?band=` | 分学段推荐书单 |
| POST | `/api/reading-library/from-recommended` | 旧接口:仅创建待上传占位,界面已改为直接上传 |
| GET | `/api/reading/:bookId/chapter/:index` | 读某一章 |
| GET/POST | `/api/media/groups` | 音乐/视频分组树 / 新建分组(kind 区分音乐视频,parentId 支持无限层级,stages 为学段数组，可多选，空为通用) |
| PATCH/DELETE | `/api/media/groups/:id` | 重命名 / 移动分组(防环) / 调整学段 / 删除分组(内容上移) |
| GET | `/api/media/items` | 媒体条目列表(可按 kind、groupId 过滤；limit/offset 分页，sort=name/created/size/duration，order=asc/desc) |
| POST | `/api/media/items/upload` | 上传音频/视频文件(最大 2GB,multipart 字段 file) |
| POST | `/api/media/items/link` | 新增外链媒体(只保存地址,点击跳转原站) |
| PATCH/DELETE | `/api/media/items/:id` | 编辑 / 删除媒体条目(删除文件时连带清理磁盘) |
| GET | `/api/media/items/:id/file` | 媒体文件流(支持 Range 与 ?token=,供音视频标签播放) |
| GET | `/api/media/items/:id/play` | 独立播放页信息：授权校验、内容与分组元数据 |
| GET | `/api/media/items/:id/cover` | 封面缩略图(上传/导入时自动生成,支持 ?token=) |
| POST | `/api/media/items/:id/cover` | 重新抓取封面(本地关键帧/内嵌封面/网页 og:image) |
| GET | `/api/media/my` | 学生端可见媒体：内容、完整文件夹树、根文件夹/根文件标记（按个人/班级授权与子分组继承） |
| GET/PUT | `/api/media/grants` | 读取 / 覆盖保存某条内容或分组的授权对象(learnerIds、classIds) |
| GET | `/api/media/grant-summary?kind=` | 列表页授权数量统计 |
| POST | `/api/media/items/inspect` | 智能导入前检查链接：识别单个内容或剧集，剧集返回完整分集名称与时长，不创建下载任务 |
| POST | `/api/media/items/download` | 智能导入:直链直接落盘,网页地址交给 yt-dlp;视频可选仅音频；`playlistChoice=all/single/selected`，选择指定集时传 `episodeIndexes` |
| GET | `/api/media/jobs`、`/api/media/jobs/:id` | 下载任务列表 / 单任务进度轮询 |
| GET | `/api/parent/network` | 本机与局域网访问地址（IPv4） |
| GET | `/api/parent/overview/content` | 概览资源统计（教材、课外书、音乐/视频、专项、AI 应用、备课、问答） |
| GET/POST | `/api/app-credentials` | AppId 列表 / 新建 AppId（AppKey 只返回一次） |
| PUT/DELETE | `/api/app-credentials/:appId` | 修改名称与授权范围 / 删除 AppId |
| POST | `/api/app-credentials/:appId/reset` | 重置 AppKey（旧 Key 立即失效） |
| GET | `/api/app-credentials/:appId/logs` | AppId 调用日志（保留 90 天） |
| GET | `/api/open/me` | AppId/AppKey 自查 |
| GET | `/api/open/learners`、`/textbooks`、`/reading`、`/media` | 按 scope 放行的只读接口 |
| GET/POST | `/api/mcp-clients` | MCP 客户端列表 / 签发 Token |
| POST | `/api/mcp-clients/:id/rotate` | 轮换 Token（可设置旧 Token 宽限期） |
| POST | `/api/mcp-clients/:id/bundle` | 下载 MCP 配置包 ZIP（配置、Skill、工具参考、README） |
| POST | `/api/mcp-clients/:id/disable`、`/enable` | 禁用 / 启用 MCP 客户端 |
| POST | `/api/mcp-clients/:id/revoke-old` | 提前结束旧 Token 宽限期 |
| DELETE | `/api/mcp-clients/:id` | 删除 MCP 客户端 |
| POST | `/mcp` | MCP Streamable HTTP 端点（Bearer Token 鉴权） |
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
| GET | `/api/reading/:bookId/file` | 课外书原文件(PDF/TXT/EPUB/MOBI/AZW3 等) |
| GET | `/api/reading/:bookId/text` | 按原编码解码后的 UTF-8 原文 |
| POST | `/api/reading/:bookId/reparse` | 用原文件重新识别编码并解析章节(家长) |
| DELETE | `/api/textbooks/:id`、`/api/reading-library/:id` | 删除教材 / 课外书 |
| GET | `/api/learners/:id/prep` | 按孩子年级/学期读取备课目录 |
| GET/POST | `/api/learners/:id/prep/:lessonId`、`/generate` | 孩子专属备课卡与生成（历史共享卡作为内部底稿复用） |
| PUT | `/api/learners/:id/prep/:lessonId/note` | 家长备注 |
| GET | `/api/learners/:id/report?period=` | 单个学习者的统计报告(day/week/month/term) |
| GET | `/api/learner-groups/:id/report?period=` | 班级统计报告,含班级汇总与每位学生明细 |
| GET/PUT | `/api/parent/models` | 多供应商/多模型配置(Key 只回掩码;留空表示不修改) |
| POST | `/api/parent/models/test` | 单模型或整条供应商的连接测试 |
| GET | `/api/parent/usage/overview` | AI 用量总览(可按时间/能力/供应商模型筛选) |
| GET | `/api/parent/usage/entities` | 按孩子汇总的 AI 用量 |
| GET | `/api/parent/usage/apps` | 按 AI 应用汇总的 AI 用量 |
| GET | `/api/parent/usage/system` | 教材目录解析、按年级备课等系统任务用量 |
| GET | `/api/parent/usage/options` | 用量筛选用的历史供应商/模型 |
| GET | `/api/parent/usage/daily?days=` | 近 N 天每日 Token |
| GET | `/api/parent/usage/entity?refId=&days=` | 单个孩子的能力/模型/每日/最近调用明细 |
| GET | `/api/parent/audit?category=&limit=&offset=&from=&to=` | 分类审计日志（八类，支持分页与时间范围） |
| GET/PUT | `/api/parent/profile` | 读取 / 修改管理员昵称 |
| PUT | `/api/parent/password` | 修改家长管理员密码(需当前密码,其他家长会话退出) |
| GET/PUT | `/api/parent/mail` | 家庭模式邮件通知配置（SMTP 密码只存本机且不回显） |
| GET/PUT | `/api/parent/session-policy` | 后台 / 孩子端登录有效期（小时） |
| POST | `/api/parent/mail/test` | 使用已保存配置发送一封品牌模板测试邮件 |
| GET | `/api/migration/modules` | 数据迁移模块清单（数据库 / 教材文件 / 阅读 / 影音 / 作业 / 教研） |
| GET | `/api/migration/export?token=` | 流式下载全量 tar.gz：两套数据库快照 + 所有资源文件 |
| POST | `/api/migration/inspect` | 上传备份并检查清单、来源、可选模块（不修改现有数据） |
| POST | `/api/migration/import` | 二次确认后按模块全量覆盖导入；`confirm:true` 必填 |
| GET | `/api/ai-status` | 孩子端 AI 是否可用（无模型时明确返回不可用） |
| GET | `/api/health` | 健康检查 |

## 当前范围与已知边界

- 已实现:首次初始化与管理员密码、孩子档案添加与多孩子管理、配对码、教材/课时/打卡、练习与间隔复习、阅读进度、提问、作业布置/AI 识别导入/AI 辅导/批改、学科 AI 老师 Skill、备课卡生成与引用核对、统计报告、模型配置、AI 用量统计、审计日志、系统设置与管理员密码修改、学习者头像与家长辅导提示词、班级分组与班级报告、学习者禁用与删除、AI 应用生成与孩子端使用。
- **学校“老师-学生”模式**:一套部署内置家庭与学校两个独立数据空间，管理员后台一键切换，服务端按活动空间路由读写并禁用另一侧接口。在家庭版之上增加学校、学期、员工账号、教师任课、教师工作台、学生学习分析、干预记录、学期评语工作流、匿名学生评教、家长查看码、教研项目与区域聚合视图。家庭模式固定绑定家庭空间；家庭版原有入口、教材、练习与 AI 能力保持不变。
- **多学校独立管理**:「学校设置」可创建多所学校，管理员全局管理，不依赖“当前学校”状态。学生、班级、教师在创建时显式指定所属学校（学生可调整学校，换校自动移出原班级）；每所学校有独立学期、班级、学生、评语、评教与教研项目；用户、班级、评语、评教、教研与学校概览均按学校过滤查看。教师的教师工作台绑定自己所属学校，学生和家长查看按学生所属学校取当前学期。
- **教研员授权**:教研员/督导账号在创建或编辑时勾选授权学校。区域视图只列出被授权学校，访问未授权学校的班级结构返回 404；新增学校不会自动授权给已有教研员，需要管理员显式追加。
- **教研闭环与资源库**:每个教研项目是一个学科组空间，可依次记录集体备课、听评课、主题研讨与复盘，形成“共备、观课、复盘、沉淀”的完整周期。资源库支持外部链接、文字记录和文件上传（单文件 25MB），资源与项目都按学校隔离，管理员可在评价中心看到活动数与资源数。
- **评语与评教闭环**:评语按“草稿 → 待审核 → 已通过 → 已发布”流转，退回后教师可修改再提交；学生与家长只能看到已发布内容。评教按班级与学科发起，学生匿名提交，达到教师设置的最小样本后才展示汇总，教师与管理员都看不到学生身份。
- **区域与多校边界**:区域视图只返回学校、班级、学科与聚合数量，不返回学生姓名、评语正文与评教原始回答。当前发布版以“多所学校 + 全局单管理员”为边界，尚未实现教育集团层级、跨校共同体、跨校教研资源库、单点登录与教务/考试系统对接。
- **公共课本库**:教材按「年级 × 册次 × 科目 × 版本」存放,不属于任何孩子;矩阵页一眼看出缺口。**每格有上/下/全**:导入“全”后只显示全(上下学期都可见),导入上或下后不再显示全,二者不可并存。
- **学龄前教材与《指南》**:学龄前没有全国统一教材,教材管理提供《幼儿园教育指导纲要(试行)》与《3-6岁儿童学习与发展指南》原文链接。教材矩阵按小班/中班/大班和健康、语言、社会、科学、艺术五个领域组织,每个领域可上传一本或多本 PDF/链接,不会覆盖同领域已有教材。每个年龄段在矩阵内直接展示《指南》该年龄段的领域卡片(方面、目标数与年龄期望),点击查看完整指南;科学领域包含“科学探究”和“数学认知”两个方面。
- **内容导入**:教材可在[国家中小学智慧教育平台](https://basic.smartedu.cn/tchMaterial)按「学段 → 年级 → 学科 → 版本」查找。**直接粘贴平台教材详情页链接,系统会自动解析出真实 PDF 并下载解析**(平台详情接口公开、无需登录);原有的本地文件上传与 PDF 直链方式保留。每本教材会保存**用户提供的原始链接**和**实际 PDF 地址**,在课本详情里可直接打开。
- **课外书与专项包批量迁移**:课外书和专项训练同样支持导出 ZIP、上传比对差异、增量导入和全量覆盖。课外书包包含书目、讲法、章节文本与电子书原文件;专项包包含类别、学段、难度、目标、讲解和练习。导入前分别列出新增、有差异、冲突、包外和完全一致,确认后才写入;阅读进度、专项完成记录不会进入内容包。
- **教材包批量迁移**:教材管理支持导出 ZIP 教材包,包内包含目录、页面文本与原始 PDF,可直接导入另一套 EasyTutor。导入前先上传并比对,分别列出新增、有差异、册次冲突、当前库多出和完全一致;用户选择「增量导入」或「全量覆盖」后才写入。全量覆盖可选择同时删除包外教材,覆盖时按目录重建课时并尽量保留同序号课时的学习进度。
- **阅读教材**:后台课本详情里点「阅读教材 ↗」会在**新标签页**直接打开原始 PDF;左侧目录按单元/课时跳转,右侧原生 PDF 查看器按页码定位,支持上一页/下一页、页码跳转和键盘方向键;可切换文字版,旧数据没有 PDF 时才回退到提取文本。手机端目录收进抽屉。
- **孩子取书**:学习者只保存年级、学期、教材版本;换年级或换学期自动读库里对应的书。孩子端「课本」页是大画布阅读器:用 **pdf.js** 渲染原版 PDF,可切换「适宽 / 整页」、支持全屏阅读,默认定位到当前课时的起始页;旧数据没有 PDF 时才回退到提取文本。左侧目录直接换课,学习建议从右侧抽屉展开。课本页的「老师讲本页 / 老师讲本课」和「听建议」都支持 **AI 讲解**:模型以对应学科老师的口吻,按教材顺序带孩子看图、想问题、总结,而不是逐字念课本;拼音、多音字、数字和符号按正确读音写进讲稿,再用 Edge 神经网络语音合成。首次讲解会缓存讲稿和音频,失败时回退浏览器语音。讲解会把教材文字发送给模型和 Edge 语音服务。
- **孩子端学习建议**:家长在孩子工作台「备课」生成备课卡时,会同步生成孩子能看懂的本课学习建议并随课时保存(按年级/学期/版本共享)。建议包含:这节课讲什么、要掌握的知识点与用法、预习/学习/复习三步、学完自检;按「激活旧知 → 先猜后看 → 图文对应 → 自我解释 → 合书回忆/间隔复习」组织,不直接给课本练习答案。旧备课卡在升级后由服务端在后台补生成;没备课的课时先显示通用自学路径,并提示家长备课。
- **课外书**:课外书按「学段」存放在公共书库(学龄前 / 1-2 年级 / 3-4 年级 / 5-6 年级 / 初中 / 高中),不属于某个孩子;孩子在哪个学段就自动看到对应书库。每个学段支持无限层级文件夹,可新建、重命名、删除、拖拽整理书籍,上传时可选择目标文件夹。快速预览推荐书单只提供书目与阅读建议;点「上传并加入」选择家庭合法拥有的电子书后才进入书库;PDF、TXT/Markdown、EPUB、MOBI、AZW/AZW3、HTML、FB2 支持内嵌阅读,DOCX 按章节文本导入;PDF 始终用原版阅读器打开,扫描版 PDF(没有文字层)也不会出现空白章节,详情里会显示原文件大小。TXT 会自动识别 UTF-8 / GBK / GB18030 / UTF-16 与 Big5 编码,旧书可用「重新解析正文」修复乱码;EPUB/MOBI/AZW3 会同时抽取章节文本,用于目录、学习卡和孩子端章节阅读。阅读页支持字号缩放、窄/中/宽版心与纸白/米黄/护眼/淡蓝/浅灰/夜间六种主题(偏好跨设备标签页保存),宽屏下正文自动限宽居中,电子书插图按视口自适应;支持「上下滚动 / 左右翻页」两种翻页方式,左右翻页按可视高度动态分页并支持方向键、PageUp/PageDown 和触摸左右滑动;上下滚动会在章节末尾自动续接下一章正文,读起来是一整篇连续文章,不会切页、跳回顶部,也不显示上一章/下一章按钮。孩子端书架点书后进入独立阅读台:Pad 横屏为目录 + 正文 + 学习卡三栏,窄屏为全屏正文 + 目录/学习卡抽屉,学习卡、老师提问与阅读进度都在同一屏内;正文默认全屏,轻触屏幕呼出顶部返回/书名/章名与底部「目录 / 进度 / 阅读背景 / 字体 / 学习卡」,滚动模式同样连续续章,不再显示上一章/下一章按钮。手机端新标签页阅读器默认全屏沉浸:不常驻工具栏,轻触屏幕呼出顶部返回/书名/章名和底部「目录 / 进度 / 阅读背景 / 字体」四个按钮,再次轻触隐藏;目录使用抽屉,进度、背景、字体/行距/翻页方式使用底部面板。阅读进度按孩子单独记录。
- 教材保留**原始 PDF**(`data/books/`),课外书保留**原文件**(`data/reading/`),同时保存提取/章节文本;删除时同步删除文件。备份请连同整个 `data/` 目录一起备份。
- 备课生成：孩子工作台「备课」按孩子当前学期、学科和课时生成专属备课卡，不绑定其他孩子；不再提供按年级的通用备课入口。历史共享备课卡保留在库中，作为个性化生成的内部底稿复用。未配置模型时使用**本地模板**(引用仍逐条核对);配置模型后走模型生成,引用对不上的卡保存为 `draft`。模型返回空内容、超时或 JSON 不合法时会自动回退本地模板并在界面提示,不再直接报 502。**生成备课卡后会同步生成孩子端学习建议**，模型输出 JSON 不合法时自动重试一次，再失败回退到按备课卡整理的本地建议。
- **学期计划与学前发展指南**:学前孩子的学期计划固定显示健康、语言、社会、科学、艺术五个分类,即使某类还没有目标也会保留分组;目标可标注《指南》中的具体方面。页面提供当前小/中/大班发展指南入口。“AI 按指南制定”只生成可编辑草案,家长确认、修改或删除后再批量创建,并可选替换未完成目标或追加;未配置模型时使用本地指南模板。
- **模型设置**:多供应商、每供应商多模型;支持 OpenAI Completions / Anthropic Messages / OpenAI Responses 三种 API 格式;自定义请求头、逐模型连接测试、显式设置默认模型;供应商与模型列表支持拖拽排序,松手自动保存;改动自动保存,Key 只存本机且接口只回掩码。供应商预设分「常用 / 全部」两组并带品牌图标;OpenCode 系预设默认带 `x-opencode-session=${session_id}` 请求头。
- **音乐与视频库**:「内容」分组下新增音乐、视频两个库（位于课外书之后）。采用文件管理器布局：文件夹在前、文件在后，单击文件夹进入下一级，顶部面包屑返回上级；文件夹不限层级，支持拖拽重组与把文件拖进文件夹；文件夹可设置学段（可多选：学龄前 / 1-2 年级 / 3-4 年级 / 5-6 年级 / 初中 / 高中，不选即通用），顶部提供学段筛选，子文件夹默认继承父级学段，学段只作用于顶层文件夹。提供图标、列表、详细信息三种视图切换，布局偏好保存在本机；另提供「所有文件」平铺入口，服务端分页并支持按名称、导入时间、文件大小、时长排序。在页面内单击右键可直接新建文件夹、上传文件、添加链接或智能导入到当前文件夹。删除文件夹时子文件夹与内容自动上移到上一级。每个条目支持三种来源：本地上传音视频文件（单文件最大 2GB）、外部链接（只存地址，点击跳转原站）、智能导入。智能导入先探测直链（Content-Type 为 audio/video 或扩展名匹配）后流式落盘；网页地址（B 站等）交给 yt-dlp 解析，视频可二选一“保存视频”或“仅音频”。音频链路参考 WorkBuddy 的 bilibili-audio skill：yt-dlp 先抽取最佳音轨到临时目录，ffmpeg 转 MP3 V0，ffprobe 校验时长大于 0，最后清理临时文件；B 站偶发的 No video formats 会隔几秒自动重试最多 3 次。需要登录/会员的内容可把 cookies.txt 挂进容器并设置 `YTDLP_COOKIES=/data/cookies.txt`。智能导入弹窗先点「检查链接」，不会立刻下载。单个内容会显示「开始下载」；剧集则提供「下载当前」「选择下载内容」「下载全部 N 集」。进入选择后会列出全部分集名称与时长，支持全选、反选和逐集勾选，再下载所选；B 站多 P 视频优先调用官方 view 接口读取完整分 P 目录，yt-dlp flat 目录作为兜底。选择后逐集导入并逐条入库，进度按已选集数推进。任务进度写库，前端轮询显示百分比。文件保存在 `data/media/`，播放接口支持 Range，可拖动进度条；删除条目会同步删除文件。封面在上传或导入时自动生成：视频取关键帧，音频优先取内嵌专辑封面，外链优先读取网页 `og:image`，都没有时生成按类型配色的占位图；统一缩放到 320px 宽并压缩后以 data URL 存入数据库，不额外占用文件目录。导入后可以把整条内容或整个分组建权给孩子：家庭模式按孩子授权，学校模式既可按班级也可按单个学生授权；分组授权自动覆盖子分组及后续新增内容。孩子端「影音」只返回被授权的内容，未授权的文件与封面接口返回 404。媒体库随部署空间隔离：家庭空间与学校空间各有一份独立媒体库。
- **管理员资料**:系统设置的「管理员」模块支持修改管理员昵称，昵称与登录账号、密码分离，仅用于后台顶部导航和审计日志显示；登录账号与密码仍跨家庭/学校模式共用。昵称修改会写入系统级审计事件。
- **分类审计日志**:审计页按八类筛选：用户与登录、凭证管理、MCP 调用、API 调用、内容资源、孩子与学生、教学活动、设置调整。管理员登录成功/失败、教师/学生/家长登录、孩子切换都会入库；MCP 每次 `/mcp` 调用写入 `mcp_call_logs`，AppId/AppKey 每次 `/api/open` 调用写入 `app_call_logs`；凭证管理与管理员登录属于系统级事件，切换运行模式后仍可在审计中查看。日志显示时间、分类、操作者、事件、对象与详情，支持分页（每页 20/50/100/200 条、首页/末页与跳页）和时间范围筛选（今天/近 7 天/近 30 天/全部/自定义起止日期）；审计页固定视口高度，只有日志列表滚动。孩子页审计使用同一套时间范围与分页方式，并支持成功/失败筛选；不记录密码、Token、AppKey，接口调用日志保留 90 天。
- **AppId / AppKey**:系统设置新增「AppId / AppKey」模块，用于服务端接口调用。AppId 公开可复制，AppKey 只在创建和重置时显示一次，数据库只保存 SHA-256 哈希；列表只显示 Key 前缀、授权范围、调用次数、最近调用时间。支持创建、修改名称与授权范围、重置 Key、删除，以及按 AppId 查询调用日志（保留 90 天）。授权范围沿用 MCP 的模块 scope，并支持「全部权限」；调用方在请求头携带 `X-App-Id` 与 `X-App-Key`，当前开放 `/api/open/me`、`/learners`、`/textbooks`、`/reading`、`/media` 只读接口，按 scope 放行。凭证绑定签发时的运行空间，切换模式后仍读取原空间数据。
- **MCP 教材工具**:MCP Server 已实现按授权范围开放的工具：`connection_test`（无需业务权限的连通性自检，返回服务端、Token 客户端与授权范围）、`textbook_library_overview`（教材覆盖与书单）、`textbook_get`（教材详情与目录）、`textbook_pages`（分段读取页文本，最多 20 页）、`textbook_import_preview`（从智慧教育平台链接或 PDF 直链解析目录，返回 jobId）、`textbook_import_commit`（正式写入教材库，需显式 replace）、`textbook_delete`（需 confirm=true）。只读、导入、删除分别由 `textbook:read`、`textbook:write`、`textbook:delete` 控制，未授权的工具不会出现在 `tools/list` 中；每次 `tools/call` 都写入 MCP 调用日志。
- **MCP Server 与 Agent Token**:系统设置采用「模块导航 + 主显示区」双列布局，包含大模型、MCP Server、AppId / AppKey、邮件通知（家庭模式）、管理员、数据迁移、运行模式，运行模式固定在最后。MCP Server 可为 Claude、Cursor 等 AI Agent 签发独立 Token（`etm_` 前缀），权限按 scope 授权（教材、课外书、音乐/视频、学习者等，音乐/视频的读取、写入、删除、授权分别独立），明文只在创建或轮换时显示一次，数据库只保存 SHA-256 哈希；支持按名称、权限、到期时间管理，支持平滑轮换（旧 Token 宽限期）、立即结束宽限期、禁用/启用和删除。MCP 签发或轮换成功后可直接下载配置包 ZIP，内含 `mcp-config.json`、`skill/SKILL.md`、工具参考、示例与 README；弹窗同时生成一段可复制的「接入提示词」，用户可直接发给 ZCode、Workbuddy、Codex 等客户端，提示词要求客户端实际添加 MCP、调用 `connection_test` 并回传 `ok:true` 与客户端名称，不以普通 HTTP 请求代替 MCP 调用。Token 列表下载的是不含 Token 的空配置，下载前会提示手动填入。MCP 端点位于 `/mcp`，使用 Streamable HTTP 与 Bearer Token，独立于管理员会话。设置页会列出本机、局域网网卡与已访问过的主机地址，可逐条复制；Docker 部署可用 `HOST_IPS=192.168.1.10,10.0.0.5` 显式补充宿主机地址。概览页提供内容与教学资源统计卡（教材、课外书、音乐/视频、专项训练、AI 应用、备课卡、问答记录，均可点击直达对应模块），并提供已签发 Token 的摘要（客户端名称、状态、权限数量、最近使用），不显示任何 Token 值，点击可直接进入系统设置的 MCP Server 项。管理员账号分为主管理员与家长管理员：主管理员是系统 owner；家长管理员有独立登录账号和密码，登录后拥有相同的家庭空间权限，并直接作为家庭共读的家长候选人。密码按账号独立保存为 scrypt 哈希，两个运行模式共用同一套管理员账号。
- **影音播放器**:孩子端影音改为影院式播放弹窗：深色播放器、标题/分组/时长/授权信息、画中画、全屏和「独立标签页」；支持音频唱片式封面展示。独立页 `/watch/:id` 使用同一播放器、深色全屏布局，并继续按音频/视频统计使用时长，额度耗尽时暂停并允许直接申请加时；从孩子端打开的新标签页会继承当前登录会话。
- **孩子端体验与学段风格**:孩子端按年级分为小学低年级、小学中高年级、初中、高中四套视觉风格（暖橙、青绿、靛蓝、墨蓝，分别调整主色、圆角、主视觉和高中标题字体），并保留同一套功能结构。提供 **10 套可选配色**:小学低年级默认童趣圆润的「阳光橙」，中高年级默认更清爽的「薄荷青」，初中起可使用全部 10 种并自己选择；选择写入孩子档案，重新登录仍保留。右上角头像菜单提供「界面风格」「导航设置」「退出登录」:导航入口可拖拽调整顺序、隐藏或恢复（至少保留 1 个），孩子端不再显示「家长入口」按钮。顶部导航调整为先「课本」后「作业」。影音模块按授权结构显示文件夹：授权文件夹从入口逐层进入，直接授权的单个文件会显示其上层目录链，不再把全部文件平铺在根目录；支持在全部已授权内容中搜索音乐或视频。AI 对话在未配置可用大模型时直接禁用入口并提示，不再返回固定模板答案；作业辅导对话框消息区独立滚动，输入框固定在底部；自由提问和作业辅导都支持浏览器语音输入（Web Speech API）。
- **数据迁移**:系统设置「数据迁移」支持流式全量导出两套 SQLite 数据库快照（家庭空间、学校空间）和全部资源目录（教材与课本文件、课外书、音乐视频、作业与评价、教研资源、导入缓存），生成 tar.gz 下载。导入先上传备份并检查清单与来源，支持全选或勾选模块，每个模块整体覆盖、不做增量合并；执行前必须经过二次确认，服务端还要求 `confirm:true`。数据库模块导入时会短暂进入维护状态，关闭 SQLite 连接、替换数据库文件并重新打开，同时保留当前管理员会话；文件模块按目录整体替换。备份包含管理员密码哈希、SMTP 密码和模型 API Key，需妥善保管。
- **登录有效期**:系统设置「管理员」中可统一配置后台登录和孩子端登录保留小时数，默认后台 12 小时、孩子端 168 小时（7 天），孩子端最少 24 小时，后台必须短于孩子端；设置只影响之后的新登录会话。
- **分类使用时长**:家长可为每个孩子分别设置 **AI 提问、看视频、听音频、课外阅读** 四类每日限额，留空表示不限制，且各孩子可不同。计时只统计主动行为：AI 对话面板打开、视频/音频实际播放、课外书阅读；单纯打开页面不累计。视频和音频按真实经过的时间计时，拖动进度条不会重置；音频在后台继续播放时仍计时，视频切到后台则暂停。课外阅读超过 2 分钟无滚动、触摸、按键或翻页会自动暂停计时，有操作后恢复。家长在「孩子 → 使用时长与限额」可查看今天每类已用、剩余与是否达上限，并单独重置某一类。AI 提问、视频、音频、阅读接口会在额度用完后返回 429；孩子端对应入口会提示并停止。今日用时以四类摘要卡展示，限额编辑集中在「调整限额」弹窗；用时历史新增「按天 / 按周 / 月历 / 热力图」四种视图：按天支持近 7/14/30/90 天和日期导航，柱状图按四类内容堆叠；按周查看一周七日；月历按日显示总用时并支持点击查看明细；热力图覆盖近一年，可切换全部、AI 提问、看视频、听音频、课外阅读，查看不同类型的时间分布。
- **站内信**:家庭模式「教学」分组新增「站内信」。孩子的用量耗尽提醒和加时申请在发邮件前先写入站内信；家长也可以按孩子发送任意标题和正文，查看收件箱、已发送以及孩子是否已读，并支持全部设为已读。孩子端顶部新增消息中心入口和未读角标，可查看家长留言、系统提醒，以及自己发出的加时申请和家长的阅读状态；孩子也可以一键全部设为已读。
- **邮件通知**:家庭模式系统设置新增「邮件通知」，可配置 SMTP 服务器、端口、SSL/STARTTLS、账号、授权码、发件人名称/邮箱与通知接收邮箱；密码只保存在本机数据库，接口不回显，并支持「保存并发送测试邮件」。孩子某类时长首次耗尽时自动发送一封提醒（同一孩子、日期、模块、限额去重，家长重置后可再次提醒）；孩子在学习台「我的」或阅读器点击「申请更多时间」时立即发送申请邮件，每次固定申请 30 分钟，邮件会列出孩子、模块、今日已使用、每日限额、累计使用、本次申请、今日累计申请分钟数与次数。所有邮件使用与站内一致的内嵌折页灯 Logo、易生花/EasyTutor 名称、暖琥珀配色和统一行文结构，并附纯文本兜底。
- **专项训练**:除教材和课外书外,按学段维护英语、奥数、写作、物理、科学、综合等专项。每个专项包含学习目标、专项讲解和练习任务;家长可新建、编辑、删除,孩子在自己学段自动看到,完成后按孩子记录进度。内置 11 个示例专项,可继续扩充。
- **班级与班级报告**:「用户」页支持创建、改名和删除班级，一个班级可以放多个学生，学习者可在自己的设置里切换班级。统计报告左栏按班级分组，点击班级即可查看全班汇总、完成课时、练习、正确率、错题、阅读与提问统计，以及每位学生的明细。删除班级不会删除学生或学习记录，学生只会移到未分组。
- **学习者头像与 AI 辅导提示词**:家长可在「用户」为孩子上传头像（自动裁成正方形并压缩，孩子端同步显示），并填写孩子的情况、学习习惯与薄弱点。孩子每次提问时，这段提示词会作为背景注入问答系统提示，仅用于调整讲解方式，不会显示在孩子端，也不会覆盖「先反问、不直接给答案」等教学规则。
- **AI 应用（第一阶段）**:概览页显示 AI 应用总数与已上线数量,点击进入管理;管理员用自然语言生成网页小应用，支持应用分组、应用新建/编辑/删除、应用级供应商与模型、生成对话、版本、源码查看、预览、部署/下线,并可开放给孩子;孩子端「应用」里只看到已上线且已开放的应。当前阶段生成的是无需构建的原生 HTML/CSS/JS 应用。生成对话框按个人网站 Apps 的输入区重构：上方大输入框、下方操作条，支持应用级供应商/模型切换、思考档、上下文用量估算、文本/代码附件、按应用保存草稿与上下文面板；模型菜单底部固定「管理模型」，用弹窗打开大模型设置，不离开当前应用对话；图片/PDF 等二进制附件、访问密码、封面与分享图、平台技能、服务端运行时、数据集合 API、应用包导入导出与流式生成将在后续阶段补齐。
- **AI 用量**:问答、备课、学习建议、作业识别、作业评价、作业辅导、教材目录解析、AI 应用等所有实际模型调用按一条记录写入 `ai_usage_events`(输入/输出 Token、供应商/模型、耗时、成功/失败);提供近一年热力图、7/30/90 天与全部范围、能力/供应商模型筛选、按能力(区分孩子/系统/AI 应用范围)、按模型、按孩子、按系统任务与按 AI 应用分别汇总,以及单个孩子/应用/系统任务的明细。教材目录解析和按年级备课属于后台任务,归入 `system` 作用域并在「系统任务」中按教材或课时列出;AI 应用消耗使用独立 `app` 作用域,不混入孩子统计。以厂商响应里的 `usage` 为准,没有返回 usage 的调用不记录,连接测试不计入。
- 媒体智能导入：仅支持公开可访问、无需登录的页面；需要登录/会员/地区限制的内容，yt-dlp 可能失败。请确保对下载内容拥有合法使用权，系统不内置任何版权内容。未实现:从教育部平台**批量自动抓取**教材(需要账号与授权,系统只支持你提供的合法链接)、语音提问、报告导出 PDF、多设备凭证吊销界面。这些在 `docs/proposals/小灯学习台-产品规格书.html` 中有条目,标为后续发布。
- 推荐书单是 21 本常用书目,不是官方 300 种全量;完整目录可按同一格式扩充 `server/seed/recommended.json`。
- 新库不包含演示教材/题库/备课卡;首次初始化只设置管理员账号,孩子档案与教材由家长进入后台后按需添加。

## 部署

见 [docs/DEPLOY-Windows.md](docs/DEPLOY-Windows.md)。

## 参与贡献

- 开发、测试与提交规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 安全问题请不要公开提交 Issue，按 [SECURITY.md](SECURITY.md) 私密报告。

## License

本项目以 [GNU Affero General Public License v3.0](./LICENSE) 发布。

你可以自部署、修改和分发；如果修改后的版本通过网络向用户提供服务，需要按 AGPL-3.0 的要求提供对应源码。
