import Link from "next/link";
import AccountPicker from "./AccountPicker";
import { BarChart } from "@/components/charts";
import {
  ACCOUNT_COLORS, METRICS, baselineWarnings, bestType, buildConclusions, formatValue, hourLabel, hourProfile,
  spanDays, typeShares, winners, type CompareAccount,
} from "@/lib/compare";
import { SOURCE_LABEL, fmtNum } from "@/lib/format";
import { fitLevel, kolProfiles, parseKeywords, stabilityLevel } from "@/lib/marketing";
import { createClient } from "@/lib/supabase/server";
import type { AnalysisResult } from "@/lib/types";

export const dynamic = "force-dynamic";

const SECTIONS = [
  ["conclusions", "比較結論"],
  ["baseline", "比較基準"],
  ["metrics", "指標"],
  ["kol", "KOL 評估"],
  ["strategy", "內容策略"],
  ["top", "代表貼文"],
] as const;

const TYPE_COLORS: Record<string, string> = {
  text_only: "#1f5c4a",
  with_link: "#44607a",
  with_hashtag: "#c08a2e",
  with_mention: "#7fa89a",
  mixed: "#b5452f",
};

export default async function Compare({ searchParams }: { searchParams: Promise<{ ids?: string; brand?: string }> }) {
  const { ids = "", brand = "" } = await searchParams;
  const jobIds = [...new Set(ids.split(",").filter(Boolean))].slice(0, 4);

  const supabase = await createClient();
  // RLS: only the signed-in user's jobs are visible
  const [{ data: doneJobs }, { data: results }] = await Promise.all([
    supabase.from("analysis_jobs").select("id,username,data_source,finished_at").eq("status", "done").order("finished_at", { ascending: false }).limit(100),
    jobIds.length ? supabase.from("analysis_results").select("job_id,summary").in("job_id", jobIds) : Promise.resolve({ data: [] }),
  ]);

  const accounts: CompareAccount[] = jobIds.flatMap((id) => {
    const job = doneJobs?.find((j) => j.id === id);
    const res = (results ?? []).find((r) => r.job_id === id) as Pick<AnalysisResult, "job_id" | "summary"> | undefined;
    return job && res ? [{ jobId: id, username: job.username, source: job.data_source, summary: res.summary }] : [];
  });
  const options = (doneJobs ?? []).map((j) => ({
    id: j.id,
    username: j.username,
    label: j.finished_at
      ? `@${j.username}（${new Date(j.finished_at).toLocaleDateString("zh-TW", { timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit" })}）`
      : `@${j.username}`,
  }));
  const selected = accounts.map((a) => ({ id: a.jobId, username: a.username }));

  if (accounts.length < 2) {
    return (
      <>
        <header className="hero">
          <div className="eyebrow">Multi-account comparison</div>
          <h1>多帳號比較</h1>
          <p style={{ margin: "8px 0 0", opacity: 0.85, fontSize: 14 }}>選擇 2–4 個已完成的分析任務，並排比較成效與內容策略。</p>
        </header>
        <div style={{ marginTop: 16 }}>
          <StartPicker options={options} selected={selected} />
        </div>
      </>
    );
  }

  const colors = ACCOUNT_COLORS;
  const gridClass = accounts.length === 2 ? "grid2" : accounts.length === 3 ? "grid3" : "grid4";
  const labels = accounts.map((a) => `@${a.username}`);
  const conclusions = buildConclusions(accounts);
  const warnings = baselineWarnings(accounts);
  const hours = accounts.map((a) => hourProfile(a.summary));
  const maxHourCount = Math.max(1, ...hours.flatMap((h) => h.counts));
  const chartMetrics = METRICS.filter((m) => ["per1k", "median_likes", "reply_ratio", "per_week"].includes(m.key))
    .filter((m) => accounts.filter((a) => m.get(a.summary) !== null).length >= 2);
  const typeKeys = [...new Set(accounts.flatMap((a) => typeShares(a.summary).map((t) => t.key)))];
  // KOL evaluation needs the post texts (commercial-post share, brand keyword fit)
  const { data: postTexts } = await supabase.from("posts").select("job_id,text").in("job_id", accounts.map((a) => a.jobId));
  const textsByJob: Record<string, string[]> = {};
  for (const p of (postTexts ?? []) as { job_id: string; text: string | null }[]) {
    (textsByJob[p.job_id] ??= []).push(p.text ?? "");
  }
  const brandKeywords = parseKeywords(brand);
  const kols = kolProfiles(accounts, textsByJob, brandKeywords);
  const pctOrDash = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
  const kolRows: { label: string; hint?: string; cell: (k: (typeof kols)[number]) => string }[] = [
    { label: "粉絲數", cell: (k) => (k.followers ? fmtNum(k.followers) : "—") },
    { label: "每千粉絲互動數", hint: "排除帳號大小，看互動效率", cell: (k) => formatValue(k.per1k, "dec") },
    { label: "中位數 like", hint: "一般貼文的表現，不受爆文影響", cell: (k) => fmtNum(k.medianLikes) },
    { label: "中位數 reply", cell: (k) => fmtNum(k.medianReplies) },
    { label: "每 100 like 的回覆數", hint: "越高代表粉絲越願意討論", cell: (k) => formatValue(k.replyRatio, "dec") },
    { label: "每週發文數", cell: (k) => formatValue(k.perWeek, "dec") },
    { label: "表現穩定性", hint: "中位數 ÷ 平均 like；越低代表越依賴少數爆文", cell: (k) => (k.stability === null ? "—" : `${stabilityLevel(k.stability)}（${k.stability.toFixed(2)}）`) },
    { label: "疑似業配貼文比例", hint: "關鍵字初步判斷，需人工確認", cell: (k) => pctOrDash(k.commercial) },
    {
      label: "品牌主題契合度",
      hint: brandKeywords.length ? `提到「${brandKeywords.join("、")}」的貼文比例` : "在上方輸入品牌關鍵字即可計算",
      cell: (k) => (k.fit === null ? "—" : `${fitLevel(k.fit)}（${pctOrDash(k.fit)}）`),
    },
  ];
  const typeLabelOf = (k: string) => accounts.flatMap((a) => typeShares(a.summary)).find((t) => t.key === k)?.label ?? k;

  return (
    <>
      {/* ---------- hero ---------- */}
      <header className="hero">
        <div className="spread">
          <div>
            <div className="eyebrow">Multi-account comparison</div>
            <h1>多帳號比較</h1>
            <p style={{ margin: "8px 0 0", opacity: 0.85, fontSize: 14 }}>並排比較 {accounts.length} 個帳號的成效與內容策略</p>
          </div>
          <div className="row">
            <a className="btn" href={`/api/compare/export?ids=${accounts.map((a) => a.jobId).join(",")}`}>⬇ 匯出比較表 CSV</a>
            <Link className="btn ghost" href="/dashboard">回到任務列表</Link>
          </div>
        </div>
      </header>

      <div style={{ marginTop: 16 }}>
        <StartPicker options={options} selected={selected} />
      </div>

      <nav className="tabs" aria-label="比較章節">
        {SECTIONS.map(([anchor, label]) => <a key={anchor} href={`#${anchor}`}>{label}</a>)}
      </nav>

      {/* ---------- conclusions ---------- */}
      <section id="conclusions" className="section">
        <div className="section-head">
          <h2>比較結論</h2>
          <p className="muted">規則式自動產生；灰色卡片＝差異不明顯（&lt;10%），僅供參考</p>
        </div>
        <div className="grid2">
          {conclusions.map((c, i) => (
            <article key={c.id} className={`card insight ${c.strong ? "" : "weak"}`}>
              <div className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
                <span className="num">{i + 1}</span>
                <h3 style={{ margin: "3px 0 0" }}>{c.title}</h3>
              </div>
              <p><span className="tag obs">觀察</span>{c.evidence}</p>
              <details>
                <summary>推測原因與驗證方法</summary>
                <p style={{ marginTop: 8 }}><span className="tag guess">推測</span>{c.hypothesis}</p>
                <p style={{ marginTop: 6 }}><span className="tag verify">驗證</span>{c.verify}</p>
              </details>
            </article>
          ))}
        </div>
      </section>

      {/* ---------- baseline ---------- */}
      <section id="baseline" className="section">
        <div className="section-head">
          <h2>比較基準</h2>
          <p className="muted">先確認樣本可比，再看結論</p>
        </div>
        {warnings.length > 0 ? (
          <div className="callout" style={{ marginBottom: 14 }}>
            <span>⚠️</span>
            <div><b>比較前請留意</b><ul className="small">{warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>
          </div>
        ) : (
          <div className="callout info" style={{ marginBottom: 14 }}><span>✅</span><div>各帳號的篇數、期間與計算基準一致，可以直接比較。</div></div>
        )}
        <div className={gridClass}>
          {accounts.map((a, i) => {
            const ov = a.summary.overview;
            const c = a.summary.cleaning;
            return (
              <div key={a.jobId} className="card kpi" style={{ borderTop: `3px solid ${colors[i]}` }}>
                <span className="label"><span className="dot" style={{ background: colors[i] }} />@{a.username}</span>
                <span className="value">{ov.post_count} 篇</span>
                <span className="hint">
                  {c?.collected_count && c.collected_count > ov.post_count ? `共取得 ${c.collected_count} 篇，取最新 ${ov.post_count} 篇` : "全部取得的貼文"}
                </span>
                <ul className="mini-list">
                  <li>📅 {ov.date_from} ~ {ov.date_to}（{spanDays(a.summary)} 天）</li>
                  <li>👥 粉絲 {ov.follower_count ? fmtNum(ov.follower_count) : "—"}</li>
                  <li>🔎 {SOURCE_LABEL[a.source ?? "auto"] ?? a.source}</li>
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* ---------- metrics ---------- */}
      <section id="metrics" className="section">
        <div className="section-head">
          <h2>指標比較</h2>
          <p className="muted">👑＝該指標最佳（領先第二名 ≥10% 才標示）</p>
        </div>
        <div className="card table-card">
          <table className="compare-table">
            <thead>
              <tr>
                <th>指標</th>
                {accounts.map((a, i) => (
                  <th key={a.jobId} className="num"><span className="dot" style={{ background: colors[i] }} />@{a.username}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {METRICS.map((m) => {
                const values = accounts.map((a) => m.get(a.summary));
                const win = winners(values, m.better);
                return (
                  <tr key={m.key}>
                    <td>
                      {m.label}
                      {m.hint && <div className="muted small">{m.hint}</div>}
                    </td>
                    {values.map((v, i) => (
                      <td key={accounts[i].jobId} className={`num ${win.includes(i) ? "win" : ""}`}>
                        {win.includes(i) && <span aria-label="最佳">👑 </span>}
                        {formatValue(v, m.format)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="grid2" style={{ marginTop: 14 }}>
          {chartMetrics.map((m) => {
            const vals = accounts.map((a) => m.get(a.summary));
            return (
              <div key={m.key} className="card">
                <BarChart
                  title={m.label}
                  labels={labels}
                  values={vals.map((v) => v ?? 0)}
                  colors={colors}
                  highlightMax={false}
                  format={(v) => formatValue(v, m.format)}
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* ---------- KOL evaluation ---------- */}
      <section id="kol" className="section">
        <div className="section-head">
          <div>
            <div className="eyebrow-label">KOL evaluation</div>
            <h2>KOL 合作評估</h2>
          </div>
          <p className="muted">把比較的帳號當成 KOL 候選名單，從規模、效率、穩定性與契合度評估</p>
        </div>
        <form className="kol-form" method="get" action="/compare">
          <input type="hidden" name="ids" value={accounts.map((a) => a.jobId).join(",")} />
          <label htmlFor="brand"><b>品牌關鍵字</b></label>
          <input id="brand" type="text" name="brand" defaultValue={brand} placeholder="例如：牙齒, 美白, 口腔保健（用逗號分隔）" />
          <button className="btn" type="submit">計算主題契合度</button>
        </form>
        <div className="card table-card">
          <table className="compare-table">
            <thead>
              <tr>
                <th>評估面向</th>
                {accounts.map((a, i) => (
                  <th key={a.jobId} className="num"><span className="dot" style={{ background: colors[i] }} />@{a.username}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {kolRows.map((row) => (
                <tr key={row.label}>
                  <td>
                    {row.label}
                    {row.hint && <div className="muted small">{row.hint}</div>}
                  </td>
                  {kols.map((k) => <td key={k.jobId} className="num">{row.cell(k)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className={gridClass} style={{ marginTop: 14 }}>
          {kols.map((k, i) => (
            <article key={k.jobId} className="card" style={{ borderTop: `3px solid ${colors[i]}` }}>
              <b>@{k.username}</b>
              {k.tags.length > 0 && (
                <div className="chips" style={{ marginTop: 8 }}>
                  {k.tags.map((t) => <span key={t} className={`chip ${t === "依賴爆文" || t === "業配比例高" ? "down" : "up"}`}>{t}</span>)}
                </div>
              )}
              <p className="kol-verdict">{k.verdict}</p>
            </article>
          ))}
        </div>
        <details style={{ marginTop: 12 }}>
          <summary>評估限制與下一步</summary>
          <ul className="small muted">
            <li>主題契合度只代表內容常提到品牌相關主題，不代表粉絲族群就是品牌的目標客群。</li>
            <li>業配比例用關鍵字初步判斷，可能有誤判，正式評估前請人工確認。</li>
            <li>合作報價、導購成效（專屬折扣碼或 UTM）與過往合作紀錄需要公司內部資料，可作為 KOL 管理系統的下一步。</li>
          </ul>
        </details>
      </section>

      {/* ---------- strategy ---------- */}
      <section id="strategy" className="section">
        <div className="section-head">
          <h2>內容策略比較</h2>
          <p className="muted">貼文類型組成、發文時段與頻率</p>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>貼文類型組成</h3>
          <div className="legend">
            {typeKeys.map((k) => (
              <span key={k}><span className="dot" style={{ background: TYPE_COLORS[k] ?? "#94a3b8" }} />{typeLabelOf(k)}</span>
            ))}
          </div>
          <div className="stack-rows">
            {accounts.map((a, i) => {
              const shares = typeShares(a.summary);
              const best = bestType(a.summary);
              return (
                <div key={a.jobId} className="stack-row">
                  <span className="stack-name"><span className="dot" style={{ background: colors[i] }} />@{a.username}</span>
                  <div className="stack-bar" role="img" aria-label={`@${a.username} 貼文類型組成`}>
                    {shares.map((t) => (
                      <span
                        key={t.key}
                        style={{ width: `${t.share * 100}%`, background: TYPE_COLORS[t.key] ?? "#94a3b8" }}
                        title={`${t.label}：${t.count} 篇（${Math.round(t.share * 100)}%）`}
                      >
                        {t.share >= 0.12 ? `${Math.round(t.share * 100)}%` : ""}
                      </span>
                    ))}
                  </div>
                  <span className="muted small stack-best">{best ? `互動最高：${best.label}` : "各類型都不到 3 篇"}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card" style={{ marginTop: 14 }}>
          <h3 style={{ marginTop: 0 }}>發文時段（0–23 時，顏色越深發文越多；★＝平均 like 最高的時段）</h3>
          <div className="hour-grid">
            <span />
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="hour-head">{h % 3 === 0 ? h : ""}</span>
            ))}
            {accounts.map((a, i) => (
              <HourRow key={a.jobId} name={a.username} color={colors[i]} counts={hours[i].counts} best={hours[i].bestHour} max={maxHourCount} />
            ))}
          </div>
          <div className={gridClass} style={{ marginTop: 12 }}>
            {accounts.map((a, i) => (
              <div key={a.jobId} className="small">
                <b><span className="dot" style={{ background: colors[i] }} />@{a.username}</b>
                <div className="muted">最常發文 {hourLabel(hours[i].peakHour)}・互動最好 {hourLabel(hours[i].bestHour)}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- top posts ---------- */}
      <section id="top" className="section">
        <div className="section-head">
          <h2>各帳號代表貼文</h2>
          <p className="muted">互動最高的一篇</p>
        </div>
        <div className={gridClass}>
          {accounts.map((a, i) => {
            const p = a.summary.top_posts[0];
            return (
              <article key={a.jobId} className="card top-card" style={{ borderTop: `3px solid ${colors[i]}` }}>
                <div className="spread">
                  <b>@{a.username}</b>
                  <Link className="small" href={`/jobs/${a.jobId}`}>完整報告 →</Link>
                </div>
                {p ? (
                  <>
                    <p className="top-text">{p.text || "（無文字）"}</p>
                    <div className="chips">
                      <span className="chip">❤️ <b>{fmtNum(p.likes)}</b></span>
                      <span className="chip">💬 <b>{fmtNum(p.replies)}</b></span>
                      <span className="chip">🔁 <b>{fmtNum(p.reposts)}</b></span>
                    </div>
                    <div className="muted small" style={{ marginTop: 8 }}>
                      {p.local_time}{p.url && <> ・ <a href={p.url} target="_blank" rel="noreferrer">開啟原文</a></>}
                    </div>
                  </>
                ) : (
                  <p className="muted">沒有貼文資料</p>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}

function HourRow({ name, color, counts, best, max }: { name: string; color: string; counts: number[]; best: number | null; max: number }) {
  return (
    <>
      <span className="hour-name">@{name}</span>
      {counts.map((c, h) => (
        <span
          key={h}
          className="hour-cell"
          title={`${String(h).padStart(2, "0")}:00 發文 ${c} 篇${h === best ? "（平均 like 最高）" : ""}`}
          style={{ background: c ? color : "var(--line)", opacity: c ? 0.25 + 0.75 * (c / max) : 0.5 }}
        >
          {h === best ? "★" : ""}
        </span>
      ))}
    </>
  );
}

function StartPicker({ options, selected }: { options: { id: string; username: string; label: string }[]; selected: { id: string; username: string }[] }) {
  return <AccountPicker selected={selected} options={options} colors={ACCOUNT_COLORS} />;
}
