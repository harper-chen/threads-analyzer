"""End-to-end pipeline: fetch -> clean -> analyse -> group NLP -> insights."""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Any

from .analysis import analyze
from .breakdown import llm_breakdown
from .cleaning import clean_posts
from .config import Settings
from .fetch import fetch_posts
from .topics import analyze_topics
from .insights import build_observations, llm_recommendations, rule_based_recommendations
from .nlp import group_analysis

log = logging.getLogger("pipeline")
MIN_POSTS = 1  # analyse whatever real data we got; the report flags low confidence


class InsufficientData(RuntimeError):
    pass


@dataclass
class PipelineResult:
    username: str
    data_source: str
    rows: list[dict[str, Any]]
    summary: dict[str, Any]
    recommendations: list[dict[str, Any]]
    recommendation_source: str
    warnings: list[str]


def run_pipeline(username: str, settings: Settings, preference: str = "auto", target: int = 30,
                 force_refresh: bool = False, use_llm: bool = True, **fetch_kwargs) -> PipelineResult:
    t0 = time.time()
    fetched = fetch_posts(username, target, preference, settings, force_refresh=force_refresh, **fetch_kwargs)
    rows, cleaning = clean_posts(fetched.posts, settings.timezone)
    log.info("cleaned", extra={"ctx": {"username": username, **cleaning.to_dict()}})
    if len(rows) < MIN_POSTS:
        raise InsufficientData("清理後沒有任何可分析的貼文。")

    warnings = list(fetched.warnings)
    # Scrolling loads posts in batches, so we usually overshoot the target.
    # Keep only the newest `target` posts so every account in a comparison is
    # measured on the same sample size ("the latest N posts").
    collected = len(rows)
    if target and collected > target:
        rows = rows[:target]  # clean_posts() returns newest first
        warnings.append(f"共取得 {collected} 篇，依發文時間取最新 {target} 篇分析，讓多帳號比較的樣本數一致。")
    cleaning_info = {**cleaning.to_dict(), "collected_count": collected, "analyzed_count": len(rows)}
    if len(rows) < 5:
        warnings.insert(0, f"⚠️ 資料嚴重不足：只取得 {len(rows)} 篇貼文，以下結果僅供參考，無法代表帳號整體表現。")
    elif len(rows) < 30:
        warnings.append(f"清理後僅 {len(rows)} 篇（<30），統計結果信心較低。")

    summary = analyze(rows, fetched.follower_count)
    summary["groups"] = group_analysis(rows)
    summary["topics"] = analyze_topics(rows, settings, use_llm=use_llm)
    summary["cleaning"] = cleaning_info
    summary["timezone"] = settings.timezone
    observations = build_observations(summary, rows)
    summary["observations"] = observations
    if use_llm:
        try:  # optional extra; never let it fail the job
            breakdown = llm_breakdown(summary["top_posts"], settings)
        except Exception as exc:  # noqa: BLE001
            log.warning("post breakdown skipped", extra={"ctx": {"error": str(exc)}})
            breakdown = None
        if breakdown:
            summary["post_breakdown"] = breakdown
    meta = {"username": username, "data_source": fetched.source, "is_mock": fetched.is_mock, "post_count": len(rows)}
    summary["meta"] = meta
    summary["warnings"] = warnings

    recs = llm_recommendations(summary, observations, meta, settings) if use_llm else None
    rec_source = "llm" if recs else "rule_based"
    if not recs:
        recs = rule_based_recommendations(observations)

    log.info("pipeline done", extra={"ctx": {"username": username, "posts": len(rows), "source": fetched.source,
                                             "recommendations": rec_source, "seconds": round(time.time() - t0, 2)}})
    return PipelineResult(username, fetched.source, rows, summary, recs, rec_source, warnings)
