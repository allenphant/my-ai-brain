/**
 * Focus View Controller
 * 負責大型分類的全寬聚焦視圖、多維篩選（狀態／網域／關鍵字）與批次整理（搬移／加 Tag／刪除）
 */

import { getCardResearchStatus } from '../../card-hygiene.mjs';
import { getCardDisplayName } from '../../timeline-browser.mjs';
import { filterFocusCards, summarizeFocusStats, getDomainLabel } from '../focus-view.mjs';

export function createFocusController(deps) {
    const {
        getState,
        escapeHtml,
        getLinkPreviewData,
        getTagNameMap,
        isInteractiveCardTarget,
        findCardInCurrentState,
        openEditor,
        getCollectionName,
        showToast,
        LocalDb,
        refreshLocalCollection,
        moveCardWithSubcollections,
        buildCardMoveData,
        updateFirestoreCard,
        deleteFirestoreCard
    } = deps;

    let activeFocusCategoryId = null;
    let focusStatusFilter = 'all';
    let focusDomainFilter = 'all';
    let focusSearchQuery = '';
    let focusBatchMode = false;
    const focusSelectedCardIds = new Set();

    function getActiveCategoryId() {
        return activeFocusCategoryId;
    }

    function openCategoryFocusView(catId) {
        if (!catId) return;
        activeFocusCategoryId = catId;
        focusStatusFilter = 'all';
        focusDomainFilter = 'all';
        focusSearchQuery = '';
        focusBatchMode = false;
        focusSelectedCardIds.clear();

        const searchInput = document.getElementById('focus-search-input');
        if (searchInput) searchInput.value = '';

        document.getElementById('category-focus-section')?.classList.remove('hidden');
        document.getElementById('main-grid-container')?.classList.add('hidden');
        setupFocusViewEvents();
        renderCategoryFocusView();
        document.getElementById('category-focus-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function closeCategoryFocusView() {
        activeFocusCategoryId = null;
        focusBatchMode = false;
        focusSelectedCardIds.clear();
        document.getElementById('category-focus-section')?.classList.add('hidden');
        document.getElementById('main-grid-container')?.classList.remove('hidden');
    }

    function getFocusFilteredItems() {
        if (!activeFocusCategoryId) return [];
        const { currentInboxItems, currentItemsByCollection } = getState();
        const rawItems = activeFocusCategoryId === 'inbox'
            ? currentInboxItems
            : (currentItemsByCollection.get(activeFocusCategoryId) || []);
        return filterFocusCards(rawItems, {
            status: focusStatusFilter,
            domain: focusDomainFilter,
            query: focusSearchQuery
        });
    }

    function updateFocusBatchActionButtons() {
        const countEl = document.getElementById('focus-selected-count');
        const moveSelect = document.getElementById('focus-batch-move-select');
        const moveBtn = document.getElementById('focus-batch-move-btn');
        const tagSelect = document.getElementById('focus-batch-tag-select');
        const tagBtn = document.getElementById('focus-batch-tag-btn');
        const delBtn = document.getElementById('focus-batch-delete-btn');
        const selectedCount = focusSelectedCardIds.size;

        if (countEl) countEl.textContent = String(selectedCount);
        if (moveBtn) moveBtn.disabled = selectedCount === 0 || !moveSelect?.value;
        if (tagBtn) tagBtn.disabled = selectedCount === 0 || !tagSelect?.value;
        if (delBtn) delBtn.disabled = selectedCount === 0;
    }

    function renderCategoryFocusView() {
        if (!activeFocusCategoryId) return;
        const { currentInboxItems, currentItemsByCollection, currentCategories, currentTags } = getState();
        const cat = currentCategories.find(c => c.id === activeFocusCategoryId);
        const titleEl = document.getElementById('focus-view-title');
        const countEl = document.getElementById('focus-view-count');
        const statusContainer = document.getElementById('focus-status-filters');
        const domainContainer = document.getElementById('focus-domain-filters');
        const gridEl = document.getElementById('focus-view-grid');
        const emptyEl = document.getElementById('focus-view-empty');
        const batchBar = document.getElementById('focus-batch-bar');
        const batchLabel = document.getElementById('focus-batch-toggle-label');
        if (!gridEl) return;

        const rawItems = activeFocusCategoryId === 'inbox'
            ? currentInboxItems
            : (currentItemsByCollection.get(activeFocusCategoryId) || []);
        const stats = summarizeFocusStats(rawItems);
        const filtered = getFocusFilteredItems();

        if (titleEl) titleEl.textContent = cat ? cat.name : (activeFocusCategoryId === 'inbox' ? '收件匣' : activeFocusCategoryId);
        if (countEl) countEl.textContent = `${filtered.length} / ${stats.total}`;
        if (batchBar) batchBar.classList.toggle('hidden', !focusBatchMode);
        if (batchLabel) batchLabel.textContent = focusBatchMode ? '結束多選' : '多選整理';

        if (statusContainer) {
            const statusDefs = [
                { key: 'all', label: `全部 (${stats.total})` },
                { key: 'real', label: `有實質筆記 (${stats.real})` },
                { key: 'stub', label: `正文受防護 (${stats.stub})` },
                { key: 'none', label: `尚未研讀 (${stats.none})` },
                { key: 'untagged', label: `無 Tag (${stats.untagged})` }
            ];
            statusContainer.innerHTML = statusDefs.map(def => {
                const active = focusStatusFilter === def.key;
                const cls = active
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100';
                return `<button type="button" class="focus-status-pill px-2.5 py-1 rounded-full border text-xs font-semibold transition-colors ${cls}" data-status="${def.key}">${def.label}</button>`;
            }).join('');
            statusContainer.querySelectorAll('.focus-status-pill').forEach(btn => {
                btn.addEventListener('click', () => {
                    focusStatusFilter = btn.getAttribute('data-status') || 'all';
                    renderCategoryFocusView();
                });
            });
        }

        if (domainContainer) {
            const domainKeys = ['all', ...Object.keys(stats.domains).sort((a, b) => stats.domains[b] - stats.domains[a])];
            domainContainer.innerHTML = domainKeys.map(dom => {
                const active = focusDomainFilter === dom;
                const cls = active
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50';
                const countSuffix = dom === 'all' ? '' : ` (${stats.domains[dom]})`;
                return `<button type="button" class="focus-domain-pill px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${cls}" data-domain="${dom}">${escapeHtml(getDomainLabel(dom))}${countSuffix}</button>`;
            }).join('');
            domainContainer.querySelectorAll('.focus-domain-pill').forEach(btn => {
                btn.addEventListener('click', () => {
                    focusDomainFilter = btn.getAttribute('data-domain') || 'all';
                    renderCategoryFocusView();
                });
            });
        }

        const moveSelect = document.getElementById('focus-batch-move-select');
        if (moveSelect) {
            const prevVal = moveSelect.value;
            const options = [
                '<option value="">搬移至分類...</option>',
                ...(activeFocusCategoryId !== 'inbox' ? ['<option value="inbox">收件匣</option>'] : []),
                ...currentCategories
                    .filter(c => c.id !== activeFocusCategoryId)
                    .map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
            ];
            moveSelect.innerHTML = options.join('');
            if (prevVal) moveSelect.value = prevVal;
        }
        const tagSelect = document.getElementById('focus-batch-tag-select');
        if (tagSelect) {
            const prevTagVal = tagSelect.value;
            tagSelect.innerHTML = [
                '<option value="">加上 Tag...</option>',
                ...currentTags.map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`)
            ].join('');
            if (prevTagVal) tagSelect.value = prevTagVal;
        }

        if (filtered.length === 0) {
            gridEl.innerHTML = '';
            emptyEl?.classList.remove('hidden');
            updateFocusBatchActionButtons();
            return;
        }
        emptyEl?.classList.add('hidden');
        const visibleCards = filtered.slice(0, 120);
        const tagNameMap = getTagNameMap();

        gridEl.innerHTML = visibleCards.map(item => {
            const displayName = escapeHtml(getCardDisplayName(item));
            const { previewHTML, textWithoutUrl } = getLinkPreviewData(item.text);
            const status = getCardResearchStatus(item);
            const hasManualNote = Boolean(String(item.noteSearchText || '').trim());
            const statusBadge = status === 'stub'
                ? '<span class="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold">正文受防護</span>'
                : (status === 'real' || hasManualNote)
                    ? '<span class="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">已有筆記</span>'
                    : '<span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 text-[10px] font-semibold">尚未研讀</span>';
            const tagHtml = (Array.isArray(item.tagIds) ? item.tagIds : [])
                .map(id => tagNameMap.get(String(id)))
                .filter(Boolean)
                .slice(0, 4)
                .map(name => `<span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold">${escapeHtml(name)}</span>`)
                .join('');
            const isSelected = focusSelectedCardIds.has(item.id);
            return `
                <article class="focus-card-item rounded-xl border ${isSelected ? 'border-indigo-400 bg-indigo-50/30 ring-1 ring-indigo-300' : 'border-slate-200 bg-white hover:border-indigo-300'} p-3.5 transition-all cursor-pointer flex flex-col justify-between gap-2" data-card-id="${escapeHtml(item.id)}">
                    <div class="flex flex-col gap-1.5 min-w-0">
                        <div class="flex items-center justify-between gap-2">
                            <div class="flex items-center gap-2 min-w-0">
                                ${focusBatchMode ? `<input type="checkbox" class="focus-card-checkbox w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 shrink-0" data-card-id="${escapeHtml(item.id)}" ${isSelected ? 'checked' : ''}>` : ''}
                                ${statusBadge}
                            </div>
                            <span class="text-[10px] font-mono text-slate-400 shrink-0">${escapeHtml(item.id.slice(0, 8))}</span>
                        </div>
                        <h4 class="text-sm font-bold text-slate-800 leading-snug line-clamp-2 break-words">${displayName}</h4>
                        ${textWithoutUrl && textWithoutUrl.trim() !== displayName ? `<p class="text-xs text-slate-500 line-clamp-2 break-words">${escapeHtml(textWithoutUrl.trim())}</p>` : ''}
                        ${previewHTML}
                        ${tagHtml ? `<div class="flex flex-wrap gap-1 pt-0.5">${tagHtml}</div>` : ''}
                    </div>
                </article>
            `;
        }).join('');

        gridEl.querySelectorAll('.focus-card-item').forEach(el => {
            el.addEventListener('click', (e) => {
                if (isInteractiveCardTarget(e.target) && !e.target.classList.contains('focus-card-checkbox')) return;
                const cardId = el.getAttribute('data-card-id');
                if (focusBatchMode) {
                    if (focusSelectedCardIds.has(cardId)) focusSelectedCardIds.delete(cardId);
                    else focusSelectedCardIds.add(cardId);
                    renderCategoryFocusView();
                    return;
                }
                const item = findCardInCurrentState(cardId, activeFocusCategoryId);
                if (item) openEditor(item.id, item.text, activeFocusCategoryId);
            });
        });

        const selectAllCb = document.getElementById('focus-select-all-checkbox');
        if (selectAllCb) {
            selectAllCb.checked = visibleCards.length > 0 && visibleCards.every(c => focusSelectedCardIds.has(c.id));
        }
        updateFocusBatchActionButtons();
    }

    function setupFocusViewEvents() {
        const section = document.getElementById('category-focus-section');
        if (!section || section.dataset.bound === 'true') return;
        section.dataset.bound = 'true';

        document.getElementById('focus-view-exit-btn')?.addEventListener('click', closeCategoryFocusView);
        document.getElementById('focus-batch-toggle-btn')?.addEventListener('click', () => {
            focusBatchMode = !focusBatchMode;
            if (!focusBatchMode) focusSelectedCardIds.clear();
            renderCategoryFocusView();
        });
        document.getElementById('focus-search-input')?.addEventListener('input', (e) => {
            focusSearchQuery = e.target.value || '';
            renderCategoryFocusView();
        });
        document.getElementById('focus-select-all-checkbox')?.addEventListener('change', (e) => {
            const visibleCards = getFocusFilteredItems().slice(0, 120);
            if (e.target.checked) visibleCards.forEach(c => focusSelectedCardIds.add(c.id));
            else visibleCards.forEach(c => focusSelectedCardIds.delete(c.id));
            renderCategoryFocusView();
        });
        document.getElementById('focus-batch-move-select')?.addEventListener('change', updateFocusBatchActionButtons);
        document.getElementById('focus-batch-tag-select')?.addEventListener('change', updateFocusBatchActionButtons);

        document.getElementById('focus-batch-move-btn')?.addEventListener('click', async () => {
            const targetCol = document.getElementById('focus-batch-move-select')?.value;
            const ids = [...focusSelectedCardIds];
            if (!targetCol || ids.length === 0 || !activeFocusCategoryId) return;
            const sourceCol = activeFocusCategoryId;
            const { currentUser, db } = getState();
            const btn = document.getElementById('focus-batch-move-btn');
            btn.disabled = true;
            try {
                for (const id of ids) {
                    const item = findCardInCurrentState(id, sourceCol);
                    if (!item) continue;
                    if (!currentUser || !db) {
                        await LocalDb.moveCard(sourceCol, targetCol, id);
                    } else {
                        await moveCardWithSubcollections(currentUser.uid, sourceCol, targetCol, id, buildCardMoveData(item));
                    }
                }
                if (!currentUser || !db) {
                    await refreshLocalCollection(sourceCol);
                    await refreshLocalCollection(targetCol);
                }
                focusSelectedCardIds.clear();
                showToast(`已批次搬移 ${ids.length} 張卡片至「${getCollectionName(targetCol)}」`, 'fas fa-folder-open');
                renderCategoryFocusView();
            } catch (err) {
                console.error('批次搬移失敗：', err);
                showToast(`批次搬移失敗：${err.message}`, 'fas fa-exclamation-triangle');
            } finally {
                updateFocusBatchActionButtons();
            }
        });

        document.getElementById('focus-batch-tag-btn')?.addEventListener('click', async () => {
            const tagId = document.getElementById('focus-batch-tag-select')?.value;
            const ids = [...focusSelectedCardIds];
            if (!tagId || ids.length === 0 || !activeFocusCategoryId) return;
            const sourceCol = activeFocusCategoryId;
            const { currentUser, db } = getState();
            const btn = document.getElementById('focus-batch-tag-btn');
            btn.disabled = true;
            try {
                for (const id of ids) {
                    const item = findCardInCurrentState(id, sourceCol);
                    if (!item) continue;
                    const nextTagIds = [...new Set([...(Array.isArray(item.tagIds) ? item.tagIds : []), tagId])];
                    if (!currentUser || !db) {
                        await LocalDb.updateCard(sourceCol, id, { tagIds: nextTagIds });
                    } else {
                        await updateFirestoreCard(sourceCol, id, { tagIds: nextTagIds });
                    }
                }
                if (!currentUser || !db) await refreshLocalCollection(sourceCol);
                focusSelectedCardIds.clear();
                showToast(`已為 ${ids.length} 張卡片加上 Tag`, 'fas fa-tags');
                renderCategoryFocusView();
            } catch (err) {
                console.error('批次加 Tag 失敗：', err);
                showToast(`批次加 Tag 失敗：${err.message}`, 'fas fa-exclamation-triangle');
            } finally {
                updateFocusBatchActionButtons();
            }
        });

        document.getElementById('focus-batch-delete-btn')?.addEventListener('click', async () => {
            const ids = [...focusSelectedCardIds];
            if (ids.length === 0 || !activeFocusCategoryId) return;
            if (!confirm(`確定要刪除已選取的 ${ids.length} 張卡片嗎？此操作無法還原。`)) return;
            const sourceCol = activeFocusCategoryId;
            const { currentUser, db } = getState();
            const btn = document.getElementById('focus-batch-delete-btn');
            btn.disabled = true;
            try {
                for (const id of ids) {
                    if (!currentUser || !db) {
                        await LocalDb.deleteCard(sourceCol, id);
                        await LocalDb.deleteNote(id);
                    } else {
                        await deleteFirestoreCard(sourceCol, id);
                    }
                }
                if (!currentUser || !db) await refreshLocalCollection(sourceCol);
                focusSelectedCardIds.clear();
                showToast(`已批次刪除 ${ids.length} 張卡片`, 'fas fa-trash-alt');
                renderCategoryFocusView();
            } catch (err) {
                console.error('批次刪除失敗：', err);
                showToast(`批次刪除失敗：${err.message}`, 'fas fa-exclamation-triangle');
            } finally {
                updateFocusBatchActionButtons();
            }
        });
    }

    return {
        getActiveCategoryId,
        openCategoryFocusView,
        closeCategoryFocusView,
        renderCategoryFocusView
    };
}
