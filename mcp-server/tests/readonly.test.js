import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveReadOnly, READ_ONLY_TOOL_NAMES } from '../src/server.js';
import { startServer, listToolNames, API_KEY } from './helpers.js';

test('resolveReadOnly defaults to read-only unless explicitly turned off', () => {
  assert.equal(resolveReadOnly(undefined), true);
  assert.equal(resolveReadOnly(''), true);
  assert.equal(resolveReadOnly('true'), true);
  assert.equal(resolveReadOnly('1'), true);
  assert.equal(resolveReadOnly('anything'), true);
  for (const off of ['false', 'FALSE', '0', 'no', 'off', ' off ']) {
    assert.equal(resolveReadOnly(off), false, off);
  }
});

test('read-only mode registers only search/read tools', async () => {
  const srv = await startServer({ readOnly: true });
  try {
    const names = await listToolNames(srv.base, API_KEY);
    assert.deepEqual(names, [...READ_ONLY_TOOL_NAMES].sort());
    for (const writeTool of ['move_item', 'batch_classify_items', 'create_item', 'delete_item', 'enrich_media_card', 'read_url_content']) {
      assert.ok(!names.includes(writeTool), writeTool);
    }
  } finally {
    await srv.close();
  }
});

test('read-write mode registers all 11 tools', async () => {
  const srv = await startServer({ readOnly: false });
  try {
    const names = await listToolNames(srv.base, API_KEY);
    assert.equal(names.length, 11);
    assert.ok(names.includes('delete_item'));
    assert.ok(names.includes('create_item'));
  } finally {
    await srv.close();
  }
});

test('read tools carry readOnlyHint', async () => {
  const srv = await startServer({ readOnly: true });
  try {
    const res = await fetch(`${srv.base}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${API_KEY}`
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    });
    const { result } = await res.json();
    assert.ok(result.tools.every((t) => t.annotations?.readOnlyHint === true));
  } finally {
    await srv.close();
  }
});
