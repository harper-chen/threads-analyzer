import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blankOut, brandFit, breakdownFor, commercialShare, contentMatrix, fitLevel, kolProfiles, parseKeywords, quadrantOf,
  ruleBreakdown, stability,
} from "./marketing.ts";
import type { CompareAccount } from "./compare.ts";
import type { Summary, TopPost } from "./types.ts";

const topic = (label: string, count: number, share: number, lift: number, reliable = true) =>
  ({ label, count, share, lift, reliable, median_interactions: 10, avg_interactions: 10 });

test("quadrants follow the 10% noise rule", () => {
  assert.equal(quadrantOf(0.1, 1.8, 0.2), "grow");
  assert.equal(quadrantOf(0.4, 1.3, 0.2), "core");
  assert.equal(quadrantOf(0.4, 0.5, 0.2), "review");
  assert.equal(quadrantOf(0.1, 0.5, 0.2), "low");
  assert.equal(quadrantOf(0.4, 1.05, 0.2), "steady");
});

test("content matrix excludes 其他 and explains decisions", () => {
  const m = contentMatrix([
    topic("產品介紹", 20, 0.4, 0.6), topic("知識分享", 5, 0.1, 1.8), topic("生活共鳴", 15, 0.3, 1.0), topic("其他", 10, 0.2, 1.5),
  ]);
  assert.ok(m);
  assert.equal(m.points.length, 3);
  assert.equal(m.points.find((p) => p.label === "知識分享")?.quadrant, "grow");
  assert.equal(m.points.find((p) => p.label === "產品介紹")?.quadrant, "review");
  assert.match(m.decisions[0].text, /知識分享/);
  assert.ok(m.decisions.some((d) => d.text.includes("重新檢視")));
});

test("content matrix needs two named topics", () => {
  assert.equal(contentMatrix([topic("其他", 5, 1, 1), topic("A", 3, 0.5, 1)]), null);
  assert.equal(contentMatrix(undefined), null);
});

test("rule breakdown recognises hook, purpose and CTA", () => {
  const b = ruleBreakdown({ text: "你是不是也買了很多保養品？\n其實保養有三個小技巧\n1. 先清潔\n2. 再保濕\n你們都怎麼做？", post_type: "text_only" });
  assert.match(b.hook, /提問開場/);
  assert.equal(b.purpose, "知識分享");
  assert.match(b.form, /條列式/);
  assert.match(b.interaction, /結尾提問/);
  const promo = ruleBreakdown({ text: "新品限時優惠開跑，點擊連結下單", post_type: "with_link" });
  assert.match(promo.hook, /消息開場/);
  assert.equal(promo.purpose, "促銷導購");
  assert.match(promo.interaction, /導購/);
  assert.match(b.template, /^開頭「你是不是也＿＿＿？」/);
  assert.match(b.template, /結尾問「你們都怎麼做？」/);
  const tagged = ruleBreakdown({ text: "面試前一晚我都會做這三件事\n你們也會這樣嗎？ @friend_4 #求職", post_type: "mixed" });
  assert.match(tagged.interaction, /結尾提問/);
  assert.equal(tagged.template, "開頭「面試前一晚我都會做這＿件事」→ 接一兩句說明或個人經驗 → 結尾問「你們也會這樣嗎？」");
  const plain = ruleBreakdown({ text: "今天天氣很好", post_type: "text_only" });
  assert.match(plain.interaction, /沒有明確的互動設計/);
});

test("LLM breakdown wins per post, rules fill the gaps", () => {
  const post = { post_id: "p1", text: "今天天氣很好", post_type: "text_only" } as TopPost;
  assert.equal(breakdownFor(post, null).source, "rule_based");
  const b = breakdownFor(post, [{ post_id: "p1", hook: "LLM hook", tone: "輕鬆" }]);
  assert.equal(b.source, "llm");
  assert.equal(b.hook, "LLM hook");
  assert.equal(b.tone, "輕鬆");
  assert.match(b.interaction, /沒有明確/);
});

test("blankOut keeps the post's own sentence shape", () => {
  assert.equal(blankOut("離職前要準備的 5 份文件"), "離職前要準備的 ＿ 份文件");
  assert.equal(blankOut("不會寫程式也能做自動化"), "不會＿＿＿也能＿＿＿");
  assert.match(ruleBreakdown({ text: "不會寫程式也能做自動化", post_type: "text_only" }).hook, /反差開場/);
});

test("keyword helpers", () => {
  assert.deepEqual(parseKeywords("牙齒, 美白，口腔 牙齒"), ["牙齒", "美白", "口腔"]);
  assert.equal(brandFit(["我的牙齒", "晚餐", "美白心得", "電影"], ["牙齒", "美白"]), 0.5);
  assert.equal(brandFit([], ["牙齒"]), null);
  assert.equal(commercialShare(["品牌合作分享", "團隊合作很重要", "#ad 新品", "使用體驗心得"]), 0.5);
  assert.equal(fitLevel(0.25), "高");
  assert.equal(fitLevel(0.01), "低");
});

function account(id: string, followers: number, likes: number, medLikes: number, replies: number): CompareAccount {
  const summary = {
    overview: {
      post_count: 30, date_from: "2026-11-01", date_to: "2026-11-30", follower_count: followers,
      avg_likes: likes, avg_replies: replies, avg_reposts: 0, avg_quotes: 0, median_likes: medLikes, median_replies: replies,
      avg_views: null, avg_engagement_rate: 0, avg_engagement_rate_excl_outliers: 0, engagement_basis: "followers", engagement_definition: "",
    },
  } as unknown as Summary;
  return { jobId: id, username: id, source: "playwright", summary };
}

test("KOL profiles describe size vs efficiency trade-offs", () => {
  const accs = [account("big", 48_000, 680, 600, 22), account("niche", 8_600, 390, 100, 65)];
  const texts = { big: ["日常", "業配合作"], niche: ["牙齒保健", "美白心得", "牙齒"] };
  const [big, niche] = kolProfiles(accs, texts, ["牙齒", "美白"]);
  assert.ok(big.tags.includes("粉絲最多"));
  assert.match(big.verdict, /曝光/);
  assert.ok(niche.tags.includes("互動效率最高"));
  assert.ok(niche.tags.includes("依賴爆文"));
  assert.ok(niche.tags.includes("主題契合"));
  assert.equal(big.commercial, 0.5);
  assert.ok(Math.abs((stability(accs[0].summary) ?? 0) - 600 / 680) < 1e-9);
});

test("topic claims are suppressed when most posts are unclassified", async () => {
  const { topicsUnreliable } = await import("./marketing.ts");
  const t = (label: string, share: number) => ({ label, share, count: 1, lift: 1, reliable: true, median_interactions: 1, avg_interactions: 1 });
  assert.equal(topicsUnreliable({ source: "rule_based", summary: "", topics: [t("娛樂", 0.11), t("其他", 0.75)] }), true);
  assert.equal(topicsUnreliable({ source: "llm", summary: "", topics: [t("A", 0.8), t("其他", 0.2)] }), false);
  assert.equal(contentMatrix([t("A", 0.5), t("B", 0.5)])?.points.length, 2);
});
