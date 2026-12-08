import Link from "next/link";
import { notFound } from "next/navigation";
import { BarChart, MatrixChart, ScatterChart } from "@/components/charts";
import { QUADRANT_LABEL, breakdownFor, contentMatrix, topicsUnreliable } from "@/lib/marketing";
import { postsPerWeek } from "@/lib/compare";
import { bandTakeaway, bestBand, interactions, median, timeBands, weekdayMedians } from "@/lib/timing";
import { SOURCE_LABEL, TYPE_LABEL, fmtNum, fmtRate, fmtTime, plainText } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { AnalysisJob, AnalysisResult, PostRow } from "@/lib/types";

export const dynamic = "force-dynamic";

const ER_DEFINITION: Record<string, string> = {
  views: "互動率＝（按讚＋2×留言＋3×轉發＋3×引用）÷ 曝光數",
  followers: "互動率＝（按讚＋2×留言＋3×轉發＋3×引用）÷ 粉絲數（公開資料沒有曝光數）",
  median: "相對互動指數＝每篇加權互動 ÷ 帳號一般水準（1.0＝一般）",
};

const BAND_HYPOTHESIS: Record<string, string> = {
  清晨: "可能是夜貓族或海外受眾較活躍的時段（推測，需驗證）。",
  早上: "可能與通勤或上班前滑手機的習慣有關（推測，需驗證）。",
  下午: "可能與午休或下午休息時間滑手機有關（推測，需驗證）。",
  晚上: "可能與受眾下班後滑手機的習慣有關（推測，需驗證）。",
};

const BASIS_HINT: Record<string, string> = {
  views: "以曝光數計算",
  followers: "以粉絲數計算",
  median: "1.0 = 帳號一般水準",
};

const SECTIONS = [
  ["overview", "總覽"],
  ["recs", "策略建議"],
  ["top", "Top 貼文"],
  ["breakdown", "爆文拆解"],
  ["content", "內容主題"],
  ["matrix", "內容投資矩陣"],
  ["charts", "圖表"],
  ["insights", "策略觀察"],
] as const;

export default async function JobReport({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  // RLS: another user's job id simply returns no row -> 404
  const { data: job } = await supabase.from("analysis_jobs").select("*").eq("id", id).maybeSingle<AnalysisJob>();
  if (!job) notFound();

  if (job.status !== "done") {
    return (
      <div className="card" style={{ maxWidth: 560, margin: "40px auto", textAlign: "center" }}>
        <h1>@{job.username}</h1>
        <p className="muted">目前狀態：{job.status === "failed" ? "失敗" : "處理中，請稍候"}</p>
        {job.error_message && <p className="error">{job.error_message}</p>}
        <Link className="btn secondary" href="/dashboard">回到任務列表</Link>
      </div>
    );
  }

  const [{ data: result }, { data: posts }] = await Promise.all([
    supabase.from("analysis_results").select("*").eq("job_id", id).maybeSingle<AnalysisResult>(),
    supabase
      .from("posts")
      .select("post_id,url,published_at,text,views,likes,replies,reposts,quotes,engagement_rate,char_count,post_type,is_outlier")
      .eq("job_id", id),
  ]);
  if (!result) notFound();

  const s = result.summary;
  const ov = s.overview;
  const rate = (v: number | null | undefined) => fmtRate(v, ov.engagement_basis);
  const rows = (posts ?? []) as PostRow[];
  const warnings = (job.warnings ?? []).filter((w) => !(s.meta.is_mock && w.startsWith("使用 mock")));
  const isLLM = result.recommendation_source === "llm";
  const weakTopics = topicsUnreliable(s.topics);
  const otherPct = Math.round((s.topics?.topics ?? []).filter((t) => t.label === "其他").reduce((n, t) => n + t.share, 0) * 100);
  const matrix = weakTopics ? null : contentMatrix(s.topics?.topics);
  const breakdownPosts = (s.top_posts ?? []).slice(0, 3);
  const tz = s.timezone || "Asia/Taipei";
  const bands = timeBands(rows, tz);
  const weekdays = weekdayMedians(rows, tz);
  const typeMedians = Object.keys(TYPE_LABEL)
    .map((key) => {
      const vals = rows.filter((r) => r.post_type === key).map((r) => interactions(r));
      return { label: TYPE_LABEL[key], count: vals.length, median: median(vals) };
    })
    .filter((t) => t.count > 0);
  // Older reports picked the "best time" by mean engagement, which one viral post can hijack.
  // Re-derive it from the posts (median, ≥3 posts) so every section of the page agrees.
  const best = bestBand(bands);
  // post-type comparison by median (older reports used means, which one viral post can flip)
  const typeEligible = typeMedians.filter((t) => t.count >= 3 && t.median !== null);
  const overallMedian = median(rows.map((r) => interactions(r))) || 0;
  const typeObs = (() => {
    if (typeEligible.length < 2 || !overallMedian) return null;
    const sorted = [...typeEligible].sort((a, b) => (b.median ?? 0) - (a.median ?? 0));
    const hi = sorted[0], lo = sorted[sorted.length - 1];
    const pct = (v: number | null) => `${Math.round(((v ?? 0) / overallMedian - 1) * 100) >= 0 ? "+" : ""}${Math.round(((v ?? 0) / overallMedian - 1) * 100)}%`;
    const strong = (hi.median ?? 0) >= (lo.median ?? 0) * 1.2;
    return {
      title: strong ? `「${hi.label}」貼文互動最好，「${lo.label}」最差` : "各貼文類型的互動差異不大",
      evidence: `每篇互動中位數：${hi.label} ${hi.count} 篇（${pct(hi.median)}），${lo.label} ${lo.count} 篇（${pct(lo.median)}）；只比較 ≥3 篇的類型。`,
      strong,
      hypothesis: lo.label === "含連結" ? "外部連結可能把讀者帶離 Threads，或被演算法降低觸及（推測）。" : "類型差異可能與主題混在一起，需控制主題再比較（推測）。",
      verify: lo.label === "含連結" ? "連結改放第一則留言，正文不放連結，比較 2 週互動中位數。" : "固定主題，只改變貼文類型做 A/B 比較。",
    };
  })();
  const mostBand = [...bands].sort((a, b) => b.count - a.count)[0];
  // questions and length, re-derived with medians (older reports used means, which one giveaway post can flip)
  const qYes = rows.filter((r) => /[?？]/.test(r.text ?? "")).map((r) => r.replies);
  const qNo = rows.filter((r) => !/[?？]/.test(r.text ?? "")).map((r) => r.replies);
  const qObs = qYes.length >= 3 && qNo.length >= 3 ? (() => {
    const a = median(qYes) ?? 0, b = median(qNo) ?? 0;
    const strong = b > 0 ? a / b >= 1.1 && a - b >= 2 : a >= 2;
    return {
      strong,
      title: strong ? "帶問句的貼文留言數較多" : a < b * 0.9 ? "帶問句沒有帶來更多留言" : "帶不帶問句，留言數差不多",
      evidence: `每篇留言中位數：含問句 ${qYes.length} 篇 ${fmtNum(a)} 則，未含問句 ${qNo.length} 篇 ${fmtNum(b)} 則。`,
    };
  })() : null;
  const LEN = [[0, 30, "≤30 字"], [31, 80, "31–80 字"], [81, 150, "81–150 字"], [151, 1e9, ">150 字"]] as const;
  const lenStats = LEN.map(([lo, hi, label]) => {
    const vals = rows.filter((r) => r.char_count >= lo && r.char_count <= hi).map((r) => interactions(r));
    return { label, n: vals.length, med: median(vals) };
  }).filter((b) => b.n >= 3 && b.med !== null);
  const lenObs = lenStats.length >= 2 && overallMedian ? (() => {
    const best = [...lenStats].sort((a, b) => (b.med ?? 0) - (a.med ?? 0))[0];
    const lift = (best.med ?? 0) / overallMedian;
    const strong = lift >= 1.1;
    return {
      strong,
      label: best.label,
      title: strong ? `${best.label}的貼文表現最好` : "篇幅長短對互動影響不大",
      evidence: `${best.label} 共 ${best.n} 篇，每篇互動中位數 ${fmtNum(Math.round(best.med ?? 0))}，是帳號一般水準的 ${lift.toFixed(2)}×；${corrLabel(s.length.spearman_char_vs_interactions)}。`,
    };
  })() : null;
  const observations = s.observations
    .filter((o) => o.id !== "keywords" && (o.id !== "post_type" || typeObs !== null) && !(o.id === "topics" && weakTopics))
    .map((o) => (o.id === "post_type" && typeObs ? { ...o, ...typeObs } : o))
    .map((o) => (o.id === "questions" && qObs ? { ...o, ...qObs } : o.id === "length" && lenObs ? { ...o, ...lenObs } : o))
    .map((o) => ({ ...o, title: plainText(o.title), evidence: plainText(o.evidence), hypothesis: plainText(o.hypothesis), verify: plainText(o.verify) }))
    .map((o) =>
      o.id === "time_band"
        ? best
          ? {
              ...o, strong: true, title: `${best.label} 發文的互動表現最好`, evidence: bandTakeaway(bands),
              hypothesis: BAND_HYPOTHESIS[best.label.split(" ")[0]] ?? "可能與受眾的上網時段有關（推測，需驗證）。",
              verify: mostBand && mostBand.label !== best.label
                ? `接下來 2 週，同類型內容各在 ${best.label} 與 ${mostBand.label} 發 4 篇，比較每篇互動中位數。`
                : `接下來 2 週，把同類型內容分別排在 ${best.label} 與其他時段各 4 篇，比較每篇互動中位數。`,
            }
          : {
              ...o, strong: false, title: "各時段互動差異不大（<10%），時段不是主要因素", evidence: bandTakeaway(bands),
              hypothesis: "受眾在各時段的反應相近，題材與內容形式對互動的影響可能更大（推測）。",
              verify: "維持目前的發文排程，先把資源放在題材與形式的測試；累積更多貼文後再重新比較時段。",
            }
        : o,
    );
  const recommendations = result.recommendations.map((r) => ({ ...r, title: plainText(r.title), rationale: plainText(r.rationale), verify: plainText(r.verify) })).flatMap((r) => {
    // rule-based advice is rebuilt from the same median-based observations shown on this page
    if (result.recommendation_source !== "llm" && r.title.startsWith("把主要內容集中在")) {
      return best ? [{ ...r, title: `把主要內容集中在 ${best.label} 發布`, rationale: bandTakeaway(bands) }] : [];
    }
    if (result.recommendation_source !== "llm" && r.title.startsWith("每篇結尾加一個")) {
      return qObs && !qObs.strong ? [] : qObs ? [{ ...r, rationale: qObs.evidence }] : [r];
    }
    if (result.recommendation_source !== "llm" && /^以 .+ 作為預設篇幅$/.test(r.title)) {
      return lenObs && !lenObs.strong ? [] : lenObs ? [{ ...r, title: `以 ${lenObs.label} 作為預設篇幅`, rationale: lenObs.evidence }] : [r];
    }
    if (result.recommendation_source !== "llm" && r.title.startsWith("提高「") && weakTopics) {
      return [];
    }
    return [r];
  });

  const primaryKpis = [
    { icon: "📝", label: "貼文數", value: fmtNum(ov.post_count), hint: `${ov.date_from} ~ ${ov.date_to}` },
    { icon: "❤️", label: "平均按讚", value: fmtNum(ov.avg_likes), hint: `中位數 ${fmtNum(ov.median_likes)}` },
    { icon: "💬", label: "平均留言", value: fmtNum(ov.avg_replies), hint: `中位數 ${fmtNum(ov.median_replies)}` },
    { icon: "📈", label: "平均互動率", value: rate(ov.avg_engagement_rate), hint: BASIS_HINT[ov.engagement_basis] },
  ];
  const secondaryKpis = [
    { label: "平均轉發", value: fmtNum(ov.avg_reposts) },
    { label: "平均引用", value: fmtNum(ov.avg_quotes) },
    { label: "平均曝光", value: ov.avg_views ? fmtNum(ov.avg_views) : "公開資料無" },
    { label: "每週發文數", value: `${postsPerWeek(s).toFixed(1)} 篇` },
  ];

  return (
    <>
      {/* ---------- hero ---------- */}
      <header className="hero">
        <div className="spread">
          <div>
            <div className="eyebrow">Threads 貼文分析報告</div>
            <h1>@{job.username}</h1>
            <div className="hero-meta">
              <span className="pill">📅 {ov.date_from} ~ {ov.date_to}</span>
              <span className="pill">🌏 {s.timezone}</span>
              <span className="pill">🔎 {SOURCE_LABEL[job.data_source ?? "auto"]}</span>
              <span className="pill">✅ 完成於 {fmtTime(job.finished_at)}</span>
            </div>
          </div>
          <div className="row">
            <a className="btn" href={`/api/jobs/${id}/export?format=csv`}>⬇ 匯出 CSV</a>
            <a className="btn ghost" href={`/api/jobs/${id}/export?format=json`}>⬇ JSON</a>
          </div>
        </div>
      </header>

      <nav className="tabs" aria-label="報告章節">
        {SECTIONS.map(([anchor, label]) => (
          <a key={anchor} href={`#${anchor}`}>{label}</a>
        ))}
      </nav>

      {(s.meta.is_mock || warnings.length > 0) && (
        <div className="callout" style={{ marginTop: 16 }}>
          <span>⚠️</span>
          <div>
            {s.meta.is_mock ? (
              <b>本報告使用 mock 測試資料，數值為模擬，僅供展示分析流程。</b>
            ) : (
              <b>{warnings.find((w) => w.includes("資料嚴重不足"))?.replace("⚠️ ", "") ?? "資料限制提醒"}</b>
            )}
            {warnings.length > 0 && (
              <details>
                <summary>查看 {warnings.length} 則資料說明</summary>
                <ul className="small">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              </details>
            )}
          </div>
        </div>
      )}

      {/* ---------- overview ---------- */}
      <section id="overview" className="section">
        <div className="section-head">
          <h2>總覽指標</h2>
          <p className="muted">{ER_DEFINITION[ov.engagement_basis] ?? ov.engagement_definition}</p>
        </div>
        <div className="grid4">
          {primaryKpis.map((k) => (
            <div className="card kpi primary" key={k.label}>
              <span className="label"><span className="icon">{k.icon}</span>{k.label}</span>
              <span className="value">{k.value}</span>
              <span className="hint">{k.hint}</span>
            </div>
          ))}
        </div>
        <div className="grid4" style={{ marginTop: 14 }}>
          {secondaryKpis.map((k) => (
            <div className="card kpi secondary" key={k.label}>
              <span className="label">{k.label}</span>
              <span className="value">{k.value}</span>
            </div>
          ))}
        </div>
      </section>

      {/* ---------- recommendations ---------- */}
      <section id="recs" className="section">
        <div className="section-head">
          <h2>策略建議：下一步該做什麼</h2>
          <span className={`badge ${isLLM ? "running" : ""}`}>{isLLM ? "✨ LLM 產生" : "規則式產生"}</span>
        </div>
        {recommendations.length === 0 && (
          <div className="callout info"><span>ℹ️</span><div>目前資料不足以產生可靠的策略建議；建議累積更多貼文，或改用官方 API 取得完整資料後再分析。</div></div>
        )}
        <div className="grid2">
          {recommendations.map((r) => (
            <article key={r.title} className="card rec">
              <span className={`prio ${r.priority}`}>{r.priority}</span>
              <div>
                <h3>{r.title}</h3>
                <details style={{ marginTop: 2 }}>
                  <summary>數據依據與驗證方法</summary>
                  <p className="small" style={{ color: "var(--ink-2)" }}><span className="tag obs">依據</span>{r.rationale}</p>
                  <p className="small" style={{ color: "var(--ink-2)" }}><span className="tag verify">驗證</span>{r.verify}</p>
                </details>
                <div className="meta">
                  <span className="chip">🗓 {r.timeline}</span>
                  {r.kind && <span className="chip">{r.kind}</span>}
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* ---------- top posts ---------- */}
      <section id="top" className="section">
        <div className="section-head">
          <h2>Top 5 互動率貼文</h2>
          <p className="muted">點擊內容可開啟原貼文</p>
        </div>
        <div className="card table-card">
          <table>
            <thead>
              <tr>
                <th style={{ width: 48 }}>#</th>
                <th>內容</th>
                <th className="num">按讚</th>
                <th className="num">留言</th>
                <th className="num">轉發</th>
                <th className="num">互動率</th>
              </tr>
            </thead>
            <tbody>
              {s.top_posts.map((p, i) => (
                <tr key={p.post_id}>
                  <td><span className={`rank ${i === 0 ? "r1" : ""}`}>{i + 1}</span></td>
                  <td>
                    <div className="clamp2">
                      {p.url ? <a href={p.url} target="_blank" rel="noreferrer">{p.text || "（無文字）"}</a> : p.text || "（無文字）"}
                    </div>
                    <span className="muted">{p.local_time} · {TYPE_LABEL[p.post_type] ?? p.post_type}</span>
                  </td>
                  <td className="num">{fmtNum(p.likes)}</td>
                  <td className="num">{fmtNum(p.replies)}</td>
                  <td className="num">{fmtNum(p.reposts)}</td>
                  <td className="num"><b>{rate(p.engagement_rate)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---------- top-post breakdown ---------- */}
      <section id="breakdown" className="section">
        <div className="section-head">
          <div>
            <div className="eyebrow-label">What made them work</div>
            <h2>高互動貼文拆解</h2>
          </div>
          <p className="muted">拆解前 3 篇的寫法，提供可測試的文案方向</p>
        </div>
        {breakdownPosts.length ? (
          <div className="grid3">
            {breakdownPosts.map((p, i) => {
              const b = breakdownFor(p, s.post_breakdown?.items);
              return (
                <article key={p.post_id} className="card breakdown-card">
                  <div className="spread">
                    <span className={`rank ${i === 0 ? "r1" : ""}`}>{i + 1}</span>
                    <span className="badge">{b.source === "llm" ? "✨ LLM 拆解" : "規則式拆解"}</span>
                  </div>
                  <p className="breakdown-text clamp4">
                    {p.url ? <a href={p.url} target="_blank" rel="noreferrer">{p.text || "（無文字）"}</a> : p.text || "（無文字）"}
                  </p>
                  <div className="muted small">❤️ {fmtNum(p.likes)} · 💬 {fmtNum(p.replies)} · 🔁 {fmtNum(p.reposts)} · 互動率 {rate(p.engagement_rate)}</div>
                  <dl className="breakdown-list">
                    <dt>開頭 Hook</dt><dd>{b.hook}</dd>
                    <dt>內容目的</dt><dd>{b.purpose}</dd>
                    {b.painPoint && <><dt>受眾痛點</dt><dd>{b.painPoint}</dd></>}
                    <dt>文案形式</dt><dd>{b.form}</dd>
                    {b.tone && <><dt>語氣</dt><dd>{b.tone}</dd></>}
                    <dt>互動設計</dt><dd>{b.interaction}</dd>
                  </dl>
                  <div className="breakdown-template">
                    <span className="tag verify">可測試的寫法</span>
                    <div>{b.template}</div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="muted">沒有可拆解的貼文。</p>
        )}
        <p className="muted small" style={{ marginTop: 10 }}>提供文案結構靈感，不直接複製原文；成效仍需實際發文驗證。</p>
      </section>

      {/* ---------- content topics & media ---------- */}
      <section id="content" className="section">
        <div className="section-head">
          <div>
            <div className="eyebrow-label">Content mix</div>
            <h2>內容主題與媒體類型</h2>
          </div>
          <p className="muted">長條＝篇數占比；右側＝每篇互動中位數（不受爆文影響）</p>
        </div>
        <div className="grid-content">
          <div className="card">
            <div className="spread" style={{ marginBottom: 6 }}>
              <h3 style={{ margin: 0 }}>內容主題分析</h3>
              <span className="badge">{s.topics?.source === "llm" ? "LLM 分類" : "關鍵字規則分類"}</span>
            </div>
            {s.topics?.topics?.length ? (
              <>
                <HBarList
                  items={s.topics.topics.map((t) => ({
                    label: t.label, count: t.count, share: t.share, median: t.median_interactions, lift: t.lift,
                    faint: !t.reliable || t.label === "其他", hint: t.example?.text,
                  }))}
                />
                <p className="takeaway">💡 {weakTopics ? `關鍵字比對有 ${otherPct}% 的貼文無法歸類，主題結論僅供參考；AI 分類恢復後重新分析會更準確。` : s.topics.summary}</p>
              </>
            ) : (
              <p className="muted">此報告產生於主題分析上線前，請按「重跑」以取得主題分析。</p>
            )}
          </div>
          <div className="card">
            <h3 style={{ marginTop: 0 }}>媒體類型分布</h3>
            {s.media_types?.length ? (
              <>
                <HBarList
                  items={s.media_types.map((m) => ({
                    label: m.label, count: m.count, share: m.count / ov.post_count, median: m.median_interactions ?? null,
                    lift: null, faint: m.key === "unknown" || m.count < 3,
                  }))}
                />
                <p className="takeaway">💡 {mediaTakeaway(s.media_types)}</p>
              </>
            ) : (
              <p className="muted">此報告產生於媒體類型分析上線前，請按「重跑」。</p>
            )}
          </div>
        </div>
      </section>

      {/* ---------- content investment matrix ---------- */}
      <section id="matrix" className="section">
        <div className="section-head">
          <div>
            <div className="eyebrow-label">Content investment</div>
            <h2>內容投資矩陣</h2>
          </div>
          <p className="muted">看內容資源有沒有花在表現好的題材上</p>
        </div>
        {matrix ? (
          <div className="grid-content">
            <div className="card">
              <MatrixChart title="發文占比 × 互動表現" points={matrix.points} avgShare={matrix.avgShare} />
              <p className="muted small" style={{ margin: 0 }}>
                泡泡大小＝篇數；淡色＝少於 3 篇，僅供參考。互動倍數以中位數計算，1.0× 代表帳號一般水準。
              </p>
            </div>
            <div className="card">
              <h3 style={{ marginTop: 0 }}>行銷決策建議</h3>
              <ul className="decision-list">
                {matrix.decisions.map((d) => (
                  <li key={d.text} className={`decision ${d.quadrant} ${d.reliable ? "" : "faint"}`}>
                    <span className="decision-tag">{QUADRANT_LABEL[d.quadrant]}</span>
                    <span>{d.text}</span>
                  </li>
                ))}
              </ul>
              <p className="muted small" style={{ marginBottom: 0 }}>
                ⚠️ 這裡只看互動。如果某類貼文（例如產品介紹）的目標是銷售，請一併參考轉換或訂單數據，不要只因互動低就減少投入。
              </p>
            </div>
          </div>
        ) : (
          <div className="callout info">
            <span>ℹ️</span>
            <div>
              {weakTopics
                ? `這次 AI 主題分類沒有成功（AI 服務暫時忙碌，改用關鍵字比對），有 ${otherPct}% 的貼文無法歸類，矩陣暫不顯示以免誤導。稍後重新分析即可。`
                : s.topics?.topics?.length ? "可比較的內容主題不足 2 個，暫時無法畫出矩陣。" : "此報告產生於主題分析上線前，請按「重跑」以取得內容投資矩陣。"}
            </div>
          </div>
        )}
      </section>

      {/* ---------- charts ---------- */}
      <section id="charts" className="section">
        <div className="section-head">
          <h2>圖表</h2>
          <p className="muted">都用每篇互動「中位數」，不受單篇爆文影響</p>
        </div>
        <div className="grid2">
          <div className="card">
            <h3 style={{ marginTop: 0 }}>發文時段表現</h3>
            <table className="band-table">
              <thead>
                <tr><th>時段</th><th className="num">篇數</th><th className="num">每篇互動中位數</th><th>判斷</th></tr>
              </thead>
              <tbody>
                {bands.map((b) => (
                  <tr key={b.label} className={b.verdict === "樣本不足" || b.verdict === "沒有發文" ? "faint" : ""}>
                    <td>{b.label}</td>
                    <td className="num">{b.count}</td>
                    <td className="num">{b.median === null ? "—" : fmtNum(Math.round(b.median))}</td>
                    <td><span className={`verdict ${b.verdict === "值得優先測試" ? "up" : b.verdict === "偏低" ? "down" : ""}`}>{b.verdict}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="takeaway">💡 {bandTakeaway(bands)}</p>
          </div>
          <div className="card">
            <BarChart
              title="星期別每篇互動中位數"
              labels={weekdays.map((w) => `${w.label}(${w.count})`)}
              values={weekdays.map((w) => w.median ?? 0)}
              format={(v) => fmtNum(Math.round(v))}
            />
            <p className="muted small" style={{ margin: 0 }}>括號內為篇數；互動＝按讚＋留言＋轉發＋引用，用中位數避免單篇爆文影響。</p>
          </div>
          <div className="card">
            <ScatterChart
              title="文字長度 vs 互動數"
              xLabel="字數"
              yLabel="按讚＋留言＋轉發"
              points={rows.map((r) => ({
                x: r.char_count,
                y: r.likes + r.replies + r.reposts,
                label: `${r.char_count} 字 / ${r.likes + r.replies + r.reposts} 互動`,
              }))}
            />
            <p className="muted" style={{ margin: 0 }}>字數與互動的關聯：{corrLabel(s.length.spearman_char_vs_interactions)}</p>
          </div>
          <div className="card">
            <BarChart
              title="貼文類型每篇互動中位數"
              labels={typeMedians.map((t) => `${t.label}(${t.count})`)}
              values={typeMedians.map((t) => t.median ?? 0)}
              format={(v) => fmtNum(Math.round(v))}
            />
            <p className="muted small" style={{ margin: 0 }}>括號內為篇數；少於 3 篇的類型差異僅供參考。</p>
          </div>
        </div>
      </section>

      {/* ---------- observations ---------- */}
      <section id="insights" className="section">
        <div className="section-head">
          <h2>內容策略觀察</h2>
          <p className="muted">灰色卡片＝差異不明顯（&lt;10%），僅供參考</p>
        </div>
        {observations.length === 0 && (
          <div className="callout info"><span>ℹ️</span><div>貼文數太少，各分組都不到 3 篇，無法產生有統計意義的觀察。</div></div>
        )}
        <div className="grid2">
          {observations.map((o, i) => (
            <article key={o.id} className={`card insight ${o.strong === false ? "weak" : ""}`}>
              <div className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
                <span className="num">{i + 1}</span>
                <h3 style={{ margin: "3px 0 0" }}>{o.title}</h3>
              </div>
              <p><span className="tag obs">觀察</span>{o.evidence}</p>
              <details>
                <summary>推測原因與驗證方法</summary>
                <p style={{ marginTop: 8 }}><span className="tag guess">推測</span>{o.hypothesis}</p>
                <p style={{ marginTop: 6 }}><span className="tag verify">驗證</span>{o.verify}</p>
              </details>
            </article>
          ))}
        </div>
      </section>

      {/* ---------- data quality ---------- */}
      <footer className="footer-note muted">
        <b>資料品質與限制：</b>原始 {s.cleaning.raw_count} 筆，移除重複 {s.cleaning.duplicates_removed} 筆、無時間 {s.cleaning.dropped_without_time} 筆，
        分析 {s.cleaning.analyzed_count ?? s.cleaning.final_count} 筆；缺值 {Object.entries(s.cleaning.missing_fields).map(([k, v]) => `${k} ${v}`).join("、") || "無"}。
        所有發現皆為相關性，非因果。
      </footer>
    </>
  );
}

interface HBarItem {
  label: string;
  count: number;
  share: number;
  median: number | null;
  lift: number | null;
  faint?: boolean;
  hint?: string;
}

/** Horizontal bars: share of posts, with the median interactions per post on the right. */
function HBarList({ items }: { items: HBarItem[] }) {
  const maxShare = Math.max(...items.map((i) => i.share), 0.01);
  return (
    <div className="hbars">
      {items.map((it) => {
        const tone = it.lift === null ? "" : it.lift >= 1.1 ? "up" : it.lift <= 0.9 ? "down" : "";
        return (
          <div key={it.label} className={`hbar ${it.faint ? "faint" : ""}`} title={it.hint ? `代表貼文：${it.hint}` : undefined}>
            <span className="hbar-label">{it.label}</span>
            <span className="hbar-track"><span className="hbar-fill" style={{ width: `${(it.share / maxShare) * 100}%` }} /></span>
            <span className="hbar-count">{it.count} 篇</span>
            <span className={`hbar-metric ${tone}`}>
              {it.median === null ? "—" : `${fmtNum(it.median)} 次`}
              {it.lift !== null && <small> · {it.lift}×</small>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function corrLabel(rho: number | null): string {
  if (rho === null || Math.abs(rho) < 0.1) return "幾乎沒有關係，字數長短不是重點";
  const strength = Math.abs(rho) < 0.3 ? "弱" : Math.abs(rho) < 0.5 ? "中等" : "強";
  return `${strength}${rho > 0 ? "正" : "負"}相關（${rho > 0 ? "字數越多互動越高" : "字數越少互動越高"}）`;
}

function mediaTakeaway(media: { key: string | number; label: string; count: number; median_interactions?: number | null }[]): string {
  const known = media.filter((m) => m.key !== "unknown");
  if (!known.length) return "這批資料無法判斷媒體類型。";
  const most = [...known].sort((a, b) => b.count - a.count)[0];
  const eligible = known.filter((m) => m.count >= 3 && m.median_interactions != null);
  let line = `最常使用「${most.label}」（${most.count} 篇）`;
  if (eligible.length >= 2) {
    const best = [...eligible].sort((a, b) => (b.median_interactions ?? 0) - (a.median_interactions ?? 0))[0];
    line += `；互動中位數最高的是「${best.label}」（每篇約 ${fmtNum(best.median_interactions)} 次）`;
  } else {
    line += "；其他類型不到 3 篇，暫不比較互動";
  }
  const unknown = media.find((m) => m.key === "unknown");
  return line + (unknown ? `；${unknown.count} 篇無法判斷類型。` : "。");
}
