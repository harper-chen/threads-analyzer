"""Deterministic mock dataset generator.

Used when Threads cannot be fetched legally/stably, for demos and for tests.
The same username always yields the same data (seeded RNG). The generator
plants a few realistic patterns (questions draw replies, evening posts do
better, link posts do worse) and a few data-quality problems (duplicates,
missing counts) so the cleaning and analysis steps have something to find.
"""
from __future__ import annotations

import hashlib
import random
from datetime import datetime, timedelta, timezone

from ..models import FetchResult, RawPost

_TOPICS = {
    "職場": ["面試前一晚我都會做這三件事", "主管說「你再想想」到底是什麼意思", "離職前要準備的 5 份文件",
             "第一份工作最該學的不是技能", "履歷寫不出成就？用這個公式", "開會不冷場的小技巧"],
    "AI 工具": ["用 AI 整理會議記錄，省下一小時", "我每天都在用的 3 個 AI prompt", "AI 幫我寫週報，主管沒發現",
               "不會寫程式也能做自動化", "Claude 跟 ChatGPT 我怎麼分工", "AI 產出一定要人工檢查的地方"],
    "生活": ["週末逛了一間超好逛的書店", "今天的咖啡拉花失敗了", "下雨天就適合在家煮湯",
             "最近在練習早起，第 7 天", "整理房間後心情變好", "推薦一首最近單曲循環的歌"],
    "公告": ["新文章上線了，連結在這", "直播時間公告", "活動報名開始", "電子報本週主題", "合作邀約請寄信"],
}
_QUESTIONS = ["你們也會這樣嗎？", "大家都怎麼做？", "留言告訴我你的想法", "你會選哪一個？", "有人跟我一樣嗎？"]
_HASHTAGS = ["#職場", "#AI", "#生產力", "#生活日常", "#學習", "#自我成長"]
_FILLER = ["其實這件事我想了很久，一開始也覺得沒什麼。", "但真的做了之後才發現差很多。",
           "分享給也在煩惱的你，希望有幫助。", "整理了自己的做法，給大家參考。", "下次再寫更完整的版本。"]


def _seed(username: str) -> int:
    return int(hashlib.sha256(username.encode()).hexdigest()[:8], 16)


def generate_mock_posts(username: str, n: int = 60, now: datetime | None = None) -> FetchResult:
    rng = random.Random(_seed(username))
    now = now or datetime(2026, 11, 29, 12, 0, tzinfo=timezone.utc)
    followers = rng.randint(8_000, 60_000)
    posts: list[RawPost] = []
    media_rng = random.Random(_seed(username) + 1)  # separate stream keeps the other fields reproducible

    for i in range(n):
        media = media_rng.choices(["text", "image", "carousel", "video"], weights=[55, 28, 9, 8])[0]
        topic = rng.choices(list(_TOPICS), weights=[3, 3, 2, 1])[0]
        text = rng.choice(_TOPICS[topic])
        length_mode = rng.random()
        if length_mode > 0.55:
            text += "\n\n" + "".join(rng.sample(_FILLER, rng.randint(1, 3)))
        has_q = rng.random() < 0.35
        if has_q:
            text += "\n" + rng.choice(_QUESTIONS)
        has_tag = rng.random() < 0.4
        if has_tag:
            text += " " + " ".join(rng.sample(_HASHTAGS, rng.randint(1, 3)))
        has_link = topic == "公告" or rng.random() < 0.1
        if has_link:
            text += f" https://example.com/{username}/{i}"
        if rng.random() < 0.1:
            text += " @friend_" + str(rng.randint(1, 9))

        # timestamp: spread over ~90 days, local-time hour bias
        days_ago = rng.uniform(0, 90)
        local_hour = rng.choices(range(24), weights=[1, 1, 0, 0, 0, 0, 1, 3, 4, 3, 2, 3, 5, 3, 2, 2, 2, 3, 4, 5, 6, 6, 4, 2])[0]
        ts = (now - timedelta(days=days_ago)).replace(hour=(local_hour - 8) % 24, minute=rng.randint(0, 59), second=0, microsecond=0)

        # reach (views) depends on timing; engagement rate depends on content
        reach = 1.3 if 19 <= local_hour <= 22 else (0.6 if local_hour < 7 else 1.0)
        views = int(followers * rng.uniform(0.25, 0.6) * reach * rng.lognormvariate(0, 0.3))
        quality = {"職場": 1.25, "AI 工具": 1.45, "生活": 0.85, "公告": 0.5}[topic]
        quality *= 0.7 if has_link else 1.0
        quality *= {"text": 1.0, "image": 1.1, "carousel": 1.2, "video": 1.25}[media]
        quality *= 1.15 if 30 <= len(text) <= 120 else 0.9
        quality *= 1.1 if 19 <= local_hour <= 22 else 1.0  # evening readers are more engaged
        like_rate = 0.025 * quality * rng.lognormvariate(0, 0.25)
        likes = int(views * like_rate)
        replies = int(likes * (0.2 if has_q else 0.06) * rng.uniform(0.6, 1.4))
        reposts = int(likes * rng.uniform(0.02, 0.08) * (1.3 if topic == "AI 工具" else 1.0))
        quotes = int(reposts * rng.uniform(0.1, 0.5))

        posts.append(RawPost(
            post_id=f"M{_seed(username) % 10_000:04d}{i:03d}",
            published_at=ts.isoformat().replace("+00:00", "Z"),
            text=text,
            url=f"https://www.threads.com/@{username}/post/M{_seed(username) % 10_000:04d}{i:03d}",
            views=views, likes=likes, replies=replies, reposts=reposts, quotes=quotes, media_type=media,
        ))

    # one viral outlier
    viral = posts[rng.randrange(n)]
    viral.views = (viral.views or 0) * 6
    viral.likes = (viral.likes or 0) * 9
    viral.replies = (viral.replies or 0) * 6
    viral.reposts = (viral.reposts or 0) * 12
    # data-quality problems for the cleaner to handle
    posts.append(RawPost.from_dict(posts[3].to_dict()))  # exact duplicate
    posts.append(RawPost.from_dict(posts[10].to_dict()))
    posts[5].views = None
    posts[7].quotes = None
    posts[12].text = None  # image-only post

    return FetchResult(username=username, source="mock", posts=posts,
                       follower_count=followers, is_mock=True,
                       warnings=["使用 mock 測試資料：數值為模擬，僅供展示流程，不代表真實帳號表現。"])
