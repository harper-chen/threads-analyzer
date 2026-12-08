import Link from "next/link";
import { notFound } from "next/navigation";
import { BarChart, MatrixChart, ScatterChart } from "@/components/charts";
import { QUADRANT_LABEL, breakdownFor, contentMatrix } from "@/lib/marketing";
import { SOURCE_LABEL, TYPE_LABEL, fmtNum, fmtRate, fmtTime } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { AnalysisJob, AnalysisResult, PostRow } from "@/lib/types";

export const dynamic = "force-dynamic";

const SECTIONS = [
  ["overview", "總覽"],
  ["top", "Top 貼文"],
  ["breakdown", "爆文拆解"],
  ["content", "內容主題"],
  ["matrix", "內容投資矩陣"],
  ["charts", "圖表"],
  ["keywords", "關鍵字"],
  ["insights", "策略觀察"],
  ["groups", "三群組分析"],
  ["recs", "策略建議"],
] as const;

const GROUP_ORDER = ["high", "mid", "low"] as const;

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
  const groups = s.groups.groups;
  const warnings = (job.warnings ?? []).filter((w) => !(s.meta.is_mock && w.startsWith("使用 mock")));
  const isLLM = result.recommendation_source === "llm";
  const matrix = contentMatrix(s.topics?.topics);
  const breakdownPosts = (s.top_posts ?? []).slice(0, 3);

  const primaryKpis = [
    { icon: "📝", label: "貼文數", value: fmtNum(ov.post_count), hint: `${ov.date_from} ~ ${ov.date_to}` },
    { icon: "❤️", label: "平均 like", value: fmtNum(ov.avg_likes), hint: `中位數 ${fmtNum(ov.median_likes)}` },
    { icon: "💬", label: "平均 reply", value: fmtNum(ov.avg_replies), hint: `中位數 ${fmtNum(ov.median_replies)}` },
    { icon: "📈", label: "平均互動率", value: rate(ov.avg_engagement_rate), hint: `排除異常值 ${rate(ov.avg_engagement_rate_excl_outliers)}` },
  ];
  const secondaryKpis = [
    { label: "平均 repost", value: fmtNum(ov.avg_reposts) },
    { label: "平均 quote", value: fmtNum(ov.avg_quotes) },
    { label: "平均曝光", value: ov.avg_views ? fmtNum(ov.avg_views) : "公開資料無" },
    { label: "異常值貼文", value: `${s.outliers.count} 篇` },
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
          <p className="muted">{ov.engagement_definition}</p>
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
                <th className="num">like</th>
                <th className="num">reply</th>
                <th className="num">repost</th>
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
                    {p.is_outlier && <span className="badge outlier">異常值</span>}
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
                <p className="takeaway">💡 {s.topics.summary}</p>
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
            <div>{s.topics?.topics?.length ? "可比較的內容主題不足 2 個，暫時無法畫出矩陣。" : "此報告產生於主題分析上線前，請按「重跑」以取得內容投資矩陣。"}</div>
          </div>
        )}
      </section>

      {/* ---------- charts ---------- */}
      <section id="charts" className="section">
        <div className="section-head">
          <h2>圖表</h2>
          <p className="muted">深色長條＝最高值；滑鼠移到圖上可看數值</p>
        </div>
        <div className="grid2">
          <div className="card">
            <BarChart
              title="星期別平均互動率"
              labels={s.time.by_weekday.map((b) => b.label)}
              values={s.time.by_weekday.map((b) => b.avg_engagement_rate ?? 0)}
              format={rate}
            />
          </div>
          <div className="card">
            <BarChart
              title="發文時段分布（篇數）"
              labels={s.time.by_hour.map((b) => b.label)}
              values={s.time.by_hour.map((b) => b.count)}
              format={(v) => String(Math.round(v))}
            />
          </div>
          <div className="card">
            <ScatterChart
              title="文字長度 vs 互動數（紅點＝異常值）"
              xLabel="字數"
              yLabel="like + reply + repost"
              points={rows.map((r) => ({
                x: r.char_count,
                y: r.likes + r.replies + r.reposts,
                outlier: r.is_outlier,
                label: `${r.char_count} 字 / ${r.likes + r.replies + r.reposts} 互動`,
              }))}
            />
            <p className="muted" style={{ margin: 0 }}>Spearman 相關係數：{s.length.spearman_char_vs_interactions ?? "—"}</p>
          </div>
          <div className="card">
            <BarChart
              title="貼文類型平均互動率"
              labels={s.post_types.map((t) => `${TYPE_LABEL[String(t.key)]}(${t.count})`)}
              values={s.post_types.map((t) => t.avg_engagement_rate ?? 0)}
              format={rate}
            />
          </div>
        </div>
      </section>

      {/* ---------- keywords ---------- */}
      <section id="keywords" className="section">
        <div className="section-head">
          <h2>常見關鍵字與 hashtag</h2>
          <p className="muted">看哪些主題的貼文表現比帳號平常好</p>
        </div>
        <div className="grid2">
          <div className="card">
            <h3>關鍵字</h3>
            <p className="muted small" style={{ margin: "0 0 10px" }}>
              格式：<b>關鍵字</b> 出現篇數 · 互動倍數。倍數＝含此關鍵字貼文的互動中位數 ÷ 帳號所有貼文的互動中位數（用中位數，不受單篇爆文影響）。
            </p>
            <div className="legend">
              <span><span className="dot" style={{ background: "var(--good)" }} />≥ 1.1×　表現比平常好</span>
              <span><span className="dot" style={{ background: "var(--bad)" }} />≤ 0.9×　表現比平常差</span>
              <span><span className="dot" style={{ background: "#cbd5e1" }} />差不多</span>
              <span><span className="dot" style={{ background: "#cbd5e1", opacity: 0.5 }} />淡色＝少於 5 篇，僅供參考</span>
            </div>
            <div className="chips">
              {s.keywords.slice(0, 15).map((k) => {
                const tone = k.lift >= 1.1 ? "up" : k.lift <= 0.9 ? "down" : "";
                const reliable = k.reliable ?? k.count >= 5;
                const meaning = k.lift >= 1.1 ? `比帳號平常好 ${Math.round((k.lift - 1) * 100)}%` : k.lift <= 0.9 ? `比帳號平常差 ${Math.round((1 - k.lift) * 100)}%` : "跟帳號平常差不多";
                return (
                  <span
                    key={k.keyword}
                    className={`chip ${tone} ${reliable ? "" : "faint"}`}
                    title={`「${k.keyword}」出現在 ${k.count} 篇貼文，互動${meaning}${reliable ? "" : "（篇數少，僅供參考）"}`}
                  >
                    <b>{k.keyword}</b> {k.count} 篇 · {k.lift}×
                  </span>
                );
              })}
            </div>
          </div>
          <div className="card">
            <h3>Hashtag</h3>
            <p className="muted small" style={{ margin: "0 0 10px" }}>
              格式：<b>#hashtag</b> 出現篇數 · 互動倍數，計算方式與顏色規則同左。
            </p>
            {s.hashtags.length ? (
              <div className="chips">
                {s.hashtags.map((h) => {
                  // older reports have no lift; fall back to the ratio of averages
                  const lift = h.lift ?? Math.round((h.avg_engagement_rate / (ov.avg_engagement_rate || 1e-9)) * 100) / 100;
                  const reliable = h.reliable ?? h.count >= 5;
                  return (
                    <span
                      key={h.tag}
                      className={`chip ${lift >= 1.1 ? "up" : lift <= 0.9 ? "down" : ""} ${reliable ? "" : "faint"}`}
                      title={`${h.tag} 出現在 ${h.count} 篇貼文，平均互動率 ${rate(h.avg_engagement_rate)}${reliable ? "" : "（篇數少，僅供參考）"}`}
                    >
                      <b>{h.tag}</b> {h.count} 篇 · {lift}×
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="muted">這個帳號沒有使用 hashtag</p>
            )}
          </div>
        </div>
      </section>

      {/* ---------- observations ---------- */}
      <section id="insights" className="section">
        <div className="section-head">
          <h2>內容策略觀察</h2>
          <p className="muted">灰色卡片＝差異不明顯（&lt;10%），僅供參考</p>
        </div>
        {s.observations.length === 0 && (
          <div className="callout info"><span>ℹ️</span><div>貼文數太少，各分組都不到 3 篇，無法產生有統計意義的觀察。</div></div>
        )}
        <div className="grid2">
          {s.observations.map((o, i) => (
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

      {/* ---------- groups ---------- */}
      <section id="groups" className="section">
        <div className="section-head">
          <h2>三群組 NLP 分析</h2>
          <p className="muted">依 like 與 reply 分成高／中／低互動</p>
        </div>
        {s.groups.skipped || !groups ? (
          <div className="callout info"><span>ℹ️</span><div>{s.groups.reason}</div></div>
        ) : (
          <>
            <details style={{ marginBottom: 12 }}>
              <summary>分析方法說明</summary>
              <p className="muted">{s.groups.method}</p>
            </details>
            <div className="grid3">
              {GROUP_ORDER.map((g) => (
                <div className={`card group-card ${g}`} key={g}>
                  <h3>{groups[g].label}（{groups[g].size} 篇）</h3>
                  <div className="stat">
                    <div><span className="muted">平均 like</span><b>{fmtNum(groups[g].avg_likes)}</b></div>
                    <div><span className="muted">平均 reply</span><b>{fmtNum(groups[g].avg_replies)}</b></div>
                  </div>
                  <p className="small" style={{ margin: "0 0 10px", color: "var(--ink-2)" }}>{groups[g].explanation}</p>
                  <div className="chips">
                    {groups[g].keywords.slice(0, 5).map(([k]) => <span className="chip" key={k}>{k}</span>)}
                  </div>
                  <details style={{ marginTop: 10 }}>
                    <summary>代表貼文（{groups[g].representative_posts.length}）</summary>
                    <ul>
                      {groups[g].representative_posts.map((p) => (
                        <li key={p.post_id}>
                          <span className="clamp2">{p.text || "（無文字）"}</span>
                          <span className="muted">❤️ {fmtNum(p.likes)} · 💬 {fmtNum(p.replies)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* ---------- recommendations ---------- */}
      <section id="recs" className="section">
        <div className="section-head">
          <h2>策略建議</h2>
          <span className={`badge ${isLLM ? "running" : ""}`}>{isLLM ? "✨ LLM 產生" : "規則式產生"}</span>
        </div>
        {result.recommendations.length === 0 && (
          <div className="callout info"><span>ℹ️</span><div>目前資料不足以產生可靠的策略建議；建議累積更多貼文，或改用官方 API 取得完整資料後再分析。</div></div>
        )}
        <div className="grid2">
          {result.recommendations.map((r) => (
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

      {/* ---------- data quality ---------- */}
      <footer className="footer-note muted">
        <b>資料品質與限制：</b>原始 {s.cleaning.raw_count} 筆，移除重複 {s.cleaning.duplicates_removed} 筆、無時間 {s.cleaning.dropped_without_time} 筆，
        分析 {s.cleaning.final_count} 筆；缺值 {Object.entries(s.cleaning.missing_fields).map(([k, v]) => `${k} ${v}`).join("、") || "無"}。
        異常值 {s.outliers.count} 篇（{s.outliers.method}）。所有發現皆為相關性，非因果。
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
