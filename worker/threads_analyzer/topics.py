"""Content-topic analysis: group posts into topics and compare their performance.

With an LLM key the model proposes 4–8 account-specific topics and assigns every
post to one of them; otherwise (or when the call fails) a keyword dictionary is
used. Either way the per-topic numbers are computed here, not by the LLM.
"""
from __future__ import annotations

import json
import logging
import re
import urllib.error
from statistics import median
from typing import Any

from .config import Settings
from .insights import has_llm, llm_text

log = logging.getLogger("topics")

OTHER = "其他"
MIN_TOPIC_N = 3          # fewer posts -> no "best topic" claim
TOPIC_LLM_BUDGET = 60     # seconds; recommendations get their own budget afterwards
MAX_TEXT_CHARS = 160      # only a short excerpt of each public post is sent to the LLM

# Ordered: earlier topics win ties. Keywords are matched case-insensitively as substrings.
RULE_TOPICS: dict[str, tuple[str, ...]] = {
    "職場工作": ("工作", "職場", "主管", "同事", "面試", "加班", "薪水", "履歷", "離職", "老闆", "公司", "上班", "求職", "轉職"),
    "AI 與科技": ("ai", "chatgpt", "claude", "gemini", "prompt", "自動化", "科技", "app", "程式", "工具"),
    "感情人際": ("感情", "分手", "男友", "女友", "伴侶", "戀愛", "曖昧", "朋友", "人際", "家人", "交往"),
    "學習成長": ("學習", "讀書", "考試", "成長", "自學", "課程", "習慣", "心得", "自我"),
    "優惠與商品": ("優惠", "折扣", "現折", "限時", "新品", "上市", "活動", "抽獎", "免運", "官網", "購買", "下單", "折價", "會員"),
    "理財": ("理財", "投資", "股票", "存錢", "信用卡", "卡友", "回饋", "保險", "etf"),
    "美食": ("美食", "餐廳", "好吃", "料理", "甜點", "小吃", "咖啡", "早餐", "宵夜"),
    "旅遊": ("旅行", "旅遊", "出國", "機票", "飯店", "景點", "行程"),
    "健康運動": ("健身", "運動", "健康", "減肥", "睡眠", "跑步", "瑜珈"),
    "娛樂": ("電影", "影集", "音樂", "演唱會", "遊戲", "動漫", "追劇"),
    "生活日常": ("生活", "日常", "回家", "週末", "租屋", "房東", "通勤", "搬家", "天氣"),
}


def rule_topic(text: str) -> str:
    t = (text or "").lower()
    best, hits = OTHER, 0
    for label, words in RULE_TOPICS.items():
        n = sum(1 for w in words if w in t)
        if n > hits:
            best, hits = label, n
    return best


_PROMPT = """你是社群內容分析師。以下是同一個 Threads 帳號的 {n} 篇貼文（i 是編號，text 是開頭節錄）。
請為「這個帳號」歸納 4–8 個內容主題，並把每一篇貼文分到其中一個主題。

規則：
- 主題名稱 2–6 個字、具體（例如「職場心得」「租屋生活」「新品優惠」），不要用「其他」「雜談」這種籠統名稱。
- 真的無法判斷的貼文才分到「其他」，且「其他」不要超過總數的 15%。
- 每篇只能有一個主題，而且必須是 topics 裡的名稱。
- 只回傳 JSON，格式：{{"topics": ["主題A", ...], "assignments": [{{"i": 0, "topic": "主題A"}}, ...]}}

貼文：
{posts}
"""


def parse_llm_topics(text: str, n: int) -> list[str]:
    """Return one topic per post index. Raises ValueError when the answer is unusable."""
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        raise ValueError("no JSON object in LLM topic answer")
    data = json.loads(m.group(0))
    topics = [str(t).strip() for t in data.get("topics", []) if str(t).strip()]
    if not 2 <= len(topics) <= 10:
        raise ValueError(f"LLM returned {len(topics)} topics")
    allowed = set(topics) | {OTHER}
    out = [OTHER] * n
    assigned = 0
    for a in data.get("assignments", []):
        try:
            i, topic = int(a["i"]), str(a["topic"]).strip()
        except (KeyError, TypeError, ValueError):
            continue
        if 0 <= i < n and topic in allowed:
            out[i] = topic
            assigned += 1
    if assigned < n * 0.8:
        raise ValueError(f"LLM assigned only {assigned}/{n} posts")
    return out


def _llm_assign(rows: list[dict[str, Any]], settings: Settings) -> list[str]:
    posts = "\n".join(json.dumps({"i": i, "text": (r["text"] or "")[:MAX_TEXT_CHARS]}, ensure_ascii=False)
                      for i, r in enumerate(rows))
    text = llm_text(_PROMPT.format(n=len(rows), posts=posts), settings, budget=TOPIC_LLM_BUDGET)
    if text is None:
        raise ValueError("no LLM configured")
    return parse_llm_topics(text, len(rows))


def topic_stats(rows: list[dict[str, Any]], labels: list[str]) -> list[dict[str, Any]]:
    """Per-topic counts and robust (median) performance; `lift` is vs the account median engagement rate."""
    overall = median(r["engagement_rate"] for r in rows) or 1e-9
    groups: dict[str, list[dict]] = {}
    for r, label in zip(rows, labels):
        groups.setdefault(label, []).append(r)
    out = []
    for label, rs in groups.items():
        top = max(rs, key=lambda r: r["interactions"])
        out.append({
            "label": label,
            "count": len(rs),
            "share": round(len(rs) / len(rows), 3),
            "median_interactions": median(r["interactions"] for r in rs),
            "avg_interactions": round(sum(r["interactions"] for r in rs) / len(rs), 1),
            "lift": round(median(r["engagement_rate"] for r in rs) / overall, 2),
            "reliable": len(rs) >= MIN_TOPIC_N,
            "example": {"text": (top["text"] or "")[:80], "url": top.get("url"), "interactions": top["interactions"]},
        })
    # biggest first, "其他" always last
    return sorted(out, key=lambda t: (t["label"] == OTHER, -t["count"]))


def summarize(stats: list[dict[str, Any]]) -> str:
    named = [t for t in stats if t["label"] != OTHER]
    if not named:
        return "貼文主題不明確，無法歸納。"
    most = max(named, key=lambda t: t["count"])
    eligible = [t for t in named if t["reliable"]]
    line = f"最常發布「{most['label']}」（{most['count']} 篇，佔 {round(most['share'] * 100)}%）"
    if len(eligible) >= 2:
        best = max(eligible, key=lambda t: t["median_interactions"])
        line += f"；互動中位數最高的是「{best['label']}」（每篇約 {best['median_interactions']:g} 次互動）"
        if best["label"] == most["label"]:
            line += "，主力題材同時也是表現最好的題材"
    other = next((t for t in stats if t["label"] == OTHER), None)
    if other:
        line += f"；另有 {other['count']} 篇無法歸類"
    return line + "。"


def analyze_topics(rows: list[dict[str, Any]], settings: Settings, use_llm: bool = True) -> dict[str, Any]:
    source = "rule_based"
    labels: list[str] | None = None
    if use_llm and has_llm(settings) and len(rows) >= 5:
        try:
            labels = _llm_assign(rows, settings)
            source = "llm"
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, IndexError, json.JSONDecodeError) as exc:
            log.warning("LLM topic classification failed, using keyword rules", extra={"ctx": {"error": str(exc)}})
    if labels is None:
        labels = [rule_topic(r["text"]) for r in rows]
    for r, label in zip(rows, labels):
        r["topic"] = label
    stats = topic_stats(rows, labels)
    return {"source": source, "topics": stats, "summary": summarize(stats)}
