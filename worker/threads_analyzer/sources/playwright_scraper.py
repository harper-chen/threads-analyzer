"""Public-profile scraper built on Playwright.

Design choices (see README "資料來源與合法性"):
* Logged-out by default. Optionally reuses a Threads session that the account
  owner created by logging in *by hand* (`python -m threads_analyzer login`);
  the code never types credentials. No CAPTCHA / rate-limit circumvention.
* We read the JSON the page itself loads (embedded <script type="application/json">
  blocks + GraphQL XHR responses) instead of brittle CSS selectors.
* Pagination = scrolling in batches with a polite delay; stop when the target is
  reached, the feed stops growing, or SCRAPE_MAX_SCROLLS is hit.
* Public pages do not expose impressions, so `views` is always None here.
"""
from __future__ import annotations

import base64
import binascii
import json
import logging
import re
import time
from typing import Any, Iterator

from ..config import ROOT, Settings
from ..models import AccountNotFound, FetchResult, RawPost, SourceError

log = logging.getLogger("scraper.playwright")

PROFILE_URL = "https://www.threads.com/@{username}"
LOGIN_URL = "https://www.threads.com/login"
DEFAULT_STATE_PATH = ROOT / "data" / "threads_state.json"
_SESSION_DOMAINS = ("threads.com", "threads.net", "instagram.com")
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


# Instagram/Threads internal media_type codes
_MEDIA_CODES = {1: "image", 2: "video", 8: "carousel", 19: "text"}


def detect_media_type(d: dict) -> str | None:
    """Best-effort media type from a post node; None when the node gives no hint."""
    if d.get("carousel_media"):
        return "carousel"
    if d.get("video_versions"):
        return "video"
    code = d.get("media_type")
    if code in _MEDIA_CODES:
        return _MEDIA_CODES[code]
    if ((d.get("image_versions2") or {}).get("candidates")):
        return "image"
    if "media_type" in d or "image_versions2" in d:
        return "text"
    return None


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
        media_type=detect_media_type(d),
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


def slim_storage_state(state: dict) -> dict:
    """Keep only Threads/Instagram cookies so the secret stays small."""
    cookies = [c for c in state.get("cookies", []) if any(d in c.get("domain", "") for d in _SESSION_DOMAINS)]
    return {"cookies": cookies, "origins": []}


def load_storage_state(settings: Settings) -> dict | None:
    """Return a Playwright storage state for a logged-in session, or None.

    Order: THREADS_STORAGE_STATE_B64 (GitHub Secret) > THREADS_STORAGE_STATE (path)
    > data/threads_state.json written by the `login` command.
    """
    if settings.threads_storage_state_b64:
        try:
            state = json.loads(base64.b64decode(settings.threads_storage_state_b64))
        except (binascii.Error, ValueError) as exc:
            raise SourceError("THREADS_STORAGE_STATE_B64 is not valid base64 JSON") from exc
        return slim_storage_state(state)
    path = settings.threads_storage_state or (str(DEFAULT_STATE_PATH) if DEFAULT_STATE_PATH.exists() else None)
    if not path:
        return None
    try:
        with open(path, encoding="utf-8") as fh:
            return slim_storage_state(json.load(fh))
    except (OSError, ValueError) as exc:
        raise SourceError(f"cannot read Threads session file {path}") from exc


def has_session_cookie(state: dict | None) -> bool:
    return bool(state) and any(c.get("name") == "sessionid" for c in state.get("cookies", []))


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
    state = load_storage_state(settings)
    logged_in = has_session_cookie(state)

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=settings.scrape_headless)
        try:
            context = browser.new_context(locale="zh-TW", viewport={"width": 1280, "height": 2000},
                                          **({"storage_state": state} if state else {}))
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

            # Logged-in pages have a left navigation rail; a wheel event at (0, 0)
            # scrolls that rail instead of the feed. Point at the feed column and
            # also scroll the document itself so new pages are requested.
            page.mouse.move(640, 1000)
            stale_limit = 6 if logged_in else 3
            stale_rounds = 0
            for i in range(settings.scrape_max_scrolls):
                if len(posts) >= target:
                    break
                before = len(posts)
                page.mouse.wheel(0, 4000)
                page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
                if stale_rounds:
                    page.keyboard.press("End")
                page.wait_for_timeout(int(settings.scrape_scroll_delay * 1000) + (1000 if stale_rounds else 0))
                log.info("scroll batch", extra={"ctx": {"username": username, "batch": i + 1, "posts": len(posts)}})
                stale_rounds = stale_rounds + 1 if len(posts) == before else 0
                if stale_rounds >= stale_limit:
                    if any(m in page.content() for m in _LOGIN_WALL_MARKERS):
                        warnings.append(
                            "Threads 登入 session 可能已過期，頁面仍顯示登入牆；請重新執行 login 指令。" if logged_in
                            else "Threads 對未登入訪客顯示登入牆，公開頁可讀取的貼文數有限。")
                    break
        finally:
            browser.close()

    log.info("scrape finished", extra={"ctx": {"username": username, "posts": len(posts), "logged_in": logged_in,
                                               "seconds": round(time.time() - t0, 1)}})
    if not posts:
        raise SourceError("no posts found on the public profile (login wall, private account or layout change)")
    if logged_in:
        warnings.append("以已登入的 Threads session 讀取（僅讀取該帳號本來就看得到的公開貼文）。")
    warnings.append("公開頁面無法取得曝光數（views），互動率改以粉絲數或帳號中位數為分母。")
    return FetchResult(username=username, source="playwright", posts=list(posts.values()),
                       follower_count=followers, warnings=warnings)


def interactive_login(state_path=DEFAULT_STATE_PATH) -> dict:
    """Open a visible browser, let the user log in by hand, then save the session."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=False)
        try:
            context = browser.new_context(locale="zh-TW")
            page = context.new_page()
            page.goto(LOGIN_URL)
            input("請在剛開啟的瀏覽器中自行登入 Threads，看到首頁動態後回到這裡按 Enter… ")
            state = slim_storage_state(context.storage_state())
        finally:
            browser.close()
    if not has_session_cookie(state):
        raise SourceError("沒有偵測到登入狀態（找不到 sessionid cookie），請確認已登入後再按 Enter。")
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(state), encoding="utf-8")
    return state


def state_from_cookies(values: dict[str, str]) -> dict:
    """Build a storage state from cookies copied out of the user's own browser."""
    cookies = []
    for name, value in values.items():
        value = (value or "").strip().strip('"')
        if not value:
            continue
        for domain in (".threads.com", ".threads.net"):
            cookies.append({"name": name, "value": value, "domain": domain, "path": "/", "expires": -1,
                            "httpOnly": name == "sessionid", "secure": True, "sameSite": "Lax"})
    return {"cookies": cookies, "origins": []}


def save_state(state: dict, state_path=DEFAULT_STATE_PATH) -> None:
    if not has_session_cookie(state):
        raise SourceError("缺少 sessionid，無法建立登入 session。")
    state_path.parent.mkdir(parents=True, exist_ok=True)
    state_path.write_text(json.dumps(state), encoding="utf-8")
