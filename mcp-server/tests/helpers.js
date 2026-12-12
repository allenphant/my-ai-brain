import crypto from 'node:crypto';
import { createApp } from '../src/app.js';

export const ALLOWED_UID = 'uid_allowed_123';
export const API_KEY = 'static-api-key-for-tests-0123456789';
export const OAUTH_SECRET = 'oauth-secret-for-tests-0123456789abcdef';
export const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

const silentLogger = { warn() {}, error() {}, log() {} };

/** 測試用的 ID Token 驗證：'good' 是允許的帳號，'other' 是別的 Google 帳號。 */
export async function fakeVerifyIdToken(idToken) {
  if (idToken === 'good') return { uid: ALLOWED_UID, signInProvider: 'google.com' };
  if (idToken === 'other') return { uid: 'uid_someone_else', signInProvider: 'google.com' };
  if (idToken === 'password-login') return { uid: ALLOWED_UID, signInProvider: 'password' };
  throw new Error('bad token');
}

export async function startServer(overrides = {}) {
  const { app } = createApp({
    apiKey: API_KEY,
    readOnly: true,
    publicBaseUrl: 'http://localhost',
    oauthSecret: OAUTH_SECRET,
    allowedUid: ALLOWED_UID,
    firebaseWebConfig: { apiKey: 'web-key', authDomain: 'demo.firebaseapp.com', projectId: 'demo', appId: '1:2:web:3' },
    verifyIdToken: fakeVerifyIdToken,
    isUserActive: async () => true,
    rateLimit: false,
    logger: silentLogger,
    ...overrides
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

export function pkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function form(body) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString()
  };
}

export async function mcpCall(base, token, method, params = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream'
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
}

export async function listToolNames(base, token) {
  const res = await mcpCall(base, token, 'tools/list');
  if (res.status !== 200) throw new Error(`tools/list failed: ${res.status} ${await res.text()}`);
  const body = await res.json();
  return body.result.tools.map((t) => t.name).sort();
}
