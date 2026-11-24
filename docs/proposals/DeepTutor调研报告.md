# DeepTutor 调研报告

> **调研目标**:评估开源项目 DeepTutor 能否作为家庭私有化部署的 AI 家教,服务于孩子的长期学习。
> **调研日期**:2026-11-19
> **信息来源**:GitHub 仓库(HKUDS/DeepTutor)、官方文档站(docs.deeptutor.info)、arXiv 论文(2604.26962)、中文社区评测

---

## 一、项目概览

| 项目 | 内容 |
| --- | --- |
| **名称** | DeepTutor — "Lifelong Personalized Tutoring"(终身个性化辅导) |
| **出品方** | 香港大学数据智能实验室(HKUDS,即 LightRAG、AutoAgent 等项目的同一实验室),主创 Bingxi Zhao |
| **定位** | 智能体原生(Agent-native)的学习工作台,把**讲解 → 练习 → 评估 → 复习**串成一整套闭环系统 |
| **开源协议** | Apache License 2.0(可自由商用、修改、私有部署) |
| **GitHub 数据** | ⭐ 60,733 stars / 7,353 forks(截至 2026-11-19),2025-12-29 发布首个版本,约一年内从 0 到 6 万星 |
| **活跃度** | 极高。4,100+ commits,几乎每周发版(最新 v1.7.3,2026-11-16);曾登 GitHub Trending 每日第一 |
| **官方声明** | "So far, we DO NOT have paid online products of any form" — 目前无任何付费在线产品,纯开源免费 |
| **论文** | arXiv:2604.26962《DeepTutor: Towards Agentic Personalized Tutoring》,2026-04 首发,持续修订中 |

**一句话理解**:它不是"把 PDF 扔给 GPT 问答"那种单次工具,而是一个**记得住孩子学过什么、错过什么、下一步该学什么**的完整教学系统 —— 接近把"真人 1 对 1 家教"的工作流产品化。

---

## 二、核心功能(教学闭环视角)

### 1. 讲解环节
- **Chat**:单一 Agent 循环,可调用工具、RAG 检索教材知识库、生成图像、咨询子智能体。选中答案文字可唤出 **Little Tutor** 侧边栏追问。
- **Solve(深度解题)**:展示完整推理过程的解题模式。
- **Immersive Reading(沉浸式阅读)**:在教材 PDF / 网页 / 视频(B站、YouTube)/ 音频旁边学边问,引用可回溯到来源原文,支持高亮和笔记。
- **Visualize / Math Animator**:基于 Manim 把数学概念渲染成动画(如函数图像、几何变换),适合抽象概念可视化。
- **Video Lesson**:生成视频课。

### 2. 内容重组环节
- **Book(活书)**:把选定资料(如一本教材 PDF)编译成可编辑的"交互式活书"——章节大纲先生成、后确认,内含测验块、闪卡块、时间线、交互 HTML、概念图等类型化内容块,每章带独立 Page Chat,可导出 Markdown。
- **Mastery Path(掌握路径)**:把学习目标拆解为**知识点图谱**,带按类型分级的掌握度门槛,引导式逐点学习,保留掌握度证据。这是"自适应学习路径"的核心。

### 3. 练习与评估环节
- **Quiz / Deep Question**:按材料生成测验。
- **Question Bank(题库)**:整理题目、答案、解析与**错题记录**。
- **Practice(间隔复习)**:对题目做回忆评分,自动安排**下次复习日期**(间隔重复,类似 Anki 算法思路),专攻薄弱环节。

### 4. 记忆与个性化(项目最大差异化点)
- **三层记忆系统**:L1 事件追踪(jsonl 明文)→ L2 按场景整理的事实(md)→ L3 跨场景综合(学习画像/偏好/近期状态)。**刻意设计为可读、可审计、可编辑的明文文件**,而非黑盒向量库,家长可直接查看 AI "认为"孩子处于什么状态。
- **Memory Graph**:可视化记忆证据链。
- **人格预设(Persona)**:可自定义教学风格(如"耐心的小学数学老师"),跨工作区复用。

### 5. 组织与督导环节
- **Task Board + Calendar**:学习任务看板、复习日程,可导出 .ics 到苹果/谷歌日历。
- **学习笔记本**:块编辑器,支持把闪卡**一键导出到 Anki**;可与"Dito"助手对任意段落追问。
- **多用户 + Learner 角色 + 监护人**(见第五节,家庭部署的关键能力)。

### 6. 知识库(RAG)底座
- 多引擎可选:LlamaIndex(默认,混合向量+BM25)、PageIndex、GraphRAG、LightRAG、WeKnora、腾讯 IMA、MarginNote 4、Kiwix(离线维基百科)、链接 Obsidian vault。
- 文档解析:MinerU、Docling、PyMuPDF4LLM 等,PDF/DOCX/PPTX 均可。
- 知识库可追踪 GitHub 仓库/文档站点自动同步;带 `deeptutor kb eval` 检索质量评测(Recall@k/nDCG 等)。

### 7. 其他(对家庭场景需谨慎的部分)
- **Partners**:持久化 AI 伙伴,可接入飞书、Telegram、QQ、微信、钉钉等 15 个 IM 渠道 —— 孩子可在微信里直接问家教。**同时也是孩子接触外部渠道的入口,部署时应禁用。**
- **My Agents**:可调用 Claude Code、Codex 等代码智能体(教育场景基本用不到,建议关闭)。
- **Deep Research**:带引用的研究报告(面向高年级/成人)。

---

## 三、技术架构

```
┌────────────────────────────────────────────┐
│  Web 前端: Next.js 16 + React 19           │
├────────────────────────────────────────────┤
│  后端: Python 3.11–3.14 + FastAPI (WebSocket 流式) │
│    ├ 单一 Agent 循环(共享会话上下文)        │
│    ├ 三层记忆系统(明文文件,可审计)          │
│    ├ RAG 引擎层(LlamaIndex/GraphRAG/...)    │
│    ├ 文档解析层(MinerU/Docling/...)         │
│    └ 模块化插件体系(Tools+Capabilities+MCP) │
├────────────────────────────────────────────┤
│  存储: 本地文件系统 data/ (SQLite+JSON+MD)  │
│  LLM:  云 API 40+ 家 / 本地 Ollama/vLLM 等  │
└────────────────────────────────────────────┘
```

- **语言**:Python(主)+ Node.js(前端)。
- **数据全部落在本机**:`data/user/settings/`(配置)、`data/users/<uid>/`(各用户对话史、记忆、知识库),可用 `DEEPTUTOR_HOME` 指定位置。
- **默认端口** `127.0.0.1:3782`,默认只绑定本机回环地址。
- **模块化架构**(v1.7.0 起):`deeptutor module list/install/enable`,按需安装能力,核心包只含 Chat+SDK。
- **无 GPU 硬性要求**:推理完全交给配置的 LLM 端点(云端或局域网本地模型均可)。

---

## 四、学术背书

论文《DeepTutor: Towards Agentic Personalized Tutoring》(arXiv:2604.26962)核心结论:

- **混合个性化引擎**:静态知识溯源(RAG 引用)+ 动态学习者记忆耦合,每次交互随学生状态演变。
- 两大核心能力:引用可溯源的题目辅导 + **难度校准的出题**(difficulty-calibrated question generation)。
- 提出 **TutorBench** 评测基准(基于大学课程五个领域 + 定制学习者画像 + 画像驱动的学生模拟器)。
- 实验数字:个性化指标平均提升 **10.8%**;五个骨干模型的通用 Agent 推理能力提升 **29.4%**。

⚠️ **注意局限**:TutorBench 基于**大学课程**构建,论文未直接验证 K12(中小学)场景效果 —— K12 适配需要家长自己上传对应教材、调整人格预设来弥补(见第七节)。

---

## 五、私有化部署方案(重点)

### 5.1 四种部署方式对比

| 方式 | 适合人群 | 难度 | 说明 |
| --- | --- | --- | --- |
| **桌面版(推荐起步)** | 家庭用户 | ★☆☆ | macOS(Apple Silicon/Intel DMG)+ Windows x64 安装包,**捆绑 Python+Node**,双击即用,无需终端。Windows 版未签名会触发 SmartScreen 提示 |
| **Docker** | 有家庭服务器/NAS 的用户 | ★★☆ | `docker run -p 127.0.0.1:3782:3782 -v deeptutor-data:/app/data ghcr.io/hkuds/deeptutor:latest`,数据持久化在命名卷 |
| **PyPI** | 会用命令行的家长 | ★★☆ | `pip install -U "deeptutor[full]"` → `deeptutor init` → `deeptutor start`,需 Python 3.11–3.14 + Node 20.9+ |
| **CLI(纯终端)** | 极客/无头设备 | ★★★ | `pip install deeptutor` → `deeptutor init --cli`,无 Web 界面 |

安装后统一进入 `http://127.0.0.1:3782`,配置向导(`deeptutor doctor` 可体检)检查就绪度。

### 5.2 模型配置 —— 完全支持本地模型,这是私有化的关键

**云端 API(40+ 家,OpenAI 兼容)**:OpenAI、Anthropic、Gemini、**DeepSeek**、**阿里 DashScope(通义千问 Qwen)**、**智谱 GLM**、月之暗面 Kimi、MiniMax、硅基流动 SiliconFlow、火山引擎、OpenRouter 等。中文主流模型全部覆盖。

**本地模型(官方一等公民支持,API Key 留空即可)**:

| 本地引擎 | Base URL | 备注 |
| --- | --- | --- |
| **Ollama** | `http://localhost:11434/v1` | 最简单,M 系列 Mac 友好 |
| **LM Studio** | `http://localhost:1234/v1` | 图形界面,Mac/Win 均可 |
| **vLLM** | `http://localhost:8000/v1` | 高吞吐,适合有 GPU 的服务器 |
| llama.cpp | `http://localhost:8080/v1` | 极致轻量 |
| Lemonade / OpenVINO | `http://localhost:13305/api/v1` 等 | Intel/NPU 设备 |

- **嵌入模型也可本地化**:Ollama 的 `nomic-embed-text`(768 维)即可驱动知识库检索,实现**全离线**。
- ⚠️ 配置写在 `data/user/settings/model_catalog.json`(Settings → Models 页面点选即可,无需改文件);旧的 `LLM_*` 环境变量已不生效。
- ⚠️ Docker 部署时容器内 `localhost` 指容器,需改用 `host.docker.internal` 访问宿主机上的 Ollama。
- 实验性玩法:**用 ChatGPT 订阅 OAuth 登录**(无需 API Key)、GitHub Copilot 设备码登录。

### 5.3 家庭多用户 + Learner 角色 —— 官方为"家长监督孩子"设计的机制

这是本次调研对家庭场景**最有价值的发现**,DeepTutor 内置了完整的"家长-孩子"权限模型:

1. **开启认证**:`data/user/settings/auth.json` 中 `"enabled": true` 并重启;访问 `/register` 注册的第一个账号自动成为**管理员(家长)**,之后注册关闭,全部改为邀请制。
2. **创建 Learner 账号**:家长在 `/admin/users` 为孩子创建账号,角色选 **Learner**:
   - **锁定学习能力与素材策略**(孩子不能随意换模型、换知识库、装技能);
   - 自动附加自适应学习档案(Learner profile);
   - **设备凭证**可设有效期和**每日使用限额**,可随时吊销(防沉迷的抓手)。
3. **监护人(Guardian)机制**:`data/system/guardians.json` 记录监护授权,获授权家长可**查看学习报告、批准学习素材、重置凭证**。
4. **严格的数据隔离**:每个用户独立 `data/users/<uid>/`(对话史、记忆、笔记本、知识库);**API Key 永远不下发给 Learner 会话**,未授权 LLM 时请求直接拒绝而非静默用家长的额度;管理员设置页对孩子完全裁剪。
5. **审计日志**:所有授权变更和资源访问记录在 `data/system/audit/usage.jsonl`,家长可审计孩子用 AI 做了什么。

### 5.4 安全加固要点(局域网/远程访问时)

- 默认只绑定 `127.0.0.1`,家用场景天然安全;若想让孩子用平板访问,建议经反向代理(Caddy/nginx)+ HTTPS,设 `cookie_secure: true`。
- 备份整个 `data/` 目录(含记忆和学习档案,这是长期使用的核心资产)。
- `auth_secret` 设强值并备份。
- 关闭/不配置 Partners 的 IM 渠道,避免孩子通过微信/QQ 无人监督地使用 AI。

### 5.5 硬件要求

官方未设硬性门槛。实际分两档:

| 方案 | 硬件 | 说明 |
| --- | --- | --- |
| 云端 API 为主 | 任意能跑 Python/Node 或 Docker 的机器(含老 Mac、树莓派级 NAS) | 本机只做编排和 RAG,无 GPU 要求 |
| 本地模型为主 | Apple Silicon Mac 16GB+ 内存(跑 Qwen 7–14B 量化);x86 建议 GPU 8GB+ 显存 | 讲题质量明显受限于本地模型数学能力 |

---

## 六、费用分析

- **软件本身**:Apache 2.0,完全免费,无任何付费在线产品。
- **云端 API 成本(量级估算,以各官网实时价格为准)**:日常"讲题 + 出题 + 复习"以文本为主,单次交互几万 token 以内。国产模型(DeepSeek/GLM/Qwen)每百万 token 人民币几元量级,**一个孩子每天 1–2 小时使用,月成本通常在几元到几十元人民币**;若用 OpenAI/Anthropic 旗舰模型则高一个数量级。Book 生成、Deep Research 是 token 大户,建议偶尔用。
- **本地模型成本**:电费,零 API 费用。代价是讲题质量天花板明显更低(尤其小学高年级以上的数学推理)。
- **搜索工具**:默认 DuckDuckGo 免凭据免费;可选自托管 SearXNG(完全私有)。

---

## 七、优劣势与风险

### 优势
1. **教学闭环完整**:讲解(Book/Reading/Solve)→ 练习(Quiz/题库)→ 评估(掌握度)→ 复习(间隔重复)→ 记忆(错题+画像),这正是"AI 家教"区别于"AI 问答"的本质,也是目前开源界最完整的实现之一。
2. **记忆可审计**:三层记忆全是明文文件,家长能直接看懂 AI 记了孩子什么,随时改——对未成年人场景极其难得。
3. **原生家长监督**:Learner 角色 + Guardian 报告 + 设备凭证限额 + 审计日志,不是事后补丁而是正式功能。
4. **完全私有化可行**:数据全在本机;模型可全本地(Ollama);检索引擎可本地;搜索引擎可 SearXNG 自托管。
5. **生态与背书**:港大实验室 + 60k stars + 论文 + 周更节奏 + 11 语言文档,长期维护风险低。
6. **中文生态友好**:中文 README、中文厂商 API 齐全、微信/QQ 渠道、B 站视频学习支持。

### 劣势与风险
1. **迭代过快 = 稳定性风险**:几乎周更,版本间有破坏性变更(如 1.6→1.7 需迁移步骤);家庭部署建议锁定版本、升级前备份 `data/`。
2. **K12 对齐靠自己**:论文验证的是大学场景;**中国中小学教材体系(人教版/北师大版等)、中考高考题型**需要家长自己上传教材建知识库、写人格预设来对齐,开箱即用程度有限。
3. **幻觉风险仍在**:AI 讲错题/解错答案的风险取决于底层模型;数学推理建议选强模型,并保留"让孩子给家长讲一遍"的人工校验环节。
4. **本地模型质量天花板**:全离线方案在数学讲题上与云端旗舰有明显差距,低年级(口算、概念解释)尚可,高年级慎用纯本地。
5. **部署仍有门槛**:桌面版最简单,但配 Learner 角色、认证、反向代理等需要一定动手能力(对 ZCode 用户来说不算障碍)。
6. **功能过剩**:Deep Research、Partners、CLI 智能体等面向成人/极客的功能,对孩子是干扰源,需要管理员主动裁剪。

### 与常见替代方案对比(简评)

| 方案 | 私有化 | 教学闭环 | 家长监督 | 成本 | 结论 |
| --- | --- | --- | --- | --- | --- |
| **DeepTutor 自部署** | ✅ 完全 | ✅ 最完整 | ✅ Learner/Guardian | 软件 0 + API 少量 | 家庭自建首选 |
| 学而思等学习机/商业 AI 家教 | ❌ 云端闭源 | ✅ K12 对齐好 | ✅ | 硬件数千元 | K12 题库对齐最好,但数据不可控、内容不可扩展 |
| 直接用 ChatGPT/豆包 App | ❌ | ❌ 纯问答 | ❌ | 订阅费 | 无记忆闭环,不适合当"家教" |
| 纯本地 Ollama + Open WebUI | ✅ | ❌ 需自己搭 | ❌ | 0 | 只有对话壳,无教学系统 |

---

## 八、给"家庭 AI 家教"的落地建议

### 推荐架构(混合方案,兼顾质量、成本、隐私)

```
┌─ 家里的 Mac / 小主机(NAS 更佳)────────────────┐
│  DeepTutor(Docker 或桌面版,锁定版本)          │
│    ├ 管理员账号 = 家长                          │
│    ├ Learner 账号 = 孩子(设备凭证+每日限额)     │
│    ├ 知识库 = 孩子的教材 PDF + 错题 + 课标资料   │
│    ├ 讲题主模型 = 云端国产 API(DeepSeek/GLM/Qwen)│
│    ├ 任务模型(起标题/闪卡)= 本地 Ollama 小模型   │
│    └ 嵌入模型 = 本地 Ollama nomic-embed-text     │
│  教材内容仅在调用云端 API 时出网(可接受);       │
│  对话记录/记忆/错题全部留在本机。                │
└────────────────────────────────────────────────┘
  孩子端:iPad/电脑浏览器经局域网访问(反代 + HTTPS)
```

若对隐私要求极高(教材、对话完全不出家门),切换为全本地模型,但建议只用于小学低年级或以概念讲解、语文英语阅读为主;数学推理仍建议走云端。

### 分阶段行动清单

1. **第 1 步(半天)**:在 Mac 上装桌面版或 Docker,接一个国产 API Key,自己先当学生试用一周(把一本教材 PDF 做成 Book + Mastery Path,感受质量)。
2. **第 2 步**:开启认证,自建管理员账号;为孩子建 **Learner** 账号,配置设备凭证与每日限额;关闭 Partners IM、Deep Research 等无关能力。
3. **第 3 步**:建知识库 —— 上传孩子当前学期的教材、讲义、试卷;用 `deeptutor kb eval` 验证检索质量;写一个人格预设(如"苏格拉底式引导,先问孩子怎么想,绝不直接给答案,用中文,鼓励式语气")。
4. **第 4 步**:固化使用仪式感 —— 每天固定时段用 Practice 复习(间隔重复自动排期),错题进题库;Calendar 设置复习提醒导出到家庭日历。
5. **第 5 步(每月)**:查看记忆文件和审计日志,了解孩子的薄弱点;备份 `data/`;锁版本缓慢升级。

### 效果预期管理

- 它擅长:讲概念、陪练出题、错题追踪、按记忆做个性化复习、把厚教材变薄(活书)。
- 它不擅长:替代真题题库的权威性(中考真题解析不如专业教辅精)、防作弊(孩子可让 AI 直接给答案 —— 靠人格预设约束 + 家长抽查审计日志)、以及情感陪伴(终究是模型)。

---

## 九、结论

**DeepTutor 是当前开源界做"私有化 AI 家教"的最佳起点**,没有之一级别的评价依据在于:它是唯一同时具备①完整教学闭环、②原生 Learner/监护人权限体系、③全栈本地化能力(模型/嵌入/检索/数据)、④顶级机构背书 + 60k star 社区活跃度的项目。主要工作量不在"部署软件",而在**内容准备(教材知识库)和教学约束设计(人格预设、权限裁剪)** —— 这恰好是家长能掌控、也值得投入的部分。

建议以"云端国产 API 做大脑 + 本机存一切数据 + Learner 账号隔离"的混合架构起步,先跑通一学期教材的完整闭环,再视效果决定是否加码全本地化。

---

## 附录:信息来源

- GitHub 仓库:[HKUDS/DeepTutor](https://github.com/HKUDS/DeepTutor)(含 [中文 README](https://github.com/HKUDS/DeepTutor/blob/main/assets/README/README_CN.md))
- 官方文档:[docs.deeptutor.info](https://docs.deeptutor.info/)([模型配置](https://docs.deeptutor.info/get-started/providers/)、[多用户部署](https://docs.deeptutor.info/get-started/multi-user/)、[Docker](https://docs.deeptutor.info/get-started/docker/))
- 论文:[arXiv:2604.26962 — DeepTutor: Towards Agentic Personalized Tutoring](https://arxiv.org/abs/2604.26962)
- 社区评测:[知乎《请不起 1 对 1 家教?港大开源了一个 24 小时在线的》](https://zhuanlan.zhihu.com/p/2080611653209568790)、[博客园《港大开源 AI 家教 DeepTutor:记住你学过的每道题》](https://www.cnblogs.com/-lee/p/22423619)
