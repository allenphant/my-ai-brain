/**
 * Card Hygiene Helper (P0)
 * 負責 URL 追蹤參數清理、正規化重複偵測，以及空殼佔位研讀筆記（Stub Note）辨識
 */

const GLOBAL_TRACKING_PARAMS = new Set([
    // UTM / 行銷追蹤
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
    // Meta / Facebook / Instagram / Threads
    'fbclid', 'igsh', 'igsi', 'igshid', 'xmt', 'slof', 'stkn', 'rdid',
    'obrf', 'srtk', 'mdxt', 'cplk', 'dlrf', 'rpxt', 'exln', 'hl',
    // Google / 廣告追蹤
    'gclid', 'gclsrc', 'dclid', 'msclkid', 'mc_cid', 'mc_eid',
    // 常見社群分享雜訊
    'si', 'ref', 'ref_src', 'ref_url', 'share_id', 'spm', 'from', 'is_from_webapp', 'sender_device'
]);

const HOST_SPECIFIC_TRACKING_PARAMS = {
    'x.com': new Set(['s', 't', 'a']),
    'twitter.com': new Set(['s', 't', 'a']),
    'youtu.be': new Set(['si', 'feature']),
    'youtube.com': new Set(['si', 'feature', 'pp']),
    'threads.com': new Set(['xmt', 'slof', 'stkn', 'igsh', 'igsi']),
    'threads.net': new Set(['xmt', 'slof', 'stkn', 'igsh', 'igsi']),
    'instagram.com': new Set(['igsh', 'igsi', 'igshid', 'stkn', 'obrf', 'srtk', 'mdxt', 'cplk', 'dlrf', 'rpxt', 'exln'])
};

const STUB_NOTE_MARKERS = [
    '由 tier 1 / yt-dlp 自動解析來源',
    '社群網頁正文受防護'
];

// IG / Threads 常見「留言領連結」引流空殼文案（無實際網站網址或完整技術內容）
const COMMENT_BAIT_PATTERNS = [
    /(?:隨便|底下|下面|評論區)?留言[^\n。！？]{0,30}(?:連結|網址|教學|發給你|傳給你|分享給你|私訊|領取|link)/i,
    /留言\s*[「『"“'][^」』"”'\n]{1,24}[」』"”']/i,
    /\b(?:comment|conmen)\s+["“「']?[\w\s-]{1,24}["”」']?\s+(?:for\s+(?:all\s+)?(?:\w+\s+){0,3}links?|to\s+get\s+(?:access|this|the)|and\s+i(?:'|’)?ll\s+send|we(?:'|’)?(?:ll|ill)\s+share)/i
];

const URL_REGEX = /https?:\/\/[^\s<>()]+/gi;

/**
 * 剝除單一 URL 中的常見追蹤查詢參數，保留有意義的參數（如 YouTube v/t、搜尋 q 等）
 */
export function stripTrackingParams(urlString) {
    if (typeof urlString !== 'string' || !urlString.trim()) return '';
    // 保留結尾標點（若誤抓）
    const trimmed = urlString.trim();
    const trailingPunctMatch = trimmed.match(/([.,;:!?)\]}]+)$/);
    const trailingPunct = trailingPunctMatch ? trailingPunctMatch[1] : '';
    const coreUrl = trailingPunct ? trimmed.slice(0, -trailingPunct.length) : trimmed;

    let parsed;
    try {
        parsed = new URL(coreUrl);
    } catch {
        return urlString;
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return urlString;
    }

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const hostParams = HOST_SPECIFIC_TRACKING_PARAMS[host] || null;

    const keysToDelete = [];
    for (const key of parsed.searchParams.keys()) {
        const lowerKey = key.toLowerCase();
        if (
            GLOBAL_TRACKING_PARAMS.has(lowerKey)
            || lowerKey.startsWith('utm_')
            || (hostParams && hostParams.has(lowerKey))
        ) {
            keysToDelete.push(key);
        }
    }

    keysToDelete.forEach(k => parsed.searchParams.delete(k));
    return `${parsed.toString()}${trailingPunct}`;
}

/**
 * 清理整段卡片文字中的所有 HTTP(S) URL 追蹤參數
 */
export function sanitizeUrlsInText(text) {
    if (typeof text !== 'string' || !text) return '';
    return text.replace(URL_REGEX, match => stripTrackingParams(match));
}

/**
 * 將 URL 正規化為可供重複比對的鍵值（小寫主機、去 www、去追蹤參數、去尾斜線、去 hash）
 */
export function normalizeUrlForDedup(urlString) {
    const cleaned = stripTrackingParams(urlString).replace(/[.,;:!?)\]}]+$/, '');
    let parsed;
    try {
        parsed = new URL(cleaned);
    } catch {
        return '';
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';

    let host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'twitter.com') host = 'x.com';
    if (host === 'threads.net') host = 'threads.com';

    let pathname = parsed.pathname.replace(/\/+$/, '');
    const params = [...parsed.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    const search = params.length > 0 ? `?${new URLSearchParams(params).toString()}` : '';

    return `${host}${pathname}${search}`.toLowerCase();
}

/**
 * 從卡片文字中提取所有正規化後的 URL 鍵值
 */
export function extractNormalizedUrls(text) {
    if (typeof text !== 'string' || !text) return [];
    const matches = text.match(URL_REGEX) || [];
    const result = [];
    const seen = new Set();
    for (const raw of matches) {
        const key = normalizeUrlForDedup(raw);
        if (key && !seen.has(key)) {
            seen.add(key);
            result.push({ raw: stripTrackingParams(raw), key });
        }
    }
    return result;
}

/**
 * 在既有卡片集合中搜尋是否已存在相同正規化 URL 的卡片
 */
export function findDuplicateUrlCard({
    text = '',
    inboxItems = [],
    itemsByCollection = new Map(),
    categories = [],
    excludeCardId = ''
} = {}) {
    const incomingUrls = extractNormalizedUrls(text);
    if (incomingUrls.length === 0) return null;

    const incomingMap = new Map(incomingUrls.map(u => [u.key, u.raw]));
    const categoryNameMap = new Map([['inbox', '收件匣']]);
    if (Array.isArray(categories)) {
        categories.forEach(cat => {
            if (cat && cat.id) categoryNameMap.set(String(cat.id), cat.name || String(cat.id));
        });
    }

    const searchCollection = (items, colId) => {
        if (!Array.isArray(items)) return null;
        for (const item of items) {
            if (!item || !item.id || item.id === excludeCardId) continue;
            const existingUrls = extractNormalizedUrls(item.text);
            for (const existing of existingUrls) {
                if (incomingMap.has(existing.key)) {
                    return {
                        id: item.id,
                        collection: colId,
                        collectionName: categoryNameMap.get(String(colId)) || String(colId),
                        item,
                        matchedUrl: incomingMap.get(existing.key)
                    };
                }
            }
        }
        return null;
    };

    const inboxMatch = searchCollection(inboxItems, 'inbox');
    if (inboxMatch) return inboxMatch;

    if (itemsByCollection instanceof Map) {
        for (const [colId, items] of itemsByCollection.entries()) {
            const match = searchCollection(items, colId);
            if (match) return match;
        }
    } else if (itemsByCollection && typeof itemsByCollection === 'object') {
        for (const [colId, items] of Object.entries(itemsByCollection)) {
            const match = searchCollection(items, colId);
            if (match) return match;
        }
    }

    return null;
}

/**
 * 判斷 researchSearchText 是否屬於社群反爬蟲阻擋後產生的空殼佔位筆記（Stub Note）
 */
export function isStubResearchText(researchSearchText) {
    const raw = String(researchSearchText || '').trim();
    if (!raw) return false;
    const normalized = raw.toLowerCase();
    if (STUB_NOTE_MARKERS.some(marker => normalized.includes(marker))) {
        return true;
    }
    return COMMENT_BAIT_PATTERNS.some(pattern => pattern.test(raw));
}

/**
 * 判斷卡片的研讀筆記品質狀態：
 * - 'real': 具備實質研讀索引內容
 * - 'stub': 僅有社群反爬蟲阻擋後的空殼佔位筆記
 * - 'none': 尚未有研讀索引
 */
export function getCardResearchStatus(item) {
    if (!item || typeof item !== 'object') return 'none';
    const researchText = String(item.researchSearchText || '').trim();
    if (!researchText) return 'none';
    if (isStubResearchText(researchText)) return 'stub';
    return 'real';
}
