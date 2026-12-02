"""Local report output: Markdown + standalone HTML (inline SVG charts) + CSV + JSON."""
from __future__ import annotations

import csv
import html
import json
from pathlib import Path
from typing import Any

from .analysis import TYPE_LABELS
from .pipeline import PipelineResult

CSV_FIELDS = ["post_id", "url", "published_at", "local_time", "weekday_zh", "hour", "text", "views", "likes", "replies",
              "reposts", "quotes", "interactions", "weighted_interactions", "engagement_rate", "char_count",
              "hashtag_count", "mention_count", "url_count", "emoji_count", "has_question", "post_type",
              "engagement_group", "is_outlier", "missing_fields"]

INK, MUTED, ACCENT, GRID = "#0f1a17", "#6b7772", "#1f5c4a", "#e3e7e4"


# ---------------------------------------------------------------------------
# SVG charts
# ---------------------------------------------------------------------------
def svg_bar(labels: list[str], values: list[float], title: str, fmt=lambda v: f"{v:g}",
            width: int = 640, height: int = 260, highlight_max: bool = True) -> str:
    pad_l, pad_r, pad_t, pad_b = 48, 12, 36, 40
    plot_w, plot_h = width - pad_l - pad_r, height - pad_t - pad_b
    vmax = max(values) if values and max(values) > 0 else 1
    bw = plot_w / max(len(values), 1)
    best = values.index(max(values)) if values and highlight_max else -1
    parts = [f'<svg viewBox="0 0 {width} {height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{html.escape(title)}" '
             f'font-family="system-ui, -apple-system, \'Noto Sans TC\', sans-serif">',
             f'<text x="{pad_l}" y="20" font-size="14" font-weight="600" fill="{INK}">{html.escape(title)}</text>']
    for i in range(5):
        y = pad_t + plot_h - plot_h * i / 4
        parts.append(f'<line x1="{pad_l}" x2="{width - pad_r}" y1="{y:.1f}" y2="{y:.1f}" stroke="{GRID}"/>')
        parts.append(f'<text x="{pad_l - 6}" y="{y + 4:.1f}" font-size="10" text-anchor="end" fill="{MUTED}">{html.escape(fmt(vmax * i / 4))}</text>')
    for i, (lab, v) in enumerate(zip(labels, values)):
        h = plot_h * (v / vmax)
        x = pad_l + i * bw + bw * 0.15
        color = ACCENT if i == best else "#93c5fd"
        parts.append(f'<rect x="{x:.1f}" y="{pad_t + plot_h - h:.1f}" width="{bw * 0.7:.1f}" height="{h:.1f}" rx="2" fill="{color}">'
                     f'<title>{html.escape(lab)}: {html.escape(fmt(v))}</title></rect>')
        if len(labels) <= 12 or i % 2 == 0:
            parts.append(f'<text x="{x + bw * 0.35:.1f}" y="{height - pad_b + 16}" font-size="10" text-anchor="middle" fill="{MUTED}">{html.escape(lab)}</text>')
    parts.append("</svg>")
    return "".join(parts)


def svg_scatter(xs: list[float], ys: list[float], title: str, x_label: str, y_label: str,
                outlier: list[bool] | None = None, width: int = 640, height: int = 280) -> str:
    pad_l, pad_r, pad_t, pad_b = 56, 16, 36, 44
    plot_w, plot_h = width - pad_l - pad_r, height - pad_t - pad_b
    xmax, ymax = (max(xs) or 1), (max(ys) or 1)
    parts = [f'<svg viewBox="0 0 {width} {height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{html.escape(title)}" '
             f'font-family="system-ui, -apple-system, \'Noto Sans TC\', sans-serif">',
             f'<text x="{pad_l}" y="20" font-size="14" font-weight="600" fill="{INK}">{html.escape(title)}</text>',
             f'<line x1="{pad_l}" x2="{width - pad_r}" y1="{pad_t + plot_h}" y2="{pad_t + plot_h}" stroke="{GRID}"/>',
             f'<line x1="{pad_l}" x2="{pad_l}" y1="{pad_t}" y2="{pad_t + plot_h}" stroke="{GRID}"/>']
    for i in range(5):
        y = pad_t + plot_h - plot_h * i / 4
        x = pad_l + plot_w * i / 4
        parts.append(f'<text x="{pad_l - 6}" y="{y + 4:.1f}" font-size="10" text-anchor="end" fill="{MUTED}">{ymax * i / 4:.0f}</text>')
        parts.append(f'<text x="{x:.1f}" y="{pad_t + plot_h + 14}" font-size="10" text-anchor="middle" fill="{MUTED}">{xmax * i / 4:.0f}</text>')
    for i, (x, y) in enumerate(zip(xs, ys)):
        is_out = bool(outlier and outlier[i])
        parts.append(f'<circle cx="{pad_l + plot_w * x / xmax:.1f}" cy="{pad_t + plot_h - plot_h * y / ymax:.1f}" r="{5 if is_out else 4}" '
                     f'fill="{"#dc2626" if is_out else ACCENT}" fill-opacity="0.7"><title>{x:.0f} 字 / {y:.0f}</title></circle>')
    parts.append(f'<text x="{pad_l + plot_w / 2}" y="{height - 6}" font-size="11" text-anchor="middle" fill="{MUTED}">{html.escape(x_label)}</text>')
    parts.append(f'<text x="14" y="{pad_t + plot_h / 2}" font-size="11" text-anchor="middle" fill="{MUTED}" '
                 f'transform="rotate(-90 14 {pad_t + plot_h / 2})">{html.escape(y_label)}</text>')
    parts.append("</svg>")
    return "".join(parts)


def _er_fmt(basis: str):
    return (lambda v: f"{v:.2f}") if basis == "median" else (lambda v: f"{v * 100:.2f}%")


def build_charts(result: PipelineResult) -> dict[str, str]:
    s = result.summary
    basis = s["overview"]["engagement_basis"]
    fmt = _er_fmt(basis)
    wk = s["time"]["by_weekday"]
    hr = s["time"]["by_hour"]
    types = s["post_types"]
    return {
        "weekday_er": svg_bar([b["label"] for b in wk], [b["avg_engagement_rate"] or 0 for b in wk], "星期別平均互動率", fmt),
        "hour_count": svg_bar([b["label"] for b in hr], [b["count"] for b in hr], "發文時段分布（篇數，當地時間）", lambda v: f"{v:.0f}", highlight_max=False),
        "length_scatter": svg_scatter([r["char_count"] for r in result.rows], [r["weighted_interactions"] for r in result.rows],
                                      "文字長度 vs 加權互動（紅點＝異常值）", "字數", "加權互動", [r["is_outlier"] for r in result.rows]),
        "type_er": svg_bar([TYPE_LABELS[t["key"]] for t in types], [t["avg_engagement_rate"] or 0 for t in types], "貼文類型平均互動率", fmt),
    }


# ---------------------------------------------------------------------------
# Markdown
# ---------------------------------------------------------------------------
def _md_escape(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ")


def render_markdown(result: PipelineResult, chart_files: dict[str, str]) -> str:
    s = result.summary
    ov = s["overview"]
    fmt = _er_fmt(ov["engagement_basis"])
    lines = [f"# @{result.username} Threads 貼文分析報告", ""]
    if s["meta"]["is_mock"]:
        lines += ["> ⚠️ **本報告使用 mock 測試資料**，數值為模擬，僅供展示分析流程。", ""]
    for w in result.warnings:
        lines.append(f"> - {w}")
    lines += ["", "## 總覽指標", "",
              "| 指標 | 數值 |", "|---|---|",
              f"| 資料來源 | {result.data_source} |",
              f"| 貼文數 | {ov['post_count']}（{ov['date_from']} ~ {ov['date_to']}，{s['timezone']}） |",
              f"| 粉絲數 | {ov['follower_count'] or '未取得'} |",
              f"| 平均 like / reply / repost / quote | {ov['avg_likes']} / {ov['avg_replies']} / {ov['avg_reposts']} / {ov['avg_quotes']} |",
              f"| 中位數 like / reply | {ov['median_likes']} / {ov['median_replies']} |",
              f"| 平均曝光 | {ov['avg_views'] or '公開資料無'} |",
              f"| 平均互動率（排除異常值） | {fmt(ov['avg_engagement_rate'])}（{fmt(ov['avg_engagement_rate_excl_outliers'])}） |",
              "", f"**互動率定義**：{ov['engagement_definition']}", "",
              "## Top 5 互動率貼文", "", "| # | 時間 | 內容 | like | reply | repost | 互動率 |", "|---|---|---|---|---|---|---|"]
    for i, p in enumerate(s["top_posts"], 1):
        text = _md_escape(p["text"][:50] or "（無文字）")
        link = f"[{text}]({p['url']})" if p["url"] else text
        lines.append(f"| {i} | {p['local_time']} | {link} | {p['likes']} | {p['replies']} | {p['reposts']} | {fmt(p['engagement_rate'])} |")

    lines += ["", "## 內容主題與媒體類型", ""]
    for title, items in _mix_sections(s):
        lines += [f"**{title}**", "", "| 類別 | 篇數 | 每篇互動中位數 |", "|---|---|---|"]
        lines += [f"| {label} | {count} | {med} |" for label, count, med in items]
        lines.append("")
    if (s.get("topics") or {}).get("summary"):
        lines.append(f"> {s['topics']['summary']}")

    lines += ["", "## 圖表", ""]
    for key, path in chart_files.items():
        lines.append(f"![{key}]({path})")
    lines += ["", "## 內容策略觀察", ""]
    for i, o in enumerate(s["observations"], 1):
        lines += [f"### {i}. {o['title']}", f"- **觀察（數據）**：{o['evidence']}", f"- **推測**：{o['hypothesis']}",
                  f"- **驗證方法**：{o['verify']}", ""]

    g = s["groups"]
    lines += ["## 三群組 NLP 分析", ""]
    if g.get("skipped"):
        lines.append(g["reason"])
    else:
        lines += [f"**方法**：{g['method']}", ""]
        for key, grp in g["groups"].items():
            kws = "、".join(k for k, _ in grp["keywords"]) or "—"
            lines += [f"### {grp['label']}（{grp['size']} 篇，平均 like {grp['avg_likes']}、reply {grp['avg_replies']}）",
                      f"- {grp['explanation']}", f"- TF-IDF 關鍵詞：{kws}", "- 代表貼文："]
            for p in grp["representative_posts"]:
                lines.append(f"  - {p['local_time']}｜like {p['likes']}／reply {p['replies']}｜{_md_escape(p['text'][:60])}")
            lines.append("")

    lines += [f"## 策略建議（{'LLM 產生' if result.recommendation_source == 'llm' else '規則式產生'}）", "",
              "| 優先 | 建議 | 依據 | 驗證方法 | 時程 |", "|---|---|---|---|---|"]
    for r in result.recommendations:
        lines.append(f"| {r['priority']} | {_md_escape(r['title'])} | {_md_escape(r['rationale'])} | {_md_escape(r['verify'])} | {r['timeline']} |")

    c = s["cleaning"]
    lines += ["", "## 資料品質與限制", "",
              f"- 原始 {c['raw_count']} 筆 → 移除重複 {c['duplicates_removed']} 筆、無時間 {c['dropped_without_time']} 筆 → 分析 {c['final_count']} 筆",
              f"- 缺值欄位：{json.dumps(c['missing_fields'], ensure_ascii=False)}（計數缺值補 0；曝光缺值不補）",
              f"- 異常值：{s['outliers']['method']}，共 {s['outliers']['count']} 篇；平均值會受影響，請一併參考中位數",
              "- 所有發現皆為相關性，非因果；樣本小時差異可能來自隨機波動，建議以驗證方法實測", ""]
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# HTML
# ---------------------------------------------------------------------------
def render_html(result: PipelineResult, charts: dict[str, str], markdown: str) -> str:
    s = result.summary
    ov = s["overview"]
    fmt = _er_fmt(ov["engagement_basis"])
    esc = html.escape
    kpis = [("貼文數", ov["post_count"]), ("平均 like", ov["avg_likes"]), ("平均 reply", ov["avg_replies"]),
            ("平均 repost", ov["avg_reposts"]), ("平均互動率", fmt(ov["avg_engagement_rate"])), ("資料來源", result.data_source)]
    def link(p: dict) -> str:
        label = esc(p["text"][:60] or "（無文字）")
        return f'<a href="{esc(p["url"])}">{label}</a>' if p["url"] else label

    rows_html = "".join(
        f"<tr><td>{i}</td><td>{esc(p['local_time'])}</td><td>{link(p)}</td><td>{p['likes']}</td><td>{p['replies']}</td>"
        f"<td>{p['reposts']}</td><td>{fmt(p['engagement_rate'])}</td></tr>"
        for i, p in enumerate(s["top_posts"], 1))
    obs_html = "".join(
        f"<li><strong>{esc(o['title'])}</strong><br><span class=tag>觀察</span>{esc(o['evidence'])}<br>"
        f"<span class='tag guess'>推測</span>{esc(o['hypothesis'])}<br><span class='tag verify'>驗證</span>{esc(o['verify'])}</li>"
        for o in s["observations"])
    rec_html = "".join(
        f"<tr><td><b>{esc(r['priority'])}</b></td><td>{esc(r['title'])}</td><td>{esc(r['rationale'])}</td>"
        f"<td>{esc(r['verify'])}</td><td>{esc(r['timeline'])}</td></tr>" for r in result.recommendations)
    grp_html = ""
    if not s["groups"].get("skipped"):
        for grp in s["groups"]["groups"].values():
            reps = "".join(f"<li>{esc(p['local_time'])}｜like {p['likes']}／reply {p['replies']}｜{esc(p['text'][:60])}</li>"
                           for p in grp["representative_posts"])
            kws = "、".join(k for k, _ in grp["keywords"]) or "—"
            grp_html += (f"<div class=card><h3>{esc(grp['label'])}（{grp['size']} 篇）</h3><p>{esc(grp['explanation'])}</p>"
                         f"<p class=muted>TF-IDF 關鍵詞：{esc(kws)}</p><ul>{reps}</ul></div>")
    else:
        grp_html = f"<p>{esc(s['groups']['reason'])}</p>"
    mix_html = "".join(
        f"<div class=card><h3>{esc(title)}</h3><table><tr><th>類別</th><th>篇數</th><th>每篇互動中位數</th></tr>"
        + "".join(f"<tr><td>{esc(str(lb))}</td><td>{c}</td><td>{esc(str(m))}</td></tr>" for lb, c, m in items)
        + "</table>" + (f"<p class=muted>{esc(s['topics']['summary'])}</p>" if title.startswith("內容主題") else "") + "</div>"
        for title, items in _mix_sections(s))
    banner = ('<div class=warn>⚠️ 本報告使用 <b>mock 測試資料</b>，數值為模擬，僅供展示分析流程。</div>' if s["meta"]["is_mock"] else "")
    warn_html = "".join(f"<li>{esc(w)}</li>" for w in result.warnings if not (s["meta"]["is_mock"] and w.startswith("使用 mock")))
    return f"""<!DOCTYPE html>
<html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>@{esc(result.username)} Threads 分析報告</title>
<style>
body{{font-family:system-ui,-apple-system,"Noto Sans TC",sans-serif;color:{INK};max-width:1040px;margin:0 auto;padding:32px 20px;background:#f9fafb;line-height:1.6}}
h1{{font-size:26px;margin:0 0 4px}} h2{{font-size:19px;margin:36px 0 12px;border-bottom:1px solid {GRID};padding-bottom:6px}}
.muted{{color:{MUTED};font-size:13px}} .warn{{background:#fef3c7;border:1px solid #fcd34d;padding:10px 14px;border-radius:8px;margin:12px 0}}
.kpis{{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px}}
.kpi{{background:#fff;border:1px solid {GRID};border-radius:10px;padding:12px 14px}} .kpi b{{display:block;font-size:22px}}
.grid2{{display:grid;grid-template-columns:repeat(auto-fit,minmax(460px,1fr));gap:16px}}
.card{{background:#fff;border:1px solid {GRID};border-radius:10px;padding:14px 16px}}
table{{width:100%;border-collapse:collapse;background:#fff;font-size:14px}} th,td{{border-bottom:1px solid {GRID};padding:8px;text-align:left;vertical-align:top}}
th{{background:#f3f4f6}} a{{color:{ACCENT}}} li{{margin-bottom:10px}}
.tag{{display:inline-block;font-size:11px;padding:1px 6px;border-radius:4px;background:#dbeafe;color:#1e40af;margin-right:6px}}
.tag.guess{{background:#fce7f3;color:#9d174d}} .tag.verify{{background:#dcfce7;color:#166534}}
</style></head><body>
<h1>@{esc(result.username)} Threads 貼文分析報告</h1>
<p class=muted>{esc(ov['date_from'])} ~ {esc(ov['date_to'])}（{esc(s['timezone'])}）· 互動率定義：{esc(ov['engagement_definition'])}</p>
{banner}<ul class=muted>{warn_html}</ul>
<h2>總覽指標</h2><div class=kpis>{''.join(f'<div class=kpi><span class=muted>{esc(str(k))}</span><b>{esc(str(v))}</b></div>' for k, v in kpis)}</div>
<h2>Top 5 互動率貼文</h2><table><tr><th>#</th><th>時間</th><th>內容</th><th>like</th><th>reply</th><th>repost</th><th>互動率</th></tr>{rows_html}</table>
<h2>內容主題與媒體類型</h2><div class=grid2>{mix_html}</div>
<h2>圖表</h2><div class=grid2>{''.join(f'<div class=card>{svg}</div>' for svg in charts.values())}</div>
<h2>內容策略觀察</h2><ol>{obs_html}</ol>
<h2>三群組 NLP 分析</h2><p class=muted>{esc(s['groups'].get('method', ''))}</p><div class=grid2>{grp_html}</div>
<h2>策略建議（{'LLM 產生' if result.recommendation_source == 'llm' else '規則式產生'}）</h2>
<table><tr><th>優先</th><th>建議</th><th>依據</th><th>驗證方法</th><th>時程</th></tr>{rec_html}</table>
<h2>資料品質與限制</h2><p class=muted>原始 {s['cleaning']['raw_count']} 筆，移除重複 {s['cleaning']['duplicates_removed']} 筆，
缺值 {esc(json.dumps(s['cleaning']['missing_fields'], ensure_ascii=False))}；異常值 {s['outliers']['count']} 篇（{esc(s['outliers']['method'])}）。
所有發現為相關性，非因果。</p>
</body></html>"""


def export_rows_csv(rows: list[dict[str, Any]], path: Path) -> None:
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=CSV_FIELDS, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({**r, "missing_fields": ";".join(r.get("missing_fields", []))})


def write_reports(result: PipelineResult, out_dir: Path) -> dict[str, Path]:
    out = Path(out_dir) / result.username
    out.mkdir(parents=True, exist_ok=True)
    charts = build_charts(result)
    chart_files = {}
    for name, svg in charts.items():
        (out / f"{name}.svg").write_text(svg, encoding="utf-8")
        chart_files[name] = f"{name}.svg"
    md = render_markdown(result, chart_files)
    paths = {
        "markdown": out / "report.md",
        "html": out / "report.html",
        "csv": out / "posts.csv",
        "json": out / "report.json",
    }
    paths["markdown"].write_text(md, encoding="utf-8")
    paths["html"].write_text(render_html(result, charts, md), encoding="utf-8")
    export_rows_csv(result.rows, paths["csv"])
    paths["json"].write_text(json.dumps({
        "username": result.username, "data_source": result.data_source, "summary": result.summary,
        "recommendations": result.recommendations, "recommendation_source": result.recommendation_source,
        "posts": result.rows,
    }, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return paths


def _mix_sections(s: dict[str, Any]) -> list[tuple[str, list[tuple[str, int, Any]]]]:
    out = []
    topics = (s.get("topics") or {}).get("topics") or []
    if topics:
        src = "LLM 分類" if s["topics"].get("source") == "llm" else "關鍵字規則分類"
        out.append((f"內容主題（{src}）", [(t["label"], t["count"], t["median_interactions"]) for t in topics]))
    media = s.get("media_types") or []
    if media:
        out.append(("媒體類型", [(m["label"], m["count"], m.get("median_interactions")) for m in media]))
    return out
