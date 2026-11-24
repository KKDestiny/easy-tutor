# DeepTutor 备课能力(草案 v0.1)

把"备课"做成 **DeepTutor 自己的能力**:用它的教材材料、掌握路径、教师人格与这个孩子的错题,
写出一张给家长看的备课卡,并逐条核对引用。

本目录有两部分,可分开使用:

| 目录 | 作用 | 依赖 |
| --- | --- | --- |
| 根目录(`runner.py` / `validator.py` / `prompts/` / `example/`) | **独立参考实现**。用真实教材和真实模型先跑一节课,验证备课质量 | 只需 Python 3.9+ 与一个 OpenAI 兼容接口 |
| `integration/` | 放进 DeepTutor 源码的**能力草案**(`TurnCapability` + 模块清单) | 需要 DeepTutor 仓库与可用模型配置 |

---

## 一、先跑独立版(建议顺序)

```bash
cd deeptutor-prep

# 只看提示词,不调模型
python3 -I runner.py --context example/lesson_context.json --dry-run

# 真跑一节课(任意 OpenAI 兼容端点)
export PREP_API_KEY=sk-...
python3 -I runner.py \
  --context example/lesson_context.json \
  --base-url https://api.deepseek.com/v1 \
  --model deepseek-chat \
  --out-dir out
```

产物:

- `out/<learner>/<textbook>/<lesson>.json` —— 所有引用都核对通过
- `out/<learner>/<textbook>/<lesson>.draft.json` —— 有引用对不上,需家长确认

退出码:`0` 通过 / `1` 结构不合格 / `2` 引用待核对。适合直接接 CI 或批处理。

### 它到底怎么保证"不是瞎写"

1. **只喂材料**:教材页原文按页编号、课标条目按出处给,提示词明确"引用只能逐字复制"。
2. **结构校验**:字段、条数、`flow` 时长合计必须等于 `total_minutes`。
3. **引用逐条核对**(`validator.py`):
   - `kind=textbook`:该页存在,且 `quote` 去空白后是原文子串;
   - `kind=standard`:该出处存在,且 `quote` 是条目的子串;
   - 对不上就列入 `unverified`,写成 `.draft.json`,不冒充"已核对"。

### 已验证 / 未验证

已验证(本机实跑):

- 样例卡 → 结构通过,3 条引用全部命中,退出 0;
- 故意改写 1 条引用 + 伪造 1 个页码 → 结构通过、2 条待核对,退出 2;
- 故意把 `total_minutes` 改错 → 结构失败,退出 1。

未验证(需要你在有模型 key 的机器上跑):

- 真实模型能否稳定按 JSON 输出、备出可用的课;
- 不同模型的效果差异(建议至少跑一节课对比 2 个模型);
- 低年级(一年级)的语言是否够浅。

---

## 二、接进 DeepTutor

```text
deeptutor/capabilities/prep/
├── __init__.py
├── capability.py          ← integration/capability_prep.py
├── validator.py           ← 本目录 validator.py
└── prompts/
    ├── zh/system.md       ← 本目录 prompts/zh/system.md
    └── en/system.md
```

1. 复制上述文件;
2. 把 `integration/module_manifest.json` 的能力条目合并进 `deeptutor/modules/manifests/`
   下某个模块,或新建模块文件(清单里的 `_notes` 说明了还缺什么);
3. 补一个 `PrepRequestConfig` 并注册请求 schema(`deeptutor/runtime/request_contracts.py`),
   与 `solve.json` 的 `config_model` 写法一致;
4. 调用时在 `context.metadata["prep"]` 里放:
   ```json
   {
     "meta": {"learner_id": "...", "grade": "...", "subject": "...", "textbook": "...", "lesson": "...", "pages": "P6-8"},
     "pages": {"P6": "原文…"},
     "standards": [{"ref": "...", "quote": "..."}],
     "student": {"mastery": {}, "recent_mistakes": [], "blockers": []},
     "model": "deepseek-chat"
   }
   ```
5. 能力会依次进入 `retrieving → drafting → verifying` 三个阶段,最后发一个
   `RESULT` 事件,`metadata.prep_card` 就是备课卡,`metadata.unverified_count > 0`
   表示需要家长核对。

### 现在故意没做的事

- **按页检索教材**:`_collect()` 只接收调用方给的页文本。让它自己"猜"这节课在第几页,
  会把引用污染成看似正确、实际错页的内容。接入 RAG 时应该用知识点 + 目录锚点取页,
  而不是让模型选页。
- **掌握度与错题取数**:目前由调用方放进 `student`。接上学习记忆后,这一步可以自动完成
  (这也是"按孩子备课" AD-PB-11 的落点)。
- **家长备注与"待核对"确认**:属于界面层,不在能力里。

---

## 三、与产品规格书的对应

| 规格条目 | 本草案 |
| --- | --- |
| AD-PB-03 目标(一句话 + 三维) | `objective` + `goals` |
| AD-PB-04 重点难点 | `key_point` / `difficulty` |
| AD-PB-05 教学流程与时长 | `flow[]` + `total_minutes`(校验合计) |
| AD-PB-06 讲解分寸 / 误区 / 家长自检 | `tone_rules` / `mistakes` / `parent_selfcheck` |
| AD-PB-07 来源引用 | `citations[]` + 逐条核对,对不上写 `.draft.json` |
| AD-PB-08 备注与操作 | 界面层 |
| AD-PB-11 按孩子备课 | `personalized`(卡点与回扣点),数据来自 `student` |
| BR-23 备课口径 | 提示词硬性规则 + 校验器 |
| 9.11 备课卡字段 | `schema.json` |

---

## 四、下一步

1. 你跑一节课,把 `out/.../<lesson>.json` 发我,按真实输出调提示词(尤其是"流程是否可执行"与"低年级语言");
2. 通过后再接 RAG 取页与学习记忆,把 `_collect()` 的 TODO 补上;
3. 最后再做界面上的"生成中 → 引用核对 → 保存"(原型里已有一版交互,可对照)。
