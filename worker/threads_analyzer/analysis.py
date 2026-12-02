"""Metrics: averages, engagement rate, top posts, time / length / keyword / type analysis, outliers."""
from __future__ import annotations

from collections import Counter, defaultdict
from statistics import mean, median
from typing import Any

from .cleaning import MEDIA_LABELS, WEEKDAYS_ZH
from .nlp import boilerplate_terms, percentile_ranks, tokenize

KEYWORD_RELIABLE_N = 5  # fewer posts than this => shown faded as "樣本少"

WEIGHTS = {"likes": 1, "replies": 2, "reposts": 3, "quotes": 3}
ER_DEFINITIONS = {
    "views": "加權互動率 = (like + 2×reply + 3×repost + 3×quote) ÷ 曝光數",
    "followers": "加權互動率 = (like + 2×reply + 3×repost + 3×quote) ÷ 粉絲數（公開資料無曝光數）",
    "median": "相對互動指數 = 加權互動 ÷ 該帳號加權互動中位數（無曝光數與粉絲數；1.0 = 一般水準）",
}
LENGTH_BUCKETS = [(0, 30, "≤30 字"), (31, 80, "31–80 字"), (81, 150, "81–150 字"), (151, 10**9, ">150 字")]
TYPE_LABELS = {"text_only": "純文字", "with_link": "含連結", "with_hashtag": "含 hashtag", "with_mention": "含 mention", "mixed": "混合"}


def weighted(row: dict[str, Any]) -> int:
    return sum(row[k] * w for k, w in WEIGHTS.items())


def _quantile(sorted_vals: list[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    pos = (len(sorted_vals) - 1) * q
    lo, hi = int(pos), min(int(pos) + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo)


def spearman(x: list[float], y: list[float]) -> float | None:
    if len(x) < 3:
        return None
    rx, ry = percentile_ranks(x), percentile_ranks(y)
    mx, my = mean(rx), mean(ry)
    cov = sum((a - mx) * (b - my) for a, b in zip(rx, ry))
    vx = sum((a - mx) ** 2 for a in rx) ** 0.5
    vy = sum((b - my) ** 2 for b in ry) ** 0.5
    if vx == 0 or vy == 0:
        return None
    return round(cov / (vx * vy), 3)


def add_engagement(rows: list[dict[str, Any]], follower_count: int | None) -> str:
    """Attach `weighted_interactions` and `engagement_rate`; return which basis was used."""
    for r in rows:
        r["weighted_interactions"] = weighted(r)
    with_views = [r for r in rows if r.get("views")]
    if rows and len(with_views) / len(rows) >= 0.8:
        basis = "views"
        med_rate = median(r["weighted_interactions"] / r["views"] for r in with_views)
        for r in rows:
            r["engagement_rate"] = round(r["weighted_interactions"] / r["views"], 5) if r.get("views") else round(med_rate, 5)
            if not r.get("views"):
                r["missing_fields"] = sorted(set(r["missing_fields"]) | {"views(以中位數補)"})
    elif follower_count:
        basis = "followers"
        for r in rows:
            r["engagement_rate"] = round(r["weighted_interactions"] / follower_count, 5)
    else:
        basis = "median"
        med = median(r["weighted_interactions"] for r in rows) or 1
        for r in rows:
            r["engagement_rate"] = round(r["weighted_interactions"] / med, 4)
    return basis


def flag_outliers(rows: list[dict[str, Any]]) -> dict[str, Any]:
    vals = sorted(r["weighted_interactions"] for r in rows)
    q1, q3 = _quantile(vals, 0.25), _quantile(vals, 0.75)
    upper = q3 + 1.5 * (q3 - q1)
    for r in rows:
        r["is_outlier"] = r["weighted_interactions"] > upper
    outliers = [r for r in rows if r["is_outlier"]]
    return {"method": "IQR：加權互動 > Q3 + 1.5×IQR 視為異常高", "upper_bound": round(upper, 1),
            "count": len(outliers), "post_ids": [r["post_id"] for r in outliers]}


def _avg(rows: list[dict], key: str) -> float:
    return round(mean(r[key] for r in rows), 2) if rows else 0.0


def _bucket_stats(rows: list[dict], key_fn, labels: list) -> list[dict]:
    buckets: dict[Any, list[dict]] = defaultdict(list)
    for r in rows:
        buckets[key_fn(r)].append(r)
    out = []
    for key, label in labels:
        rs = buckets.get(key, [])
        out.append({"key": key, "label": label, "count": len(rs),
                    "avg_engagement_rate": round(mean(r["engagement_rate"] for r in rs), 5) if rs else None,
                    "avg_likes": _avg(rs, "likes"), "avg_replies": _avg(rs, "replies")})
    return out


def _with_median(buckets: list[dict], rows: list[dict], key_fn) -> list[dict]:
    """Add median interactions per bucket (robust to one viral post)."""
    for b in buckets:
        vals = [r["interactions"] for r in rows if key_fn(r) == b["key"]]
        b["median_interactions"] = median(vals) if vals else None
    return buckets


def analyze(rows: list[dict[str, Any]], follower_count: int | None = None) -> dict[str, Any]:
    if not rows:
        raise ValueError("no posts to analyze")
    basis = add_engagement(rows, follower_count)
    outliers = flag_outliers(rows)
    normal = [r for r in rows if not r["is_outlier"]] or rows

    times = sorted(r["published_at"] for r in rows)
    views = [r["views"] for r in rows if r.get("views") is not None]
    overview = {
        "post_count": len(rows),
        "date_from": times[0][:10],
        "date_to": times[-1][:10],
        "follower_count": follower_count,
        "avg_likes": _avg(rows, "likes"),
        "avg_replies": _avg(rows, "replies"),
        "avg_reposts": _avg(rows, "reposts"),
        "avg_quotes": _avg(rows, "quotes"),
        "median_likes": median(r["likes"] for r in rows),
        "median_replies": median(r["replies"] for r in rows),
        "avg_views": round(mean(views), 1) if views else None,
        "avg_engagement_rate": round(mean(r["engagement_rate"] for r in rows), 5),
        "avg_engagement_rate_excl_outliers": round(mean(r["engagement_rate"] for r in normal), 5),
        "avg_likes_excl_outliers": _avg(normal, "likes"),
        "engagement_basis": basis,
        "engagement_definition": ER_DEFINITIONS[basis],
    }

    top = sorted(rows, key=lambda r: r["engagement_rate"], reverse=True)[:5]
    top_posts = [{k: r[k] for k in ("post_id", "url", "local_time", "text", "likes", "replies", "reposts", "quotes",
                                    "views", "engagement_rate", "post_type", "is_outlier")} for r in top]

    by_weekday = _bucket_stats(rows, lambda r: r["weekday"], [(i, "週" + d) for i, d in enumerate(WEEKDAYS_ZH)])
    by_hour = _bucket_stats(rows, lambda r: r["hour"], [(h, f"{h:02d}") for h in range(24)])
    heatmap = [[0] * 24 for _ in range(7)]
    for r in rows:
        heatmap[r["weekday"]][r["hour"]] += 1

    def length_bucket(r):
        for lo, hi, label in LENGTH_BUCKETS:
            if lo <= r["char_count"] <= hi:
                return label
        return LENGTH_BUCKETS[-1][2]

    by_length = _bucket_stats(rows, length_bucket, [(b[2], b[2]) for b in LENGTH_BUCKETS])
    length_corr = spearman([r["char_count"] for r in rows], [r["weighted_interactions"] for r in rows])

    by_type = [b for b in _bucket_stats(rows, lambda r: r["post_type"], list(TYPE_LABELS.items())) if b["count"]]
    by_media = _with_median([b for b in _bucket_stats(rows, lambda r: r.get("media_type", "unknown"),
                                                      [*MEDIA_LABELS.items(), ("unknown", "無法判斷")]) if b["count"]],
                            rows, lambda r: r.get("media_type", "unknown"))

    hashtag_rows: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        for h in set(r["hashtags"]):
            hashtag_rows[h].append(r)
    # medians for the same reason as keyword lift below (one viral post skews means)
    overall_med = median(r["engagement_rate"] for r in rows) if rows else 0
    overall_med = overall_med or (mean(r["engagement_rate"] for r in rows) if rows else 0) or 1e-9
    hashtags = sorted(
        ({"tag": "#" + h, "count": len(rs), "avg_engagement_rate": round(mean(x["engagement_rate"] for x in rs), 5),
          "lift": round(median(x["engagement_rate"] for x in rs) / overall_med, 2),
          "reliable": len(rs) >= KEYWORD_RELIABLE_N}
         for h, rs in hashtag_rows.items()),
        key=lambda d: d["count"], reverse=True)[:10]

    kw_rows: dict[str, list[dict]] = defaultdict(list)
    skip = boilerplate_terms([r["text"] for r in rows])
    for r in rows:
        for t in set(tokenize(r["text"])) - skip:
            kw_rows[t].append(r)
    # Lift = median engagement of posts using the keyword ÷ median of all posts.
    # Medians, not means: one viral post would otherwise inflate the account
    # average and make every other keyword look like 0.01×.
    keywords = sorted(
        ({"keyword": t, "count": len(rs), "avg_engagement_rate": round(mean(x["engagement_rate"] for x in rs), 5),
          "median_engagement_rate": round(median(x["engagement_rate"] for x in rs), 5),
          "lift": round(median(x["engagement_rate"] for x in rs) / overall_med, 2),
          "reliable": len(rs) >= KEYWORD_RELIABLE_N}
         for t, rs in kw_rows.items() if len(rs) >= 3),
        key=lambda d: d["count"], reverse=True)[:15]

    question_rows = [r for r in rows if r["has_question"]]
    other_rows = [r for r in rows if not r["has_question"]]

    return {
        "overview": overview,
        "outliers": outliers,
        "top_posts": top_posts,
        "time": {"by_weekday": by_weekday, "by_hour": by_hour, "heatmap_weekday_hour": heatmap},
        "length": {"by_bucket": by_length, "spearman_char_vs_interactions": length_corr},
        "post_types": by_type,
        "media_types": by_media,
        "hashtags": hashtags,
        "keywords": keywords,
        "questions": {
            "with_question": {"count": len(question_rows), "avg_replies": _avg(question_rows, "replies")},
            "without_question": {"count": len(other_rows), "avg_replies": _avg(other_rows, "replies")},
        },
        "post_counts_by_day": dict(sorted(Counter(r["local_time"][:10] for r in rows).items())),
    }
