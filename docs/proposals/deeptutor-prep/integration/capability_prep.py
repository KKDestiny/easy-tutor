"""DeepTutor 备课能力(草案)。

放置位置建议:
    deeptutor/capabilities/prep/capability.py
    deeptutor/capabilities/prep/__init__.py
    deeptutor/capabilities/prep/prompts/zh/system.md
    deeptutor/capabilities/prep/prompts/en/system.md
    deeptutor/capabilities/prep/validator.py     # 由本目录 validator.py 复制

设计要点
--------
1. 备课由 DeepTutor 自己完成:用它的教材材料、掌握度与教师人格,不是外挂通用模型。
2. 教材页与课标条目的取数由调用方(界面 / 上层 pipeline)放进
   ``context.metadata["prep"]``;本能力不自作主张去猜页码。RAG 自动取页是下一步
   (见 README 的 TODO),这样第一版可以先人工/脚本喂料,验证输出质量。
3. 引用校验不过 → 标为 pending,写入 ``*.draft.json``,并如实告知调用方;
   不把未核对的引用当成已核对。
4. 结果同时写本机缓存 ``<runtime home>/data/prep/<learner>/<book>/<lesson>.json``。
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

from deeptutor.core.capability_protocol import CapabilityManifest, StreamBusProtocol, TurnCapability
from deeptutor.core.context import UnifiedContext
from deeptutor.core.stream import StreamEvent, StreamEventType
from deeptutor.services.llm.factory import complete

try:  # 与 DeepTutor 的运行时目录保持一致
    from deeptutor.runtime.home import get_runtime_home
except Exception:  # pragma: no cover - 便于在仓库外单独审阅
    def get_runtime_home() -> Path:  # type: ignore[misc]
        import os

        return Path(os.environ.get("DEEPTUTOR_HOME") or Path.cwd())

# 与能力放在同一目录时:
# from .validator import validate
# 单独审阅时,把 validator.py 放到可导入路径,或改成上面的相对导入。
from validator import validate  # type: ignore[import-not-found]

PROMPTS = Path(__file__).resolve().parent / "prompts"

CARD_FIELDS = (
    "meta", "objective", "goals", "key_point", "difficulty", "flow",
    "tone_rules", "mistakes", "parent_selfcheck", "personalized",
    "citations", "total_minutes",
)


class PrepCapability(TurnCapability):
    """为一位学生准备一节课,产出一张可核对的备课卡。"""

    manifest = CapabilityManifest(
        name="prep",
        description="为指定学生准备一节课的备课卡:目标、重难点、教学流程、讲解分寸、个性化回扣。",
        stages=["retrieving", "drafting", "verifying"],
        tools_used=[],
        cli_aliases=["prep"],
    )

    async def run(self, context: UnifiedContext, stream: StreamBusProtocol) -> None:
        payload: dict[str, Any] = dict((context.metadata or {}).get("prep") or {})
        lang = "zh" if str(getattr(context, "language", "zh")).lower().startswith("zh") else "en"

        # ── 1. 取料 ────────────────────────────────────────────
        async with stream.stage("retrieving", source="prep"):
            lesson_ctx = self._collect(payload)
            await stream.emit(StreamEvent(
                type=StreamEventType.OBSERVATION,
                source="prep",
                stage="retrieving",
                content=(
                    f"教材 {len(lesson_ctx['pages'])} 页 · 课标 {len(lesson_ctx['standards'])} 条 · "
                    f"错题 {len(lesson_ctx['student'].get('recent_mistakes', []))} 道"
                ),
                metadata={"pages": list(lesson_ctx["pages"]), "lesson": lesson_ctx["meta"].get("lesson")},
            ))

        # ── 2. 备课(模型写作,DeepTutor 给材料与人格)────────────
        async with stream.stage("drafting", source="prep"):
            system = self._load_prompt(lang)
            user = self._build_user_prompt(lesson_ctx, lang)
            raw = await complete(
                prompt=user,
                system_prompt=system,
                model=payload.get("model") or None,
                reasoning_effort=payload.get("reasoning_effort"),
            )
            card = self._extract_json(raw)
            card.setdefault("meta", {})
            for key in ("learner_id", "grade", "subject", "textbook", "lesson", "pages"):
                card["meta"].setdefault(key, lesson_ctx["meta"].get(key, ""))
            card["meta"]["generated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            card["meta"]["generated_by"] = "deeptutor.prep"

        # ── 3. 引用核对 ────────────────────────────────────────
        async with stream.stage("verifying", source="prep"):
            result = validate(card, lesson_ctx)

        if result["errors"]:
            await stream.emit(StreamEvent(
                type=StreamEventType.ERROR,
                source="prep",
                stage="verifying",
                content="备课卡结构不合格:" + ";".join(result["errors"][:4]),
                metadata={"errors": result["errors"], "card": card},
            ))
            return

        path = self._write_cache(card, verified=result["ok"])
        card["_validation"] = {
            "verified": result["verified"],
            "unverified": result["unverified"],
            "path": str(path),
        }

        # ── 4. 回给界面 ────────────────────────────────────────
        summary = self._summary_markdown(card, result)
        await stream.emit(StreamEvent(
            type=StreamEventType.RESULT,
            source="prep",
            stage="verifying",
            content=summary,
            metadata={
                "prep_card": card,
                "verified_count": len(result["verified"]),
                "unverified_count": len(result["unverified"]),
                "cache_path": str(path),
                "needs_parent_check": bool(result["unverified"]),
            },
        ))

    # ── 取料 ──────────────────────────────────────────────────

    def _collect(self, payload: dict[str, Any]) -> dict[str, Any]:
        """把调用方给的材料整理成备课输入。

        要求 payload 至少包含:
            meta: {learner_id, grade, subject, textbook, lesson, pages}
            pages: {"P6": "原文…", "P7": "原文…"}
        可选:
            standards: [{ref, quote}]
            student:   {mastery, recent_mistakes, blockers}

        TODO(RAG): 若 payload 未给 pages,下一步应改为按 lesson 的知识点向教材
        知识库检索并回填页码;第一版故意不做,避免"猜页码"污染引用。
        """
        pages = payload.get("pages") or {}
        if not pages:
            raise ValueError(
                "prep 缺少教材页:请在 metadata['prep']['pages'] 里给出"
                "{页号: 原文},或先接入教材知识库的按页检索"
            )
        meta = payload.get("meta") or {}
        for key in ("learner_id", "grade", "subject", "textbook", "lesson"):
            if not meta.get(key):
                raise ValueError(f"prep.meta 缺少 {key}")
        return {
            "meta": meta,
            "pages": pages,
            "standards": payload.get("standards") or [],
            "student": payload.get("student") or {},
        }

    # ── 提示词 ────────────────────────────────────────────────

    def _load_prompt(self, lang: str) -> str:
        path = PROMPTS / ("zh" if lang == "zh" else "en") / "system.md"
        return path.read_text(encoding="utf-8")

    def _build_user_prompt(self, ctx: dict[str, Any], lang: str) -> str:
        meta, student = ctx["meta"], ctx["student"]
        lines = [
            "## 课时信息",
            f"年级:{meta.get('grade', '')} · 学期:{meta.get('term', '')} · 学科:{meta.get('subject', '')}",
            f"教材:{meta.get('textbook', '')}",
            f"课时:{meta.get('lesson', '')}(页码范围 {meta.get('pages', '')})",
            f"学生:{meta.get('learner_name', '')}({meta.get('learner_id', '')})",
            "",
            "## 教材页原文(引用只能来自这里,逐字复制)",
        ]
        for pid, text in ctx["pages"].items():
            lines += [f"<<<{pid}>>>", str(text).strip(), f"<<<END {pid}>>>", ""]
        if ctx["standards"]:
            lines.append("## 课程标准条目(引用只能来自这里,逐字复制)")
            for s in ctx["standards"]:
                lines += [f"<<<{s.get('ref', '')}>>>", str(s.get("quote", "")).strip(), "<<<END>>>", ""]
        lines += [
            "## 这个学生的状态",
            f"掌握度:{json.dumps(student.get('mastery', {}), ensure_ascii=False)}",
            f"最近错题:{json.dumps(student.get('recent_mistakes', []), ensure_ascii=False)}",
            f"已记录的卡点:{json.dumps(student.get('blockers', []), ensure_ascii=False)}",
            "",
            "## 任务",
            "为这位学生准备这一节课,按系统提示里的 JSON 结构输出。"
            "citations 每条 quote 必须逐字来自给定材料;kind=textbook 要带 page,kind=standard 要带 ref。"
            "不要输出 markdown 代码块,不要解释。",
        ]
        return "\n".join(lines)

    # ── 解析与缓存 ────────────────────────────────────────────

    @staticmethod
    def _extract_json(text: str) -> dict[str, Any]:
        t = re.sub(r"^```(?:json)?\s*", "", (text or "").strip())
        t = re.sub(r"\s*```$", "", t)
        start, end = t.find("{"), t.rfind("}")
        if start < 0 or end <= start:
            raise ValueError("模型没有返回 JSON 对象")
        return json.loads(t[start : end + 1])

    @staticmethod
    def _safe(part: str) -> str:
        return re.sub(r"[^\w\u4e00-\u9fff.-]+", "_", str(part)).strip("_") or "untitled"

    def _write_cache(self, card: dict[str, Any], *, verified: bool) -> Path:
        meta = card["meta"]
        base = Path(get_runtime_home()) / "data" / "prep" / self._safe(meta["learner_id"]) / self._safe(meta["textbook"])
        base.mkdir(parents=True, exist_ok=True)
        name = self._safe(meta["lesson"]) + (".json" if verified else ".draft.json")
        path = base / name
        path.write_text(json.dumps(card, ensure_ascii=False, indent=2), encoding="utf-8")
        return path

    @staticmethod
    def _summary_markdown(card: dict[str, Any], result: dict[str, Any]) -> str:
        flow = "、".join(f"{s['stage']}{s['minutes']}′" for s in card["flow"])
        head = f"**{card['meta'].get('lesson', '')}** · {card['objective']}\n\n教学流程:{flow}(共 {card['total_minutes']} 分钟)"
        if result["unverified"]:
            head += f"\n\n⚠ 有 {len(result['unverified'])} 条引用待核对,已存为草稿,请家长确认。"
        else:
            head += f"\n\n引用已核对 {len(result['verified'])} 条。"
        return head


__all__ = ["PrepCapability", "CARD_FIELDS"]
