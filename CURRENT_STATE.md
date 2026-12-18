# feat(cli,p0-p2): 完成 P0–P2 全站升級、app.js 三大控制器抽離、brain CLI 雲端 Skill 接軌與重複網址清零

> **更新時間**：2026-12-18
> **專案核心**：以 Vanilla JavaScript（原生 ESM 零建置）、Firebase Firestore、Tailwind CDN、Google Gemini API 與 Node 24 CLI 打造之個人知識庫 PWA，支援 Local-First / BYOD、時間軸趨勢導航、分類聚焦與批次整理、Canvas 2D 知識圖譜、Remote MCP Server 與 `brain` 命令列工具。

## 本次對話目標

優化 `my-ai-brain` 介面與資料檢索體驗（看板標題跑版修復、時間軸精細化與趨勢折線圖、點卡直開編輯），完成系統全面體檢並落地 P0–P2 升級、啟動 `app.js` 模組化拆解（Step 1），並打造專為人類與 Antigravity 雲端 Session 設計的 `brain` CLI 與既有筆記搜尋索引回填。

## 已完成任務

* **[時間軸精細化、趨勢導航器與直開編輯（commit `699bcad`, `360795d`）]**：
  * 修復看板分類 Header 擠壓跑版；將時間軸升級為依具體日期分組＋純向量 SVG 7 日移動平均趨勢導航器（14/30/60 天、Hover Scrubber、點擊跳轉日期），並將時間軸點卡改為直接開啟編輯器。
  * `timeline-browser.mjs`、`timeline-analytics.mjs`、`tests/timeline-analytics.test.mjs`、`index.html`、`app.js`
* **[P0–P2 效能、資料衛生、聚焦視圖與介面升級（commit `5abe1c0`）]**：
  * **P0**：以 `categoryUnsubscribers` / `realtimeUnsubscribers` 修復 `onSnapshot` 監聽洩漏；衍生視圖 150ms debounce；看板單欄分頁（`BOARD_PAGE_SIZE = 25`）；新增 URL 去追蹤參數、跨分類重複網址防呆與「正文受防護」佔位筆記（Stub Note）辨識與徽章。
  * **P1**：新增全寬分類聚焦視圖（狀態／網域／關鍵字篩選＋多選批次搬移／加 Tag／刪除）、手寫筆記 `noteSearchText` 全局搜尋索引、編輯器內建「貼文補強」一鍵轉結構化筆記面板。
  * **P2**：頂部工具列統一單色線條 SVG＋`Ctrl+K` 提示、卡片操作列改採 `@media (hover: hover) and (pointer: fine)` 特徵偵測、移除 `<head>` 10 支同步阻塞 Editor.js 腳本改為按需延遲載入、全局搜尋鍵盤 `ArrowUp/Down/Enter` 導覽、`sw.js` 升級至 `ai-brain-v13`。
  * `card-hygiene.mjs`、`card-search.mjs`、`tag-filter.mjs`、`js/note-indexer.mjs`、`js/focus-view.mjs`、`js/editor-loader.mjs`、`tests/card-hygiene.test.mjs`、`tests/p1-p2-upgrades.test.mjs`、`index.html`、`app.js`、`sw.js`
* **[Step 1 重構：拆解 `app.js` 三大控制器（commit `61455ee`）]**：
  * 從 `app.js` 抽離聚焦視圖、知識圖譜與編輯器三個獨立控制器（`app.js` 縮減逾 1,020 行至 6,294 行），並同步修復批次搬移原先呼叫未定義 `moveCardWithSubcollections` 的 Bug。
  * `js/controllers/focus-controller.mjs`、`js/controllers/graph-controller.mjs`、`js/controllers/editor-controller.mjs`、`app.js`、`sw.js`
* **[`brain` CLI 與既有實質筆記索引回填（commits `91deccc`, `31e5137`, `04acc5f`）]**：
  * 建立零額外依賴的 Node 24 CLI，與前端共用 `card-hygiene.mjs` / `js/note-indexer.mjs` / `js/focus-view.mjs` 同一套契約；支援 `stats`、`categories`、`list`、`get`、`search`、`stubs`、`dedup`、`add`、`edit`、`note`、`move`、`delete`（預設軟刪除至 `trash`＋`auditLogs`）、`trash`、`restore`、`backfill-index`，全部支援 `--json`。
  * 實跑 `backfill-index` 安全略過 492 張佔位筆記並補齊 36 篇真實手寫筆記的 `noteSearchText`；修正誤記連結卡片 `wmimOaaa7x1EwHWAVZF7`；建立 gitignore 的本機 `.brainrc.json` 免帶環境變數。
  * `bin/brain.mjs`、`cli/brain-service.mjs`、`cli/SKILL.md`、`tests/brain-cli.test.mjs`、`package.json`、`.gitignore`
* **[零私鑰登入與 Firestore REST 模式（commit `a40d186`）]**：`brain login`／`whoami`／`logout` 以瀏覽器 Google 登入，`cli/auth-login.mjs`＋`cli/firestore-rest.mjs`（免 firebase-admin）；`scripts/install-cli.sh` 安裝；`--key` Admin 模式保留。目前只有 mock fetch 單測，尚無實機端對端驗收。
* **[MCP Server 雲端化（commits `114c7ee`、`0377a43`、`f5e1af4`、`e1d517d`）]**：唯讀模式（`MCP_READ_ONLY` 預設 true）、單一使用者 OAuth（PKCE／DCR／`allowedUid`）、部署為 Firebase Cloud Function 2nd gen `brainMcp`（`maxInstances:1`、未設 `minInstances`，冷啟動未實測）。
* **[封存上一版狀態快照]**：將前版狀態保存至 `docs/wrap-up/states/2026-09-10-1454.md`。

## 進行中與卡點 (In Progress & Blockers)

* **目前進度**：全專案 **156 / 156 單元測試通過**、全檔案 0 emoji。已完成 Antigravity 標準 Skill（`.agents/skills/my-ai-brain-cli/SKILL.md`＋全域 symlink）、`bin/brain.mjs` 軟連結執行修復與 `firebase-admin` 缺失提示護欄，並完成全庫 **9 組重複網址清零**（5 張合併文字、10 張軟刪至 `trash` 可一鍵還原）。
* **2026-12-18 使用者決策**：(1) `brain login --paste`（僅隱藏 stdin）＋網頁版「複製 CLI 登入碼」按鈕已完成，commit `393e272`（未 push），163/163 測試通過（需 `PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome`）；同 commit 補 IG 留言引流空殼辨識；(2) MCP 先維持唯讀，之後要升級為可寫可管理（`domain.js` 改接 `cli/brain-service.mjs`）。
* **已知缺口**：REST 模式 `listCollections()` 由 `categories` 推導（孤兒集合會漏）、`orderBy/limit` 為記憶體排序（單分類破千張需改 `runQuery`）；refreshToken 明文存 `~/.config/my-ai-brain/config.json`（0600）；`isStubResearchText()` 未攔 IG「留言領連結」空殼文案；MCP `search_items`（`domain.js`→`graph.js loadAllCards`）確認不讀 `noteSearchText` 與 `details/note`，待 MCP 升級可寫時一併改。
* **下一步**：
  0. 實機驗收 `brain login`＋`whoami`＋`stats`；`--paste` 完成後驗收；MCP 冷啟動實測。
  1. 在 Antigravity 雲端 Session 填入最小權限環境變數（`FIREBASE_SERVICE_ACCOUNT_KEY`、`DEFAULT_USER_UID`、`APP_ID`）即可透過 `my-ai-brain-cli` Skill 運作。
  2. 依兩段式分流消化佔位筆記（先補齊 GitHub／公開網頁 Stub；Threads／IG 社群 Stub 採按需補強）。
  3. 視需要繼續 Step 1 第二輪拆解（將剩餘 `app.js` 中的看板／AI 研讀佇列再抽成控制器），或升級至 Cloud Run Bearer Token 中繼方案。
* **卡點 (Blocker)**：無。

## 避坑指南 (Failed Approaches)

* **嘗試過的方法**：`backfill-index` 初版直接將所有 `details/note` 純文字寫入 `noteSearchText`。
  * **為什麼失敗**：`--dry-run` 實測發現資料庫有 492 筆社群反爬蟲產生的佔位筆記（含「由 Tier 1 / yt-dlp 自動解析來源」字樣），直接寫入會污染 `noteSearchText` 並把佔位卡誤判為有實質筆記。
  * **教訓**：所有批次索引與統計流程都必須先經 `isStubResearchText()` 過濾，且任何全庫寫入操作一律先跑 `--dry-run` 確認筆數。
* **嘗試過的方法**：抽離 `app.js` 區塊時未先盤點既有靜態測試對 `app.js` 原始碼的正規表達式斷言。
  * **為什麼失敗**：`tests/help-center.test.mjs`、`tests/web-research.test.mjs`、`tests/timeline-and-sparks-integration.test.mjs` 會直接 `readFile('app.js')` 驗證 `history.pushState`、`closeEditor` 等關鍵呼叫。
  * **教訓**：拆解 `app.js` 時保留薄代理外殼（特別是歷史路由與 `keyLayers` 接線），或同步更新對應整合測試；同時切記以 `node --test` 與 `npm run test:browser` 雙軌驗證（這次抽離因此即時揪出了未定義 `moveCardWithSubcollections` 的真實 Bug）。
* **嘗試過的方法**（保留既有）：傳統單中心力導向圖譜、分步搬移刪除 `details/note`、URL Query Token 認證。
  * **教訓**：圖譜採多焦點群島拓撲＋跨群斥力屏障；搬移／刪除一律使用 Firestore `runTransaction`；遠端認證採 `Authorization: Bearer`。

## 關鍵決策 (Key Decisions)

* **[以 `brain` CLI + `cli/SKILL.md` 作為雲端 Antigravity Session 主力介面，取代站內重複造 Chatbot]**：
  * **原因**：相較常駐載入大量 Schema 的 Remote MCP，CLI 平常 0 Token 消耗、可搭配 `--json` 與 Shell 批次處理 781 張卡片、人機共用同一套工具；且與網頁前端共用 `card-hygiene.mjs` / `js/note-indexer.mjs` / `js/focus-view.mjs` 避免資料契約分裂。
  * **被否決的方案**：在網頁內另做「Ask My Brain」對話抽屜，或僅靠 MCP 處理大量存量清理。
* **[CLI 刪除預設走軟刪除（`trash`）＋ `auditLogs` 審計護欄]**：
  * **原因**：將 781 張真實卡片交由自主雲端 Agent 管理時，硬刪風險過高；軟刪除搭配 `brain restore` 可一鍵還原卡片與 `details/note`。
  * **被否決的方案**：沿用 `mcp-server/src/services/domain.js` 的直接硬刪。
* **[雲端機器登入走 `brain login --paste`，不用 Firestore 當配對中繼]**（2026-12-18）：Firestore 規則要求登入，開公開配對集合會暴露 refreshToken；貼上碼只接受隱藏 stdin。
* **[維持零建置工具的原生 ESM 靜態架構，以 Lazy Load Editor.js 優化首屏]**：
  * **原因**：確保 GitHub Pages / 靜態伺服器開箱即用，同時移除 `<head>` 10 支同步阻塞腳本。
  * **被否決的方案**：強行導入 bundler 或 Tailwind CLI 建置管線。

## 交接備忘錄 (Handover Context)

目前程式碼位於 `main` 分支（`HEAD: 04acc5f`，工作目錄乾淨，領先 `origin/main` 2 筆 commit：`3fbe103` 與 `04acc5f`）。
本機已配置受 `.gitignore` 保護的 `.brainrc.json`（含 `uid` 與 `appId`）與 `mcp-server/service-account.json`，可直接執行 `brain` CLI 免帶環境變數。

接手後建議先執行：
```bash
cd /home/cdc/CCdevelopment/my-ai-brain
git status --short && git log -4 --oneline
npm test
node bin/brain.mjs stats
```
核心指南與模組位置：
* CLI 操作規範：`cli/SKILL.md`、`bin/brain.mjs`、`cli/brain-service.mjs`
* 前端共用衛生與索引模組：`card-hygiene.mjs`、`js/note-indexer.mjs`、`js/focus-view.mjs`、`js/editor-loader.mjs`
* 已抽離前端控制器：`js/controllers/{focus,graph,editor}-controller.mjs`
