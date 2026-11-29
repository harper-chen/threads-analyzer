import Link from "next/link";
import { BarChart } from "@/components/charts";
import { fmtNum, fmtRate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { AnalysisResult, Summary } from "@/lib/types";

export const dynamic = "force-dynamic";

const PALETTE = ["#2563eb", "#f59e0b", "#10b981", "#ef4444"];

const METRICS: { label: string; fn: (s: Summary) => string }[] = [
  { label: "貼文數", fn: (s) => fmtNum(s.overview.post_count) },
  { label: "期間", fn: (s) => `${s.overview.date_from} ~ ${s.overview.date_to}` },
  { label: "平均 like", fn: (s) => fmtNum(s.overview.avg_likes) },
  { label: "中位數 like", fn: (s) => fmtNum(s.overview.median_likes) },
  { label: "平均 reply", fn: (s) => fmtNum(s.overview.avg_replies) },
  { label: "平均 repost", fn: (s) => fmtNum(s.overview.avg_reposts) },
  { label: "平均互動率", fn: (s) => fmtRate(s.overview.avg_engagement_rate, s.overview.engagement_basis) },
  { label: "互動率基準", fn: (s) => s.overview.engagement_basis },
  {
    label: "最佳貼文類型（≥3 篇）",
    fn: (s) => {
      const best = s.post_types
        .filter((t) => t.count >= 3)
        .sort((a, b) => (b.avg_engagement_rate ?? 0) - (a.avg_engagement_rate ?? 0))[0];
      return best ? best.label : "—";
    },
  },
];

export default async function Compare({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const { ids = "" } = await searchParams;
  const jobIds = ids.split(",").filter(Boolean).slice(0, 4);
  if (jobIds.length < 2) {
    return <p>請從 <Link href="/dashboard">任務列表</Link> 勾選 2–4 個已完成的任務。</p>;
  }

  const supabase = await createClient();
  const [{ data: jobs }, { data: results }] = await Promise.all([
    supabase.from("analysis_jobs").select("id,username,data_source").in("id", jobIds),
    supabase.from("analysis_results").select("job_id,summary").in("job_id", jobIds),
  ]);
  const rows = (results ?? []).map((r) => {
    const job = jobs?.find((j) => j.id === r.job_id);
    return { username: job?.username ?? "?", source: job?.data_source, summary: (r as AnalysisResult).summary };
  });
  if (rows.length < 2) return <p>找不到足夠的已完成任務。<Link href="/dashboard">回到任務列表</Link></p>;

  const bases = new Set(rows.map((r) => r.summary.overview.engagement_basis));
  const mixedBasis = bases.size > 1;
  const labels = rows.map((r) => `@${r.username}`);
  const metric = (k: "avg_likes" | "avg_replies" | "avg_reposts") => rows.map((r) => r.summary.overview[k]);

  return (
    <>
      <h1>多帳號比較</h1>
      {mixedBasis && (
        <div className="warn">這些帳號的互動率計算基準不同（{[...bases].join("、")}），互動率不可直接比較，請以 like / reply 等絕對數或中位數為主。</div>
      )}
      {rows.some((r) => r.summary.meta.is_mock) && <div className="warn">⚠️ 部分帳號使用 mock 測試資料。</div>}

      <table>
        <thead>
          <tr>
            <th>指標</th>
            {labels.map((l) => <th key={l}>{l}</th>)}
          </tr>
        </thead>
        <tbody>
          {METRICS.map(({ label, fn }) => (
            <tr key={label}>
              <td>{label}</td>
              {rows.map((r) => <td key={r.username}>{fn(r.summary)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>

      <h2>比較圖表</h2>
      <div className="grid2">
        <div className="card"><BarChart title="平均 like" labels={labels} values={metric("avg_likes")} colors={PALETTE} format={(v) => fmtNum(v)} /></div>
        <div className="card"><BarChart title="平均 reply" labels={labels} values={metric("avg_replies")} colors={PALETTE} format={(v) => fmtNum(v)} /></div>
      </div>
    </>
  );
}
