import { NextResponse, type NextRequest } from "next/server";
import { toCsv } from "@/lib/csv";
import { createClient } from "@/lib/supabase/server";

const CSV_COLUMNS = [
  "post_id", "url", "published_at", "text", "views", "likes", "replies", "reposts", "quotes", "interactions",
  "engagement_rate", "char_count", "hashtag_count", "mention_count", "url_count", "post_type", "engagement_group",
  "is_outlier", "missing_fields",
];

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const format = request.nextUrl.searchParams.get("format") ?? "csv";
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "請先登入" }, { status: 401 });

  // queries run with the user's session, so RLS hides other users' jobs (-> 404)
  const { data: job } = await supabase.from("analysis_jobs").select("id,username,data_source").eq("id", id).maybeSingle();
  if (!job) return NextResponse.json({ error: "找不到此任務" }, { status: 404 });

  const { data: posts, error } = await supabase
    .from("posts")
    .select(CSV_COLUMNS.join(","))
    .eq("job_id", id)
    .order("published_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const base = `threads_${job.username}_${new Date().toISOString().slice(0, 10)}`;
  if (format === "json") {
    const { data: result } = await supabase.from("analysis_results").select("*").eq("job_id", id).maybeSingle();
    return new NextResponse(JSON.stringify({ job, result, posts }, null, 2), {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "content-disposition": `attachment; filename="${base}.json"`,
      },
    });
  }
  if (format !== "csv") return NextResponse.json({ error: "format 需為 csv 或 json" }, { status: 400 });

  // BOM so Excel opens Chinese text correctly
  const csv = "﻿" + toCsv((posts ?? []) as unknown as Record<string, unknown>[], CSV_COLUMNS);
  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${base}.csv"`,
    },
  });
}
