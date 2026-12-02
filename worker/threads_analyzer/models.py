"""Data containers shared across the pipeline."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass
class RawPost:
    """A post as returned by any source, before cleaning. Counts may be None."""

    post_id: str | None
    published_at: str | int | float | None  # ISO-8601 string or unix seconds
    text: str | None
    url: str | None = None
    views: int | None = None
    likes: int | None = None
    replies: int | None = None
    reposts: int | None = None
    quotes: int | None = None
    media_type: str | None = None  # text | image | video | carousel (None = unknown)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "RawPost":
        keys = cls.__dataclass_fields__.keys()
        return cls(**{k: d.get(k) for k in keys})


@dataclass
class FetchResult:
    username: str
    source: str  # playwright | api | mock | cache
    posts: list[RawPost]
    follower_count: int | None = None
    warnings: list[str] = field(default_factory=list)
    is_mock: bool = False


class SourceError(RuntimeError):
    """A data source could not deliver posts (blocked, timeout, layout change ...)."""


class AccountNotFound(SourceError):
    """The account does not exist; we should NOT fall back to mock data."""
