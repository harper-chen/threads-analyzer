import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from threads_analyzer.config import Settings  # noqa: E402
from threads_analyzer.models import RawPost  # noqa: E402


@pytest.fixture
def settings(tmp_path, monkeypatch):
    for key in ("THREADS_ACCESS_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    s = Settings()
    s.cache_dir = tmp_path / "cache"
    s.reports_dir = tmp_path / "reports"
    s.retry_base_delay = 0
    s.threads_access_token = None
    s.threads_storage_state = None
    s.threads_storage_state_b64 = None
    s.anthropic_api_key = None
    s.openai_api_key = None
    return s


def make_post(i: int, likes: int = 10, replies: int = 1, text: str | None = None, **kw) -> RawPost:
    return RawPost(
        post_id=kw.pop("post_id", f"p{i}"),
        published_at=kw.pop("published_at", f"2026-11-{(i % 28) + 1:02d}T12:00:00Z"),
        text=text if text is not None else f"測試貼文 {i}",
        url=kw.pop("url", f"https://www.threads.com/@t/post/p{i}"),
        views=kw.pop("views", None),
        likes=likes, replies=replies, reposts=kw.pop("reposts", 0), quotes=kw.pop("quotes", 0),
    )
