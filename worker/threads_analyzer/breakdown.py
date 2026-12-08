"""LLM structure breakdown of the top posts (hook, purpose, pain point, structure, tone, CTA, template).

Optional: without an LLM key, or when the call fails, nothing is stored and the web
report falls back to its rule-based breakdown. The LLM only sees the post texts.
"""
from __future__ import annotations

import json
import logging
import re
import urllib.error
from typing import Any

from .config import Settings
from .insights import has_llm, llm_text

log = logging.getLogger("breakdown")

BREAKDOWN_LLM_BUDGET = 45  # seconds
TOP_N = 3
MAX_CHARS = 400
FIELDS = ("hook", "purpose", "pain_point", "structure", "tone", "cta", "template")

_PROMPT = """你是社群行銷顧問。以下是同一個 Threads 帳號互動最高的 {n} 篇貼文（i 是編號）。
請幫行銷人員拆解每一篇「為什麼寫得好」，讓他們可以借鑑寫法，而不是複製原文。

每篇請用繁體中文回答以下欄位，每個欄位一句話、30 字以內：
- hook：開頭用什麼方式吸引注意
- purpose：內容目的（例如知識分享、生活共鳴、品牌故事、產品介紹、促銷）
- pain_point：觸及受眾的哪個痛點或需求
- structure：敘事結構或文案形式
- tone：語氣
- cta：互動設計或行動呼籲；沒有就寫「無明確互動設計」
- template：照「這一篇」的開頭句型和結尾寫法改成模板，保留原文的句子結構，只把具體內容換成「＿＿＿」，不要出現品牌或產品名稱

只回傳 JSON：{{"items": [{{"i": 0, "hook": "...", "purpose": "...", "pain_point": "...", "structure": "...", "tone": "...", "cta": "...", "template": "..."}}]}}

貼文：
{posts}
"""


def parse_breakdown(text: str, post_ids: list[str]) -> list[dict[str, Any]]:
    """Map the LLM answer back to post ids. Raises ValueError when nothing usable came back."""
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        raise ValueError("no JSON object in LLM breakdown answer")
    data = json.loads(m.group(0))
    out: list[dict[str, Any]] = []
    seen: set[int] = set()
    for item in data.get("items", []):
        try:
            i = int(item["i"])
        except (KeyError, TypeError, ValueError):
            continue
        if not 0 <= i < len(post_ids) or i in seen:
            continue
        fields = {k: str(item[k]).strip()[:120] for k in FIELDS if item.get(k) and str(item[k]).strip()}
        if len(fields) >= 3:
            seen.add(i)
            out.append({"post_id": post_ids[i], **fields})
    if not out:
        raise ValueError("LLM breakdown had no usable items")
    return out


def llm_breakdown(top_posts: list[dict[str, Any]], settings: Settings) -> dict[str, Any] | None:
    posts = [p for p in top_posts[:TOP_N] if (p.get("text") or "").strip()]
    if not posts or not has_llm(settings):
        return None
    payload = "\n".join(json.dumps({"i": i, "text": p["text"][:MAX_CHARS]}, ensure_ascii=False) for i, p in enumerate(posts))
    try:
        text = llm_text(_PROMPT.format(n=len(posts), posts=payload), settings, budget=BREAKDOWN_LLM_BUDGET)
        if text is None:
            return None
        return {"source": "llm", "items": parse_breakdown(text, [str(p["post_id"]) for p in posts])}
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, IndexError, json.JSONDecodeError) as exc:
        log.warning("LLM post breakdown failed, the report uses rule-based breakdown", extra={"ctx": {"error": str(exc)}})
        return None
