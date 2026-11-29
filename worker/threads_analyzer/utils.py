"""Shared helpers: input normalisation, retry with back-off, structured logging."""
from __future__ import annotations

import functools
import json
import logging
import re
import sys
import time
from typing import Callable, Iterable, TypeVar

T = TypeVar("T")

USERNAME_RE = re.compile(r"^[a-z0-9._]{1,30}$")
_URL_RE = re.compile(r"(?:https?://)?(?:www\.)?threads\.(?:net|com)/@?([A-Za-z0-9._]+)", re.I)


class InvalidUsername(ValueError):
    """Raised when the user input is not a valid Threads handle or profile URL."""


def normalize_username(raw: str) -> str:
    """Accept `@name`, `name`, or a threads.net / threads.com profile URL; return `name`."""
    if raw is None:
        raise InvalidUsername("empty input")
    text = raw.strip()
    m = _URL_RE.search(text)
    if m:
        text = m.group(1)
    text = text.lstrip("@").strip().strip("/").lower()
    if not USERNAME_RE.match(text):
        raise InvalidUsername(f"not a valid Threads username: {raw!r}")
    return text


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created)) + "Z",
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        extra = getattr(record, "ctx", None)
        if extra:
            payload.update(extra)
        if record.exc_info:
            payload["exc"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


def setup_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)


def retry(
    attempts: int = 3,
    base_delay: float = 2.0,
    exceptions: Iterable[type[BaseException]] = (Exception,),
    sleep: Callable[[float], None] = time.sleep,
    logger: logging.Logger | None = None,
    give_up_on: Iterable[type[BaseException]] = (),
):
    """Retry decorator with exponential back-off (base, 2*base, 4*base ...).

    Exceptions listed in `give_up_on` are re-raised immediately, even if they
    subclass something in `exceptions`.
    """
    exc_tuple = tuple(exceptions)
    stop_tuple = tuple(give_up_on)
    log = logger or logging.getLogger("retry")

    def decorator(fn: Callable[..., T]) -> Callable[..., T]:
        @functools.wraps(fn)
        def wrapper(*args, **kwargs) -> T:
            last: BaseException | None = None
            for i in range(1, attempts + 1):
                try:
                    return fn(*args, **kwargs)
                except exc_tuple as exc:  # type: ignore[misc]
                    if stop_tuple and isinstance(exc, stop_tuple):
                        raise
                    last = exc
                    if i == attempts:
                        break
                    delay = base_delay * (2 ** (i - 1))
                    log.warning(
                        "attempt failed, retrying",
                        extra={"ctx": {"fn": fn.__name__, "attempt": i, "delay_s": delay, "error": str(exc)}},
                    )
                    sleep(delay)
            assert last is not None
            raise last

        return wrapper

    return decorator
