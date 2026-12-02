"""Source orchestration: cache -> Playwright -> official API -> mock fallback."""
from __future__ import annotations

import logging
from typing import Callable

from .cache import FileCache
from .config import Settings
from .models import AccountNotFound, FetchResult, SourceError
from .sources.mock import generate_mock_posts
from .utils import retry

log = logging.getLogger("fetch")

SourceFn = Callable[[str, int, Settings], FetchResult]


def _default_sources() -> dict[str, SourceFn]:
    from .sources.playwright_scraper import scrape_profile
    from .sources.threads_api import fetch_via_api

    return {
        "playwright": scrape_profile,
        "api": fetch_via_api,
        "mock": lambda u, n, s: generate_mock_posts(u, max(n, 60)),
    }


def plan_sources(preference: str, settings: Settings) -> list[str]:
    if preference == "mock":
        return ["mock"]
    if preference == "playwright":
        chain = ["playwright"]
    elif preference == "api":
        chain = ["api"]
    else:  # auto: prefer the official API when a token exists (it has views)
        chain = (["api"] if settings.threads_access_token else []) + ["playwright"]
    if settings.allow_mock_fallback:
        chain.append("mock")
    return chain


def fetch_posts(
    username: str,
    target: int,
    preference: str,
    settings: Settings,
    force_refresh: bool = False,
    cache: FileCache | None = None,
    sources: dict[str, SourceFn] | None = None,
    sleep=None,
) -> FetchResult:
    cache = cache or FileCache(settings.cache_dir, settings.cache_ttl_hours)
    if not force_refresh and preference != "mock":
        hit = cache.get(username)
        # A cached result only counts if it already satisfies this job's target;
        # otherwise a larger target (e.g. 50) would be served an old 8-post scrape.
        if hit and (len(hit.posts) >= target or hit.is_mock):
            log.info("cache hit", extra={"ctx": {"username": username, "source": hit.source}})
            hit.warnings.append(f"使用 {settings.cache_ttl_hours:g} 小時內的快取資料（原始來源：{hit.source}）。")
            hit.source = "cache" if not hit.is_mock else "mock"
            return hit

    sources = sources or _default_sources()
    errors: list[str] = []
    for name in plan_sources(preference, settings):
        fn = sources[name]
        wrapped = retry(
            attempts=1 if name == "mock" else settings.retry_attempts,
            base_delay=settings.retry_base_delay,
            exceptions=(SourceError,),
            give_up_on=(AccountNotFound,),
            **({"sleep": sleep} if sleep else {}),
        )(fn)
        try:
            # AccountNotFound must not be retried and must not fall back to mock
            result = wrapped(username, target, settings)
        except AccountNotFound:
            raise
        except SourceError as exc:
            log.warning("source failed", extra={"ctx": {"username": username, "source": name, "error": str(exc)}})
            errors.append(f"{name}: {exc}")
            continue

        if errors:
            result.warnings.insert(0, "前面的資料來源失敗，已改用 " + name + "（" + "；".join(errors) + "）")
        if len(result.posts) < target and name != "mock":
            result.warnings.append(f"只取得 {len(result.posts)} 篇貼文（目標 {target} 篇），分析信心較低。")
        cache.put(result)
        return result

    raise SourceError("all data sources failed: " + "; ".join(errors))
