import json

import pytest

from threads_analyzer import topics as tp
from threads_analyzer.pipeline import run_pipeline
from threads_analyzer.sources.playwright_scraper import detect_media_type, parse_post_node


def _rows(texts, interactions=None):
    interactions = interactions or [10] * len(texts)
    return [{"text": t, "interactions": n, "engagement_rate": n / 1000, "url": None} for t, n in zip(texts, interactions)]


def test_rule_topic_picks_the_best_matching_dictionary_topic():
    assert tp.rule_topic("今天面試被主管問加班的事") == "職場工作"
    assert tp.rule_topic("新品上市 限時現折") == "優惠與商品"
    assert tp.rule_topic("嗯嗯") == tp.OTHER


def test_parse_llm_topics_validates_the_answer():
    ans = json.dumps({"topics": ["職場心得", "租屋生活"], "assignments": [{"i": 0, "topic": "職場心得"}, {"i": 1, "topic": "租屋生活"},
                                                                     {"i": 2, "topic": "亂寫的主題"}]})
    with pytest.raises(ValueError):  # only 2/3 assigned to a valid topic (< 80%)
        tp.parse_llm_topics(ans, 3)
    assert tp.parse_llm_topics("說明文字 " + ans, 2) == ["職場心得", "租屋生活"]
    with pytest.raises(ValueError):
        tp.parse_llm_topics('{"topics": ["只有一個"], "assignments": []}', 1)


def test_llm_topics_are_used_and_stats_computed_locally(settings, monkeypatch):
    settings.gemini_api_key = "k"
    rows = _rows([f"貼文{i}" for i in range(6)], [5, 5, 5, 50, 60, 70])
    answer = {"topics": ["日常", "職場"], "assignments": [{"i": i, "topic": "日常" if i < 3 else "職場"} for i in range(6)]}
    monkeypatch.setattr(tp, "llm_text", lambda prompt, s, budget: json.dumps(answer, ensure_ascii=False))
    res = tp.analyze_topics(rows, settings)
    assert res["source"] == "llm"
    by = {t["label"]: t for t in res["topics"]}
    assert by["職場"]["median_interactions"] == 60 and by["日常"]["count"] == 3
    assert "互動中位數最高的是「職場」" in res["summary"]
    assert rows[0]["topic"] == "日常"


def test_llm_failure_falls_back_to_keyword_rules(settings, monkeypatch):
    settings.gemini_api_key = "k"

    def boom(*a, **k):
        raise TimeoutError("slow")

    monkeypatch.setattr(tp, "llm_text", boom)
    res = tp.analyze_topics(_rows(["面試心得", "主管很兇", "加班好累", "租屋找房東", "週末回家"]), settings)
    assert res["source"] == "rule_based"
    assert res["topics"][0]["label"] == "職場工作"


def test_other_topic_is_listed_last():
    stats = tp.topic_stats(_rows(["a", "b", "c", "d"]), [tp.OTHER, tp.OTHER, tp.OTHER, "職場"])
    assert stats[-1]["label"] == tp.OTHER


def test_detect_media_type_from_threads_nodes():
    assert detect_media_type({"carousel_media": [{}], "media_type": 8}) == "carousel"
    assert detect_media_type({"video_versions": [{"url": "x"}]}) == "video"
    assert detect_media_type({"media_type": 19, "image_versions2": {"candidates": []}}) == "text"
    assert detect_media_type({"image_versions2": {"candidates": [{"url": "x"}]}}) == "image"
    assert detect_media_type({}) is None
    node = {"pk": "1", "code": "c", "taken_at": 1, "like_count": 3, "media_type": 1, "caption": {"text": "hi"}}
    assert parse_post_node(node, "u").media_type == "image"


def test_pipeline_reports_media_types_and_topics(settings):
    res = run_pipeline("demo_brand", settings, preference="mock", target=55, use_llm=False)
    keys = {m["key"] for m in res.summary["media_types"]}
    assert {"text", "image"} <= keys
    assert all(m["median_interactions"] is not None for m in res.summary["media_types"])
    assert res.summary["topics"]["source"] == "rule_based" and res.summary["topics"]["topics"]
    assert res.summary["topics"]["summary"].startswith("最常發布")
