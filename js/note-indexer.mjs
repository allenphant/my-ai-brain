/**
 * Note Indexer & Quick Paste-to-Note Helper (P1)
 * 負責從 Editor.js 區塊萃取純文字供全局搜尋索引，並將貼上的社群貼文轉換為結構化 Editor.js 區塊
 */

const HTML_TAG_REGEX = /<[^>]*>/g;
const ENTITY_MAP = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'"
};

export function stripHtmlToPlainText(html) {
    if (typeof html !== 'string' || !html) return '';
    let text = html.replace(/<br\s*\/?>/gi, ' ').replace(HTML_TAG_REGEX, ' ');
    text = text.replace(/&(nbsp|amp|lt|gt|quot|#39);/gi, m => ENTITY_MAP[m.toLowerCase()] || ' ');
    return text.replace(/\s+/g, ' ').trim();
}

/**
 * 從 Editor.js outputData 萃取乾淨純文字作為 noteSearchText 索引
 */
export function extractNoteSearchText(outputData, maxLength = 4000) {
    const blocks = Array.isArray(outputData?.blocks)
        ? outputData.blocks
        : (Array.isArray(outputData?.data?.blocks) ? outputData.data.blocks : []);

    const parts = [];
    for (const block of blocks) {
        if (!block || !block.data) continue;
        const data = block.data;
        if (typeof data.text === 'string' && data.text.trim()) {
            const plain = stripHtmlToPlainText(data.text);
            if (plain) parts.push(plain);
        }
        if (typeof data.caption === 'string' && data.caption.trim()) {
            const plain = stripHtmlToPlainText(data.caption);
            if (plain) parts.push(plain);
        }
        if (typeof data.code === 'string' && data.code.trim()) {
            parts.push(data.code.replace(/\s+/g, ' ').trim());
        }
        if (Array.isArray(data.items)) {
            for (const item of data.items) {
                if (typeof item === 'string') {
                    const plain = stripHtmlToPlainText(item);
                    if (plain) parts.push(plain);
                } else if (item && typeof item === 'object') {
                    const candidate = item.content ?? item.text ?? '';
                    const plain = stripHtmlToPlainText(String(candidate));
                    if (plain) parts.push(plain);
                }
            }
        }
    }

    const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
    if (!joined) return '';
    return joined.length > maxLength ? joined.slice(0, maxLength).trim() : joined;
}

function escapeBlockHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * 將使用者貼上的社群貼文／文章純文字直接轉為結構化 Editor.js blocks（免 API Key）
 */
export function buildBlocksFromPastedText(rawText, { title = '手動補充貼文內容', sourceLabel = '' } = {}) {
    const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
    if (!cleaned) return [];

    const blocks = [
        {
            type: 'header',
            data: { text: escapeBlockHtml(title), level: 3 }
        }
    ];

    if (sourceLabel) {
        blocks.push({
            type: 'paragraph',
            data: { text: `<b>來源備註：</b>${escapeBlockHtml(sourceLabel)}` }
        });
    }

    const paragraphs = cleaned
        .split(/\n{2,}/)
        .map(p => p.trim())
        .filter(Boolean);

    for (const para of paragraphs) {
        const lines = para.split('\n').map(l => l.trim()).filter(Boolean);
        const isBulletList = lines.length >= 2 && lines.every(l => /^([-*•]|\d+[.)])\s+/.test(l));
        if (isBulletList) {
            blocks.push({
                type: 'list',
                data: {
                    style: /^\d+[.)]\s+/.test(lines[0]) ? 'ordered' : 'unordered',
                    items: lines.map(l => escapeBlockHtml(l.replace(/^([-*•]|\d+[.)])\s+/, '')))
                }
            });
        } else {
            blocks.push({
                type: 'paragraph',
                data: { text: lines.map(escapeBlockHtml).join('<br>') }
            });
        }
    }

    return blocks;
}

/**
 * 將 AI 摘要結果或手動補充區塊合併進既有 Editor.js 資料中（若既有為佔位筆記可選擇取代）
 */
export function mergeBlocksIntoEditorData(existingData, newBlocks, { replaceStub = false } = {}) {
    const existingBlocks = Array.isArray(existingData?.blocks) ? existingData.blocks : [];
    const baseBlocks = replaceStub ? [] : existingBlocks;
    const combined = baseBlocks.length > 0
        ? [...baseBlocks, { type: 'delimiter', data: {} }, ...newBlocks]
        : [...newBlocks];

    return {
        time: Date.now(),
        blocks: combined,
        version: existingData?.version || '2.31.6'
    };
}
