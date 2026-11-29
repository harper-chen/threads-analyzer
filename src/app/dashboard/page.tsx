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
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  return (
    <>
      <header className="hero" style={{ marginBottom: 20 }}>
        <div className="eyebrow">Dashboard</div>
        <h1>我的分析任務</h1>
        <p style={{ margin: "8px 0 0", opacity: 0.85, fontSize: 14 }}>
          任務由雲端 Worker（GitHub Actions 排程）處理，建立後約 5–15 分鐘內開始，完成後點帳號名稱查看報告。頁面會自動更新。
        </p>
      </header>
      <JobForm />
      <div className="section-head" style={{ marginTop: 32 }}><h2>任務列表</h2></div>
      {error ? <p className="error">讀取任務失敗：{error.message}</p> : <JobList jobs={(data ?? []) as AnalysisJob[]} />}
    </>
  );
}
