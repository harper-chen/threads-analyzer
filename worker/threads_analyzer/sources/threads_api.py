"""Official Threads Graph API source.

Only works for the account that owns THREADS_ACCESS_TOKEN, but it is the
fully-sanctioned route and the only one that returns impressions (views).
"""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from ..config import Settings
from ..models import FetchResult, RawPost, SourceError

log = logging.getLogger("source.threads_api")
BASE = "https://graph.threads.net/v1.0"


API_MEDIA = {"TEXT_POST": "text", "IMAGE": "image", "VIDEO": "video", "CAROUSEL_ALBUM": "carousel"}


def _get(url: str, params: dict[str, Any] | None = None, timeout: float = 20) -> dict:
    if params:
        url = f"{url}?{urllib.parse.urlencode(params)}"
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:  # noqa: S310 - fixed https host
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        raise SourceError(f"Threads API HTTP {exc.code}") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise SourceError(f"Threads API network error: {exc}") from exc


def _metric(data: list[dict], name: str) -> int | None:
    for item in data:
        if item.get("name") != name:
            continue
        if "total_value" in item:
            return item["total_value"].get("value")
        values = item.get("values") or []
        if values:
            return values[0].get("value")
    return None


def fetch_via_api(username: str, target: int, settings: Settings) -> FetchResult:
    token = settings.threads_access_token
    if not token:
        raise SourceError("THREADS_ACCESS_TOKEN not configured")

    me = _get(f"{BASE}/me", {"fields": "id,username", "access_token": token})
    if (me.get("username") or "").lower() != username:
        raise SourceError("the API token belongs to a different account; the official API only reads the token owner's posts")

    posts: list[RawPost] = []
    url, params = f"{BASE}/me/threads", {
        "fields": "id,permalink,text,timestamp,media_type", "limit": 50, "access_token": token,
    }
    while url and len(posts) < target:
        page = _get(url, params)
        for item in page.get("data", []):
            insights = _get(f"{BASE}/{item['id']}/insights",
                            {"metric": "views,likes,replies,reposts,quotes", "access_token": token}).get("data", [])
            posts.append(RawPost(
                post_id=item["id"], published_at=item.get("timestamp"), text=item.get("text"),
                url=item.get("permalink"), views=_metric(insights, "views"), likes=_metric(insights, "likes"),
                replies=_metric(insights, "replies"), reposts=_metric(insights, "reposts"),
                quotes=_metric(insights, "quotes"),
                media_type=API_MEDIA.get(item.get("media_type") or ""),
            ))
        url = (page.get("paging") or {}).get("next")
        params = None  # `next` already carries the query string
        log.info("api page fetched", extra={"ctx": {"username": username, "posts": len(posts)}})

    followers = None
    try:
        ins = _get(f"{BASE}/me/threads_insights", {"metric": "followers_count", "access_token": token})
        followers = _metric(ins.get("data", []), "followers_count")
    except SourceError:
        pass

    return FetchResult(username=username, source="api", posts=posts, follower_count=followers)
