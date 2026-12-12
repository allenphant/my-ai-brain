import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startServer,
  pkcePair,
  form,
  mcpCall,
  listToolNames,
  CLAUDE_CALLBACK,
  OAUTH_SECRET
} from './helpers.js';
import { redirectUriAllowed, DEFAULT_ALLOWED_REDIRECT_URIS } from '../src/auth/oauth-provider.js';

async function register(base, redirectUris = [CLAUDE_CALLBACK]) {
  return fetch(`${base}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Claude',
      redirect_uris: redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code']
    })
  });
}

async function startAuthorize(base, clientId, challenge, state = 'state-xyz') {
  const url = new URL(`${base}/authorize`);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CLAUDE_CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    scope: 'brain:read',
    resource: 'http://localhost/mcp'
  }).toString();
  const res = await fetch(url, { redirect: 'manual' });
  const html = await res.text();
  const match = html.match(/const ticket = "([^"]+)";/);
  return { res, html, ticket: match ? match[1] : null };
}

async function signIn(base, ticket, idToken) {
  return fetch(`${base}/oauth/callback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket, idToken })
  });
}

/** 註冊 → 授權頁 → Google 登入 → 拿授權碼。 */
async function getCode(base) {
  const client = await (await register(base)).json();
  const { verifier, challenge } = pkcePair();
  const { ticket } = await startAuthorize(base, client.client_id, challenge);
  const login = await (await signIn(base, ticket, 'good')).json();
  const code = new URL(login.redirect).searchParams.get('code');
  return { client, verifier, code, redirect: login.redirect };
}

async function exchangeCode(base, { client, code, verifier }) {
  return fetch(
    `${base}/token`,
    form({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: client.client_id,
      redirect_uri: CLAUDE_CALLBACK,
      resource: 'http://localhost/mcp'
    })
  );
}

test('serves protected resource and authorization server metadata', async () => {
  const srv = await startServer();
  try {
    const prm = await (await fetch(`${srv.base}/.well-known/oauth-protected-resource/mcp`)).json();
    assert.equal(prm.resource, 'http://localhost/mcp');
    assert.deepEqual(prm.authorization_servers, ['http://localhost/']);
    assert.deepEqual(prm.scopes_supported, ['brain:read']);

    const asm = await (await fetch(`${srv.base}/.well-known/oauth-authorization-server`)).json();
    assert.equal(asm.issuer, 'http://localhost/');
    assert.equal(asm.registration_endpoint, 'http://localhost/register');
    assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);
    assert.ok(asm.token_endpoint_auth_methods_supported.includes('none'));
  } finally {
    await srv.close();
  }
});

test('dynamic client registration accepts Claude callback and rejects unknown redirect URIs', async () => {
  const srv = await startServer();
  try {
    const ok = await register(srv.base);
    assert.equal(ok.status, 201);
    const client = await ok.json();
    assert.ok(client.client_id);
    assert.equal(client.client_secret, undefined);
    assert.deepEqual(client.redirect_uris, [CLAUDE_CALLBACK]);

    const bad = await register(srv.base, ['https://evil.example/callback']);
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, 'invalid_client_metadata');
  } finally {
    await srv.close();
  }
});

test('registered client survives a server restart (stateless client_id)', async () => {
  const first = await startServer();
  const client = await (await register(first.base)).json();
  await first.close();

  const second = await startServer();
  try {
    const { challenge } = pkcePair();
    const { res, ticket } = await startAuthorize(second.base, client.client_id, challenge);
    assert.equal(res.status, 200);
    assert.ok(ticket);
  } finally {
    await second.close();
  }
});

test('authorize page shows the redirect host and the Firebase web config, not secrets', async () => {
  const srv = await startServer();
  try {
    const client = await (await register(srv.base)).json();
    const { challenge } = pkcePair();
    const { res, html } = await startAuthorize(srv.base, client.client_id, challenge);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(html, /claude\.ai/);
    assert.match(html, /demo\.firebaseapp\.com/);
    assert.doesNotMatch(html, new RegExp(OAUTH_SECRET));
  } finally {
    await srv.close();
  }
});

test('only the allowed Google account can finish sign-in', async () => {
  const srv = await startServer();
  try {
    const client = await (await register(srv.base)).json();
    const { challenge } = pkcePair();
    const { ticket } = await startAuthorize(srv.base, client.client_id, challenge);

    const other = await signIn(srv.base, ticket, 'other');
    assert.equal(other.status, 403);

    const notGoogle = await signIn(srv.base, ticket, 'password-login');
    assert.equal(notGoogle.status, 403);

    const broken = await signIn(srv.base, ticket, 'garbage');
    assert.equal(broken.status, 401);

    const forged = await signIn(srv.base, `${ticket.slice(0, -4)}AAAA`, 'good');
    assert.equal(forged.status, 400);

    const ok = await signIn(srv.base, ticket, 'good');
    assert.equal(ok.status, 200);
    const redirect = new URL((await ok.json()).redirect);
    assert.equal(`${redirect.origin}${redirect.pathname}`, CLAUDE_CALLBACK);
    assert.equal(redirect.searchParams.get('state'), 'state-xyz');
    assert.ok(redirect.searchParams.get('code'));
  } finally {
    await srv.close();
  }
});

test('full flow: code exchange with PKCE, read-only tools over OAuth, single-use code', async () => {
  const srv = await startServer();
  try {
    const flow = await getCode(srv.base);

    const wrongVerifier = await exchangeCode(srv.base, { ...flow, verifier: pkcePair().verifier });
    assert.equal(wrongVerifier.status, 400);
    assert.equal((await wrongVerifier.json()).error, 'invalid_grant');

    const tokenRes = await exchangeCode(srv.base, flow);
    assert.equal(tokenRes.status, 200);
    const tokens = await tokenRes.json();
    assert.equal(tokens.token_type, 'Bearer');
    assert.equal(tokens.expires_in, 3600);
    assert.ok(tokens.refresh_token);
    assert.equal(tokens.scope, 'brain:read');

    const reused = await exchangeCode(srv.base, flow);
    assert.equal(reused.status, 400);
    assert.equal((await reused.json()).error, 'invalid_grant');

    const names = await listToolNames(srv.base, tokens.access_token);
    assert.deepEqual(names, [
      'get_category_items',
      'get_inbox_items',
      'get_knowledge_graph',
      'list_categories',
      'search_items'
    ]);
  } finally {
    await srv.close();
  }
});

test('refresh tokens rotate and an old refresh token cannot be reused', async () => {
  const srv = await startServer();
  try {
    const flow = await getCode(srv.base);
    const tokens = await (await exchangeCode(srv.base, flow)).json();

    const refresh = () =>
      fetch(
        `${srv.base}/token`,
        form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: flow.client.client_id })
      );

    const first = await refresh();
    assert.equal(first.status, 200);
    const next = await first.json();
    assert.notEqual(next.refresh_token, tokens.refresh_token);
    assert.equal((await mcpCall(srv.base, next.access_token, 'tools/list')).status, 200);

    const again = await refresh();
    assert.equal(again.status, 400);
    assert.equal((await again.json()).error, 'invalid_grant');
  } finally {
    await srv.close();
  }
});

test('refresh is refused when the Firebase account is disabled', async () => {
  let active = true;
  const srv = await startServer({ isUserActive: async () => active });
  try {
    const flow = await getCode(srv.base);
    const tokens = await (await exchangeCode(srv.base, flow)).json();
    active = false;
    const res = await fetch(
      `${srv.base}/token`,
      form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: flow.client.client_id })
    );
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'invalid_grant');
  } finally {
    await srv.close();
  }
});

test('tokens signed with another secret or for another server are rejected', async () => {
  const srvA = await startServer();
  const srvB = await startServer({ oauthSecret: 'a-different-secret-0123456789abcdefghij' });
  const srvC = await startServer({ publicBaseUrl: 'http://127.0.0.1' });
  try {
    const flow = await getCode(srvA.base);
    const tokens = await (await exchangeCode(srvA.base, flow)).json();
    assert.equal((await mcpCall(srvB.base, tokens.access_token, 'tools/list')).status, 401);
    // 同一把金鑰但 resource 不同（audience 不符）
    assert.equal((await mcpCall(srvC.base, tokens.access_token, 'tools/list')).status, 401);
    // Refresh Token 不能拿來當 Access Token
    assert.equal((await mcpCall(srvA.base, tokens.refresh_token, 'tools/list')).status, 401);
  } finally {
    await Promise.all([srvA.close(), srvB.close(), srvC.close()]);
  }
});

test('redirect allowlist matches loopback callbacks on any port only', () => {
  assert.equal(redirectUriAllowed(CLAUDE_CALLBACK, DEFAULT_ALLOWED_REDIRECT_URIS), true);
  assert.equal(redirectUriAllowed('http://localhost:53122/callback', DEFAULT_ALLOWED_REDIRECT_URIS), true);
  assert.equal(redirectUriAllowed('http://127.0.0.1:8080/callback', DEFAULT_ALLOWED_REDIRECT_URIS), true);
  assert.equal(redirectUriAllowed('http://localhost:53122/other', DEFAULT_ALLOWED_REDIRECT_URIS), false);
  assert.equal(redirectUriAllowed('https://claude.ai/api/mcp/auth_callback/x', DEFAULT_ALLOWED_REDIRECT_URIS), false);
  assert.equal(redirectUriAllowed('https://evil.example/api/mcp/auth_callback', DEFAULT_ALLOWED_REDIRECT_URIS), false);
});
