#!/usr/bin/env python3
"""备课卡生成器(独立参考实现)。

用意:在把能力接进 DeepTutor 之前,先用真实教材与真实模型跑一节课,验证"备得好不好"。
它只依赖标准库,调用任何 OpenAI 兼容的 /chat/completions。

用法:
    export PREP_API_KEY=sk-...                # 或 DEEPSEEK_API_KEY / OPENAI_API_KEY
    python -I runner.py --context example/lesson_context.json \
        --model deepseek-chat \
        --base-url https://api.deepseek.com/v1 \
        --out-dir out

    python -I runner.py --context example/lesson_context.json --dry-run   # 只看提示词

产物:
    out/<learner_id>/<textbook>/<lesson>.json         全部引用核对通过
    out/<learner_id>/<textbook>/<lesson>.draft.json   有引用待核对(需家长确认后才入库)
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from validator import validate  # noqa: E402

HERE = Path(__file__).resolve().parent
CITATIONS_SPEC = "citations 每条 quote 必须逐字来自给定材料;kind=textbook 要带 page,kind=standard 要带 ref。"


def build_user_prompt(ctx: dict, lang: str = "zh") -> str:
    meta = ctx.get("meta", {})
    pages = ctx.get("pages", {})
    standards = ctx.get("standards", [])
    student = ctx.get("student", {})

    lines = [
        "## 课时信息",
        f"年级:{meta.get('grade', '')} · 学期:{meta.get('term', '')} · 学科:{meta.get('subject', '')}",
        f"教材:{meta.get('textbook', '')}",
        f"课时:{meta.get('lesson', '')}(页码范围 {meta.get('pages', '')})",
        f"学生:{meta.get('learner_name', '')}({meta.get('learner_id', '')})",
        "",
        "## 教材页原文(引用只能来自这里,逐字复制)",
    ]
    for pid, text in pages.items():
        lines += [f"<<<{pid}>>>", text.strip(), f"<<<END {pid}>>>", ""]

    lines.append("## 课程标准条目(引用只能来自这里,逐字复制)")
    for s in standards:
        lines += [f"<<<{s.get('ref', '')}>>>", s.get("quote", "").strip(), f"<<<END>>>", ""]

    lines += [
        "## 这个学生的状态",
        f"掌握度:{json.dumps(student.get('mastery', {}), ensure_ascii=False)}",
        f"最近错题:{json.dumps(student.get('recent_mistakes', []), ensure_ascii=False)}",
        f"已记录的卡点:{json.dumps(student.get('blockers', []), ensure_ascii=False)}",
        "",
        "## 任务",
        "为这位学生准备这一节课,按系统提示里的 JSON 结构输出。" + CITATIONS_SPEC,
        "不要输出 markdown 代码块,不要解释。",
    ]
    if lang != "zh":
        lines.append("Write the human-readable strings in Simplified Chinese.")
    return "\n".join(lines)


def call_model(*, base_url: str, api_key: str, model: str, system: str, user: str, timeout: int = 120) -> str:
    url = base_url.rstrip("/") + "/chat/completions"
    payload = {
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "temperature": 0.3,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:600]
        raise SystemExit(f"模型接口返回 {e.code}:{body}")
    except urllib.error.URLError as e:
        raise SystemExit(f"连不上模型接口:{e.reason}")

    try:
        return data["choices"][0]["message"]["content"] or ""
    except (KeyError, IndexError, TypeError):
        raise SystemExit(f"接口返回格式不符合预期:{json.dumps(data, ensure_ascii=False)[:400]}")


def extract_json(text: str) -> dict:
    t = text.strip()
    t = re.sub(r"^```(?:json)?\s*", "", t)
    t = re.sub(r"\s*```$", "", t)
    start, end = t.find("{"), t.rfind("}")
    if start < 0 or end <= start:
        raise SystemExit("模型没有返回 JSON 对象")
    try:
        return json.loads(t[start : end + 1])
    except json.JSONDecodeError as e:
        raise SystemExit(f"JSON 解析失败:{e}")


def safe(part: str) -> str:
    return re.sub(r"[^\w\u4e00-\u9fff.-]+", "_", part).strip("_") or "untitled"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--context", required=True)
    ap.add_argument("--out-dir", default="out")
    ap.add_argument("--model", default=os.getenv("PREP_MODEL", "deepseek-chat"))
    ap.add_argument("--base-url", default=os.getenv("PREP_BASE_URL", "https://api.deepseek.com/v1"))
    ap.add_argument("--api-key-env", default="PREP_API_KEY")
    ap.add_argument("--lang", default="zh", choices=["zh", "en"])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--allow-unverified", action="store_true", help="有引用待核对的卡也写入正式路径")
    args = ap.parse_args()

    ctx = json.loads(Path(args.context).read_text(encoding="utf-8"))
    system = (HERE / "prompts" / args.lang / "system.md").read_text(encoding="utf-8")
    user = build_user_prompt(ctx, args.lang)

    if args.dry_run:
        print("=== SYSTEM ===\n" + system)
        print("\n=== USER ===\n" + user)
        return 0

    key = os.getenv(args.api_key_env) or os.getenv("DEEPSEEK_API_KEY") or os.getenv("OPENAI_API_KEY")
    if not key:
        raise SystemExit(f"没有找到 API Key:请设置环境变量 {args.api_key_env}(或 DEEPSEEK_API_KEY / OPENAI_API_KEY)")

    print(f"→ 调用 {args.model} @ {args.base_url} …")
    t0 = time.time()
    raw = call_model(base_url=args.base_url, api_key=key, model=args.model, system=system, user=user)
    print(f"  返回 {len(raw)} 字符,耗时 {time.time() - t0:.1f}s")

    card = extract_json(raw)
    card.setdefault("meta", {})
    card["meta"].setdefault("learner_id", ctx.get("meta", {}).get("learner_id", ""))
    card["meta"].setdefault("grade", ctx.get("meta", {}).get("grade", ""))
    card["meta"].setdefault("subject", ctx.get("meta", {}).get("subject", ""))
    card["meta"].setdefault("textbook", ctx.get("meta", {}).get("textbook", ""))
    card["meta"].setdefault("lesson", ctx.get("meta", {}).get("lesson", ""))
    card["meta"].setdefault("pages", ctx.get("meta", {}).get("pages", ""))
    card["meta"]["generated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    card["meta"]["model"] = args.model

    result = validate(card, ctx)
    card["_validation"] = {
        "verified": result["verified"],
        "unverified": result["unverified"],
        "generated_by": "runner.py",
    }

    if result["errors"]:
        print("结构校验失败:")
        for e in result["errors"]:
            print("  ✗", e)
        Path(args.out_dir).mkdir(parents=True, exist_ok=True)
        bad = Path(args.out_dir) / "rejected.json"
        bad.write_text(json.dumps(card, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"  原始输出已存到 {bad} 供排查")
        return 1

    meta = card["meta"]
    out_dir = Path(args.out_dir) / safe(meta["learner_id"]) / safe(meta["textbook"])
    out_dir.mkdir(parents=True, exist_ok=True)
    verified_all = result["ok"] or args.allow_unverified
    path = out_dir / (safe(meta["lesson"]) + (".json" if verified_all else ".draft.json"))
    path.write_text(json.dumps(card, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"引用:已核对 {len(result['verified'])} 条 · 待核对 {len(result['unverified'])} 条")
    for c in result["unverified"]:
        print(f"  ! [{c['kind']}] {c.get('page') or c.get('ref')} — {c['reason']}")
    print(f"已写入 {path}")
    if not verified_all:
        print("有引用待核对,已写为 .draft.json;家长确认后可改名为正式文件,或加 --allow-unverified 重跑。")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
