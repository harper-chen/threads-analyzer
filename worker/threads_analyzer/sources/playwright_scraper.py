"""Public-profile scraper built on Playwright.

Design choices (see README "資料來源與合法性"):
* No login, no cookies, no CAPTCHA / rate-limit circumvention.
* We read the JSON the page itself loads (embedded <script type="application/json">
  blocks + GraphQL XHR responses) instead of brittle CSS selectors.
* Pagination = scrolling in batches with a polite delay; stop when the target is
  reached, the feed stops growing, or SCRAPE_MAX_SCROLLS is hit.
* Public pages do not expose impressions, so `views` is always None here.
"""
from __future__ import annotations

import json
import logging
import re
import time
from typing import Any, Iterator

from ..config import Settings
from ..models import AccountNotFound, FetchResult, RawPost, SourceError

log = logging.getLogger("scraper.playwright")

PROFILE_URL = "https://www.threads.com/@{username}"
_NOT_FOUND_MARKERS = ("Sorry, this page isn't available", "很抱歉，此頁面無法使用", "This page isn't available")
_LOGIN_WALL_MARKERS = ("Log in to see more", "登入以查看更多")


# ---------------------------------------------------------------------------
# Pure parsing helpers (unit-tested without a browser)
# ---------------------------------------------------------------------------
def _walk(obj: Any) -> Iterator[dict]:
    if isinstance(obj, dict):
        yield obj
        for v in obj.values():
            yield from _walk(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _walk(v)


def _is_post_node(d: dict) -> bool:
    return "taken_at" in d and ("code" in d or "pk" in d) and "like_count" in d


def parse_post_node(d: dict, username: str) -> RawPost | None:
    owner = (d.get("user") or {}).get("username")
    if owner and owner.lower() != username.lower():
        return None  # reposted content from another account
    info = d.get("text_post_app_info") or {}
    caption = d.get("caption") or {}
    code = d.get("code")
    post_id = str(d.get("pk") or d.get("id") or code or "") or None
    return RawPost(
        post_id=post_id,
        published_at=d.get("taken_at"),
        text=caption.get("text") if isinstance(caption, dict) else None,
        url=f"https://www.threads.com/@{username}/post/{code}" if code else None,
        views=None,
        likes=d.get("like_count"),
        replies=info.get("direct_reply_count"),
        reposts=info.get("repost_count", info.get("reshare_count")),
        quotes=info.get("quote_count"),
    )


def extract_posts_from_json(payload: Any, username: str) -> dict[str, RawPost]:
    """Find every post node anywhere inside an arbitrary JSON payload."""
    found: dict[str, RawPost] = {}
    for node in _walk(payload):
        if _is_post_node(node):
            post = parse_post_node(node, username)
            if post and post.post_id:
                found[post.post_id] = post
    return found


_COUNT_RE = re.compile(r"([\d.,]+)\s*([KkMm萬万]?)\s*(?:Followers|位粉絲|粉絲|followers)")


def parse_follower_count(text: str) -> int | None:
    m = _COUNT_RE.search(text or "")
    if not m:
        return None
    num = float(m.group(1).replace(",", ""))
    mult = {"k": 1e3, "m": 1e6, "萬": 1e4, "万": 1e4}.get(m.group(2).lower(), 1)
    return int(num * mult)


# ---------------------------------------------------------------------------
# Browser driver
# ---------------------------------------------------------------------------
def scrape_profile(username: str, target: int, settings: Settings) -> FetchResult:
    try:
        from playwright.sync_api import TimeoutError as PWTimeout
        from playwright.sync_api import sync_playwright
    except ImportError as exc:  # pragma: no cover
        raise SourceError("playwright is not installed (pip install playwright && playwright install chromium)") from exc

    posts: dict[str, RawPost] = {}
    followers: int | None = None
    warnings: list[str] = []
    url = PROFILE_URL.format(username=username)
    t0 = time.time()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=settings.scrape_headless)
        try:
            context = browser.new_context(locale="zh-TW", viewport={"width": 1280, "height": 2000})
            page = context.new_page()
            page.set_default_timeout(settings.scrape_timeout_ms)

            def on_response(resp):
                if "graphql" not in resp.url:
                    return
                try:
                    data = resp.json()
                except Exception:  # noqa: BLE001 - non-JSON responses are expected
                    return
                posts.update(extract_posts_from_json(data, username))

            page.on("response", on_response)
            try:
                resp = page.goto(url, wait_until="domcontentloaded")
            except PWTimeout as exc:
                raise SourceError(f"timeout loading {url}") from exc
            if resp is not None and resp.status == 404:
                raise AccountNotFound(f"@{username} not found")
            page.wait_for_timeout(2500)

            body = page.content()
            if any(m in body for m in _NOT_FOUND_MARKERS):
                raise AccountNotFound(f"@{username} not found")

            for script in page.query_selector_all('script[type="application/json"]'):
                try:
                    posts.update(extract_posts_from_json(json.loads(script.inner_text()), username))
                except (json.JSONDecodeError, Exception):  # noqa: BLE001
                    continue

            meta = page.query_selector('meta[property="og:description"]')
            if meta:
                followers = parse_follower_count(meta.get_attribute("content") or "")

            stale_rounds = 0
            for i in range(settings.scrape_max_scrolls):
                if len(posts) >= target:
                    break
                before = len(posts)
                page.mouse.wheel(0, 4000)
                page.wait_for_timeout(int(settings.scrape_scroll_delay * 1000))
                log.info("scroll batch", extra={"ctx": {"username": username, "batch": i + 1, "posts": len(posts)}})
                stale_rounds = stale_rounds + 1 if len(posts) == before else 0
                if stale_rounds >= 3:
                    if any(m in page.content() for m in _LOGIN_WALL_MARKERS):
                        warnings.append("Threads 對未登入訪客顯示登入牆，公開頁可讀取的貼文數有限。")
                    break
        finally:
            browser.close()

    log.info("scrape finished", extra={"ctx": {"username": username, "posts": len(posts), "seconds": round(time.time() - t0, 1)}})
    if not posts:
        raise SourceError("no posts found on the public profile (login wall, private account or layout change)")
    warnings.append("公開頁面無法取得曝光數（views），互動率改以粉絲數或帳號中位數為分母。")
    return FetchResult(username=username, source="playwright", posts=list(posts.values()),
                       follower_count=followers, warnings=warnings)
