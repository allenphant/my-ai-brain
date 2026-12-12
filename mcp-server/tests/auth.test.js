import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, mcpCall, API_KEY } from './helpers.js';

test('/mcp rejects requests without authorization header and points to OAuth metadata', async () => {
  const srv = await startServer();
  try {
    const res = await mcpCall(srv.base, null, 'tools/list');
    assert.equal(res.status, 401);
    const header = res.headers.get('www-authenticate');
    assert.match(header, /^Bearer /);
    assert.match(header, /resource_metadata="http:\/\/localhost\/\.well-known\/oauth-protected-resource\/mcp"/);
  } finally {
    await srv.close();
  }
});

test('/mcp rejects a wrong bearer token', async () => {
  const srv = await startServer();
  try {
    const res = await mcpCall(srv.base, 'not-the-key', 'tools/list');
    assert.equal(res.status, 401);
  } finally {
    await srv.close();
  }
});

test('/mcp still accepts the static MCP_API_KEY bearer token, on repeated requests', async () => {
  const srv = await startServer();
  try {
    for (let i = 0; i < 2; i += 1) {
      const res = await mcpCall(srv.base, API_KEY, 'tools/list');
      assert.equal(res.status, 200);
    }
  } finally {
    await srv.close();
  }
});

test('static bearer token works with OAuth turned off', async () => {
  const srv = await startServer({ oauthSecret: '', publicBaseUrl: '' });
  try {
    const noAuth = await mcpCall(srv.base, null, 'tools/list');
    assert.equal(noAuth.status, 401);
    assert.doesNotMatch(noAuth.headers.get('www-authenticate') || '', /resource_metadata/);
    const ok = await mcpCall(srv.base, API_KEY, 'tools/list');
    assert.equal(ok.status, 200);
    const meta = await fetch(`${srv.base}/.well-known/oauth-authorization-server`);
    assert.equal(meta.status, 404);
  } finally {
    await srv.close();
  }
});
