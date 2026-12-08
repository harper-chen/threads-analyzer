# PRD：Threads 帳號貼文分析工具（Threads Analyzer）

| 項目 | 內容 |
|---|---|
| 版本 | v1.1（開發中變更已同步，見第 9 節） |
| 狀態 | v1.0 於開發前完成並自我審查範圍、優先級與驗收標準後開始開發；v1.1 同步開發中的需求變更 |
| 變更規則 | 開發中任何新增／變更需求，需同步更新本文件第 2、6、8 節 |

---

## 1. 產品目標與問題定義

### 1.1 要解決的問題
內容團隊想知道某個 Threads 帳號「什麼樣的貼文表現好、什麼時候發最好、下一步該怎麼調整」，但目前只能人工滑貼文、手抄數字，費時又無法比較。

### 1.2 目標使用者
- **內容企劃／社群小編**：想知道自家或競品帳號的高互動內容特徵。
- **行銷主管**：想看總覽指標、多帳號比較，並拿到可執行的建議。

### 1.3 使用情境
1. 小編輸入競品帳號 `@brand_x`，5 分鐘內看到近 30+ 篇貼文的互動分析與 Top posts。
2. 主管同時比較 3 個帳號的平均互動與發文節奏，匯出 CSV 放進週報。
3. 擁有自己帳號 API 權杖的使用者，用官方 API 取得含「曝光數」的完整數據。

### 1.4 成功指標
- 建立任務到報告完成 ≤ 5 分鐘（30 篇貼文、快取未命中）。
- 報告至少包含：總覽指標、Top 5、≥2 張圖表、≥3 點有數據依據的觀察。
- 不同使用者之間 0 筆資料互相可讀（RLS 測試通過）。

### 1.5 不處理範圍（Out of scope）
- 不登入任何 Threads／Instagram 帳號爬取，不繞過登入牆、驗證碼或速率限制。
- 不抓取留言內容、私人帳號、限時動態、圖片／影片內容辨識。
- 不提供排程自動發文、即時監控或通知。
- 公開頁面無法取得「曝光數」，僅官方 API（帳號擁有者本人授權）可取得；不嘗試以其他方式推估真實曝光。

---

## 2. 功能描述

| # | 功能 | 目的 | 觸發條件 | 輸入 | 處理流程 | 輸出 | 使用者可見狀態 |
|---|---|---|---|---|---|---|---|
| F1 | 註冊／登入 | 保護報告，只有本人可看 | 進入任何 `/dashboard`、`/jobs/*`、`/compare` 路徑 | Email+密碼，或 Email（Magic Link） | Supabase Auth 驗證 → 寫入 session cookie → 首次登入觸發器建立 `profiles` | 導向 `/dashboard` | 登入中／錯誤訊息／「請到信箱點擊連結」 |
| F2 | 建立分析任務 | 開始分析某帳號 | 使用者在 Dashboard 送出表單 | username 或 `threads.com/@xxx` URL、資料來源偏好（auto／playwright／api／mock）、目標篇數（預設 30） | 正規化 username → 檢查重複進行中任務 → 新增 `analysis_jobs`（status=`queued`） | 任務列 | `queued` 等待中 |
| F3 | 資料取得（Worker） | 取得 ≥30 篇貼文 | Worker 輪詢到 `queued` 任務 | job | 查快取（TTL 6 小時）→ 依序嘗試 Playwright → 官方 API → mock fallback；每步 retry 3 次（指數退避）並記錄 log | `posts` 資料、`jobs.data_source` | `running` 抓取中／`fallback` 標記 |
| F4 | 資料清理 | 讓資料可分析 | F3 完成 | 原始貼文 | 去重（post_id／URL）→ 缺值處理 → 時間轉 Asia/Taipei → 文字特徵（字數、hashtag、mention、URL、emoji、問句） | 清理後貼文 + 清理報告（移除幾筆、缺什麼） | 報告「資料品質」區塊 |
| F5 | 數據分析 | 產出指標 | F4 完成 | 清理後貼文 | 平均／中位數 like、reply、repost；互動率；Top 5；星期×小時分布；字數 vs 互動；關鍵字／hashtag；貼文類型；IQR 異常值 | `analysis_results.summary`（JSON） | — |
| F6 | 三群組 NLP 分析 | 解釋成功／失敗原因 | F5 完成 | 貼文 like、reply | 依 like 與 reply 百分位平均分數切「高／中／低互動」三組；每組取 3–5 篇代表貼文；對三組用**同一套**特徵抽取（字數、問句、CTA、hashtag、emoji、連結、情緒詞）+ TF-IDF 關鍵詞比較 | 每組特徵差異與原因說明 | 報告「群組分析」區塊 |
| F7 | LLM 策略建議 | 把數據轉成可執行建議 | F5、F6 完成 | 彙總 JSON（不送原始個資） | 有 `ANTHROPIC_API_KEY`／`OPENAI_API_KEY` 時呼叫 LLM；無或失敗時用規則式建議 | 3–5 點建議（含驗證方法、優先序） | 標示「LLM 產生」或「規則式產生」 |
| F8 | 查看報告 | 看分析結果 | 點擊任務 | job id | 讀取 `analysis_results`、`posts`（RLS 僅本人） | 總覽、Top posts、≥2 圖表、觀察、建議 | `done`／`failed` + 錯誤原因 |
| F9 | 重跑任務 | 更新資料 | 點「重跑」 | job id、是否略過快取 | 狀態改回 `queued`、attempts+1、清除舊 posts/results | 新報告 | `queued` |
| F10 | 刪除任務 | 清理資料 | 點「刪除」並確認 | job id | 刪除 job，cascade 刪除 posts、results | — | 列表移除 |
| F11 | 多帳號比較 | 比較競品 | 勾選 2–4 個 `done` 任務 | job ids | 讀取各任務 summary | 並排指標表 + 比較長條圖 | — |
| F12 | 匯出 | 帶走資料 | 點 CSV／JSON | job id、format | Route handler 以使用者 session 查詢（受 RLS 保護） | `posts.csv`／`report.json` 下載 | — |

---

## 3. 使用者流程

```mermaid
flowchart TD
  A[開啟網站] --> B{已登入?}
  B -- 否 --> C[登入頁：Email+密碼 / Magic Link]
  C --> D[Dashboard]
  B -- 是 --> D
  D --> E[輸入 username/URL 建立任務]
  E --> F{同帳號已有進行中任務?}
  F -- 是 --> G[提示：已在排隊中]
  F -- 否 --> H[(analysis_jobs: queued)]
  H --> I[Worker 取件 → running]
  I --> J{快取命中?}
  J -- 是 --> L[清理]
  J -- 否 --> K[Playwright → API → mock fallback]
  K --> L --> M[分析 + 三群組 NLP + LLM 建議]
  M --> N[(posts + analysis_results, status=done)]
  N --> O[查看報告]
  O --> P[匯出 CSV/JSON]
  O --> Q[多帳號比較]
  O --> R[重跑 / 刪除]
```

**User stories**
- 身為小編，我想輸入帳號網址就開始分析，這樣不用手動整理資料。
- 身為小編，我想知道高互動和低互動貼文差在哪，這樣下篇貼文知道怎麼寫。
- 身為主管，我想並排比較多個帳號並匯出，這樣可以放進週報。
- 身為使用者，我不希望別人看到我分析了哪些帳號。

---

## 4. 資料與權限

### 4.1 資料表

**profiles**（使用者資料）
| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | uuid PK, FK → auth.users.id | ✓ | 與 Auth 使用者一對一 |
| email | text | ✓ | |
| display_name | text | | |
| created_at | timestamptz | ✓ | default now() |

**analysis_jobs**（分析任務）
| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | uuid PK | ✓ | |
| user_id | uuid FK → profiles.id | ✓ | 擁有者 |
| username | text | ✓ | 正規化後（小寫、無 @） |
| source_preference | text | ✓ | auto / playwright / api / mock |
| target_posts | int | ✓ | 30–200，預設 30 |
| status | text | ✓ | queued / running / done / failed |
| data_source | text | | 實際使用來源（playwright / api / mock / cache） |
| error_message | text | | 失敗原因（給使用者看） |
| attempts | int | ✓ | 重跑次數 |
| force_refresh | bool | ✓ | 是否略過快取 |
| created_at / started_at / finished_at | timestamptz | | |

唯一限制：`(user_id, username)` 在 status ∈ {queued, running} 時唯一（防重複任務）。

**posts**（貼文資料）
| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | bigserial PK | ✓ | |
| job_id | uuid FK → analysis_jobs.id ON DELETE CASCADE | ✓ | |
| user_id | uuid | ✓ | 冗餘欄位，方便 RLS |
| post_id | text | ✓ | Threads 貼文 id／code；`(job_id, post_id)` 唯一 |
| url | text | | |
| published_at | timestamptz | ✓ | UTC 儲存，顯示 Asia/Taipei |
| text | text | | 可為空（純圖片） |
| views | int | | 公開頁取不到 → NULL |
| likes / replies / reposts / quotes | int | ✓ | 缺值補 0，並記於 `missing_fields` |
| char_count / hashtag_count / mention_count / url_count | int | ✓ | 衍生欄位 |
| post_type | text | ✓ | text_only / with_link / with_hashtag / with_mention / mixed |
| engagement_group | text | | high / mid / low |
| is_outlier | bool | ✓ | IQR 判定 |
| missing_fields | text[] | | |

**analysis_results**（彙總分析結果）
| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| job_id | uuid PK, FK ON DELETE CASCADE | ✓ | 一任務一結果 |
| user_id | uuid | ✓ | |
| summary | jsonb | ✓ | 總覽、分布、Top posts、群組 NLP、觀察 |
| recommendations | jsonb | ✓ | 建議清單 |
| recommendation_source | text | ✓ | llm / rule_based |
| created_at | timestamptz | ✓ | |

**scrape_cache**（Worker 專用快取）
| 欄位 | 型別 | 說明 |
|---|---|---|
| username | text PK | |
| source | text | |
| payload | jsonb | 原始貼文 |
| fetched_at | timestamptz | TTL 判斷 |

### 4.2 資料來源
- Playwright：`https://www.threads.com/@{username}` 公開頁（未登入），攔截頁面自身載入的 JSON。
- 官方 Threads API：`graph.threads.net`，僅限權杖擁有者本人帳號，可取得 views。
- Mock：以 username 為種子產生的可重現假資料，**必定標示為 mock**。

### 4.3 權限（RLS）
| 表 | 一般使用者（authenticated） | Worker（service role） |
|---|---|---|
| profiles | 只能 select/update 自己 | 全部 |
| analysis_jobs | 只能 select/insert/update/delete `user_id = auth.uid()`；insert 時不可指定別人 | 全部 |
| posts | 只能 select 自己的 | 讀寫 |
| analysis_results | 只能 select 自己的 | 讀寫 |
| scrape_cache | 無任何權限 | 讀寫 |

匿名（anon）使用者對所有表無權限。

---

## 5. 例外情境

| 情境 | 偵測方式 | 使用者看到的訊息 | 系統行為 |
|---|---|---|---|
| 登入失敗 | Supabase Auth 回傳錯誤 | 「Email 或密碼錯誤，請再試一次」 | 不建立 session，可重試 |
| Magic Link 過期 | callback 回傳錯誤 | 「登入連結已失效，請重新寄送」 | 回登入頁 |
| 輸入格式錯誤 | username 正規表達式 `^[a-z0-9._]{1,30}$` | 「請輸入有效的 Threads 帳號或網址」 | 不建立任務 |
| 帳號不存在 | 頁面 404／API 錯誤 | 「找不到此帳號，請確認拼字」 | job=failed，不 fallback mock（避免誤導） |
| 私人帳號／登入牆 | 頁面無貼文資料 | 「此帳號無法公開讀取，已改用 ○○ 資料」 | 依序 fallback；全部失敗則 failed |
| 資料不足（<30 篇） | 清理後筆數 | 「僅取得 N 篇，分析結果信心較低」 | 仍完成分析，報告顯示警示；<5 篇則 failed |
| 爬取受阻（逾時、429、選擇器失效） | 例外類型 | 「公開頁暫時無法讀取」 | retry 3 次（2s、4s、8s）→ 下一來源 |
| 欄位缺失 | 欄位為 None | 報告「資料品質」列出 | 計數補 0、views 保持 NULL、記錄 missing_fields |
| API 逾時 | timeout 20s | 同上 | retry → fallback |
| 重複任務 | 唯一索引衝突 | 「此帳號已有進行中的任務」 | 不新增 |
| 分析失敗 | 例外 | 「分析失敗：{原因}，可按重跑」 | job=failed、寫 error_message、log 完整 traceback |
| LLM 失敗／無金鑰 | 例外或無環境變數 | 建議區塊標示「規則式建議」 | 自動改用規則式 |

---

## 6. 驗收標準（Given / When / Then）

**F1 登入**
- 成功：Given 已註冊使用者，When 輸入正確 Email/密碼，Then 導向 `/dashboard`。
- 失敗：Given 密碼錯誤，When 送出，Then 顯示錯誤且停留登入頁。
- 邊界：Given 未登入，When 直接開 `/jobs/{id}`，Then 被導向 `/login`。

**F2 建立任務**
- 成功：Given 已登入，When 輸入 `https://www.threads.com/@demo_brand`，Then 新增一筆 username=`demo_brand`、status=`queued` 的任務。
- 失敗：Given 輸入 `hello world!`，Then 顯示格式錯誤且未新增。
- 邊界：Given 同帳號已有 `queued` 任務，When 再建立，Then 顯示「已有進行中的任務」。

**F3 資料取得**
- 成功：Given 可公開讀取的帳號，When Worker 處理，Then `posts` ≥ 30 筆且每筆含時間、文字、like、reply、repost、quote、URL。
- 失敗：Given Playwright 連續 3 次逾時且無 API 權杖，When source=auto，Then 使用 mock，`data_source=mock`，報告頂部顯示 mock 警示。
- 邊界：Given 6 小時內已抓過同帳號且 force_refresh=false，Then `data_source=cache`、不發出網路請求。

**F4 清理**
- 成功：Given 原始資料含 2 筆重複，Then 清理後少 2 筆且清理報告列出。
- 邊界：Given 某貼文無文字，Then char_count=0、post_type=text_only 以外的正確分類，不報錯。
- 時區：Given `2026-11-01T16:30:00Z`，Then 顯示為 `2026-11-02 00:30`（Asia/Taipei）、週一。

**F5 分析**
- 成功：報告含平均 like/reply/repost、Top 5、星期×小時分布、字數 vs 互動相關係數、Top 關鍵字/hashtag、貼文類型分布。
- 邊界：Given 全部 views 為空，Then 互動率改用「互動數 ÷ 粉絲數」或「互動數 ÷ 帳號中位數」並註明定義。

**F6 三群組 NLP**
- 成功：Given ≥ 9 篇貼文，Then 產生 high/mid/low 三組，每組 3–5 篇代表貼文，三組使用相同特徵欄位。
- 邊界：Given < 9 篇，Then 顯示「樣本不足，略過群組分析」。

**F7 LLM 建議**
- 成功：Given 有 API 金鑰，Then 產生 3–5 點建議，`recommendation_source=llm`。
- 失敗：Given 金鑰無效，Then 改用規則式，`recommendation_source=rule_based`，任務仍為 done。

**F8 查看報告**
- 成功：Given 自己的 done 任務，Then 看到總覽、Top posts 表、≥ 2 張圖、3 點觀察、建議。
- 權限：Given 使用者 B，When 開啟使用者 A 的任務網址，Then 顯示 404（RLS 查無資料）。

**F9 重跑**
- 成功：Given failed 任務，When 點重跑，Then 狀態變 queued、attempts+1。
- 邊界：Given 任務為 running，Then 重跑按鈕停用。

**F10 刪除**
- 成功：When 確認刪除，Then 該任務、posts、results 全數刪除。

**F11 比較**
- 成功：Given 勾選 2–4 個 done 任務，Then 顯示並排指標與比較圖。
- 邊界：勾選 1 個或 > 4 個時按鈕停用。
- （v1.5）公平性：Given 各帳號篇數差 >20%、期間差 ≥3 倍、互動率基準不同或缺粉絲數，Then 頁面列出對應提醒。
- （v1.5）最佳值：Given 某指標第一名領先第二名 <10%，Then 不標示 👑。
- （v1.5）結論：Then 產生最多 4 條結論，每條都有觀察、推測、驗證；差異 <10% 以灰色卡片呈現。
- （v1.5）樣本數：Given 取得 62 篇、目標 55 篇，Then 只分析最新 55 篇，並在資料說明註明「共取得 62 篇」。

**F12 匯出**
- 成功：CSV 含 header 與所有貼文；JSON 含 summary + posts。
- 權限：未登入呼叫匯出 API → 401；他人任務 → 404。

---

## 7. 非功能需求

| 類別 | 要求 |
|---|---|
| 安全性 | 前端只用 anon key；service role key 只存在 Worker 環境變數；所有表啟用 RLS；匯出 API 走使用者 session |
| 效能 | 30 篇分析 ≤ 5 分鐘；Dashboard 首屏 ≤ 2 秒；爬取每次捲動間隔 ≥ 1.5 秒（降低對方負載） |
| 可用性 | 中文介面；所有錯誤以白話說明並提供下一步（重跑／改輸入） |
| 合規 | 僅讀取公開資料、不登入、不繞過防護、低頻率；README 說明 Meta 條款風險，正式使用建議官方 API；mock 資料明確標示 |
| 快取 | 同 username 6 小時內重用（`scrape_cache` + 本機 `data/cache/`），可用 force_refresh 略過 |
| 日誌 | Worker 以 `logging` 輸出 JSON 行（job_id、階段、耗時、retry 次數、錯誤） |
| 測試 | 單元測試涵蓋：輸入正規化、清理、時區、文字特徵、指標、分組、快取、retry、JSON 解析；附 fixtures 測試資料 |
| 部署 | 前端 Vercel；資料庫/Auth Supabase；Worker 以 Docker 執行（Playwright 不適合 Vercel serverless） |
| 環境變數 | 前端：`NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`；Worker：`SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`THREADS_ACCESS_TOKEN`（選）、`ANTHROPIC_API_KEY`/`OPENAI_API_KEY`（選）、`TIMEZONE`、`CACHE_TTL_HOURS`、`SCRAPE_*` |

---

## 8. 開發拆解與優先級

| # | 任務（單一 checkpoint） | 優先級 | 依賴 | 預估 | 完成定義（DoD） |
|---|---|---|---|---|---|
| T1 | PRD 撰寫與確認 | Must | — | 1h | 本文件經確認 |
| T2 | Supabase schema + RLS migration | Must | T1 | 1h | migration 可執行；B 讀不到 A 的資料 |
| T3 | 輸入正規化 + mock 資料產生器 | Must | T1 | 0.5h | 測試通過；同 username 產生相同資料 |
| T4 | Playwright 爬蟲（捲動分頁、JSON 攔截、retry、log） | Must | T3 | 2h | 對公開帳號取得 ≥ 30 篇或明確失敗原因 |
| T5 | 官方 API 來源 | Should | T3 | 0.5h | 有權杖時取得含 views 資料 |
| T6 | 快取（本機 + Supabase） | Should | T4 | 0.5h | TTL 內不發請求 |
| T7 | 清理模組 | Must | T3 | 1h | 去重、缺值、時區、文字特徵測試通過 |
| T8 | 分析指標 + 異常值 | Must | T7 | 1.5h | 指標測試通過 |
| T9 | 三群組 NLP | Must | T8 | 1h | 三組特徵一致、每組 3–5 篇 |
| T10 | 洞察 + LLM／規則式建議 | Must | T8 | 1h | 無金鑰時 fallback |
| T11 | 本機報告（Markdown + HTML 圖表） | Must | T8 | 1h | `reports/` 產出可開啟 |
| T12 | Worker 任務輪詢 + 寫回 Supabase | Must | T2,T4–T10 | 1h | queued → done 全流程 |
| T13 | Next.js 登入 + middleware | Must | T2 | 1h | 未登入被導向 |
| T14 | Dashboard：建立／列表／重跑／刪除 | Must | T13 | 1.5h | F2/F9/F10 驗收通過 |
| T15 | 報告頁 + 圖表 | Must | T14 | 2h | F8 驗收通過 |
| T16 | 匯出 CSV/JSON | Should | T15 | 0.5h | F12 驗收通過 |
| T17 | 多帳號比較 | Should | T15 | 1h | F11 驗收通過 |
| T18 | Docker／一鍵啟動 | Should | T12 | 0.5h | `docker compose up` 可跑 Worker |
| T19 | README、AI_LOG、部署設定 | Must | 全部 | 1h | 交付清單齊全 |
| T20 | 單元測試補齊 | Must | T3–T11 | 1h | `pytest` 全綠 |

---

## 9. 變更紀錄（開發中新增／變更的需求）

| 版本 | 日期 | 變更 | 原因 | 影響的章節 |
|---|---|---|---|---|
| v1.0 | 2026-11-30 | 初版 | — | 全部 |
| v1.1 | 2026-11-30 | **Worker 改由 GitHub Actions 排程執行**（每 5–15 分鐘檢查佇列；無任務時約 10 秒結束），保留 Docker 作為替代方案 | Vercel serverless 無法執行 Playwright；本機 Worker 需要電腦常駐，面試官無法自行測試 | 7 部署、8 任務拆解（新增 T21） |
| v1.1 | 2026-11-30 | **LLM 建議新增 Gemini**，並加入：503／429 重試、逾時改用下一個模型、`thinkingLevel: LOW` | 實測 Gemini 3.x 預設思考時間過長導致逾時，建議一直退回規則式 | 2 功能 F7、5 例外情境、7 非功能 |
| v1.1 | 2026-11-30 | **真實爬取實測結果**：未登入公開頁取得 9–28 篇（少於 30 篇） | Threads 登入牆限制；維持「不登入」的合規原則 | 1.5 不處理範圍、5 例外情境（資料不足） |
| v1.8.4 | 2026-12-09 | **Gemini 暫時無法使用時不再誤導**：主題分類退回關鍵字比對且「其他」≥50% 時，不顯示內容投資矩陣、不產生題材觀察與題材建議，畫面說明原因；Worker 的問句與篇幅觀察改用中位數；規則式建議的依據改用頁面上同一套中位數觀察 | 重跑 @disneystudios.tw 時 Gemini 連續 503，關鍵字分類有 75% 貼文無法歸類，矩陣卻建議加碼只有 2 篇的「感情人際」（5.72×） | 報告、比較頁、Worker |
| v1.8.3 | 2026-12-09 | 正式站實測後修正：**每千粉絲互動改用中位數**（按讚＋留言），避免爆文讓小帳號看起來效率高出數倍；**發文頻率結論改用每千粉絲互動比較單篇表現**（原本直接比按讚中位數，等於比帳號大小）；**貼文類型改用中位數**判斷互動最高（報告、比較頁、Worker 觀察）；貼文類型「純文字」改稱「無連結／標籤」，與媒體類型的「純文字」區分；不再產生關鍵字觀察；資料品質註記顯示實際分析篇數；爆文模板中的 hashtag／標記改為空格而非刪除 | 用 @netflixtw 與 @disneystudios.tw 實測：單篇 13,604 讚的 hashtag 貼文讓「含 hashtag 互動最好 +128%」，Disney 每千粉絲互動「2.2 倍」主要來自爆文 | 報告、比較頁 |
| v1.8.2 | 2026-12-09 | **以中位數判斷發文時段**（報告改為時段表＋判斷、星期與貼文類型改用每篇互動中位數；比較頁「互動最好時段」改用中位數且 ≥3 篇；舊報告的時段觀察與建議在畫面上依新規則重算）；**比較結論差距 <10% 時標題改為中性**；貼文類型結論改為**各帳號最有效的題材**；**業配關鍵字收緊**（排除「團隊合作」「使用體驗」等日常用語）；**策略建議移到總覽下方**；介面用語改為中文（按讚／留言／轉發／引用）；比較頁移除與表格重複的長條圖，KOL 表只保留補充指標 | 檢查發現單篇爆文會讓某時段被判為「互動最好」、差距 2% 仍下結論、關鍵字誤判業配；行銷人員希望先看到結論且不熟悉英文指標名稱 | 報告、比較頁、2 功能 F5／F11 |
| v1.8.1 | 2026-12-09 | **報告精簡**：移除「關鍵字與 hashtag」與「三群組 NLP 分析」區塊、隱藏異常值標示（KPI 改為每週發文數、互動率改標示計算基準）；字數相關性改為白話說明；爆文拆解的「可測試的寫法」改由該篇貼文的開頭與結尾挖空產生，新增反差開場判斷 | 使用者回饋頁面太滿、關鍵字與 NLP 分群不直觀、「異常值」標籤看起來像資料出錯；原本的模板與貼文原文對不上 | 報告版面、2 功能 F5 |
| v1.8 | 2026-12-09 | **行銷決策輔助**：內容投資矩陣（發文占比 × 互動倍數，四象限決策建議）、高互動貼文拆解（Hook／目的／形式／互動設計＋可套用模板；規則式＋選用 LLM）、多帳號比較新增 KOL 合作評估（穩定性、疑似業配比例、品牌主題契合度、合作方向說明） | 產品回饋：工具偏向「數據報告產生器」，行銷人員更需要「下一篇該發什麼、資源該放哪、哪些 KOL 值得接洽」 | 2 功能 F5、F11；報告新增「爆文拆解」「內容投資矩陣」，比較頁新增「KOL 評估」 |
| v1.7 | 2026-12-02 | **內容主題分析**（LLM 分類＋關鍵字備援）與**媒體類型分布**，各附一句白話結論，並納入策略觀察與規則式建議；**介面改為「墨綠極簡」配色**（白底、深墨綠單一重點色、扁平卡片） | 參考面試官提供的範例報告；原藍紫漸層配色質感不足 | 2 功能 F5、F7；報告新增「內容主題」區塊 |
| v1.6 | 2026-12-02 | **關鍵字／hashtag 互動倍數改用中位數**，加上圖例與說明、少於 5 篇淡色標示、擴充常用詞過濾 | 實測報告中單篇爆文拉高平均，使多數關鍵字顯示 0.01× 而且全紅；紅綠色沒有說明，使用者看不懂 | 2 功能 F5；報告「關鍵字」區塊 |
| v1.5 | 2026-12-02 | **多帳號比較改版**：比較結論（規則式 4 條）、比較基準檢查、每千粉絲互動數、👑 最佳值、貼文類型組成、發文時段、代表貼文、頁內加減帳號、匯出比較表 CSV；**分析時只保留最新 N 篇**；Dashboard 顯示「實際／目標」篇數、預設目標 55 篇 | 原比較頁只有數字表，看不出誰好、為什麼；登入後捲動會超過目標篇數，各帳號樣本數不一致 | 2 功能 F11；6 驗收標準 F11 |
| v1.4 | 2026-12-02 | **選用的已登入 Threads session**：使用者自行手動登入後儲存 session，Worker 帶入後可取得 50 篇；快取只在篇數達標時沿用；登入表單自動去除複製貼上產生的空白 | 面試官回饋希望登入後爬取 50 篇；Demo 帳號以複製貼上登入時出現「密碼錯誤」 | 1.5 不處理範圍（改為選用登入）、5 例外情境（session 過期） |
| v1.3 | 2026-11-30 | **少量貼文仍完成分析**（<5 篇標示「僅供參考」，不再失敗）；**LLM 總等待上限 100 秒**，並加入 flash-lite 備援 | 雲端實測只取得 4–8 篇導致任務失敗；Gemini 尖峰時段使任務拖到近 4 分鐘 | 5 例外情境（資料不足、API 逾時） |
| v1.2 | 2026-11-30 | **建立／重跑任務時立即觸發 Worker**（GitHub `workflow_dispatch`），排程改為備援 | 實測排程設定每 5 分鐘，實際約每 5 小時才執行，使用者會等太久 | 2 功能 F2、F9；7 部署 |
| v1.1 | 2026-11-30 | **介面改版**：總覽指標改為 4 + 4 對稱排列、章節導覽、卡片化的觀察與建議、可收合的細節 | 原版資訊密度太高、閱讀負擔大 | 2 功能 F8 |

### 9.1 變更後新增／修改的驗收標準

**F7 LLM 建議（v1.1）**
- 重試：Given Gemini 回傳 503，When Worker 產生建議，Then 同一模型最多重試 3 次（間隔 2、4 秒），仍失敗則改用下一個 flash 模型。
- 逾時：Given 模型 90 秒內沒有回應，Then 不再等待同一模型，直接改用下一個模型。
- 成功：Given 有效的 `GEMINI_API_KEY`，Then 報告顯示「LLM 產生」，`recommendation_source = llm`。
- 失敗：Given 所有模型都失敗，Then 改用規則式建議，任務仍為 done。

**雲端 Worker（v1.1）**
- Given 網站上有 queued 任務且本機沒有執行 Worker，When GitHub Actions 執行，Then 任務在同一次執行中變成 done。
- Given 佇列中沒有任務，Then 該次執行不安裝依賴，約 10 秒內結束。
- （v1.2）Given 已設定 `GITHUB_DISPATCH_TOKEN`，When 使用者建立或重跑任務，Then 網站立即觸發 Worker，任務在 3 分鐘內完成；Given 未設定，Then 退回排程且建立任務不受影響。

### 9.2 新增任務

| # | 任務 | 優先級 | 依賴 | 預估 | 完成定義 |
|---|---|---|---|---|---|
| T21 | GitHub Actions 排程 Worker | Should | T12 | 0.5h | 關閉本機 Worker 後，雲端仍能完成任務 |
| T22 | Gemini 支援＋重試／逾時／thinking 設定 | Must | T10 | 1h | 線上報告顯示「LLM 產生」 |
| T23 | 介面改版 | Could | T15 | 1h | 總覽指標對稱、章節可快速跳轉 |
