"""Runtime settings, read from environment variables (see .env.example)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _env_bool(name: str, default: bool) -> bool:
    val = os.getenv(name)
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


def _load_dotenv(path: Path) -> None:
    """Tiny .env loader so the CLI works without python-dotenv."""
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv(ROOT / ".env")


@dataclass
class Settings:
    timezone: str = field(default_factory=lambda: os.getenv("TIMEZONE", "Asia/Taipei"))
    cache_dir: Path = field(default_factory=lambda: Path(os.getenv("CACHE_DIR", ROOT / "data" / "cache")))
    cache_ttl_hours: float = field(default_factory=lambda: float(os.getenv("CACHE_TTL_HOURS", "6")))
    reports_dir: Path = field(default_factory=lambda: Path(os.getenv("REPORTS_DIR", ROOT / "reports")))

    # scraping
    scrape_headless: bool = field(default_factory=lambda: _env_bool("SCRAPE_HEADLESS", True))
    scrape_max_scrolls: int = field(default_factory=lambda: int(os.getenv("SCRAPE_MAX_SCROLLS", "40")))
    scrape_scroll_delay: float = field(default_factory=lambda: float(os.getenv("SCRAPE_SCROLL_DELAY_SECONDS", "1.5")))
    scrape_timeout_ms: int = field(default_factory=lambda: int(os.getenv("SCRAPE_TIMEOUT_MS", "30000")))
    retry_attempts: int = field(default_factory=lambda: int(os.getenv("RETRY_ATTEMPTS", "3")))
    retry_base_delay: float = field(default_factory=lambda: float(os.getenv("RETRY_BASE_DELAY_SECONDS", "2")))
    allow_mock_fallback: bool = field(default_factory=lambda: _env_bool("ALLOW_MOCK_FALLBACK", True))

    # optional logged-in Threads session (Playwright storage state), created by
    # `python -m threads_analyzer login`. Either a file path or the base64 of that
    # file (for GitHub Secrets). Unset => public, logged-out scraping only.
    threads_storage_state: str | None = field(default_factory=lambda: os.getenv("THREADS_STORAGE_STATE") or None)
    threads_storage_state_b64: str | None = field(default_factory=lambda: os.getenv("THREADS_STORAGE_STATE_B64") or None)

    # official API (optional)
    threads_access_token: str | None = field(default_factory=lambda: os.getenv("THREADS_ACCESS_TOKEN") or None)

    # LLM (optional)
    anthropic_api_key: str | None = field(default_factory=lambda: os.getenv("ANTHROPIC_API_KEY") or None)
    openai_api_key: str | None = field(default_factory=lambda: os.getenv("OPENAI_API_KEY") or None)
    gemini_api_key: str | None = field(default_factory=lambda: os.getenv("GEMINI_API_KEY") or None)
    llm_model: str | None = field(default_factory=lambda: os.getenv("LLM_MODEL") or None)

    # Supabase (worker mode only)
    supabase_url: str | None = field(default_factory=lambda: os.getenv("SUPABASE_URL") or None)
    supabase_service_role_key: str | None = field(default_factory=lambda: os.getenv("SUPABASE_SERVICE_ROLE_KEY") or None)
    poll_interval: float = field(default_factory=lambda: float(os.getenv("WORKER_POLL_SECONDS", "5")))
