import crypto from 'node:crypto';

/**
 * 以 HMAC-SHA256 簽章的精簡無狀態 Token：base64url(JSON).base64url(HMAC)
 * 用於 OAuth client_id、授權碼、Access Token、Refresh Token 與登入票券。
 * 伺服器重啟（例如 Render 免費方案休眠）後仍可驗證，不需要資料庫。
 */

const MIN_SECRET_LENGTH = 32;

function b64urlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function b64urlDecode(input) {
  return Buffer.from(input, 'base64url');
}

export function assertStrongSecret(secret) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`OAUTH_TOKEN_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
}

export function createSigner(secret) {
  assertStrongSecret(secret);

  function mac(data) {
    return crypto.createHmac('sha256', secret).update(data).digest();
  }

  function sign(payload) {
    const body = b64urlEncode(JSON.stringify(payload));
    return `${body}.${mac(body).toString('base64url')}`;
  }

  /**
   * 驗證簽章、型別與到期時間。任何不符都回傳 null（呼叫端決定要丟哪種錯誤）。
   */
  function verify(token, expectedType, nowSeconds = Math.floor(Date.now() / 1000)) {
    if (typeof token !== 'string' || token.length > 8192) return null;
    const dot = token.indexOf('.');
    if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
    const body = token.slice(0, dot);
    const sig = token.slice(dot + 1);

    let given;
    try {
      given = b64urlDecode(sig);
    } catch {
      return null;
    }
    const expected = mac(body);
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      return null;
    }

    let payload;
    try {
      payload = JSON.parse(b64urlDecode(body).toString('utf8'));
    } catch {
      return null;
    }
    if (!payload || typeof payload !== 'object') return null;
    if (expectedType && payload.typ !== expectedType) return null;
    if (typeof payload.exp === 'number' && payload.exp < nowSeconds) return null;
    return payload;
  }

  /** 以金鑰衍生出的確定性值（例如機密型 client 的 client_secret）。 */
  function derive(label, value) {
    return crypto.createHmac('sha256', secret).update(`${label}:${value}`).digest('base64url');
  }

  return { sign, verify, derive };
}

export function randomId(bytes = 16) {
  return crypto.randomBytes(bytes).toString('base64url');
}
