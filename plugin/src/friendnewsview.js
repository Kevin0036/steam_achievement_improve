/**
 * 好友新卡快报：信封里的卡飞出来，在窗口中间摊成一把扇子。
 *
 * 用的就是收藏册的真卡面，落款换成好友。点旁边的卡、滚轮或方向键换一张，
 * 点空白处或按 Esc，卡按原路飞回信封。
 */

import { createCardFront } from '../../src/js/ac/cardview.js';
import { ensureNodeStyles } from '../../src/js/ac/env.js';
import { toneToCss } from '../../src/js/ac/tone.js';
import { coverUrls, createCovers } from './friendcovers.js';
import { newsTitle } from './friendnews.js';

const EASE = 'cubic-bezier(.2,.8,.2,1)';

const dayText = (seconds) => {
    const date = new Date(seconds * 1000);
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
};

/** 第 d 张（0 是正中）摆在哪：越往外越挤、越歪、越低 */
export function fanPose(d, width) {
    const far = Math.abs(d);
    const side = Math.sign(d);
    return {
        x: far ? side * width * (0.8 + (far - 1) * 0.38) : 0,
        y: far ? width * 0.05 * far ** 1.35 : 0,
        rotate: side * Math.min(20, far * 6),
        scale: far ? 0.86 : 1,
        show: far <= 3,
    };
}

/** 底色还没取到时用的，比收藏册的默认底色亮，不会黑成一片 */
const PLAIN_TONE = 'hsl(222 20% 34%)';

const firstActive = (count) => Math.min(2, Math.floor((count - 1) / 2));
/** 一摊开就看得见的几张 */
export const firstLook = (entries) => entries.slice(0, firstActive(entries.length) + 4);

/** 把好友的真卡面放进 tilt。封面还没下好时先垫着虚化的底图，下好了再淡入 */
function dressCard(doc, tilt, card, covers) {
    const urls = coverUrls(card.art);
    const job = covers.want(card);
    const waiting = !job.done;
    let blur = null;
    const put = (failed = false) => {
        const front = createCardFront(doc, card, { artUrls: job.src ? [job.src, ...urls] : job.done || failed ? urls : [] });
        front.style.setProperty('--ac-tone', job.tone ? toneToCss(job.tone) : PLAIN_TONE);
        const art = front.querySelector('.ac-cf__art');
        const show = () => { art.dataset.shown = ''; };
        if (!waiting && job.src) show();
        else art.addEventListener('load', () => art.decode().catch(() => {}).then(show), { once: true });
        if (blur) art.before(blur);
        tilt.replaceChildren(front);
    };
    put();
    if (!waiting) return;
    covers.blur(card).then((canvas) => {
        if (!canvas || job.done) return;
        blur = canvas;
        blur.className = 'ac-fnews__blur';
        put();
        blur.addEventListener('animationend', () => { blur.style.animation = 'none'; }, { once: true });
    });
    job.task.then(() => put(!job.done));
}

const transformOf = ({ x, y, rotate, scale }) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${rotate}deg) scale(${scale})`;

/**
 * @param {Document} doc
 * @param {Array<{key: string, friend: object, card: object}>} entries  新的在前
 * @param {object} options
 * @param {DOMRect|null} options.from      信封的位置，卡从这里飞出来、飞回去
 * @param {(friend: object) => void} options.onChat
 * @param {() => void} options.onSpread    卡都飞出来了
 * @param {() => void} options.onReturned  卡都飞回去了
 * @param {object} options.covers          先下好的封面（friendcovers.js），收起时一起删掉
 */
export function openFriendNews(doc, entries, { from = null, onChat, onSpread, onReturned, covers = createCovers() } = {}) {
    const win = doc.defaultView;
    const reducedMotion = Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const el = (tag, className, parent, text) => {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        parent?.append(node);
        return node;
    };

    const root = el('div', 'ac-fnews');
    root.dataset.ac = 'friend-news';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', newsTitle(entries));
    root.tabIndex = -1;
    el('div', 'ac-fnews__bg', root);
    el('h2', 'ac-fnews__title', root, newsTitle(entries));
    const fan = el('div', 'ac-fnews__fan', root);
    const who = el('button', 'ac-fnews__who', root);
    who.type = 'button';
    const avatar = el('img', '', who);
    avatar.alt = '';
    const lines = el('span', '', who);
    const name = el('b', '', lines);
    const note = el('small', '', lines);
    const hint = el('small', 'ac-fnews__hint', lines, '去和 TA 聊聊');
    hint.setAttribute('aria-hidden', 'true');

    doc.body.append(root);
    ensureNodeStyles(root);

    let active = firstActive(entries.length);
    let width = 0;
    let closing = false;
    let wheelAt = 0;

    const slots = entries.map((entry, i) => {
        const slot = el('div', 'ac-fnews__slot', fan);
        slot.setAttribute('role', 'button');
        slot.setAttribute('aria-label', `${entry.friend.name}，${entry.card.name}`);
        slot.addEventListener('click', (event) => {
            event.stopPropagation();
            if (i !== active) go(i);
        });
        return slot;
    });

    /** 卡面用到时才做：一次收到很多张也不会卡一下 */
    const dress = (i) => {
        const slot = slots[i];
        if (slot.firstChild) return;
        const box = el('div', 'ac-card', slot);
        el('div', 'ac-card__shadow', box);
        const tilt = el('div', 'ac-card__tilt', box);
        dressCard(doc, tilt, entries[i].card, covers);
        el('div', 'ac-fnews__dim', slot);
        box.addEventListener('pointermove', (event) => {
            if (i !== active || reducedMotion || closing) return;
            const rect = slot.getBoundingClientRect();
            const px = (event.clientX - rect.left) / rect.width - 0.5;
            const py = (event.clientY - rect.top) / rect.height - 0.5;
            box.style.setProperty('--ry', `${(px * 16).toFixed(1)}deg`);
            box.style.setProperty('--rx', `${(-py * 12).toFixed(1)}deg`);
            box.dataset.hover = '';
        });
        box.addEventListener('pointerleave', () => {
            delete box.dataset.hover;
            box.style.setProperty('--rx', '0deg');
            box.style.setProperty('--ry', '0deg');
        });
    };

    const caption = () => {
        const { friend, card } = entries[active];
        name.textContent = friend.name;
        note.textContent = `${dayText(card.completedAt)}打满，${card.total} 项成就全部解锁`;
        if (friend.avatar) avatar.src = friend.avatar;
        else avatar.removeAttribute('src');
    };

    const layout = () => {
        width = Math.round(Math.max(190, Math.min(340, win.innerWidth * 0.25, (win.innerHeight - 270) * 5 / 7)));
        fan.style.setProperty('--w', `${width}px`);
        slots.forEach((slot, i) => {
            const pose = fanPose(i - active, width);
            if (pose.show) dress(i);
            slot.style.transform = transformOf(pose);
            slot.style.zIndex = String(50 - Math.abs(i - active));
            slot.toggleAttribute('data-active', i === active);
            slot.toggleAttribute('data-away', !pose.show);
        });
        caption();
    };

    const go = (i) => {
        const next = Math.max(0, Math.min(entries.length - 1, i));
        if (next === active || closing) return;
        active = next;
        layout();
    };

    /** 信封相对扇子中心的位置 */
    const home = () => {
        const box = fan.getBoundingClientRect();
        const rect = from ?? { left: win.innerWidth / 2 - 20, top: win.innerHeight - 40, width: 40, height: 30 };
        const x = rect.left + rect.width / 2 - (box.left + box.width / 2);
        const y = rect.top + rect.height / 2 - (box.top + box.height / 2);
        return (i) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${(i % 2 ? 1 : -1) * 14}deg) scale(0.08)`;
    };

    /** 从信封口先往上抽出来一截，再沿弧线飞到位 */
    const fly = (slot, i, back) => {
        const to = slot.style.transform;
        const mouth = home()(i);
        const lifted = mouth.replace(/translate\((\S+)px, (\S+)px\)/, (_, x, y) => `translate(${x}px, ${(Number(y) - 90).toFixed(1)}px)`).replace('scale(0.08)', 'scale(0.16)');
        const frames = [
            { transform: mouth, opacity: 0, easing: 'cubic-bezier(.3,.7,.4,1)' },
            { transform: mouth, opacity: 1, offset: 0.04, easing: 'cubic-bezier(.3,.7,.4,1)' },
            { transform: lifted, opacity: 1, offset: 0.28, easing: EASE },
            { transform: to, opacity: 1 },
        ];
        return slot.animate(frames, {
            duration: back ? 520 : 820, delay: i * (back ? 45 : 95), fill: 'both', direction: back ? 'reverse' : 'normal',
        });
    };

    const visible = () => slots.map((slot, i) => [slot, i]).filter(([slot]) => !slot.hasAttribute('data-away'));

    const settle = (animations) => Promise.race([
        Promise.all(animations.map((animation) => animation.finished.catch(() => {}))),
        new Promise((resolve) => setTimeout(resolve, 2600)),
    ]);

    const close = async () => {
        if (closing) return;
        closing = true;
        win.removeEventListener('keydown', onKey, true);
        win.removeEventListener('resize', layout);
        root.dataset.closing = '';
        if (!reducedMotion && from) await settle(visible().map(([slot], i) => fly(slot, i, true)));
        else await new Promise((resolve) => setTimeout(resolve, 200));
        root.remove();
        covers.dispose();
        onReturned?.();
    };

    const onKey = (event) => {
        if (event.key === 'Escape') close();
        else if (event.key === 'ArrowLeft') go(active - 1);
        else if (event.key === 'ArrowRight') go(active + 1);
        else return;
        event.preventDefault();
        event.stopPropagation();
    };

    root.addEventListener('click', close);
    who.addEventListener('click', (event) => {
        event.stopPropagation();
        onChat?.(entries[active].friend);
    });
    root.addEventListener('wheel', (event) => {
        event.preventDefault();
        const now = Date.now();
        if (now - wheelAt < 160) return;
        wheelAt = now;
        go(active + (event.deltaY + event.deltaX > 0 ? 1 : -1));
    }, { passive: false });
    win.addEventListener('keydown', onKey, true);
    win.addEventListener('resize', layout);

    layout();
    covers.load(entries); // 还没露出来的接着下，翻过去就有
    root.focus({ preventScroll: true });
    if (reducedMotion) onSpread?.();
    else {
        const animations = visible().map(([slot], i) => fly(slot, i, false));
        settle(animations).then(() => {
            // 之后换卡用 CSS 过渡，不能被动画的终态压住
            for (const animation of animations) animation.cancel();
            if (!closing) root.dataset.ready = '';
        });
        setTimeout(() => onSpread?.(), 260);
    }
    return { close };
}
