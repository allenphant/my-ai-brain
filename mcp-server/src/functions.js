import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret, defineString } from 'firebase-functions/params';
import { createApp } from './app.js';
import { resolveReadOnly } from './server.js';
import { parseRedirectAllowlist } from './auth/oauth-provider.js';
import { parseFirebaseWebConfig } from './auth/firebase-identity.js';
import { detectPublicBaseUrl } from './public-url.js';

/**
 * Firebase Cloud Functions（第 2 代，Cloud Run）部署入口。
 * 使用函式的預設服務帳戶連 Firestore 與 Firebase Auth，不需要 Service Account 金鑰。
 *
 * 機密（firebase functions:secrets:set）：OAUTH_TOKEN_SECRET、MCP_API_KEY
 * 參數（部署時 CLI 會詢問，存進 .env.<專案 ID>）：DEFAULT_USER_UID、BRAIN_WEB_CONFIG 等
 * 注意：Firebase 保留 FIREBASE_、X_GOOGLE_、EXT_、KIT_ 開頭的名稱，參數不能用這些開頭
 */

const OAUTH_TOKEN_SECRET = defineSecret('OAUTH_TOKEN_SECRET');
const MCP_API_KEY = defineSecret('MCP_API_KEY');

const DEFAULT_USER_UID = defineString('DEFAULT_USER_UID', {
  description: '唯一能登入連接器的 Firebase UID'
});
const BRAIN_WEB_CONFIG = defineString('BRAIN_WEB_CONFIG', {
  description: '網頁版 Firebase 設定 JSON（docs/firebase.json 的內容，一行）'
});
const MCP_READ_ONLY = defineString('MCP_READ_ONLY', {
  default: 'true',
  description: 'true 只開搜尋與讀取工具；false 開放全部工具'
});
const PUBLIC_BASE_URL = defineString('PUBLIC_BASE_URL', {
  default: '',
  description: '留空會自動使用函式的 run.app 網址；用自訂網域時才填'
});
const APP_ID = defineString('APP_ID', { default: 'my-personal-ai-brain' });
const OAUTH_ALLOWED_REDIRECT_URIS = defineString('OAUTH_ALLOWED_REDIRECT_URIS', {
  default: '',
  description: '留空使用預設：Claude 與 Claude Code 的 callback'
});

const appsByBaseUrl = new Map();

function appFor(req) {
  const publicBaseUrl = detectPublicBaseUrl({
    configured: PUBLIC_BASE_URL.value(),
    host: req.get ? req.get('host') : req.headers?.host
  });
  if (!appsByBaseUrl.has(publicBaseUrl)) {
    // services/firestore.js 從環境變數讀 APP_ID 與 UID
    process.env.APP_ID = APP_ID.value();
    process.env.DEFAULT_USER_UID = DEFAULT_USER_UID.value();
    const { app } = createApp({
      apiKey: MCP_API_KEY.value(),
      readOnly: resolveReadOnly(MCP_READ_ONLY.value()),
      publicBaseUrl,
      oauthSecret: OAUTH_TOKEN_SECRET.value(),
      allowedUid: DEFAULT_USER_UID.value(),
      allowedRedirectUris: parseRedirectAllowlist(OAUTH_ALLOWED_REDIRECT_URIS.value()),
      firebaseWebConfig: parseFirebaseWebConfig(BRAIN_WEB_CONFIG.value())
    });
    appsByBaseUrl.set(publicBaseUrl, app);
  }
  return appsByBaseUrl.get(publicBaseUrl);
}

export const brainMcp = onRequest(
  {
    region: 'asia-east1',
    invoker: 'public',
    secrets: [OAUTH_TOKEN_SECRET, MCP_API_KEY],
    memory: '512MiB',
    timeoutSeconds: 300,
    // 單一使用者：一個實例就夠，也讓舊版 SSE 的連線狀態留在同一個實例
    maxInstances: 1,
    concurrency: 80
  },
  (req, res) => appFor(req)(req, res)
);
