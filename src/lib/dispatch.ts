// Starts the GitHub Actions worker right away when a job is queued, instead of
// waiting for the cron schedule (GitHub can delay scheduled runs by hours on
// low-activity repos). Server-only: the token never reaches the browser.
//
// Env (Vercel → Settings → Environment Variables, NOT prefixed with NEXT_PUBLIC_):
//   GITHUB_DISPATCH_TOKEN  fine-grained token, this repo only, "Actions: Read and write"
//   GITHUB_REPO            optional, defaults to harper-chen/threads-analyzer
//   GITHUB_WORKFLOW        optional, defaults to worker.yml

export type DispatchResult = "triggered" | "skipped" | "failed";

export async function triggerWorker(): Promise<DispatchResult> {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) return "skipped"; // falls back to the cron schedule
  const repo = process.env.GITHUB_REPO ?? "harper-chen/threads-analyzer";
  const workflow = process.env.GITHUB_WORKFLOW ?? "worker.yml";
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ref: "main" }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 204) return "triggered";
    console.error("workflow dispatch failed", res.status, await res.text());
    return "failed";
  } catch (err) {
    console.error("workflow dispatch error", err);
    return "failed";
  }
}
