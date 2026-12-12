/**
 * Interactive Browser Google Sign-In for `brain login`
 * 在本機開啟一次性 localhost 登入頁，透過 Firebase Web Auth 完成 Google 登入並取得 refreshToken + uid
 * 全程不需下載 Firebase Service Account 私鑰，並遵守 Firestore Security Rules
 */

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export const USER_CONFIG_DIR = path.join(os.homedir(), '.config', 'my-ai-brain');
export const USER_CONFIG_PATH = path.join(USER_CONFIG_DIR, 'config.json');

export function readUserConfig(configPath = USER_CONFIG_PATH) {
    if (!fs.existsSync(configPath)) return {};
    try {
        return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch {
        return {};
    }
}

export function writeUserConfig(config, configPath = USER_CONFIG_PATH) {
    const dir = path.dirname(configPath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    try {
        fs.chmodSync(configPath, 0o600);
    } catch {
        // Windows 等平台忽略 chmod
    }
}

export function loadFirebaseWebConfig({ repoRoot, explicitPath = '', existingConfig = {} } = {}) {
    if (explicitPath) {
        if (!fs.existsSync(explicitPath)) {
            throw new Error(`找不到指定的 Firebase 設定檔：${explicitPath}`);
        }
        return JSON.parse(fs.readFileSync(explicitPath, 'utf8'));
    }
    if (existingConfig?.firebaseConfig?.apiKey && existingConfig?.firebaseConfig?.projectId) {
        return existingConfig.firebaseConfig;
    }
    const repoDefault = path.join(repoRoot, 'docs', 'firebase.json');
    if (fs.existsSync(repoDefault)) {
        return JSON.parse(fs.readFileSync(repoDefault, 'utf8'));
    }
    throw new Error('找不到 Firebase Web Config。請提供 --firebase-config <path> 或確認 docs/firebase.json 存在。');
}

function openBrowser(url) {
    try {
        let cmd;
        let args;
        if (process.platform === 'darwin') {
            cmd = 'open';
            args = [url];
        } else if (process.platform === 'win32') {
            cmd = 'cmd';
            args = ['/c', 'start', '', url];
        } else {
            cmd = 'xdg-open';
            args = [url];
        }
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
        child.on('error', () => {});
        child.unref();
    } catch {
        // 無法自動開啟瀏覽器時由終端機顯示網址讓使用者手動開啟
    }
}

function buildLoginHtml({ firebaseConfig, state }) {
    const safeConfig = JSON.stringify({
        apiKey: firebaseConfig.apiKey,
        authDomain: firebaseConfig.authDomain,
        projectId: firebaseConfig.projectId,
        appId: firebaseConfig.appId
    });
    const safeState = JSON.stringify(state);
    const safeProjectId = String(firebaseConfig.projectId || '').replace(/[<>&"]/g, '');

    return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>My AI Brain CLI 登入</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", sans-serif;
      background: #0f172a;
      color: #f8fafc;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: #1e293b;
      border: 1px solid #334155;
      border-radius: 16px;
      padding: 32px;
      box-shadow: 0 20px 45px rgba(0,0,0,0.35);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
    }
    .brand svg { width: 28px; height: 28px; stroke: #38bdf8; fill: none; }
    h1 { font-size: 20px; margin: 0; font-weight: 600; }
    p { font-size: 14px; line-height: 1.6; color: #cbd5e1; margin: 0 0 20px; }
    .meta {
      font-size: 12px;
      color: #94a3b8;
      background: #0f172a;
      border: 1px solid #334155;
      border-radius: 8px;
      padding: 10px 12px;
      margin-bottom: 20px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    button {
      width: 100%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 12px 16px;
      border-radius: 10px;
      border: 1px solid #38bdf8;
      background: #0284c7;
      color: #ffffff;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    button:hover { background: #0369a1; }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .status {
      margin-top: 16px;
      font-size: 13px;
      line-height: 1.5;
      min-height: 20px;
      color: #94a3b8;
    }
    .status.ok { color: #4ade80; }
    .status.err { color: #f87171; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <svg viewBox="0 0 24 24" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 3a6 6 0 0 0-6 6c0 1.4.48 2.68 1.28 3.7A4.5 4.5 0 0 0 9 21h6a4.5 4.5 0 0 0 1.72-8.3A5.98 5.98 0 0 0 18 9a6 6 0 0 0-6-6Z"/>
        <path d="M12 3v18"/>
      </svg>
      <h1>My AI Brain CLI 帳戶連結</h1>
    </div>
    <p>請使用與網頁版 My AI Brain 相同的 Google 帳號登入。登入後 CLI 只會取得你個人 UID 範圍內的存取權限，不會下載管理員私鑰。</p>
    <div class="meta">Firebase Project: ${safeProjectId}</div>
    <button id="loginBtn" type="button">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>
        <polyline points="10 17 15 12 10 7"/>
        <line x1="15" y1="12" x2="3" y2="12"/>
      </svg>
      <span>使用 Google 帳號登入</span>
    </button>
    <div id="status" class="status">等待點擊登入...</div>
  </main>

  <script type="module">
    import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
    import { getAuth, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';

    const firebaseConfig = ${safeConfig};
    const state = ${safeState};
    const btn = document.getElementById('loginBtn');
    const statusEl = document.getElementById('status');

    const app = initializeApp(firebaseConfig);
    const auth = getAuth(app);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });

    function setStatus(msg, cls = '') {
      statusEl.textContent = msg;
      statusEl.className = 'status ' + cls;
    }

    btn.addEventListener('click', async () => {
      btn.disabled = true;
      setStatus('正在開啟 Google 登入視窗...');
      try {
        const result = await signInWithPopup(auth, provider);
        const user = result.user;
        const payload = {
          state,
          uid: user.uid,
          email: user.email || '',
          displayName: user.displayName || '',
          refreshToken: user.refreshToken || user.stsTokenManager?.refreshToken || ''
        };
        if (!payload.refreshToken) {
          throw new Error('無法取得 Firebase refreshToken，請重新嘗試。');
        }
        setStatus('登入成功，正在將憑證安全寫回 CLI...');
        const res = await fetch('/callback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res.ok) {
          throw new Error('CLI 回呼驗證失敗（HTTP ' + res.status + '）');
        }
        setStatus('連結完成（' + (payload.email || payload.uid) + '），可以關閉此視窗並回到終端機。', 'ok');
      } catch (err) {
        btn.disabled = false;
        setStatus('登入失敗：' + (err?.message || String(err)), 'err');
      }
    });
  </script>
</body>
</html>`;
}

export async function runBrowserLogin({
    repoRoot,
    appId = 'my-personal-ai-brain',
    firebaseConfigPath = '',
    openInBrowser = true,
    timeoutMs = 180_000,
    configPath = USER_CONFIG_PATH
} = {}) {
    const existing = readUserConfig(configPath);
    const firebaseConfig = loadFirebaseWebConfig({
        repoRoot,
        explicitPath: firebaseConfigPath,
        existingConfig: existing
    });
    const state = crypto.randomBytes(16).toString('hex');
    const html = buildLoginHtml({ firebaseConfig, state });

    return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;

        const server = http.createServer((req, res) => {
            const urlObj = new URL(req.url || '/', 'http://localhost');

            if (req.method === 'GET' && urlObj.pathname === '/') {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(html);
                return;
            }

            if (req.method === 'POST' && urlObj.pathname === '/callback') {
                let raw = '';
                req.on('data', chunk => {
                    raw += chunk;
                    if (raw.length > 64 * 1024) req.destroy();
                });
                req.on('end', () => {
                    try {
                        const body = JSON.parse(raw || '{}');
                        if (body.state !== state) {
                            res.writeHead(403, { 'Content-Type': 'application/json' });
                            res.end(JSON.stringify({ error: 'Invalid state' }));
                            return;
                        }
                        if (!body.uid || !body.refreshToken) {
                            res.writeHead(400, { 'Content-Type': 'application/json' });
                            res.end(JSON.stringify({ error: 'Missing uid or refreshToken' }));
                            return;
                        }

                        const nextConfig = {
                            ...existing,
                            authMode: 'user',
                            appId: appId || existing.appId || 'my-personal-ai-brain',
                            uid: body.uid,
                            email: body.email || '',
                            displayName: body.displayName || '',
                            refreshToken: body.refreshToken,
                            firebaseConfig: {
                                apiKey: firebaseConfig.apiKey,
                                authDomain: firebaseConfig.authDomain,
                                projectId: firebaseConfig.projectId,
                                storageBucket: firebaseConfig.storageBucket || '',
                                messagingSenderId: firebaseConfig.messagingSenderId || '',
                                appId: firebaseConfig.appId || ''
                            },
                            loggedInAt: new Date().toISOString()
                        };
                        writeUserConfig(nextConfig, configPath);

                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ ok: true }));

                        if (!settled) {
                            settled = true;
                            clearTimeout(timer);
                            server.close(() => {
                                resolve({
                                    success: true,
                                    authMode: 'user',
                                    uid: nextConfig.uid,
                                    email: nextConfig.email,
                                    projectId: nextConfig.firebaseConfig.projectId,
                                    appId: nextConfig.appId,
                                    configPath
                                });
                            });
                        }
                    } catch (err) {
                        res.writeHead(400, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: err.message }));
                    }
                });
                return;
            }

            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
        });

        server.on('error', err => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                reject(err);
            }
        });

        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            const port = typeof addr === 'object' && addr ? addr.port : 0;
            const loginUrl = `http://localhost:${port}/`;

            console.error(`請在瀏覽器開啟以下網址完成 Google 登入：\n  ${loginUrl}\n`);
            if (openInBrowser) {
                openBrowser(loginUrl);
            }

            timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    server.close(() => {
                        reject(new Error('等待瀏覽器登入逾時（3 分鐘）。請重新執行 brain login。'));
                    });
                }
            }, timeoutMs);
        });
    });
}

export function runLogout({ configPath = USER_CONFIG_PATH } = {}) {
    const existing = readUserConfig(configPath);
    if (!existing.refreshToken && !existing.authMode) {
        return { success: true, alreadyLoggedOut: true, configPath };
    }
    const next = { ...existing };
    delete next.refreshToken;
    delete next.authMode;
    delete next.email;
    delete next.displayName;
    delete next.loggedInAt;
    writeUserConfig(next, configPath);
    return { success: true, loggedOut: true, configPath };
}
