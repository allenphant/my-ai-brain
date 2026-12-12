---
name: my-ai-brain-cli
description: 使用 brain CLI 管理與查詢 My AI Brain 個人知識庫（跨分類全文檢索、新增、補充筆記、清理佔位卡片、去重與安全軟刪除還原）
---

# My AI Brain CLI 操作指南

當需要查詢、抓取、整理、新增或維護使用者的 `my-ai-brain` 知識庫時，優先透過 `brain` CLI 執行，而非手寫臨時 Firestore 腳本。

## 環境與憑證準備（本機與 Antigravity 雲端 Session）

1. **指令呼叫方式**
   - 若已全域安裝（`npm link`）：直接執行 `brain <command> --json`
   - 若在 `my-ai-brain` 專案目錄內：`node bin/brain.mjs <command> --json`
   - 若在其他專案目錄呼叫本機知識庫：`node /home/cdc/CCdevelopment/my-ai-brain/bin/brain.mjs <command> --json`（或使用已連結的 `brain`）
   - **Agent 呼叫時一律加上 `--json`**，以取得結構化 JSON 輸出。

2. **雲端 Session 首次啟動檢查**
   - `brain` CLI 依賴 `mcp-server/node_modules/firebase-admin`。
   - 若在全新的 Antigravity 雲端容器看到缺少 `firebase-admin` 錯誤，先在 `my-ai-brain` 根目錄執行一次：
     ```bash
     npm ci --prefix mcp-server
     ```

3. **憑證來源（依序自動偵測）**
   - 環境變數：`DEFAULT_USER_UID`、`FIREBASE_SERVICE_ACCOUNT_KEY`（JSON 字串或金鑰檔路徑）、`APP_ID`（預設 `my-personal-ai-brain`）
   - 專案根目錄 `.brainrc.json`（受 `.gitignore` 保護，僅限本機）
   - 使用者全域設定檔 `~/.config/my-ai-brain/config.json`

## 常用指令工作流

1. **健檢與檢索（唯讀）**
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
