/**
 * 成就收藏册 · 新手引导与更新提示
 *
 * 引导（.ac-guide）：不讲按钮，带着人把册子从封面玩到封底。顶部一条细栏放六枚印章，
 * 一只示范指针在真书上演一遍手势；照着做到了就盖一枚章，自动到下一步。
 * 书始终可以直接操作，没有遮罩挡着；不想动手就点「下一步」，引导替他翻。
 * 剩下的功能收在最后一张小抄里，用到再看。
 *
 * 更新提示（showWhatsNew）：只给升级上来的老用户，大版本弹一次，配的是他自己那本册子的封面和封底。
 *
 * 看过就记进 localStorage，之后可以在设置里重新打开引导。
 * 纯 DOM，不依赖 React，预览页和 Steam 里的卡包用的是同一份代码。
 */

import STR from './strings.js';
import { createCoverArt } from './bookcover.js';

const KEY = 'ac:v1:onboarding';
/**
 * 引导的版本，记在 KEY 里。
 *   1：1.2.1 及以前的文字引导　2：1.2.2 的聚光灯引导　3：1.3.0 跟着做的引导 + 更新提示
 * 没有记录的是新用户，走引导；记录比现在小的是老用户，只看一次更新提示。
 */
const GUIDE_VERSION = 3;

/** 每隔多久看一次做到了没有。目标会动（翻页、窗口缩放、册子重建），定时量比挂一圈监听简单 */
const TICK_MS = 140;
/** 盖完章停一下，让人看清结果再走 */
const DONE_HOLD_MS = 850;

function el(doc, tag, className, { text = null, attrs = null } = {}) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    for (const [name, value] of Object.entries(attrs ?? {})) {
        if (value != null) node.setAttribute(name, String(value));
    }
    return node;
}

/** 这次进来该看什么：guide（新用户）/ news（升级上来的）/ null（看过了） */
export function pendingIntro() {
    try {
        const seen = Number(localStorage.getItem(KEY));
        if (seen >= GUIDE_VERSION) return null;
        return seen >= 1 ? 'news' : 'guide';
    } catch {
        return 'guide';
    }
}

export function markIntroSeen() {
    try {
        localStorage.setItem(KEY, String(GUIDE_VERSION));
    } catch {
        /* 无痕 / 权限受限时只影响下次是否再提示，不影响卡册本身 */
    }
}

/* ── 小图标 ─────────────────────────────────────────────────────────────── */

const ICONS = {
    open: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM8 4v16M12 9h4',
    turn: 'M12 6v14M12 6c-2-1.6-5-2-8-1.6v13.6c3-.4 6 0 8 2 2-2 5-2.4 8-2V4.4c-3-.4-6 0-8 1.6',
    pull: 'M4 8h9v12H4zM10 5.5l8.5-1.7 2 11.3-4.5.9M7 12h3',
    frame: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M8 15l3-4 2 2.5 1.5-1.5L17 15',
    ribbon: 'M7 3h10v17l-5-4-5 4z',
    close: 'M6 4h12v16H6zM15 4v16M9 9h3M9 12h3',
    pointer: 'M5 2.5l14.5 10.6-6.7 1.1 3.9 7-2.7 1.5-3.9-7.1L5 20z',
};
function icon(doc, name) {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
}

/* ── 引导的六步 ─────────────────────────────────────────────────────────── */

/** 这一对开页最靠前的那张卡的卡槽。照卡槽不照卡：卡片跟着鼠标倾斜 */
function cardSlot(scope) {
    for (const card of scope.querySelectorAll('.ac-leaf[data-visible] .ac-card')) {
        const slot = card.closest('.ac-slot');
        if (card.tabIndex === 0 && slot && !slot.hasAttribute('data-incoming')) return slot;
    }
    return null;
}

/** 书的某半边，side：1 右、-1 左 */
function halfPage(scope, side) {
    const rect = scope.querySelector('.ac-book__pages')?.getBoundingClientRect();
    if (!rect) return null;
    const middle = rect.left + rect.width / 2;
    return { left: side > 0 ? middle : rect.left, right: side > 0 ? rect.right : middle, top: rect.top, bottom: rect.bottom };
}
/** 往后翻要点哪半边：左开本是右页，右开本是左页 */
const nextSide = (scope) => (scope.querySelector('.ac-book')?.dataset.binding === 'sequential' ? 1 : -1);
const atEnd = (book) => book.page >= book.pageCount;

/** 书签大半截夹在书页里，只看露在书外的那一段 */
function ribbonTail(scope) {
    const ribbon = scope.querySelector('.ac-book__ribbon')?.getBoundingClientRect();
    const book = scope.querySelector('.ac-book')?.getBoundingClientRect();
    return ribbon && book ? { left: ribbon.left, top: book.bottom, right: ribbon.right, bottom: ribbon.bottom } : null;
}

/**
 * enter：进入这一步时把书摆好；target：示范指针演在哪；gesture：演什么手势；
 * done：做到了没有；help：点「下一步」时替他做一遍（没有就直接过）。
 */
const STEPS = [
    {
        key: 'open',
        enter: (_scope, book) => { if (book.closedFace !== 'front') book.showCover('front'); },
        target: (scope) => scope.querySelector('.ac-shut__outer')?.getBoundingClientRect(),
        gesture: 'click',
        done: (_scope, book) => !book.isClosed,
        help: (_scope, book) => book.openCover(),
    },
    {
        key: 'turn',
        enter: (_scope, book) => { if (book.isClosed) book.openCover(); },
        target: (scope) => halfPage(scope, nextSide(scope)),
        gesture: 'scroll',
        done: (scope, book, start) => !book.isClosed && book.page !== start.page && !scope.querySelector('.ac-riffle'),
        help: (_scope, book) => book.turn(1),
    },
    {
        key: 'pull',
        // 停在扉页、年份页这类没有卡的跨页时，先摊开到最近的一页卡
        enter: (scope, book) => { if (!cardSlot(scope)) book.showNearestCards(); },
        target: (scope) => cardSlot(scope)?.getBoundingClientRect(),
        gesture: 'drag',
        // 抽出来只算一半，放回去才盖章；点了「重新入册」就等它播完
        then: (scope) => Boolean(scope.querySelector('.ac-inspect')),
        done: (scope, _book, start) => start.then && !scope.querySelector('.ac-inspect, .ac-book[data-intro]'),
        help: (scope) => scope.querySelector('.ac-inspect__close')?.click(),
    },
    {
        key: 'frame',
        enter: (scope, book) => { if (!cardSlot(scope)) book.showNearestCards(); },
        target: (scope) => cardSlot(scope)?.getBoundingClientRect(),
        gesture: 'hold',
        // 打开取景编辑器算一半，关掉回到书上才盖章
        then: (scope) => Boolean(scope.querySelector('.ac-coveredit')),
        done: (scope, _book, start) => start.then && !scope.querySelector('.ac-coveredit'),
    },
    {
        key: 'ribbon',
        target: ribbonTail,
        gesture: 'tug',
        done: (scope, book, start) => book.page !== start.page && !scope.querySelector('.ac-riffle'),
        help: (_scope, book) => book.riffleToEnd(),
    },
    {
        key: 'close',
        // 拉完书签正好在书的一头；要是翻走了，直接摆到最后一页
        enter: (_scope, book) => { if (!atEnd(book) && book.page !== 0) book.goTo(Number.MAX_SAFE_INTEGER); },
        target: (scope, book) => halfPage(scope, atEnd(book) ? nextSide(scope) : -nextSide(scope)),
        gesture: 'scroll',
        text: (copy, book) => (atEnd(book) ? copy.back : copy.front),
        done: (_scope, book) => book.isClosed,
        help: (_scope, book) => book.closeCover(atEnd(book) ? 'back' : 'front'),
    },
];

/* ── 示范指针 ───────────────────────────────────────────────────────────── */

/** 在 target 上循环演一个手势。读者自己动手时让开，停下来一会儿再接着演 */
function createGhost(doc, root, reduceMotion) {
    const node = el(doc, 'div', 'ac-guide__ghost', { attrs: { 'aria-hidden': 'true' } });
    const wheel = el(doc, 'div', 'ac-guide__wheel');
    wheel.append(el(doc, 'i'), el(doc, 'b')); // 滚轮和右键
    const card = el(doc, 'div', 'ac-guide__card');
    const press = el(doc, 'i', 'ac-guide__press');
    const pointer = icon(doc, 'pointer');
    node.append(card, press, pointer, wheel);
    root.append(node);
    let anims = [];
    let shown = '';

    const run = (part, frames, duration) => anims.push(part.animate(frames, { duration, iterations: Infinity, easing: 'ease-in-out' }));
    function stop() {
        for (const anim of anims) anim.cancel();
        anims = [];
    }
    /** to：往哪边拖，1 右、-1 左 */
    function show(gesture, x, y, size, to = 1) {
        node.style.left = `${x}px`;
        node.style.top = `${y}px`;
        const sign = `${gesture}|${Math.round(size)}|${to}`;
        if (shown === sign) return;
        shown = sign;
        stop();
        node.dataset.gesture = gesture;
        node.style.setProperty('--size', `${size}px`);
        node.style.setProperty('--grip', to > 0 ? '-0.56' : '-0.44');
        if (reduceMotion || !node.animate) return;
        if (gesture === 'click') {
            run(node, [{ opacity: 0, transform: 'translate(46px, 40px)' }, { opacity: 1, offset: 0.2 }, { opacity: 1, transform: 'none', offset: 0.42 }, { opacity: 1, transform: 'none', offset: 0.8 }, { opacity: 0, transform: 'none' }], 2400);
            run(press, [{ opacity: 0, scale: 0.3, offset: 0 }, { opacity: 0, scale: 0.3, offset: 0.46 }, { opacity: 0.9, scale: 0.5, offset: 0.5 }, { opacity: 0, scale: 1.6, offset: 0.74 }, { opacity: 0, scale: 1.6 }], 2400);
        } else if (gesture === 'scroll') {
            run(node, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], 2200);
            run(wheel.firstChild, [{ opacity: 0, translate: '0 -5px' }, { opacity: 1, offset: 0.25 }, { opacity: 0, translate: '0 9px', offset: 0.5 }, { opacity: 0, translate: '0 -5px', offset: 0.51 }, { opacity: 1, offset: 0.7 }, { opacity: 0, translate: '0 9px' }], 2200);
        } else if (gesture === 'hold') {
            // 右键亮着就是按住；一圈光收拢到位，编辑器就该开了
            run(node, [{ opacity: 0 }, { opacity: 1, offset: 0.14 }, { opacity: 1, offset: 0.84 }, { opacity: 0 }], 2800);
            run(wheel.lastChild, [{ opacity: 0 }, { opacity: 0, offset: 0.2 }, { opacity: 1, offset: 0.26 }, { opacity: 1, offset: 0.76 }, { opacity: 0, offset: 0.82 }, { opacity: 0 }], 2800);
            run(press, [{ opacity: 0, scale: 1.7 }, { opacity: 0, scale: 1.7, offset: 0.24 }, { opacity: 0.9, scale: 1, offset: 0.66 }, { opacity: 0.9, scale: 1, offset: 0.76 }, { opacity: 0, scale: 1.1, offset: 0.84 }, { opacity: 0, scale: 1.1 }], 2800);
        } else {
            // 按下 → 拖走 → 松手：drag 朝书脊那边（袋口）拖一张卡，tug 往下拽书签
            const move = gesture === 'drag' ? `translate(${size * 0.62 * to}px, ${-size * 0.1}px)` : `translate(0, ${size}px)`;
            run(node, [{ opacity: 0, transform: 'none' }, { opacity: 1, transform: 'none', offset: 0.14 }, { opacity: 1, transform: 'none', offset: 0.3 }, { opacity: 1, transform: move, offset: 0.7 }, { opacity: 1, transform: move, offset: 0.82 }, { opacity: 0, transform: move }], 2600);
            run(press, [{ opacity: 0, scale: 1.3 }, { opacity: 0, scale: 1.3, offset: 0.18 }, { opacity: 0.9, scale: 0.62, offset: 0.28 }, { opacity: 0.9, scale: 0.62, offset: 0.72 }, { opacity: 0, scale: 1.3, offset: 0.84 }, { opacity: 0, scale: 1.3 }], 2600);
            if (gesture === 'drag') run(card, [{ opacity: 0 }, { opacity: 0, offset: 0.28 }, { opacity: 0.9, offset: 0.42 }, { opacity: 0.9, offset: 0.76 }, { opacity: 0 }], 2600);
        }
    }
    return {
        show,
        hide() {
            if (!shown) return;
            shown = '';
            stop();
            delete node.dataset.gesture;
        },
    };
}

/* ── 引导 ───────────────────────────────────────────────────────────────── */

/**
 * @param {HTMLElement} host 册子宿主的父节点（要照到工具条，册子重建时宿主会被清空）
 * @param {{getBook: () => object|null, onClose?: () => void}} hooks
 */
export function showOnboarding(host, { getBook = null, onClose = null } = {}) {
    const doc = host.ownerDocument;
    const win = doc.defaultView;
    const first = getBook?.();
    // 册子正好在重建：直接收场，别在 Steam 的界面里抛错
    if (!first) {
        onClose?.();
        return { close() {}, destroy() {}, root: null };
    }
    const reduceMotion = win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    /** 引导会把书翻来翻去：记住原来看到哪，结束时放回去 */
    const resumeAt = first.page;
    let index = -1;
    let start = { page: 0, then: false };
    let closed = false;
    let stamped = false;
    let holdTimer = 0;
    let touchedAt = 0;
    let finish = null;

    const root = el(doc, 'div', 'ac-guide', { attrs: { role: 'dialog', 'aria-label': STR.onboarding.label } });
    const ghost = createGhost(doc, root, reduceMotion);
    const bar = el(doc, 'div', 'ac-guide__bar');
    const stamps = el(doc, 'ol', 'ac-guide__stamps', { attrs: { role: 'img' } });
    const marks = STEPS.map((step) => {
        const mark = el(doc, 'li', 'ac-guide__stamp', { attrs: { title: STR.onboarding.steps[step.key].name } });
        mark.append(icon(doc, step.key), el(doc, 'b'));
        stamps.append(mark);
        return mark;
    });
    const body = el(doc, 'div', 'ac-guide__body', { attrs: { 'aria-live': 'polite', 'aria-atomic': 'true' } });
    const title = el(doc, 'h2', 'ac-guide__title');
    const desc = el(doc, 'p', 'ac-guide__desc');
    body.append(title, desc);
    const next = el(doc, 'button', 'ac-guide__next', { text: STR.onboarding.next, attrs: { type: 'button' } });
    const skip = el(doc, 'button', 'ac-guide__skip', { text: '×', attrs: { type: 'button', 'aria-label': STR.onboarding.skip, title: STR.onboarding.skip } });
    bar.append(stamps, body, next, skip);
    root.append(bar);

    const book = () => getBook?.() ?? null;

    function render() {
        const step = STEPS[index];
        const copy = STR.onboarding.steps[step.key];
        title.textContent = copy.title;
        desc.textContent = start.then ? copy.then : step.text?.(copy, book()) ?? copy.desc;
        stamps.setAttribute('aria-label', STR.onboarding.progress(marks.filter((mark) => mark.hasAttribute('data-done')).length, STEPS.length));
        marks.forEach((mark, i) => mark.toggleAttribute('data-now', i === index));
        if (!reduceMotion) body.animate?.([{ opacity: 0, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'ease-out' });
    }

    function go(to) {
        if (closed) return;
        win.clearTimeout(holdTimer);
        if (to >= STEPS.length) return showFinish();
        index = to;
        stamped = false;
        const current = book();
        if (!current) return close();
        STEPS[index].enter?.(host, current);
        start = { page: current.page, then: false };
        touchedAt = 0;
        render();
    }

    function stamp() {
        if (stamped) return;
        stamped = true;
        ghost.hide();
        const mark = marks[index];
        mark.setAttribute('data-done', '');
        if (!reduceMotion) {
            mark.lastChild.animate?.([{ opacity: 0, transform: 'scale(2.6) rotate(-24deg)' }, { opacity: 1, transform: 'scale(.92) rotate(-8deg)', offset: 0.62 }, { opacity: 1, transform: 'scale(1) rotate(-8deg)' }], { duration: 380, easing: 'cubic-bezier(.5,0,.3,1)' });
        }
        holdTimer = win.setTimeout(() => go(index + 1), DONE_HOLD_MS);
    }

    function tick() {
        if (closed || finish) return;
        const current = book();
        // 册子正在重建（改了设置）：等新的一本
        if (!current || !host.querySelector('.ac-book')) return ghost.hide();
        const step = STEPS[index];
        if (!stamped && step.then && !start.then && step.then(host)) {
            start.then = true;
            render();
        }
        // 封面取景是全屏编辑器：引导先让开
        const editing = Boolean(host.querySelector('.ac-coveredit'));
        root.classList.toggle('is-away', editing);
        if (editing || stamped) return ghost.hide();
        const moving = Boolean(host.querySelector('.ac-riffle, .ac-book[data-shut="swinging"]'));
        // 上一步的封面还没翻完：等落定再开始算
        if (moving) return ghost.hide();
        if (step.done(host, current, start)) return stamp();
        // 讲后面几步时又把书合上了：帮他翻开
        if (current.isClosed && step.key !== 'open') {
            current.openCover();
            return;
        }
        const rect = start.then || host.querySelector('.ac-inspect') || Date.now() - touchedAt < 2600 ? null : step.target(host, current);
        if (!rect) return ghost.hide();
        const box = root.getBoundingClientRect();
        const width = rect.right - rect.left;
        // 袋口朝书脊：左页的卡往右拖，右页的往左拖
        const spine = halfPage(host, 1)?.left ?? 0;
        const to = (rect.left + rect.right) / 2 < spine ? 1 : -1;
        const x = rect.left - box.left + width * (step.gesture === 'drag' ? 0.5 + 0.06 * to : 0.5);
        const y = step.gesture === 'tug' ? rect.top - box.top + 4 : rect.top - box.top + (rect.bottom - rect.top) * 0.56;
        ghost.show(step.gesture, x, y, step.gesture === 'tug' ? 22 : step.gesture === 'drag' ? width : 0, to);
    }

    function forward() {
        const step = STEPS[index];
        if (stamped) return go(index + 1);
        const current = book();
        if (!current) return;
        // 抽卡、调封面没动手就点了下一步：不替他做，直接过
        if (step.then && !start.then) return go(index + 1);
        if (step.key === 'turn' && atEnd(current)) return go(index + 1);
        touchedAt = Date.now();
        step.help?.(host, current);
    }

    /** 六枚印章和一张小抄 */
    function showFinish() {
        ghost.hide();
        bar.remove();
        const copy = STR.onboarding.finish;
        const heading = marks.every((mark) => mark.hasAttribute('data-done')) ? copy.title : copy.partial;
        const row = el(doc, 'div', 'ac-guide__stamps');
        marks.forEach((mark, i) => {
            mark.removeAttribute('data-now');
            row.append(mark);
            if (!reduceMotion) mark.animate?.([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 90 + i * 60, easing: 'ease-out', fill: 'backwards' });
        });
        const tips = el(doc, 'dl', 'ac-onboarding__tips');
        for (const [name, text] of copy.tips) {
            const item = el(doc, 'div');
            item.append(el(doc, 'dt', null, { text: name }), el(doc, 'dd', null, { text }));
            tips.append(item);
        }
        finish = openPanel(host, {
            className: 'ac-onboarding--finish',
            label: heading,
            content: [row, el(doc, 'h2', 'ac-onboarding__title', { text: heading }), el(doc, 'p', 'ac-onboarding__desc', { text: copy.desc }), tips],
            actions: [{ text: copy.start, main: true }],
            onClose: close,
        });
    }

    function close() {
        if (closed) return;
        closed = true;
        win.clearInterval(timer);
        win.clearTimeout(holdTimer);
        doc.removeEventListener('keydown', onKeyDown, true);
        for (const type of ['pointerdown', 'wheel']) host.removeEventListener(type, onTouch, true);
        finish?.destroy();
        ghost.hide();
        // 把书合好放回封面，翻开还是原来看到的那一页
        if (host.isConnected) book()?.showCover('front', resumeAt);
        const fade = reduceMotion ? null : root.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-out' });
        if (fade) fade.finished.catch(() => {}).then(() => root.remove());
        else root.remove();
        onClose?.();
    }

    function onTouch(event) {
        if (!bar.contains(event.target)) touchedAt = Date.now();
    }
    function onKeyDown(event) {
        // 卡片还抽在外面、取景编辑器开着、小抄开着：Esc 归它们管
        if (event.defaultPrevented || finish || host.querySelector('.ac-inspect, .ac-coveredit')) return;
        if (event.key === 'Escape') close();
        else if (event.key === 'ArrowRight') forward();
        else return;
        event.preventDefault();
        event.stopPropagation();
    }

    next.addEventListener('click', forward);
    skip.addEventListener('click', close);
    bar.addEventListener('wheel', (event) => event.preventDefault(), { passive: false });
    for (const type of ['pointerdown', 'wheel']) host.addEventListener(type, onTouch, { capture: true, passive: true });
    host.append(root);
    go(0);
    doc.addEventListener('keydown', onKeyDown, true);
    const timer = win.setInterval(tick, TICK_MS);
    tick();

    return { close, destroy: close, get root() { return root; } };
}

/* ── 单页面板：更新提示、引导的收尾 ─────────────────────────────────────── */

function openPanel(host, { className, label, content, actions, onClose }) {
    const doc = host.ownerDocument;
    let closed = false;
    const root = el(doc, 'div', `ac-onboarding ${className}`, { attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': label } });
    const backdrop = el(doc, 'div', 'ac-onboarding__backdrop', { attrs: { 'aria-hidden': 'true' } });
    const panel = el(doc, 'div', 'ac-onboarding__panel');
    const foot = el(doc, 'div', 'ac-onboarding__foot');
    const cross = el(doc, 'button', 'ac-onboarding__close', { text: '×', attrs: { type: 'button', 'aria-label': STR.onboarding.news.close } });

    function close(then = null) {
        if (closed) return;
        closed = true;
        doc.removeEventListener('keydown', onKeyDown, true);
        root.remove();
        onClose?.();
        then?.();
    }
    function onKeyDown(event) {
        if (event.defaultPrevented || event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
    }
    let main = null;
    for (const action of actions) {
        const button = el(doc, 'button', action.main ? 'ac-onboarding__next is-finish' : 'ac-onboarding__prev', { text: action.text, attrs: { type: 'button' } });
        button.addEventListener('click', () => close(action.run));
        if (action.main) main = button;
        foot.append(button);
    }
    cross.addEventListener('click', () => close());
    backdrop.addEventListener('click', () => close());
    root.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });
    panel.append(...content, foot, cross);
    root.append(backdrop, panel);
    host.append(root);
    doc.addEventListener('keydown', onKeyDown, true);
    main?.focus?.({ preventScroll: true });
    return { close, destroy: () => close(), get root() { return root; } };
}

/**
 * 1.3 的更新提示：左边是他自己那本册子的封面和封底，右边几句话。
 * @param {{cards: object[], owner?: object, cover?: object, onTour?: () => void, onClose?: () => void}} options
 */
export function showWhatsNew(host, { cards, owner = {}, cover = {}, onTour = null, onClose = null }) {
    const doc = host.ownerDocument;
    const copy = STR.onboarding.news;
    const books = el(doc, 'div', 'ac-onboarding__books', { attrs: { 'aria-hidden': 'true' } });
    for (const face of ['back', 'front']) {
        const book = el(doc, 'div', `ac-onboarding__book ac-onboarding__book--${face}`);
        // 封面里的尺寸以书高为准（cqh），书板高是书的 97.4%
        const stage = el(doc, 'div', 'ac-onboarding__stage');
        const art = createCoverArt(doc, { cards, owner, style: cover.style ?? 'wall', face, showStats: cover.showStats !== false });
        for (const image of art.querySelectorAll('img')) image.loading = 'eager';
        stage.append(art);
        book.append(stage);
        books.append(book);
    }
    const text = el(doc, 'div', 'ac-onboarding__text');
    const points = el(doc, 'dl', 'ac-onboarding__points');
    for (const [name, line] of copy.points) {
        const item = el(doc, 'div');
        item.append(el(doc, 'dt', null, { text: name }), el(doc, 'dd', null, { text: line }));
        points.append(item);
    }
    text.append(
        el(doc, 'div', 'ac-onboarding__eyebrow', { text: copy.eyebrow }),
        el(doc, 'h2', 'ac-onboarding__title', { text: copy.title }),
        points,
        el(doc, 'p', 'ac-onboarding__desc', { text: copy.hint }),
    );
    return openPanel(host, {
        className: 'ac-onboarding--news',
        label: `${copy.eyebrow} · ${copy.title}`,
        content: [books, text],
        actions: [...(onTour ? [{ text: copy.tour, run: onTour }] : []), { text: copy.later, main: true }],
        onClose,
    });
}
