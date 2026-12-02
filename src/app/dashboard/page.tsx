import { createClient } from "@/lib/supabase/server";
import type { AnalysisJob } from "@/lib/types";
import JobForm from "./JobForm";
import JobList from "./JobList";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const supabase = await createClient();
  // RLS guarantees this only returns the signed-in user's jobs
  const { data, error } = await supabase
    .from("analysis_jobs")
    // posts(count) = how many posts were actually collected for each job
    .select("*, posts(count)")
    .order("created_at", { ascending: false })
    .limit(100);

  return (
    <>
      <header className="hero" style={{ marginBottom: 20 }}>
        <div className="eyebrow">Dashboard</div>
        <h1>我的分析任務</h1>
        <p style={{ margin: "8px 0 0", opacity: 0.85, fontSize: 14 }}>
          建立任務後會立即啟動 Worker，通常 1–4 分鐘內完成，頁面會自動更新。完成後點帳號名稱查看報告；勾選 2–4 個已完成任務可並排比較。
        </p>
      </header>
      <JobForm />
      <div className="section-head" style={{ marginTop: 32 }}><h2>任務列表</h2></div>
      {error ? <p className="error">讀取任務失敗：{error.message}</p> : <JobList jobs={(data ?? []) as AnalysisJob[]} />}
    </>
  );
}
