import type { JobStatus, Summary } from "./types";

export const STATUS_LABEL: Record<JobStatus, string> = {
  queued: "排隊中",
  running: "分析中",
  done: "完成",
  failed: "失敗",
};

export const SOURCE_LABEL: Record<string, string> = {
  auto: "自動",
  playwright: "公開頁（Playwright）",
  api: "官方 API",
  mock: "Mock 測試資料",
  cache: "快取",
};

export const TYPE_LABEL: Record<string, string> = {
  text_only: "無連結／標籤",
  with_link: "含連結",
  with_hashtag: "含 hashtag",
  with_mention: "含標記（@）",
  mixed: "混合",
};

export function fmtRate(v: number | null | undefined, basis: Summary["overview"]["engagement_basis"]): string {
  if (v === null || v === undefined) return "—";
  return basis === "median" ? v.toFixed(2) : `${(v * 100).toFixed(2)}%`;
}

export function fmtNum(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return v.toLocaleString("zh-TW", { maximumFractionDigits: 1 });
}

export function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false });
}

/** Plain-language wording for text stored by older reports (English metric names, statistics jargon). */
export function plainText(text: string): string {
  return (text ?? "")
    .replace(/字數與加權互動的 Spearman 相關係數為 (-?[\d.]+)（(.+?)相關）/g, "字數與互動$2相關（相關係數 $1）")
    .replace(/平均 like 含爆文為/g, "平均按讚含爆文為")
    .replace(/、排除後為/g, "、不含爆文為")
    .replace(/含 mention/g, "含標記（@）")
    .replace(/\blikes?\b/gi, "按讚")
    .replace(/\breply\b|\breplies\b/gi, "留言")
    .replace(/\breposts?\b/gi, "轉發")
    .replace(/\bquotes?\b/gi, "引用");
}
