"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Option {
  id: string;
  username: string;
  label?: string; // e.g. "@user（12/02）" to tell repeated analyses apart
}

/** Add or remove accounts without going back to the dashboard. */
export default function AccountPicker({ selected, options, colors }: { selected: Option[]; options: Option[]; colors: string[] }) {
  const router = useRouter();
  const [pick, setPick] = useState("");
  const ids = selected.map((s) => s.id);
  const go = (next: string[]) => router.push(`/compare?ids=${next.join(",")}`);
  const available = options.filter((o) => !ids.includes(o.id));

  return (
    <div className="card picker">
      <div className="chips">
        {selected.length < 2 && <span className="muted">從右邊選擇已完成的任務，加入 2 個以上即可開始比較 →</span>}
        {selected.map((s, i) => (
          <span key={s.id} className="chip account-chip">
            <span className="dot" style={{ background: colors[i] }} />
            <b>@{s.username}</b>
            <button
              type="button"
              className="chip-x"
              aria-label={`移除 @${s.username}`}
              disabled={selected.length <= 2}
              title={selected.length <= 2 ? "至少需要 2 個帳號" : "移除"}
              onClick={() => go(ids.filter((id) => id !== s.id))}
            >
              ✕
            </button>
          </span>
        ))}
      </div>
      <div className="row">
        <select value={pick} onChange={(e) => setPick(e.target.value)} disabled={selected.length >= 4 || !available.length} aria-label="加入帳號">
          <option value="">{selected.length >= 4 ? "最多比較 4 個帳號" : available.length ? "選擇要加入的帳號…" : "沒有其他已完成的任務"}</option>
          {available.map((o) => (
            <option key={o.id} value={o.id}>{o.label ?? `@${o.username}`}</option>
          ))}
        </select>
        <button type="button" className="secondary" disabled={!pick || selected.length >= 4} onClick={() => { go([...ids, pick]); setPick(""); }}>
          ＋ 加入比較
        </button>
      </div>
    </div>
  );
}
