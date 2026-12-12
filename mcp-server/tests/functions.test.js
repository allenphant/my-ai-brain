import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectPublicBaseUrl } from '../src/public-url.js';
import { findForbiddenKeys, findReservedKeys, checkDir } from '../scripts/check-deploy-env.mjs';
import { API_KEY, OAUTH_SECRET, ALLOWED_UID } from './helpers.js';

const RUN_HOST = 'brainmcp-abc123xyz-de.a.run.app';

test('detectPublicBaseUrl prefers PUBLIC_BASE_URL, then only *.run.app hosts', () => {
  assert.equal(detectPublicBaseUrl({ configured: 'https://mcp.example.com/', host: RUN_HOST }), 'https://mcp.example.com');
  assert.equal(detectPublicBaseUrl({ host: RUN_HOST }), `https://${RUN_HOST}`);
  assert.equal(detectPublicBaseUrl({ host: 'brainmcp-123456789.asia-east1.run.app' }), 'https://brainmcp-123456789.asia-east1.run.app');
  assert.equal(detectPublicBaseUrl({ host: 'asia-east1-my-ai-brain-6867e.cloudfunctions.net' }), '');
  assert.equal(detectPublicBaseUrl({ host: 'evil.example.com' }), '');
  assert.equal(detectPublicBaseUrl({ host: 'x.run.app.evil.com' }), '');
});

test('deploy env check flags keys that must not be uploaded', () => {
  assert.deepEqual(findForbiddenKeys('DEFAULT_USER_UID=abc\nMCP_API_KEY=x\n# OAUTH_TOKEN_SECRET=y\nexport FIREBASE_SERVICE_ACCOUNT_KEY={}'), [
    'MCP_API_KEY',
    'FIREBASE_SERVICE_ACCOUNT_KEY'
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-env-'));
  fs.writeFileSync(path.join(dir, '.env.local'), 'MCP_API_KEY=local-only\n');
  fs.writeFileSync(path.join(dir, '.env.my-project'), 'DEFAULT_USER_UID=abc\n');
  assert.deepEqual(checkDir(dir), { secrets: [], reserved: [] });
  fs.writeFileSync(path.join(dir, '.env'), 'OAUTH_TOKEN_SECRET=oops\n');
  assert.deepEqual(checkDir(dir), { secrets: ['.env: OAUTH_TOKEN_SECRET'], reserved: [] });
});

test('deploy env check flags names Firebase reserves', () => {
  assert.deepEqual(findReservedKeys('FIREBASE_WEB_CONFIG={}\nX_GOOGLE_A=1\nEXT_B=1\nKIT_C=1\nBRAIN_WEB_CONFIG={}\nFIREBASE_SERVICE_ACCOUNT_KEY={}'), [
    'FIREBASE_WEB_CONFIG',
    'X_GOOGLE_A',
    'EXT_B',
    'KIT_C'
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-env-'));
  fs.writeFileSync(path.join(dir, '.env.my-project'), 'DEFAULT_USER_UID=abc\nFIREBASE_WEB_CONFIG={}\n');
  assert.deepEqual(checkDir(dir), { secrets: [], reserved: ['.env.my-project: FIREBASE_WEB_CONFIG（請改名為 BRAIN_WEB_CONFIG）'] });
});

test('every function param and secret avoids reserved prefixes', () => {
  const src = fs.readFileSync(new URL('../src/functions.js', import.meta.url), 'utf8');
  const names = [...src.matchAll(/define(?:String|Secret|Int|Boolean)\('([A-Z0-9_]+)'/g)].map((m) => m[1]);
  assert.ok(names.includes('BRAIN_WEB_CONFIG'));
  for (const n of names) assert.ok(!/^(X_GOOGLE_|FIREBASE_|EXT_|KIT_)/.test(n), n);
});

function request(port, { method = 'GET', path: p, host, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { port, host: '127.0.0.1', method, path: p, headers: { Host: host, ...headers } },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('Firebase function entry serves OAuth metadata for its run.app URL', async () => {
  Object.assign(process.env, {
    OAUTH_TOKEN_SECRET: OAUTH_SECRET,
    MCP_API_KEY: API_KEY,
    DEFAULT_USER_UID: ALLOWED_UID,
    BRAIN_WEB_CONFIG: JSON.stringify({ apiKey: 'k', authDomain: 'demo.firebaseapp.com', projectId: 'demo' }),
    MCP_READ_ONLY: 'true',
    PUBLIC_BASE_URL: '',
    APP_ID: 'my-personal-ai-brain',
    OAUTH_ALLOWED_REDIRECT_URIS: ''
  });
  const { brainMcp } = await import('../src/functions.js');
  const server = http.createServer((req, res) => brainMcp(req, res));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const prm = await request(port, { path: '/.well-known/oauth-protected-resource/mcp', host: RUN_HOST });
    assert.equal(prm.status, 200);
    assert.equal(JSON.parse(prm.body).resource, `https://${RUN_HOST}/mcp`);

    const unauth = await request(port, { method: 'POST', path: '/mcp', host: RUN_HOST, headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(unauth.status, 401);
    assert.match(unauth.headers['www-authenticate'], new RegExp(`resource_metadata="https://${RUN_HOST.replace(/\./g, '\\.')}/`));

    const listBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
    const listed = await request(port, {
      method: 'POST',
      path: '/mcp',
      host: RUN_HOST,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${API_KEY}`
      },
      body: listBody
    });
    assert.equal(listed.status, 200);
    assert.equal(JSON.parse(listed.body).result.tools.length, 5);

    // cloudfunctions.net 網址不開 OAuth，只接受固定 Bearer Token
    const cfHost = 'asia-east1-demo.cloudfunctions.net';
    const meta = await request(port, { path: '/.well-known/oauth-authorization-server', host: cfHost });
    assert.equal(meta.status, 404);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
