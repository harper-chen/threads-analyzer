export type JobStatus = "queued" | "running" | "done" | "failed";

export interface AnalysisJob {
  id: string;
  username: string;
  source_preference: "auto" | "playwright" | "api" | "mock";
  target_posts: number;
  status: JobStatus;
  data_source: "playwright" | "api" | "mock" | "cache" | null;
  error_message: string | null;
  warnings: string[];
  attempts: number;
  force_refresh: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  posts?: { count: number }[];
}

export interface Bucket {
  key: string | number;
  label: string;
  count: number;
  avg_engagement_rate: number | null;
  avg_likes: number;
  avg_replies: number;
}

export interface TopPost {
  post_id: string;
  url: string | null;
  local_time: string;
  text: string;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  views: number | null;
  engagement_rate: number;
  post_type: string;
  is_outlier: boolean;
}

export interface Observation {
  id: string;
  title: string;
  evidence: string;
  hypothesis: string;
  verify: string;
  strong?: boolean;
}

export interface GroupInfo {
  label: string;
  size: number;
  avg_likes: number;
  avg_replies: number;
  explanation: string;
  keywords: [string, number][];
  representative_posts: { post_id: string; url: string | null; local_time: string; text: string; likes: number; replies: number }[];
}

export interface Summary {
  overview: {
    post_count: number;
    date_from: string;
    date_to: string;
    follower_count: number | null;
    avg_likes: number;
    avg_replies: number;
    avg_reposts: number;
    avg_quotes: number;
    median_likes: number;
    median_replies: number;
    avg_views: number | null;
    avg_engagement_rate: number;
    avg_engagement_rate_excl_outliers: number;
    engagement_basis: "views" | "followers" | "median";
    engagement_definition: string;
  };
  outliers: { method: string; count: number; post_ids: string[] };
  top_posts: TopPost[];
  time: { by_weekday: Bucket[]; by_hour: Bucket[]; heatmap_weekday_hour: number[][] };
  length: { by_bucket: Bucket[]; spearman_char_vs_interactions: number | null };
  post_types: Bucket[];
  media_types?: (Bucket & { median_interactions?: number | null })[];
  topics?: {
    source: "llm" | "rule_based";
    summary: string;
    topics: {
      label: string;
      count: number;
      share: number;
      median_interactions: number;
      avg_interactions: number;
      lift: number;
      reliable: boolean;
      example?: { text: string; url: string | null; interactions: number };
    }[];
  };
  hashtags: { tag: string; count: number; avg_engagement_rate: number; lift?: number; reliable?: boolean }[];
  keywords: { keyword: string; count: number; avg_engagement_rate: number; median_engagement_rate?: number; lift: number; reliable?: boolean }[];
  groups: { skipped: boolean; reason?: string; method?: string; groups?: Record<"high" | "mid" | "low", GroupInfo> };
  cleaning: { raw_count: number; duplicates_removed: number; dropped_without_time: number; missing_fields: Record<string, number>; final_count: number; collected_count?: number; analyzed_count?: number };
  observations: Observation[];
  /** LLM structure breakdown of the top posts (newer reports only; rule-based fallback in the UI). */
  post_breakdown?: {
    source: "llm";
    items: { post_id: string; hook?: string; purpose?: string; pain_point?: string; structure?: string; tone?: string; cta?: string; template?: string }[];
  };
  meta: { username: string; data_source: string; is_mock: boolean; post_count: number };
  warnings: string[];
  timezone: string;
}

export interface Recommendation {
  title: string;
  rationale: string;
  kind?: string;
  verify: string;
  priority: string;
  timeline: string;
}

export interface AnalysisResult {
  job_id: string;
  summary: Summary;
  recommendations: Recommendation[];
  recommendation_source: "llm" | "rule_based";
}

export interface PostRow {
  post_id: string;
  url: string | null;
  published_at: string;
  text: string;
  views: number | null;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  engagement_rate: number | null;
  char_count: number;
  post_type: string;
  is_outlier: boolean;
}
