"""Job worker: polls Supabase for queued jobs and runs the pipeline.

Playwright needs a real browser, which Vercel serverless functions cannot host,
so this runs as a long-lived process (Docker / VM / local machine).
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from typing import Any

from .cache import result_from_payload, result_to_payload
from .config import Settings
from .models import AccountNotFound, FetchResult, SourceError
from .pipeline import InsufficientData, run_pipeline
from .supabase_client import SupabaseError, SupabaseREST

log = logging.getLogger("worker")

POST_COLUMNS = ["post_id", "url", "published_at", "text", "views", "likes", "replies", "reposts", "quotes",
                "interactions", "engagement_rate", "char_count", "hashtag_count", "mention_count", "url_count",
                "post_type", "engagement_group", "is_outlier", "missing_fields"]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class SupabaseCache:
    """Shared cache in the `scrape_cache` table (service-role only)."""

    def __init__(self, db: SupabaseREST, ttl_hours: float):
        self.db, self.ttl = db, ttl_hours * 3600

    def get(self, username: str) -> FetchResult | None:
        rows = self.db.select("scrape_cache", username=f"eq.{username}", select="*")
        if not rows:
            return None
        fetched = datetime.fromisoformat(rows[0]["fetched_at"].replace("Z", "+00:00"))
        if (datetime.now(timezone.utc) - fetched).total_seconds() > self.ttl:
            return None
        return result_from_payload(rows[0]["payload"])

    def put(self, result: FetchResult) -> None:
        self.db.insert("scrape_cache", {"username": result.username, "source": result.source,
                                        "payload": result_to_payload(result), "fetched_at": _now()}, upsert=True)


def friendly_error(exc: BaseException) -> str:
    if isinstance(exc, AccountNotFound):
        return "找不到此 Threads 帳號，請確認拼字。"
    if isinstance(exc, InsufficientData):
        return str(exc)
    if isinstance(exc, SourceError):
        return f"所有資料來源皆無法取得貼文（{exc}）。可稍後重跑，或改用 mock／官方 API。"
    return f"分析失敗：{exc}。請按「重跑」，若持續失敗請回報。"


def process_job(db: SupabaseREST, job: dict[str, Any], settings: Settings) -> None:
    job_id, user_id = job["id"], job["user_id"]
    ctx = {"job_id": job_id, "username": job["username"]}
    log.info("job started", extra={"ctx": ctx})
    try:
        result = run_pipeline(job["username"], settings, preference=job["source_preference"],
                              target=job["target_posts"], force_refresh=job["force_refresh"],
                              cache=SupabaseCache(db, settings.cache_ttl_hours))
        db.delete("posts", job_id=f"eq.{job_id}")
        db.delete("analysis_results", job_id=f"eq.{job_id}")
        rows = [{**{c: r.get(c) for c in POST_COLUMNS}, "job_id": job_id, "user_id": user_id} for r in result.rows]
        for i in range(0, len(rows), 500):
            db.insert("posts", rows[i: i + 500])
        db.insert("analysis_results", {"job_id": job_id, "user_id": user_id, "summary": result.summary,
                                       "recommendations": result.recommendations,
                                       "recommendation_source": result.recommendation_source}, upsert=True)
        db.update("analysis_jobs", {"status": "done", "data_source": result.data_source, "warnings": result.warnings,
                                    "error_message": None, "finished_at": _now()}, id=f"eq.{job_id}")
        log.info("job done", extra={"ctx": {**ctx, "posts": len(rows)}})
    except Exception as exc:  # noqa: BLE001 - every failure must be reported on the job
        log.exception("job failed", extra={"ctx": ctx})
        db.update("analysis_jobs", {"status": "failed", "error_message": friendly_error(exc), "finished_at": _now()},
                  id=f"eq.{job_id}")


def claim_next_job(db: SupabaseREST) -> dict[str, Any] | None:
    queued = db.select("analysis_jobs", status="eq.queued", order="created_at.asc", limit="1", select="*")
    if not queued:
        return None
    job = queued[0]
    # conditional update = optimistic lock, so two workers never take the same job
    claimed = db.update("analysis_jobs", {"status": "running", "started_at": _now(), "attempts": job["attempts"] + 1},
                        id=f"eq.{job['id']}", status="eq.queued")
    return claimed[0] if claimed else None


def run_forever(settings: Settings, once: bool = False) -> None:
    if not (settings.supabase_url and settings.supabase_service_role_key):
        raise SystemExit("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for worker mode")
    db = SupabaseREST(settings.supabase_url, settings.supabase_service_role_key)
    log.info("worker started", extra={"ctx": {"poll_seconds": settings.poll_interval}})
    while True:
        try:
            job = claim_next_job(db)
        except SupabaseError:
            log.exception("could not poll queue")
            job = None
        if job:
            process_job(db, job, settings)
            continue
        if once:
            return
        time.sleep(settings.poll_interval)
