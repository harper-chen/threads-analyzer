import { NextResponse, type NextRequest } from "next/server";
import { comparisonTable, type CompareAccount } from "@/lib/compare";
import { toCsv } from "@/lib/csv";
import { createClient } from "@/lib/supabase/server";
import type { TimedPost } from "@/lib/timing";
import type { Summary } from "@/lib/types";

export async function GET(request: NextRequest) {
  const ids = [...new Set((request.nextUrl.searchParams.get("ids") ?? "").split(",").filter(Boolean))].slice(0, 4);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "請先登入" }, { status: 401 });
  if (ids.length < 2) return NextResponse.json({ error: "請選擇 2–4 個任務" }, { status: 400 });

  // RLS hides other users' jobs, so foreign ids simply drop out
  const [{ data: jobs }, { data: results }] = await Promise.all([
    supabase.from("analysis_jobs").select("id,username,data_source").in("id", ids),
    supabase.from("analysis_results").select("job_id,summary").in("job_id", ids),
  ]);
  const accounts: CompareAccount[] = ids.flatMap((id) => {
    const job = jobs?.find((j) => j.id === id);
    const res = results?.find((r) => r.job_id === id);
    return job && res ? [{ jobId: id, username: job.username, source: job.data_source, summary: res.summary as Summary }] : [];
  });
  if (accounts.length < 2) return NextResponse.json({ error: "找不到足夠的已完成任務" }, { status: 404 });

  // per-post numbers for the median-based "best posting time" row
  const { data: posts } = await supabase
    .from("posts")
    .select("job_id,published_at,likes,replies,reposts,quotes")
    .in("job_id", accounts.map((a) => a.jobId));
  for (const a of accounts) a.posts = ((posts ?? []) as (TimedPost & { job_id: string })[]).filter((p) => p.job_id === a.jobId);

  const { columns, rows } = comparisonTable(accounts);
  const name = `threads_compare_${accounts.map((a) => a.username).join("_")}_${new Date().toISOString().slice(0, 10)}`;
  return new NextResponse("﻿" + toCsv(rows, columns), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${encodeURIComponent(name)}.csv"`,
    },
  });
}
