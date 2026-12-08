// Pure helpers for the multi-account comparison page (unit-tested in compare.test.ts).
import { TYPE_LABEL } from "./format.ts";
import { bestBand, timeBands, type TimedPost } from "./timing.ts";
import { topicsUnreliable } from "./marketing.ts";
import type { Summary } from "./types";

export interface CompareAccount {
  jobId: string;
  username: string;
  source: string | null;
  summary: Summary;
  /** Optional per-post rows (needed for median-based posting-time analysis). */
  posts?: TimedPost[];
}

export const ACCOUNT_COLORS = ["#1f5c4a", "#c08a2e", "#44607a", "#b5452f"]; // green, ochre, slate, brick

/** Effects smaller than this are treated as "no real difference" (same rule as the single-account report). */
export const MIN_EFFECT = 0.1;

/** A typical post's likes + replies (medians), so one viral post cannot inflate it. */
const typicalInteractions = (s: Summary) => (s.overview.median_likes ?? 0) + (s.overview.median_replies ?? 0);

/** Typical interactions per post per 1,000 followers — size-neutral and robust to viral posts. */
export function per1kFollowers(s: Summary): number | null {
  const f = s.overview.follower_count;
  return f && f > 0 ? (typicalInteractions(s) / f) * 1000 : null;
}

/** Replies per 100 likes: how much a post sparks conversation rather than a passive like. */
export function repliesPer100Likes(s: Summary): number | null {
  return s.overview.avg_likes > 0 ? (s.overview.avg_replies / s.overview.avg_likes) * 100 : null;
}

export function spanDays(s: Summary): number {
  const from = Date.parse(s.overview.date_from);
  const to = Date.parse(s.overview.date_to);
  if (Number.isNaN(from) || Number.isNaN(to)) return 1;
  return Math.max(1, Math.round((to - from) / 86_400_000) + 1);
}

/** Posting frequency in posts per week over the analysed period. */
export function postsPerWeek(s: Summary): number {
  return (s.overview.post_count / spanDays(s)) * 7;
}

export interface Metric {
  key: string;
  label: string;
  hint?: string;
  get: (s: Summary) => number | null;
  better: "high" | "low" | null; // null = descriptive, no winner
  format: "num" | "pct" | "dec";
}

export const METRICS: Metric[] = [
  { key: "per1k", label: "每千粉絲互動數", hint: "（每篇按讚＋留言的中位數）÷ 粉絲數 × 1000，排除帳號大小與爆文的影響", get: per1kFollowers, better: "high", format: "dec" },
  { key: "median_likes", label: "每篇按讚（中位數）", hint: "一般貼文的表現，不受單篇爆文影響", get: (s) => s.overview.median_likes, better: "high", format: "num" },
  { key: "median_replies", label: "每篇留言（中位數）", get: (s) => s.overview.median_replies, better: "high", format: "num" },
  { key: "avg_likes", label: "平均按讚", hint: "含爆文；與中位數差很多代表表現不平均", get: (s) => s.overview.avg_likes, better: "high", format: "num" },
  { key: "reply_ratio", label: "每 100 個讚的留言數", hint: "越高代表越能引發討論", get: repliesPer100Likes, better: "high", format: "dec" },
  { key: "avg_reposts", label: "平均轉發", get: (s) => s.overview.avg_reposts, better: "high", format: "num" },
  { key: "followers", label: "粉絲數", get: (s) => s.overview.follower_count, better: null, format: "num" },
  { key: "per_week", label: "每週發文數", get: postsPerWeek, better: null, format: "dec" },
];

export function formatValue(v: number | null, format: Metric["format"]): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  if (format === "pct") return `${(v * 100).toFixed(1)}%`;
  if (format === "dec") return v.toFixed(v >= 100 ? 0 : 1);
  return v.toLocaleString("zh-TW", { maximumFractionDigits: 1 });
}

/** Indexes of the best value(s). Empty when there is no winner or the gap is below MIN_EFFECT. */
export function winners(values: (number | null)[], better: Metric["better"]): number[] {
  if (!better) return [];
  const valid = values.map((v, i) => [v, i] as const).filter(([v]) => v !== null && !Number.isNaN(v)) as [number, number][];
  if (valid.length < 2) return [];
  const sorted = [...valid].sort((a, b) => (better === "high" ? b[0] - a[0] : a[0] - b[0]));
  const best = sorted[0][0];
  const runnerUp = sorted[1][0];
  const gap = better === "high" ? (best - runnerUp) / Math.max(Math.abs(runnerUp), 1e-9) : (runnerUp - best) / Math.max(Math.abs(best), 1e-9);
  if (gap < MIN_EFFECT) return [];
  return valid.filter(([v]) => v === best).map(([, i]) => i);
}

// ---------------------------------------------------------------------------
// fairness checks
// ---------------------------------------------------------------------------
export function baselineWarnings(accounts: CompareAccount[]): string[] {
  const out: string[] = [];
  const counts = accounts.map((a) => a.summary.overview.post_count);
  const maxC = Math.max(...counts), minC = Math.min(...counts);
  if (minC > 0 && (maxC - minC) / maxC > 0.2) {
    out.push(`各帳號的分析篇數差異較大（${minC}–${maxC} 篇），篇數少的帳號平均值較不穩定。建議以相同的目標篇數重新分析。`);
  }
  const spans = accounts.map((a) => spanDays(a.summary));
  if (Math.max(...spans) / Math.min(...spans) >= 3) {
    out.push(`各帳號的資料期間長短差很多（${Math.min(...spans)}–${Math.max(...spans)} 天），發文頻率不同會影響平均值，比較時請留意。`);
  }
  const bases = new Set(accounts.map((a) => a.summary.overview.engagement_basis));
  if (bases.size > 1) {
    out.push("各帳號的互動率計算基準不同，因此不比較互動率，改用「每千粉絲互動數」與中位數。");
  }
  const noFollowers = accounts.filter((a) => !a.summary.overview.follower_count).map((a) => `@${a.username}`);
  if (noFollowers.length) out.push(`${noFollowers.join("、")} 沒有粉絲數資料，無法計算每千粉絲互動數。`);
  if (accounts.some((a) => a.summary.meta.is_mock)) out.push("部分帳號使用 mock 測試資料，數值為模擬。");
  return out;
}

// ---------------------------------------------------------------------------
// content strategy
// ---------------------------------------------------------------------------
export interface TypeShare {
  key: string;
  label: string;
  share: number;
  count: number;
  rate: number | null;
}

export function typeShares(s: Summary): TypeShare[] {
  const total = s.post_types.reduce((n, t) => n + t.count, 0) || 1;
  return s.post_types
    .filter((t) => t.count > 0)
    .map((t) => ({ key: String(t.key), label: TYPE_LABEL[String(t.key)] ?? t.label, share: t.count / total, count: t.count, rate: t.avg_engagement_rate }))
    .sort((a, b) => b.share - a.share);
}

/** The post type with the best average engagement inside this account (≥3 posts so it is not a fluke). */
export function bestType(s: Summary): TypeShare | null {
  const eligible = typeShares(s).filter((t) => t.count >= 3 && t.rate !== null);
  return eligible.sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0))[0] ?? null;
}

type TopicStat = NonNullable<Summary["topics"]>["topics"][number];

/** The account's best-performing named topic (≥3 posts, ≥10% above usual). */
export function bestTopic(s: Summary): TopicStat | null {
  if (topicsUnreliable(s.topics)) return null;
  const ts = (s.topics?.topics ?? []).filter((t) => t.label !== "其他" && t.reliable && t.lift >= 1 + MIN_EFFECT);
  return [...ts].sort((a, b) => b.lift - a.lift)[0] ?? null;
}

export interface HourProfile {
  counts: number[]; // posts per hour 0–23
  peakHour: number | null; // hour with the most posts
}

export function hourProfile(s: Summary): HourProfile {
  const counts = Array.from({ length: 24 }, () => 0);
  for (const b of s.time.by_hour) counts[Number(b.key)] = b.count;
  const peak = Math.max(...counts);
  return { counts, peakHour: peak > 0 ? counts.indexOf(peak) : null };
}

/** Best posting band by median interactions (≥3 posts, ≥10% above usual); "—" without post rows. */
export function bestTimeLabel(a: CompareAccount): string {
  if (!a.posts?.length) return "—";
  const best = bestBand(timeBands(a.posts, a.summary.timezone || "Asia/Taipei"));
  return best ? best.label : "各時段差不多";
}

export const hourLabel = (h: number | null) => (h === null ? "—" : `${String(h).padStart(2, "0")}:00`);

// ---------------------------------------------------------------------------
// auto-generated conclusions (observation → hypothesis → verification)
// ---------------------------------------------------------------------------
export interface Conclusion {
  id: string;
  title: string;
  evidence: string;
  hypothesis: string;
  verify: string;
  strong: boolean;
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : Infinity);
const times = (r: number) => (r >= 1.95 ? `${r.toFixed(1)} 倍` : `高 ${Math.round((r - 1) * 100)}%`);

function leaderAndRest(accounts: CompareAccount[], get: (s: Summary) => number | null) {
  const vals = accounts
    .map((a) => ({ a, v: get(a.summary) }))
    .filter((x): x is { a: CompareAccount; v: number } => x.v !== null && !Number.isNaN(x.v));
  if (vals.length < 2) return null;
  vals.sort((x, y) => y.v - x.v);
  return { top: vals[0], second: vals[1], last: vals[vals.length - 1] };
}

/** With 3+ accounts, say so when the leader is only marginally ahead of the runner-up. */
function closeCall(x: { top: { v: number }; second: { a: CompareAccount; v: number }; last: { a: CompareAccount } }, digits = 1): string {
  if (x.second.a.jobId === x.last.a.jobId) return "";
  const r = ratio(x.top.v, x.second.v);
  return r - 1 < MIN_EFFECT ? `（與第二名 @${x.second.a.username} 的 ${x.second.v.toFixed(digits)} 差距不到 10%）` : "";
}

function listValues(accounts: CompareAccount[], get: (s: Summary) => number | null, digits = 1): string {
  return accounts
    .map((a) => {
      const v = get(a.summary);
      return `@${a.username} ${v === null ? "—" : digits ? v.toFixed(digits) : v.toLocaleString("zh-TW")}`;
    })
    .join("、");
}

export function buildConclusions(accounts: CompareAccount[]): Conclusion[] {
  const out: Conclusion[] = [];

  // 1. size-neutral engagement
  const eng = leaderAndRest(accounts, per1kFollowers);
  if (eng) {
    const r = ratio(eng.top.v, eng.last.v);
    const clear = r - 1 >= MIN_EFFECT;
    out.push({
      id: "per1k",
      title: clear ? `@${eng.top.a.username} 的內容效率最高` : "各帳號的內容效率差不多",
      evidence: clear
        ? `一般貼文每千粉絲互動 ${eng.top.v.toFixed(1)}，比 @${eng.last.a.username}（${eng.last.v.toFixed(1)}）${times(r)}${closeCall(eng)}。這個指標用中位數計算，已排除帳號大小與爆文的影響。`
        : `一般貼文每千粉絲互動：${listValues(accounts, per1kFollowers)}，差距不到 10%。這個指標用中位數計算，已排除帳號大小與爆文的影響。`,
      hypothesis: clear
        ? "可能是內容與受眾的契合度較高，或粉絲黏著度較好；也可能是粉絲數較少的帳號天生互動率較高（小帳號效應）。"
        : "以帳號大小換算後，各帳號一般貼文的吸引力相近；差異比較可能出在題材、留言互動或發文頻率。",
      verify: clear
        ? `檢視 @${eng.top.a.username} 互動最高的貼文主題與格式，選 1–2 種在其他帳號複製測試 2 週，比較每千粉絲互動是否提升。`
        : "參考下方的題材與討論度結論，挑一個差異最大的面向做 2 週測試。",
      strong: clear,
    });
  } else {
    const med = leaderAndRest(accounts, (s) => s.overview.median_likes);
    if (med) {
      const r = ratio(med.top.v, med.last.v);
      out.push({
        id: "median",
        title: r - 1 >= MIN_EFFECT ? `@${med.top.a.username} 的一般貼文表現最好` : "各帳號的一般貼文表現差不多",
        evidence: r - 1 >= MIN_EFFECT
          ? `每篇按讚中位數 ${med.top.v.toLocaleString("zh-TW")}，比 @${med.last.a.username}（${med.last.v.toLocaleString("zh-TW")}）${times(r)}。因缺少粉絲數，未排除帳號大小的影響。`
          : `每篇按讚中位數：${listValues(accounts, (x) => x.overview.median_likes, 0)}，差距不到 10%。因缺少粉絲數，未排除帳號大小的影響。`,
        hypothesis: "可能反映帳號規模差異，而不一定是內容品質差異。",
        verify: "取得粉絲數（或使用官方 API 的曝光數）後重新比較每千粉絲互動數。",
        strong: r - 1 >= MIN_EFFECT,
      });
    }
  }

  // 2. conversation
  const conv = leaderAndRest(accounts, repliesPer100Likes);
  if (conv) {
    const r = ratio(conv.top.v, conv.last.v);
    out.push({
      id: "conversation",
      title: r - 1 >= MIN_EFFECT ? `@${conv.top.a.username} 最能引發討論` : "各帳號引發討論的程度差不多",
      evidence: r - 1 >= MIN_EFFECT
        ? `每 100 個讚帶來 ${conv.top.v.toFixed(1)} 則留言，@${conv.last.a.username} 只有 ${conv.last.v.toFixed(1)} 則（${times(r)}）${closeCall(conv)}。`
        : `每 100 個讚的留言數：${listValues(accounts, repliesPer100Likes)}，差距不到 10%。`,
      hypothesis: "可能較常使用提問、徵求意見或有爭議性的開頭，讓讀者有理由留言，而不只是按讚。",
      verify: `在 @${conv.last.a.username} 的貼文結尾加入明確提問，連續 10 篇與前 10 篇比較每 100 個讚的留言數。`,
      strong: r - 1 >= MIN_EFFECT,
    });
  }

  // 3. frequency vs per-post performance (per 1k followers when possible, so account size does not decide it)
  const freq = leaderAndRest(accounts, postsPerWeek);
  if (freq) {
    const r = ratio(freq.top.v, freq.last.v);
    const perf = (s: Summary) => per1kFollowers(s) ?? s.overview.median_likes;
    const sized = per1kFollowers(freq.top.a.summary) !== null && per1kFollowers(freq.last.a.summary) !== null;
    const topPerf = perf(freq.top.a.summary);
    const lastPerf = perf(freq.last.a.summary);
    const gap = Math.abs(topPerf - lastPerf) / Math.max(Math.abs(lastPerf), 1e-9);
    const perfWord = sized ? "每千粉絲互動" : "每篇按讚中位數";
    const fmt = (v: number) => (sized ? v.toFixed(1) : v.toLocaleString("zh-TW"));
    const title = r - 1 < MIN_EFFECT ? "各帳號的發文頻率差不多"
      : gap < MIN_EFFECT ? `@${freq.top.a.username} 發得最勤，單篇表現和其他帳號差不多`
      : topPerf < lastPerf ? `@${freq.top.a.username} 發得最勤，但單篇表現較低` : `@${freq.top.a.username} 發得最勤，單篇表現也比較好`;
    out.push({
      id: "frequency",
      title,
      evidence: `每週約 ${freq.top.v.toFixed(1)} 篇，@${freq.last.a.username} 約 ${freq.last.v.toFixed(1)} 篇（${times(r)}）；${perfWord}分別為 ${fmt(topPerf)} 與 ${fmt(lastPerf)}。`,
      hypothesis: topPerf < lastPerf && gap >= MIN_EFFECT
        ? "高頻發文可能讓單篇觸及被分散，或內容品質較不平均。"
        : "受眾對高頻內容接受度高，頻率可能不是目前的瓶頸。",
      verify: "固定其他條件，將發文頻率調整 ±30% 維持 2 週，觀察每週總互動與單篇中位數的變化。",
      strong: r - 1 >= MIN_EFFECT,
    });
  }

  // 4. content topics: each account's strongest topic (topic labels can differ per account, so describe, don't match)
  const withTopics = accounts.filter((a) => a.summary.topics?.topics?.length && !topicsUnreliable(a.summary.topics));
  if (withTopics.length >= 2) {
    const bests = withTopics.map((a) => ({ a, t: bestTopic(a.summary) }));
    const found = bests.filter((x) => x.t);
    const labels = new Set(found.map((x) => x.t!.label));
    const evidence = bests
      .map(({ a, t }) => (t ? `@${a.username}：「${t.label}」${t.lift}×（${t.count} 篇，佔 ${Math.round(t.share * 100)}%）` : `@${a.username}：沒有明顯突出的題材`))
      .join("；");
    const weakest = bests.find((x) => !x.t) ?? bests[bests.length - 1];
    const source = found[0];
    out.push({
      id: "topics",
      title: !found.length ? "各帳號的題材表現都差不多"
        : labels.size === 1 && found.length === withTopics.length ? `「${[...labels][0]}」在各帳號都表現最好`
        : found.length === 1 ? `「${source.t!.label}」是 @${source.a.username} 最有效的題材` : "各帳號最有效的題材不同",
      evidence: `${evidence}。倍數＝該題材的互動中位數 ÷ 帳號一般水準，只列 ≥3 篇、高出 10% 以上的題材。`,
      hypothesis: "題材與受眾需求的契合度，可能是帳號表現差異的原因之一。",
      verify: source && weakest && weakest.a.jobId !== source.a.jobId
        ? `請 @${weakest.a.username} 試做「${source.t!.label}」題材 4 篇，2 週後比較每篇互動中位數。`
        : "維持各帳號的強項題材，並各挑一個新題材小量測試 4 篇。",
      strong: found.length > 0,
    });
  }

  return out;
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------
export function comparisonTable(accounts: CompareAccount[]): { columns: string[]; rows: Record<string, unknown>[] } {
  const cols = ["指標", ...accounts.map((a) => `@${a.username}`)];
  const row = (label: string, vals: unknown[]) => Object.fromEntries([["指標", label], ...vals.map((v, i) => [cols[i + 1], v])]);
  const rows = [
    row("分析篇數", accounts.map((a) => a.summary.overview.post_count)),
    row("資料期間", accounts.map((a) => `${a.summary.overview.date_from} ~ ${a.summary.overview.date_to}`)),
    row("資料來源", accounts.map((a) => a.source ?? "")),
    ...METRICS.map((m) => row(m.label, accounts.map((a) => {
      const v = m.get(a.summary);
      return v === null ? "" : Number(v.toFixed(2));
    }))),
    row("最佳貼文類型（≥3 篇）", accounts.map((a) => bestType(a.summary)?.label ?? "")),
    row("最常發文時段", accounts.map((a) => hourLabel(hourProfile(a.summary).peakHour))),
    row("互動最好時段（中位數，≥3 篇）", accounts.map((a) => bestTimeLabel(a))),
  ];
  return { columns: cols, rows };
}
