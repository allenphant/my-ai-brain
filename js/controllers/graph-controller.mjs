/**
 * Knowledge Graph Controller
 * 負責知識圖譜 Modal、Canvas 力導向視圖、AI 語意對齊按鈕、節點詳情抽屜與群組篩選膠囊
 */

export function createGraphController(deps) {
    const {
        getState,
        keyLayers,
        modalKeys,
        escapeHtml,
        scrollAndHighlightCard
    } = deps;

    let graphViewer = null;

    function closeGraphDrawer() {
        const drawer = document.getElementById('knowledge-graph-drawer');
        if (drawer) drawer.classList.add('translate-x-full');
    }

    function locateCardInBoard(cardId) {
        setTimeout(() => {
            scrollAndHighlightCard(cardId);
        }, 350);
    }

    function renderGraphDrawer(node, neighbors = []) {
        const drawer = document.getElementById('knowledge-graph-drawer');
        if (!drawer) return;
        drawer.classList.remove('translate-x-full');

        const catEl = document.getElementById('graph-drawer-category');
        const catName = graphViewer?.categoryMap?.[node.category] || node.category;
        catEl.textContent = catName;

        const titleEl = document.getElementById('graph-drawer-title');
        titleEl.textContent = node.title || '無標題';

        const tldrEl = document.getElementById('graph-drawer-tldr');
        if (node.tldr) {
            tldrEl.textContent = `TL;DR：${node.tldr}`;
            tldrEl.classList.remove('hidden');
        } else {
            tldrEl.classList.add('hidden');
        }

        const tagsContainer = document.getElementById('graph-drawer-tags');
        tagsContainer.replaceChildren();

        (node.entities || []).forEach(entity => {
            const span = document.createElement('span');
            span.className = 'rounded-full bg-indigo-900/80 text-indigo-300 border border-indigo-700/60 px-2 py-0.5 text-[11px] font-semibold';
            span.textContent = `#${entity}`;
            tagsContainer.appendChild(span);
        });

        (node.tags || []).forEach(tag => {
            const span = document.createElement('span');
            span.className = 'rounded-full bg-slate-800 text-slate-300 border border-slate-700 px-2 py-0.5 text-[11px]';
            span.textContent = tag;
            tagsContainer.appendChild(span);
        });

        const linksCount = document.getElementById('graph-drawer-links-count');
        linksCount.textContent = String(neighbors.length);

        const linksList = document.getElementById('graph-drawer-links');
        linksList.replaceChildren();

        if (neighbors.length === 0) {
            const li = document.createElement('li');
            li.className = 'text-slate-500 italic py-2 text-center';
            li.textContent = '無直接雙向關聯節點';
            linksList.appendChild(li);
        } else {
            neighbors.forEach(({ node: targetNode, edge }) => {
                const li = document.createElement('li');
                li.className = 'group flex items-center justify-between p-2 rounded-xl bg-slate-800/40 hover:bg-slate-800 border border-slate-800/80 cursor-pointer transition-colors';

                const sharedText = [
                    ...(edge.sharedEntities || []),
                    ...(edge.sharedTags || [])
                ].slice(0, 2).join(', ');

                li.innerHTML = `
                    <div class="min-w-0 flex-1 pr-2">
                        <div class="font-medium text-slate-200 group-hover:text-indigo-300 truncate">${escapeHtml(targetNode.title)}</div>
                        <div class="text-[10px] text-slate-400 mt-0.5">共享：${escapeHtml(sharedText || '關鍵關聯')}</div>
                    </div>
                    <span class="text-[10px] font-bold text-indigo-400 bg-indigo-950/60 px-1.5 py-0.5 rounded shrink-0">W: ${edge.weight}</span>
                `;

                li.onclick = () => {
                    if (graphViewer) {
                        graphViewer.focusOnNode(targetNode.id);
                    }
                };
                linksList.appendChild(li);
            });
        }

        const locateBtn = document.getElementById('graph-locate-card-btn');
        locateBtn.onclick = () => {
            closeKnowledgeGraph();
            locateCardInBoard(node.id);
        };
    }

    function renderGraphGroupChips(graphData, categoryMap, getCategoryColor) {
        const container = document.getElementById('graph-entity-chips');
        if (!container) return;
        container.replaceChildren();

        let activeFilterKey = 'all';
        const buttons = [];

        function updateActiveState(key) {
            activeFilterKey = key;
            buttons.forEach(({ key: k, btn }) => {
                if (k === activeFilterKey) {
                    btn.className = 'rounded-full bg-indigo-600 text-white border border-indigo-400 px-3 py-1 text-[11px] font-semibold transition-all shrink-0 shadow-sm';
                } else {
                    btn.className = 'rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 px-2.5 py-1 text-[11px] font-medium transition-colors shrink-0';
                }
            });
        }

        const allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.textContent = `全部 (${graphData.nodes.length})`;
        allBtn.onclick = () => {
            updateActiveState('all');
            if (graphViewer) graphViewer.setFilterGroup(null);
        };
        buttons.push({ key: 'all', btn: allBtn });
        container.appendChild(allBtn);

        const sortedCategories = [...(graphData.categoryClusters?.entries() || [])]
            .filter(([, ids]) => ids.length > 0)
            .sort((a, b) => b[1].length - a[1].length);

        sortedCategories.forEach(([catId, ids]) => {
            const catName = categoryMap[catId] || catId;
            const catColor = getCategoryColor(catId, catName);

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.innerHTML = `<span class="inline-block w-2 h-2 rounded-full mr-1.5 align-middle" style="background-color: ${catColor}"></span>${escapeHtml(catName)} (${ids.length})`;
            btn.onclick = () => {
                updateActiveState(`cat:${catId}`);
                if (graphViewer) graphViewer.setFilterGroup({ type: 'category', value: catId });
            };
            buttons.push({ key: `cat:${catId}`, btn });
            container.appendChild(btn);
        });

        const sortedTags = [...(graphData.tagClusters?.entries() || [])]
            .filter(([, ids]) => ids.length > 1)
            .sort((a, b) => b[1].length - a[1].length)
            .slice(0, 10);

        sortedTags.forEach(([tagName, ids]) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = `#${tagName} (${ids.length})`;
            btn.onclick = () => {
                updateActiveState(`tag:${tagName}`);
                if (graphViewer) graphViewer.setFilterGroup({ type: 'tag', value: tagName });
            };
            buttons.push({ key: `tag:${tagName}`, btn });
            container.appendChild(btn);
        });

        updateActiveState('all');
    }

    async function openKnowledgeGraph({ fromHistory = false } = {}) {
        const modal = document.getElementById('knowledge-graph-modal');
        modal.classList.remove('hidden');
        keyLayers.push({ name: 'knowledge-graph', keys: modalKeys(closeKnowledgeGraph) });
        if (!fromHistory) history.pushState({ overlay: 'knowledge-graph' }, '', window.location.href);

        const { currentInboxItems, currentItemsByCollection, currentTags, currentCategories } = getState();
        const allCards = [
            ...(Array.isArray(currentInboxItems) ? currentInboxItems.map(c => ({ ...c, collection: 'inbox' })) : []),
            ...[...(currentItemsByCollection instanceof Map ? currentItemsByCollection.entries() : [])].flatMap(([col, items]) =>
                (Array.isArray(items) ? items.map(c => ({ ...c, collection: col })) : [])
            )
        ];

        const tagNameMap = new Map((currentTags || []).map(t => [t.id, t.name]));
        const enrichedCards = allCards.map(c => {
            let resolvedTags = Array.isArray(c.tags) ? [...c.tags] : [];
            if (resolvedTags.length === 0 && Array.isArray(c.tagIds)) {
                resolvedTags = c.tagIds.map(id => tagNameMap.get(id)).filter(Boolean);
            }
            return { ...c, tags: resolvedTags };
        });

        const { buildClientGraphData } = await import('../knowledge-graph-data.mjs');
        const { KnowledgeGraphViewer, getCategoryColor } = await import('../knowledge-graph-engine.mjs');

        const categoryMap = {
            inbox: '收件匣',
            todos: '待辦事項',
            learning: '學習筆記',
            ideas: '點子庫',
            bookmarks: '收藏貼文'
        };
        (currentCategories || []).forEach(c => {
            if (c.id && c.name) categoryMap[c.id] = c.name;
        });

        let customEntities = [];
        try {
            const cached = localStorage.getItem('my_ai_brain_dynamic_entities');
            if (cached) customEntities = JSON.parse(cached);
        } catch (e) {}

        const graphData = buildClientGraphData({
            cards: enrichedCards,
            customEntities,
            autoExtractEntities: true,
            minWeight: 3,
            maxEdgesPerNode: 5
        });
        const canvas = document.getElementById('knowledge-graph-canvas');

        if (graphViewer) graphViewer.stop();

        graphViewer = new KnowledgeGraphViewer({
            canvas,
            graphData,
            categoryMap,
            onNodeSelect: (node, neighbors) => renderGraphDrawer(node, neighbors),
            onCanvasClick: () => closeGraphDrawer()
        });

        graphViewer.start();
        renderGraphGroupChips(graphData, categoryMap, getCategoryColor);

        const alignSemanticsBtn = document.getElementById('graph-align-semantics-btn');
        const alignSemanticsText = document.getElementById('graph-align-semantics-text');
        if (alignSemanticsBtn) {
            alignSemanticsBtn.onclick = async () => {
                const apiKey = document.getElementById('api-key-input')?.value || localStorage.getItem('geminiApiKey');
                if (!apiKey) {
                    alert('請先在「系統設定」中填入 Google Gemini API Key，即可啟用 AI 語意對齊。');
                    return;
                }

                alignSemanticsBtn.disabled = true;
                const prevText = alignSemanticsText ? alignSemanticsText.textContent : '語意對齊';
                if (alignSemanticsText) alignSemanticsText.textContent = '對齊中...';

                try {
                    const targetModel = localStorage.getItem('geminiModel') || 'gemini-2.5-flash';
                    const cardSamples = enrichedCards.slice(0, 35).map(c => {
                        const title = c.text?.replace(/https?:\/\/[^\s]+/g, '').trim() || '';
                        const tldr = c.researchSummary || c.tldr || '';
                        const tags = (c.tags || []).join(',');
                        return `[${c.collection || 'inbox'}] ${title} ${tldr ? 'TLDR:' + tldr : ''} Tags:${tags}`;
                    }).join('\n');

                    const prompt = `你是一個專業知識圖譜架構師。請分析以下卡片，提煉出 10 到 30 個貫穿多張卡片的核心概念或技術實體名詞（例如 FastMCP, CLABSI, Prompt Engineering, Rust 等），將同義詞或中英文歸納為標準繁體中文或業界通用英文。請只回傳 JSON 字串陣列，例如 ["實體A", "實體B"]，不要任何 Markdown 或額外文字：\n${cardSamples}`;

                    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent?key=${apiKey}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
                    });

                    const data = await response.json();
                    if (data.error) throw new Error(data.error.message);
                    const rawResp = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '[]';
                    const cleanJson = rawResp.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/\s*```$/, '').trim();
                    const parsedEntities = JSON.parse(cleanJson);

                    if (Array.isArray(parsedEntities) && parsedEntities.length > 0) {
                        localStorage.setItem('my_ai_brain_dynamic_entities', JSON.stringify(parsedEntities));
                        localStorage.setItem('my_ai_brain_entities_updated_at', Date.now().toString());
                        openKnowledgeGraph({ fromHistory: true });
                        if (alignSemanticsText) alignSemanticsText.textContent = `已對齊 (${parsedEntities.length})`;
                    } else {
                        throw new Error('未取得有效實體');
                    }
                } catch (err) {
                    console.error('語意對齊失敗：', err);
                    alert(`語意對齊失敗：${err.message || '未知錯誤'}`);
                    if (alignSemanticsText) alignSemanticsText.textContent = prevText;
                } finally {
                    alignSemanticsBtn.disabled = false;
                    setTimeout(() => {
                        if (alignSemanticsText) alignSemanticsText.textContent = '語意對齊';
                    }, 3000);
                }
            };
        }

        const toggleLabelsBtn = document.getElementById('graph-toggle-labels-btn');
        const toggleLabelsText = document.getElementById('graph-toggle-labels-text');
        if (toggleLabelsBtn) {
            if (toggleLabelsText) toggleLabelsText.textContent = '標籤：焦點';
            toggleLabelsBtn.onclick = () => {
                const newMode = graphViewer.toggleLabelMode();
                if (toggleLabelsText) {
                    toggleLabelsText.textContent = newMode === 'all' ? '標籤：全部' : '標籤：焦點';
                }
            };
        }

        const searchInput = document.getElementById('graph-search-input');
        if (searchInput) {
            searchInput.value = '';
            searchInput.oninput = () => {
                const val = searchInput.value.trim().toLowerCase();
                if (!val) {
                    graphViewer.deselect();
                    closeGraphDrawer();
                    return;
                }
                const match = graphData.nodes.find(n =>
                    n.title.toLowerCase().includes(val) ||
                    n.entities.some(e => e.toLowerCase().includes(val)) ||
                    n.tags.some(t => t.toLowerCase().includes(val))
                );
                if (match) graphViewer.focusOnNode(match.id);
            };
        }

        const resetBtn = document.getElementById('graph-reset-view-btn');
        if (resetBtn) {
            resetBtn.onclick = () => {
                graphViewer.centerView();
                graphViewer.deselect();
                graphViewer.setFilterGroup(null);
                renderGraphGroupChips(graphData, categoryMap, getCategoryColor);
                closeGraphDrawer();
            };
        }

        const statsHint = document.getElementById('graph-stats-hint');
        if (statsHint) {
            statsHint.textContent = `共 ${graphData.nodes.length} 個節點、${graphData.edges.length} 條關聯線 | 支援滾輪/雙指縮放與拖曳`;
        }
    }

    function closeKnowledgeGraph({ fromHistory = false } = {}) {
        if (!fromHistory && history.state?.overlay === 'knowledge-graph') {
            history.back();
            return;
        }
        const modal = document.getElementById('knowledge-graph-modal');
        if (modal) modal.classList.add('hidden');
        keyLayers.pop('knowledge-graph');
        if (graphViewer) graphViewer.stop();
        closeGraphDrawer();
    }

    return {
        openKnowledgeGraph,
        closeKnowledgeGraph,
        closeGraphDrawer
    };
}
