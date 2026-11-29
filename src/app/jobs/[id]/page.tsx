import Link from "next/link";
import { notFound } from "next/navigation";
import { BarChart, ScatterChart } from "@/components/charts";
import { SOURCE_LABEL, TYPE_LABEL, fmtNum, fmtRate, fmtTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { AnalysisJob, AnalysisResult, PostRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function JobReport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  // RLS: another user's job id simply returns no row -> 404
  const { data: job } = await supabase.from("analysis_jobs").select("*").eq("id", id).maybeSingle<AnalysisJob>();
  if (!job) notFound();

  if (job.status !== "done") {
    return (
      <div className="card">
        <h1>@{job.username}</h1>
        <p>目前狀態：{job.status === "failed" ? "失敗" : "處理中"}</p>
        {job.error_message && <p className="error">{job.error_message}</p>}
        <Link href="/dashboard">回到任務列表</Link>
      </div>
    );
  }

  const [{ data: result }, { data: posts }] = await Promise.all([
    supabase.from("analysis_results").select("*").eq("job_id", id).maybeSingle<AnalysisResult>(),
    supabase.from("posts").select("post_id,url,published_at,text,views,likes,replies,reposts,quotes,engagement_rate,char_count,post_type,is_outlier").eq("job_id", id),
  ]);
  if (!result) notFound();

  const s = result.summary;
  const ov = s.overview;
  const basis = ov.engagement_basis;
  const rate = (v: number | null | undefined) => fmtRate(v, basis);
  const rows = (posts ?? []) as PostRow[];
  const groups = s.groups.groups;

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h1>@{job.username} 分析報告</h1>
          <p className="muted">
            {ov.date_from} ~ {ov.date_to}（{s.timezone}）· 資料來源：{SOURCE_LABEL[job.data_source ?? "auto"]} · 完成於 {fmtTime(job.finished_at)}
          </p>
        </div>
        <div className="row">
          <a className="btn secondary" href={`/api/jobs/${id}/export?format=csv`}>匯出 CSV</a>
          <a className="btn secondary" href={`/api/jobs/${id}/export?format=json`}>匯出 JSON</a>
        </div>
      </div>

      {s.meta.is_mock && <div className="warn">⚠️ 本報告使用 <b>mock 測試資料</b>，數值為模擬，僅供展示分析流程。</div>}
      {job.warnings?.length > 0 && (
        <ul className="muted">{job.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
      )}

      <h2>總覽指標</h2>
      <div className="kpis">
        {[
          ["貼文數", fmtNum(ov.post_count)],
          ["平均 like", fmtNum(ov.avg_likes)],
          ["平均 reply", fmtNum(ov.avg_replies)],
          ["平均 repost", fmtNum(ov.avg_reposts)],
          ["平均互動率", rate(ov.avg_engagement_rate)],
          ["排除異常值", rate(ov.avg_engagement_rate_excl_outliers)],
          ["中位數 like", fmtNum(ov.median_likes)],
          ["平均曝光", ov.avg_views ? fmtNum(ov.avg_views) : "公開資料無"],
        ].map(([k, v]) => (
          <div className="card kpi" key={k}>
            <span className="muted">{k}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <p className="muted">互動率定義：{ov.engagement_definition}</p>

      <h2>Top 5 互動率貼文</h2>
      <table>
        <thead>
          <tr><th>#</th><th>時間</th><th>內容</th><th>like</th><th>reply</th><th>repost</th><th>互動率</th></tr>
        </thead>
        <tbody>
          {s.top_posts.map((p, i) => (
            <tr key={p.post_id}>
              <td>{i + 1}</td>
              <td className="muted">{p.local_time}</td>
              <td>
                {p.url ? <a href={p.url} target="_blank" rel="noreferrer">{p.text.slice(0, 60) || "（無文字）"}</a> : p.text.slice(0, 60)}
                {p.is_outlier && <span className="tag guess" style={{ marginLeft: 6 }}>異常值</span>}
              </td>
              <td>{fmtNum(p.likes)}</td>
              <td>{fmtNum(p.replies)}</td>
              <td>{fmtNum(p.reposts)}</td>
              <td>{rate(p.engagement_rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>圖表</h2>
      <div className="grid2">
        <div className="card">
          <BarChart
            title="星期別平均互動率"
            labels={s.time.by_weekday.map((b) => b.label)}
            values={s.time.by_weekday.map((b) => b.avg_engagement_rate ?? 0)}
            format={rate}
          />
        </div>
        <div className="card">
          <BarChart
            title="發文時段分布（篇數）"
            labels={s.time.by_hour.map((b) => b.label)}
            values={s.time.by_hour.map((b) => b.count)}
            format={(v) => String(Math.round(v))}
            highlightMax={false}
          />
        </div>
        <div className="card">
          <ScatterChart
            title="文字長度 vs 互動數（紅點＝異常值）"
            xLabel="字數"
            yLabel="like + reply + repost"
            points={rows.map((r) => ({
              x: r.char_count,
              y: r.likes + r.replies + r.reposts,
              outlier: r.is_outlier,
              label: `${r.char_count} 字 / ${r.likes + r.replies + r.reposts} 互動`,
            }))}
          />
          <p className="muted">Spearman 相關係數：{s.length.spearman_char_vs_interactions ?? "—"}</p>
        </div>
        <div className="card">
          <BarChart
            title="貼文類型平均互動率"
            labels={s.post_types.map((t) => `${TYPE_LABEL[String(t.key)]}(${t.count})`)}
            values={s.post_types.map((t) => t.avg_engagement_rate ?? 0)}
            format={rate}
          />
        </div>
      </div>

      <h2>常見關鍵字與 hashtag</h2>
      <div className="grid2">
        <table>
          <thead><tr><th>關鍵字</th><th>篇數</th><th>互動率倍數</th></tr></thead>
          <tbody>
            {s.keywords.slice(0, 10).map((k) => (
              <tr key={k.keyword}><td>{k.keyword}</td><td>{k.count}</td><td>{k.lift}×</td></tr>
            ))}
          </tbody>
        </table>
        <table>
          <thead><tr><th>Hashtag</th><th>篇數</th><th>平均互動率</th></tr></thead>
          <tbody>
            {s.hashtags.length ? s.hashtags.map((h) => (
              <tr key={h.tag}><td>{h.tag}</td><td>{h.count}</td><td>{rate(h.avg_engagement_rate)}</td></tr>
            )) : <tr><td colSpan={3} className="muted">沒有使用 hashtag</td></tr>}
          </tbody>
        </table>
      </div>

      <h2>內容策略觀察</h2>
      <ol>
        {s.observations.map((o) => (
          <li key={o.id} style={{ marginBottom: 12 }}>
            <strong>{o.title}</strong>
            <div><span className="tag">觀察</span>{o.evidence}</div>
            <div><span className="tag guess">推測</span>{o.hypothesis}</div>
            <div><span className="tag verify">驗證</span>{o.verify}</div>
          </li>
        ))}
      </ol>

      <h2>三群組 NLP 分析（依 like 與 reply）</h2>
      {s.groups.skipped || !groups ? (
        <p className="muted">{s.groups.reason}</p>
      ) : (
        <>
          <p className="muted">{s.groups.method}</p>
          <div className="grid3">
            {(["high", "mid", "low"] as const).map((g) => (
              <div className="card" key={g}>
                <h3>{groups[g].label}（{groups[g].size} 篇）</h3>
                <p className="muted">平均 like {groups[g].avg_likes}、reply {groups[g].avg_replies}</p>
                <p>{groups[g].explanation}</p>
                <p className="muted">TF-IDF 關鍵詞：{groups[g].keywords.map(([k]) => k).join("、") || "—"}</p>
                <ul className="muted">
                  {groups[g].representative_posts.map((p) => (
                    <li key={p.post_id}>like {p.likes}／reply {p.replies}｜{p.text.slice(0, 40)}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}

      <h2>策略建議（{result.recommendation_source === "llm" ? "LLM 產生" : "規則式產生"}）</h2>
      <table>
        <thead><tr><th>優先</th><th>建議</th><th>依據</th><th>驗證方法</th><th>時程</th></tr></thead>
        <tbody>
          {result.recommendations.map((r) => (
            <tr key={r.title}>
              <td><b>{r.priority}</b></td>
              <td>{r.title}</td>
              <td className="muted">{r.rationale}</td>
              <td className="muted">{r.verify}</td>
              <td>{r.timeline}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>資料品質與限制</h2>
      <p className="muted">
        原始 {s.cleaning.raw_count} 筆，移除重複 {s.cleaning.duplicates_removed} 筆、無時間 {s.cleaning.dropped_without_time} 筆，
        分析 {s.cleaning.final_count} 筆。缺值：{JSON.stringify(s.cleaning.missing_fields)}。
        異常值 {s.outliers.count} 篇（{s.outliers.method}）。所有發現皆為相關性，非因果。
      </p>
    </>
  );
}
