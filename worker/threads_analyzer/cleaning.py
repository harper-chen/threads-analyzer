"""Cleaning: de-duplicate, handle missing fields, unify timezone, text features."""
from __future__ import annotations

import hashlib
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo

from .models import RawPost

URL_RE = re.compile(r"https?://[^\s]+|www\.[^\s]+", re.I)
HASHTAG_RE = re.compile(r"#([\w一-鿿]+)")
MENTION_RE = re.compile(r"(?<![\w@])@([A-Za-z0-9._]{1,30})")
EMOJI_RE = re.compile("[\U0001F300-\U0001FAFF☀-➿\U0001F1E6-\U0001F1FF]")
QUESTION_RE = re.compile(r"[?？]|嗎[\s。！!]*$|呢[\s。！!]*$", re.M)

COUNT_FIELDS = ("likes", "replies", "reposts", "quotes")
WEEKDAYS_ZH = ["一", "二", "三", "四", "五", "六", "日"]


@dataclass
class CleaningReport:
    raw_count: int = 0
    duplicates_removed: int = 0
    dropped_without_time: int = 0
    missing: Counter = field(default_factory=Counter)
    final_count: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "raw_count": self.raw_count,
            "duplicates_removed": self.duplicates_removed,
            "dropped_without_time": self.dropped_without_time,
            "missing_fields": dict(self.missing),
            "final_count": self.final_count,
        }


def parse_time(value: str | int | float | None) -> datetime | None:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(float(value), tz=timezone.utc)
    text = str(value).strip()
    if text.isdigit():
        return datetime.fromtimestamp(int(text), tz=timezone.utc)
    text = text.replace("Z", "+00:00")
    # Threads API uses +0000 (no colon)
    text = re.sub(r"([+-]\d{2})(\d{2})$", r"\1:\2", text)
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def text_features(text: str) -> dict[str, Any]:
    urls = URL_RE.findall(text)
    without_urls = URL_RE.sub("", text)
    hashtags = HASHTAG_RE.findall(without_urls)
    mentions = MENTION_RE.findall(without_urls)
    has_link, has_tag, has_mention = bool(urls), bool(hashtags), bool(mentions)
    flags = [name for name, on in (("with_link", has_link), ("with_hashtag", has_tag), ("with_mention", has_mention)) if on]
    post_type = "text_only" if not flags else (flags[0] if len(flags) == 1 else "mixed")
    return {
        "char_count": len(re.sub(r"\s+", "", without_urls)),
        "hashtags": [h.lower() for h in hashtags],
        "mentions": [m.lower() for m in mentions],
        "urls": urls,
        "hashtag_count": len(hashtags),
        "mention_count": len(mentions),
        "url_count": len(urls),
        "emoji_count": len(EMOJI_RE.findall(text)),
        "has_question": bool(QUESTION_RE.search(text)),
        "post_type": post_type,
    }


def _dedupe_key(p: RawPost) -> tuple:
    if p.post_id:
        return ("id", str(p.post_id))
    if p.url:
        return ("url", p.url.rstrip("/"))
    return ("content", str(p.published_at), (p.text or "").strip())


def _completeness(p: RawPost) -> int:
    return sum(getattr(p, f) is not None for f in ("text", "views", *COUNT_FIELDS))


MEDIA_LABELS = {"text": "純文字", "image": "圖片", "video": "影片", "carousel": "輪播（多張）"}


def clean_posts(raw: list[RawPost], tz_name: str = "Asia/Taipei") -> tuple[list[dict[str, Any]], CleaningReport]:
    tz = ZoneInfo(tz_name)
    report = CleaningReport(raw_count=len(raw))

    unique: dict[tuple, RawPost] = {}
    for p in raw:
        key = _dedupe_key(p)
        if key in unique:
            report.duplicates_removed += 1
            if _completeness(p) > _completeness(unique[key]):
                unique[key] = p
            continue
        unique[key] = p

    rows: list[dict[str, Any]] = []
    for p in unique.values():
        try:
            utc = parse_time(p.published_at)
        except ValueError:
            utc = None
        if utc is None:
            report.dropped_without_time += 1
            continue
        missing: list[str] = []
        text = p.text
        if text is None:
            missing.append("text")
            text = ""
        counts = {}
        for f in COUNT_FIELDS:
            v = getattr(p, f)
            if v is None:
                missing.append(f)
                v = 0
            counts[f] = max(int(v), 0)
        if p.views is None:
            missing.append("views")
        for m in missing:
            report.missing[m] += 1

        local = utc.astimezone(tz)
        row = {
            "post_id": str(p.post_id) if p.post_id else "auto-" + hashlib.sha1(repr(_dedupe_key(p)).encode()).hexdigest()[:12],
            "url": p.url,
            "published_at": utc.isoformat().replace("+00:00", "Z"),
            "local_time": local.strftime("%Y-%m-%d %H:%M"),
            "weekday": local.weekday(),
            "weekday_zh": "週" + WEEKDAYS_ZH[local.weekday()],
            "hour": local.hour,
            "text": text,
            "views": int(p.views) if p.views is not None else None,
            **counts,
            "interactions": sum(counts.values()),
            "media_type": p.media_type if p.media_type in MEDIA_LABELS else "unknown",
            "missing_fields": missing,
            **text_features(text),
        }
        rows.append(row)

    rows.sort(key=lambda r: r["published_at"], reverse=True)
    report.final_count = len(rows)
    return rows, report
