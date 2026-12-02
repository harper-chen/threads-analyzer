import csv
import json

import pytest

from threads_analyzer.cache import FileCache
from threads_analyzer.fetch import fetch_posts, plan_sources
from threads_analyzer.insights import _parse_recs, llm_recommendations, rule_based_recommendations
from threads_analyzer.models import AccountNotFound, FetchResult, SourceError
from threads_analyzer.pipeline import InsufficientData, run_pipeline
from threads_analyzer.report import write_reports
from threads_analyzer.sources.mock import generate_mock_posts

from .conftest import make_post


def _ok_source(n=35, source="playwright"):
    def fn(username, target, settings):
        return FetchResult(username, source, [make_post(i, likes=i * 3, replies=i % 5) for i in range(n)], follower_count=1000)
    return fn


def _failing(exc):
    calls = []

    def fn(username, target, settings):
        calls.append(1)
        raise exc
    fn.calls = calls
    return fn


def test_plan_sources(settings):
    assert plan_sources("auto", settings) == ["playwright", "mock"]
    settings.threads_access_token = "t"
    assert plan_sources("auto", settings) == ["api", "playwright", "mock"]
    settings.allow_mock_fallback = False
    assert plan_sources("playwright", settings) == ["playwright"]
    assert plan_sources("mock", settings) == ["mock"]


def test_fallback_to_mock_after_retries(settings):
    pw = _failing(SourceError("timeout"))
    res = fetch_posts("brand", 30, "auto", settings,
                      sources={"playwright": pw, "mock": lambda u, n, s: generate_mock_posts(u)}, sleep=lambda s: None)
    assert res.source == "mock" and res.is_mock
    assert len(pw.calls) == settings.retry_attempts
    assert "已改用 mock" in res.warnings[0]


def test_account_not_found_does_not_fall_back(settings):
    pw = _failing(AccountNotFound("nope"))
    mock_calls = []
    with pytest.raises(AccountNotFound):
        fetch_posts("ghost", 30, "auto", settings,
                    sources={"playwright": pw, "mock": lambda *a: mock_calls.append(1)}, sleep=lambda s: None)
    assert len(pw.calls) == 1 and not mock_calls


def test_all_sources_fail(settings):
    settings.allow_mock_fallback = False
    with pytest.raises(SourceError):
        fetch_posts("brand", 30, "playwright", settings, sources={"playwright": _failing(SourceError("x"))}, sleep=lambda s: None)


def test_cache_hit_skips_network_and_force_refresh_bypasses(settings):
    cache = FileCache(settings.cache_dir, 6)
    fetch_posts("brand", 30, "playwright", settings, cache=cache, sources={"playwright": _ok_source()})
    boom = _failing(SourceError("should not be called"))
    hit = fetch_posts("brand", 30, "playwright", settings, cache=cache, sources={"playwright": boom, "mock": boom})
    assert hit.source == "cache" and not boom.calls
    fresh = fetch_posts("brand", 30, "playwright", settings, cache=cache, force_refresh=True,
                        sources={"playwright": _ok_source(40)})
    assert fresh.source == "playwright" and len(fresh.posts) == 40


def test_cache_expires(settings):
    now = [1000.0]
    cache = FileCache(settings.cache_dir, ttl_hours=1, clock=lambda: now[0])
    cache.put(FetchResult("brand", "playwright", [make_post(1)]))
    assert cache.get("brand") is not None
    now[0] += 3601
    assert cache.get("brand") is None


def test_low_post_count_warns(settings):
    res = fetch_posts("brand", 30, "playwright", settings, sources={"playwright": _ok_source(12)})
    assert any("只取得 12 篇" in w for w in res.warnings)


def test_tiny_samples_are_analysed_with_a_strong_warning(settings):
    for n in (1, 3, 4):
        result = run_pipeline(f"brand{n}", settings, preference="playwright", sources={"playwright": _ok_source(n)}, use_llm=False)
        assert len(result.rows) == n
        assert "資料嚴重不足" in result.warnings[0]
        assert result.summary["groups"]["skipped"]
        write_reports(result, settings.reports_dir)  # report rendering must not crash on tiny samples


def test_no_posts_at_all_raises(settings):
    with pytest.raises(InsufficientData):
        run_pipeline("brand", settings, preference="playwright", sources={"playwright": _ok_source(0)}, use_llm=False)


def test_full_pipeline_on_mock_and_reports(settings):
    result = run_pipeline("demo_brand", settings, preference="mock", use_llm=False)
    assert len(result.rows) >= 30
    assert result.recommendation_source == "rule_based"
    assert len(result.summary["observations"]) >= 3
    assert all({"title", "evidence", "hypothesis", "verify"} <= o.keys() for o in result.summary["observations"])
    assert result.summary["cleaning"]["duplicates_removed"] == 2
    assert result.summary["meta"]["is_mock"]

    paths = write_reports(result, settings.reports_dir)
    html = paths["html"].read_text(encoding="utf-8")
    assert html.count("<svg") >= 2 and "mock 測試資料" in html
    with paths["csv"].open(encoding="utf-8-sig", newline="") as f:
        csv_rows = list(csv.DictReader(f))
    assert len(csv_rows) == len(result.rows)  # multi-line post text must stay in one record
    data = json.loads(paths["json"].read_text(encoding="utf-8"))
    assert data["summary"]["overview"]["post_count"] == len(result.rows)


def test_rule_based_recommendations_skip_weak_effects():
    obs = [
        {"id": "questions", "strong": True, "data": {}, "evidence": "e", "verify": "v"},
        {"id": "time_band", "strong": False, "data": {"best": "x"}, "evidence": "e", "verify": "v"},
    ]
    recs = rule_based_recommendations(obs)
    assert len(recs) == 1 and recs[0]["priority"] == "P1"


def test_llm_returns_none_without_key(settings):
    assert llm_recommendations({}, [], {}, settings) is None


def test_parse_llm_output():
    text = 'Sure!\n[{"title":"a","rationale":"b","verify":"c","priority":"P1","timeline":"w1"},' \
           '{"title":"a2","rationale":"b","verify":"c","priority":"P2","timeline":"w2"},' \
           '{"title":"a3","rationale":"b","verify":"c","priority":"P3","timeline":"w3"}]'
    assert [r["title"] for r in _parse_recs(text)] == ["a", "a2", "a3"]
    with pytest.raises(ValueError):
        _parse_recs('[{"title": "only one"}]')


def test_overshoot_is_trimmed_to_newest_target(settings):
    result = run_pipeline("brand", settings, preference="playwright", target=30,
                          sources={"playwright": _ok_source(42)}, use_llm=False)
    assert len(result.rows) == 30 and result.summary["overview"]["post_count"] == 30
    assert result.summary["cleaning"]["collected_count"] == 42
    assert result.summary["cleaning"]["analyzed_count"] == 30
    times = [r["published_at"] for r in result.rows]
    assert times == sorted(times, reverse=True)  # the newest 30 were kept
    assert any("共取得 42 篇" in w for w in result.warnings)
