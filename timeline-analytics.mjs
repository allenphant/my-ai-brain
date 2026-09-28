/**
 * Timeline Analytics Helper
 * 負責計算時間軸卡片趨勢數據（每日記錄量、7日移動平均 MA7、分類分佈）並生成響應式純向量 SVG 圖表
 */

/**
 * 格式化 Date 為 YYYY-MM-DD
 */
function formatDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

/**
 * 彙整指定天數的時間序列趨勢資料
 * @param {Object} options
 * @param {Array} options.buckets buildTimelineBuckets 產出的日期桶
 * @param {number} options.days 分析天數（預設 30 天）
 * @param {Date|number} options.now 基準時間（預設當下）
 * @returns {Object} { points, summary }
 */
export function buildTimelineTrendData({
    buckets = [],
    days = 30,
    now = new Date()
} = {}) {
    const validDays = Math.max(7, Math.min(120, Number(days) || 30));
    const refDate = new Date(now);
    const endTimestamp = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate()).getTime();

    // 建立 dateKey 索引對應表
    const bucketByDateKey = new Map();
    if (Array.isArray(buckets)) {
        buckets.forEach(b => {
            if (b && b.dateKey && b.dateKey !== 'unknown') {
                bucketByDateKey.set(b.dateKey, b);
            }
        });
    }

    const points = [];

    // 由最舊日依序推進至今日（時間順序）
    for (let i = validDays - 1; i >= 0; i--) {
        const targetDate = new Date(endTimestamp - i * 86400000);
        const y = targetDate.getFullYear();
        const m = targetDate.getMonth() + 1;
        const d = targetDate.getDate();
        const dateKey = formatDateKey(targetDate);
        const dateLabel = `${m}/${d}`;

        const bucket = bucketByDateKey.get(dateKey);
        const items = bucket ? bucket.items : [];
        const count = items.length;

        // 分類統計
        const categoryCounts = {};
        items.forEach(item => {
            const colName = item.collectionName || '未分類';
            categoryCounts[colName] = (categoryCounts[colName] || 0) + 1;
        });

        points.push({
            index: points.length,
            dateKey,
            year: y,
            month: m,
            day: d,
            dateLabel,
            isToday: i === 0,
            count,
            categoryCounts,
            topTitles: items.slice(0, 3).map(it => it.displayName || it.title || '卡片')
        });
    }

    // 計算 7 日移動平均線 (7-Day Moving Average)
    for (let i = 0; i < points.length; i++) {
        const windowStart = Math.max(0, i - 6);
        let windowSum = 0;
        for (let j = windowStart; j <= i; j++) {
            windowSum += points[j].count;
        }
        const windowSize = i - windowStart + 1;
        points[i].ma7 = Number((windowSum / windowSize).toFixed(1));
    }

    // 計算彙整指標
    const totalInRange = points.reduce((acc, p) => acc + p.count, 0);
    const maxDailyCount = points.reduce((acc, p) => Math.max(acc, p.count), 0);
    const maxMa7 = points.reduce((acc, p) => Math.max(acc, p.ma7), 0);
    const activeDays = points.filter(p => p.count > 0).length;
    const avgDailyVelocity = Number((totalInRange / validDays).toFixed(1));

    let peakPoint = null;
    if (maxDailyCount > 0) {
        // 取第一個達到最高峰的點
        peakPoint = points.find(p => p.count === maxDailyCount) || null;
    }

    return {
        points,
        summary: {
            days: validDays,
            totalInRange,
            maxDailyCount,
            maxMa7,
            activeDays,
            avgDailyVelocity,
            peakPoint,
            startDateKey: points[0]?.dateKey || '',
            endDateKey: points[points.length - 1]?.dateKey || ''
        }
    };
}

/**
 * 計算 Bezier 平滑曲線路徑控制點
 */
function computeSmoothBezierPath(coordinates) {
    if (!coordinates || coordinates.length === 0) return '';
    if (coordinates.length === 1) return `M ${coordinates[0].x} ${coordinates[0].y}`;
    if (coordinates.length === 2) {
        return `M ${coordinates[0].x} ${coordinates[0].y} L ${coordinates[1].x} ${coordinates[1].y}`;
    }

    let d = `M ${coordinates[0].x.toFixed(1)} ${coordinates[0].y.toFixed(1)}`;
    const smoothing = 0.2;

    for (let i = 0; i < coordinates.length - 1; i++) {
        const p0 = coordinates[i === 0 ? 0 : i - 1];
        const p1 = coordinates[i];
        const p2 = coordinates[i + 1];
        const p3 = coordinates[i + 2 < coordinates.length ? i + 2 : i + 1];

        const cp1x = p1.x + (p2.x - p0.x) * smoothing;
        const cp1y = p1.y + (p2.y - p0.y) * smoothing;
        const cp2x = p2.x - (p3.x - p1.x) * smoothing;
        const cp2y = p2.y - (p3.y - p1.y) * smoothing;

        d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }

    return d;
}

/**
 * 生成純向量 SVG 趨勢折線與柱狀圖
 * @param {Object} trendData buildTimelineTrendData 的回傳結果
 * @param {Object} options
 * @param {number} options.width 圖表寬度 (預設 600)
 * @param {number} options.height 圖表高度 (預設 86)
 * @returns {string} SVG 字串
 */
export function generateTrendSvg(trendData, {
    width = 600,
    height = 86
} = {}) {
    const points = trendData?.points || [];
    const summary = trendData?.summary || {};

    if (points.length === 0) {
        return `<svg viewBox="0 0 ${width} ${height}" class="w-full h-full text-slate-300"></svg>`;
    }

    const padLeft = 24;
    const padRight = 16;
    const padTop = 10;
    const padBottom = 22;

    const chartW = width - padLeft - padRight;
    const chartH = height - padTop - padBottom;
    const n = points.length;
    const slotW = chartW / n;

    // Y 軸尺度最大值：至少為 4，避免單卡填滿畫面
    const maxScale = Math.max(summary.maxDailyCount || 0, summary.maxMa7 || 0, 4);

    // 計算各點座標
    const barWidth = Math.max(2.5, Math.min(8, slotW * 0.55));
    const maCoords = [];
    const barElements = [];
    const hitColumns = [];

    points.forEach((p, idx) => {
        const cx = padLeft + (idx + 0.5) * slotW;
        const barH = (p.count / maxScale) * chartH;
        const barY = padTop + chartH - barH;
        const lineY = padTop + chartH - (p.ma7 / maxScale) * chartH;

        maCoords.push({ x: cx, y: lineY });

        // 柱狀圖：有卡片時著色，無卡片時保持極低淡色細點
        const barFill = p.count > 0 ? '#c7d2fe' : '#f1f5f9';
        const barHoverClass = p.count > 0 ? 'hover:fill-indigo-600 transition-colors' : '';
        barElements.push(
            `<rect class="trend-bar ${barHoverClass}" data-date="${p.dateKey}" data-count="${p.count}" x="${(cx - barWidth / 2).toFixed(1)}" y="${barY.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${Math.max(1.5, barH).toFixed(1)}" rx="1.5" fill="${barFill}" />`
        );

        // 互動點擊與 Hover 欄位（覆蓋全高方便滑鼠與觸控感應）
        const colX = (padLeft + idx * slotW).toFixed(1);
        const colW = slotW.toFixed(1);
        const catJson = JSON.stringify(p.categoryCounts).replace(/"/g, '&quot;');
        hitColumns.push(
            `<rect class="trend-hit-column cursor-pointer" data-index="${idx}" data-date-key="${p.dateKey}" data-date-label="${p.dateLabel}" data-count="${p.count}" data-ma="${p.ma7}" data-categories="${catJson}" x="${colX}" y="${padTop}" width="${colW}" height="${(chartH + 14).toFixed(1)}" fill="transparent" />`
        );
    });

    // 產生 7D MA 平滑曲線
    const linePath = computeSmoothBezierPath(maCoords);

    // 產生面積漸層填充路徑
    const firstX = maCoords[0].x.toFixed(1);
    const lastX = maCoords[maCoords.length - 1].x.toFixed(1);
    const bottomY = (padTop + chartH).toFixed(1);
    const areaPath = `${linePath} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`;

    // 產生 X 軸標籤（依天數動態抽樣顯示）
    const labelStep = n <= 14 ? 2 : (n <= 35 ? 5 : 10);
    const labelElements = [];
    points.forEach((p, idx) => {
        const isFirst = idx === 0;
        const isLast = idx === n - 1;
        const isStep = idx % labelStep === 0 && (n - 1 - idx) >= 2;

        if (isFirst || isLast || isStep) {
            const cx = padLeft + (idx + 0.5) * slotW;
            const textAnchor = isFirst ? 'start' : (isLast ? 'end' : 'middle');
            const displayText = isLast ? '今天' : p.dateLabel;
            const textX = isFirst ? padLeft : (isLast ? width - padRight : cx);
            labelElements.push(
                `<text x="${textX.toFixed(1)}" y="${(height - 4).toFixed(1)}" font-size="9" fill="#94a3b8" text-anchor="${textAnchor}" class="font-mono select-none">${displayText}</text>`
            );
        }
    });

    // 產生 Y 軸輔助基準線（底部基線 + 中間虛線）
    const midY = (padTop + chartH / 2).toFixed(1);
    const rightX = (width - padRight).toFixed(1);

    return `
        <svg viewBox="0 0 ${width} ${height}" class="w-full h-auto overflow-visible select-none" xmlns="http://www.w3.org/2000/svg">
            <defs>
                <linearGradient id="timelineTrendGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#6366f1" stop-opacity="0.22" />
                    <stop offset="100%" stop-color="#6366f1" stop-opacity="0.0" />
                </linearGradient>
            </defs>

            <!-- 輔助基準格線 -->
            <line x1="${padLeft}" y1="${midY}" x2="${rightX}" y2="${midY}" stroke="#f1f5f9" stroke-width="1" stroke-dasharray="3,3" />
            <line x1="${padLeft}" y1="${bottomY}" x2="${rightX}" y2="${bottomY}" stroke="#e2e8f0" stroke-width="1" />

            <!-- 柱狀圖（每日記錄量） -->
            <g class="trend-bars">
                ${barElements.join('\n')}
            </g>

            <!-- 7日移動平均面積填充 -->
            <path d="${areaPath}" fill="url(#timelineTrendGradient)" class="pointer-events-none" />

            <!-- 7日移動平均平滑折線 -->
            <path d="${linePath}" fill="none" stroke="#4f46e5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="pointer-events-none" />

            <!-- 互動 Hover 指示光標線（預設隱藏） -->
            <line id="trend-scrubber-line" x1="0" y1="${padTop}" x2="0" y2="${bottomY}" stroke="#6366f1" stroke-width="1.5" stroke-dasharray="2,2" class="opacity-0 pointer-events-none transition-opacity duration-150" />
            <circle id="trend-scrubber-dot" cx="0" cy="0" r="3.5" fill="#4f46e5" stroke="#ffffff" stroke-width="1.5" class="opacity-0 pointer-events-none transition-opacity duration-150" />

            <!-- X 軸日期標籤 -->
            <g class="trend-labels pointer-events-none">
                ${labelElements.join('\n')}
            </g>

            <!-- 互動事件感應熱區 -->
            <g class="trend-hit-zones">
                ${hitColumns.join('\n')}
            </g>
        </svg>
    `.trim();
}
