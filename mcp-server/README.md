# My Personal AI Brain - Remote MCP Server

這是 **My Personal AI Brain** 的專屬遠端 **Model Context Protocol (MCP) Server**。  
支援最新 MCP 2025-11-25 規範的 **Streamable HTTP (`/mcp`)** 與向後相容的 **Legacy SSE (`/sse`)**，能讓任何外部 AI Agent（例如 Claude Desktop、Cursor、Antigravity 或其他訂閱的遠端 Agentic 系統）安全地讀取、檢索、分類與建立你的個人 Firestore 靈感碎片與筆記。

---

## 核心特色

1. **雙協定支援**：
   * 最新標準：`POST/GET /mcp` (Streamable HTTP)
   * 舊版相容：`GET /sse` + `POST /messages` (Legacy SSE)
2. **安全與隔離 (Zero Leakage)**：
   * 兩種認證可並存：固定 Bearer Token（`MCP_API_KEY`，常數時間比對）與 OAuth（給 Claude 自訂連接器，只有 `DEFAULT_USER_UID` 的 Google 帳號能登入）。
   * 預設唯讀模式（`MCP_READ_ONLY` 未設定即唯讀），只開放搜尋與讀取工具。
   * 資料讀寫嚴格限定在 `DEFAULT_USER_UID` 底下，杜絕跨用戶越權。
3. **SSRF 內網防護**：
   * `read_url_content` 工具內建 IP 攔截機制，禁止存取 `localhost`、RFC1918 私有網段與雲端 Metadata 服務。
4. **前端完全相容與原子性**：
   * `move_item` 與 `delete_item` 採用 Firestore `runTransaction` 同步遷移/刪除 `details/note` 子集合，杜絕孤兒筆記。
   * 自動維護 `order: Date.now()` 排序欄位，確保前端 SortableJS 拖曳順序不崩潰。

---

## 可用 MCP 工具 (Tools)

| 工具名稱 | 用途說明 |
| :--- | :--- |
| `list_categories` | 列出所有可用分類（包含收件匣虛擬分類與 Firestore 自訂分類）。 |
| `get_inbox_items` | 取得收件匣中未分類的原始碎片。 |
| `get_category_items` | 取得特定分類（如 todos, learning, ideas, bookmarks）下的卡片清單。 |
| `move_item` | 將單一卡片移至目標分類（自動搬移 `details/note` 筆記，支援 dry-run 與 AI 理由記錄）。 |
| `batch_classify_items` | 一次批次整理最多 50 筆收件匣碎片。 |
| `create_item` | 在指定分類建立新卡片（若傳入 noteText 會自動轉為 Editor.js JSON 格式）。 |
| `delete_item` | 刪除卡片與關聯的筆記子集合。 |
| `search_items` | 跨分類全文搜尋卡片標題、正文與標籤（具備權重評分與 TL;DR 預覽）。 |
| `get_knowledge_graph` | 取得雙向鏈結知識圖譜 (LLM Wiki & Graph Network)，輸出 Obsidian 風格 `[[雙向鏈結]]` 與實體拓撲。 |
| `enrich_media_card` | 對指定卡片執行多模態影音/多圖深入解析（自動提取開源庫/指令/代碼、產出結構化筆記並對齊標籤）。 |
| `read_url_content` | 抓取並解析目標網址的正文內容（SSRF 安全防護，以 Readability 抽取乾淨 Markdown）。 |

### 唯讀模式 (`MCP_READ_ONLY`)

`MCP_READ_ONLY` **未設定時預設為唯讀**，只註冊 `list_categories`、`get_inbox_items`、`get_category_items`、`search_items`、`get_knowledge_graph` 五個工具（都帶 `readOnlyHint`）。
`move_item`、`batch_classify_items`、`create_item`、`delete_item`、`enrich_media_card` 會改寫資料，`read_url_content` 會代抓外部網址，唯讀模式都不註冊。
需要完整工具時，明確設定 `MCP_READ_ONLY=false`。這個設定對整台伺服器生效，Bearer Token 與 OAuth 連線看到的工具相同。

---

## 快速開始 (本地運行)

### 1. 安裝套件
```bash
cd mcp-server
npm install
```

### 2. 設定環境變數
複製 `.env.example` 為 `.env` 並填入你的資訊：
```ini
PORT=3000
APP_ID=my-personal-ai-brain
DEFAULT_USER_UID=your_firebase_auth_uid
MCP_API_KEY=your_super_secret_bearer_token
MCP_READ_ONLY=true

# Firebase Service Account JSON (可為 JSON 字串或檔案內容)
FIREBASE_SERVICE_ACCOUNT_KEY='{"type":"service_account",...}'

# OAuth（給 Claude 自訂連接器，選用；三項都設定才會開啟）
PUBLIC_BASE_URL=https://your-mcp.onrender.com
OAUTH_TOKEN_SECRET=至少 32 字元的隨機字串
FIREBASE_WEB_CONFIG='{"apiKey":"...","authDomain":"...","projectId":"...","appId":"..."}'
```

> **如何取得 Firebase Service Account？**
> 1. 前往 Firebase Console -> 專案設定 -> 服務帳戶 (Service Accounts)。
> 2. 點擊「產生新的私密金鑰 (Generate new private key)」並下載 JSON 檔案。

### 3. 啟動伺服器
```bash
npm start
```

---

## 雲端一鍵部署

### 部署至 Render / Fly.io / Docker

本專案內建 `Dockerfile` 與 `render.yaml`：
1. 將程式碼 Push 至 GitHub。
2. 在 **Render** 選擇「New Web Service」並連接本儲存庫（或使用 Blueprint `render.yaml`）。
3. 在環境變數中設定 `MCP_API_KEY`、`DEFAULT_USER_UID` 與 `FIREBASE_SERVICE_ACCOUNT_KEY`。
4. 部署完成後，取得公開網址，例如：`https://your-mcp.onrender.com`。

---

## 加成 Claude 自訂連接器 (OAuth)

Claude 的自訂連接器只接受 OAuth 或不驗證，不能設定固定 header。本伺服器內建單一使用者的 OAuth 授權伺服器：

* **探索**：未帶 Token 的 `/mcp` 請求回 `401`，`WWW-Authenticate` 指向 `/.well-known/oauth-protected-resource/mcp`；授權伺服器中繼資料在 `/.well-known/oauth-authorization-server`。
* **註冊**：Claude 以 Dynamic Client Registration（`/register`）自動註冊。`client_id` 本身是簽章過的註冊資料，伺服器重啟或休眠後仍有效，不需要資料庫。只接受 `OAUTH_ALLOWED_REDIRECT_URIS` 允許的轉址網址，預設是 `https://claude.ai/api/mcp/auth_callback`、`https://claude.com/api/mcp/auth_callback`，以及 Claude Code 用的 `http://localhost/callback`、`http://127.0.0.1/callback`（任何埠號）。
* **登入**：`/authorize` 顯示 Google 登入頁（Firebase Web Auth），伺服器以 `firebase-admin` 驗證 ID Token，只有 UID 等於 `DEFAULT_USER_UID`、且用 Google 登入的帳號能拿到授權碼。登入頁會顯示授權後要回到的網域。
* **Token**：授權碼需 PKCE S256、5 分鐘內單次使用；Access Token 1 小時、綁定 `/mcp` 網址；Refresh Token 30 天，每次換發都輪替，舊的不能再用，且會確認 Firebase 帳號未停用。
* **撤銷全部**：更換 `OAUTH_TOKEN_SECRET` 後重新部署，所有已發出的 Token 立即失效，Claude 會要求重新登入。
* **限制**：「已使用」紀錄存在記憶體，伺服器重啟後清空。單一使用者情境下風險很低，若要更嚴格可再接 Firestore。

### 部署到 Render 的步驟

1. **Render 建立服務**：New > Blueprint，選這個 repo，Blueprint 路徑填 `mcp-server/render.yaml`（或 New > Web Service，Root Directory 填 `mcp-server`）。
2. **在 Render 填環境變數**（Environment 頁籤，值只放在 Render，不要貼到聊天或程式碼裡）：
   * `DEFAULT_USER_UID`：你的 Firebase UID（本機 `.brainrc.json` 的 `uid`）。
   * `FIREBASE_SERVICE_ACCOUNT_KEY`：Service Account JSON 的完整內容。
   * `FIREBASE_WEB_CONFIG`：網頁版 Firebase 設定（本機 `docs/firebase.json` 的內容，壓成一行 JSON）。
   * `OAUTH_TOKEN_SECRET`、`MCP_API_KEY`：Blueprint 會自動產生，不用自己填。
   * `MCP_READ_ONLY`：Blueprint 預設 `true`。
   * `PUBLIC_BASE_URL`：可不填，Render 會自動提供 `RENDER_EXTERNAL_URL`。用自訂網域時才填。
3. **Firebase 授權網域**：Firebase Console > Authentication > Settings > Authorized domains，加入 Render 給的網域（例如 `your-mcp.onrender.com`），否則登入頁會顯示 unauthorized-domain。
4. **確認**：打開 `https://your-mcp.onrender.com/health` 看到 `ok`；`/.well-known/oauth-protected-resource/mcp` 的 `resource` 應等於 `https://your-mcp.onrender.com/mcp`。
5. **加成連接器**：Claude 的 Settings > Connectors（或 Plugins）> Add custom connector，URL 填 `https://your-mcp.onrender.com/mcp`，OAuth Client ID / Secret 留空。按 Connect 後會開啟登入頁，用你的 Google 帳號登入即可。

> Render 免費方案閒置約 15 分鐘會休眠，冷啟動可能超過 Claude 連線探索的 10 秒限制，第一次連線失敗時等伺服器醒來再按一次；常用的話建議改用不休眠的付費方案。

## 外部 Agent 連線設定 (Client Config)

### 在 Claude Desktop (或支援 MCP 的客戶端) 中設定：

編輯 Claude Desktop 設定檔 (`claude_desktop_config.json`)：

```json
{
  "mcpServers": {
    "my-personal-brain": {
      "url": "https://your-mcp.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer your_super_secret_bearer_token"
      }
    }
  }
}
```

> 若客戶端僅支援舊版 SSE，可將網址改為 `https://your-mcp.onrender.com/sse`。
