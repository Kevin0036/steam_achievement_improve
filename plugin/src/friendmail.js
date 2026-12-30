/**
 * 好友新卡快报的信封：从底栏后面跳出来，落在桌宠旁边，自己打开，弹出几张像素小卡。
 *
 * 几张新卡就插几张（最多三张），点一下，真正的卡从信封里飞到窗口中间。
 * 右键收起；不管它的话过一会儿自己缩回去。一次打开 Steam，同一封最多来一回。
 */

import { L, drawLayers, inkScale } from './pixelpets.js';

const W = 60;
const H = 84;
const HIDDEN_Y = 62;
const BUBBLE_MS = 9000;
const STAY_MS = 10 * 60000;

const PALETTE = {
    h: '#fff8ea', c: '#f1e4ca', s: '#d3bf99', e: '#b79d72', i: '#5f4c33', f: '#e2d0ab',
    r: '#e5556a', R: '#ffa0ae',
};

// drawLayers 的网格原点在 (8, 17)，信封用自己的坐标，先减掉它。信封身子占第 17–26 行
const at = (x, y, rows) => L(x - 8, y - 17, rows);
const CLOSED = at(1, 17, [
    'hhhhhhhhhhhhhhhhhh',
    'sshhhhhhhhhhhhhhss',
    'ccsshhhhhhhhhhsscc',
    'ccccsshhhhhhsscccc',
    'ccccccsshhsscccccc',
    'ccccccccsscccccccc',
    'cccccccccccccccccc',
    'cccccccccccccccccc',
    'cccccccccccccccccc',
    'ssssssssssssssssss',
]);
/** 封口的红心 */
const SEAL = at(7, 20, ['.r..r.', 'rRrrrr', 'rrrrrr', '.rrrr.', '..rr..']);
const HALF = at(1, 15, ['.ssssssssssssssss.', 'ffffffffffffffffff', 'iiiiiiiiiiiiiiiiii', 'iiiiiiiiiiiiiiiiii', 'iiiiiiiiiiiiiiiiii', 'iiiiiiiiiiiiiiiiii']);
/** 掀开的封盖和信封里面，画在卡片后面 */
const BACK = at(1, 11, [
    '.......ssss.......',
    '.....ssffffss.....',
    '...ssffffffffss...',
    '..sffffffffffffs..',
    '.sffffffffffffffs.',
    'sffffffffffffffffs',
    'iiiiiiiiiiiiiiiiii',
    'iiiiiiiiiiiiiiiiii',
    'iiiiiiiiiiiiiiiiii',
    'iiiiiiiiiiiiiiiiii',
]);
/** 信封正面的口袋，画在卡片前面 */
const FRONT = at(1, 17, [
    'hh..............hh',
    'cchh..........hhcc',
    'cccchh......hhcccc',
    'cccccchhhhhhcccccc',
    'ccccccccsscccccccc',
    'ccccccssccsscccccc',
    'ccccssccccccsscccc',
    'ccssccccccccccsscc',
    'ssccccccccccccccss',
    'ssssssssssssssssss',
]);

/** 像素小卡：白边、纯色底、一颗金星。颜色取自三只桌宠那一套，信封旁边不跳 */
const CARD = [
    '.wwwwww.',
    'wPPppppw',
    'wPpyyppw',
    'wpyyyypw',
    'wppyyppw',
    'wpyppypw',
    'wppppppw',
    'wppppppw',
    'wppppppw',
    'wppppppw',
    'wppppppw',
    'wwwwwwww',
];
const CARD_COLORS = { w: '#fffdf6', y: '#ffd659' };
const TINTS = [
    { p: '#8570cc', P: '#a895e4' },
    { p: '#d97757', P: '#ec9679' },
    { p: '#4fa396', P: '#7cc4b6' },
];
/** 一到三张各自插在哪（格）：左右错开、低一点；lean 是上半截往外歪一格 */
const FAN = [
    [{ x: 0, y: 0, lean: 0, tint: 0 }],
    [{ x: -3, y: 1, lean: -1, tint: 1 }, { x: 3, y: 0, lean: 1, tint: 0 }],
    [{ x: -4, y: 2, lean: -1, tint: 1 }, { x: 4, y: 2, lean: 1, tint: 2 }, { x: 0, y: 0, lean: 0, tint: 0 }],
];

/**
 * @param {HTMLElement} host 桌宠舞台
 * @param {object} deps
 * @param {object} deps.rig       御三家
 * @param {object} deps.visitors  串门的客人，借它找空位、占住位置
 */
export function mountMail(host, { rig, visitors }) {
    const doc = host.ownerDocument;
    const win = doc.defaultView;
    const scale = inkScale(win.devicePixelRatio);
    const reducedMotion = Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const timers = new Set();
    let mail = null;
    let disposed = false;

    const later = (ms, run) => {
        const id = setTimeout(() => { timers.delete(id); if (!disposed) run(); }, ms);
        timers.add(id);
        return id;
    };
    const wait = (ms) => new Promise((resolve) => later(ms, resolve));
    const el = (tag, className, parent) => {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        parent.append(node);
        return node;
    };

    const paint = (canvas, layers) => {
        const ctx = canvas.getContext('2d');
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, W, H);
        ctx.imageSmoothingEnabled = false;
        drawLayers(ctx, layers, PALETTE);
    };
    const sheet = (className, parent) => {
        const canvas = el('canvas', `ac-mail__canvas ${className}`, parent);
        canvas.width = Math.round(W * scale);
        canvas.height = Math.round(H * scale);
        return canvas;
    };

    /** flap：0 合着，1 掀到一半，2 全开 */
    const draw = (flap) => {
        mail.flap = flap;
        paint(mail.back, flap === 2 ? [BACK] : flap === 1 ? [HALF] : []);
        paint(mail.front, flap === 0 ? [CLOSED, SEAL] : [FRONT]);
    };

    const race = (animation, ms) => Promise.race([animation.finished.catch(() => {}), wait(ms + 600)]);

    const move = async (frames, duration) => {
        const { body } = mail;
        body.style.transform = frames.at(-1).transform;
        if (!reducedMotion && body.animate) await race(body.animate(frames, { duration }), duration);
    };

    /** 小卡从口袋里弹上来 / 缩回去 */
    const minis = async (up) => {
        const current = mail;
        const cards = current.minis;
        await Promise.all(cards.map((card, i) => {
            card.style.visibility = up ? 'visible' : 'hidden';
            if (reducedMotion || !card.animate) return null;
            const frames = [
                { transform: `${card.dataset.pose} translateY(26px)`, easing: 'cubic-bezier(.2,.8,.3,1)', visibility: 'visible' },
                { transform: `${card.dataset.pose} translateY(-6px)`, offset: 0.66, easing: 'ease-in-out', visibility: 'visible' },
                { transform: card.dataset.pose, visibility: 'visible' },
            ];
            const duration = up ? 420 : 190;
            const delay = up ? i * 90 : 0;
            return race(card.animate(up ? frames : [frames[2], frames[0]], { duration, delay, fill: 'backwards' }), duration + delay);
        }));
        return mail === current;
    };

    const bubble = (show, hovered = false) => {
        if (!mail) return;
        clearTimeout(mail.bubbleTimer);
        mail.plate.toggleAttribute('data-hover', hovered);
        if (show) {
            const width = mail.plate.offsetWidth;
            const x = Math.max(6, Math.min(host.clientWidth - width - 6, mail.x + W / 2 - width / 2));
            mail.plate.style.left = `${Math.round(x)}px`;
        }
        mail.plate.toggleAttribute('data-show', show);
        if (show && !hovered) mail.bubbleTimer = setTimeout(() => bubble(false), BUBBLE_MS);
    };

    const drop = () => {
        if (!mail) return;
        clearTimeout(mail.bubbleTimer);
        mail.root.remove();
        mail.plate.remove();
        const { onGone } = mail;
        mail = null;
        visitors.hold(null);
        onGone?.();
    };

    const withdraw = async () => {
        const current = mail;
        if (!current || current.leaving) return;
        current.leaving = true;
        bubble(false);
        if (current.flap) {
            if (!current.empty && !(await minis(false))) return;
            draw(1);
            await wait(100);
            if (mail !== current) return;
            draw(0);
            await wait(280);
            if (mail !== current) return;
        }
        current.root.dataset.behind = '';
        await move([
            { transform: 'translateY(0)', easing: 'cubic-bezier(.2,.7,.4,1)' },
            { transform: 'translateY(-12px)', offset: 0.32, easing: 'cubic-bezier(.5,0,.9,.6)' },
            { transform: `translateY(${HIDDEN_Y}px)` },
        ], 480);
        if (mail === current) drop();
    };

    const miniCard = (parent, { x, y, lean, tint }) => {
        const canvas = el('canvas', 'ac-mail__mini', parent);
        canvas.width = Math.round(30 * scale);
        canvas.height = Math.round(36 * scale);
        canvas.dataset.pose = `translate(${x * 3}px, ${y * 3}px)`;
        canvas.style.transform = canvas.dataset.pose;
        const ctx = canvas.getContext('2d');
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        drawLayers(ctx, [at(1 + lean, 0, CARD.slice(0, 6)), at(1, 6, CARD.slice(6))], { ...CARD_COLORS, ...TINTS[tint] });
        return canvas;
    };

    return {
        /**
         * 送一封来。已经有一封时换成新的内容。
         * @param {object} letter { title, avatars: string[], count: number, onOpen, onDismiss, onGone }
         */
        async deliver(letter) {
            if (disposed) return;
            if (mail) drop();
            const spot = visitors.spot();
            if (spot == null) return;
            visitors.hold(spot);
            // 舞台坐标按 96 宽的宠物画布算，信封窄一些，居中对齐
            const x = spot + (96 - W) / 2;

            const root = el('div', 'ac-mail', host);
            root.style.transform = `translate3d(${x}px,0,0)`;
            root.dataset.behind = '';
            const body = el('div', 'ac-mail__body', root);
            const back = sheet('', body);
            const pocket = el('div', 'ac-mail__pocket', body);
            const cards = FAN[Math.min(letter.count, FAN.length) - 1].map((slot) => miniCard(pocket, slot));
            const front = sheet('', body);
            const hit = el('div', 'ac-mail__hit', body);

            const plate = el('div', 'ac-guest-plate ac-mail-plate', host);
            const stack = el('div', 'ac-mail-plate__stack', plate);
            for (const url of letter.avatars.slice(0, 3)) {
                const img = el('img', '', stack);
                img.alt = '';
                img.src = url;
            }
            const lines = el('div', 'ac-guest-plate__lines', plate);
            el('b', '', lines).textContent = letter.title;
            el('small', '', lines).textContent = '点开看看　右键收起';

            mail = { onGone: letter.onGone, root, body, back, front, plate, x, minis: cards, flap: 0, empty: false, bubbleTimer: null, leaving: false, taken: false, eager: false };
            const current = mail;
            draw(0);

            const open = () => !current.leaving && !current.taken && current.flap === 2;
            hit.addEventListener('pointerenter', () => { if (open()) bubble(true, true); });
            hit.addEventListener('pointerleave', () => bubble(false));
            const take = () => {
                current.taken = true;
                bubble(false);
                letter.onOpen(pocket.getBoundingClientRect());
            };
            hit.addEventListener('click', () => {
                if (open()) take();
                // 还没拆开就点了：记着，一拆开就摊出来
                else if (!current.leaving && !current.taken) current.eager = true;
            });
            hit.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                if (current.leaving || current.taken) return;
                letter.onDismiss();
                withdraw();
            });

            body.style.transform = `translateY(${HIDDEN_Y}px)`;
            await move([
                { transform: `translateY(${HIDDEN_Y}px)`, easing: 'cubic-bezier(.3,.7,.3,1)' },
                { transform: 'translateY(13px)', offset: 0.24 },
                { transform: 'translateY(13px)', offset: 0.44, easing: 'cubic-bezier(.2,.7,.4,1)' },
                { transform: 'translateY(-16px)', offset: 0.68, easing: 'cubic-bezier(.6,0,.9,.5)' },
                { transform: 'translateY(0)', offset: 0.84, easing: 'cubic-bezier(.2,.7,.4,1)' },
                { transform: 'translateY(-4px)', offset: 0.92, easing: 'cubic-bezier(.6,0,.9,.5)' },
                { transform: 'translateY(0)' },
            ], 1250);
            if (mail !== current || current.leaving) return;
            delete root.dataset.behind;
            rig?.puff?.(x + W / 2);
            rig?.greet?.(spot);
            await wait(260);
            if (mail !== current || current.leaving) return;
            draw(1);
            await wait(100);
            if (mail !== current || current.leaving) return;
            draw(2);
            bubble(true);
            await minis(true);
            if (current.eager && mail === current && open()) { take(); return; }
            later(STAY_MS, () => { if (mail === current && !current.taken) withdraw(); });
        },
        /** 卡都拿出去了 / 都放回来了 */
        setEmpty(empty) {
            if (!mail) return;
            mail.empty = empty;
            for (const card of mail.minis) card.style.visibility = empty ? 'hidden' : 'visible';
        },
        withdraw,
        relayout() {
            if (!mail || mail.leaving) return;
            visitors.hold(null);
            const spot = visitors.spot();
            if (spot == null) { drop(); return; }
            visitors.hold(spot);
            mail.x = spot + (96 - W) / 2;
            mail.root.style.transform = `translate3d(${mail.x}px,0,0)`;
        },
        dispose() {
            disposed = true;
            for (const id of timers) clearTimeout(id);
            timers.clear();
            drop();
        },
    };
}
