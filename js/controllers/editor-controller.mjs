/**
 * Editor Controller
 * 負責卡片詳情 Editor.js 的延遲載入、自動存檔、noteSearchText 搜尋索引同步、貼文補強與側邊佈局切換
 */

import { getCardResearchStatus } from '../../card-hygiene.mjs';
import { extractNoteSearchText, buildBlocksFromPastedText, mergeBlocksIntoEditorData } from '../note-indexer.mjs';
import { ensureEditorJsLoaded } from '../editor-loader.mjs';
import { attachMdShortcuts } from '../md-shortcuts.js';

export function createEditorController(deps) {
    const {
        getState,
        setActiveEditor,
        escapeHtml,
        findCardInCurrentState,
        showToast,
        LocalDb,
        refreshLocalCollection,
        loadFirestoreNote,
        saveFirestoreNoteAndIndex,
        updateFirestoreCardTitle
    } = deps;

    let currentEditorLoadId = 0;
    let editorInstance = null;
    let mdShortcutsCleanup = null;
    let pendingEditorTitle = null;
    let editorSaveTimeout = null;

    function hasPendingSave() {
        return Boolean(editorSaveTimeout);
    }

    function showSaveStatus(text, iconClass) {
        const status = document.getElementById('editor-save-status');
        if (!status) return;
        status.innerHTML = `<i class="${iconClass} mr-1"></i>${text}`;
        status.classList.remove('opacity-0');
        setTimeout(() => status.classList.add('opacity-0'), 2000);
    }

    async function saveEditorContent(explicitOutputData = null, { overrideResearchSearchText = '' } = {}) {
        const { activeEditorCardId, activeEditorCollection, currentUser, db } = getState();
        if (!activeEditorCardId || (!editorInstance && !explicitOutputData)) return;
        const cardId = activeEditorCardId;
        const collectionName = activeEditorCollection;
        const currentEditor = editorInstance;

        try {
            const outputData = explicitOutputData || await currentEditor.save();
            const noteSearchText = extractNoteSearchText(outputData);
            const cardIndexPatch = {
                noteSearchText,
                hasNote: Boolean(noteSearchText)
            };
            if (overrideResearchSearchText) {
                cardIndexPatch.researchSearchText = overrideResearchSearchText;
            }

            const cachedItem = findCardInCurrentState(cardId, collectionName);
            if (cachedItem) {
                cachedItem.noteSearchText = noteSearchText;
                cachedItem.hasNote = cardIndexPatch.hasNote;
                if (overrideResearchSearchText) {
                    cachedItem.researchSearchText = overrideResearchSearchText;
                }
            }

            if (!currentUser || !db) {
                await LocalDb.saveNote(cardId, outputData);
                await LocalDb.updateCard(collectionName, cardId, cardIndexPatch).catch(() => {});
                showSaveStatus('已儲存至本機', 'fas fa-check-circle text-sky-500');
                return;
            }

            await saveFirestoreNoteAndIndex(collectionName, cardId, outputData, cardIndexPatch);
            showSaveStatus('已儲存', 'fas fa-check-circle text-emerald-500');
        } catch (err) {
            console.error('Save failed:', err);
            showSaveStatus('儲存失敗', 'fas fa-exclamation-circle text-red-500');
        }
    }

    async function savePendingEditorTitle() {
        const { activeEditorCardId, activeEditorCollection, currentUser, db } = getState();
        if (!activeEditorCardId || !activeEditorCollection || !pendingEditorTitle) return;
        const cardId = activeEditorCardId;
        const collectionName = activeEditorCollection;
        const title = pendingEditorTitle;
        pendingEditorTitle = null;

        try {
            if (!currentUser || !db) {
                await LocalDb.updateCard(collectionName, cardId, {
                    text: title,
                    cardSearchText: title.toLocaleLowerCase('zh-Hant')
                });
                await refreshLocalCollection(collectionName);
                return;
            }

            await updateFirestoreCardTitle(collectionName, cardId, title);
        } catch (error) {
            console.error('Failed to update title:', error);
            showSaveStatus('標題儲存失敗', 'fas fa-exclamation-circle text-red-500');
        }
    }

    async function flushPendingEditorChanges() {
        if (editorSaveTimeout) {
            clearTimeout(editorSaveTimeout);
            editorSaveTimeout = null;
        }
        await Promise.all([
            savePendingEditorTitle(),
            saveEditorContent()
        ]);
    }

    function handleEditorChange() {
        clearTimeout(editorSaveTimeout);
        editorSaveTimeout = setTimeout(flushPendingEditorChanges, 1000);
    }

    function destroyEditorInstance() {
        if (mdShortcutsCleanup) {
            mdShortcutsCleanup();
            mdShortcutsCleanup = null;
        }
        if (editorInstance) {
            try {
                editorInstance.destroy();
            } catch (e) {
                console.log('Error destroying editor:', e);
            }
            editorInstance = null;
        }
    }

    function initEditor(initialData = null, onChangeCallback = null) {
        destroyEditorInstance();

        const config = {
            holder: 'editorjs-container',
            placeholder: '在這裡開始輸入你的想法... (輸入 / 顯示選單)',
            onChange: () => {
                if (onChangeCallback) onChangeCallback();
            },
            onReady: () => {
                new window.Undo({ editor: editorInstance, config: { debounceTimer: 500 } });
            },
            tools: {
                header: { class: window.Header, inlineToolbar: true, config: { placeholder: '輸入標題', levels: [1, 2, 3], defaultLevel: 2 } },
                list: { class: window.EditorjsList, inlineToolbar: true },
                checklist: { class: window.Checklist, inlineToolbar: true },
                quote: { class: window.Quote, inlineToolbar: true },
                Marker: { class: window.Marker, inlineToolbar: true },
                inlineCode: { class: window.InlineCode },
                code: { class: window.CodeTool, config: { placeholder: '輸入程式碼' } },
                delimiter: { class: window.Delimiter }
            },
            i18n: {
                messages: {
                    ui: {
                        blockTunes: { toggler: { 'Click to tune': '點擊調整', 'or drag to move': '或拖曳移動' } },
                        inlineToolbar: { converter: { 'Convert to': '轉換為' } },
                        toolbar: { toolbox: { Add: '新增區塊' } },
                        popover: { Filter: '搜尋', 'Nothing found': '找不到項目', 'Convert to': '轉換為' }
                    },
                    toolNames: {
                        Text: '文字', Heading: '標題', List: '清單',
                        'Unordered List': '項目清單', 'Ordered List': '數字清單',
                        Checklist: '待辦清單', Quote: '引用', Code: '程式碼',
                        Delimiter: '分隔線', Marker: '螢光筆', InlineCode: '行內程式碼',
                        Bold: '粗體', Italic: '斜體', Link: '連結'
                    },
                    tools: {
                        list: { Unordered: '項目符號', Ordered: '數字編號' },
                        quote: { 'Enter a quote': '輸入引用內容', "Quote's author": '輸入來源' },
                        header: { 'Heading 1': '標題 1', 'Heading 2': '標題 2', 'Heading 3': '標題 3' }
                    },
                    blockTunes: {
                        delete: { Delete: '刪除', 'Click to delete': '點擊確認刪除' },
                        moveUp: { 'Move up': '上移' },
                        moveDown: { 'Move down': '下移' }
                    }
                }
            }
        };

        if (initialData && initialData.blocks && initialData.blocks.length > 0) {
            config.data = initialData;
        }

        editorInstance = new window.EditorJS(config);
        mdShortcutsCleanup = attachMdShortcuts(() => editorInstance, document.getElementById('editorjs-container'));
    }

    function setupEditorQuickImportEvents() {
        const panel = document.getElementById('editor-quick-import-panel');
        if (!panel || panel.dataset.bound === 'true') return;
        panel.dataset.bound = 'true';

        const textarea = document.getElementById('editor-quick-import-textarea');
        const replaceStubCb = document.getElementById('editor-quick-import-replace-stub');
        const directBtn = document.getElementById('editor-quick-import-direct-btn');
        const aiBtn = document.getElementById('editor-quick-import-ai-btn');

        document.getElementById('editor-quick-import-btn')?.addEventListener('click', () => {
            panel.classList.toggle('hidden');
            if (!panel.classList.contains('hidden')) textarea?.focus();
        });
        document.getElementById('editor-quick-import-close-btn')?.addEventListener('click', () => {
            panel.classList.add('hidden');
        });

        const applyImportedBlocks = async (newBlocks, summaryIndexText = '') => {
            const { activeEditorCardId, activeEditorCollection } = getState();
            if (!activeEditorCardId || !activeEditorCollection || !editorInstance) return;
            const existingData = await editorInstance.save().catch(() => ({ blocks: [] }));
            const currentCard = findCardInCurrentState(activeEditorCardId, activeEditorCollection);
            const shouldReplace = Boolean(replaceStubCb?.checked) && getCardResearchStatus(currentCard) === 'stub';
            const merged = mergeBlocksIntoEditorData(existingData, newBlocks, { replaceStub: shouldReplace });

            initEditor(merged, handleEditorChange);
            await saveEditorContent(merged, { overrideResearchSearchText: shouldReplace ? summaryIndexText : '' });
            panel.classList.add('hidden');
            if (textarea) textarea.value = '';
            showToast('已寫入筆記並同步更新搜尋索引', 'fas fa-check-circle');
        };

        directBtn?.addEventListener('click', async () => {
            const raw = textarea?.value?.trim() || '';
            if (!raw) {
                showToast('請先貼上貼文或文章內容', 'fas fa-info-circle');
                return;
            }
            directBtn.disabled = true;
            try {
                const blocks = buildBlocksFromPastedText(raw, { title: '手動補充貼文筆記' });
                await applyImportedBlocks(blocks, extractNoteSearchText({ blocks }));
            } finally {
                directBtn.disabled = false;
            }
        });

        aiBtn?.addEventListener('click', async () => {
            const raw = textarea?.value?.trim() || '';
            if (!raw) {
                showToast('請先貼上貼文或文章內容', 'fas fa-info-circle');
                return;
            }
            const apiKey = localStorage.getItem('geminiApiKey');
            if (!apiKey) {
                showToast('尚未設定 Gemini API Key，已改為直接分段寫入', 'fas fa-info-circle');
                directBtn?.click();
                return;
            }
            const targetModel = localStorage.getItem('geminiModel') || 'gemini-2.5-flash';
            const originalLabel = aiBtn.textContent;
            aiBtn.disabled = true;
            aiBtn.textContent = 'AI 整理中...';
            try {
                const prompt = `請將以下貼文內容整理為繁體中文精簡筆記（禁止使用任何 emoji），嚴格以 JSON 回傳 {"title": "一句簡短標題", "tldr": "兩句內總結", "points": ["重點1", "重點2", "重點3"]}：\n\n${raw.slice(0, 6000)}`;
                const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${apiKey}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: prompt }] }],
                        generationConfig: { responseMimeType: 'application/json' }
                    })
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const data = await res.json();
                const partText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
                const parsed = JSON.parse(partText);
                const blocks = [
                    { type: 'header', data: { text: escapeHtml(parsed.title || 'AI 整理筆記'), level: 3 } },
                    ...(parsed.tldr ? [{ type: 'paragraph', data: { text: `<b>TL;DR：</b>${escapeHtml(parsed.tldr)}` } }] : []),
                    ...(Array.isArray(parsed.points) && parsed.points.length > 0
                        ? [{ type: 'list', data: { style: 'unordered', items: parsed.points.map(p => escapeHtml(String(p))) } }]
                        : [])
                ];
                await applyImportedBlocks(blocks, extractNoteSearchText({ blocks }));
            } catch (err) {
                console.error('AI 整理貼文失敗：', err);
                showToast('AI 整理失敗，已改為直接分段寫入', 'fas fa-exclamation-triangle');
                const blocks = buildBlocksFromPastedText(raw, { title: '手動補充貼文筆記' });
                await applyImportedBlocks(blocks, extractNoteSearchText({ blocks }));
            } finally {
                aiBtn.disabled = false;
                aiBtn.textContent = originalLabel;
            }
        });
    }

    async function loadAndRenderNote(itemId, collectionName) {
        const loadId = ++currentEditorLoadId;
        if (editorSaveTimeout) {
            await flushPendingEditorChanges();
        }
        destroyEditorInstance();
        setActiveEditor(itemId, collectionName);

        document.getElementById('editorjs-container').innerHTML = '<div class="flex justify-center items-center h-full min-h-[50vh]"><div class="loader w-10 h-10 border-4 border-slate-200 border-t-indigo-600 rounded-full animate-spin"></div></div>';

        const { currentUser, db } = getState();
        let noteData = null;
        if (currentUser && db) {
            try {
                noteData = await loadFirestoreNote(collectionName, itemId);
            } catch (err) {
                console.error('Failed to load note details:', err);
            }
        } else {
            try {
                const localNote = await LocalDb.getNote(itemId);
                if (localNote) {
                    noteData = localNote.blocks ? localNote : (localNote.data || null);
                }
            } catch (err) {
                console.error('Failed to load local note details:', err);
            }
        }
        if (loadId !== currentEditorLoadId) return;

        document.getElementById('editorjs-container').innerHTML = '';
        try {
            await ensureEditorJsLoaded();
        } catch (err) {
            console.error('Failed to lazy-load Editor.js:', err);
            document.getElementById('editorjs-container').innerHTML = `<div class="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">編輯器載入失敗（離線或 CDN 異常）：${escapeHtml(err?.message || '未知錯誤')}</div>`;
            return;
        }
        if (loadId !== currentEditorLoadId) return;

        setupEditorQuickImportEvents();
        document.getElementById('editor-quick-import-panel')?.classList.add('hidden');
        const quickImportTextarea = document.getElementById('editor-quick-import-textarea');
        if (quickImportTextarea) quickImportTextarea.value = '';
        initEditor(noteData, handleEditorChange);
    }

    function teardownOnClose() {
        currentEditorLoadId += 1;
        void flushPendingEditorChanges();
        setActiveEditor(null, null);
        destroyEditorInstance();
    }

    function bindTitleAndLayoutControls() {
        let isSideLayout = localStorage.getItem('editorLayout') === 'side';
        const updateEditorLayout = () => {
            const modal = document.getElementById('editor-modal');
            const container = document.getElementById('editor-container');
            if (!modal || !container) return;
            if (isSideLayout) {
                document.body.classList.add('side-layout-active');
                modal.classList.remove('justify-center', 'items-center');
                modal.classList.add('justify-end');
                container.classList.remove('max-w-4xl', 'md:rounded-2xl', 'md:h-[85vh]');
                container.classList.add('w-[50vw]', 'rounded-none', 'h-full');
            } else {
                document.body.classList.remove('side-layout-active');
                modal.classList.add('justify-center', 'items-center');
                modal.classList.remove('justify-end');
                container.classList.add('max-w-4xl', 'md:rounded-2xl', 'md:h-[85vh]');
                container.classList.remove('w-[50vw]', 'rounded-none', 'h-full');
            }
        };
        document.getElementById('editor-layout-btn')?.addEventListener('click', () => {
            isSideLayout = !isSideLayout;
            localStorage.setItem('editorLayout', isSideLayout ? 'side' : 'center');
            updateEditorLayout();
        });
        updateEditorLayout();

        document.getElementById('editor-title')?.addEventListener('input', (e) => {
            clearTimeout(editorSaveTimeout);
            const newTitle = e.target.innerText.trim();
            pendingEditorTitle = newTitle || null;
            if (!newTitle) return;
            editorSaveTimeout = setTimeout(flushPendingEditorChanges, 1000);
        });
    }

    return {
        loadAndRenderNote,
        flushPendingEditorChanges,
        teardownOnClose,
        bindTitleAndLayoutControls,
        hasPendingSave
    };
}
