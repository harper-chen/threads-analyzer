"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import type { AnalysisJob } from "@/lib/types";
import { SOURCE_LABEL, STATUS_LABEL, fmtTime } from "@/lib/format";
import { deleteJob, rerunJob } from "./actions";

export default function JobList({ jobs }: { jobs: AnalysisJob[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // poll while any job is still in flight
  const inFlight = jobs.some((j) => j.status === "queued" || j.status === "running");
  useEffect(() => {
    if (!inFlight) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [inFlight, router]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const run = (fn: () => Promise<{ error?: string; ok?: string }>) =>
    startTransition(async () => {
      const res = await fn();
      setMessage(res.error ?? res.ok ?? null);
      setConfirming(null);
      router.refresh();
    });

  if (!jobs.length) return <p className="muted">還沒有任務，從上方輸入帳號開始吧！</p>;

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "space-between", margin: "8px 0" }}>
        <span className="muted">☑️ 勾選 2–4 個已完成任務可並排比較</span>
        <button
          className="secondary"
          disabled={selected.length < 2 || selected.length > 4}
          onClick={() => router.push(`/compare?ids=${selected.join(",")}`)}
        >
          比較所選帳號（{selected.length}）
        </button>
      </div>
      {message && <p className="muted">{message}</p>}
      <div className="card table-card">
      <table>
        <thead>
          <tr>
            <th></th>
            <th>帳號</th>
            <th>狀態</th>
            <th>篇數（實際／目標）</th>
            <th>資料來源</th>
            <th>建立時間</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((j) => {
            const busy = j.status === "queued" || j.status === "running";
            return (
              <tr key={j.id}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`選取 @${j.username}`}
                    disabled={j.status !== "done"}
                    checked={selected.includes(j.id)}
                    onChange={() => toggle(j.id)}
                  />
                </td>
                <td>
                  {j.status === "done" ? <Link href={`/jobs/${j.id}`}>@{j.username}</Link> : `@${j.username}`}
                  {j.error_message && <div className="error">{j.error_message}</div>}
                </td>
                <td>
                  <span className={`badge ${j.status}`}>{STATUS_LABEL[j.status]}</span>
                  {j.attempts > 1 && <div className="muted">第 {j.attempts} 次</div>}
                </td>
                <td>
                  <PostCount job={j} />
                </td>
                <td>
                  {j.data_source ? SOURCE_LABEL[j.data_source] : SOURCE_LABEL[j.source_preference]}
                  {j.data_source === "mock" && <div className="muted">⚠️ 模擬資料</div>}
                </td>
                <td className="muted">{fmtTime(j.created_at)}</td>
                <td>
                  <div className="row">
                  <button className="secondary" disabled={busy || pending} onClick={() => run(() => rerunJob(j.id))}>
                    重跑
                  </button>
                  {confirming === j.id ? (
                    <>
                      <button className="danger" disabled={pending} onClick={() => run(() => deleteJob(j.id))}>
                        確認刪除
                      </button>
                      <button className="secondary" onClick={() => setConfirming(null)}>取消</button>
                    </>
                  ) : (
                    <button className="danger" disabled={pending} onClick={() => setConfirming(j.id)}>
                      刪除
                    </button>
                  )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function PostCount({ job }: { job: AnalysisJob }) {
  const actual = job.posts?.[0]?.count;
  if (job.status !== "done" || actual === undefined) {
    return <span className="muted">—／{job.target_posts}</span>;
  }
  const ratio = actual / job.target_posts;
  const tone = ratio >= 1 ? "good" : ratio >= 0.5 ? "mid" : "bad";
  return (
    <span className={`count ${tone}`} title={ratio >= 1 ? "已達目標篇數" : "未達目標篇數，分析信心較低"}>
      <strong>{actual}</strong>
      <span className="muted">／{job.target_posts}</span>
    </span>
  );
}
