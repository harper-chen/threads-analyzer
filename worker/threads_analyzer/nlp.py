"""Lightweight, dependency-free NLP used consistently across all groups.

* Tokens: English words (>=2 letters) + CJK character bigrams, minus stopwords.
* Keywords per group: TF-IDF over the whole account's corpus, so every group is
  scored against the same vocabulary and IDF weights.
* Post features: the same fixed feature set for every post (length, question,
  call-to-action, hashtags, emoji, link, mention, sentiment-lexicon score).
"""
from __future__ import annotations

import math
import re
from collections import Counter
from statistics import mean
from typing import Any

from .cleaning import HASHTAG_RE, MENTION_RE, URL_RE

_EN_RE = re.compile(r"[A-Za-z][A-Za-z+#.\-]{1,}")
_CJK_RUN_RE = re.compile(r"[一-鿿]{2,}")

STOP_EN = {"the", "and", "for", "you", "are", "with", "this", "that", "was", "but", "not", "have", "has",
           "is", "it", "to", "of", "in", "on", "my", "me", "we", "so", "at", "be", "an", "or", "as", "https", "www", "com"}
STOP_CJK = {"我們", "你們", "他們", "這個", "那個", "什麼", "一個", "沒有", "就是", "可以", "因為", "所以", "但是",
            "然後", "如果", "還是", "已經", "自己", "其實", "真的", "覺得", "知道", "一下", "時候", "這樣", "這件",
            "件事", "之後", "現在", "今天", "大家", "也在", "的你", "了很", "很久", "一開", "開始", "發現", "希望",
            "有幫", "幫助", "給也", "分享", "做了", "想了",
            # generic words that are never a content topic (seen in real reports)
            "還有", "很多", "需要", "時間", "資訊", "一起", "一定", "這些", "那些", "不是", "非常", "更多",
            "可能", "應該", "不會", "怎麼", "為什麼", "這裡", "東西", "部分", "相關", "以及", "或是", "透過",
            "進行", "提供", "包括", "每天", "最近", "不過", "只是", "還要", "有些", "一些", "許多", "一樣",
            "一直", "也是", "還在", "不要", "不能", "就會", "會有", "有點", "這次", "這麼", "那麼", "一點",
            "所有", "目前", "其他", "地方", "時間", "我的", "你的", "超過", "立即", "馬上", "了解", "詳情"}

# bigram fallback only: bigrams containing particles/pronouns are almost never topics
FUNCTION_CHARS = set("的了也才我你他她它但就是在和與及或而且很都還又再把被讓給這那嗎呢吧啊喔之後")

CTA_WORDS = ("留言", "告訴我", "分享", "收藏", "追蹤", "按讚", "轉發", "點連結", "報名", "tag", "comment", "share", "follow")
POS_WORDS = ("好", "喜歡", "推薦", "開心", "成功", "有效", "省下", "變好", "超", "愛", "棒", "讚")
NEG_WORDS = ("失敗", "討厭", "煩", "累", "難", "崩潰", "不行", "糟", "焦慮", "壓力")


try:  # optional: proper Chinese word segmentation when jieba is installed
    import jieba  # type: ignore

    jieba.setLogLevel(60)
except ImportError:  # pragma: no cover - depends on environment
    jieba = None

TOKENIZER = "jieba" if jieba else "cjk-bigram"


def tokenize(text: str) -> list[str]:
    text = URL_RE.sub(" ", text)
    text = HASHTAG_RE.sub(" ", text)
    text = MENTION_RE.sub(" ", text)
    tokens = [w.lower() for w in _EN_RE.findall(text) if w.lower() not in STOP_EN]
    for run in _CJK_RUN_RE.findall(text):
        if jieba:
            tokens.extend(w for w in jieba.lcut(run) if len(w) >= 2 and w not in STOP_CJK)
            continue
        for i in range(len(run) - 1):
            bg = run[i: i + 2]
            if bg not in STOP_CJK and not (set(bg) & FUNCTION_CHARS):
                tokens.append(bg)
    return tokens


def boilerplate_terms(texts: list[str], max_df: float = 0.3) -> set[str]:
    """Terms that appear in more than `max_df` of posts are signature/boilerplate, not topics."""
    n = len(texts) or 1
    df = Counter(t for txt in texts for t in set(tokenize(txt)))
    return {t for t, c in df.items() if c / n > max_df}


def post_features(row: dict[str, Any]) -> dict[str, float]:
    text = row.get("text") or ""
    return {
        "char_count": float(row.get("char_count", 0)),
        "has_question": float(bool(row.get("has_question"))),
        "has_cta": float(any(w in text.lower() for w in CTA_WORDS)),
        "hashtag_count": float(row.get("hashtag_count", 0)),
        "emoji_count": float(row.get("emoji_count", 0)),
        "has_link": float(row.get("url_count", 0) > 0),
        "has_mention": float(row.get("mention_count", 0) > 0),
        "sentiment": float(sum(text.count(w) for w in POS_WORDS) - sum(text.count(w) for w in NEG_WORDS)),
    }


FEATURE_LABELS = {
    "char_count": "平均字數",
    "has_question": "含問句比例",
    "has_cta": "含行動呼籲比例",
    "hashtag_count": "平均 hashtag 數",
    "emoji_count": "平均 emoji 數",
    "has_link": "含連結比例",
    "has_mention": "含 mention 比例",
    "sentiment": "情緒詞分數",
}


def tfidf_by_group(docs_by_group: dict[str, list[str]], top_k: int = 6) -> dict[str, list[tuple[str, float]]]:
    """Treat each post as a document for IDF; score terms per group by summed TF-IDF."""
    all_texts = [d for docs in docs_by_group.values() for d in docs]
    all_docs = [tokenize(d) for d in all_texts]
    n_docs = len(all_docs) or 1
    df = Counter(t for doc in all_docs for t in set(doc))
    skip = boilerplate_terms(all_texts)
    idf = {t: math.log((1 + n_docs) / (1 + c)) + 1 for t, c in df.items()}
    out: dict[str, list[tuple[str, float]]] = {}
    for group, docs in docs_by_group.items():
        scores: Counter = Counter()
        for d in docs:
            toks = tokenize(d)
            if not toks:
                continue
            tf = Counter(toks)
            for t, c in tf.items():
                if df[t] >= 2 and t not in skip:  # ignore one-off noise and boilerplate
                    scores[t] += (c / len(toks)) * idf[t]
        out[group] = [(t, round(s, 3)) for t, s in scores.most_common(top_k)]
    return out


def percentile_ranks(values: list[float]) -> list[float]:
    """Average-rank percentile in [0, 1]."""
    n = len(values)
    if n == 0:
        return []
    order = sorted(range(n), key=lambda i: values[i])
    ranks = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j + 1 < n and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg = (i + j) / 2
        for k in range(i, j + 1):
            ranks[order[k]] = avg / (n - 1) if n > 1 else 0.5
        i = j + 1
    return ranks


def assign_groups(rows: list[dict[str, Any]]) -> None:
    """Score = mean(percentile(likes), percentile(replies)); split into thirds."""
    likes = percentile_ranks([r["likes"] for r in rows])
    replies = percentile_ranks([r["replies"] for r in rows])
    for r, a, b in zip(rows, likes, replies):
        r["group_score"] = round((a + b) / 2, 4)
    ordered = sorted(rows, key=lambda r: r["group_score"], reverse=True)
    n = len(ordered)
    for idx, r in enumerate(ordered):
        r["engagement_group"] = "high" if idx < n / 3 else ("mid" if idx < 2 * n / 3 else "low")


GROUP_LABELS = {"high": "高互動", "mid": "中互動", "low": "低互動"}


def group_analysis(rows: list[dict[str, Any]], per_group: int = 5) -> dict[str, Any]:
    """Run the SAME feature + TF-IDF pipeline on high / mid / low groups."""
    if len(rows) < 9:
        return {"skipped": True, "reason": f"樣本僅 {len(rows)} 篇（<9），略過三群組分析。"}

    assign_groups(rows)
    groups = {g: [r for r in rows if r["engagement_group"] == g] for g in ("high", "mid", "low")}
    overall = {k: mean(post_features(r)[k] for r in rows) for k in FEATURE_LABELS}
    keywords = tfidf_by_group({g: [r["text"] for r in rs] for g, rs in groups.items()})

    result: dict[str, Any] = {"skipped": False, "method": (
        "以 like 與 reply 的百分位數平均作為分數，依序切成高／中／低三組；"
        "三組使用同一套特徵（字數、問句、行動呼籲、hashtag、emoji、連結、mention、情緒詞）"
        "與同一組 TF-IDF 詞彙權重（CJK 雙字詞 + 英文單字），比較各組與全體平均的差異。"
    ), "overall_features": {k: round(v, 3) for k, v in overall.items()}, "groups": {}}

    for g, rs in groups.items():
        feats = {k: mean(post_features(r)[k] for r in rs) for k in FEATURE_LABELS}
        # representative posts: high = best scores, low = worst scores, mid = closest to the group median
        if g == "mid":
            med = sorted(r["group_score"] for r in rs)[len(rs) // 2]
            rs_sorted = sorted(rs, key=lambda r: abs(r["group_score"] - med))
        else:
            rs_sorted = sorted(rs, key=lambda r: r["group_score"], reverse=(g == "high"))
        k = max(3, min(per_group, len(rs_sorted)))
        reps = rs_sorted[:k]
        diffs = []
        for key, label in FEATURE_LABELS.items():
            base, val = overall[key], feats[key]
            if base == 0 and val == 0:
                continue
            rel = (val - base) / base if base else 1.0
            diffs.append({"feature": key, "label": label, "group": round(val, 3), "overall": round(base, 3), "relative_diff": round(rel, 3)})
        diffs.sort(key=lambda d: abs(d["relative_diff"]), reverse=True)
        result["groups"][g] = {
            "label": GROUP_LABELS[g],
            "size": len(rs),
            "avg_likes": round(mean(r["likes"] for r in rs), 1),
            "avg_replies": round(mean(r["replies"] for r in rs), 1),
            "features": {k2: round(v, 3) for k2, v in feats.items()},
            "top_differences": diffs[:4],
            "keywords": keywords.get(g, []),
            "representative_posts": [
                {"post_id": r["post_id"], "url": r["url"], "local_time": r["local_time"], "text": r["text"][:120],
                 "likes": r["likes"], "replies": r["replies"], "features": post_features(r)}
                for r in reps
            ],
            "explanation": _explain(g, diffs[:3]),
        }
    return result


RATIO_FEATURES = {"has_question", "has_cta", "has_link", "has_mention"}


def _explain(group: str, diffs: list[dict]) -> str:
    diffs = [d for d in diffs if abs(d["relative_diff"]) >= 0.15]
    if not diffs:
        return "此組特徵與全體平均差異不明顯（皆 <15%）。"
    parts = []
    for d in diffs:
        if d["feature"] in RATIO_FEATURES:
            parts.append(f"{d['label']} {d['group'] * 100:.0f}%（全體 {d['overall'] * 100:.0f}%）")
        else:
            parts.append(f"{d['label']} {d['group']:.1f}（全體 {d['overall']:.1f}）")
    lead = {"high": "可能的成功因素", "mid": "表現中等的特徵", "low": "可能的失敗因素"}[group]
    return f"{lead}：" + "；".join(parts) + "（相關性觀察，非因果結論）。"
