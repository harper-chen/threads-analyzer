import base64
import json

import pytest

from threads_analyzer.cache import FileCache
from threads_analyzer.fetch import fetch_posts
from threads_analyzer.models import FetchResult, SourceError
from threads_analyzer.sources import playwright_scraper as ps
from tests.test_pipeline import _ok_source  # noqa: E402

STATE = {
    "cookies": [
        {"name": "sessionid", "value": "x", "domain": ".threads.com"},
        {"name": "csrftoken", "value": "y", "domain": ".instagram.com"},
        {"name": "tracker", "value": "z", "domain": ".example.com"},
    ],
    "origins": [{"origin": "https://www.threads.com", "localStorage": [{"name": "a", "value": "b"}]}],
}


def test_slim_keeps_only_threads_cookies():
    slim = ps.slim_storage_state(STATE)
    assert [c["name"] for c in slim["cookies"]] == ["sessionid", "csrftoken"]
    assert slim["origins"] == [] and ps.has_session_cookie(slim)


def test_load_state_from_b64_and_path(settings, tmp_path, monkeypatch):
    monkeypatch.setattr(ps, "DEFAULT_STATE_PATH", tmp_path / "missing.json")
    assert ps.load_storage_state(settings) is None  # default: logged-out

    f = tmp_path / "state.json"
    f.write_text(json.dumps(STATE), encoding="utf-8")
    settings.threads_storage_state = str(f)
    assert ps.has_session_cookie(ps.load_storage_state(settings))

    settings.threads_storage_state_b64 = base64.b64encode(json.dumps(STATE).encode()).decode()
    assert len(ps.load_storage_state(settings)["cookies"]) == 2


def test_bad_b64_is_a_source_error(settings):
    settings.threads_storage_state_b64 = "not base64!!"
    with pytest.raises(SourceError):
        ps.load_storage_state(settings)


def test_small_cached_scrape_does_not_satisfy_bigger_target(settings):
    cache = FileCache(settings.cache_dir, 6)
    fetch_posts("brand", 8, "playwright", settings, cache=cache, sources={"playwright": _ok_source(n=8)})
    fresh = fetch_posts("brand", 50, "playwright", settings, cache=cache, sources={"playwright": _ok_source(n=50)})
    assert fresh.source == "playwright" and len(fresh.posts) == 50


def test_state_from_cookies_and_save(tmp_path):
    state = ps.state_from_cookies({"sessionid": ' "abc" ', "ds_user_id": "42", "csrftoken": ""})
    assert ps.has_session_cookie(state)
    assert {c["name"] for c in state["cookies"]} == {"sessionid", "ds_user_id"}
    assert all(c["secure"] for c in state["cookies"]) and state["cookies"][0]["value"] == "abc"
    ps.save_state(state, tmp_path / "s.json")
    assert json.loads((tmp_path / "s.json").read_text())["cookies"]
    with pytest.raises(SourceError):
        ps.save_state(ps.state_from_cookies({"sessionid": ""}), tmp_path / "t.json")
