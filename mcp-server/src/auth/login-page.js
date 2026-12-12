/**
 * OAuth /authorize 顯示的 Google 登入頁。
 * 以 Firebase Web Auth（signInWithPopup）登入，取得 ID Token 後送回伺服器驗證 UID。
 */

const FIREBASE_SDK_VERSION = '11.6.1';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[ch]);
}

/** 放進 <script> 的 JSON，避免 </script> 或 U+2028 斷開腳本。 */
function scriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function pickFirebaseWebConfig(config) {
  if (!config || typeof config !== 'object') return null;
  const { apiKey, authDomain, projectId, appId } = config;
  if (!apiKey || !authDomain || !projectId) return null;
  return { apiKey, authDomain, projectId, appId };
}

export function renderLoginPage({ ticket, clientName, redirectHost, callbackPath, firebaseWebConfig }) {
  const webConfig = pickFirebaseWebConfig(firebaseWebConfig);
  const configMissing = !webConfig;

  return `<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>My AI Brain 連接器登入</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", sans-serif;
      background: #0f172a; color: #f8fafc; }
    .card { width: 100%; max-width: 440px; background: #1e293b; border: 1px solid #334155;
      border-radius: 16px; padding: 32px; }
    h1 { font-size: 20px; margin: 0 0 12px; font-weight: 600; }
    p { font-size: 14px; line-height: 1.6; color: #cbd5e1; margin: 0 0 16px; }
    .meta { font-size: 13px; color: #cbd5e1; background: #0f172a; border: 1px solid #334155;
      border-radius: 8px; padding: 10px 12px; margin-bottom: 20px; line-height: 1.7; }
    .meta strong { color: #f8fafc; }
    button { width: 100%; padding: 12px 16px; border-radius: 10px; border: 1px solid #38bdf8;
      background: #0284c7; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .status { margin-top: 16px; font-size: 13px; line-height: 1.5; min-height: 20px; color: #94a3b8; }
    .status.ok { color: #4ade80; }
    .status.err { color: #f87171; }
  </style>
</head>
<body>
  <main class="card">
    <h1>授權存取 My AI Brain</h1>
    <p>登入後，下列應用程式可以讀取你的 My AI Brain 卡片。只有伺服器設定的那一個 Google 帳號能完成授權。</p>
    <div class="meta">
      應用程式：<strong>${escapeHtml(clientName || '未命名的應用程式')}</strong><br />
      授權後會回到：<strong>${escapeHtml(redirectHost || '（未知）')}</strong>
    </div>
    <button id="loginBtn" type="button"${configMissing ? ' disabled' : ''}>使用 Google 帳號登入並授權</button>
    <div id="status" class="status${configMissing ? ' err' : ''}">${
      configMissing ? '伺服器尚未設定 FIREBASE_WEB_CONFIG，無法登入。' : '如果回到的網址不是你預期的應用程式，請不要登入。'
    }</div>
  </main>
${configMissing ? '' : `
  <script type="module">
    import { initializeApp } from 'https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js';
    import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js';

    const firebaseConfig = ${scriptJson(webConfig)};
    const ticket = ${scriptJson(ticket)};
    const callbackPath = ${scriptJson(callbackPath)};
    const btn = document.getElementById('loginBtn');
    const statusEl = document.getElementById('status');
    const auth = getAuth(initializeApp(firebaseConfig));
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
        const cred = await signInWithPopup(auth, provider);
        const idToken = await cred.user.getIdToken(true);
        setStatus('正在確認帳號...');
        const resp = await fetch(callbackPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticket, idToken })
        });
        const data = await resp.json().catch(() => ({}));
        await signOut(auth).catch(() => {});
        if (!resp.ok || !data.redirect) {
          throw new Error(data.error || '授權失敗');
        }
        setStatus('授權完成，正在返回應用程式...', 'ok');
        window.location.replace(data.redirect);
      } catch (err) {
        if (err && err.code === 'auth/unauthorized-domain') {
          setStatus('這個網域還沒加入 Firebase Authentication 的授權網域（Authorized domains）。', 'err');
        } else if (err && err.code === 'auth/popup-blocked') {
          setStatus('瀏覽器擋下了登入視窗，請允許彈出視窗後再按一次。', 'err');
        } else {
          setStatus(err && err.message ? err.message : '登入失敗，請再試一次。', 'err');
        }
        btn.disabled = false;
      }
    });
  </script>`}
</body>
</html>`;
}
