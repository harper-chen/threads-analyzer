"use client";

import { useActionState } from "react";
import { createJob, type FormState } from "./actions";

export default function JobForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(createJob, {});
  return (
    <form action={action} className="card stack">
      <h3>建立分析任務</h3>
      <div className="row">
        <input name="account" type="text" required placeholder="@username 或 https://www.threads.com/@username" />
        <select name="source" defaultValue="auto" aria-label="資料來源">
          <option value="auto">自動（API → 公開頁 → mock）</option>
          <option value="playwright">公開頁（Playwright）</option>
          <option value="api">官方 API（限權杖本人帳號）</option>
          <option value="mock">Mock 測試資料</option>
        </select>
        <input name="target" type="number" min={30} max={200} defaultValue={30} aria-label="目標篇數" style={{ width: 90 }} />
        <label className="muted row">
          <input type="checkbox" name="force" /> 略過快取
        </label>
        <button type="submit" disabled={pending}>{pending ? "建立中…" : "🚀 開始分析"}</button>
      </div>
      {state.error && <p className="error">{state.error}</p>}
      {state.ok && <p className="muted">{state.ok}</p>}
    </form>
  );
}
