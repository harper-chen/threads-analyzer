from threads_analyzer.cleaning import clean_posts, parse_time, text_features
from threads_analyzer.models import RawPost

from .conftest import make_post


def test_duplicates_are_removed_keeping_most_complete():
    a = make_post(1, views=None)
    b = make_post(1, views=500)  # same post_id, more complete
    rows, report = clean_posts([a, b, make_post(2)])
    assert report.duplicates_removed == 1
    assert len(rows) == 2
    assert next(r for r in rows if r["post_id"] == "p1")["views"] == 500


def test_duplicates_without_id_fall_back_to_url_then_content():
    p1 = RawPost(None, "2026-11-01T00:00:00Z", "x", url="https://t/1")
    p2 = RawPost(None, "2026-11-01T00:00:00Z", "x", url="https://t/1/")
    p3 = RawPost(None, "2026-11-02T00:00:00Z", "same", url=None)
    p4 = RawPost(None, "2026-11-02T00:00:00Z", "same", url=None)
    rows, report = clean_posts([p1, p2, p3, p4])
    assert report.duplicates_removed == 2 and len(rows) == 2


def test_missing_fields_filled_and_reported():
    p = RawPost("x", "2026-11-01T00:00:00Z", None, likes=None, replies=3, reposts=None, quotes=None, views=None)
    rows, report = clean_posts([p])
    r = rows[0]
    assert r["likes"] == 0 and r["reposts"] == 0 and r["quotes"] == 0 and r["text"] == ""
    assert r["views"] is None  # views are NOT imputed with 0
    assert set(r["missing_fields"]) == {"text", "likes", "reposts", "quotes", "views"}
    assert report.missing["likes"] == 1


def test_posts_without_time_are_dropped():
    rows, report = clean_posts([RawPost("a", None, "t"), RawPost("b", "not-a-date", "t"), make_post(3)])
    assert report.dropped_without_time == 2 and len(rows) == 1


def test_timezone_conversion_to_taipei():
    rows, _ = clean_posts([make_post(1, published_at="2026-11-01T16:30:00Z")], "Asia/Taipei")
    r = rows[0]
    assert r["local_time"] == "2026-11-02 00:30"
    assert r["weekday"] == 0 and r["weekday_zh"] == "週一"  # 2026-11-02 is a Monday
    assert r["hour"] == 0
    assert r["published_at"] == "2026-11-01T16:30:00Z"


def test_parse_time_formats():
    assert parse_time(1764000000).isoformat() == "2025-11-24T16:00:00+00:00"
    assert parse_time("1764000000") == parse_time(1764000000)
    assert parse_time("2026-11-01T08:00:00+0000").hour == 8  # Threads API style offset
    assert parse_time("2026-11-01T16:00:00+08:00").hour == 8
    assert parse_time(None) is None


def test_text_features_and_post_type():
    f = text_features("新文章 #AI #職場 請看 https://x.com/a 感謝 @friend_1 🎉 你覺得呢？")
    assert f["hashtag_count"] == 2 and f["hashtags"] == ["ai", "職場"]
    assert f["mention_count"] == 1 and f["url_count"] == 1
    assert f["emoji_count"] == 1 and f["has_question"]
    assert f["post_type"] == "mixed"
    assert text_features("純文字而已")["post_type"] == "text_only"
    assert text_features("看這裡 https://a.b")["post_type"] == "with_link"
    assert text_features("#tag only")["post_type"] == "with_hashtag"
    assert text_features("email me a@b.com")["mention_count"] == 0  # emails are not mentions


def test_char_count_excludes_urls_and_whitespace():
    assert text_features("你好 世界 https://example.com/very/long")["char_count"] == 4
