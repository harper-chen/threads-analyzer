"""Turn metrics into observations and actionable recommendations (rule-based + optional LLM)."""
from __future__ import annotations

import json
import logging
import re
import time
import urllib.error
import urllib.request
from statistics import median
from typing import Any

from .analysis import LENGTH_BUCKETS, TYPE_LABELS
from .config import Settings

log = logging.getLogger("insights")

HOUR_BANDS = [("清晨 00–05", range(0, 6)), ("早上 06–11", range(6, 12)), ("下午 12–17", range(12, 18)), ("晚上 18–23", range(18, 24))]
MIN_N = 3
MIN_EFFECT = 0.10  # differences below 10% vs the account average are treated as noise


def _rel(a: float, b: float) -> float:
    return (a / b - 1) if b else 0.0


def _pct(a: float, b: float) -> str:
    if not b:
        return "—"
    return f"{(a / b - 1) * 100:+.0f}%"


def _length_label(n: int) -> str:
    for lo, hi, label in LENGTH_BUCKETS:
        if lo <= n <= hi:
            return label
    return LENGTH_BUCKETS[-1][2]


def build_observations(summary: dict[str, Any], rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    ov = summary["overview"]
    base = ov["avg_engagement_rate"]
    obs: list[dict[str, Any]] = []

    # 1. time-of-day band
    bands = []
    for label, hours in HOUR_BANDS:
        rs = [r for r in rows if r["hour"] in hours]
        if len(rs) >= MIN_N:
            # median, not mean: one viral post must not make its time slot look best
            bands.append((label, len(rs), median(r["engagement_rate"] for r in rs)))
    if len(bands) >= 2:
        best = max(bands, key=lambda b: b[2])
        worst = min(bands, key=lambda b: b[2])
        most = max(bands, key=lambda b: b[1])
        med_base = median(r["engagement_rate"] for r in rows)
        strong = _rel(best[2], med_base) >= MIN_EFFECT
        obs.append({
            "id": "time_band", "strong": strong,
            "title": f"{best[0]} 發文的互動表現最好" if strong else "各時段互動差異不大（<10%），時段不是主要因素",
            "evidence": f"{best[0]} 共 {best[1]} 篇，互動率中位數比全體 {_pct(best[2], med_base)}；{worst[0]} 最低（{_pct(worst[2], med_base)}）。"
                        f"目前最常發文的時段是 {most[0]}（{most[1]} 篇）。",
            "kind": "observation",
            "hypothesis": "可能與受眾下班後滑手機的習慣有關（推測，需驗證）。",
            "verify": f"接下來 2 週，同類型內容各在 {best[0]} 與 {most[0] if most[0] != best[0] else worst[0]} 發 4 篇，比較中位數互動率。",
            "data": {"best": best[0], "worst": worst[0], "most_frequent": most[0]},
        })

    # 2. questions -> replies
    q = summary["questions"]
    if q["with_question"]["count"] >= MIN_N and q["without_question"]["count"] >= MIN_N:
        # medians: one giveaway post with hundreds of replies must not decide this
        a = median(r["replies"] for r in rows if r["has_question"])
        b = median(r["replies"] for r in rows if not r["has_question"])
        strong = (a >= b * (1 + MIN_EFFECT) and a - b >= 2) if b else a >= 2
        obs.append({
            "id": "questions", "strong": strong,
            "title": "帶問句的貼文留言數較多" if strong else ("帶問句沒有帶來更多留言" if a < b else "帶不帶問句，留言數差不多"),
            "evidence": f"每篇留言中位數：含問句 {q['with_question']['count']} 篇 {a:g} 則，未含問句 {q['without_question']['count']} 篇 {b:g} 則。",
            "kind": "observation",
            "hypothesis": "明確邀請讀者表態，降低留言門檻（推測）。",
            "verify": "同主題貼文隨機一半加入開放式問句，追蹤 2 週回覆數與回覆率。",
            "data": {"with": a, "without": b},
        })

    # 3. length
    buckets = [bk for bk in summary["length"]["by_bucket"] if bk["count"] >= MIN_N]
    if len(buckets) >= 2:
        rho = summary["length"]["spearman_char_vs_interactions"]
        med_all = median(r["interactions"] for r in rows) or 1e-9
        for bk in buckets:
            vals = [r["interactions"] for r in rows if _length_label(r["char_count"]) == bk["label"]]
            bk["_median"] = median(vals) if vals else 0
        best = max(buckets, key=lambda bk: bk["_median"])
        strength = "幾乎沒有" if rho is None or abs(rho) < 0.1 else ("弱" if abs(rho) < 0.3 else ("中等" if abs(rho) < 0.5 else "強"))
        strong = _rel(best["_median"], med_all) >= MIN_EFFECT
        obs.append({
            "id": "length", "strong": strong,
            "title": f"{best['label']} 的貼文表現最好" if strong else "篇幅長短對互動影響不大",
            "evidence": f"{best['label']} 共 {best['count']} 篇，每篇互動中位數 {best['_median']:g}，比全體 {_pct(best['_median'], med_all)}；"
                        f"字數與互動{strength}相關（相關係數 {rho}）。",
            "kind": "observation",
            "hypothesis": "字數本身未必是原因，可能反映內容深度或主題差異（推測）。",
            "verify": f"把同一主題寫成短版與 {best['label']} 兩種版本輪流發布，比較互動率。",
            "data": {"best_bucket": best["label"], "spearman": rho},
        })

    # 4. post type
    types = [t for t in summary["post_types"] if t["count"] >= MIN_N]
    if len(types) >= 2:
        # medians of the posts themselves: one viral post must not decide the "best" type
        med_by = {t["key"]: median(r["engagement_rate"] for r in rows if r["post_type"] == t["key"]) for t in types}
        med_base = median(r["engagement_rate"] for r in rows)
        best = max(types, key=lambda t: med_by[t["key"]])
        worst = min(types, key=lambda t: med_by[t["key"]])
        strong = _rel(med_by[best["key"]], med_by[worst["key"]]) >= 2 * MIN_EFFECT
        obs.append({
            "id": "post_type", "strong": strong,
            "title": f"「{TYPE_LABELS[best['key']]}」貼文互動最好，「{TYPE_LABELS[worst['key']]}」最差" if strong else "各貼文類型的互動差異不大",
            "evidence": f"互動率中位數：{TYPE_LABELS[best['key']]} {best['count']} 篇（{_pct(med_by[best['key']], med_base)}），"
                        f"{TYPE_LABELS[worst['key']]} {worst['count']} 篇（{_pct(med_by[worst['key']], med_base)}）。",
            "kind": "observation",
            "hypothesis": "外部連結可能把讀者帶離 Threads，或被演算法降低觸及（推測）。" if worst["key"] == "with_link" else "類型差異可能與主題混在一起，需控制主題再比較（推測）。",
            "verify": "連結改放第一則留言，正文保持純文字，比較 2 週互動率。" if worst["key"] == "with_link" else "固定主題，只改變貼文類型做 A/B 比較。",
            "data": {"best": best["key"], "worst": worst["key"]},
        })

    # 6. content topics (median interactions, robust to viral posts)
    all_topics = (summary.get("topics") or {}).get("topics", [])
    other_share = sum(t["share"] for t in all_topics if t["label"] == "其他")
    topics = [t for t in all_topics if t["label"] != "其他" and t["count"] >= MIN_N]
    if len(topics) >= 2 and other_share < 0.5:  # mostly unclassified -> no topic claims
        best = max(topics, key=lambda t: t["lift"])
        most = max(topics, key=lambda t: t["count"])
        strong = best["lift"] >= 1 + MIN_EFFECT
        same = best["label"] == most["label"]
        obs.append({
            "id": "topics", "strong": strong,
            "title": f"「{best['label']}」是表現最好的題材" if strong else "各主題的互動差異不大（<10%）",
            "evidence": f"「{best['label']}」共 {best['count']} 篇，互動率中位數為帳號整體的 {best['lift']} 倍；"
                        + (f"它也是最常發布的主題。" if same else f"但最常發布的是「{most['label']}」（{most['count']} 篇，{most['lift']} 倍）。"),
            "kind": "observation",
            "hypothesis": "這個題材可能最貼近受眾的需求或共鳴點（推測）。" if strong else "受眾對各題材的接受度相近，表現差異可能來自寫法而非主題。",
            "verify": f"接下來 3 週把「{best['label']}」的比例提高到 40%，其餘條件不變，比較每篇互動中位數。",
            "data": {"best_topic": best["label"], "most_topic": most["label"]},
        })

    # 7. media type
    media = [m for m in summary.get("media_types", []) if m["key"] != "unknown" and m["count"] >= MIN_N]
    if len(media) >= 2:
        best = max(media, key=lambda m: m["median_interactions"] or 0)
        worst = min(media, key=lambda m: m["median_interactions"] or 0)
        ratio = (best["median_interactions"] or 0) / max(worst["median_interactions"] or 0, 1)
        obs.append({
            "id": "media", "strong": ratio >= 1 + MIN_EFFECT,
            "title": f"「{best['label']}」貼文的互動最高",
            "evidence": f"「{best['label']}」{best['count']} 篇，每篇互動中位數 {best['median_interactions']:g} 次；"
                        f"「{worst['label']}」{worst['count']} 篇只有 {worst['median_interactions']:g} 次。",
            "kind": "observation",
            "hypothesis": "視覺內容在動態牆上較容易讓人停下來（推測）；也可能與該類貼文的主題有關。",
            "verify": f"同一主題各做一篇「{best['label']}」與「{worst['label']}」版本，連續 4 組比較互動中位數。",
            "data": {"best_media": best["label"], "worst_media": worst["label"]},
        })

    # 8. outliers
    if summary["outliers"]["count"]:
        ids = summary["outliers"]["post_ids"]
        obs.append({
            "id": "outliers", "strong": True, "title": f"有 {len(ids)} 篇爆文拉高平均",
            "evidence": f"平均按讚含爆文為 {ov['avg_likes']}、不含爆文為 {ov['avg_likes_excl_outliers']}；中位數 {ov['median_likes']} 更能代表一般表現。",
            "kind": "observation",
            "hypothesis": "爆文通常有外部轉發或時事因素（推測）。",
            "verify": "逐篇檢查爆文的轉發來源與發文當天事件，判斷是否可複製。",
            "data": {"post_ids": ids},
        })
    obs.sort(key=lambda o: not o.get("strong", True))
    return obs


_PLAYBOOK = {
    "time_band": ("把主要內容集中在 {best} 發布", "P1", "第 1–2 週"),
    "questions": ("每篇結尾加一個具體、好回答的問題", "P1", "第 1 週起"),
    "length": ("以 {best_bucket} 作為預設篇幅", "P2", "第 2–3 週"),
    "post_type": ("減少「{worst_label}」貼文，連結改放留言", "P2", "第 2 週起"),
    "keywords": ("增加「{high}」相關主題的比例", "P2", "第 3–4 週"),
    "topics": ("提高「{best_topic}」主題的發文比例", "P1", "第 1–3 週"),
    "media": ("多用「{best_media}」形式發布", "P2", "第 2–3 週"),
    "outliers": ("拆解爆文，整理成可重複使用的內容模板", "P3", "第 4 週"),
}


def rule_based_recommendations(observations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    recs = []
    for o in observations:
        if o["id"] not in _PLAYBOOK or not o.get("strong", True):
            continue
        tmpl, prio, when = _PLAYBOOK[o["id"]]
        data = dict(o["data"])
        if "worst" in data:
            data["worst_label"] = TYPE_LABELS.get(data["worst"], data["worst"])
        recs.append({"title": tmpl.format(**data), "rationale": o["evidence"], "kind": "建議（依據觀察）",
                     "verify": o["verify"], "priority": prio, "timeline": when})
    recs.sort(key=lambda r: r["priority"])
    return recs[:5]


_LLM_PROMPT = """你是資深社群內容策略顧問。以下是某個 Threads 帳號的貼文分析結果（JSON）。
請根據數據提出 3–5 點「具體可執行」的內容策略建議，使用繁體中文。

規則：
- 每點都必須引用 JSON 中的具體數字作為依據，不可編造數據。
- 明確區分「觀察」（數據直接顯示）與「推測」（可能原因）。
- 每點附一個可在 2–4 週內驗證的方法（例如 A/B 測試設計與成功指標）。
- 標示優先級 P1/P2/P3 與執行時程。
- 若資料來源是 mock 或樣本不足，要在 rationale 提醒。

只輸出 JSON 陣列，不要其他文字。每個元素格式：
{{"title": "...", "rationale": "...", "kind": "觀察|推測", "verify": "...", "priority": "P1|P2|P3", "timeline": "..."}}

分析資料：
{payload}
"""


def _compact_payload(summary: dict[str, Any], observations: list[dict[str, Any]], meta: dict[str, Any]) -> str:
    groups = summary.get("groups", {})
    compact = {
        "meta": meta,
        "overview": summary["overview"],
        "top_posts": [{k: p[k] for k in ("text", "likes", "replies", "engagement_rate", "local_time")} for p in summary["top_posts"]],
        "time_by_weekday": [{k: b[k] for k in ("label", "count", "avg_engagement_rate")} for b in summary["time"]["by_weekday"]],
        "length": summary["length"],
        "post_types": summary["post_types"],
        "media_types": summary.get("media_types", []),
        "topics": [{k: t[k] for k in ("label", "count", "median_interactions", "lift")} for t in (summary.get("topics") or {}).get("topics", [])],
        "keywords": summary["keywords"][:10],
        "group_analysis": {g: {"explanation": v.get("explanation"), "keywords": v.get("keywords")}
                           for g, v in (groups.get("groups") or {}).items()},
        "observations": [{k: o[k] for k in ("title", "evidence")} for o in observations],
    }
    return json.dumps(compact, ensure_ascii=False)


def _post_json(url: str, body: dict, headers: dict, timeout: float = 60) -> dict:
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"content-type": "application/json", **headers})
    with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - fixed https hosts
        return json.loads(resp.read().decode())


GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"


def _version_key(name: str) -> tuple:
    nums = re.findall(r"\d+(?:\.\d+)?", name)
    return tuple(float(n) for n in nums) or (0.0,)


def _gemini_candidates(models: list[dict]) -> list[str]:
    """Flash models that support generateContent, newest stable first."""
    names = [m.get("name", "").removeprefix("models/") for m in models
             if "generateContent" in (m.get("supportedGenerationMethods") or [])]
    bad = ("lite", "preview", "exp", "image", "tts", "live")
    stable = sorted((n for n in names if "flash" in n and not any(t in n for t in bad)), key=_version_key, reverse=True)
    others = sorted((n for n in names if "flash" in n and n not in stable), key=_version_key, reverse=True)
    rest = sorted((n for n in names if "flash" not in n), key=_version_key, reverse=True)
    lite = [n for n in others if "lite" in n and not any(t in n for t in ("preview", "exp", "image", "tts", "live"))]
    pool = stable[:2] + lite[:1] + stable[2:] + [n for n in others if n not in lite[:1]] + rest
    if not pool:
        raise ValueError("no Gemini model supports generateContent for this key")
    return pool


def pick_gemini_model(models: list[dict]) -> str:
    """Choose the newest stable 'flash' model that supports generateContent."""
    return _gemini_candidates(models)[0]


RETRYABLE = {429, 500, 503}
LLM_BUDGET_SECONDS = 100  # whole LLM step; afterwards fall back to rule-based advice


def _gemini_generate(prompt: str, settings: Settings, sleep=time.sleep, clock=time.monotonic,
                     budget: float = LLM_BUDGET_SECONDS) -> str:
    key = {"x-goog-api-key": settings.gemini_api_key}
    deadline = clock() + budget
    if settings.llm_model:
        candidates = [settings.llm_model]
    else:
        req = urllib.request.Request(f"{GEMINI_BASE}/models?pageSize=200", headers=key)
        with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 - fixed https host
            candidates = _gemini_candidates(json.loads(resp.read().decode()).get("models", []))[:3]
    body = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "responseMimeType": "application/json",
            "temperature": 0.4,
            "maxOutputTokens": 4096,
            # Gemini 3.x flash models "think" at MEDIUM by default, which made every call
            # exceed 90 s. LOW is plenty for summarising an existing analysis.
            "thinkingConfig": {"thinkingLevel": "LOW"},
        },
    }
    last: Exception | None = None
    for model in candidates:
        for attempt in range(3):  # busy models: wait 2s, 4s, then try the next model
            remaining = deadline - clock()
            if remaining < 5:
                raise last or TimeoutError("LLM time budget exhausted")
            try:
                log.info("calling Gemini", extra={"ctx": {"model": model, "attempt": attempt + 1}})
                data = _post_json(f"{GEMINI_BASE}/models/{model}:generateContent", body, key,
                                  timeout=min(45, remaining))
                parts = data["candidates"][0]["content"]["parts"]
                return "".join(p.get("text", "") for p in parts)
            except urllib.error.HTTPError as exc:
                last = exc
                log.warning("Gemini call failed", extra={"ctx": {"model": model, "status": exc.code}})
                if exc.code == 400 and "thinkingConfig" in body["generationConfig"]:
                    body["generationConfig"].pop("thinkingConfig")  # model rejects thinkingLevel -> retry without it
                    continue
                if exc.code not in RETRYABLE:
                    break  # e.g. 404 model not available for this key -> next model
                if attempt < 2:
                    sleep(2 * (attempt + 1))
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                last = exc
                log.warning("Gemini call timed out", extra={"ctx": {"model": model, "error": str(exc)}})
                break  # slow model: try the next one instead of waiting again
    raise last or ValueError("Gemini returned no result")


def _parse_recs(text: str) -> list[dict[str, Any]]:
    m = re.search(r"\[.*\]", text, re.S)
    if not m:
        raise ValueError("LLM response contained no JSON array")
    recs = json.loads(m.group(0))
    required = {"title", "rationale", "verify", "priority", "timeline"}
    recs = [r for r in recs if isinstance(r, dict) and required <= r.keys()]
    if len(recs) < 3:
        raise ValueError("LLM returned fewer than 3 valid recommendations")
    return recs[:5]


def has_llm(settings: Settings) -> bool:
    return bool(settings.anthropic_api_key or settings.openai_api_key or settings.gemini_api_key)


def llm_text(prompt: str, settings: Settings, budget: float = LLM_BUDGET_SECONDS) -> str | None:
    """Send one prompt to whichever LLM is configured. None when no key is set; raises on failure."""
    if settings.anthropic_api_key:
        data = _post_json("https://api.anthropic.com/v1/messages", {
            "model": settings.llm_model or "claude-sonnet-5-5", "max_tokens": 4000,
            "messages": [{"role": "user", "content": prompt}],
        }, {"x-api-key": settings.anthropic_api_key, "anthropic-version": "2023-06-01"}, timeout=min(60, budget))
        return "".join(b.get("text", "") for b in data.get("content", []))
    if settings.openai_api_key:
        data = _post_json("https://api.openai.com/v1/chat/completions", {
            "model": settings.llm_model or "gpt-4o-mini",
            "messages": [{"role": "user", "content": prompt}],
        }, {"authorization": f"Bearer {settings.openai_api_key}"}, timeout=min(60, budget))
        return data["choices"][0]["message"]["content"]
    if settings.gemini_api_key:
        return _gemini_generate(prompt, settings, budget=budget)
    return None


def llm_recommendations(summary: dict[str, Any], observations: list[dict[str, Any]], meta: dict[str, Any],
                        settings: Settings) -> list[dict[str, Any]] | None:
    """Return LLM recommendations, or None when no key is configured / the call fails."""
    if not (settings.anthropic_api_key or settings.openai_api_key or settings.gemini_api_key):
        return None
    prompt = _LLM_PROMPT.format(payload=_compact_payload(summary, observations, meta))
    try:
        text = llm_text(prompt, settings)
        if text is None:
            return None
        return _parse_recs(text)
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, IndexError, json.JSONDecodeError) as exc:
        log.warning("LLM recommendation failed, falling back to rules", extra={"ctx": {"error": str(exc)}})
        return None
