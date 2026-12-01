import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    extractNoteSearchText,
    buildBlocksFromPastedText,
    mergeBlocksIntoEditorData
} from '../js/note-indexer.mjs';
import {
    classifyCardDomain,
    filterFocusCards,
    summarizeFocusStats
} from '../js/focus-view.mjs';
import { EDITOR_JS_SCRIPTS, ensureEditorJsLoaded } from '../js/editor-loader.mjs';
import { groupCardsBySearch } from '../card-search.mjs';

test('extractNoteSearchText extracts plain text from Editor.js paragraphs, headers, lists, checklists, and code blocks', () => {
    const sample = {
        blocks: [
            { type: 'header', data: { text: '<b>流病分析筆記</b>', level: 2 } },
            { type: 'paragraph', data: { text: '這是一段包含 <code>Pandas</code> 與&nbsp;HTML&amp;實體的內文。' } },
            { type: 'list', data: { style: 'unordered', items: ['重點一', { content: '重點二' }] } },
            { type: 'code', data: { code: 'df.groupby("week").size()' } }
        ]
    };

    const extracted = extractNoteSearchText(sample);
    assert.match(extracted, /流病分析筆記/);
    assert.match(extracted, /Pandas/);
    assert.match(extracted, /HTML&實體/);
    assert.match(extracted, /重點一/);
    assert.match(extracted, /重點二/);
    assert.match(extracted, /df\.groupby\("week"\)\.size\(\)/);
    assert.doesNotMatch(extracted, /<b>|<code>/);
});

test('buildBlocksFromPastedText converts paragraphs and bullet lists cleanly and mergeBlocksIntoEditorData supports replaceStub', () => {
    const pasted = '第一段摘要\n\n- 項目A\n- 項目B\n\n第三段補充';
    const blocks = buildBlocksFromPastedText(pasted, { title: 'Threads 貼文補強' });
    assert.equal(blocks[0].type, 'header');
    assert.equal(blocks[1].type, 'paragraph');
    assert.equal(blocks[2].type, 'list');
    assert.deepEqual(blocks[2].data.items, ['項目A', '項目B']);
    assert.equal(blocks[3].type, 'paragraph');

    const stubExisting = { blocks: [{ type: 'paragraph', data: { text: '由 Tier 1 / yt-dlp 自動解析來源：Threads' } }] };
    const replaced = mergeBlocksIntoEditorData(stubExisting, blocks, { replaceStub: true });
    assert.equal(replaced.blocks.length, blocks.length);

    const appended = mergeBlocksIntoEditorData(stubExisting, blocks, { replaceStub: false });
    assert.equal(appended.blocks.length, 1 + 1 + blocks.length);
    assert.equal(appended.blocks[1].type, 'delimiter');
});

test('groupCardsBySearch indexes hand-written noteSearchText and reports note matchType', () => {
    const groups = groupCardsBySearch({
        categories: [{ id: 'bookmarks', name: '稍後閱讀', type: 'bookmark' }],
        inboxItems: [],
        itemsByCollection: new Map([
            ['bookmarks', [
                {
                    id: 'card-handwritten',
                    text: 'https://www.threads.com/share/_oQD-rHOW/',
                    noteSearchText: '這是一個開源野生動物辨識與追蹤模型，支援相機陷阱影像分類',
                    createdAt: 100
                }
            ]]
        ]),
        tags: [],
        query: '野生動物 相機陷阱'
    });

    assert.equal(groups.length, 1);
    assert.equal(groups[0].items.length, 1);
    assert.ok(groups[0].items[0].searchMatchTypes.includes('note'));
    assert.match(groups[0].items[0].searchSnippet, /野生動物/);
});

test('focus-view classifies domains, summarizes stats, and filters by status, domain, and query', () => {
    const items = [
        { id: '1', text: 'https://www.threads.com/share/AAA/ 筆記A', researchSearchText: 'Threads 由 Tier 1 / yt-dlp 自動解析來源：Threads', tagIds: [] },
        { id: '2', text: 'https://www.instagram.com/reel/BBB/ 筆記B', researchSearchText: '完整的 UI 設計研讀內容', tagIds: ['t1'] },
        { id: '3', text: 'https://github.com/org/repo', researchSearchText: '', noteSearchText: '手寫筆記補充', tagIds: ['t1'] },
        { id: '4', text: '純文字靈感', researchSearchText: '', tagIds: [] }
    ];

    assert.equal(classifyCardDomain(items[0]), 'threads');
    assert.equal(classifyCardDomain(items[1]), 'instagram');
    assert.equal(classifyCardDomain(items[2]), 'github');
    assert.equal(classifyCardDomain(items[3]), 'text_only');

    const stats = summarizeFocusStats(items);
    assert.equal(stats.total, 4);
    assert.equal(stats.real, 2); // item 2 (real research) + item 3 (manual noteSearchText)
    assert.equal(stats.stub, 1); // item 1
    assert.equal(stats.none, 1); // item 4
    assert.equal(stats.untagged, 2); // items 1 & 4

    assert.deepEqual(filterFocusCards(items, { status: 'stub' }).map(i => i.id), ['1']);
    assert.deepEqual(filterFocusCards(items, { status: 'real', domain: 'github' }).map(i => i.id), ['3']);
    assert.deepEqual(filterFocusCards(items, { status: 'untagged' }).map(i => i.id), ['1', '4']);
    assert.deepEqual(filterFocusCards(items, { query: '手寫筆記' }).map(i => i.id), ['3']);
});

test('editor-loader defines 10 scripts and short-circuits when EditorJS globals already exist', async () => {
    assert.equal(EDITOR_JS_SCRIPTS.length, 10);
    const fakeWin = {
        EditorJS: () => {},
        Header: {},
        EditorjsList: {},
        Checklist: {},
        Quote: {},
        Marker: {},
        InlineCode: {},
        CodeTool: {},
        Delimiter: {},
        Undo: {}
    };
    assert.equal(await ensureEditorJsLoaded({ win: fakeWin, doc: null }), true);
});

test('index.html and new P1/P2 modules follow lazy-load, feature-detection, and zero-emoji rules', async () => {
    const [html, noteSrc, focusSrc, loaderSrc] = await Promise.all([
        readFile(new URL('../index.html', import.meta.url), 'utf8'),
        readFile(new URL('../js/note-indexer.mjs', import.meta.url), 'utf8'),
        readFile(new URL('../js/focus-view.mjs', import.meta.url), 'utf8'),
        readFile(new URL('../js/editor-loader.mjs', import.meta.url), 'utf8')
    ]);

    // Editor.js 不再同步阻塞 <head>
    assert.doesNotMatch(html, /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@editorjs\/editorjs/);
    // Focus View 與貼文補強區存在
    assert.match(html, /id="category-focus-section"/);
    assert.match(html, /id="focus-batch-bar"/);
    assert.match(html, /id="editor-quick-import-panel"/);
    // 卡片操作列改以 hover 特徵偵測
    assert.match(html, /@media \(hover: hover\) and \(pointer: fine\)/);
    assert.match(html, /\.card-action-bar/);

    const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    assert.equal(emojiRegex.test(noteSrc), false, 'note-indexer.mjs must not contain emoji');
    assert.equal(emojiRegex.test(focusSrc), false, 'focus-view.mjs must not contain emoji');
    assert.equal(emojiRegex.test(loaderSrc), false, 'editor-loader.mjs must not contain emoji');
});
