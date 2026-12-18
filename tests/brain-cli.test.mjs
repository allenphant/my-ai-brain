import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createBrainCliService } from '../cli/brain-service.mjs';

/**
 * 輕量記憶體 Mock Firestore Adapter，供 CLI 服務層單元測試（零網路／零外部依賴）
 */
function createMockFirestoreAdapter(initialData = {}) {
    const store = new Map(); // path -> object
    for (const [k, v] of Object.entries(initialData)) {
        store.set(k, structuredClone(v));
    }
    const basePath = 'artifacts/test-app/users/test-uid';
    let autoIdSeq = 1;

    function makeDocSnap(pathKey) {
        const exists = store.has(pathKey);
        return {
            id: pathKey.split('/').pop(),
            exists,
            data: () => (exists ? structuredClone(store.get(pathKey)) : undefined)
        };
    }

    function makeDocRef(pathKey) {
        return {
            id: pathKey.split('/').pop(),
            _path: pathKey,
            get: async () => makeDocSnap(pathKey),
            set: async (data, opts) => {
                if (opts?.merge && store.has(pathKey)) {
                    store.set(pathKey, { ...store.get(pathKey), ...structuredClone(data) });
                } else {
                    store.set(pathKey, structuredClone(data));
                }
            },
            update: async (patch) => {
                if (!store.has(pathKey)) throw new Error(`Not found: ${pathKey}`);
                store.set(pathKey, { ...store.get(pathKey), ...structuredClone(patch) });
            },
            delete: async () => {
                store.delete(pathKey);
            },
            listCollections: async () => {
                const prefix = `${pathKey}/`;
                const colIds = new Set();
                for (const key of store.keys()) {
                    if (key.startsWith(prefix)) {
                        const rest = key.slice(prefix.length).split('/');
                        if (rest.length >= 2) colIds.add(rest[0]);
                    }
                }
                return [...colIds].map(id => makeCollectionRef(`${pathKey}/${id}`));
            }
        };
    }

    function makeCollectionRef(colPath) {
        const prefix = `${colPath}/`;
        const getDocs = (orderField = null, orderDir = 'asc', limitCount = null) => {
            const docs = [];
            for (const [key, val] of store.entries()) {
                if (!key.startsWith(prefix)) continue;
                const sub = key.slice(prefix.length);
                if (sub.includes('/')) continue; // 僅取直屬文件
                docs.push(makeDocSnap(key));
            }
            if (orderField) {
                docs.sort((a, b) => {
                    const av = a.data()?.[orderField] ?? 0;
                    const bv = b.data()?.[orderField] ?? 0;
                    return orderDir === 'desc' ? (bv - av) : (av - bv);
                });
            }
            const sliced = limitCount ? docs.slice(0, limitCount) : docs;
            return {
                empty: sliced.length === 0,
                docs: sliced,
                forEach: (cb) => sliced.forEach(cb)
            };
        };

        const queryObj = (orderField, orderDir, limitCount) => ({
            orderBy: (f, dir = 'asc') => queryObj(f, dir, limitCount),
            limit: (n) => queryObj(orderField, orderDir, n),
            get: async () => getDocs(orderField, orderDir, limitCount)
        });

        return {
            id: colPath.split('/').pop(),
            doc: (id) => makeDocRef(`${colPath}/${id || `auto_${autoIdSeq++}`}`),
            add: async (data) => {
                const ref = makeDocRef(`${colPath}/auto_${autoIdSeq++}`);
                await ref.set(data);
                return ref;
            },
            orderBy: (f, dir = 'asc') => queryObj(f, dir, null),
            limit: (n) => queryObj(null, 'asc', n),
            get: async () => getDocs()
        };
    }

    const db = {
        doc: (p) => makeDocRef(p),
        collection: (p) => makeCollectionRef(p),
        runTransaction: async (fn) => {
            const tx = {
                get: (ref) => ref.get(),
                set: (ref, data, opts) => ref.set(data, opts),
                update: (ref, patch) => ref.update(patch),
                delete: (ref) => ref.delete()
            };
            return fn(tx);
        }
    };

    return {
        store,
        basePath,
        adapter: {
            getDb: () => db,
            getUserBasePath: () => basePath,
            getUserCollectionRef: (col) => makeCollectionRef(`${basePath}/${col}`),
            getUserDocRef: (col, id) => makeDocRef(`${basePath}/${col}/${id}`),
            getUserNoteRef: (col, id) => makeDocRef(`${basePath}/${col}/${id}/details/note`)
        }
    };
}

test('CLI addCard strips tracking params, blocks duplicates by default, and writes cardSearchText + noteSearchText', async () => {
    const { adapter } = createMockFirestoreAdapter({
        'artifacts/test-app/users/test-uid/categories/bookmarks': { name: '稍後閱讀', type: 'bookmark', order: 1 }
    });
    const service = createBrainCliService(adapter);

    const added = await service.addCard({
        text: '很酷的開源工具 https://www.instagram.com/reel/DdE48cQRzi3/?stkn=abc&igsh=xyz',
        category: 'bookmarks',
        noteText: '第一段摘要\n\n- 重點一\n- 重點二'
    });
    assert.equal(added.success, true);
    assert.equal(added.text, '很酷的開源工具 https://www.instagram.com/reel/DdE48cQRzi3/');
    assert.equal(added.hasNote, true);

    // 同網址帶不同追蹤參數應被阻擋
    const dupRes = await service.addCard({
        text: 'https://www.instagram.com/reel/DdE48cQRzi3/?igsh=different',
        category: 'inbox'
    });
    assert.equal(dupRes.success, false);
    assert.equal(dupRes.duplicate, true);
    assert.equal(dupRes.existingCard.id, added.id);

    // 確認 noteSearchText 可被搜尋命中
    const searchRes = await service.searchCards({ query: '重點二' });
    assert.equal(searchRes.totalMatches, 1);
    assert.equal(searchRes.results[0].id, added.id);

    // 測試 editCard 更新文字與剝離追蹤參數
    const edited = await service.editCard({
        category: 'bookmarks',
        cardId: added.id,
        text: '完美Saas 配置 https://github.com/satnaing/shadcn-admin?utm_source=x dashboard UI'
    });
    assert.equal(edited.success, true);
    assert.equal(edited.text, '完美Saas 配置 https://github.com/satnaing/shadcn-admin dashboard UI');
});

test('CLI deleteCard performs soft delete to trash and restoreFromTrash restores card and note intact', async () => {
    const base = 'artifacts/test-app/users/test-uid';
    const { adapter, store } = createMockFirestoreAdapter({
        [`${base}/categories/bookmarks`]: { name: '稍後閱讀', type: 'bookmark', order: 1 },
        [`${base}/bookmarks/c1`]: { text: '重要卡片', createdAt: 100, hasNote: true },
        [`${base}/bookmarks/c1/details/note`]: { data: { blocks: [{ type: 'paragraph', data: { text: '珍貴筆記' } }] } }
    });
    const service = createBrainCliService(adapter);

    // 預設軟刪除
    const delRes = await service.deleteCard({ category: 'bookmarks', cardId: 'c1' });
    assert.equal(delRes.success, true);
    assert.equal(delRes.mode, 'soft');
    assert.ok(delRes.trashId);
    assert.equal(store.has(`${base}/bookmarks/c1`), false);
    assert.equal(store.has(`${base}/trash/${delRes.trashId}`), true);

    // 檢視垃圾桶
    const trash = await service.listTrash();
    assert.equal(trash.count, 1);
    assert.equal(trash.items[0].originalId, 'c1');

    // 一鍵還原
    const restored = await service.restoreFromTrash(delRes.trashId);
    assert.equal(restored.success, true);
    assert.equal(restored.cardId, 'c1');
    assert.equal(store.has(`${base}/bookmarks/c1`), true);
    assert.equal(store.has(`${base}/bookmarks/c1/details/note`), true);
    assert.equal(store.has(`${base}/trash/${delRes.trashId}`), false);
});

test('CLI updateCardNote replaces stub notes and updates noteSearchText + researchSearchText', async () => {
    const base = 'artifacts/test-app/users/test-uid';
    const { adapter } = createMockFirestoreAdapter({
        [`${base}/categories/bookmarks`]: { name: '稍後閱讀', type: 'bookmark', order: 1 },
        [`${base}/bookmarks/s1`]: {
            text: 'https://www.threads.com/share/_oQD-rHOW/ 動物追蹤模型',
            researchSearchText: 'Threads 由 Tier 1 / yt-dlp 自動解析來源：Threads',
            createdAt: 200
        }
    });
    const service = createBrainCliService(adapter);

    const stubsBefore = await service.listStubs();
    assert.equal(stubsBefore.totalStubs, 1);

    const updated = await service.updateCardNote({
        category: 'bookmarks',
        cardId: 's1',
        noteText: '開源動物追蹤模型 DeepLabCut 相關討論，支援無標記姿態估計。',
        replaceStub: true
    });
    assert.equal(updated.success, true);
    assert.equal(updated.replacedStub, true);

    const stubsAfter = await service.listStubs();
    assert.equal(stubsAfter.totalStubs, 0);

    const card = await service.getCard('bookmarks', 's1');
    assert.equal(card.researchStatus, 'real');
    assert.match(card.notePlainText, /DeepLabCut/);
});

test('CLI backfillNoteIndex indexes existing details/note in dry-run and real mode, and finds duplicates', async () => {
    const base = 'artifacts/test-app/users/test-uid';
    const { adapter, store } = createMockFirestoreAdapter({
        [`${base}/categories/bookmarks`]: { name: '稍後閱讀', type: 'bookmark', order: 1 },
        [`${base}/bookmarks/a1`]: { text: 'https://github.com/facebook/react', createdAt: 100 },
        [`${base}/bookmarks/a1/details/note`]: { data: { blocks: [{ type: 'paragraph', data: { text: 'React 原始碼筆記' } }] } },
        [`${base}/bookmarks/a_stub`]: { text: 'https://www.threads.com/share/XYZ/', createdAt: 150 },
        [`${base}/bookmarks/a_stub/details/note`]: { data: { blocks: [{ type: 'paragraph', data: { text: '由 Tier 1 / yt-dlp 自動解析來源：Threads' } }] } },
        [`${base}/inbox/a2`]: { text: 'https://github.com/facebook/react/?utm_source=x', createdAt: 200 }
    });
    const service = createBrainCliService(adapter);

    const dups = await service.findDuplicates();
    assert.equal(dups.totalDuplicateGroups, 1);
    assert.equal(dups.groups[0].count, 2);

    const dryRes = await service.backfillNoteIndex({ dryRun: true });
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.updatedCount, 1);
    assert.equal(dryRes.skippedStubs, 1);
    assert.equal(store.get(`${base}/bookmarks/a1`).noteSearchText, undefined);

    const realRes = await service.backfillNoteIndex({ dryRun: false });
    assert.equal(realRes.dryRun, false);
    assert.equal(realRes.updatedCount, 1);
    assert.equal(realRes.skippedStubs, 1);
    assert.match(store.get(`${base}/bookmarks/a1`).noteSearchText, /React 原始碼筆記/);
    assert.equal(store.get(`${base}/bookmarks/a_stub`).noteSearchText, undefined);
});

test('CLI files and SKILL.md contain zero emoji', async () => {
    const files = [
        new URL('../bin/brain.mjs', import.meta.url),
        new URL('../cli/brain-service.mjs', import.meta.url),
        new URL('../cli/SKILL.md', import.meta.url),
        new URL('../.agents/skills/my-ai-brain-cli/SKILL.md', import.meta.url)
    ];
    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    for (const fileUrl of files) {
        const src = await readFile(fileUrl, 'utf8');
        assert.equal(emojiRegex.test(src), false, `${fileUrl.pathname} must not contain emoji`);
    }
});

test('brain login --paste parses token via stdin, writes 0600 config, and rejects positional/inline args', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { Readable } = await import('node:stream');
    const { runCli } = await import('../bin/brain.mjs');
    const { encodeCliLoginToken, parseCliLoginToken, runPasteLogin } = await import('../cli/auth-login.mjs');

    const samplePayload = {
        uid: 'u-paste-test',
        email: 'tester@example.com',
        displayName: '測試者',
        refreshToken: 'fake-refresh-token-xyz',
        appId: 'my-personal-ai-brain',
        firebaseConfig: {
            apiKey: 'AIzaTestKey',
            authDomain: 'demo.firebaseapp.com',
            projectId: 'demo-project'
        }
    };
    const token = encodeCliLoginToken(samplePayload);
    const parsed = parseCliLoginToken(`\x1b[200~${token}\x1b[201~\n`);
    assert.equal(parsed.uid, 'u-paste-test');
    assert.equal(parsed.refreshToken, 'fake-refresh-token-xyz');
    assert.equal(parsed.firebaseConfig.projectId, 'demo-project');

    assert.throws(() => parseCliLoginToken(''), /不可為空/);
    assert.throws(() => parseCliLoginToken('my-ai-brain-cli-v1:e30'), /缺少必要欄位/);

    // 拒絕透過命令列位置參數或旗標值傳入登入碼
    await assert.rejects(() => runCli(['login', '--paste', token]), /禁止透過命令列位置參數/);
    await assert.rejects(() => runCli(['login', `--paste=${token}`]), /禁止透過命令列位置參數/);
    await assert.rejects(() => runCli(['login', token]), /禁止透過命令列位置參數/);

    // 透過 stdin 寫入暫存 config.json 並驗證權限 0600
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-paste-test-'));
    const tmpCfg = path.join(tmpDir, 'config.json');
    try {
        const fakeStdin = Readable.from([`${token}\n`]);
        fakeStdin.isTTY = false;
        const res = await runPasteLogin({ configPath: tmpCfg, input: fakeStdin });
        assert.equal(res.success, true);
        assert.equal(res.uid, 'u-paste-test');
        const saved = JSON.parse(fs.readFileSync(tmpCfg, 'utf8'));
        assert.equal(saved.refreshToken, 'fake-refresh-token-xyz');
        if (process.platform !== 'win32') {
            const mode = fs.statSync(tmpCfg).mode & 0o777;
            assert.equal(mode, 0o600);
        }
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('Web settings panel exposes CLI login token copy button disabled by default with refreshToken warning', async () => {
    const [htmlSrc, appSrc] = await Promise.all([
        readFile(new URL('../index.html', import.meta.url), 'utf8'),
        readFile(new URL('../app.js', import.meta.url), 'utf8')
    ]);
    assert.match(htmlSrc, /id="copy-cli-login-token-btn"[^>]*disabled/);
    assert.match(htmlSrc, /refreshToken/);
    assert.match(htmlSrc, /brain login --paste/);
    assert.match(appSrc, /function updateCliLoginTokenUi\(\)/);
    assert.match(appSrc, /async function copyCliLoginToken\(\)/);
});
