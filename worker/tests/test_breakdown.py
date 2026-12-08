import pytest

from threads_analyzer import breakdown
from threads_analyzer.breakdown import llm_breakdown, parse_breakdown
from threads_analyzer.config import Settings

ANSWER = """好的：{"items": [
 {"i": 0, "hook": "提問開場", "purpose": "知識分享", "pain_point": "保養太複雜", "structure": "條列", "tone": "親切", "cta": "結尾提問", "template": "你是不是也＿＿＿？"},
 {"i": 1, "hook": "數字", "purpose": "促銷"},
 {"i": 9, "hook": "x", "purpose": "y", "tone": "z"}
]}"""


def test_parse_maps_ids_and_drops_thin_or_bad_items():
    items = parse_breakdown(ANSWER, ["a", "b"])
    assert [x["post_id"] for x in items] == ["a"]
    assert items[0]["template"] == "你是不是也＿＿＿？"


def test_parse_rejects_unusable_answer():
    with pytest.raises(ValueError):
        parse_breakdown("沒有 JSON", ["a"])
    with pytest.raises(ValueError):
        parse_breakdown('{"items": []}', ["a"])


def test_llm_breakdown_without_key_is_none():
    assert llm_breakdown([{"post_id": "a", "text": "hi"}], Settings()) is None


def test_llm_breakdown_falls_back_on_bad_answer(monkeypatch):
    monkeypatch.setattr(breakdown, "has_llm", lambda s: True)
    monkeypatch.setattr(breakdown, "llm_text", lambda *a, **k: "not json")
    assert llm_breakdown([{"post_id": "a", "text": "hi"}], Settings()) is None
    monkeypatch.setattr(breakdown, "llm_text", lambda *a, **k: ANSWER)
    out = llm_breakdown([{"post_id": "a", "text": "hi"}, {"post_id": "b", "text": "yo"}], Settings())
    assert out["source"] == "llm" and out["items"][0]["post_id"] == "a"
