import pytest

from threads_analyzer.analysis import add_engagement, analyze, flag_outliers, spearman, weighted
from threads_analyzer.cleaning import clean_posts
from threads_analyzer.nlp import group_analysis, percentile_ranks, tokenize

from .conftest import make_post


def _rows(n=12, views=True):
    raw = [make_post(i, likes=10 * (i + 1), replies=i, views=1000 if views else None,
                     text=("你覺得呢？" if i % 3 == 0 else "分享一個工作技巧") + f" 第{i}篇") for i in range(n)]
    rows, _ = clean_posts(raw)
    return rows


def test_weighted_interactions():
    assert weighted({"likes": 10, "replies": 2, "reposts": 1, "quotes": 1}) == 10 + 4 + 3 + 3


def test_engagement_basis_views_followers_median():
    rows = _rows(views=True)
    assert add_engagement(rows, 5000) == "views"
    assert rows[0]["engagement_rate"] == pytest.approx(rows[0]["weighted_interactions"] / 1000, rel=1e-3)

    rows = _rows(views=False)
    assert add_engagement(rows, 5000) == "followers"
    assert rows[0]["engagement_rate"] == pytest.approx(rows[0]["weighted_interactions"] / 5000, rel=1e-3)

    rows = _rows(views=False)
    assert add_engagement(rows, None) == "median"


def test_outliers_iqr():
    rows = _rows()
    add_engagement(rows, None)
    rows[0]["weighted_interactions"] = 100_000
    info = flag_outliers(rows)
    assert info["count"] == 1 and rows[0]["is_outlier"]


def test_spearman():
    assert spearman([1, 2, 3, 4], [10, 20, 30, 40]) == pytest.approx(1.0)
    assert spearman([1, 2, 3, 4], [40, 30, 20, 10]) == pytest.approx(-1.0)
    assert spearman([1, 2], [1, 2]) is None
    assert spearman([1, 1, 1], [1, 2, 3]) is None


def test_percentile_ranks_handles_ties():
    assert percentile_ranks([5, 5, 10]) == [0.25, 0.25, 1.0]


def test_analyze_outputs_required_sections():
    rows = _rows(15)
    s = analyze(rows, 5000)
    ov = s["overview"]
    assert ov["post_count"] == 15
    for key in ("avg_likes", "avg_replies", "avg_reposts", "engagement_definition"):
        assert key in ov
    assert len(s["top_posts"]) == 5
    ers = [p["engagement_rate"] for p in s["top_posts"]]
    assert ers == sorted(ers, reverse=True)
    assert len(s["time"]["by_weekday"]) == 7 and len(s["time"]["by_hour"]) == 24
    assert sum(sum(r) for r in s["time"]["heatmap_weekday_hour"]) == 15
    assert s["length"]["by_bucket"] and "spearman_char_vs_interactions" in s["length"]
    assert {t["key"] for t in s["post_types"]} <= {"text_only", "with_link", "with_hashtag", "with_mention", "mixed"}


def test_analyze_rejects_empty():
    with pytest.raises(ValueError):
        analyze([], None)


def test_group_analysis_uses_same_features_and_3_to_5_reps():
    rows = _rows(30)
    add_engagement(rows, None)
    g = group_analysis(rows)
    assert not g["skipped"]
    assert set(g["groups"]) == {"high", "mid", "low"}
    feature_keys = {tuple(sorted(v["features"])) for v in g["groups"].values()}
    assert len(feature_keys) == 1  # identical feature set for every group
    for v in g["groups"].values():
        assert 3 <= len(v["representative_posts"]) <= 5
    assert sum(v["size"] for v in g["groups"].values()) == 30
    assert g["groups"]["high"]["avg_likes"] > g["groups"]["low"]["avg_likes"]


def test_group_analysis_skips_small_samples():
    rows = _rows(6)
    assert group_analysis(rows)["skipped"]


def test_tokenize_strips_urls_tags_mentions():
    toks = tokenize("AI 工具 https://x.com @bob #標籤 主管說")
    assert "ai" in toks
    assert not any("x.com" in t or "bob" in t or "標籤" in t for t in toks)


def test_keyword_lift_uses_medians_so_one_viral_post_does_not_skew_it(settings):
    from threads_analyzer.models import FetchResult
    from threads_analyzer.pipeline import run_pipeline
    from tests.conftest import make_post

    # keywords must stay under the 30% "boilerplate" cut-off, so pad with unrelated posts
    posts = [make_post(i, likes=50, text=f"週末去台南吃小吃 第{i}篇") for i in range(4)]
    posts += [make_post(10 + i, likes=50, text=f"新品上市現折 第{i}篇") for i in range(4)]
    filler = ["早安咖啡", "颱風停班", "健身紀錄", "讀書心得", "電影推薦", "旅行日記", "貓咪日常", "職場觀察"]
    posts += [make_post(20 + i, likes=50, text=t) for i, t in enumerate(filler)]
    posts.append(make_post(99, likes=50_000, text="爆紅的一篇 現折優惠"))
    src = lambda u, t, s: FetchResult(u, "playwright", posts, follower_count=10_000)  # noqa: E731
    res = run_pipeline("brand", settings, preference="playwright", target=30, sources={"playwright": src}, use_llm=False)
    kws = {k["keyword"]: k for k in res.summary["keywords"]}
    assert 0.8 <= kws["台南"]["lift"] <= 1.2  # ordinary posts ≈ 1×, not 0.01×
    assert kws["台南"]["reliable"] is False  # only 4 posts -> shown faded
    assert "還有" not in kws and "需要" not in kws
