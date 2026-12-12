import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    toFirestoreValue,
    fromFirestoreValue,
    toFirestoreFields,
    fromFirestoreFields,
    createFirestoreRestAdapter
} from '../cli/firestore-rest.mjs';

test('Firestore value encoder/decoder roundtrips nested structures and omits undefined', () => {
    const input = {
        str: '你好世界',
        intVal: 42,
        floatVal: 3.14,
        boolVal: true,
        nullVal: null,
        undefVal: undefined,
        tags: ['UI', '動畫'],
        nested: { blocks: [{ type: 'paragraph', data: { text: 'hello' } }] }
    };
    const fields = toFirestoreFields(input);
    assert.equal('undefVal' in fields, false);
    assert.deepEqual(fields.intVal, { integerValue: '42' });
    assert.deepEqual(fields.floatVal, { doubleValue: 3.14 });

    const decoded = fromFirestoreFields(fields);
    assert.deepEqual(decoded, {
        str: '你好世界',
        intVal: 42,
        floatVal: 3.14,
        boolVal: true,
        nullVal: null,
        tags: ['UI', '動畫'],
        nested: { blocks: [{ type: 'paragraph', data: { text: 'hello' } }] }
    });
    assert.equal(fromFirestoreValue(toFirestoreValue(null)), null);
});

test('createFirestoreRestAdapter caches ID token, paginates collections, and derives listCollections from categories', async () => {
    const calls = [];
    let tokenCalls = 0;

    const mockFetch = async (url, init = {}) => {
        calls.push({ url, method: init.method || 'GET', body: init.body || null });

        if (url.startsWith('https://securetoken.googleapis.com/v1/token')) {
            tokenCalls++;
            return new Response(JSON.stringify({ id_token: 'mock-id-token', expires_in: '3600' }), { status: 200 });
        }

        const base = 'https://firestore.googleapis.com/v1/projects/demo-proj/databases/(default)/documents/artifacts/my-personal-ai-brain/users/u1';

        if (url.startsWith(`${base}/categories?`)) {
            return new Response(JSON.stringify({
                documents: [
                    { name: 'projects/demo-proj/databases/(default)/documents/artifacts/my-personal-ai-brain/users/u1/categories/bookmarks', fields: toFirestoreFields({ name: '稍後閱讀', order: 2 }) },
                    { name: 'projects/demo-proj/databases/(default)/documents/artifacts/my-personal-ai-brain/users/u1/categories/todos', fields: toFirestoreFields({ name: '待辦事項', order: 1 }) }
                ]
            }), { status: 200 });
        }

        if (url.startsWith(`${base}/bookmarks?`) && !url.includes('pageToken=p2')) {
            return new Response(JSON.stringify({
                documents: [
                    { name: '.../bookmarks/c1', fields: toFirestoreFields({ text: 'Card 1', createdAt: 100 }) }
                ],
                nextPageToken: 'p2'
            }), { status: 200 });
        }

        if (url.startsWith(`${base}/bookmarks?`) && url.includes('pageToken=p2')) {
            return new Response(JSON.stringify({
                documents: [
                    { name: '.../bookmarks/c2', fields: toFirestoreFields({ text: 'Card 2', createdAt: 200 }) }
                ]
            }), { status: 200 });
        }

        return new Response(JSON.stringify({ error: { message: `Unhandled ${url}` } }), { status: 404 });
    };

    const adapter = createFirestoreRestAdapter({
        projectId: 'demo-proj',
        apiKey: 'fake-key',
        refreshToken: 'fake-refresh',
        uid: 'u1',
        fetchImpl: mockFetch
    });

    const cols = await adapter.getDb().doc(adapter.getUserBasePath()).listCollections();
    assert.deepEqual(cols.map(c => c.id), ['inbox', 'bookmarks', 'todos']);

    const snap = await adapter.getUserCollectionRef('bookmarks').orderBy('createdAt', 'desc').get();
    assert.equal(snap.docs.length, 2);
    assert.equal(snap.docs[0].id, 'c2');
    assert.equal(snap.docs[1].id, 'c1');
    assert.equal(tokenCalls, 1, 'ID token should be cached within a single CLI run');
});

test('createFirestoreRestAdapter runTransaction commits writes atomically and rolls back on failure', async () => {
    const actions = [];
    const mockFetch = async (url, init = {}) => {
        if (url.startsWith('https://securetoken.googleapis.com/v1/token')) {
            return new Response(JSON.stringify({ id_token: 'tok', expires_in: '3600' }), { status: 200 });
        }
        if (url.endsWith(':beginTransaction')) {
            actions.push('begin');
            return new Response(JSON.stringify({ transaction: 'tx-123' }), { status: 200 });
        }
        if (url.endsWith(':commit')) {
            const payload = JSON.parse(init.body);
            actions.push(`commit:${payload.writes.length}`);
            return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
        }
        if (url.endsWith(':rollback')) {
            actions.push('rollback');
            return new Response(JSON.stringify({}), { status: 200 });
        }
        if (url.includes('transaction=tx-123')) {
            actions.push('tx-get');
            return new Response(JSON.stringify({
                name: 'projects/demo-proj/databases/(default)/documents/artifacts/my-personal-ai-brain/users/u1/inbox/c1',
                fields: toFirestoreFields({ text: 'Hello' })
            }), { status: 200 });
        }
        return new Response('', { status: 404 });
    };

    const adapter = createFirestoreRestAdapter({
        projectId: 'demo-proj',
        apiKey: 'fake-key',
        refreshToken: 'fake-refresh',
        uid: 'u1',
        fetchImpl: mockFetch
    });

    const db = adapter.getDb();
    await db.runTransaction(async (t) => {
        const ref = adapter.getUserDocRef('inbox', 'c1');
        const snap = await t.get(ref);
        assert.equal(snap.exists, true);
        t.update(ref, { text: 'Updated' });
        t.delete(adapter.getUserDocRef('inbox', 'c2'));
    });
    assert.deepEqual(actions, ['begin', 'tx-get', 'commit:2']);

    actions.length = 0;
    await assert.rejects(
        () => db.runTransaction(async () => {
            throw new Error('boom');
        }),
        /boom/
    );
    assert.deepEqual(actions, ['begin', 'rollback']);
});

test('New CLI auth, REST adapter, and installer files contain zero emoji', async () => {
    const files = [
        new URL('../cli/firestore-rest.mjs', import.meta.url),
        new URL('../cli/auth-login.mjs', import.meta.url),
        new URL('../scripts/install-cli.sh', import.meta.url)
    ];
    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    for (const fileUrl of files) {
        const src = await readFile(fileUrl, 'utf8');
        assert.equal(emojiRegex.test(src), false, `${fileUrl.pathname} must not contain emoji`);
    }
});
