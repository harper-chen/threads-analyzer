"""File-based fetch cache (data/cache/<username>.json) with a TTL.

The Supabase worker additionally mirrors this into the `scrape_cache` table so
several worker containers share it.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

from .models import FetchResult, RawPost


class FileCache:
    def __init__(self, directory: Path, ttl_hours: float, clock=time.time):
        self.dir = Path(directory)
        self.ttl = ttl_hours * 3600
        self.clock = clock

    def _path(self, username: str) -> Path:
        return self.dir / f"{username}.json"

    def get(self, username: str) -> FetchResult | None:
        path = self._path(username)
        if not path.exists():
            return None
        data = json.loads(path.read_text(encoding="utf-8"))
        if self.clock() - data["fetched_at"] > self.ttl:
            return None
        return result_from_payload(data)

    def put(self, result: FetchResult) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        payload = result_to_payload(result)
        payload["fetched_at"] = self.clock()
        self._path(result.username).write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def result_to_payload(result: FetchResult) -> dict:
    return {
        "username": result.username, "source": result.source, "follower_count": result.follower_count,
        "warnings": result.warnings, "is_mock": result.is_mock, "posts": [p.to_dict() for p in result.posts],
    }


def result_from_payload(data: dict) -> FetchResult:
    return FetchResult(
        username=data["username"], source=data["source"], follower_count=data.get("follower_count"),
        warnings=list(data.get("warnings") or []), is_mock=bool(data.get("is_mock")),
        posts=[RawPost.from_dict(p) for p in data["posts"]],
    )
