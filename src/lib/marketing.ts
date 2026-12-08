// Marketing-decision helpers: content investment matrix, top-post breakdown and KOL evaluation.
// Pure functions (unit-tested in marketing.test.ts). Everything here works on data that
// existing reports already contain, so old reports get these views without a re-run.
import { per1kFollowers, postsPerWeek, repliesPer100Likes, type CompareAccount } from "./compare.ts";
import type { Summary, TopPost } from "./types.ts";

const OTHER = "其他";
const UP = 1.1; // same 10% noise rule as the rest of the report
const DOWN = 0.9;

// ---------------------------------------------------------------------------
// 1. content investment matrix
// ---------------------------------------------------------------------------
export type Quadrant = "grow" | "core" | "review" | "low" | "steady";

export const QUADRANT_LABEL: Record<Quadrant, string> = {
  grow: "值得加碼",
  core: "主力強項",
  review: "重新檢視",
  low: "低優先",
  steady: "表現一般",
};

export interface MatrixPoint {
  label: string;
  count: number;
  share: number;
  lift: number;
  reliable: boolean;
  quadrant: Quadrant;
}

export interface ContentMatrix {
  points: MatrixPoint[];
  avgShare: number;
  decisions: { quadrant: Quadrant; text: string; reliable: boolean }[];
}

type TopicStat = NonNullable<Summary["topics"]>["topics"][number];

/** Keyword fallback that left most posts unclassified: topic-level claims would be misleading. */
export function topicsUnreliable(topics: Summary["topics"] | undefined | null): boolean {
  if (!topics?.topics?.length) return false;
  const other = topics.topics.filter((t) => t.label === OTHER).reduce((n, t) => n + t.share, 0);
  return other >= 0.5;
}

export function quadrantOf(share: number, lift: number, avgShare: number): Quadrant {
  if (lift >= UP) return share < avgShare ? "grow" : "core";
  if (lift <= DOWN) return share >= avgShare ? "review" : "low";
  return "steady";
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Topic share (x) vs relative performance (y). "其他" is excluded: it is not a content choice. */
export function contentMatrix(topics: TopicStat[] | undefined | null): ContentMatrix | null {
  const named = (topics ?? []).filter((t) => t.label !== OTHER && t.count > 0 && Number.isFinite(t.lift));
  if (named.length < 2) return null;
  const avgShare = named.reduce((n, t) => n + t.share, 0) / named.length;
  const points: MatrixPoint[] = named.map((t) => ({
    label: t.label, count: t.count, share: t.share, lift: t.lift, reliable: t.reliable,
    quadrant: quadrantOf(t.share, t.lift, avgShare),
  }));

  const decisions: ContentMatrix["decisions"] = [];
  const caveat = (p: MatrixPoint) => (p.reliable ? "" : "（篇數少，建議先小量測試）");
  for (const p of [...points].sort((a, b) => b.lift - a.lift)) {
    if (p.quadrant === "grow") {
      decisions.push({ quadrant: p.quadrant, reliable: p.reliable,
        text: `「${p.label}」只佔 ${pct(p.share)} 的貼文，互動卻是帳號一般水準的 ${p.lift}×，值得增加測試${caveat(p)}。` });
    } else if (p.quadrant === "core") {
      decisions.push({ quadrant: p.quadrant, reliable: p.reliable,
        text: `「${p.label}」發文多（${pct(p.share)}）表現也好（${p.lift}×），是目前的主力題材，維持即可${caveat(p)}。` });
    }
  }
  for (const p of [...points].sort((a, b) => a.lift - b.lift)) {
    if (p.quadrant === "review") {
      decisions.push({ quadrant: p.quadrant, reliable: p.reliable,
        text: `「${p.label}」佔了 ${pct(p.share)} 的貼文，互動只有一般水準的 ${p.lift}×，建議重新檢視呈現方式${caveat(p)}。` });
    }
  }
  for (const p of points) {
    if (p.quadrant === "low" && p.reliable) {
      decisions.push({ quadrant: p.quadrant, reliable: p.reliable,
        text: `「${p.label}」篇數不多（${pct(p.share)}），互動也偏低（${p.lift}×），目前不必優先投入。` });
    }
  }
  if (!decisions.length) {
    decisions.push({ quadrant: "steady", reliable: true, text: "各主題的互動表現差異都不到 10%，目前題材不是影響互動的主要因素。" });
  }
  return { points, avgShare, decisions };
}

// ---------------------------------------------------------------------------
// 2. top-post breakdown (rule-based; an LLM version from the worker is preferred when present)
// ---------------------------------------------------------------------------
export interface PostBreakdown {
  hook: string;
  purpose: string;
  form: string;
  interaction: string;
  template: string;
  source: "llm" | "rule_based";
  painPoint?: string;
  tone?: string;
}

export type LlmBreakdownItem = {
  post_id: string;
  hook?: string;
  purpose?: string;
  pain_point?: string;
  structure?: string;
  tone?: string;
  cta?: string;
  template?: string;
};

const has = (text: string, words: string[]) => words.some((w) => text.includes(w));

const KNOWLEDGE = ["方法", "技巧", "教學", "整理", "步驟", "原因", "為什麼", "秘訣", "攻略", "懶人包", "注意", "建議", "知識"];
const PROMO = ["優惠", "折扣", "限時", "下單", "購買", "團購", "開賣", "特價", "免運", "折扣碼", "買一送一", "預購"];
const NEWS = ["新品", "上市", "活動", "公告", "登場", "開幕", "聯名", "抽獎", "快訊", "預告", "首映", "上映", "確定", "官方", "釋出", "曝光"];
const INVITE = ["留言", "告訴我", "分享", "tag", "標記", "你們呢", "大家呢", "投票", "選哪"];
const BUY = ["連結", "點擊", "下單", "購買", "折扣碼", "私訊", "官網", "前往"];

export function firstSentence(text: string): string {
  const t = (text || "").trim();
  const m = t.match(/^[^。！？!?\n]*[。！？!?]?/);
  return (m ? m[0] : t).slice(0, 40);
}

/** Blank out the replaceable specifics of a sentence (numbers, "不會X也能Y" contrasts, quoted names). */
export function blankOut(sentence: string): string {
  let t = sentence.trim().replace(/(\s*[@#][^\s@#，。！？!?、《》「」『』()（）]+)+$/u, "").replace(/[@#][^\s@#，。！？!?、《》「」『』()（）]+/gu, "＿＿＿").trim();
  t = t.replace(/\d+(\.\d+)?/g, "＿");
  t = t.replace(/[一二三四五六七八九十兩]+(?=\s*(個|種|招|件|步|點|份|天|年|次|款|樣|週|分鐘|小時))/g, "＿");
  t = t.replace(/^不(會|用|需要|必)(.+?)也(能|可以|會)(.+?)([。！!？?]?)$/u, "不$1＿＿＿也$3＿＿＿$5");
  t = t.replace(/^你是不是也(.+?)([？?])/u, "你是不是也＿＿＿$2");
  t = t.replace(/[「『][^」』]+[」』]/gu, "「＿＿＿」");
  return t;
}

export function ruleBreakdown(post: Pick<TopPost, "text" | "post_type">): PostBreakdown {
  const text = (post.text || "").trim();
  const opening = firstSentence(text);
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const listLines = lines.filter((l) => /^(\d+[.、)]|[•\-–・✅✔️👉▶︎]|[①-⑩])/u.test(l)).length;
  // ignore trailing @mentions, #hashtags and emoji when checking for a closing question
  const tail = text.replace(/(\s|[@#]\S+|\p{Extended_Pictographic}|\uFE0F)+$/u, "");
  const endsWithQuestion = /[?？]$/.test(tail) || (lines.length > 1 && /[?？]/.test(lines[lines.length - 1]));

  let hook: string;
  let hookKind: "question" | "number" | "news" | "dialogue" | "emotion" | "statement" | "contrast";
  if (/^不(會|用|需要|必).+也(能|可以|會)/u.test(opening)) {
    hookKind = "contrast"; hook = "反差開場：打破「一定要先會什麼」的門檻，讓讀者覺得自己也做得到。";
  } else if (/[?？]/.test(opening) || has(opening, ["是不是", "有沒有", "你也", "妳也"])) {
    hookKind = "question"; hook = "提問開場：用讀者常見的經驗或困擾發問，引發共鳴。";
  } else if (/\d|[一二三四五六七八九十兩]\s*(個|種|招|件|步|點|大)/.test(opening)) {
    hookKind = "number"; hook = "數字開場：用具體數字讓內容看起來好吸收。";
  } else if (has(opening, NEWS) || has(opening, PROMO)) {
    hookKind = "news"; hook = "消息開場：第一句就說出新品、活動或優惠。";
  } else if (has(opening, ["你", "妳", "大家"])) {
    hookKind = "dialogue"; hook = "對話式開場：直接對讀者說話，拉近距離。";
  } else if (/[!！]|\p{Extended_Pictographic}/u.test(opening)) {
    hookKind = "emotion"; hook = "情緒開場：用驚嘆或表情符號帶出情緒。";
  } else {
    hookKind = "statement"; hook = "陳述開場：直接說出觀點或故事。";
  }

  const purpose = has(text, PROMO) ? "促銷導購" : has(text, NEWS) ? "品牌消息" : has(text, KNOWLEDGE) ? "知識分享"
    : has(text, ["我", "今天", "日常", "最近"]) ? "生活共鳴" : "觀點分享";

  const len = [...text].length;
  const formParts = [
    listLines >= 2 ? "條列式整理" : lines.length >= 4 ? "分段短句" : len <= 50 ? "一句話短文" : len > 150 ? "長文敘事" : "中篇短文",
    `約 ${len} 字`,
  ];
  if (post.post_type === "with_link") formParts.push("附連結");
  if (post.post_type === "with_hashtag") formParts.push("使用 hashtag");

  const ctas: string[] = [];
  if (endsWithQuestion) ctas.push("結尾提問，邀請讀者留言");
  if (has(text.toLowerCase(), INVITE)) ctas.push("明確邀請互動");
  if (has(text, BUY)) ctas.push("導購行動呼籲");
  const interaction = ctas.length ? ctas.join("、") + "。" : "沒有明確的互動設計，可測試在結尾加入提問。";

  // Template = this post's own opening and closing with the specifics blanked out,
  // so the suggested copy structure always matches the original post.
  const closing = lines.length > 1 ? lines[lines.length - 1].replace(/(\s|[@#]\S+)+$/u, "") : "";
  const body = listLines >= 2 ? "中間條列重點" : lines.length >= 3 ? "中間分段補充細節" : "接一兩句說明或個人經驗";
  const ending = endsWithQuestion && closing && closing !== opening ? `結尾問「${blankOut(closing)}」`
    : endsWithQuestion ? "結尾留一個問題" : "結尾加一句提問，例如「你們會怎麼做？」";
  const template = `開頭「${blankOut(opening)}」→ ${body} → ${ending}`;

  return { hook, purpose, form: formParts.join("・"), interaction, template, source: "rule_based" };
}

/** LLM fields win when the worker produced them for this post; any missing field falls back to the rules. */
export function breakdownFor(post: TopPost, llmItems: LlmBreakdownItem[] | undefined | null): PostBreakdown {
  const rule = ruleBreakdown(post);
  const llm = (llmItems ?? []).find((x) => x.post_id === post.post_id);
  if (!llm) return rule;
  return {
    hook: llm.hook || rule.hook,
    purpose: llm.purpose || rule.purpose,
    form: llm.structure || rule.form,
    interaction: llm.cta || rule.interaction,
    template: llm.template || rule.template,
    painPoint: llm.pain_point || undefined,
    tone: llm.tone || undefined,
    source: "llm",
  };
}

// ---------------------------------------------------------------------------
// 3. KOL evaluation (multi-account)
// ---------------------------------------------------------------------------
// Only explicit sponsorship wording: everyday words like 「團隊合作」「使用體驗」 must not count.
const COMMERCIAL = ["業配", "贊助", "工商", "品牌合作", "合作邀約", "合作款", "聯名合作", "折扣碼", "優惠碼", "專屬碼", "團購", "#ad", "#sponsored", "#合作", "#業配", "公關品", "本篇為合作"];

export function parseKeywords(raw: string | undefined | null): string[] {
  return [...new Set((raw ?? "").split(/[,，、\s]+/).map((w) => w.trim()).filter(Boolean))].slice(0, 20);
}

/** Share of posts that look like paid / brand-partnership content (keyword rules, needs human check). */
export function commercialShare(texts: string[]): number | null {
  if (!texts.length) return null;
  return texts.filter((t) => has((t || "").toLowerCase(), COMMERCIAL)).length / texts.length;
}

/** Share of posts mentioning at least one brand keyword. */
export function brandFit(texts: string[], keywords: string[]): number | null {
  if (!texts.length || !keywords.length) return null;
  const kws = keywords.map((k) => k.toLowerCase());
  return texts.filter((t) => has((t || "").toLowerCase(), kws)).length / texts.length;
}

export const fitLevel = (v: number | null) => (v === null ? "—" : v >= 0.2 ? "高" : v >= 0.05 ? "中" : "低");

/** Median ÷ mean likes: close to 1 = steady posts; low = a few viral posts carry the average. */
export function stability(s: Summary): number | null {
  const { avg_likes: avg, median_likes: med } = s.overview;
  return avg > 0 ? Math.min(1, med / avg) : null;
}

export const stabilityLevel = (v: number | null) => (v === null ? "—" : v >= 0.6 ? "穩定" : v >= 0.4 ? "普通" : "依賴爆文");

export interface KolProfile {
  jobId: string;
  username: string;
  followers: number | null;
  per1k: number | null;
  medianLikes: number;
  medianReplies: number;
  replyRatio: number | null;
  perWeek: number;
  stability: number | null;
  commercial: number | null;
  fit: number | null;
  tags: string[];
  verdict: string;
}

function topIndex(values: (number | null)[]): number | null {
  const valid = values.map((v, i) => [v, i] as const).filter(([v]) => v !== null && !Number.isNaN(v)) as [number, number][];
  if (valid.length < 2) return null;
  const sorted = [...valid].sort((a, b) => b[0] - a[0]);
  // only call it a lead when it is ≥10% ahead of the runner-up
  return sorted[0][0] >= sorted[1][0] * UP ? sorted[0][1] : null;
}

export function kolProfiles(accounts: CompareAccount[], textsByJob: Record<string, string[]>, keywords: string[]): KolProfile[] {
  const per1k = accounts.map((a) => per1kFollowers(a.summary));
  const followers = accounts.map((a) => a.summary.overview.follower_count);
  const replies = accounts.map((a) => repliesPer100Likes(a.summary));
  const topEff = topIndex(per1k);
  const largest = topIndex(followers);
  const topTalk = topIndex(replies);

  return accounts.map((a, i) => {
    const texts = textsByJob[a.jobId] ?? [];
    const stab = stability(a.summary);
    const commercial = commercialShare(texts);
    const fit = brandFit(texts, keywords);
    const tags: string[] = [];
    const lines: string[] = [];

    if (largest === i && topEff === i) lines.push("兼具粉絲規模與互動效率，可優先評估。");
    else if (largest === i && topEff !== null) lines.push("粉絲規模最大，但每千粉絲互動相對較低，較適合以曝光為目標的合作。");
    else if (largest === i) lines.push("粉絲規模最大，互動效率和其他帳號差不多，適合同時追求曝光與互動的合作。");
    else if (topEff === i) lines.push("粉絲規模不是最大，但互動效率最高，可評估利基型或口碑型合作。");
    if (largest === i) tags.push("粉絲最多");
    if (topEff === i) tags.push("互動效率最高");
    if (topTalk === i) { tags.push("討論最熱烈"); lines.push("留言討論最活躍，適合需要話題或口碑的合作。"); }
    if (stab !== null && stab < 0.4) { tags.push("依賴爆文"); lines.push("互動多來自少數爆文，建議看更長期間的資料再決定。"); }
    else if (stab !== null && stab >= 0.6) tags.push("表現穩定");
    if (commercial !== null && commercial > 0.3) { tags.push("業配比例高"); lines.push(`近期約 ${pct(commercial)} 的貼文像是商業合作，需留意粉絲對業配的接受度。`); }
    if (fit !== null && fit >= 0.2) { tags.push("主題契合"); lines.push("內容常提到品牌相關主題，契合度高。"); }
    else if (fit !== null && fit < 0.05) lines.push("內容很少提到品牌相關主題，需確認受眾是否相符。");
    if (!lines.length) lines.push("各項指標接近其他帳號，可列為備選名單。");

    return {
      jobId: a.jobId, username: a.username, followers: followers[i], per1k: per1k[i],
      medianLikes: a.summary.overview.median_likes, medianReplies: a.summary.overview.median_replies,
      replyRatio: replies[i], perWeek: postsPerWeek(a.summary), stability: stab, commercial, fit, tags,
      verdict: lines.join(""),
    };
  });
}
