---
name: my-ai-brain-cli
description: 使用 brain CLI 管理與查詢 My AI Brain 個人知識庫（跨分類全文檢索、瀏覽器登入連結帳戶、新增、補充筆記、清理佔位卡片、去重與安全軟刪除還原）
---

# My AI Brain CLI 操作指南

當需要查詢、抓取、整理、新增或維護使用者的 `my-ai-brain` 知識庫時，優先透過 `brain` CLI 執行，而非手寫臨時 Firestore 腳本。

## 首次使用與帳戶登入引導（跨電腦／新 Agent 必讀）

1. **檢查是否已安裝與登入**
   - 先執行 `brain whoami --json`（若 `brain` 不在 `PATH`，可在專案目錄跑 `bash scripts/install-cli.sh`，或使用 `node bin/brain.mjs whoami --json`）。
   - 若回傳 `authMode: "not-logged-in"`：
     - **一般本機電腦**：引導使用者執行 `brain login`（或 `brain login --no-browser` 並將終端機印出的 `http://localhost:<port>/` 網址交給使用者以瀏覽器完成 Google 登入）。
     - **雲端機器／SSH／無瀏覽器環境**：引導使用者開啟網頁版 My AI Brain -> 右上角「系統設定」-> 點擊「複製 CLI 登入碼」，接著在終端機執行 `brain login --paste` 並於**隱藏 stdin 提示中貼上**（嚴禁透過位置參數、旗標值或環境變數傳入登入碼）。
     - 登入成功後會將 `refreshToken` 與 `uid` 安全保存於 `~/.config/my-ai-brain/config.json`（權限 `0600`），**零額外依賴、不需 Service Account 私鑰**，且完全受使用者 Firestore Security Rules 保護。
     - **無頭自動化 CI（無法人工貼碼）**：可注入環境變數 `DEFAULT_USER_UID` 與 `FIREBASE_SERVICE_ACCOUNT_KEY`，並於專案根目錄執行 `npm ci --prefix mcp-server`。

2. **指令呼叫規範**
   - **Agent 呼叫時一律加上 `--json`**，以取得結構化 JSON 輸出。
   - 支援 `brain logout` 清除本機憑證。

## 常用指令工作流

1. **健檢與檢索（唯讀）**
   - `brain whoami --json`：確認目前認證模式（`user-rest` 或 `service-account`）與 UID。
   - `brain stats --json`：檢視總卡片數、實質筆記、佔位筆記（Stub）、無 Tag 與重複網址數量。
   - `brain categories --json`：取得所有分類 ID 與名稱對照。
   - `brain list [category] [--limit 25] [--status all|real|stub|none|untagged] [--domain all|threads|instagram|github|youtube|x|other_web|text_only] [--query "..."] --json`：依條件列出指定分類卡片。
   - `brain search "<關鍵字>" --limit 20 --json`：跨全庫搜尋（含卡片正文、標籤與手寫筆記 `noteSearchText`）。
   - `brain get <category> <cardId> --json`：讀取單張卡片完整正文與筆記純文字（`notePlainText`）。

2. **清理與維護**
   - `brain stubs [--cat <col>] --limit 30 --json`：列出受社群反爬蟲防護的佔位筆記卡片。
   - `brain dedup --json`：找出跨分類重複網址群組。
   - `brain backfill-index --dry-run --json`：預覽缺少 `noteSearchText` 的既有筆記，確認後移除 `--dry-run` 執行回填。

3. **安全寫入與整理**
   - `brain add "<內容與網址>" --cat <col> [--note "..."] [--tags "Tag1,Tag2"] --json`：自動清除追蹤參數並阻擋重複網址（強制建立才加 `--force`）。
   - `brain edit <category> <cardId> --text "<新內容>" --json`：修改卡片正文（自動清除追蹤參數並更新 `cardSearchText`）。
   - `brain note <category> <cardId> --text "<整理後筆記>" --replace-stub --json`：寫入結構化筆記、自動同步 `noteSearchText` 並在原為佔位筆記時直接取代。
   - `brain move <cardId> --from <src> --to <dst> --json`：原子搬移卡片與 `details/note`（支援 `--dry-run`）。
   - `brain delete <category> <cardId> --json`：**預設走軟刪除（Soft Delete）**，備份進 `trash` 並寫入 `auditLogs`。禁止未經使用者明確同意使用 `--hard`。
   - `brain trash --json` / `brain restore <trashId> --json`：檢視與一鍵還原軟刪除卡片。
