/**
 * Category Focus View & Filter Helper (P1)
 * 負責大型分類的全寬聚焦視圖篩選邏輯（研讀狀態、來源網域、關鍵字過濾）
 */

import { getCardResearchStatus } from '../card-hygiene.mjs';

const URL_REGEX = /https?:\/\/[^\s<>()]+/i;

export function classifyCardDomain(item) {
    const text = String(item?.text || '');
    const match = text.match(URL_REGEX);
    if (!match) return 'text_only';
    try {
        const host = new URL(match[0]).hostname.toLowerCase().replace(/^www\./, '');
        if (host.includes('threads.')) return 'threads';
        if (host.includes('instagram.')) return 'instagram';
        if (host === 'github.com' || host.endsWith('.github.io')) return 'github';
        if (host === 'youtube.com' || host === 'youtu.be' || host.endsWith('.youtube.com')) return 'youtube';
        if (host === 'x.com' || host === 'twitter.com') return 'x';
        return 'other_web';
    } catch {
        return 'other_web';
    }
}

export function getDomainLabel(domainKey) {
    const labels = {
        all: '全部來源',
        threads: 'Threads',
        instagram: 'Instagram',
        github: 'GitHub',
        youtube: 'YouTube',
        x: 'X / Twitter',
        other_web: '其他網頁',
        text_only: '純文字'
    };
    return labels[domainKey] || domainKey;
}

/**
 * 依研讀狀態、來源網域與關鍵字篩選分類卡片
 * @param {Array} items
 * @param {Object} filters
 * @param {'all'|'real'|'stub'|'none'|'untagged'} filters.status
 * @param {string} filters.domain
 * @param {string} filters.query
 */
export function filterFocusCards(items = [], {
    status = 'all',
    domain = 'all',
    query = ''
} = {}) {
    if (!Array.isArray(items)) return [];
    const normalizedQuery = String(query || '').trim().toLocaleLowerCase('zh-Hant');

    return items.filter(item => {
        if (!item) return false;

        // 1. 狀態篩選
        if (status && status !== 'all') {
            if (status === 'untagged') {
                const tagIds = Array.isArray(item.tagIds) ? item.tagIds : [];
                if (tagIds.length > 0) return false;
            } else {
                const cardStatus = getCardResearchStatus(item);
                const hasManualNote = Boolean(String(item.noteSearchText || '').trim());
                if (status === 'real') {
                    if (cardStatus !== 'real' && !hasManualNote) return false;
                } else if (status === 'stub') {
                    if (cardStatus !== 'stub') return false;
                } else if (status === 'none') {
                    if (cardStatus !== 'none' || hasManualNote) return false;
                }
            }
        }

        // 2. 來源網域篩選
        if (domain && domain !== 'all') {
            if (classifyCardDomain(item) !== domain) return false;
        }

        // 3. 關鍵字過濾
        if (normalizedQuery) {
            const haystack = [
                item.id,
                item.text,
                item.cardSearchText,
                item.researchSearchText,
                item.noteSearchText,
                item.researchTitle
            ].join(' ').toLocaleLowerCase('zh-Hant');
            if (!haystack.includes(normalizedQuery)) return false;
        }

        return true;
    });
}

/**
 * 統計單一分類中各狀態與網域的卡片數量，供聚焦視圖篩選膠囊顯示
 */
export function summarizeFocusStats(items = []) {
    const stats = {
        total: 0,
        real: 0,
        stub: 0,
        none: 0,
        untagged: 0,
        domains: {}
    };
    if (!Array.isArray(items)) return stats;

    for (const item of items) {
        if (!item) continue;
        stats.total++;
        const cardStatus = getCardResearchStatus(item);
        const hasManualNote = Boolean(String(item.noteSearchText || '').trim());
        if (cardStatus === 'real' || hasManualNote) stats.real++;
        else if (cardStatus === 'stub') stats.stub++;
        else stats.none++;

        const tagIds = Array.isArray(item.tagIds) ? item.tagIds : [];
        if (tagIds.length === 0) stats.untagged++;

        const dom = classifyCardDomain(item);
        stats.domains[dom] = (stats.domains[dom] || 0) + 1;
    }

    return stats;
}
