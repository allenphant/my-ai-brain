import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTargetError,
  InvalidTokenError
} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { createSigner, randomId } from './signed-token.js';
import { renderLoginPage } from './login-page.js';

/**
 * 單一使用者的 MCP OAuth 授權伺服器（給 Claude 自訂連接器用）。
 *
 * - Claude 以 Dynamic Client Registration 註冊；client_id 本身是簽章過的註冊資料，
 *   所以重啟後仍有效，不用資料庫。
 * - /authorize 顯示 Google 登入頁（Firebase Web Auth），只有 Firebase UID 等於
 *   allowedUid 的帳號能拿到授權碼。
 * - Access Token 綁定 resource（MCP 網址），1 小時到期；Refresh Token 30 天，每次換發都輪替。
 */

export const SCOPE_READ = 'brain:read';
export const SCOPE_WRITE = 'brain:write';

export const DEFAULT_ALLOWED_REDIRECT_URIS = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  // Claude Code 使用 loopback 轉址，埠號每次不同（RFC 8252 §7.3）
  'http://localhost/callback',
  'http://127.0.0.1/callback'
];

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

const LOGIN_TICKET_TTL = 10 * 60;
const AUTH_CODE_TTL = 5 * 60;
const ACCESS_TOKEN_TTL = 60 * 60;
const REFRESH_TOKEN_TTL = 30 * 24 * 60 * 60;

export function parseRedirectAllowlist(raw) {
  if (!raw || !String(raw).trim()) return [...DEFAULT_ALLOWED_REDIRECT_URIS];
  return String(raw)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 完全相同，或兩者都是 loopback 且只差在埠號。 */
export function redirectUriAllowed(candidate, allowlist) {
  let cand;
  try {
    cand = new URL(candidate);
  } catch {
    return false;
  }
  if (cand.hash) return false;
  return allowlist.some((entry) => {
    if (entry === candidate) return true;
    let allowed;
    try {
      allowed = new URL(entry);
    } catch {
      return false;
    }
    if (!LOOPBACK_HOSTS.has(cand.hostname) || !LOOPBACK_HOSTS.has(allowed.hostname)) return false;
    return (
      cand.protocol === allowed.protocol &&
      cand.hostname === allowed.hostname &&
      cand.pathname === allowed.pathname &&
      cand.search === allowed.search
    );
  });
}

function normalizeResource(url) {
  const u = new URL(String(url));
  u.hash = '';
  return u.href.replace(/\/$/, '');
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

/** 記住已用過的 jti（授權碼單次使用、Refresh Token 輪替、撤銷）。重啟即清空。 */
class UsedIdSet {
  constructor() {
    this.map = new Map();
  }
  has(id) {
    return this.map.has(id);
  }
  add(id, exp) {
    this.map.set(id, exp);
    if (this.map.size > 5000) this.prune();
  }
  prune() {
    const now = nowSeconds();
    for (const [id, exp] of this.map) {
      if (exp < now) this.map.delete(id);
    }
  }
}

/**
 * @param {object} options
 * @param {string} options.secret OAUTH_TOKEN_SECRET
 * @param {string} options.allowedUid 唯一能登入的 Firebase UID (DEFAULT_USER_UID)
 * @param {URL|string} options.resourceUrl MCP 端點完整網址，例如 https://x.onrender.com/mcp
 * @param {string[]} [options.allowedRedirectUris]
 * @param {string[]} [options.scopes] 要發給 Token 的 scope
 * @param {object} [options.firebaseWebConfig] 登入頁用的 Firebase Web 設定
 * @param {(idToken: string) => Promise<{uid: string, signInProvider?: string, email?: string}>} options.verifyIdToken
 * @param {(uid: string) => Promise<boolean>} [options.isUserActive] 換發 Refresh Token 時確認帳號仍可用
 * @param {string} [options.callbackPath]
 */
export function createOAuthProvider(options) {
  const {
    secret,
    allowedUid,
    allowedRedirectUris = DEFAULT_ALLOWED_REDIRECT_URIS,
    scopes = [SCOPE_READ],
    firebaseWebConfig = null,
    verifyIdToken,
    isUserActive = async () => true,
    callbackPath = '/oauth/callback'
  } = options;

  if (!allowedUid) throw new Error('DEFAULT_USER_UID is required for OAuth.');
  if (typeof verifyIdToken !== 'function') throw new Error('verifyIdToken is required for OAuth.');

  const signer = createSigner(secret);
  const resource = normalizeResource(options.resourceUrl);
  const usedCodes = new UsedIdSet();
  const usedRefresh = new UsedIdSet();
  const revoked = new UsedIdSet();

  function checkResource(requested) {
    if (requested && normalizeResource(requested) !== resource) {
      throw new InvalidTargetError('Unknown resource');
    }
  }

  function grantedScopes(requested) {
    if (!requested || requested.length === 0) return [...scopes];
    const granted = requested.filter((s) => scopes.includes(s));
    return granted.length > 0 ? granted : [...scopes];
  }

  function issueTokens({ clientId, uid, scopeList }) {
    const now = nowSeconds();
    const accessToken = signer.sign({
      typ: 'access',
      jti: randomId(),
      cid: clientId,
      sub: uid,
      aud: resource,
      scp: scopeList,
      iat: now,
      exp: now + ACCESS_TOKEN_TTL
    });
    const refreshToken = signer.sign({
      typ: 'refresh',
      jti: randomId(),
      cid: clientId,
      sub: uid,
      aud: resource,
      scp: scopeList,
      iat: now,
      exp: now + REFRESH_TOKEN_TTL
    });
    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL,
      refresh_token: refreshToken,
      scope: scopeList.join(' ')
    };
  }

  const clientsStore = {
    async getClient(clientId) {
      const p = signer.verify(clientId, 'client');
      if (!p || !Array.isArray(p.ru)) return undefined;
      const client = {
        client_id: clientId,
        client_id_issued_at: p.iat,
        redirect_uris: p.ru,
        client_name: p.n,
        token_endpoint_auth_method: p.am,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code']
      };
      if (p.am && p.am !== 'none') {
        client.client_secret = signer.derive('client_secret', clientId);
        client.client_secret_expires_at = 0;
      }
      return client;
    },

    async registerClient(info) {
      const redirectUris = info.redirect_uris || [];
      if (redirectUris.length === 0) {
        throw new InvalidClientMetadataError('redirect_uris is required');
      }
      const rejected = redirectUris.filter((uri) => !redirectUriAllowed(uri, allowedRedirectUris));
      if (rejected.length > 0) {
        throw new InvalidClientMetadataError(`redirect_uri not allowed on this server: ${rejected.join(', ')}`);
      }
      const authMethod = info.token_endpoint_auth_method || 'none';
      const clientId = signer.sign({
        typ: 'client',
        v: 1,
        ru: redirectUris,
        n: typeof info.client_name === 'string' ? info.client_name.slice(0, 100) : undefined,
        am: authMethod,
        iat: info.client_id_issued_at || nowSeconds()
      });
      const result = {
        ...info,
        client_id: clientId,
        client_id_issued_at: info.client_id_issued_at || nowSeconds(),
        token_endpoint_auth_method: authMethod,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code']
      };
      if (authMethod === 'none') {
        delete result.client_secret;
        delete result.client_secret_expires_at;
      } else {
        result.client_secret = signer.derive('client_secret', clientId);
        result.client_secret_expires_at = 0;
      }
      return result;
    }
  };

  async function authorize(client, params, res) {
    checkResource(params.resource);
    const ticket = signer.sign({
      typ: 'login',
      cid: client.client_id,
      ru: params.redirectUri,
      cc: params.codeChallenge,
      st: params.state,
      scp: grantedScopes(params.scopes),
      exp: nowSeconds() + LOGIN_TICKET_TTL
    });
    let redirectHost = '';
    try {
      redirectHost = new URL(params.redirectUri).host;
    } catch {
      redirectHost = '';
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.status(200).send(
      renderLoginPage({
        ticket,
        clientName: client.client_name || '',
        redirectHost,
        callbackPath,
        firebaseWebConfig
      })
    );
  }

  /**
   * 登入頁送回 Firebase ID Token 後呼叫。成功回傳帶授權碼的轉址網址。
   * 失敗丟出帶 status 的錯誤（400 票券無效、401 Token 無效、403 帳號不符）。
   */
  async function completeLogin({ ticket, idToken }) {
    const t = signer.verify(ticket, 'login');
    if (!t) {
      const err = new Error('登入連結已失效，請回到 Claude 重新連線。');
      err.status = 400;
      throw err;
    }
    let identity;
    try {
      identity = await verifyIdToken(String(idToken || ''));
    } catch {
      const err = new Error('Google 登入驗證失敗，請再試一次。');
      err.status = 401;
      throw err;
    }
    if (!identity || identity.uid !== allowedUid) {
      const err = new Error('這個 Google 帳號沒有權限使用此伺服器。');
      err.status = 403;
      throw err;
    }
    if (identity.signInProvider && identity.signInProvider !== 'google.com') {
      const err = new Error('請使用 Google 帳號登入。');
      err.status = 403;
      throw err;
    }

    const code = signer.sign({
      typ: 'code',
      jti: randomId(),
      cid: t.cid,
      ru: t.ru,
      cc: t.cc,
      scp: t.scp,
      sub: identity.uid,
      exp: nowSeconds() + AUTH_CODE_TTL
    });
    const target = new URL(t.ru);
    target.searchParams.set('code', code);
    if (t.st !== undefined && t.st !== null) target.searchParams.set('state', t.st);
    return target.href;
  }

  function readCode(client, authorizationCode) {
    const c = signer.verify(authorizationCode, 'code');
    if (!c || c.cid !== client.client_id) {
      throw new InvalidGrantError('Invalid or expired authorization code');
    }
    if (usedCodes.has(c.jti)) {
      throw new InvalidGrantError('Authorization code already used');
    }
    return c;
  }

  async function challengeForAuthorizationCode(client, authorizationCode) {
    return readCode(client, authorizationCode).cc;
  }

  async function exchangeAuthorizationCode(client, authorizationCode, _codeVerifier, redirectUri, requestedResource) {
    const c = readCode(client, authorizationCode);
    if (redirectUri !== undefined && redirectUri !== c.ru) {
      throw new InvalidGrantError('redirect_uri does not match the authorization request');
    }
    checkResource(requestedResource);
    if (c.sub !== allowedUid) {
      throw new InvalidGrantError('User is not allowed');
    }
    usedCodes.add(c.jti, c.exp);
    return issueTokens({ clientId: client.client_id, uid: c.sub, scopeList: c.scp || [...scopes] });
  }

  async function exchangeRefreshToken(client, refreshToken, requestedScopes, requestedResource) {
    const r = signer.verify(refreshToken, 'refresh');
    if (!r || r.cid !== client.client_id || r.aud !== resource) {
      throw new InvalidGrantError('Invalid or expired refresh token');
    }
    if (usedRefresh.has(r.jti) || revoked.has(r.jti)) {
      throw new InvalidGrantError('Refresh token already used or revoked');
    }
    checkResource(requestedResource);
    if (r.sub !== allowedUid || !(await isUserActive(r.sub))) {
      throw new InvalidGrantError('User is not allowed');
    }
    usedRefresh.add(r.jti, r.exp);
    let scopeList = r.scp || [...scopes];
    if (requestedScopes && requestedScopes.length > 0) {
      const narrowed = requestedScopes.filter((s) => scopeList.includes(s));
      if (narrowed.length > 0) scopeList = narrowed;
    }
    return issueTokens({ clientId: client.client_id, uid: r.sub, scopeList });
  }

  async function verifyAccessToken(token) {
    const a = signer.verify(token, 'access');
    if (!a || a.aud !== resource || a.sub !== allowedUid || revoked.has(a.jti)) {
      throw new InvalidTokenError('Invalid or expired access token');
    }
    return {
      token,
      clientId: a.cid,
      scopes: a.scp || [],
      expiresAt: a.exp,
      resource: new URL(resource),
      extra: { uid: a.sub, authType: 'oauth' }
    };
  }

  async function revokeToken(client, request) {
    const p = signer.verify(request.token, null);
    if (p && p.jti && p.cid === client.client_id && (p.typ === 'access' || p.typ === 'refresh')) {
      revoked.add(p.jti, p.exp);
    }
  }

  return {
    clientsStore,
    authorize,
    completeLogin,
    challengeForAuthorizationCode,
    exchangeAuthorizationCode,
    exchangeRefreshToken,
    verifyAccessToken,
    revokeToken
  };
}
