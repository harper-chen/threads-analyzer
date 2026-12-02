"""CLI entry point.

    python -m threads_analyzer analyze demo_brand --source mock
    python -m threads_analyzer analyze https://www.threads.com/@someone --source playwright --target 40
    python -m threads_analyzer compare demo_brand another_brand --source mock
    python -m threads_analyzer worker            # poll Supabase for queued jobs
"""
from __future__ import annotations

import argparse
import json
import sys

from .config import Settings
from .models import AccountNotFound, SourceError
from .pipeline import InsufficientData, run_pipeline
from .report import write_reports
from .utils import InvalidUsername, normalize_username, setup_logging


def _summary_line(result) -> str:
    ov = result.summary["overview"]
    return (f"@{result.username} [{result.data_source}] {ov['post_count']} 篇 | 平均 like {ov['avg_likes']} "
            f"reply {ov['avg_replies']} repost {ov['avg_reposts']} | 互動率基準 {ov['engagement_basis']}")


def cmd_analyze(args, settings: Settings) -> int:
    try:
        username = normalize_username(args.account)
        result = run_pipeline(username, settings, preference=args.source, target=args.target,
                              force_refresh=args.force, use_llm=not args.no_llm)
    except InvalidUsername as exc:
        print(f"輸入錯誤：{exc}", file=sys.stderr)
        return 2
    except (AccountNotFound, InsufficientData, SourceError) as exc:
        print(f"失敗：{exc}", file=sys.stderr)
        return 1
    paths = write_reports(result, settings.reports_dir)
    print(_summary_line(result))
    print("\nTop 5：")
    for i, p in enumerate(result.summary["top_posts"], 1):
        print(f"  {i}. {p['local_time']} like={p['likes']} reply={p['replies']} ER={p['engagement_rate']}  {p['text'][:40]!r}")
    print("\n觀察：")
    for o in result.summary["observations"][:3]:
        print(f"  - {o['title']}：{o['evidence']}")
    print("\n輸出：")
    for k, p in paths.items():
        print(f"  {k}: {p}")
    return 0


def cmd_compare(args, settings: Settings) -> int:
    table = []
    for acc in args.accounts:
        result = run_pipeline(normalize_username(acc), settings, preference=args.source, target=args.target, use_llm=False)
        write_reports(result, settings.reports_dir)
        ov = result.summary["overview"]
        table.append({"username": result.username, "source": result.data_source, **{k: ov[k] for k in (
            "post_count", "avg_likes", "avg_replies", "avg_reposts", "avg_engagement_rate", "engagement_basis")}})
    out = settings.reports_dir / "comparison.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(table, ensure_ascii=False, indent=2), encoding="utf-8")
    for row in table:
        print(row)
    print(f"\n輸出：{out}")
    return 0


def cmd_login(from_cookie: bool = False) -> int:
    from .sources.playwright_scraper import DEFAULT_STATE_PATH, interactive_login, save_state, state_from_cookies

    if from_cookie:
        import getpass

        print("請在已登入 Threads 的 Chrome 開啟 threads.com → 開發人員工具 → Application → Cookies → https://www.threads.com，")
        print("複製下列 cookie 的 Value 貼上（輸入時畫面不會顯示文字，貼上後直接按 Enter）。")
        values = {
            "sessionid": getpass.getpass("sessionid：", ),
            "ds_user_id": getpass.getpass("ds_user_id（沒有就直接按 Enter）："),
            "csrftoken": getpass.getpass("csrftoken（沒有就直接按 Enter）："),
        }
        state = state_from_cookies(values)
        save_state(state)
    else:
        state = interactive_login()
    print(f"\n已儲存登入 session（{len(state['cookies'])} 個 cookie）：{DEFAULT_STATE_PATH}")
    print("本機 Worker 會自動使用這個檔案。這個檔案等同登入憑證，請勿上傳或分享。")
    print("要讓雲端 Worker 也使用，請把以下指令的輸出存成 GitHub Secret「THREADS_STORAGE_STATE_B64」：")
    print(f"  base64 -i {DEFAULT_STATE_PATH} | pbcopy   # macOS：複製到剪貼簿")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="threads_analyzer")
    parser.add_argument("--log-level", default="INFO")
    sub = parser.add_subparsers(dest="cmd", required=True)

    a = sub.add_parser("analyze", help="analyse one account and write reports/")
    a.add_argument("account", help="username, @username, or profile URL")
    a.add_argument("--source", choices=["auto", "playwright", "api", "mock"], default="auto")
    a.add_argument("--target", type=int, default=30)
    a.add_argument("--force", action="store_true", help="ignore cache")
    a.add_argument("--no-llm", action="store_true")

    c = sub.add_parser("compare", help="analyse several accounts and write reports/comparison.json")
    c.add_argument("accounts", nargs="+")
    c.add_argument("--source", choices=["auto", "playwright", "api", "mock"], default="auto")
    c.add_argument("--target", type=int, default=30)

    lg = sub.add_parser("login", help="log in to Threads by hand in a visible browser and save the session")
    lg.add_argument("--cookie", action="store_true",
                    help="paste cookies from your own logged-in browser instead of opening a new one")

    w = sub.add_parser("worker", help="poll Supabase for queued jobs")
    w.add_argument("--once", action="store_true", help="process the queue once and exit")

    args = parser.parse_args(argv)
    setup_logging(args.log_level)
    settings = Settings()
    if args.cmd == "analyze":
        return cmd_analyze(args, settings)
    if args.cmd == "compare":
        return cmd_compare(args, settings)
    if args.cmd == "login":
        return cmd_login(args.cookie)
    from .worker import run_forever

    run_forever(settings, once=args.once)
    return 0


if __name__ == "__main__":
    sys.exit(main())
