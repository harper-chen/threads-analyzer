import json
from pathlib import Path

import pytest

from threads_analyzer.sources.mock import generate_mock_posts
from threads_analyzer.sources.playwright_scraper import extract_posts_from_json, parse_follower_count
from threads_analyzer.utils import InvalidUsername, normalize_username, retry

FIXTURE = Path(__file__).parent / "fixtures" / "threads_profile_payload.json"


@pytest.mark.parametrize("raw,expected", [
    ("demo_brand", "demo_brand"),
    ("@Demo_Brand", "demo_brand"),
    ("https://www.threads.net/@zuck", "zuck"),
    ("https://www.threads.com/@some.one/post/ABC", "some.one"),
    ("threads.com/@abc_123?igshid=x", "abc_123"),
    ("  @spaced  ", "spaced"),
])
def test_normalize_username_valid(raw, expected):
    assert normalize_username(raw) == expected


@pytest.mark.parametrize("raw", ["", "hello world!", "a" * 31, "https://example.com/@x y", None])
def test_normalize_username_invalid(raw):
    with pytest.raises(InvalidUsername):
        normalize_username(raw)


def test_retry_recovers_after_transient_errors():
    calls, sleeps = [], []

    @retry(attempts=3, base_delay=1, exceptions=(ValueError,), sleep=sleeps.append)
    def flaky():
        calls.append(1)
        if len(calls) < 3:
            raise ValueError("boom")
        return "ok"

    assert flaky() == "ok"
    assert len(calls) == 3
    assert sleeps == [1, 2]  # exponential back-off


def test_retry_gives_up_and_reraises():
    @retry(attempts=2, base_delay=0, exceptions=(ValueError,), sleep=lambda s: None)
    def always_fails():
        raise ValueError("nope")

    with pytest.raises(ValueError):
        always_fails()


def test_retry_give_up_on_is_not_retried():
    class Fatal(ValueError):
        pass

    calls = []

    @retry(attempts=5, base_delay=0, exceptions=(ValueError,), give_up_on=(Fatal,), sleep=lambda s: None)
    def fatal():
        calls.append(1)
        raise Fatal()

    with pytest.raises(Fatal):
        fatal()
    assert len(calls) == 1


def test_extract_posts_from_embedded_json_filters_other_accounts():
    payload = json.loads(FIXTURE.read_text(encoding="utf-8"))
    posts = extract_posts_from_json(payload, "demo_brand")
    assert set(posts) == {"3500000000000000001", "3500000000000000002"}
    first = posts["3500000000000000001"]
    assert first.likes == 120 and first.replies == 14 and first.reposts == 3 and first.quotes == 1
    assert first.url == "https://www.threads.com/@demo_brand/post/DAbc001"
    assert first.views is None  # never public
    second = posts["3500000000000000002"]
    assert second.text is None and second.replies is None and second.quotes is None


@pytest.mark.parametrize("text,expected", [
    ("1.2K Followers • 300 Threads", 1200),
    ("3,456 Followers", 3456),
    ("2.5M followers", 2_500_000),
    ("3.4萬 位粉絲", 34_000),
    ("no numbers here", None),
])
def test_parse_follower_count(text, expected):
    assert parse_follower_count(text) == expected


def test_mock_is_deterministic_and_flags_itself():
    a, b = generate_mock_posts("demo_brand"), generate_mock_posts("demo_brand")
    assert [p.to_dict() for p in a.posts] == [p.to_dict() for p in b.posts]
    assert a.is_mock and a.source == "mock" and a.warnings
    assert len(a.posts) >= 60
    assert generate_mock_posts("other").posts[0].to_dict() != a.posts[0].to_dict()
