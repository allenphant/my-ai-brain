/**
 * Zero-dependency Firestore REST Adapter for `brain` CLI (User Auth / Refresh Token mode)
 * 僅使用 Node 24 原生 fetch，完全遵守使用者的 Firestore Security Rules（request.auth.uid == userId）
 */

const FIRESTORE_BASE = 'https://firestore.googleapis.com/v1';
const SECURE_TOKEN_URL = 'https://securetoken.googleapis.com/v1/token';

export function toFirestoreValue(val) {
    if (val === null || val === undefined) return { nullValue: null };
    if (typeof val === 'boolean') return { booleanValue: val };
    if (typeof val === 'number') {
        if (Number.isInteger(val) && Number.isSafeInteger(val)) {
            return { integerValue: String(val) };
        }
        return { doubleValue: val };
    }
    if (typeof val === 'string') return { stringValue: val };
    if (val instanceof Date) return { timestampValue: val.toISOString() };
    if (Array.isArray(val)) {
        return {
            arrayValue: {
                values: val.map(v => toFirestoreValue(v))
            }
        };
    }
    if (typeof val === 'object') {
        const fields = {};
        for (const [k, v] of Object.entries(val)) {
            if (v === undefined) continue;
            fields[k] = toFirestoreValue(v);
        }
        return { mapValue: { fields } };
    }
    return { stringValue: String(val) };
}

export function fromFirestoreValue(val) {
    if (!val || typeof val !== 'object') return null;
    if ('nullValue' in val) return null;
    if ('booleanValue' in val) return Boolean(val.booleanValue);
    if ('integerValue' in val) return Number(val.integerValue);
    if ('doubleValue' in val) return Number(val.doubleValue);
    if ('stringValue' in val) return val.stringValue;
    if ('timestampValue' in val) return val.timestampValue;
    if ('bytesValue' in val) return val.bytesValue;
    if ('referenceValue' in val) return val.referenceValue;
    if ('geoPointValue' in val) return val.geoPointValue;
    if ('arrayValue' in val) {
        const values = val.arrayValue?.values || [];
        return values.map(v => fromFirestoreValue(v));
    }
    if ('mapValue' in val) {
        return fromFirestoreFields(val.mapValue?.fields || {});
    }
    return null;
}

export function toFirestoreFields(obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
        if (v === undefined) continue;
        fields[k] = toFirestoreValue(v);
    }
    return fields;
}

export function fromFirestoreFields(fields) {
    const out = {};
    for (const [k, v] of Object.entries(fields || {})) {
        out[k] = fromFirestoreValue(v);
    }
    return out;
}

function generateDocId() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = new Uint8Array(20);
    crypto.getRandomValues(bytes);
    let id = '';
    for (let i = 0; i < 20; i++) {
        id += chars[bytes[i] % chars.length];
    }
    return id;
}

function extractDocId(fullName) {
    const parts = String(fullName || '').split('/');
    return parts[parts.length - 1] || '';
}

function encodeDocPath(relPath) {
    return relPath.split('/').map(encodeURIComponent).join('/');
}

export function createFirestoreRestAdapter({
    projectId,
    apiKey,
    refreshToken,
    uid,
    appId = 'my-personal-ai-brain',
    fetchImpl = globalThis.fetch
} = {}) {
    if (!projectId) throw new Error('缺少 Firebase projectId。');
    if (!apiKey) throw new Error('缺少 Firebase apiKey。');
    if (!refreshToken) throw new Error('缺少登入憑證 refreshToken，請執行 brain login 重新登入。');
    if (!uid) throw new Error('缺少使用者 uid，請執行 brain login 重新登入。');

    const docsRoot = `projects/${projectId}/databases/(default)/documents`;
    let cachedToken = null;
    let tokenExpiresAt = 0;

    async function getIdToken() {
        const now = Date.now();
        if (cachedToken && now < tokenExpiresAt - 60_000) {
            return cachedToken;
        }
        const res = await fetchImpl(`${SECURE_TOKEN_URL}?key=${encodeURIComponent(apiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.id_token) {
            const detail = data?.error?.message || `HTTP ${res.status}`;
            throw new Error(`Firebase 登入憑證換發失敗（${detail}）。請重新執行 brain login。`);
        }
        cachedToken = data.id_token;
        tokenExpiresAt = now + (Number(data.expires_in) || 3600) * 1000;
        return cachedToken;
    }

    async function firestoreFetch(urlPath, { method = 'GET', body = null, allow404 = false } = {}) {
        const token = await getIdToken();
        const headers = {
            Authorization: `Bearer ${token}`
        };
        if (body !== null) {
            headers['Content-Type'] = 'application/json';
        }
        const res = await fetchImpl(`${FIRESTORE_BASE}/${urlPath}`, {
            method,
            headers,
            body: body !== null ? JSON.stringify(body) : undefined
        });
        if (allow404 && res.status === 404) {
            return null;
        }
        const text = await res.text();
        let json = null;
        try {
            json = text ? JSON.parse(text) : null;
        } catch {
            json = null;
        }
        if (!res.ok) {
            const msg = json?.error?.message || text || `HTTP ${res.status}`;
            throw new Error(`Firestore API 錯誤（${res.status}）：${msg}`);
        }
        return json;
    }

    function makeDocSnap(docPath, rawDoc) {
        if (!rawDoc) {
            return {
                exists: false,
                id: extractDocId(docPath),
                data: () => undefined
            };
        }
        const parsed = fromFirestoreFields(rawDoc.fields || {});
        return {
            exists: true,
            id: extractDocId(rawDoc.name || docPath),
            data: () => ({ ...parsed })
        };
    }

    function createDocRef(relPath) {
        const fullName = `${docsRoot}/${relPath}`;
        return {
            id: extractDocId(relPath),
            path: relPath,
            fullName,
            async get(transaction = null) {
                const qs = transaction ? `?transaction=${encodeURIComponent(transaction)}` : '';
                const raw = await firestoreFetch(`${docsRoot}/${encodeDocPath(relPath)}${qs}`, {
                    allow404: true
                });
                return makeDocSnap(relPath, raw);
            },
            async set(data, opts = {}) {
                const fields = toFirestoreFields(data);
                if (opts?.merge) {
                    const mask = Object.keys(fields)
                        .map(f => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
                        .join('&');
                    const qs = mask ? `?${mask}` : '';
                    await firestoreFetch(`${docsRoot}/${encodeDocPath(relPath)}${qs}`, {
                        method: 'PATCH',
                        body: { fields }
                    });
                } else {
                    await firestoreFetch(`${docsRoot}/${encodeDocPath(relPath)}`, {
                        method: 'PATCH',
                        body: { fields }
                    });
                }
            },
            async update(patch) {
                const fields = toFirestoreFields(patch);
                const mask = Object.keys(fields)
                    .map(f => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
                    .join('&');
                const qs = mask ? `?${mask}&currentDocument.exists=true` : '?currentDocument.exists=true';
                await firestoreFetch(`${docsRoot}/${encodeDocPath(relPath)}${qs}`, {
                    method: 'PATCH',
                    body: { fields }
                });
            },
            async delete() {
                await firestoreFetch(`${docsRoot}/${encodeDocPath(relPath)}`, {
                    method: 'DELETE',
                    allow404: true
                });
            },
            async listCollections() {
                // Client Firebase Auth Token 無法呼叫 Admin-only listCollectionIds，
                // 直接透過使用者的 categories 集合推導所有卡片子集合（inbox + 所有自訂分類）
                const catSnap = await createCollectionRef(`${relPath}/categories`).get();
                const ids = new Set(['inbox']);
                catSnap.forEach(doc => ids.add(doc.id));
                return [...ids].map(id => createCollectionRef(`${relPath}/${id}`));
            }
        };
    }

    function createCollectionRef(relPath, queryState = {}) {
        const colId = extractDocId(relPath);
        const ref = {
            id: colId,
            path: relPath,
            doc(docId = '') {
                const id = docId || generateDocId();
                return createDocRef(`${relPath}/${id}`);
            },
            async add(data) {
                const docRef = createDocRef(`${relPath}/${generateDocId()}`);
                await docRef.set(data);
                return docRef;
            },
            orderBy(field, direction = 'asc') {
                return createCollectionRef(relPath, {
                    ...queryState,
                    orderByField: field,
                    orderByDir: direction
                });
            },
            limit(n) {
                return createCollectionRef(relPath, {
                    ...queryState,
                    limitCount: Number(n)
                });
            },
            async get() {
                const allDocs = [];
                let pageToken = '';
                do {
                    const params = new URLSearchParams({ pageSize: '300' });
                    if (pageToken) params.set('pageToken', pageToken);
                    const res = await firestoreFetch(`${docsRoot}/${encodeDocPath(relPath)}?${params.toString()}`, {
                        allow404: true
                    });
                    if (!res) break;
                    const docs = Array.isArray(res.documents) ? res.documents : [];
                    for (const d of docs) {
                        allDocs.push(makeDocSnap(d.name, d));
                    }
                    pageToken = res.nextPageToken || '';
                } while (pageToken);

                let result = allDocs;
                if (queryState.orderByField) {
                    const field = queryState.orderByField;
                    const dir = queryState.orderByDir === 'desc' ? -1 : 1;
                    result = [...result].sort((a, b) => {
                        const av = a.data()?.[field] ?? 0;
                        const bv = b.data()?.[field] ?? 0;
                        if (av === bv) return 0;
                        return av > bv ? dir : -dir;
                    });
                }
                if (Number.isFinite(queryState.limitCount) && queryState.limitCount > 0) {
                    result = result.slice(0, queryState.limitCount);
                }

                return {
                    docs: result,
                    forEach(cb) {
                        result.forEach(cb);
                    }
                };
            }
        };
        return ref;
    }

    const db = {
        doc(relPath) {
            return createDocRef(relPath);
        },
        collection(relPath) {
            return createCollectionRef(relPath);
        },
        async runTransaction(fn) {
            const beginRes = await firestoreFetch(`${docsRoot}:beginTransaction`, {
                method: 'POST',
                body: { options: { readWrite: {} } }
            });
            const transaction = beginRes?.transaction;
            if (!transaction) {
                throw new Error('無法啟動 Firestore Transaction。');
            }

            const writes = [];
            const tx = {
                async get(docRef) {
                    return docRef.get(transaction);
                },
                set(docRef, data, opts = {}) {
                    const fields = toFirestoreFields(data);
                    const write = {
                        update: {
                            name: docRef.fullName,
                            fields
                        }
                    };
                    if (opts?.merge) {
                        write.updateMask = { fieldPaths: Object.keys(fields) };
                    }
                    writes.push(write);
                },
                update(docRef, patch) {
                    const fields = toFirestoreFields(patch);
                    writes.push({
                        update: {
                            name: docRef.fullName,
                            fields
                        },
                        updateMask: { fieldPaths: Object.keys(fields) },
                        currentDocument: { exists: true }
                    });
                },
                delete(docRef) {
                    writes.push({
                        delete: docRef.fullName
                    });
                }
            };

            try {
                const ret = await fn(tx);
                await firestoreFetch(`${docsRoot}:commit`, {
                    method: 'POST',
                    body: { transaction, writes }
                });
                return ret;
            } catch (err) {
                await firestoreFetch(`${docsRoot}:rollback`, {
                    method: 'POST',
                    body: { transaction }
                }).catch(() => {});
                throw err;
            }
        }
    };

    const userBasePath = `artifacts/${appId}/users/${uid}`;

    return {
        getDb: () => db,
        getUserBasePath: () => userBasePath,
        getUserCollectionRef: (col) => createCollectionRef(`${userBasePath}/${col}`),
        getUserDocRef: (col, id) => createDocRef(`${userBasePath}/${col}/${id}`),
        getUserNoteRef: (col, id) => createDocRef(`${userBasePath}/${col}/${id}/details/note`)
    };
}
