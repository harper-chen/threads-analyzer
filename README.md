# Threads Analyzer：Threads 帳號貼文爬取與數據分析

輸入一個 Threads 帳號名稱或網址 → 蒐集近期貼文（預設 55 篇，可設 30–200）→ 清理 → 互動分析、內容主題與媒體類型、三群組 NLP、內容策略觀察與 LLM 建議 → 在登入後的 Dashboard 查看報告、比較多個帳號、匯出 CSV／JSON。

- **線上版**：https://threads-analyzer-seven.vercel.app（可自行註冊；建立任務後立即啟動雲端 Worker，通常 1–4 分鐘內完成）
- **Demo 帳號**：已預先完成真實 Threads 帳號的分析報告，帳號密碼附在繳交信件中（不放在公開 repo）。本機與雲端 Worker 都已設定「已登入 session」，實測皆可取得 55 篇（預設目標）；面試官自行註冊新帳號建立任務時，由雲端 Worker 處理即可取得完整資料。若 session 過期，Worker 會退回未登入模式，只能取得少量貼文並在報告顯示提醒（見[已知限制](#已知限制)）。若要保留既有報告，建議以「新增分析」測試，而非對既有報告按「重跑」。
- 開發前規格：[`docs/PRD.md`](docs/PRD.md)（含開發中需求變更紀錄）
- AI 協作紀錄：[`AI_LOG.md`](AI_LOG.md)
- 範例報告（mock 資料）：[`reports/demo_brand/report.html`](reports/demo_brand/report.html)、[`report.md`](reports/demo_brand/report.md)

## 架構

```
┌───────────── Vercel ─────────────┐      ┌──────── Supabase ────────┐      ┌─ Worker（GitHub Actions）─┐
│ Next.js 15 (App Router)          │      │ Auth（Email/密碼、Magic Link）│      │ Python 3.11+                │
│ - /login  登入／註冊              │◀────▶│ profiles                   │◀────▶│ 輪詢 queued 任務            │
│ - /dashboard 建立/重跑/刪除任務    │ anon │ analysis_jobs  (RLS)       │ service│ cache → API → Playwright   │
│ - /jobs/[id] 報告 + 圖表          │  key │ posts          (RLS)       │  role │   → mock fallback          │
│ - /compare 多帳號比較             │      │ analysis_results (RLS)     │  key  │ 清理 → 分析 → 主題 → LLM    │
│ - /api/*/export  CSV/JSON        │      │ scrape_cache (僅 worker)    │      │ 寫回 posts / results        │
└──────────────────────────────────┘      └────────────────────────────┘      └────────────────────────────┘
```

**為什麼把爬蟲放在獨立 Worker？** Playwright 需要完整的 Chromium，Vercel serverless function 有大小與執行時間限制，不適合長時間開瀏覽器。所以前端只負責「建立任務」，由 Worker 從 Supabase 佇列取件執行，兩邊透過資料表狀態（`queued → running → done/failed`）溝通。

**Worker 部署方式**：正式環境使用 **GitHub Actions**（`.github/workflows/worker.yml`）。使用者建立或重跑任務時，網站會透過 GitHub API（`workflow_dispatch`）**立即觸發** Worker；排程（cron）只作為備援。沒有任務時約 10 秒結束，有任務才安裝 Playwright 並執行。也可以改用 Docker 常駐執行（`Dockerfile.worker`）。

```
threads-analyzer/
├── docs/PRD.md                    # 開發前 PRD（含驗收標準）
├── src/                           # Next.js 前端（部署到 Vercel）
│   ├── app/                       # login、dashboard、jobs/[id]、compare、api/export
│   ├── components/charts.tsx      # 無依賴 SVG 圖表
│   ├── lib/                       # Supabase client、型別、格式化、CSV、多帳號比較邏輯 compare.ts、Worker 觸發（含測試）
│   └── middleware.ts              # 未登入導向 /login
├── worker/threads_analyzer/       # Python：爬取、清理、分析、NLP、LLM、報告
│   ├── sources/                   # playwright_scraper.py、threads_api.py、mock.py
│   ├── fetch.py  cache.py         # 來源 fallback、retry、快取
│   ├── cleaning.py analysis.py nlp.py topics.py insights.py report.py
│   └── worker.py                  # Supabase 佇列 worker
├── worker/tests/                  # pytest 單元測試 + fixtures 測試資料
├── supabase/migrations/           # schema + RLS
├── data/mock/                     # mock 資料集（demo_brand、rival_brand）
├── reports/                       # 本機產出的範例報告
├── Dockerfile.worker  docker-compose.yml  Makefile
├── vercel.json  .env.example  package.json  requirements.txt
```

## 安裝

需求：Node.js 20+、Python 3.11+、一個 Supabase 專案（免費方案即可）。

```bash
git clone <repo> && cd threads-analyzer
cp .env.example .env          # 填入 Supabase URL / keys
make install                  # pip install、playwright install chromium、npm install
```

### Supabase 設定
1. 建立專案 → **SQL Editor** 貼上並執行 `supabase/migrations/20261130000000_init.sql`（或 `supabase db push`）。
2. **Authentication → Providers**：啟用 Email（密碼與 Magic Link 皆可）。
3. **Authentication → URL Configuration**：Site URL 設為 Vercel 網址，Redirect URLs 加入 `https://<你的網域>/auth/callback` 與 `http://localhost:3000/auth/callback`。

## 執行

| 目的 | 指令 |
|---|---|
| **離線示範（不需 Supabase）** | `make demo` → 開啟 `reports/demo_brand/report.html` |
| 分析真實公開帳號（本機） | `cd worker && python -m threads_analyzer analyze https://www.threads.com/@帳號 --source playwright --target 55` |
| 儲存 Threads 登入 session（選用） | `cd worker && python -m threads_analyzer login`（或 `login --cookie`，見下方說明） |
| 多帳號比較（本機） | `cd worker && python -m threads_analyzer compare demo_brand rival_brand --source mock` |
| 一鍵啟動 Web + Worker | `docker compose up --build`（http://localhost:3000） |
| 只跑 Worker | `make worker` |
| 只跑前端 | `npm run dev` |
| 測試 | `make test`（pytest 73 項 + Node 12 項） |
| 手動觸發雲端 Worker | GitHub repo → Actions → Threads worker → Run workflow |

CLI 參數：`--source auto|playwright|api|mock`、`--target`（CLI 預設 30；網站預設 55）、`--force`（略過快取，等同網站的「略過快取」選項）、`--no-llm`。

## 部署到 Vercel

1. 將 repo 匯入 Vercel（Framework 自動偵測 Next.js，設定見 `vercel.json`）。
2. 在 Vercel → Settings → Environment Variables 設定：

| 變數 | 放哪裡 | 說明 |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel + Worker(`SUPABASE_URL`) | Supabase 專案 URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vercel | 公開 anon key，權限由 RLS 控管 |
| `GITHUB_DISPATCH_TOKEN` | Vercel（只在伺服器端使用） | Fine-grained token，只授權本 repo 的「Actions: Read and write」；用來在建立任務時立即觸發 Worker。未設定時退回排程 |
| `SUPABASE_SERVICE_ROLE_KEY` | **只放 Worker** | 可繞過 RLS，絕不可放前端或 Vercel |
| `THREADS_ACCESS_TOKEN` | Worker（選填） | 官方 API 權杖，只能讀權杖擁有者的貼文 |
| `THREADS_STORAGE_STATE` / `THREADS_STORAGE_STATE_B64` | Worker／GitHub Secrets（選填） | 已登入的 Threads session（由 `login` 指令產生）；本機預設讀 `data/threads_state.json`，雲端用 base64 版本。等同登入憑證，**不可提交到 repo** |
| `GEMINI_API_KEY` | Worker／GitHub Secrets（選填） | LLM 內容主題分類與策略建議（目前線上版使用）；自動挑選最新的 flash 模型，忙碌或逾時會重試並換模型 |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `LLM_MODEL` | Worker（選填） | 其他 LLM 供應商；全部未設定時自動改用規則式建議 |
| `TIMEZONE`、`CACHE_TTL_HOURS`、`SCRAPE_*`、`RETRY_*`、`ALLOW_MOCK_FALLBACK` | Worker | 資料抓取設定，預設值見 `.env.example` |

3. **Worker（GitHub Actions，目前使用）**：repo → Settings → Secrets and variables → Actions，新增 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`GEMINI_API_KEY`（選用：`THREADS_STORAGE_STATE_B64`）。建議將 repo 設為 Public（Actions 分鐘數不限）；Private repo 請把排程改成每 30 分鐘，以免超過免費額度。
4. **Worker（Docker，替代方案）**：部署在任何能跑 Docker 的地方（Railway、Fly.io、Render、自己的 VM）：`docker build -f Dockerfile.worker -t threads-worker . && docker run --env-file .env threads-worker`。

## 資料來源與合法性

| 來源 | 取得方式 | 是否有曝光數 | 合法性說明 |
|---|---|---|---|
| **官方 Threads API**（建議正式使用） | `graph.threads.net` 的 `/me/threads` + `/{id}/insights` | ✅ 有 | Meta 官方授權途徑，但**只能讀取權杖擁有者自己的帳號** |
| **Playwright 公開頁** | 開啟 `threads.com/@帳號`，讀取頁面自身載入的 JSON（內嵌 script + GraphQL 回應），分批捲動 | ❌ 無 | 只讀公開資料、不登入、不繞過登入牆／驗證碼、每批間隔 ≥1.5 秒。但 **Meta 服務條款原則上禁止未經許可的自動化蒐集**，因此僅適合作為作業／研究示範，正式商用請改用官方 API 或取得授權 |
| **Playwright + 已登入 session**（選用，v1.4） | 同上，但帶入帳號擁有者**自己手動登入**後儲存的 session（`python -m threads_analyzer login`） | ❌ 無 | 程式不輸入帳密、不繞過驗證碼，只讀取該帳號本來就看得到的公開貼文，捲動速率不變。仍受 Meta 服務條款限制，且有帳號被限制的風險，**請使用專用的測試帳號** |
| **Mock 資料集** | 以 username 為種子產生的可重現資料 | ✅ 模擬 | 無合法性疑慮；報告、Dashboard、CSV 都會**明確標示為 mock** |

**預設 fallback 順序（`--source auto`）**：快取 → 官方 API（有權杖時）→ Playwright → mock。每個來源失敗會 retry 3 次（2s／4s／8s 指數退避）並寫 log；若確認「帳號不存在」則直接失敗、**不會**改用 mock，避免產生誤導報告。

**實測結果**（真實公開帳號）：

| 帳號 | 模式 | 取得篇數 | 執行環境 |
|---|---|---|---|
| @kangyongcai | 未登入 | 15 篇 | 本機 |
| @sunshingreenonion | 未登入 | 9 篇 | 本機 |
| @eslite_global | 未登入 | 28 篇 | 本機 |
| 多個帳號 | 未登入 | 4–8 篇 | 雲端（GitHub Actions，美國資料中心 IP） |
| @national_palace_museum | 已登入 | 21 篇（捲動 bug，已修正） | 本機 |
| 蚵仔煎洋芋片品牌帳號 | 已登入 | 62 篇（目標 50） | 本機 |
| 新的公開帳號 | 已登入 | 55 篇（目標 55） | 雲端（GitHub Actions，Mac Worker 關閉時實測） |

未登入時 Threads 會顯示登入牆，所以都少於 30 篇；系統不嘗試破解，而是在報告上標示「信心較低」。面試官回饋希望能登入後取得 50 篇，因此 v1.4 加入選用的「已登入 session」模式（見下方說明）。第一次實測停在 21 篇，原因是登入後版面多了左側導覽列，滑鼠在左上角捲動時捲到的是導覽列而不是貼文；改為先把滑鼠移到貼文區再捲動後，即可取得 60 篇以上。`reports/` 內的範例報告使用 mock 資料，用來展示 60 篇資料下的完整分析流程。若 Threads 改版導致欄位不同，需更新 `playwright_scraper.py` 的 `_is_post_node`／`parse_post_node`。

### 使用已登入的 Threads session（選用）

未登入時 Threads 只開放少量貼文；要穩定取得 50 篇，可讓 Worker 使用**你自己手動登入**的 session：

1. **建議先準備一個專用的 Threads 測試帳號**，不要用個人主帳號：自動化讀取可能觸發 Meta 的安全檢查或限制帳號。
2. 在本機執行 `cd worker && python -m threads_analyzer login`（若登入時的圖片驗證點不動，改用 `login --cookie`：在你平常已登入 Threads 的 Chrome 開啟開發人員工具 → Application → Cookies，複製 `sessionid` 貼上即可）。會開啟一個瀏覽器視窗，**由你自己輸入帳密登入**（程式不經手密碼），看到首頁動態後回到終端機按 Enter。session 會存到 `data/threads_state.json`（已列入 `.gitignore`，等同登入憑證，**不可上傳**）。
3. **本機 Worker** 下次啟動時會自動使用這個 session。
4. **雲端 Worker**（選用）：執行 `base64 -i data/threads_state.json | pbcopy`，把結果存成 GitHub Secret `THREADS_STORAGE_STATE_B64`。已實測可在雲端取得 55 篇。注意：從美國資料中心 IP 使用台灣登入的 session，之後仍可能被 Meta 要求重新驗證；若報告出現「session 可能已過期」，請重新執行步驟 2 並覆蓋這個 Secret。
5. 建立任務（網站預設目標 55 篇）。快取只有在篇數已達目標時才會被沿用，不會拿舊的 8 篇結果充數。

## 分析指標定義

| 指標 | 定義 |
|---|---|
| 互動數 | like + reply + repost + quote |
| 加權互動 | like + 2×reply + 3×repost + 3×quote（回覆與轉發代表更高投入，所以加權） |
| 互動率（有曝光） | 加權互動 ÷ 曝光數（≥80% 貼文有曝光數時採用，個別缺值以中位數補並標記） |
| 互動率（無曝光、有粉絲數） | 加權互動 ÷ 粉絲數 |
| 相對互動指數（兩者皆無） | 加權互動 ÷ 該帳號加權互動中位數（1.0 = 一般水準） |
| Top 5 | 依互動率排序前 5 篇 |
| 異常值 | 加權互動 > Q3 + 1.5×IQR；報告同時提供「含／不含異常值」平均與中位數 |
| 發文時間分布 | 轉為 `TIMEZONE`（預設 Asia/Taipei）後，統計星期、小時、星期×小時熱圖 |
| 字數與互動 | 長度分組平均 + Spearman 等級相關（不受極端值影響） |
| 關鍵字 | jieba 斷詞（未安裝時用 CJK 雙字詞）+ 英文單字；排除出現在 >30% 貼文的樣板詞與常用虛詞；顯示「互動倍數」＝含該詞貼文的互動率**中位數** ÷ 全帳號中位數（用中位數避免單篇爆文把其他詞都壓成 0.01×），≥1.1 綠、≤0.9 紅、少於 5 篇淡色標示「僅供參考」；hashtag 同規則 |
| 貼文類型 | 純文字／含連結／含 hashtag／含 mention／混合（兩種以上） |
| 三群組 | like 與 reply 的百分位數平均 → 高／中／低三等分；每組 3–5 篇代表貼文；三組用**同一套**特徵（字數、問句、行動呼籲、hashtag、emoji、連結、mention、情緒詞）與同一組 TF-IDF 權重比較 |
| 觀察強度 | 與全體差異 <10% 的發現標示為「差異不大」，**不**轉成建議，避免把雜訊當策略 |
| 樣本數一致 | 捲動是一批批載入，常會超過目標篇數；分析時依發文時間**只保留最新 N 篇**（N＝目標篇數），報告註明「共取得 X 篇，取最新 N 篇」，讓多帳號比較的樣本數一致 |
| 內容主題 | 有 LLM 金鑰時，由 LLM 為該帳號歸納 4–8 個主題並把每篇分類（「其他」不超過 15%）；沒有金鑰或失敗時改用關鍵字字典分類。各主題的篇數、互動中位數、倍數都由程式計算，不由 LLM 產生；報告標示分類方式 |
| 媒體類型 | 從頁面 JSON 判斷純文字／圖片／影片／輪播（官方 API 用 `media_type` 欄位），比較每篇互動中位數；判斷不了的標示「無法判斷」 |
| 多帳號比較 | **每千粉絲互動數**（like+reply+repost+quote ÷ 粉絲數 × 1000，排除帳號大小影響）、中位數 like、每 100 like 的回覆數、每週發文數；領先第二名 ≥10% 才標示 👑；比較前檢查篇數、期間、互動率基準是否一致；自動產生 4 條「觀察 → 推測 → 驗證」結論；比較貼文類型組成與發文時段；可匯出比較表 CSV |
| 內容投資矩陣（v1.8） | 橫軸＝各主題發文占比（投入多少內容資源），縱軸＝互動倍數（主題互動率中位數 ÷ 帳號中位數）；以「平均占比」與「1.0×」切成四區：值得加碼（占比低、表現好）、主力強項、重新檢視（占比高、表現差）、低優先；差異 <10% 視為一般；「其他」不列入；少於 3 篇淡色標示；提醒以銷售為目標的貼文需搭配轉換數據 |
| 高互動貼文拆解（v1.8） | 拆解前 3 篇的開頭 Hook、內容目的、文案形式、互動設計，並把該篇的開頭與結尾挖空成可套用的寫法（保留原文句型）；網頁以規則判斷（舊報告也能顯示），有 LLM 金鑰時 Worker 另外產生受眾痛點、語氣等欄位並優先顯示；LLM 只看貼文文字，失敗時不影響任務 |
| KOL 合作評估（v1.8） | 在多帳號比較頁，把帳號當成 KOL 候選名單：粉絲數、每千粉絲互動、中位數 like／reply、每 100 like 回覆數、每週發文數、表現穩定性（中位數 ÷ 平均 like，<0.4 標示「依賴爆文」）、疑似業配比例（只用「業配、贊助、品牌合作、折扣碼」等明確字詞初判）、品牌主題契合度（輸入品牌關鍵字後，計算提到關鍵字的貼文比例；≥20% 高、≥5% 中）；自動產生合作方向說明。契合度不等於受眾相符，報價、導購成效與合作紀錄需公司內部資料 |
| 發文時段（v1.8.2） | 分成清晨／早上／下午／晚上四個時段，比較每篇互動（按讚＋留言＋轉發＋引用）**中位數**與帳號整體中位數；≥3 篇且高出 10% 標示「值得優先測試」、低 10% 標示「偏低」、不到 3 篇標示「樣本不足」；比較頁的「互動最好時段」用同一規則 |

## 已知限制

- **公開頁沒有曝光數**：用 Playwright 取得的資料，互動率分母只能用粉絲數或帳號中位數，跨帳號比較時頁面會提醒「基準不同不可直接比較」。
- **未登入只看得到部分貼文（已實測）**：Threads 對訪客顯示登入牆，本機實測取得 9–28 篇；在 GitHub Actions（美國資料中心 IP）上更少，實測只有 4–8 篇。系統會警示「分析信心較低」，少於 9 篇時略過三群組分析，少於 5 篇時標示「資料嚴重不足，僅供參考」，但仍完成分析，不會讓任務失敗。穩定取得 30 篇以上需使用官方 API（限帳號本人授權），或使用選用的已登入 session 模式（見〈資料來源與合法性〉）。
- **登入 session 會過期**：Threads 的登入狀態可能在數週後失效，或因異地登入被要求重新驗證；報告出現「session 可能已過期」時，重新執行 `login` 即可。使用登入模式仍受 Meta 服務條款限制，請使用專用測試帳號。
- **爬蟲依賴頁面內部 JSON 結構**：Threads 改版可能讓解析失效，此時會 fallback 並在任務顯示原因。
- **關鍵字斷詞**：未安裝 jieba 時使用雙字詞，會出現「管說」之類的切分碎片；`requirements.txt` 已包含 jieba。
- **相關不等於因果**：所有發現都是相關性，報告中「觀察」與「推測」分開標示，並附驗證方法（A/B 測試設計）。
- **樣本小**：30–60 篇的分組差異可能來自隨機波動，未做顯著性檢定；建議依「驗證方法」實測。
- **主題分類會送出貼文節錄**：為了分類，每篇公開貼文的前 160 字會送給設定的 LLM；不需要時可不設定 LLM 金鑰，改用關鍵字規則分類（準確度較低，「其他」會比較多）。主題分類最多等 60 秒。
- **媒體類型依賴頁面內部 JSON 欄位**：Threads 改版時可能全部變成「無法判斷」。
- **LLM 建議**：送出彙總數據與 Top 5 貼文內容，並要求引用 JSON 中的數字；仍可能有不精確的描述，報告會標示來源為 LLM。Gemini 免費額度在尖峰時段可能回傳 503 或回應較慢，系統會重試並依序改用其他 flash／flash-lite 模型；整個 LLM 步驟最多等待 100 秒，超過就改用規則式建議，避免任務卡太久。
- **排程不可靠，因此改為立即觸發**：實測 GitHub 對低活動 repo 的排程大幅延後（設定每 5 分鐘，實際約每 5 小時才執行一次），所以改由網站在建立任務時直接觸發 Worker；未設定 `GITHUB_DISPATCH_TOKEN` 時才依賴排程。
