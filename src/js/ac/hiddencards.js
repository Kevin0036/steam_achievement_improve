/**
 * 成就收藏册 · 隐藏卡片管理面板
 *
 * 复用印刷素材导出（export.js）的卡片筛选与列表视觉语言：
 *   · 按当前装订顺序与年份列出全部全成就卡片（含已隐藏项）；
 *   · 支持按名称 / AppID 搜索、按状态（全部 / 已隐藏）与年份芯片筛选；
 *   · 勾选即标记为隐藏，点击「保存」后写入本账号缓存并立即刷新卡册；
 *   · 隐藏只影响展示、统计、印刷导出与借阅快照，不会丢失任何完成日期与取景数据，
 *     随时可取消勾选恢复。
 */

import { ensureNodeStyles, getThemeOption } from './env.js';
import { formatCardDate } from './cardview.js';
import { orderForBook } from './export.js';
import { yearKeyOf } from './yearpages.js';
import { sortCards } from './model.js';
import * as store from './store.js';
import { STR } from './strings.js';

function el(doc, tag, className, attrs) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
        for (const [key, value] of Object.entries(attrs)) {
            if (value == null || value === false) continue;
            if (key === 'text') node.textContent = value;
            else if (key === 'style') node.style.cssText = value;
            else node.setAttribute(key, value === true ? '' : String(value));
        }
    }
    return node;
}

const pad3 = (n) => String(n).padStart(3, '0');

function readCurrentBookOrder(cards) {
    const bindingVal = String(getThemeOption('卡册装订方式', '顺序入册'));
    const binding = bindingVal === '最新优先' || bindingVal === 'newest' ? 'newest' : 'sequential';
    const yearPages = String(getThemeOption('年份特殊页', '关闭')) === '开启';
    const sorted = sortCards(Array.isArray(cards) ? cards.filter(Boolean) : [], 'completed');
    return orderForBook(sorted, { binding, yearPages });
}

/**
 * 打开隐藏卡片管理对话框。
 *
 * @param {Element} host  参考节点（卡册宿主或插件面板根节点）
 * @param {{ mount?: Element, cards?: Array, onClose?: Function, onSaved?: Function }} [options]
 * @returns {{ close: () => void, destroy: () => void } | null}
 */
export function openHiddenCardsDialog(host, { mount = null, cards = null, onClose = null, onSaved = null } = {}) {
    const slot = mount ?? host;
    if (!slot) return null;
    const doc = slot.ownerDocument ?? document;
    const win = doc.defaultView;
    ensureNodeStyles(host);

    const allCards = readCurrentBookOrder(Array.isArray(cards) ? cards : store.getAllCards());
    const totalCount = allCards.length;
    const draft = store.getHiddenAppids();

    let closed = false;
    let statusFilter = 'all'; // 'all' | 'hidden'
    let yearFilter = 'all'; // 'all' | yearKey

    const overlay = el(doc, 'div', mount ? 'ac-export ac-hidden ac-hidden--overlay' : 'ac-export ac-hidden', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'ac-hidden-title',
    });
    const backdrop = el(doc, 'div', 'ac-export__backdrop', { 'aria-hidden': 'true' });
    const panel = el(doc, 'div', 'ac-export__panel ac-hidden__panel');

    const header = el(doc, 'header', 'ac-export__head');
    const titles = el(doc, 'div', 'ac-export__titles');
    titles.append(
        el(doc, 'h2', 'ac-export__title', { id: 'ac-hidden-title', text: STR.hidden.title }),
        el(doc, 'p', 'ac-export__desc', { text: STR.hidden.desc }),
    );
    const closeX = el(doc, 'button', 'ac-export__x', {
        type: 'button',
        'aria-label': STR.hidden.close,
        text: '×',
    });
    header.append(titles, closeX);

    const picker = el(doc, 'div', 'ac-export__picker ac-hidden__picker');
    const pickerBar = el(doc, 'div', 'ac-export__pickbar');
    const search = el(doc, 'input', 'ac-export__search', {
        type: 'search',
        placeholder: STR.hidden.search,
        'aria-label': STR.hidden.search,
    });
    const hideFilteredBtn = el(doc, 'button', 'ac-export__mini', { type: 'button', text: STR.hidden.hideFiltered });
    const showFilteredBtn = el(doc, 'button', 'ac-export__mini', { type: 'button', text: STR.hidden.showFiltered });
    const restoreAllBtn = el(doc, 'button', 'ac-export__mini', { type: 'button', text: STR.hidden.restoreAll });
    pickerBar.append(search, hideFilteredBtn, showFilteredBtn, restoreAllBtn);

    // 状态筛选（全部 / 已隐藏）+ 年份筛选芯片
    const filtersRow = el(doc, 'div', 'ac-export__years ac-hidden__filters');
    const tabAll = el(doc, 'button', 'ac-export__year ac-hidden__tab', {
        type: 'button',
        'data-state': 'all',
        'aria-pressed': 'true',
        text: STR.hidden.filterAll(totalCount),
    });
    const tabHidden = el(doc, 'button', 'ac-export__year ac-hidden__tab', {
        type: 'button',
        'data-state': 'none',
        'aria-pressed': 'false',
        text: STR.hidden.filterHidden(draft.size),
    });
    filtersRow.append(tabAll, tabHidden);

    const yearKeys = [...new Set(allCards.map((card) => yearKeyOf(card)))];
    const yearChips = new Map();
    const yearRow = el(doc, 'div', 'ac-export__years');
    if (yearKeys.length > 1) {
        const allYearChip = el(doc, 'button', 'ac-export__year', {
            type: 'button',
            'data-state': 'all',
            'aria-pressed': 'true',
            text: STR.hidden.yearAll,
        });
        allYearChip.addEventListener('click', () => {
            yearFilter = 'all';
            syncFilters();
        });
        yearChips.set('all', allYearChip);
        yearRow.append(allYearChip);

        for (const key of yearKeys) {
            const chip = el(doc, 'button', 'ac-export__year', {
                type: 'button',
                'data-state': 'none',
                'aria-pressed': 'false',
                text: key === 'unknown' ? STR.hidden.yearUnknown : key,
            });
            chip.addEventListener('click', () => {
                yearFilter = yearFilter === key ? 'all' : key;
                syncFilters();
            });
            yearChips.set(key, chip);
            yearRow.append(chip);
        }
    }

    const pickList = el(doc, 'div', 'ac-export__picklist ac-hidden__list', {
        role: 'group',
        'aria-label': STR.hidden.title,
    });

    const rows = allCards.map((card, index) => {
        const row = el(doc, 'label', 'ac-export__pickrow ac-hidden__row');
        const box = el(doc, 'input', 'ac-export__check', { type: 'checkbox' });
        const tag = el(doc, 'span', 'ac-hidden__tag', { text: STR.hidden.rowTag });
        box.addEventListener('change', () => {
            if (box.checked) draft.add(card.appid);
            else draft.delete(card.appid);
            syncDraft();
        });

        const thumb = el(doc, 'img', 'ac-export__thumb', { alt: '', loading: 'lazy', decoding: 'async' });
        const capsule = card.art?.capsule?.[0] ?? card.art?.header?.[0] ?? null;
        if (capsule) {
            thumb.src = capsule;
            thumb.addEventListener(
                'error',
                () => {
                    thumb.style.visibility = 'hidden';
                },
                { once: true },
            );
        } else {
            thumb.style.visibility = 'hidden';
        }

        const yearKey = yearKeyOf(card);
        row.append(
            box,
            thumb,
            el(doc, 'span', 'ac-export__serial', { text: `No.${pad3(index + 1)}` }),
            el(doc, 'span', 'ac-export__name', { text: card.name ?? String(card.appid) }),
            tag,
            el(doc, 'span', 'ac-export__date', { text: formatCardDate(card.completedAt) ?? '' }),
        );
        pickList.append(row);
        return {
            card,
            row,
            box,
            tag,
            yearKey,
            haystack: `${String(card.name ?? '').toLowerCase()} ${card.appid}`,
        };
    });

    const pickEmpty = el(doc, 'p', 'ac-export__pickempty', {
        text: totalCount === 0 ? STR.hidden.emptyAlbum : STR.hidden.empty,
    });
    pickEmpty.hidden = totalCount > 0;
    pickList.append(pickEmpty);

    const pickFoot = el(doc, 'div', 'ac-export__pickfoot ac-hidden__foot');
    const summary = el(doc, 'span', 'ac-export__picksum');
    const actions = el(doc, 'div', 'ac-hidden__actions');
    const cancelBtn = el(doc, 'button', 'ac-export__btn', { type: 'button', text: STR.hidden.cancel });
    const saveBtn = el(doc, 'button', 'ac-export__btn ac-export__btn--primary', { type: 'button', text: STR.hidden.save });
    actions.append(cancelBtn, saveBtn);
    pickFoot.append(summary, actions);

    picker.append(
        pickerBar,
        filtersRow,
        ...(yearKeys.length > 1 ? [yearRow] : []),
        pickList,
        pickFoot,
    );
    panel.append(header, picker);
    overlay.append(backdrop, panel);
    slot.append(overlay);

    function visibleRows() {
        return rows.filter(({ row }) => !row.hidden);
    }

    function applyRowVisibility() {
        const query = search.value.trim().toLowerCase();
        let shown = 0;
        for (const item of rows) {
            const matchQuery = !query || item.haystack.includes(query);
            const matchStatus = statusFilter === 'all' || draft.has(item.card.appid);
            const matchYear = yearFilter === 'all' || item.yearKey === yearFilter;
            const hit = matchQuery && matchStatus && matchYear;
            item.row.hidden = !hit;
            if (hit) shown += 1;
        }
        if (totalCount === 0) {
            pickEmpty.textContent = STR.hidden.emptyAlbum;
            pickEmpty.hidden = false;
        } else if (shown === 0) {
            pickEmpty.textContent = statusFilter === 'hidden' && !query && yearFilter === 'all'
                ? STR.hidden.emptyHidden
                : STR.hidden.empty;
            pickEmpty.hidden = false;
        } else {
            pickEmpty.hidden = true;
        }
        const vis = visibleRows();
        hideFilteredBtn.disabled = vis.length === 0;
        showFilteredBtn.disabled = vis.length === 0;
    }

    function syncFilters() {
        tabAll.dataset.state = statusFilter === 'all' ? 'all' : 'none';
        tabAll.setAttribute('aria-pressed', String(statusFilter === 'all'));
        tabHidden.dataset.state = statusFilter === 'hidden' ? 'all' : 'none';
        tabHidden.setAttribute('aria-pressed', String(statusFilter === 'hidden'));
        for (const [key, chip] of yearChips) {
            const active = yearFilter === key;
            chip.dataset.state = active ? 'all' : 'none';
            chip.setAttribute('aria-pressed', String(active));
        }
        applyRowVisibility();
    }

    function syncDraft() {
        let hiddenInList = 0;
        for (const item of rows) {
            const isHidden = draft.has(item.card.appid);
            item.box.checked = isHidden;
            item.row.classList.toggle('is-hidden', isHidden);
            item.tag.hidden = !isHidden;
            if (isHidden) hiddenInList += 1;
        }
        tabHidden.textContent = STR.hidden.filterHidden(hiddenInList);
        summary.textContent = STR.hidden.count(hiddenInList, totalCount);
        restoreAllBtn.disabled = draft.size === 0;
        applyRowVisibility();
    }

    tabAll.addEventListener('click', () => {
        statusFilter = 'all';
        syncFilters();
    });
    tabHidden.addEventListener('click', () => {
        statusFilter = 'hidden';
        syncFilters();
    });
    search.addEventListener('input', applyRowVisibility);
    hideFilteredBtn.addEventListener('click', () => {
        for (const item of visibleRows()) draft.add(item.card.appid);
        syncDraft();
    });
    showFilteredBtn.addEventListener('click', () => {
        for (const item of visibleRows()) draft.delete(item.card.appid);
        syncDraft();
    });
    restoreAllBtn.addEventListener('click', () => {
        draft.clear();
        syncDraft();
    });

    function close() {
        if (closed) return;
        closed = true;
        win?.removeEventListener('keydown', onKeyDown, true);
        overlay.remove();
        onClose?.();
    }

    function save() {
        const saved = store.setHiddenAppids(draft);
        onSaved?.(saved);
        close();
    }

    function onKeyDown(event) {
        if (event.defaultPrevented || event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
    }

    saveBtn.addEventListener('click', save);
    cancelBtn.addEventListener('click', close);
    closeX.addEventListener('click', close);
    backdrop.addEventListener('click', close);
    overlay.addEventListener('click', (event) => {
        if (event.target === overlay) close();
    });
    overlay.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });
    win?.addEventListener('keydown', onKeyDown, true);

    syncDraft();
    syncFilters();
    search.focus?.({ preventScroll: true });

    return { close, destroy: close };
}
