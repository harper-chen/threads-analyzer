# AI_LOG：AI Vibe Coding 協作紀錄

> 使用工具：Claude（對話式 AI coding assistant，具備檔案讀寫與終端機執行能力）
> 協作方式：我負責定義需求、拆解任務、驗收與決策；AI 負責產生程式碼與測試，並在每個 checkpoint 回報結果。

## 1. 我如何向 AI 描述需求

1. **先給完整考題原文**，再明確指定範圍：「文件空格 + PRD + 整個專案」，並告知到職日與可工作日等只有我知道的資訊。
2. **要求先寫 PRD 再開發**（考題規定）：PRD 必須包含 Given/When/Then 驗收標準與 Must/Should/Could 任務拆解，之後每個任務都對照 PRD 驗收。
3. **用「可驗收的小任務」推進**，而不是一次要整個系統，順序是：
   `PRD → schema/RLS → 資料來源與 fallback → 清理 → 分析 → 三群組 NLP → 洞察/LLM → 報告 → 測試 → 前端 → 部署設定`
4. **明確限制**：
   - 不登入、不繞過防護爬取 Threads；拿不到時要 fallback 並**清楚標示 mock**。
   - Service role key 只能在 Worker，前端只能用 anon key + RLS。
   - 分析核心盡量只用標準函式庫，讓測試在任何環境都能跑。

## 2. AI 幫我產生了哪些程式碼

| 範圍 | 檔案 | 說明 |
|---|---|---|
| 規格 | `docs/PRD.md` | 8 大章節、12 項功能、例外情境表、驗收標準、20 個任務拆解 |
| 資料庫 | `supabase/migrations/*.sql` | 5 張表、RLS policy、防重複任務的 partial unique index、防止前端竄改 worker 欄位的 trigger |
| 資料取得 | `worker/threads_analyzer/sources/*`、`fetch.py`、`cache.py` | Playwright 公開頁 JSON 攔截＋捲動分頁、官方 API、mock 產生器、retry/指數退避、檔案與 Supabase 快取 |
| 分析 | `cleaning.py`、`analysis.py`、`nlp.py`、`insights.py` | 去重/缺值/時區/文字特徵、互動率三種基準、IQR 異常值、Spearman、TF-IDF 三群組、觀察與建議 |
| 輸出 | `report.py`、`__main__.py`、`worker.py` | Markdown/HTML（內嵌 SVG 圖表）/CSV/JSON、CLI、Supabase 佇列 worker |
| 前端 | `src/**` | 登入（密碼/Magic Link）、middleware 保護、任務 CRUD/重跑、報告頁、比較頁、匯出 API |
| 測試 | `worker/tests/*`、`src/lib/*.test.ts` | 51 個 pytest + 3 個 Node 測試，含 Threads JSON fixture |
| 部署 | `Dockerfile.worker`、`docker-compose.yml`、`Makefile`、`vercel.json`、`.env.example` | 一鍵啟動與環境變數說明 |

## 3. 我如何驗證 AI 產出的正確性

- **每完成一個模組就實際執行**：用 `python -m threads_analyzer analyze demo_brand --source mock` 跑完整流程，逐項檢查輸出的指標、Top 5、觀察與建議是否合理。
- **單元測試**：`pytest` 51 項全數通過，涵蓋輸入正規化、retry 次數與退避秒數、來源 fallback、「帳號不存在不可 fallback 到 mock」、快取命中與過期、去重、缺值、時區、文字特徵、互動率三種基準、異常值、三群組特徵一致性、報告檔案產出。
- **手算對照**：時區測試用 `2026-11-01T16:30Z` → 台北 `2026-11-02 00:30`，並對照月曆確認是週一。
- **開啟產出的 HTML 報告目視檢查**圖表、表格與 mock 警示是否正確顯示。
- **對照官方文件**：查證 Threads Insights API 的 metric 名稱（views、likes、replies、reposts、quotes）與「只能讀自己帳號」的限制，確認 `threads_api.py` 與 README 描述一致。
- **前端**：環境無法 `npm install`，所以用 TypeScript compiler 對 21 個檔案做語法檢查、Node 內建測試跑 `normalizeUsername` 與 CSV escaping；完整 `next build` 列為部署前必做步驟。

## 4. 我修正過的 AI 錯誤或幻覺

| # | 問題 | 怎麼發現 | 修正 |
|---|---|---|---|
| 1 | mock 的曝光數是由互動數「反推」，導致互動率只是隨機雜訊，看不出內容差異 | 第一次跑出的 Top 5 互動率幾乎都一樣，觀察也不合理 | 改成「曝光由發文時段／觸及決定、互動率由內容品質決定」 |
| 2 | 關鍵字被每篇都有的樣板句（「其實這件事我想了很久…」）的雙字詞洗版，例如「沒什」「也覺」 | 檢查關鍵字表 | 加入 boilerplate 過濾（出現在 >30% 貼文的詞）＋ 虛詞過濾，並支援 jieba |
| 3 | 時段差異只有 +7% 就建議「集中在下午發文」，把雜訊當策略 | 對照樣本數與差異幅度 | 加入 10% 效果門檻：差異太小的發現標示「差異不大」且不轉成建議 |
| 4 | 三群組說明用「相對差異 %」，比例型特徵出現「含連結比例比全體低 100%」這種不直覺的敘述 | 讀報告時覺得難懂 | 比例型特徵改為「含連結比例 0%（全體 25%）」 |
| 5 | `retry` 會把「帳號不存在」也重試 3 次，然後 fallback 到 mock，產生假報告 | 撰寫 fallback 測試時發現 `AccountNotFound` 是 `SourceError` 子類別 | 新增 `give_up_on` 參數，帳號不存在直接失敗、不 fallback |
| 6 | 沒有 LLM 金鑰時，函式仍會先組 prompt，遇到空 summary 直接 `KeyError` | 單元測試失敗 | 先檢查金鑰再組 prompt |
| 7 | 用 Python 內建 `hash()` 產生缺 id 貼文的編號，每次執行結果不同 | code review | 改用 `hashlib.sha1`，結果可重現 |
| 8 | 登入後 `next` 參數只檢查開頭是 `/`，`//evil.com` 仍可造成 open redirect | code review | 同時排除 `//` 開頭 |
| 9 | 測試本身寫錯：把 2026/11/2 當成週日、CSV 用 `splitlines()` 計算筆數（貼文內有換行） | 測試失敗後逐一檢查 | 改為週一；改用 `csv.DictReader` 計算 |

## 5. 我認為 AI 幫助最大的部分

1. **把考題轉成 PRD 與任務拆解**：快速列出例外情境表與 Given/When/Then，讓後續每一步都有明確驗收標準。
2. **大量樣板但容易出錯的程式**：RLS policy、Supabase SSR cookie 處理、retry/快取、CSV escaping。
3. **測試案例的完整度**：AI 會主動想到邊界情況（重複貼文沒有 id、時間格式 `+0000`、email 不應被當成 mention）。
4. **但「判斷」仍需要人**：上面第 1、3 項修正都是 AI 寫出「能跑」的程式，但結論在商業上不合理；需要人看數據、問「這個差異真的有意義嗎？」才抓得出來。

## 6. 協作原則（對應文件中的「ai 協作問題」）

- 每個 checkpoint 都能獨立驗收（測試通過或可執行），失敗時可回到上一個 commit。
- 給 AI 的上下文只包含：任務目標、相關檔案、PRD 對應章節、驗收標準。
- 每次修改後用 `git diff` 檢查是否改到任務範圍外的檔案。
