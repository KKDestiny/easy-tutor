#!/usr/bin/env python3
"""备课卡校验器:结构检查 + 引用逐条核对。

用法:
    python -I validator.py <prep_card.json> <lesson_context.json>
    python -I validator.py <prep_card.json> <lesson_context.json> --json

退出码:
    0  结构与引用全部通过
    1  结构错误(缺字段、类型不对、时长合计不符)
    2  结构通过,但有引用对不上(应标"待核对",由家长确认)
"""

from __future__ import annotations

import json
import re
import sys
from typing import Any

REQUIRED_TOP = [
    "meta", "objective", "goals", "key_point", "difficulty", "flow",
    "tone_rules", "mistakes", "parent_selfcheck", "personalized",
    "citations", "total_minutes",
]
REQUIRED_META = ["learner_id", "grade", "subject", "textbook", "lesson", "pages"]


def _norm(text: str) -> str:
    """去掉空白后再比较,避免换行、全角空格导致的假不匹配。"""
    return re.sub(r"\s+", "", text or "")


def _is_str(v: Any, min_len: int = 1) -> bool:
    return isinstance(v, str) and len(v.strip()) >= min_len


def validate(card: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    errors: list[str] = []
    unverified: list[dict[str, Any]] = []
    verified: list[dict[str, Any]] = []

    # ── 1. 结构 ──────────────────────────────────────────────
    for key in REQUIRED_TOP:
        if key not in card:
            errors.append(f"缺少字段:{key}")
    if errors:
        return {"ok": False, "errors": errors, "verified": [], "unverified": []}

    meta = card.get("meta") or {}
    for key in REQUIRED_META:
        if not _is_str(meta.get(key)):
            errors.append(f"meta.{key} 缺失或为空")

    if not _is_str(card.get("objective"), 8):
        errors.append("objective 太短(至少 8 字)")

    goals = card.get("goals") or {}
    for key in ("knowledge", "ability", "literacy"):
        if not _is_str(goals.get(key), 4):
            errors.append(f"goals.{key} 缺失或太短")

    if not _is_str(card.get("key_point"), 2):
        errors.append("key_point 缺失")
    if not _is_str(card.get("difficulty"), 2):
        errors.append("difficulty 缺失")

    flow = card.get("flow") or []
    if not (3 <= len(flow) <= 6):
        errors.append(f"flow 需要 3–6 段,当前 {len(flow)} 段")
    total = 0
    for i, step in enumerate(flow, 1):
        mins = step.get("minutes")
        if not isinstance(mins, int) or not (1 <= mins <= 40):
            errors.append(f"flow[{i}].minutes 必须是 1–40 的整数")
        else:
            total += mins
        if not _is_str(step.get("stage"), 2):
            errors.append(f"flow[{i}].stage 缺失")
        if not _is_str(step.get("how"), 8):
            errors.append(f"flow[{i}].how 太短(至少 8 字)")

    if isinstance(card.get("total_minutes"), int) and total and card["total_minutes"] != total:
        errors.append(f"total_minutes({card['total_minutes']})不等于各环节之和({total})")

    for field, lo, hi in (("tone_rules", 2, 4), ("mistakes", 2, 5), ("parent_selfcheck", 2, 4)):
        arr = card.get(field) or []
        if not (lo <= len(arr) <= hi):
            errors.append(f"{field} 需要 {lo}–{hi} 条,当前 {len(arr)} 条")
        for i, item in enumerate(arr, 1):
            if not _is_str(item, 4):
                errors.append(f"{field}[{i}] 太短")

    pers = card.get("personalized") or {}
    if not _is_str(pers.get("likely_block"), 6):
        errors.append("personalized.likely_block 缺失或太短")
    rb = pers.get("review_back") or []
    if not rb:
        errors.append("personalized.review_back 至少 1 条")
    for i, item in enumerate(rb, 1):
        if not _is_str(item, 6):
            errors.append(f"personalized.review_back[{i}] 太短")

    cites = card.get("citations") or []
    if len(cites) < 2:
        errors.append("citations 至少 2 条")
    if not any(c.get("kind") == "textbook" for c in cites):
        errors.append("citations 至少 1 条 textbook")

    if errors:
        return {"ok": False, "errors": errors, "verified": [], "unverified": []}

    # ── 2. 引用逐条核对 ──────────────────────────────────────
    pages: dict[str, str] = ctx.get("pages") or {}
    standards: list[dict[str, str]] = ctx.get("standards") or []
    norm_pages = {k: _norm(v) for k, v in pages.items()}
    norm_std = [(_norm(s.get("quote", "")), s.get("ref", "")) for s in standards]

    for idx, cite in enumerate(cites, 1):
        kind, quote = cite.get("kind"), cite.get("quote", "")
        nq = _norm(quote)
        entry = {"index": idx, "kind": kind, "quote": quote}
        if kind == "textbook":
            page = str(cite.get("page", ""))
            entry["page"] = page
            body = norm_pages.get(page)
            if body is None:
                unverified.append({**entry, "reason": f"教材里没有页 {page}"})
            elif nq and nq in body:
                verified.append({**entry, "reason": "在教材原文中逐字命中"})
            else:
                unverified.append({**entry, "reason": f"在 {page} 原文中找不到这句话"})
        elif kind == "standard":
            ref = str(cite.get("ref", ""))
            entry["ref"] = ref
            pool = [t for t, r in norm_std if r == ref]
            if not pool:
                unverified.append({**entry, "reason": f"没有出处为「{ref}」的课标条目"})
            elif any(nq and nq in t for t in pool):
                verified.append({**entry, "reason": "在课标条目中逐字命中"})
            else:
                unverified.append({**entry, "reason": "在对应课标条目中找不到这句话"})
        else:
            unverified.append({**entry, "reason": "kind 只能是 textbook 或 standard"})

    ok = not unverified
    return {"ok": ok, "errors": [], "verified": verified, "unverified": unverified}


def main(argv: list[str]) -> int:
    args = [a for a in argv[1:] if not a.startswith("--")]
    as_json = "--json" in argv
    if len(args) != 2:
        print(__doc__)
        return 1
    card = json.load(open(args[0], encoding="utf-8"))
    ctx = json.load(open(args[1], encoding="utf-8"))
    result = validate(card, ctx)

    if as_json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(f"结构:{'通过' if not result['errors'] else '失败'}")
        for e in result["errors"]:
            print(f"  ✗ {e}")
        print(f"引用:已核对 {len(result['verified'])} 条 · 待核对 {len(result['unverified'])} 条")
        for c in result["verified"]:
            print(f"  ✓ [{c['kind']}] {c.get('page') or c.get('ref')} — {c['reason']}")
        for c in result["unverified"]:
            print(f"  ! [{c['kind']}] {c.get('page') or c.get('ref')} — {c['reason']}")

    if result["errors"]:
        return 1
    return 0 if result["ok"] else 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
