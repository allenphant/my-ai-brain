import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    stripTrackingParams,
    sanitizeUrlsInText,
    normalizeUrlForDedup,
    findDuplicateUrlCard,
    isStubResearchText,
    getCardResearchStatus
} from '../card-hygiene.mjs';

test('stripTrackingParams removes social/marketing tracking params while preserving meaningful query params', () => {
    assert.equal(
        stripTrackingParams('https://www.instagram.com/reel/DdE48cQRzi3/?stkn=MTUzdGZyamZnNGEzOA==&igsh=abc123'),
        'https://www.instagram.com/reel/DdE48cQRzi3/'
    );

    assert.equal(
        stripTrackingParams('https://www.threads.com/@ekcheungai/post/Dab-7CBD7dx?xmt=AQG0cB&slof=1'),
        'https://www.threads.com/@ekcheungai/post/Dab-7CBD7dx'
    );

    assert.equal(
        stripTrackingParams('https://x.com/guanmo_ai/status/2122857822295908416?a=QsBs&s=19&t=xyz'),
        'https://x.com/guanmo_ai/status/2122857822295908416'
    );

    // 保留 YouTube v 與 t 參數，僅剝離 si
    assert.equal(
        stripTrackingParams('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=tracking123&t=42'),
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42'
    );

    // 保留一般查詢參數 q，僅移除 utm_* 與 fbclid
    assert.equal(
        stripTrackingParams('https://example.com/search?q=epidemiology&utm_source=ig&fbclid=12345'),
        'https://example.com/search?q=epidemiology'
    );
});

test('sanitizeUrlsInText cleans URLs embedded in Chinese/English text without mangling surrounding notes', () => {
    const input = '很漂亮的影像辨識作品 https://www.instagram.com/reel/DdE48cQRzi3/?stkn=MTUzdGZyamZnNGEzOA== 值得研究';
    assert.equal(
        sanitizeUrlsInText(input),
        '很漂亮的影像辨識作品 https://www.instagram.com/reel/DdE48cQRzi3/ 值得研究'
    );
});

test('normalizeUrlForDedup normalizes host aliases (twitter/x, threads.net/com), www, trailing slash, and param order', () => {
    assert.equal(
        normalizeUrlForDedup('https://twitter.com/karpathy/status/123/?s=20'),
        normalizeUrlForDedup('https://www.x.com/karpathy/status/123')
    );
    assert.equal(
        normalizeUrlForDedup('https://www.threads.net/@user/post/ABC/?xmt=1&slof=1'),
        normalizeUrlForDedup('https://threads.com/@user/post/ABC')
    );
});

test('findDuplicateUrlCard detects duplicates across inbox and categories despite different tracking params', () => {
    const categories = [{ id: 'bookmarks', name: '稍後閱讀' }];
    const inboxItems = [];
    const itemsByCollection = new Map([
        ['bookmarks', [
            { id: 'card-1', text: 'https://www.instagram.com/reel/DdE48cQRzi3/?igsh=oldParam 舊備註' }
        ]]
    ]);

    const match = findDuplicateUrlCard({
        text: '新備註 https://www.instagram.com/reel/DdE48cQRzi3/?stkn=newParam',
        inboxItems,
        itemsByCollection,
        categories
    });

    assert.ok(match);
    assert.equal(match.id, 'card-1');
    assert.equal(match.collection, 'bookmarks');
    assert.equal(match.collectionName, '稍後閱讀');

    // 不重複網址回傳 null
    const noMatch = findDuplicateUrlCard({
        text: 'https://github.com/facebook/react',
        inboxItems,
        itemsByCollection,
        categories
    });
    assert.equal(noMatch, null);
});

test('isStubResearchText and getCardResearchStatus distinguish stub notes from real notes and empty cards', () => {
    assert.equal(isStubResearchText('Threads 由 Tier 1 / yt-dlp 自動解析來源：Threads'), true);
    assert.equal(isStubResearchText('樂譜辨識 社群網頁正文受防護，根據卡片短評建立研讀索引。'), true);
    assert.equal(isStubResearchText('Amicro React Framer Motion 動畫元件庫'), false);
    assert.equal(isStubResearchText(''), false);

    assert.equal(getCardResearchStatus({ researchSearchText: '' }), 'none');
    assert.equal(getCardResearchStatus({ researchSearchText: 'Threads 由 Tier 1 / yt-dlp 自動解析來源：Threads' }), 'stub');
    assert.equal(getCardResearchStatus({ researchSearchText: '完整的 AI 研讀摘要內容' }), 'real');
});

test('isStubResearchText detects IG comment-bait empty shells without false positives on real notes', () => {
    const baitSamples = [
        'Day26：「Amicro 互動動畫元件庫」 隨便留言，我把網站連結分享給你 #ai #創業',
        '留言「想要」傳網頁連結給你 Comment “want it” and I’ll send you the website link.',
        '2.留言“Link” 3.我就會把網址都發給你啦 #網站推薦',
        'comment "repos" for all four links and the implementation guide',
        'Comment "CODE" to get this Free and Opensource to secure your vibe-coded apps.',
        'Graphic design styles. Comment “GD” we’ill share with you the full design system.',
        '底下留言，完整教學＆Prompt 整理給你'
    ];
    for (const sample of baitSamples) {
        assert.equal(isStubResearchText(sample), true, `Expected bait sample to be stub: ${sample}`);
    }

    const realSamples = [
        'Coding Agent 反應緩慢的關鍵：不是模型笨，而是執行流程在「繳稅」。深度剖析 Agent 延遲來源。',
        'Vibe coding 前端視覺動畫與馬賽克/半色調效果實作。',
        '這篇文章在社群討論串有很多工程師留言討論 React Server Components 的快取策略。'
    ];
    for (const sample of realSamples) {
        assert.equal(isStubResearchText(sample), false, `Expected real note not to be stub: ${sample}`);
    }
});

test('app.js integrates P0 listener cleanup, debounced derived refresh, board pagination, stub badge, and zero emoji', async () => {
    const [appSource, hygieneSource] = await Promise.all([
        readFile(new URL('../app.js', import.meta.url), 'utf8'),
        readFile(new URL('../card-hygiene.mjs', import.meta.url), 'utf8')
    ]);

    assert.match(appSource, /categoryUnsubscribers/);
    assert.match(appSource, /cleanupRealtimeListeners/);
    assert.match(appSource, /scheduleDerivedViewsRefresh/);
    assert.match(appSource, /BOARD_PAGE_SIZE/);
    assert.match(appSource, /appendLoadMoreControl/);
    assert.match(appSource, /sanitizeUrlsInText/);
    assert.match(appSource, /checkDuplicateUrlBeforeCreate/);
    assert.match(appSource, /stub-note-badge/);

    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    assert.equal(emojiRegex.test(hygieneSource), false, 'card-hygiene.mjs must not contain emoji');
});
