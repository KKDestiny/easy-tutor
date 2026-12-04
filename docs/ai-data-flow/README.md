# 易生花 AI 数据流审计

审计日期：2026-12-03（对应提交 `40d6b1b`）
范围：`server/src` 全部 `chat()` 调用点、PI Agent、记忆表、作业/考试/阅读/媒体/评语相关路由与前端入口。

## 结论先行

1. **真正闭环的只有一条**：练习答题 → `learning_evidence` → `learner_skill_state` → 候选事实 → 家长确认 → `learner_facts` → 备课/出题/学期计划/阅读对话/研究/伙伴等 AI 上下文。
2. **作业、考试、孩子提问、家长/老师评语、阅读、媒体学习都收集了，但基本没有进入记忆主轨**；其中作业题目与历史分数会进入作业辅导 prompt，考试成绩与评语完全不被任何 prompt 读取。
3. **最严重的“设计存在但默认不可达”**：唯一带记忆的教学 Agent（`runTeachingAgent`）由 `agent_teaching_mode` 控制，默认 `off`，且全代码库没有任何写入该设置的入口。默认部署下，孩子提问走原生 `chat()`，只带教材页 + `ai_profile`，不读 facts / weakSkills / 错题。
4. **AI 产出几乎不回写记忆**：作业 AI 批改、问答、阅读对话、学习卡、媒体反思、学期计划目标都各自落表/展示，但没有任何一条回到 `learning_evidence` / `learner_facts`，因此 AI 不会从这些交互中“学会”任何东西。
5. **知识库是另一条独立数据面**：教材/课标/课外书/专项 + 人工知识卡 → 切块/倒排/哈希向量 → BM25+RRF 检索 → 6 条 AI 管线；但作业、问答、备课卡、学习建议、媒体反思从不入索引，检索日志 `kb_queries` 只做后台统计，且包导入/删除/归档不会触发同步。
6. **存在多处死代码/死字段**：`context_packs`、`learning_events`、`learnerContext.progress/events`、`prep.student.recent_mistakes`、`prep_guide`（个人备课路径）、`lesson_prep_cards` 的共享写入、`gradeOpenAnswer`、`markCardStale`、`dueFlashcards` 前端调用、媒体学习总结接口等。
7. **有一批数据没有结构化采集通道**：每题耗时、AI 回答理解度、考试逐题失分点、作业逐题对错、阅读过程/播放位置、孩子自主目标、AI 应用内行为等；另有一批已有自由文本或替代通道（提示按钮、记忆事实、教师评语、学习卡、媒体反思），但没接进证据与 AI。详见“断头路 vs 永远取不到的数据”。

## 图目录

| 图 | 类型 | 回答的问题 |
|---|---|---|
| [01-memory-loop.html](01-memory-loop.html) | dataflow | 哪条链路真正把“孩子行为”变成“AI 记忆”并被使用？ |
| [02-reachability.html](02-reachability.html) | dataflow | 每类输入最终停在哪？哪些进入了 AI，哪些只到展示/统计？ |
| [03-homework-loop.html](03-homework-loop.html) | workflow | 作业从拍照到评语，主流程哪里通了、哪里断了？ |
| [04-fact-lifecycle.html](04-fact-lifecycle.html) | lifecycle | 一条记忆事实如何产生、确认、生效、退休？谁能进入？ |
| [05-knowledge-base.html](05-knowledge-base.html) | dataflow | 知识库有哪些内容源、如何索引、谁在检索、哪里是断头路？ |

JSON 源文件与 HTML 同目录，便于后续修改重生成。

## 输入 → 处理 → 使用 总表

| 输入 | 谁输入 | 落库 | 加工 | 是否进入 AI | 结论 |
|---|---|---|---|---|---|
| 练习答题 | 孩子 | `questions` / `attempts` / `learning_evidence` / `learner_skill_state` / `learning_events` / `mistake_*` | 规则判分、错因分类、掌握度、SM-2 排期 | **是**：出题读 weakSkills；备课/计划/阅读/研究/伙伴/教学 Agent 读 facts+weakSkills | 唯一自动闭环 |
| 家长记忆事实 | 家长 | `learner_facts` | 直接 confirmed | **是**：同上 | 唯一“绕过证据”的直连输入 |
| 家长辅导提示词 | 家长 | `learners.ai_profile` | — | **部分**：原生 QA、作业辅导/批改、PI policy/tool 读；备课/计划/阅读/研究/伙伴不读 | 覆盖面不一致 |
| 作业布置/拍照拆题 | 家长 | `homework_assignments` / `homework_questions` | AI 拆题 | **是**：作业辅导上下文读题目 | 通了 |
| 作业逐题提问 | 孩子 | `qa(kind=homework)` | — | **否**：只存档；不写证据、不进下次 prompt | 断头路 1 |
| 作业提交照片 + AI 批改 | 家长/孩子提交 | `homework_evaluations` | AI 评分/问题/建议 | **否**：只给家长看；不回写记忆、不进下一次批改 | 断头路 2 |
| 家长作业评分/评语 | 家长 | `homework_assignments.score/parent_comment/parent_note` | — | **分数是**（历史行）；**评语否** | 半通 |
| 考试成绩 + 家长/老师评语 | 家长 | `exam_records` / `exam_scores` | `buildExamAnalysis`（纯规则，非 LLM） | **否**：无任何 prompt 读取 `exam_*` | 断头路 3 |
| 孩子提问（课本/作业/阅读） | 孩子 | `qa` | — | **仅一处**：PI Agent 的 `get_learner_context` 读最近 3 条；该 Agent 默认关闭 | 被开关挡住 |
| 学期评语 | 老师写、家长审 | `semester_comments` | — | **否**：学生/家长端展示 | 断头路 4 |
| 家长留言 | 家长 | `messages` | — | **否**：展示 | 断头路 4 |
| 评教 | 学生 | `feedback_campaigns` / `feedback_responses` | 聚合统计 | **否** | 统计 only |
| 阅读进度/章节问答/学习卡 | 孩子 | `reading_progress` / `qa` / `book_*` | 学习卡 AI 生成 | **部分**：章节问答读 facts+weak；进度只在作业 prompt 里当计数；卡片复习只更新排期 | 半通 |
| 媒体学习任务/反思 | 孩子 | `media_study_plans` | AI 生成任务 | **否**：反思只展示 | 断头路 5 |
| 使用时长 | 系统 | `learner_usage_daily` | — | **否**：只做限额、报表、邮件 | 治理数据 |
| AI 用量 | 系统 | `ai_usage_events` | — | **否**：只做成本看板 | 治理数据 |

## AI 管线清单（21 条）与上下文

| 管线 | 触发 | 实际注入 | 输出去向 | 读记忆？ |
|---|---|---|---|---|
| `qa` 原生 | 孩子提问（默认） | 教师 prompt + `ai_profile` + 教材页/KB | `qa` | 否 |
| `tutor` PI Agent | 孩子提问（mode=on/shadow） | facts + weakSkills + 教材页 + KB + 卡片 + 工具（错题/进度/最近提问） | `qa` / `agent_runs` | 是（但默认关） |
| `homework_tutor` | 孩子作业提问 | 题目 + `ai_profile` + attempts 统计 + 易错 tag + 作业历史分数 + 教材依据 | `qa(kind=homework)` | 否（不读 facts/mistake_entries） |
| `homework_parse` | 家长导入 | 图片/文本 + 年级/学科 | `homework_questions` | 否 |
| `homework_evaluate` | 家长提交 | 同 `homework_tutor` + 作业照片 | `homework_evaluations` | 否 |
| `quiz` | 孩子生成练习 | 教材页 + 知识卡 + 本科 weakSkills | `questions` | 是（仅 weakSkills） |
| `memory_candidates` | 家长点生成 | skills + evidence + 已有 facts | `learner_facts(candidate)` | 是（唯一写记忆的 AI） |
| `prep` | 家长备课 | 教材页 + 全部课标 + 知识卡 + 底稿 + facts + weakSkills | `learner_prep_cards` | 是 |
| `prep_guide` | 共享备课/启动回填 | 教材页 + 备课卡 | `lesson_learning_guides` | 否；个人备课不调用 |
| `semester_plan` | 家长生成计划 | facts + weakSkills + 教材进度 + 家长 brief | `semester_plan_goals` | 是 |
| `research` | 家长/教师 | facts + KB 检索 | `research_reports` | 是（仅 facts） |
| `partner` | 家长/教师 | facts + weakSkills + 线程历史 | `partner_messages` | 是 |
| `reading_chat` | 孩子阅读提问 | facts + weak 名称 + 章节原文 + 客户端历史 | `qa` | 是 |
| `reading_cards` | 孩子/家长 | 书名/章节/年级 | `book_blocks` / `book_flashcards` | 否 |
| `media_study` | 孩子/家长 | 标题/简介/时长/年级 | `media_study_plans` | 否 |
| `creative` / `creative_art` | 家长 | 主题/学科/年级 | `creative_projects` | 否 |
| `tts_script` | 孩子朗读 | 教材页 + 学习建议 | TTS 缓存文件 | 否（只读 guide） |
| `textbook_toc` | 管理员导入 | PDF 前 10 页 + 年级/学科 | `textbooks.toc` / `lessons` | 否 |
| `app` / `app.generate` PI | 管理员 | 应用名/描述/历史/文件 | `ai_apps` / `ai_app_versions` | 否（无学习者数据） |

说明：`qa` 原生路径在 `agent_teaching_mode=off` 时生效；该设置无写入入口。`homeworkTutorContext(..., {evaluation:true})` 的 `evaluation` 参数在函数体内未被使用。

## 知识库数据面（独立于学习记忆）

图：[05-knowledge-base.html](05-knowledge-base.html)

### 内容 → 索引

| 来源 | 索引单位 | authority | 进入方式 |
|---|---|---|---|
| `textbooks`（`archived=0`） | 每页一个 chunk，按课时页范围映射 `lesson_id` | 90 | `syncAllSources()` |
| `standards` | 每条 `ref + quote` | 100 | 同上 |
| `reading_library`（`status='ready'`） | 每章一个 chunk，subject 固定语文 | 60 | 同上 |
| `special_modules` | 每个专项一条 | 70 | 同上 |
| `kb_cards` | 人工知识卡，发布前必须至少 1 条可回查教材引用 | — | 管理端撰写/审核/发布 |

索引落 `kb_sources` / `kb_chunks` / `kb_postings`（倒排）/ `kb_embeddings`（本地 256 维哈希向量，非语义模型）。检索 `kbRetrieve()` 做 BM25 + 向量余弦 + RRF 融合，并按 `subject/grade/term/edition/lessonId` 过滤、按 authority 与课时邻近加权；`retrieveCards()` 只取 `status='published'` 的知识卡，按查询词覆盖率排序。

### 谁在检索

| 管线 | 调用 | 说明 |
|---|---|---|
| 原生 QA | `kbRetrieve` | 只有未指定课时时才走 KB；有课时直接用教材页 |
| PI 教学 Agent | `kbRetrieve` + `retrieveCards` + `kb_search` 工具 | 预取 + 工具二次检索 |
| 备课 `prep` | `kbRetrieve` + `retrieveCards` | 教材页 + 知识卡 + 课标 |
| 作业辅导/批改 | `kbRetrieve`（`textbookGrounding`） | 作业题面 → 教材依据 |
| 深研 `research` | `kbRetrieve` × 3 个检索角度 | 研究报告 |
| 出题 `quiz` | `retrieveCards` | 只取知识卡，不走向量检索 |
| 知识库质量/评测 | `kbRetrieve` | 管理端 eval，不是面向孩子的回答 |

**不调用检索**：阅读对话、阅读学习卡、媒体学习、创作/插画、学期计划、伙伴对话、记忆候选、TTS、AI 应用生成。它们要么直读章节原文，要么只用 `learnerContext`。

### 知识库的断头路与风险

1. **`kb_queries` 只写不读（AI 侧）**：每次 `kbRetrieve` 都记录 query / top_ids / used_in / latency（含孩子问题原文），但只有 `kbStats()` 与后台页面读它，没有任何 prompt 使用这些检索历史。
2. **大量内容不入索引**：作业、`qa`、`lesson_prep_cards`、`lesson_learning_guides`、`book_blocks`/`book_flashcards`、`media_items`、AI 研究报告、创作项目、学习者记忆都不在 `kb_sources` 里；AI 要么直读原文，要么完全看不到。
3. **AI 生成物不回灌**：阅读学习卡、学习建议由 AI 生成但不进入 KB，下次检索无法复用。
4. **同步触发不完整**：只有单本教材/课外书导入（`routes/imports.js:318/408`）、setup、启动缺教材检查、手动 rebuild 会同步；教材包/阅读包/专项包导入、删除课外书、归档教材都不触发。`syncAllSourcesIfNeeded()` 只检查“有没有 source”和“新教材是否缺 source”，发现不了内容变更。
5. **阅读来源不清理**：`syncReadingBooks()` 只 upsert `status='ready'` 的书，不删除已删/下架书的旧 source；教材与专项有清理逻辑，阅读没有。
6. **知识卡不会自动过期**：`markCardStale()` 无调用方；教材重建/改版后已发布卡片仍按旧引用检索，直到人工 revalidate。
7. **向量是本地哈希，不是语义模型**：`kb/embeddings.js` 的 256 维 signed-hash 只是词面近似；远程 embedding 接口留了注释但未接。向量召回阈值 0.2，失败时退化为纯 BM25。
8. **知识卡覆盖率靠人工**：`coverageReport()` / `reviewQueue()` 只做管理端统计；没有“按课时自动生成知识卡”的管线。
9. **索引范围与权限**：`kb_sources` 没有 school/learner 维度，学校模式与家庭模式共用同一套内容索引（内容是公共教材，通常没问题，但需明确这是设计而非隔离）。
10. **检索预算固定**：各管线 `budgetChars` 不同（QA 2500、教学 2400、备课 1600、作业 grounding 2800、研究 1800），没有按模型上下文窗口动态调整。


## 断头路 vs 永远取不到的数据

两者不是一回事：

- **断头路**：数据已经产生并落库，但消费端缺失。可以通过接线修复，历史数据还在。
- **永远取不到**：当前代码与数据模型里根本没有采集通道。必须改产品/加埋点才能开始产生；**历史数据不可追溯**。

### 真正没有采集通道（当前代码与数据模型里没有任何入口）

| 数据 | 现状 | 对 AI 的影响 |
|---|---|---|
| 每题耗时 / 犹豫 / 修改过程 | `attempts` 只有最终 `choice` + `correct` + `created_at`，没有 duration、事件流或草稿 | 无法区分“熟练”与“蒙对” |
| 孩子对 AI 回答的理解度 / 满意度 | `qa` 没有评分或反馈列，前端也没有“懂了/没懂”入口 | 无法评估讲法是否有效 |
| 考试逐题失分点 | `exam_scores` 只到学科总分（可带学科备注），没有逐题/知识点拆分 | 只能看学科趋势，无法定位具体知识点 |
| 作业逐题对错 | `homework_evaluations` 是整份评价；`homework_questions` 只有 `status`，没有逐题作答/判定 | 作业无法生成 skill 级 evidence |
| 阅读过程信号（每页停留 / 回看 / 卡点） | `reading_progress` 只有章节完成；没有每页停留、回看事件 | 阅读 AI 看不到孩子读到哪卡住 |
| 视频 / 音频播放位置、完播率 | `media_study_plans` 有 `completed_at`，但没有播放位置/观看时长/完播率 | 只能知道“勾了完成”，不知道是否真的看完 |
| 孩子自主设定的目标 | 目标由家长（记忆事实 `domain=goal`）或 AI（`semester_plan_goals`）生成，孩子没有目标输入入口 | 目标是家长/系统的，不是孩子的 |
| AI 应用内行为 | AI 应用是静态托管页，没有埋点、没有后端接口 | 应用内学习完全不可见 |
| 同伴 / 社交 | 无表、无接口 | 无法做协作或同伴对比（也可能不需要） |
| 结构化考勤 / 课堂观察 | 教师有 `semester_comments` 与 `interventions` 自由文本，但没有考勤、课堂观察、提问记录表 | 老师端与 AI 都只能读自由文本，不能做结构化分析 |

### 有通道，但上一版说重了（更正）

| 数据 | 已有的通道 | 仍然缺什么 |
|---|---|---|
| 提示 / 求助行为 | 作业页有“第 X 题，先给我一个提示”“检查思路”按钮；请求写入 `qa(question_id)`，能看出卡在哪题 | 没有 hint level 字段，无法区分“独立完成 / 一级提示 / 二级提示”；`learning_evidence.independence` 仍永远写 `true` |
| 注意力 / 疲劳 / 习惯 | 家长可在“学习画像”新增 `habit` / `constraint` 记忆事实；`ai_profile` 占位符明确示例“连续 15 分钟需要休息” | 没有孩子实时自报或学习过程中的状态信号；自由文本依赖家长主动写 |
| 家庭环境 / 睡眠 / 运动 / 健康 | 同上：`learner_facts` + `ai_profile` 可写自由文本 | 没有结构化字段，也没有专门入口；AI 只能从家长文字里读到 |
| 课堂表现 | 学校模式有教师学期评语 `semester_comments`（含 evidence）与干预记录 `interventions` | 没有考勤、课堂互动、提问次数等结构化数据；且这些评语目前不被任何 AI prompt 读取 |
| 阅读理解 | `book_flashcards` 记忆卡 + `reading_chat` 章节问答，已经能反映理解/回忆 | 没有每页停留、回看、章节理解题；卡片复习结果也不写 `learning_evidence` |
| 媒体完成 / 反思 | `media_study_plans` 有任务勾选、`reflection` 反思、`completed_at` 完成时间 | 没有播放位置/完播率/理解题；反思也只展示，不进 AI |
| 目标 | 家长可用记忆事实 `domain=goal`；学期计划有 `semester_plan_goals` | 孩子不能自己设目标；计划目标也不被任何 AI 读取 |
| 作业困难点 | 每道题的 AI 辅导请求写入 `qa(homework_id, question_id)`，能看出孩子卡在哪题 | 没有逐题对错判定，无法直接变成 skill evidence |
| 开放题 | 作业 AI 可以整体评价孩子提交的自由作答照片/文字 | 没有结构化开放题判分（`gradeOpenAnswer()` 无调用方），也没有逐题结果 |

### 应该接通 vs 可以保持断头

**应该接通（不是“展示完就完了”的数据）**

| 数据 | 为什么不该是断头 | 应该喂给谁 |
|---|---|---|
| AI 作业批改结果 | 已经花了模型成本生成，下一次批改却完全看不到；同一个错误会被反复指出，评价也会前后矛盾 | 下一次 `homework_tutor` / `homework_evaluate` 上下文；`learning_evidence(type='homework')` |
| 考试成绩 + 家长/老师评语 | 最高权重的学习结果，学期计划/备课/作业辅导却完全看不到；评语是家长/老师对孩子的一手观察 | `semester_plan`、`prep`、`homeworkTutorContext`；评语进入 `factCandidates` |
| 家长作业评语 / 考试评语 | 孩子能看到、AI 看不到，等于“家长已经纠正过的讲法，AI 还会再犯” | 作业/考试上下文里的“家长观察”区；记忆候选 |
| 孩子提问（`qa`） | 最直接的困惑信号，目前只有默认关闭的 PI Agent 读最近 3 条 | 教学上下文、弱项统计、事实候选 |
| 学期评语 / 教师干预 | 学校模式下最专业的观察，只用于展示 | 教学/备课上下文（按角色与权限脱敏） |
| 学期计划目标 | 计划生成后没人读，目标变成装饰 | 备课、教学、出题 |
| 个性化备课卡 / 学习建议 | 已经为这个孩子生成，却只展示；教学 Agent 与 TTS 读不到 | 教学 Agent、TTS 讲解稿 |
| 阅读对话 / 学习卡复习 / 媒体反思 | 都是学习行为，却不写证据，系统不会从自己的教学里学习 | `learning_evidence`（弱信号）、事实候选 |
| `book_flashcards` 到期队列 | 排期算法在跑，但孩子端没有“今日到期”入口 | 孩子端复习任务 |
| `kb_queries` 失败检索 | 每次检索都记录了，却只做统计；失败的查询是最好的知识库改进线索 | KB 质量回路（补卡/补块），不是 prompt |
| `agent_teaching_mode` | 不是数据，但唯一带记忆的问答管线默认不可达 | 设置页 + 默认开启 |
| `context_packs` / `learning_events` | 死表/死字段，留着会误导后续开发 | 接通或删除 |

**可以保持断头（设计上就不该进 AI）**

| 数据 | 理由 |
|---|---|
| 审计日志、`ai_usage_events`、app/mcp 调用日志 | 治理与成本，不是教学上下文 |
| 屏幕时长 | 用于限额与家长报告；若要用于教学（疲劳判断）应单独征得同意，不应默认注入 |
| 评教 / 学生对老师的评价 | 角色分离与隐私；不应进入孩子的 AI 上下文 |
| 家长留言 | 沟通通道，不是学习证据；注入会带来隐私与误读风险 |
| 研究报告 / 创作项目 | 人类 artifact；复用是加分项，不接不算缺陷 |
| 知识库覆盖率 / 评测 / 审核状态 | 管理端运维；未发布内容本就不该被检索 |
| 教师干预记录 | 是否进 AI 取决于学校授权与角色边界，属于“可选接通”，不是必须 |

### 如果要补，优先补这三个

1. **提示级别 + 独立完成**：现有“先给我一个提示”按钮已经能区分求助题，只差一个 `hint_level` 字段和写入 `learning_evidence.independence`。
2. **AI 回答反馈**：一个“懂了 / 没懂”按钮，写 `qa` 或新表，驱动下一次讲法切换。
3. **逐题对错**：考试按题录入、作业按题判定，把整体评价拆成 skill 级 evidence。

阅读/媒体/状态签到不必从零做：阅读已有 `book_flashcards` 与 `reading_chat`，媒体已有 tasks/reflection/`completed_at`，状态已有 `habit`/`constraint` 记忆事实；缺的是把这些信号接进证据与 AI，而不是再造一套采集。

## 断头路与未接通清单

### P0：主链路级别

1. **教学 Agent 默认不可达**
   - `routes/qa.js:74` `getSetting('agent_teaching_mode', 'off')`
   - 全库无 `setSetting('agent_teaching_mode', ...)`，也没有前端设置项。
   - 后果：唯一读 facts/weakSkills/最近提问/错题/进度的问答管线在生产默认不可用；家长在“学习画像”里确认的记忆，对孩子的日常提问不起作用。

2. **只有练习能写记忆**
   - `learner/memory.js` 的 `recordLearningEvidence` / `recordLearningEvent` 仅被 `recordPracticeEvidence` 调用；后者仅被 `routes/learn.js:297` 调用。
   - `EVIDENCE_WEIGHTS` 里 `homework: 0.8`、`exam: 1.2`、`quiz: 1`、`qa: 0` 全部不可达。
   - 后果：不做练习的孩子，`skills/evidence/facts` 永远为空；作业、考试、提问再丰富也不产生记忆。

3. **事实候选只读练习证据**
   - `learner/factCandidates.js:89-114` 的 prompt 只有 skills + evidence + 已有 facts。
   - 后果：家长评语、考试成绩、作业表现、孩子提问都无法生成候选事实；这些数据即使被收集，也无法转化为长期记忆。

### P1：数据收集了但 AI 读不到

4. **考试成绩完全隔离**
   - `exam_records` / `exam_scores` 只出现在 `learning/exam.js`（纯规则分析）与 `routes/semester.js`（录入/展示）。
   - 任何 `chat()` 调用点都不读 `exam_*`；`buildExamAnalysis` 的结论也不进入 prompt。
   - 家长/老师写在考试上的 `parent_comment` / `teacher_comment` 只展示。

5. **AI 作业批改结果不回用**
   - `homework_evaluations` 只被作业 UI 与 `assignmentView` 读取；`homeworkTutorContext` 只读 `homework_assignments.score/status`，不读 AI 批改的 `score/result`。
   - 后果：下一次作业辅导/批改看不到上一次 AI 的评价与问题清单；批改结果也不会变成证据。

6. **家长作业评语不进 AI**
   - `homeworkTutorContext`（`homework.js:547-603`）只选 `due_date, subject, status, score`，不选 `parent_comment` / `parent_note`。
   - 孩子能看到评语，AI 看不到。

7. **孩子提问基本不进记忆**
   - `qa` 不被 `learnerContext`、`factCandidates`、作业上下文、出题读取。
   - 唯一读取方是 `teaching/tools.js:35-37` 的最近 3 条，且只在 PI Agent 内、默认关闭。

8. **阅读/媒体/评语/评教全部止于展示或统计**
   - 阅读：`reading_progress` 仅在作业 prompt 里当计数；`book_flashcards` 复习只更新排期，不写证据。
   - 媒体：`media_study_plans.reflection` 只展示；`mediaStudySummary` 无前端调用。
   - 评语/留言/评教：`semester_comments` / `messages` / `feedback_*` 无任何 prompt 读取。
   - 老师干预：`interventions` 只进学校统计。

### P2：死代码 / 死字段 / 未接通

9. `context_packs`：`saveContextPack()` 无调用方，表也无读取方。
10. `learning_events`：只被 `learnerContext` 读入 `events` 字段，但所有消费方只取 facts/weakSkills/skills/evidence，`events` 无人使用。
11. `learnerContext.progress`：无 prompt 消费；学期计划与教学工具各自另查 `progress`。
12. `prep.js` 的 `ctx.student.recent_mistakes`：查询了但 prompt 不引用。
13. `prep_guide`：个人备课不调用，只在共享备课（`generatePrepByGrade` 无调用方）或启动回填时运行；个人备课生成的孩子学习建议不落 `lesson_learning_guides`。
14. `lesson_prep_cards` 共享写入：唯一写入分支依赖无调用方的 `generatePrepByGrade`；新部署通常只有 starter guide，TTS 也读不到 AI 生成的 guide。
15. `learning/grading.js:78` `gradeOpenAnswer` 无调用方（没有开放题批改）。
16. `kb/cards.js` `markCardStale` 无调用方；教材重建后知识卡不会自动标记 stale。
17. `routes/learn.js:459` `dueFlashcards` 有服务端接口，但 `web/src/api.js` 的 helper 无页面调用。
18. `homeworkTutorContext` 的 `evaluation` 参数未使用。
19. `aiTeachers.expertise` 落库但聊天时不注入，只注入 `system_prompt`。
20. 知识库同步缺口：阅读/专项/教材包导入、删除书、归档教材不触发 KB 同步；`syncReadingBooks` 不清理已删除书的旧 source；`kb_queries` 只做后台统计，不进入任何 AI。
21. AI 教师在 `seedAiTeachers()` 只写系统库，学校模式若未单独建教师行，`pickAuthorizedTeacher` 可能找不到内置老师（部署条件风险）。

## 修复优先级建议

**P0：让已有设计真正可达**

1. 给 `agent_teaching_mode` 一个正式入口（模型设置或学段设置），默认改为 `on` 或至少在首次配置模型时提示开启；同时保留 shadow 观测。
2. 让 `homework_evaluate` 的结果回写 `learning_evidence`（`type='homework'`，skill 可由错题/知识点映射）或至少写入 `learner_skill_state` 的候选更新；把 `homework_evaluations.result` 纳入下一次作业上下文。
3. 把 `exam_records` + `buildExamAnalysis` 输出注入学期计划/备课/作业上下文（至少在“学科薄弱”维度）；让考试评语进入 `factCandidates` 的输入。

**P1：把“收集了”变成“可学习”**

4. 为 `qa` 增加轻量证据化：按学科/知识点打 tag（可从 citation/lesson 推断），写入 `learning_evidence`（`qa` 权重已存在但不可达）。
5. 作业问答/批改写 `learning_evidence(type='homework')`；家长评语进入 `homeworkTutorContext` 的 prompt（明确“家长观察”区，不与教材依据混淆）。
6. 阅读：章节完成/学习卡复习结果写证据；媒体反思作为 `factCandidates` 的输入或独立的“学习反思”事实域。
7. 评语（学期/作业/考试）进入 `learner_facts` 的候选生成，至少在家长确认后可用于备课与计划。

**P2：清理死代码、统一上下文**

8. 删除或接通 `context_packs`、`learning_events` 的消费方；统一 `learnerContext` 的 `progress/events` 使用口径。
9. 修复 `prep_guide` / `lesson_prep_cards` 的个人备课路径；让 TTS 读到真正个性化的学习建议。
10. 让 `factCandidates` 支持多来源证据（练习/作业/考试/提问/评语），并在 UI 标注每条事实的来源与证据链接。
11. 统一 `ai_profile` 的注入范围：要么所有个性化管线都读，要么明确它只服务于哪几条管线。
12. 建立“输出回写”约定：每个 AI 管线在落表时声明是否产生学习证据；避免再出现“AI 批改只给家长看”的孤岛。
13. 知识库：包导入/删除/归档都触发 KB 同步；`syncReadingBooks` 清理已删书来源；教材重建时调用 `markCardStale`；评估把 `kb_queries` 的失败检索纳入质量回路。

## 复现方式

```bash
cd docs/ai-data-flow
node <archify>/bin/archify.mjs validate dataflow 01-memory-loop.dataflow.json --quality showcase --json
node <archify>/bin/archify.mjs deliver dataflow 01-memory-loop.dataflow.json 01-memory-loop.html --quality showcase
# 02/05 为 dataflow，03 为 workflow，04 为 lifecycle
```

图表由 Archify 生成，HTML 自包含、可离线打开；`visual-check` 的横向containment 通过，纵向在 1440×900 等视口需要滚动（与 Archify 官方示例一致）。
