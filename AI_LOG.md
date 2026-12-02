# AI_LOG：AI Vibe Coding 協作紀錄

> **專案**：Threads 帳號貼文爬取與數據分析（Threads Analyzer）
> **線上版**：https://threads-analyzer-seven.vercel.app
> **使用工具**：Claude（對話式 AI coding assistant，可讀寫檔案、執行終端機指令與測試）
> **分工原則**：我負責定義需求、決定範圍與優先順序、實際部署與驗收、判斷結果是否合理；AI 負責撰寫程式碼、測試與文件，並在每個 checkpoint 回報結果。

---

## 1. 我如何向 AI 描述需求

### 1-1 整體流程：先對齊方向，再逐項確認

| 階段 | 我給 AI 的內容 | 我要 AI 產出的東西 | 我做的決定 |
|---|---|---|---|
| ① 釐清範圍 | **完整的考題需求文件**（不是程式碼） | 列出可行的完成範圍，讓我選擇 | 選擇「文件 + PRD + 完整專案」，並提供只有我知道的資訊（到職日、可工作日） |
| ② PRD | 考題的 PRD 要求 | 依 8 大章節撰寫 PRD，含 Given/When/Then 與任務拆解 | 確認範圍、Must/Should/Could 優先級後才開始開發 |
| ③ 逐項開發 | 每次只給「一個任務 + 對應的 PRD 章節 + 驗收標準」 | 程式碼 + 單元測試 + 執行結果 | 每個任務完成後實際執行，確認符合驗收標準 |
| ④ 部署與除錯 | 只給**錯誤訊息、終端機畫面、GitHub Actions log** | 原因分析 + 最小範圍的修正 | 判斷修正是否真的解決問題，不是只看測試是否通過 |
| ⑤ 面試官回饋後迭代 | 面試官的回信原文、他提供的範例報告截圖、我自己看不懂的畫面截圖 | 列出差距與可選方案（含預覽圖），標出各方案的成本與風險 | 決定要做哪些（登入取 50 篇、比較頁改版、主題分析、媒體類型、配色），哪些不做 |

第一輪我給的是「完整的考題需求」，讓 AI 掌握全貌後先整理方向；但**進入開發後，每次只提供該任務需要的上下文**，避免 AI 一次改動整個專案。

### 1-2 我明確告訴 AI 的限制
- 爬取**預設不登入、不繞過登入牆或驗證碼**；拿不到資料時要 fallback，並在報告上**清楚標示為 mock 資料**。
- 面試官要求取得 50 篇後，改為「**選用**」的登入模式，但規則是：**由我自己手動登入，程式不經手密碼**；遇到圖片驗證時**不破解**，改從我自己已登入的瀏覽器複製 session；使用專用測試帳號，session 檔案不可進 repo。
- 帳密、金鑰不可出現在公開 repo：Demo 帳號只寫在繳交信件裡。
- `service_role` 金鑰只能放在 Worker 和 GitHub Secrets，前端只能用 `anon key` + RLS。
- 分析核心盡量只用 Python 標準函式庫，讓測試在任何環境都能執行。
- 差異太小的發現不可以直接變成策略建議（避免把雜訊當結論）。

### 1-3 我在後期使用的 prompt 模板
初期的需求描述比較口語；在部署除錯階段，我整理出下面的固定格式，讓 AI 的修改範圍更可控：

```
【角色】你是這個專案的後端工程師
【任務】修正：LLM 策略建議一直顯示「規則式產生」
【現況／證據】GitHub Actions log：
  "calling Gemini" model=gemini-3.8-flash → HTTP 503
  第 2 次 → "The read operation timed out"
【限制】不可改動分析邏輯與資料表；修改不可影響無 API key 時的 fallback
【可改範圍】worker/threads_analyzer/insights.py、worker/tests/
【不可改範圍】前端、資料庫 migration、其他 worker 模組
【測試指令】cd worker && python -m pytest -q
【輸出格式】原因分析 → 修改內容 → 新增的測試 → 我要執行的指令
```

---

## 2. AI 幫我產生了哪些程式碼

| 類別 | 檔案 | 內容 |
|---|---|---|
| 規格文件 | `docs/PRD.md` | 8 大章節、12 項功能、例外情境表、Given/When/Then 驗收標準、20 個任務拆解 |
| 資料庫 | `supabase/migrations/*.sql` | 5 張資料表、RLS policy、防止重複任務的 partial unique index、防止前端竄改 Worker 欄位的 trigger |
| 資料取得 | `worker/threads_analyzer/sources/`、`fetch.py`、`cache.py` | Playwright 公開頁爬蟲（攔截頁面 JSON、分批捲動）、官方 Threads API、可重現的 mock 資料、retry 指數退避、檔案與 Supabase 快取 |
| 清理與分析 | `cleaning.py`、`analysis.py`、`nlp.py` | 去重、缺值、時區、文字特徵；三種互動率基準、IQR 異常值、Spearman 相關；三群組 NLP（同一套特徵 + TF-IDF） |
| 洞察與 LLM | `insights.py` | 觀察／推測／驗證三段式洞察、規則式建議；Gemini／Claude／OpenAI 的 LLM 建議，含重試、逾時處理、自動換模型 |
| 輸出 | `report.py`、`__main__.py`、`worker.py` | Markdown／HTML（SVG 圖表）／CSV／JSON 報告、CLI、Supabase 任務佇列 Worker |
| 內容主題與媒體 | `topics.py`、`sources/playwright_scraper.py` | LLM 為每個帳號歸納主題並分類（失敗時用關鍵字規則）、各主題的數字由程式計算；判斷純文字／圖片／影片／輪播 |
| 登入 session | `sources/playwright_scraper.py`、`__main__.py` | `login`（自己在瀏覽器登入）與 `login --cookie`（從自己的 Chrome 複製 session），雲端用 GitHub Secret |
| 前端 | `src/` | 登入（密碼 / Magic Link）、未登入導向、任務建立／重跑／刪除、Dashboard「實際／目標」篇數、報告頁、多帳號比較（`src/lib/compare.ts`：公平性檢查、每千粉絲互動、自動比較結論）、CSV／JSON 匯出、墨綠極簡配色 |
| 測試 | `worker/tests/`、`src/lib/*.test.ts` | 73 個 pytest + 12 個 Node 測試，含 Threads JSON fixture |
| 部署 | `.github/workflows/worker.yml`、`Dockerfile.worker`、`docker-compose.yml`、`vercel.json`、`.env.example` | GitHub Actions 排程 Worker、Docker 一鍵啟動、Vercel 設定 |

---

## 3. 我如何驗證 AI 產出的正確性

我的原則是：**「測試通過」不等於「功能正確」，一定要在真實環境跑過一次。**

| 驗證層級 | 做法 | 結果 |
|---|---|---|
| 單元測試 | `python -m pytest -q`、`npm test` | 73 + 12 項全數通過 |
| 型別檢查 | `npm run typecheck`（比 `npm run build` 一次只報一個錯誤更有效率） | 修正後 0 錯誤 |
| 本機執行 | `npm run build`、`npm run dev`，實際註冊、登入、建立任務 | 正常 |
| 真實資料 | 用 Playwright 爬取真實帳號 | 未登入：@kangyongcai 15 篇、@sunshingreenonion 9 篇、@eslite_global 28 篇；已登入：蚵仔煎洋芋片品牌帳號 62 篇（本機）、新的公開帳號 55／55 篇（**關閉 Mac Worker 後由雲端處理**，確認面試官自行測試時也能取得完整資料） |
| 看 Worker log | 每次跑完看 `scroll batch` 的篇數有沒有一直增加、`logged_in` 是不是 true | 因此發現捲動 bug（見 4-1 第 10 項） |
| Demo 帳號 | 用無痕視窗、直接複製貼上信件裡的帳密登入，模擬面試官的操作 | 正常 |
| 雲端部署 | Vercel + Supabase + GitHub Actions，**關閉本機 Worker** 後再測試，確認任務真的是雲端處理的 | 正常 |
| 讀 log | 每次結果不如預期，先看 GitHub Actions 的 JSON log，找到真正原因才修 | 見第 4 節 |
| 對照官方文件 | 查證 Threads Insights API 的欄位、Gemini 的模型清單與 thinkingLevel 參數 | 與程式一致 |
| 權限與匯出 | 用第二個 Email 註冊登入，確認看不到第一個帳號的任務（RLS）；下載 CSV 用 Excel 開啟；勾選兩個任務測試多帳號比較 | 皆正常 |
| 結果合理性 | 檢查數字和結論是否說得通（例如中位數 vs 平均、差異是否夠大） | 發現多個問題，見第 4 節 |

---

## 4. 我有沒有修正 AI 的錯誤或幻覺

有，而且最有價值的修正，都是在**部署到真實環境之後**才發現的。

### 4-1 部署與實測時發現的問題

| # | 現象 | 怎麼發現 | 真正原因 | 修正 |
|---|---|---|---|---|
| 1 | `npm run build` 失敗 | 本機 build | AI 的程式在 Supabase cookie 處理少了型別標註（implicit any）；AI 的開發環境無法安裝套件，所以沒跑到這項檢查 | 補上 `CookieOptions` 型別；改用 `npm run typecheck` 一次列出所有錯誤 |
| 2 | 真實爬取只有 15、9、28 篇 | 實際爬取 | Threads 對未登入訪客顯示登入牆（不是程式錯誤） | 維持「不登入」原則，報告標示「信心較低」，並寫進 README 已知限制 |
| 3 | 以為雲端 Worker 已經能用 | 檢查 Actions 頁面是「0 runs」 | 任務其實是**我電腦上的本機 Worker** 處理的 | 關閉本機 Worker 後重新測試，才真正驗證雲端流程 |
| 4 | LLM 建議一直是「規則式產生」 | 讀 Actions log | Gemini 回傳 **503** | AI 加上重試與換模型 |
| 5 | 修正後**還是**規則式 | 再讀 log | 第二次失敗是**逾時**，不是 503。**AI 第一次的修正沒有涵蓋真正的錯誤類型** | 逾時也改為換下一個模型 |
| 6 | 修正後**還是**規則式 | 再讀 log | 3 個模型都等了 90 秒；查官方文件發現 Gemini 3.x 預設的思考程度（thinking）是 MEDIUM | 改為 `thinkingLevel: "LOW"`，並在模型不支援時自動移除設定 → **成功** |
| 7 | push 被 GitHub 拒絕（GH007） | git push | commit 使用了被設為隱私的 Email | 改用 GitHub noreply 信箱 |
| 8 | 同時重跑 3 個帳號，有的 23 篇、有的只有 6–8 篇 | 對照 GitHub Actions 每次執行的時間與長度 | 本機 Worker 和雲端 Worker 同時搶任務，被雲端（資料中心 IP）搶到的抓得少 | Demo 報告一次跑一個、由本機處理；README 註明 |
| 9 | 面試官回信說 Demo 密碼錯誤，但我自己登入正常 | 面試官回饋 | 推測是從信件複製時帶入看不見的空白（無法 100% 確認） | 登入表單自動去除前後空白，並用無痕視窗模擬面試官操作 |
| 10 | 登入模式只拿到 21 篇 | 看 Worker log：第 1 批 21 篇後完全不再增加 | AI 的捲動把滑鼠留在畫面左上角，登入後版面多了左側導覽列，捲到的是導覽列 | 先把滑鼠移到貼文區再捲動，並放寬停止條件 → **62 篇** |
| 11 | 登入視窗的圖片驗證點不下去 | 實際操作 | 自動化瀏覽器被偵測 | **不破解驗證**，改為從我平常已登入的 Chrome 複製 session（`login --cookie`） |
| 12 | 目標 50 篇卻抓到 62 篇 | 新增的 Dashboard「實際／目標」欄位 | 捲動一次載入一批，最後一批會超過 | 只分析最新 N 篇，讓多帳號比較的樣本數一致，並在報告註明 |
| 13 | 關鍵字幾乎全是紅色、一堆 0.01× | **我自己看報告看不懂**，截圖問 AI | 倍數用「平均值」計算，一篇爆文把平均拉得超高；而且紅綠色沒有說明 | 改用中位數、加圖例、樣本少淡色顯示、過濾「還有、需要」等常用詞 |
| 14 | 目標 50 篇的任務可能拿到 6 小時前的 8 篇快取 | AI 修改快取邏輯時發現 | 快取條件只要求 ≥5 篇 | 快取只有在篇數達標時才沿用 |

> **第 4–6 項的心得**：AI 的每一版修正在單元測試中都通過了，但都沒有解決真實問題。關鍵在於**每次都回去看 log 找證據**，而不是直接請 AI「再試一次」。

### 4-2 開發階段發現的邏輯問題

| # | AI 一開始的寫法 | 問題 | 修正 |
|---|---|---|---|
| 1 | mock 的曝光數由互動數反推 | 互動率變成隨機雜訊，看不出內容差異 | 曝光由觸及決定、互動率由內容決定 |
| 2 | 關鍵字直接用雙字詞統計 | 被每篇都有的樣板句洗版（如「沒什」「也覺」） | 過濾出現在 >30% 貼文的詞與虛詞，並支援 jieba 斷詞 |
| 3 | 時段差異 +7% 就建議「集中在下午發文」 | 把雜訊當成策略 | 差異 <10% 標示「差異不大」，不轉成建議 |
| 4 | 「帳號不存在」也會重試並改用 mock | 會產生**看似正常的假報告** | 帳號不存在時直接失敗，不使用 fallback |
| 5 | 登入後的 `next` 參數只檢查 `/` 開頭 | `//evil.com` 仍可造成 open redirect | 同時排除 `//` 開頭 |
| 6 | 用 Python `hash()` 產生編號 | 每次執行結果不同 | 改用 `hashlib`，結果可重現 |

---

## 5. 我認為 AI 幫助最大的部分

1. **把考題轉成 PRD 與任務拆解**：快速列出例外情境與 Given/When/Then，讓之後的每一步都有明確的驗收標準。
2. **大量容易出錯的樣板程式**：RLS policy、Supabase SSR 的 cookie 處理、retry／快取、CSV 跳脫字元、GitHub Actions 設定。
3. **部署的引導**：我第一次同時使用 Supabase、Vercel、GitHub Actions，AI 能一步一步說明每個設定的用途。
4. **讀 log 找原因**：給 AI 精確的錯誤訊息，它能很快縮小問題範圍。
5. **對照範例找差距**：把面試官的範例截圖給 AI，它能拆成「內容」與「設計」兩面列出可學的地方，並直接用我的報告渲染兩套配色預覽，讓我用看的做決定。

**AI 幫不上、需要人判斷的部分**：判斷結論在商業上是否合理（第 4-2 節第 1、3 項）、決定合規原則的取捨（是否登入、用哪個帳號）、確認問題「真的」被解決（第 4-1 節第 3–6、10 項）、以及「看不看得懂」這種使用者觀點（第 4-1 節第 13 項）。

---

## 6. 協作原則與本專案的實踐

| 問題 | 原則 | 本專案的實際做法 |
|---|---|---|
| 1. 任務怎麼切？ | 切成可驗收的小任務 | PRD 拆成 20 個任務，每個都有完成定義；除錯時一次只處理一個錯誤 |
| 2. 上下文餵多少？ | 只餵目標、相關檔案、規則、驗收標準 | 第一輪只給考題需求；之後只給相關檔案與 log 片段 |
| 3. 怎麼交接下一隻 AI？ | handoff：完成什麼、改哪些檔、測試結果、未解問題、下一步 | 每個 checkpoint 結束時請 AI 列出待辦清單；本 AI_LOG 第 4 節即可作為交接文件 |
| 4. 有 prompt 模板嗎？ | 角色、任務、限制、可改／不可改範圍、測試指令、輸出格式 | 見第 1-3 節 |
| 5. checkpoint 記什麼？ | 目標、進度、diff、測試結果、卡點、下一步、為什麼這樣改 | 每個修正都是獨立 commit，commit 訊息寫明原因（例如 `Treat Gemini timeouts as recoverable`） |
| 6. 每隻 AI 不同 branch？ | 重大功能分 branch | 本次為單人搭配單一 AI，在 `main` 上以小 commit 推進；若多人或多個 AI 協作，會讓每個功能各自開 branch |
| 7. 合版誰判斷？ | 人負責最後合版 | 前期每次修改都由我在本機執行、檢查結果後才 push；面試官回饋後時間較趕，我授權 AI 直接 push 到 `main`，但每次都由我 `git pull` 到 Mac、實際跑一次並看 log 確認，有問題就回報再修 |
| 8. 改到不該改的檔案？ | 用 git diff 檢查 | commit 前用 `git status` 確認修改的檔案，例如確認 `.env` 沒有被加入 |
| 9. 避免亂重構？ | 限制修改範圍、看 diff 面積 | 除錯階段的修改以小 patch 交付，只動指定檔案，並附對應的測試 |
| 10. 失控怎麼 rollback？ | 每個 checkpoint commit | 每個修正都是一個 commit，任何一步出問題都能回到上一版 |
