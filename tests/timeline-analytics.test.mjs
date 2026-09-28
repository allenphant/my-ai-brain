import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTimelineTrendData, generateTrendSvg } from '../timeline-analytics.mjs';

test('buildTimelineTrendData constructs continuous daily timeseries and fills empty days', () => {
    const now = new Date('2026-09-28T12:00:00.000');
    // 假定 9/28 有 5 張、9/25 有 3 張
    const mockBuckets = [
        {
            dateKey: '2026-09-28',
            title: '今天 · 9月28日 週一',
            items: [
                { id: '1', collectionName: 'CDC開發中專案' },
                { id: '2', collectionName: 'CDC開發中專案' },
                { id: '3', collectionName: 'AI工具' },
                { id: '4', collectionName: '待辦事項' },
                { id: '5', collectionName: '待辦事項' }
            ]
        },
        {
            dateKey: '2026-09-25',
            title: '9月25日 週五',
            items: [
                { id: '6', collectionName: '靈感筆記' },
                { id: '7', collectionName: '靈感筆記' },
                { id: '8', collectionName: 'AI工具' }
            ]
        }
    ];

    const { points, summary } = buildTimelineTrendData({
        buckets: mockBuckets,
        days: 14,
        now
    });

    // 應該產出剛好 14 個連續日
    assert.equal(points.length, 14);
    assert.equal(summary.days, 14);

    // 今日（最後一個點）檢查
    const todayPoint = points[points.length - 1];
    assert.equal(todayPoint.dateKey, '2026-09-28');
    assert.equal(todayPoint.count, 5);
    assert.equal(todayPoint.isToday, true);
    assert.equal(todayPoint.categoryCounts['CDC開發中專案'], 2);
    assert.equal(todayPoint.categoryCounts['AI工具'], 1);
    assert.equal(todayPoint.categoryCounts['待辦事項'], 2);

    // 9/27 與 9/26 應為 0（補齊空天數）
    const yesterdayPoint = points[points.length - 2];
    assert.equal(yesterdayPoint.dateKey, '2026-09-27');
    assert.equal(yesterdayPoint.count, 0);

    // 9/25 檢查
    const day25Point = points.find(p => p.dateKey === '2026-09-25');
    assert.ok(day25Point);
    assert.equal(day25Point.count, 3);
    assert.equal(day25Point.categoryCounts['靈感筆記'], 2);

    // 彙整指標
    assert.equal(summary.totalInRange, 8);
    assert.equal(summary.activeDays, 2);
    assert.equal(summary.maxDailyCount, 5);
    assert.equal(summary.peakPoint.dateKey, '2026-09-28');
    assert.equal(summary.avgDailyVelocity, 0.6); // 8 / 14 = 0.57 -> 0.6
});

test('buildTimelineTrendData correctly computes 7-day moving average', () => {
    const now = new Date('2026-09-10T12:00:00.000');
    // 製造每天 1 張卡片的均勻分佈
    const mockBuckets = [];
    for (let i = 0; i < 10; i++) {
        const d = new Date(now.getTime() - i * 86400000);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const dt = String(d.getDate()).padStart(2, '0');
        mockBuckets.push({
            dateKey: `${y}-${m}-${dt}`,
            items: [{ id: `card-${i}`, collectionName: '收件匣' }]
        });
    }

    const { points } = buildTimelineTrendData({
        buckets: mockBuckets,
        days: 7,
        now
    });

    // 7 天全都有 1 張，MA7 應該等於 1.0
    points.forEach(p => {
        assert.equal(p.ma7, 1.0);
    });
});

test('generateTrendSvg returns valid SVG markup with smooth spline, bars, and hitzones', () => {
    const now = new Date('2026-09-28T12:00:00.000');
    const mockBuckets = [
        {
            dateKey: '2026-09-28',
            items: [{ id: '1', collectionName: '收件匣' }]
        }
    ];

    const trendData = buildTimelineTrendData({
        buckets: mockBuckets,
        days: 14,
        now
    });

    const svg = generateTrendSvg(trendData, { width: 600, height: 86 });

    assert.ok(svg.startsWith('<svg'));
    assert.ok(svg.endsWith('</svg>'));
    assert.match(svg, /viewBox="0 0 600 86"/);
    assert.match(svg, /linearGradient id="timelineTrendGradient"/);
    assert.match(svg, /class="trend-bars"/);
    assert.match(svg, /class="trend-hit-zones"/);
    assert.match(svg, /id="trend-scrubber-line"/);
    assert.match(svg, /data-date-key="2026-09-28"/);

    // 驗證絕無 emoji
    const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    assert.equal(emojiRegex.test(svg), false, 'SVG 中不可包含任何 emoji');
});
