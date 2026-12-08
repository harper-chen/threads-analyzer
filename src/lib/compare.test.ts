import { test } from "node:test";
import assert from "node:assert/strict";
import {
  baselineWarnings, bestType, buildConclusions, comparisonTable, hourProfile, per1kFollowers, postsPerWeek,
  repliesPer100Likes, winners, type CompareAccount,
} from "./compare.ts";
import type { Bucket, Summary } from "./types.ts";

function bucket(key: string | number, label: string, count: number, rate: number | null, likes = 10): Bucket {
  return { key, label, count, avg_engagement_rate: rate, avg_likes: likes, avg_replies: 1 };
}

function summary(o: Partial<Summary["overview"]> & { types?: Bucket[]; hours?: Bucket[]; mock?: boolean }): Summary {
  return {
    overview: {
      post_count: 50, date_from: "2026-11-01", date_to: "2026-11-28", follower_count: 10_000,
      avg_likes: 100, avg_replies: 10, avg_reposts: 5, avg_quotes: 5, median_likes: 80, median_replies: 8,
      avg_views: null, avg_engagement_rate: 0.01, avg_engagement_rate_excl_outliers: 0.01,
      engagement_basis: "followers", engagement_definition: "", ...o,
    },
    post_types: o.types ?? [bucket("text_only", "純文字", 30, 0.02), bucket("with_link", "含連結", 20, 0.01)],
    time: { by_weekday: [], by_hour: o.hours ?? [bucket(9, "09", 3, 0.01, 50), bucket(21, "21", 5, 0.02, 120)], heatmap_weekday_hour: [] },
    meta: { username: "x", data_source: "playwright", is_mock: o.mock ?? false, post_count: o.post_count ?? 50 },
  } as unknown as Summary;
}

const acc = (username: string, s: Summary): CompareAccount => ({ jobId: username, username, source: "playwright", summary: s });

test("size-neutral and conversation metrics", () => {
  const s = summary({});
  assert.equal(per1kFollowers(s), 8.8); // (median likes 80 + median replies 8)/10000*1000
  assert.equal(repliesPer100Likes(s), 10);
  assert.equal(per1kFollowers(summary({ follower_count: null })), null);
  assert.equal(postsPerWeek(s), 12.5); // 50 posts over 28 days
});

test("winners ignore gaps under 10% and descriptive metrics", () => {
  assert.deepEqual(winners([10, 20, 15], "high"), [1]);
  assert.deepEqual(winners([100, 105], "high"), []); // 5% gap is noise
  assert.deepEqual(winners([null, 20, 5], "high"), [1]);
  assert.deepEqual(winners([1, 2], null), []);
});

test("baseline warnings flag unfair comparisons", () => {
  const w = baselineWarnings([
    acc("a", summary({ post_count: 55 })),
    acc("b", summary({ post_count: 20, follower_count: null, engagement_basis: "median" })),
  ]);
  assert.ok(w.some((x) => x.includes("篇數差異")));
  assert.ok(w.some((x) => x.includes("基準不同")));
  assert.ok(w.some((x) => x.includes("@b 沒有粉絲數")));
  assert.deepEqual(baselineWarnings([acc("a", summary({})), acc("b", summary({}))]), []);
});

test("content strategy helpers", () => {
  const s = summary({});
  assert.equal(bestType(s)?.label, "無連結／標籤");
  const h = hourProfile(s);
  assert.equal(h.peakHour, 21);
  assert.equal(h.counts.reduce((a, b) => a + b, 0), 8);
});

test("conclusions name the leader with evidence", () => {
  const a = acc("alpha", summary({ follower_count: 5_000, avg_replies: 30 }));
  const b = acc("beta", summary({ follower_count: 50_000, types: [bucket("text_only", "純文字", 5, 0.01), bucket("with_link", "含連結", 45, 0.02)] }));
  const c = buildConclusions([a, b]);
  const ids = c.map((x) => x.id);
  assert.deepEqual(ids, ["per1k", "conversation", "frequency"]);
  assert.match(c[0].title, /@alpha/);
  assert.ok(c[0].strong);
  assert.equal(c[2].title, "各帳號的發文頻率差不多");
  assert.ok(c.every((x) => x.evidence && x.hypothesis && x.verify));
});

test("comparison table has one column per account", () => {
  const t = comparisonTable([acc("a", summary({})), acc("b", summary({}))]);
  assert.deepEqual(t.columns, ["指標", "@a", "@b"]);
  assert.equal(t.rows[0]["@a"], 50);
});

test("topic conclusion names each account's strongest topic", () => {
  const t = (label: string, lift: number, count = 5) =>
    ({ label, lift, count, share: 0.2, reliable: count >= 3, median_interactions: 1, avg_interactions: 1 });
  const a = acc("alpha", { ...summary({}), topics: { source: "llm", summary: "", topics: [t("知識分享", 1.8), t("產品介紹", 0.6)] } });
  const b = acc("beta", { ...summary({}), topics: { source: "llm", summary: "", topics: [t("生活", 1.05), t("優惠", 2, 2)] } });
  const c = buildConclusions([a, b]).find((x) => x.id === "topics");
  assert.ok(c);
  assert.equal(c.title, "「知識分享」是 @alpha 最有效的題材");
  assert.match(c.evidence, /@beta：沒有明顯突出的題材/);
  assert.match(c.verify, /@beta 試做「知識分享」/);
});
