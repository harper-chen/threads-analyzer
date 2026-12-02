"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { normalizeUsername } from "@/lib/username";
import { triggerWorker } from "@/lib/dispatch";

export interface FormState {
  error?: string;
  ok?: string;
}

const SOURCES = new Set(["auto", "playwright", "api", "mock"]);

async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return { supabase, user };
}

export async function createJob(_prev: FormState, formData: FormData): Promise<FormState> {
  const { supabase, user } = await requireUser();
  const username = normalizeUsername(String(formData.get("account") ?? ""));
  if (!username) return { error: "請輸入有效的 Threads 帳號或網址，例如 @zuck 或 https://www.threads.com/@zuck" };

  const source = String(formData.get("source") ?? "auto");
  const target = Number(formData.get("target") ?? 55);
  if (!SOURCES.has(source)) return { error: "資料來源選項不正確" };
  if (!Number.isInteger(target) || target < 30 || target > 200) return { error: "目標篇數需介於 30–200" };

  const { error } = await supabase.from("analysis_jobs").insert({
    user_id: user.id,
    username,
    source_preference: source,
    target_posts: target,
    force_refresh: formData.get("force") === "on",
  });
  if (error) {
    if (error.code === "23505") return { error: `@${username} 已有排隊中或分析中的任務，請稍候。` };
    return { error: `建立任務失敗：${error.message}` };
  }
  revalidatePath("/dashboard");
  const dispatched = await triggerWorker();
  return {
    ok:
      dispatched === "triggered"
        ? `已建立 @${username} 的分析任務，約 1–4 分鐘後完成（頁面會自動更新）。`
        : `已建立 @${username} 的分析任務，將由排程 Worker 處理，可能需要較長時間。`,
  };
}

export async function rerunJob(jobId: string): Promise<FormState> {
  const { supabase } = await requireUser();
  const { data: job } = await supabase.from("analysis_jobs").select("id,status,username").eq("id", jobId).single();
  if (!job) return { error: "找不到此任務" };
  if (job.status === "queued" || job.status === "running") return { error: "任務仍在進行中，無法重跑" };

  // old posts/results are removed so a half-finished rerun never shows stale numbers
  await supabase.from("posts").delete().eq("job_id", jobId);
  await supabase.from("analysis_results").delete().eq("job_id", jobId);
  const { error } = await supabase
    .from("analysis_jobs")
    .update({ status: "queued", force_refresh: true })
    .eq("id", jobId);
  if (error) {
    if (error.code === "23505") return { error: `@${job.username} 已有其他進行中的任務` };
    return { error: `重跑失敗：${error.message}` };
  }
  revalidatePath("/dashboard");
  revalidatePath(`/jobs/${jobId}`);
  const dispatched = await triggerWorker();
  return { ok: dispatched === "triggered" ? "已重新排入佇列，約 1–4 分鐘後完成" : "已重新排入佇列，將由排程 Worker 處理" };
}

export async function deleteJob(jobId: string): Promise<FormState> {
  const { supabase } = await requireUser();
  const { error, count } = await supabase.from("analysis_jobs").delete({ count: "exact" }).eq("id", jobId);
  if (error) return { error: `刪除失敗：${error.message}` };
  if (!count) return { error: "找不到此任務" };
  revalidatePath("/dashboard");
  return { ok: "已刪除" };
}
