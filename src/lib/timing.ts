// Posting-time analysis from the stored posts, using medians so one viral post
// cannot make a time slot look like the best one. Unit-tested in timing.test.ts.

export interface TimedPost {
  published_at: string;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
}

/** Same four bands as the worker's observations, so the report never contradicts itself. */
export const HOUR_BANDS: [string, number, number][] = [
  ["清晨 00–05", 0, 5],
  ["早上 06–11", 6, 11],
  ["下午 12–17", 12, 17],
  ["晚上 18–23", 18, 23],
];
export const MIN_BAND_N = 3;
const WEEKDAYS = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];
const WEEKDAY_KEY: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

export const interactions = (p: TimedPost) => (p.likes ?? 0) + (p.replies ?? 0) + (p.reposts ?? 0) + (p.quotes ?? 0);

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

function parts(iso: string, tz: string): { hour: number; weekday: number } | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(d);
    const hour = Number(f.find((x) => x.type === "hour")?.value) % 24;
    const weekday = WEEKDAY_KEY[f.find((x) => x.type === "weekday")?.value ?? ""];
    return Number.isNaN(hour) || weekday === undefined ? null : { hour, weekday };
  } catch {
    return null;
  }
}

export type BandVerdict = "值得優先測試" | "一般" | "偏低" | "樣本不足" | "沒有發文";

export interface BandStat {
  label: string;
  count: number;
  median: number | null;
  lift: number | null;
  verdict: BandVerdict;
}

export function timeBands(posts: TimedPost[], tz = "Asia/Taipei"): BandStat[] {
  const timed = posts.map((p) => ({ p, t: parts(p.published_at, tz) })).filter((x) => x.t !== null);
  const overall = median(timed.map((x) => interactions(x.p))) || 0;
  return HOUR_BANDS.map(([label, from, to]) => {
    const vals = timed.filter((x) => x.t!.hour >= from && x.t!.hour <= to).map((x) => interactions(x.p));
    const med = median(vals);
    const lift = med !== null && overall > 0 ? Math.round((med / overall) * 100) / 100 : null;
    let verdict: BandVerdict = "一般";
    if (!vals.length) verdict = "沒有發文";
    else if (vals.length < MIN_BAND_N) verdict = "樣本不足";
    else if (lift !== null && lift >= 1.1) verdict = "值得優先測試";
    else if (lift !== null && lift <= 0.9) verdict = "偏低";
    return { label, count: vals.length, median: med, lift, verdict };
  });
}

/** The band worth testing first: ≥3 posts and ≥10% above the account's usual (median). */
export function bestBand(bands: BandStat[]): BandStat | null {
  return [...bands].filter((b) => b.verdict === "值得優先測試").sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0))[0] ?? null;
}

export function bandTakeaway(bands: BandStat[]): string {
  const best = bestBand(bands);
  const thin = bands.filter((b) => b.verdict === "樣本不足").map((b) => b.label.split(" ")[0]);
  const note = thin.length ? `${thin.join("、")}的貼文不到 ${MIN_BAND_N} 篇，暫不判斷。` : "";
  if (!best) return `各時段的互動中位數差距不到 10%，發文時段不是目前的主要因素。${note}`;
  return `${best.label} 每篇互動中位數約 ${Math.round(best.median ?? 0).toLocaleString("zh-TW")}，是帳號一般水準的 ${best.lift}×（${best.count} 篇），值得優先測試。${note}`;
}

export function weekdayMedians(posts: TimedPost[], tz = "Asia/Taipei"): { label: string; count: number; median: number | null }[] {
  const timed = posts.map((p) => ({ p, t: parts(p.published_at, tz) })).filter((x) => x.t !== null);
  return WEEKDAYS.map((label, i) => {
    const vals = timed.filter((x) => x.t!.weekday === i).map((x) => interactions(x.p));
    return { label, count: vals.length, median: median(vals) };
  });
}
