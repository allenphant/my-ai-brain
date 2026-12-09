/**
 * My AI Brain CLI Service Layer
 * 共用 card-hygiene.mjs、js/note-indexer.mjs 與 js/focus-view.mjs，確保 CLI、Web 前端與 MCP 遵守同一套資料契約
 */

import {
    sanitizeUrlsInText,
    normalizeUrlForDedup,
    extractNormalizedUrls,
    findDuplicateUrlCard,
    isStubResearchText,
    getCardResearchStatus
} from '../card-hygiene.mjs';
import {
    extractNoteSearchText,
    buildBlocksFromPastedText,
    mergeBlocksIntoEditorData
} from '../js/note-indexer.mjs';
import {
    filterFocusCards,
    summarizeFocusStats
} from '../js/focus-view.mjs';

const SYSTEM_COLLECTIONS = new Set([
    'settings',
    'researchJobs',
    'researchUsage',
    'memberships',
    'categories',
    'trash',
    'auditLogs'
]);

function toMillis(val) {
    if (!val) return 0;
    if (typeof val === 'number') return val;
    if (typeof val === 'string') {
        const parsed = Date.parse(val);
        return Number.isNaN(parsed) ? 0 : parsed;
    }
    if (typeof val.toDate === 'function') return val.toDate().getTime();
    if (typeof val._seconds === 'number') return val._seconds * 1000;
    if (typeof val.seconds === 'number') return val.seconds * 1000;
    return 0;
}

export function createBrainCliService(firestoreAdapter) {
    const {
        getDb,
        getUserBasePath,
        getUserCollectionRef,
        getUserDocRef,
        getUserNoteRef
    } = firestoreAdapter;

    async function loadCategoriesMap() {
        const snap = await getUserCollectionRef('categories').orderBy('order', 'asc').get();
        const categories = [
            { id: 'inbox', name: '收件匣', type: 'inbox', order: 0 }
        ];
        snap.forEach(doc => {
            const d = doc.data();
            categories.push({
                id: doc.id,
                name: d.name || doc.id,
                type: d.type || 'text',
                order: d.order ?? 99
            });
        });
        const nameMap = new Map(categories.map(c => [c.id, c.name]));
        return { categories, nameMap };
    }

    async function loadAllCollections() {
        const db = getDb();
        const { categories, nameMap } = await loadCategoriesMap();
        const subCols = await db.doc(getUserBasePath()).listCollections();

        const inboxItems = [];
        const itemsByCollection = new Map();

        for (const col of subCols) {
            if (SYSTEM_COLLECTIONS.has(col.id)) continue;
            const snap = await col.get();
            const items = [];
            snap.forEach(doc => {
                items.push({ id: doc.id, ...doc.data() });
            });
            items.sort((a, b) => toMillis(b.createdAt ?? b.order) - toMillis(a.createdAt ?? a.order));
            if (col.id === 'inbox') {
                inboxItems.push(...items);
            } else {
                itemsByCollection.set(col.id, items);
            }
        }

        return { categories, nameMap, inboxItems, itemsByCollection };
    }

    async function writeAuditLog(action, payload = {}) {
        try {
            await getUserCollectionRef('auditLogs').add({
                action,
                actor: 'brain-cli',
                timestamp: Date.now(),
                ...payload
            });
        } catch {
            // 審計寫入失敗不阻斷主操作
        }
    }

    async function listCategoriesWithCounts() {
        const { categories, inboxItems, itemsByCollection } = await loadAllCollections();
        return categories.map(c => ({
            id: c.id,
            name: c.name,
            type: c.type,
            count: c.id === 'inbox' ? inboxItems.length : (itemsByCollection.get(c.id)?.length || 0)
        }));
    }

    async function listCards({ category = 'inbox', limit = 25, status = 'all', domain = 'all', query = '' } = {}) {
        const snap = await getUserCollectionRef(category).get();
        const items = [];
        snap.forEach(doc => items.push({ id: doc.id, ...doc.data() }));
        items.sort((a, b) => toMillis(b.createdAt ?? b.order) - toMillis(a.createdAt ?? a.order));

        const filtered = filterFocusCards(items, { status, domain, query });
        const capped = filtered.slice(0, Math.max(1, Number(limit) || 25));

        return {
            category,
            totalInCategory: items.length,
            matchedCount: filtered.length,
            returnedCount: capped.length,
            items: capped.map(it => ({
                id: it.id,
                text: it.text || '',
                researchStatus: getCardResearchStatus(it),
                hasNote: Boolean(it.hasNote || it.noteSearchText),
                tagIds: Array.isArray(it.tagIds) ? it.tagIds : [],
                createdAt: toMillis(it.createdAt ?? it.order)
            }))
        };
    }

    async function getCard(category, cardId) {
        if (!category || !cardId) throw new Error('category 與 cardId 皆為必填。');
        const docSnap = await getUserDocRef(category, cardId).get();
        if (!docSnap.exists) {
            throw new Error(`在分類 "${category}" 中找不到卡片 "${cardId}"。`);
        }
        const data = docSnap.data();
        const noteSnap = await getUserNoteRef(category, cardId).get();
        const noteData = noteSnap.exists ? (noteSnap.data()?.data || noteSnap.data()) : (data.note || null);

        return {
            id: docSnap.id,
            category,
            ...data,
            researchStatus: getCardResearchStatus(data),
            notePlainText: extractNoteSearchText(noteData),
            noteData
        };
    }

    async function searchCards({ query = '', limit = 20 } = {}) {
        const terms = String(query || '')
            .normalize('NFKC')
            .toLocaleLowerCase('zh-Hant')
            .split(/\s+/)
            .filter(Boolean);
        if (terms.length === 0) throw new Error('搜尋關鍵字不可為空。');

        const { nameMap, inboxItems, itemsByCollection } = await loadAllCollections();
        const allCollections = [
            ['inbox', inboxItems],
            ...itemsByCollection.entries()
        ];

        const results = [];
        for (const [colId, items] of allCollections) {
            for (const item of items) {
                const idStr = String(item.id || '').toLocaleLowerCase('zh-Hant');
                const titleStr = String(item.cardSearchText || item.text || '').toLocaleLowerCase('zh-Hant');
                const researchStr = String(item.researchSearchText || '').toLocaleLowerCase('zh-Hant');
                const noteStr = String(item.noteSearchText || '').toLocaleLowerCase('zh-Hant');
                const tagsStr = (Array.isArray(item.tags) ? item.tags : []).join(' ').toLocaleLowerCase('zh-Hant');
                const combined = `${idStr} ${titleStr} ${researchStr} ${noteStr} ${tagsStr}`;

                if (!terms.every(t => combined.includes(t))) continue;

                const score = terms.reduce((acc, t) => (
                    acc
                    + (idStr === t ? 20 : idStr.includes(t) ? 8 : 0)
                    + (titleStr.includes(t) ? 6 : 0)
                    + (noteStr.includes(t) ? 4 : 0)
                    + (tagsStr.includes(t) ? 3 : 0)
                    + (researchStr.includes(t) ? 2 : 0)
                ), 0);

                results.push({
                    id: item.id,
                    category: colId,
                    categoryName: nameMap.get(colId) || colId,
                    text: item.text || '',
                    researchStatus: getCardResearchStatus(item),
                    hasNote: Boolean(item.hasNote || item.noteSearchText),
                    tags: Array.isArray(item.tags) ? item.tags : [],
                    score,
                    createdAt: toMillis(item.createdAt ?? item.order)
                });
            }
        }

        results.sort((a, b) => b.score - a.score || b.createdAt - a.createdAt);
        const capped = results.slice(0, Math.max(1, Number(limit) || 20));
        return {
            query,
            totalMatches: results.length,
            returnedCount: capped.length,
            results: capped
        };
    }

    async function addCard({ text, category = 'inbox', noteText = '', tags = [], force = false } = {}) {
        const cleanedText = sanitizeUrlsInText(String(text || '').trim());
        if (!cleanedText) throw new Error('卡片內容 text 不可為空。');

        if (!force) {
            const { categories, inboxItems, itemsByCollection } = await loadAllCollections();
            const dup = findDuplicateUrlCard({
                text: cleanedText,
                inboxItems,
                itemsByCollection,
                categories
            });
            if (dup) {
                return {
                    success: false,
                    duplicate: true,
                    existingCard: {
                        id: dup.id,
                        category: dup.collection,
                        categoryName: dup.collectionName,
                        matchedUrl: dup.matchedUrl,
                        text: dup.item.text || ''
                    }
                };
            }
        }

        const db = getDb();
        const now = Date.now();
        const colRef = getUserCollectionRef(category);
        const newDocRef = colRef.doc();

        const blocks = noteText ? buildBlocksFromPastedText(noteText, { title: 'CLI 補充筆記' }) : [];
        const editorData = blocks.length > 0 ? { time: now, blocks, version: '2.31.6' } : null;
        const noteSearchText = editorData ? extractNoteSearchText(editorData) : '';

        const cardData = {
            text: cleanedText,
            cardSearchText: cleanedText.toLocaleLowerCase('zh-Hant'),
            createdAt: now,
            order: now,
            hasNote: Boolean(noteSearchText),
            ...(noteSearchText ? { noteSearchText } : {})
        };

        if (category === 'todos') cardData.completed = false;
        if (Array.isArray(tags) && tags.length > 0) {
            cardData.tags = tags.map(t => String(t).trim()).filter(Boolean);
        }

        await db.runTransaction(async (t) => {
            t.set(newDocRef, cardData);
            if (editorData) {
                t.set(getUserNoteRef(category, newDocRef.id), {
                    data: editorData,
                    updatedAt: now
                });
            }
        });

        await writeAuditLog('add_card', { cardId: newDocRef.id, category });
        return {
            success: true,
            id: newDocRef.id,
            category,
            text: cleanedText,
            hasNote: cardData.hasNote
        };
    }

    async function editCard({ category, cardId, text } = {}) {
        if (!category || !cardId) throw new Error('category 與 cardId 皆為必填。');
        const cleanedText = sanitizeUrlsInText(String(text || '').trim());
        if (!cleanedText) throw new Error('新的卡片內容 text 不可為空。');

        const cardRef = getUserDocRef(category, cardId);
        const snap = await cardRef.get();
        if (!snap.exists) throw new Error(`在分類 "${category}" 中找不到卡片 "${cardId}"。`);

        const prevText = snap.data()?.text || '';
        const now = Date.now();
        await cardRef.update({
            text: cleanedText,
            cardSearchText: cleanedText.toLocaleLowerCase('zh-Hant'),
            updatedAt: now
        });

        await writeAuditLog('edit_card', { cardId, category, prevText, newText: cleanedText });
        return {
            success: true,
            id: cardId,
            category,
            prevText,
            text: cleanedText
        };
    }

    async function updateCardNote({ category, cardId, noteText, title = 'CLI 補充筆記', replace = false, replaceStub = false } = {}) {
        if (!category || !cardId) throw new Error('category 與 cardId 皆為必填。');
        const cleaned = String(noteText || '').trim();
        if (!cleaned) throw new Error('筆記內容不可為空。');

        const db = getDb();
        const cardRef = getUserDocRef(category, cardId);
        const noteRef = getUserNoteRef(category, cardId);
        const now = Date.now();

        let finalNoteSearchText = '';
        let replacedStub = false;

        await db.runTransaction(async (t) => {
            const cardSnap = await t.get(cardRef);
            if (!cardSnap.exists) throw new Error(`在分類 "${category}" 中找不到卡片 "${cardId}"。`);
            const cardData = cardSnap.data();
            const existingNoteSnap = await t.get(noteRef);
            const existingData = existingNoteSnap.exists ? (existingNoteSnap.data()?.data || null) : null;

            const isStub = getCardResearchStatus(cardData) === 'stub';
            const shouldReplace = replace || (replaceStub && isStub);
            replacedStub = replaceStub && isStub;

            const newBlocks = buildBlocksFromPastedText(cleaned, { title });
            const merged = mergeBlocksIntoEditorData(existingData, newBlocks, { replaceStub: shouldReplace });
            finalNoteSearchText = extractNoteSearchText(merged);

            const cardPatch = {
                hasNote: Boolean(finalNoteSearchText),
                noteSearchText: finalNoteSearchText,
                updatedAt: now
            };
            if (replacedStub) {
                cardPatch.researchSearchText = finalNoteSearchText;
            }

            t.set(noteRef, { data: merged, updatedAt: now }, { merge: true });
            t.update(cardRef, cardPatch);
        });

        await writeAuditLog('update_note', { cardId, category, replacedStub });
        return {
            success: true,
            id: cardId,
            category,
            replacedStub,
            noteSearchTextLength: finalNoteSearchText.length
        };
    }

    async function moveCard({ cardId, fromCategory, toCategory, dryRun = false } = {}) {
        if (!cardId || !fromCategory || !toCategory) {
            throw new Error('cardId、fromCategory 與 toCategory 皆為必填。');
        }
        if (fromCategory === toCategory) {
            throw new Error('來源分類與目標分類相同。');
        }
        if (dryRun) {
            return { success: true, dryRun: true, cardId, fromCategory, toCategory };
        }

        const db = getDb();
        const srcRef = getUserDocRef(fromCategory, cardId);
        const srcNoteRef = getUserNoteRef(fromCategory, cardId);
        const dstRef = getUserDocRef(toCategory, cardId);
        const dstNoteRef = getUserNoteRef(toCategory, cardId);

        await db.runTransaction(async (t) => {
            const srcSnap = await t.get(srcRef);
            if (!srcSnap.exists) throw new Error(`在分類 "${fromCategory}" 中找不到卡片 "${cardId}"。`);
            const srcNoteSnap = await t.get(srcNoteRef);

            const targetData = {
                ...srcSnap.data(),
                order: Date.now()
            };
            if (toCategory === 'todos') targetData.completed = Boolean(targetData.completed);
            else {
                delete targetData.completed;
                delete targetData.completedAt;
            }

            t.set(dstRef, targetData);
            if (srcNoteSnap.exists) {
                t.set(dstNoteRef, srcNoteSnap.data());
                t.delete(srcNoteRef);
            }
            t.delete(srcRef);
        });

        await writeAuditLog('move_card', { cardId, fromCategory, toCategory });
        return { success: true, cardId, fromCategory, toCategory };
    }

    async function deleteCard({ category, cardId, hard = false } = {}) {
        if (!category || !cardId) throw new Error('category 與 cardId 皆為必填。');
        const db = getDb();
        const cardRef = getUserDocRef(category, cardId);
        const noteRef = getUserNoteRef(category, cardId);
        const trashRef = getUserCollectionRef('trash').doc();
        const now = Date.now();

        await db.runTransaction(async (t) => {
            const cardSnap = await t.get(cardRef);
            if (!cardSnap.exists) throw new Error(`在分類 "${category}" 中找不到卡片 "${cardId}"。`);
            const noteSnap = await t.get(noteRef);

            if (!hard) {
                t.set(trashRef, {
                    originalId: cardId,
                    originalCategory: category,
                    cardData: cardSnap.data(),
                    noteData: noteSnap.exists ? noteSnap.data() : null,
                    deletedAt: now,
                    deletedBy: 'brain-cli'
                });
            }
            if (noteSnap.exists) t.delete(noteRef);
            t.delete(cardRef);
        });

        await writeAuditLog(hard ? 'hard_delete_card' : 'soft_delete_card', {
            cardId,
            category,
            trashId: hard ? null : trashRef.id
        });
        return {
            success: true,
            cardId,
            category,
            mode: hard ? 'hard' : 'soft',
            trashId: hard ? null : trashRef.id
        };
    }

    async function listTrash(limit = 20) {
        const snap = await getUserCollectionRef('trash').orderBy('deletedAt', 'desc').limit(Math.max(1, Number(limit) || 20)).get();
        const items = [];
        snap.forEach(doc => {
            const d = doc.data();
            items.push({
                trashId: doc.id,
                originalId: d.originalId,
                originalCategory: d.originalCategory,
                text: d.cardData?.text || '',
                deletedAt: d.deletedAt || 0,
                deletedBy: d.deletedBy || ''
            });
        });
        return { count: items.length, items };
    }

    async function restoreFromTrash(trashId) {
        if (!trashId) throw new Error('trashId 為必填。');
        const db = getDb();
        const trashRef = getUserDocRef('trash', trashId);
        let restoredInfo = null;

        await db.runTransaction(async (t) => {
            const snap = await t.get(trashRef);
            if (!snap.exists) throw new Error(`垃圾桶中找不到項目 "${trashId}"。`);
            const d = snap.data();
            const targetCol = d.originalCategory || 'inbox';
            const targetId = d.originalId || trashId;

            const cardRef = getUserDocRef(targetCol, targetId);
            const noteRef = getUserNoteRef(targetCol, targetId);

            t.set(cardRef, d.cardData || {});
            if (d.noteData) {
                t.set(noteRef, d.noteData);
            }
            t.delete(trashRef);
            restoredInfo = { cardId: targetId, category: targetCol };
        });

        await writeAuditLog('restore_card', { trashId, ...restoredInfo });
        return { success: true, trashId, ...restoredInfo };
    }

    async function getStats() {
        const { categories, inboxItems, itemsByCollection } = await loadAllCollections();
        const allItems = [
            ...inboxItems,
            ...[...itemsByCollection.values()].flat()
        ];
        const summary = summarizeFocusStats(allItems);
        const dups = await findDuplicates({ preloaded: { categories, inboxItems, itemsByCollection } });

        return {
            ...summary,
            duplicateUrlGroups: dups.groups.length,
            categories: categories.map(c => ({
                id: c.id,
                name: c.name,
                count: c.id === 'inbox' ? inboxItems.length : (itemsByCollection.get(c.id)?.length || 0)
            }))
        };
    }

    async function listStubs({ category = '', limit = 30 } = {}) {
        const { nameMap, inboxItems, itemsByCollection } = await loadAllCollections();
        const targets = category
            ? [[category, category === 'inbox' ? inboxItems : (itemsByCollection.get(category) || [])]]
            : [['inbox', inboxItems], ...itemsByCollection.entries()];

        const stubs = [];
        for (const [colId, items] of targets) {
            for (const item of items) {
                if (getCardResearchStatus(item) === 'stub') {
                    stubs.push({
                        id: item.id,
                        category: colId,
                        categoryName: nameMap.get(colId) || colId,
                        text: item.text || '',
                        createdAt: toMillis(item.createdAt ?? item.order)
                    });
                }
            }
        }
        stubs.sort((a, b) => b.createdAt - a.createdAt);
        const capped = stubs.slice(0, Math.max(1, Number(limit) || 30));
        return {
            totalStubs: stubs.length,
            returnedCount: capped.length,
            items: capped
        };
    }

    async function findDuplicates({ preloaded = null } = {}) {
        const data = preloaded || await loadAllCollections();
        const nameMap = new Map(data.categories.map(c => [c.id, c.name]));
        const urlMap = new Map();
        const allEntries = [
            ['inbox', data.inboxItems],
            ...data.itemsByCollection.entries()
        ];

        for (const [colId, items] of allEntries) {
            for (const item of items) {
                const urls = extractNormalizedUrls(item.text);
                for (const u of urls) {
                    if (!urlMap.has(u.key)) urlMap.set(u.key, []);
                    urlMap.get(u.key).push({
                        id: item.id,
                        category: colId,
                        categoryName: nameMap.get(colId) || colId,
                        text: item.text || '',
                        researchStatus: getCardResearchStatus(item),
                        createdAt: toMillis(item.createdAt ?? item.order)
                    });
                }
            }
        }

        const groups = [];
        for (const [normalizedUrl, cards] of urlMap.entries()) {
            if (cards.length > 1) {
                groups.push({ normalizedUrl, count: cards.length, cards });
            }
        }
        groups.sort((a, b) => b.count - a.count);
        return { totalDuplicateGroups: groups.length, groups };
    }

    async function backfillNoteIndex({ dryRun = false, limit = 200 } = {}) {
        const { inboxItems, itemsByCollection } = await loadAllCollections();
        const allEntries = [
            ['inbox', inboxItems],
            ...itemsByCollection.entries()
        ];

        const updated = [];
        let scanned = 0;
        let skippedStubs = 0;

        for (const [colId, items] of allEntries) {
            for (const item of items) {
                if (updated.length >= limit) break;
                if (String(item.noteSearchText || '').trim()) continue;
                scanned++;

                const noteSnap = await getUserNoteRef(colId, item.id).get();
                const noteData = noteSnap.exists ? (noteSnap.data()?.data || noteSnap.data()) : (item.note || null);
                const plain = extractNoteSearchText(noteData);
                if (!plain) continue;
                if (isStubResearchText(plain) || getCardResearchStatus(item) === 'stub') {
                    skippedStubs++;
                    continue;
                }

                if (!dryRun) {
                    await getUserDocRef(colId, item.id).update({
                        noteSearchText: plain,
                        hasNote: true
                    });
                }
                updated.push({
                    id: item.id,
                    category: colId,
                    indexedLength: plain.length
                });
            }
        }

        if (!dryRun && updated.length > 0) {
            await writeAuditLog('backfill_note_index', { count: updated.length, skippedStubs });
        }

        return {
            dryRun: Boolean(dryRun),
            scannedMissingIndex: scanned,
            skippedStubs,
            updatedCount: updated.length,
            updated
        };
    }

    return {
        listCategoriesWithCounts,
        listCards,
        getCard,
        searchCards,
        addCard,
        editCard,
        updateCardNote,
        moveCard,
        deleteCard,
        listTrash,
        restoreFromTrash,
        getStats,
        listStubs,
        findDuplicates,
        backfillNoteIndex
    };
}
