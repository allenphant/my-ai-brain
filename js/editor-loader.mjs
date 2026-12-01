/**
 * Editor.js Lazy Loader (P2)
 * 將 10 支 Editor.js 與外掛腳本延遲至首次開啟卡片編輯器時才載入，大幅減輕首屏阻塞
 */

export const EDITOR_JS_SCRIPTS = [
    'https://cdn.jsdelivr.net/npm/@editorjs/editorjs@2.31.6',
    'https://cdn.jsdelivr.net/npm/@editorjs/header@2.8.9',
    'https://cdn.jsdelivr.net/npm/@editorjs/list@2.0.9',
    'https://cdn.jsdelivr.net/npm/@editorjs/checklist@1.6.0',
    'https://cdn.jsdelivr.net/npm/@editorjs/quote@2.7.6',
    'https://cdn.jsdelivr.net/npm/@editorjs/marker@1.4.0',
    'https://cdn.jsdelivr.net/npm/@editorjs/inline-code@1.5.2',
    'https://cdn.jsdelivr.net/npm/@editorjs/code@2.9.4',
    'https://cdn.jsdelivr.net/npm/@editorjs/delimiter@1.4.2',
    'https://cdn.jsdelivr.net/npm/editorjs-undo@2.0.28'
];

let editorLoadPromise = null;

function isEditorRuntimeReady(win) {
    return Boolean(
        win
        && typeof win.EditorJS === 'function'
        && typeof win.Header !== 'undefined'
        && typeof win.EditorjsList !== 'undefined'
        && typeof win.Checklist !== 'undefined'
        && typeof win.Quote !== 'undefined'
        && typeof win.Marker !== 'undefined'
        && typeof win.InlineCode !== 'undefined'
        && typeof win.CodeTool !== 'undefined'
        && typeof win.Delimiter !== 'undefined'
        && typeof win.Undo !== 'undefined'
    );
}

function loadScriptElement(doc, src) {
    return new Promise((resolve, reject) => {
        const existing = doc.querySelector(`script[src="${src}"]`);
        if (existing) {
            if (existing.dataset.loaded === 'true') {
                resolve();
                return;
            }
            existing.addEventListener('load', () => resolve(), { once: true });
            existing.addEventListener('error', () => reject(new Error(`無法載入腳本：${src}`)), { once: true });
            return;
        }
        const script = doc.createElement('script');
        script.src = src;
        script.async = false;
        script.addEventListener('load', () => {
            script.dataset.loaded = 'true';
            resolve();
        }, { once: true });
        script.addEventListener('error', () => reject(new Error(`無法載入腳本：${src}`)), { once: true });
        doc.head.appendChild(script);
    });
}

/**
 * 確保 Editor.js 與所有外掛皆已載入（支援並發去重與重複呼叫零開銷）
 */
export async function ensureEditorJsLoaded({ win = globalThis.window, doc = globalThis.document } = {}) {
    if (isEditorRuntimeReady(win)) return true;
    if (!doc) throw new Error('無法在無 DOM 環境載入 Editor.js');

    if (!editorLoadPromise) {
        editorLoadPromise = (async () => {
            // 先載入核心 EditorJS，再平行載入所有外掛
            await loadScriptElement(doc, EDITOR_JS_SCRIPTS[0]);
            await Promise.all(EDITOR_JS_SCRIPTS.slice(1).map(src => loadScriptElement(doc, src)));
            return true;
        })().catch(err => {
            editorLoadPromise = null;
            throw err;
        });
    }

    return editorLoadPromise;
}
