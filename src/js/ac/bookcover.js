/**
 * 合上的册子：能单独翻到的封面和封底。
 *
 * 合着时就是一本平放在桌上的书：一半还是真书，上面盖着一块书板。扉页再往前翻是封面，最后一页再往后翻是封底，
 * 两头用的是同一套结构，只是书板朝哪边、盖住哪一页不同（--side / face）。
 * 打开时书板绕书脊掀起，内侧就是它盖住的那一页，落定的一刻换回真的书页。
 * 整本书不跟着指针转，指针移动时只有烫金的光泽滑动。
 *
 * 结构（全部在 .ac-shut 里，平时不存在，翻页时没有任何额外负担）：
 *   .ac-shut__lid  书板：外侧是封面 / 封底画，内侧是那一页的复制品
 * 开合只动 transform / opacity / translate，全程在合成线程上跑。
 *
 * 画有两种，由设置「封面样式」决定，封面封底成套：
 *   wall 海报墙 —— 用自己打完的游戏封面拼成一整面（默认）；封底是最早打完的那些
 *   foil 烫金纹章 —— 每款册子一套纹样（coverart.css），中间嵌着立体徽章
 */
import STR from './strings.js';
import { artImage, formatCardDate } from './cardview.js';

const OPEN_MS = 1080;
const CLOSE_MS = 860;
const EASE_SWING = 'cubic-bezier(.5,.02,.2,1)';
const WALL = 24;

function make(doc, className, tag = 'div') {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    return node;
}

const SVG = 'http://www.w3.org/2000/svg';
/** Code 39：每个字符九条，黑白相间，w 是宽条 */
const CODE39 = { 0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw', 5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw', 8: 'wnnwnnwnn', 9: 'nnwwnnwnn', '*': 'nwnnwnwnn' };

/** 封底右下角的条码，真的能扫：第一张卡的日期接着收藏卡的张数 */
function createBarcode(doc, digits) {
    const box = make(doc, 'ac-cover__code');
    const svg = doc.createElementNS(SVG, 'svg');
    let x = 0;
    let d = '';
    for (const char of `*${digits}*`) {
        [...CODE39[char]].forEach((kind, i) => {
            const width = kind === 'w' ? 5 : 2;
            if (i % 2 === 0) d += `M${x} 0h${width}v60h-${width}z`;
            x += width;
        });
        x += 2;
    }
    svg.setAttribute('viewBox', `0 0 ${x - 2} 60`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const bars = doc.createElementNS(SVG, 'path');
    bars.setAttribute('d', d);
    svg.append(bars);
    const label = make(doc, '', 'span');
    label.textContent = digits;
    box.append(svg, label);
    return box;
}

/** 整册的合计。读不到成就数或时长的卡不算进去，一张都读不到就不显示那一格 */
function summarize(cards) {
    const sum = (pick) => {
        const values = cards.map(pick).filter((v) => Number.isFinite(v) && v > 0);
        return values.length ? values.reduce((a, b) => a + b, 0) : null;
    };
    const minutes = sum((card) => card.playtimeMin);
    return [
        [cards.length, STR.book.statsCards],
        [sum((card) => card.rare), STR.book.statsGold],
        [sum((card) => card.common), STR.book.statsSilver],
        [minutes && Math.round(minutes / 60), STR.book.statsHours],
    ].filter(([value]) => value != null);
}

/** 封底中下部：合计、第一张和最近一张、条码 */
function createBackCopy(doc, dated, cards, showStats) {
    const copy = make(doc, 'ac-cover__copy');
    if (showStats && cards.length) {
        const stats = make(doc, 'ac-cover__stats');
        for (const [value, label] of summarize(cards)) {
            const cell = make(doc, '');
            const number = make(doc, '', 'b');
            number.textContent = value.toLocaleString('en-US');
            const caption = make(doc, '', 'span');
            caption.textContent = label;
            cell.append(number, caption);
            stats.append(cell);
        }
        copy.append(stats);
    }
    if (dated.length) {
        const span = make(doc, 'ac-cover__span');
        const picks = dated.length > 1 ? [[STR.book.backFirst, dated[0]], [STR.book.backLatest, dated.at(-1)]] : [[STR.book.backFirst, dated[0]]];
        for (const [label, card] of picks) {
            const row = make(doc, '');
            for (const [tag, text] of [['span', label], ['b', card.name], ['time', formatCardDate(card.completedAt) ?? '']]) {
                const node = make(doc, '', tag);
                node.textContent = text;
                row.append(node);
            }
            span.append(row);
        }
        copy.append(span);
    }
    return copy;
}

const datedOf = (cards) => cards.filter((c) => Number.isFinite(c.completedAt) && c.completedAt > 0).sort((a, b) => a.completedAt - b.completedAt);
/** 海报墙的顺序：封面从最近打完的排起，封底从最早的排起；不够就循环着铺满 */
function wallCards(cards, face) {
    const dated = datedOf(cards);
    const newest = [...dated].reverse().concat(cards.filter((c) => !dated.includes(c)));
    const order = face === 'back' ? newest.reverse() : newest;
    return order.length ? Array.from({ length: WALL }, (_, i) => order[i % order.length]) : [];
}

/**
 * 把海报墙拼成一整张画布，排法和 .ac-cover__wall 的网格一样。
 * 合书时书板转过 90° 才露出外侧，24 张封面全挤在那一刻解码会顿一下，所以趁空先拼好。
 */
async function bakeWall(doc, cards, face, width, height, alive) {
    const win = doc.defaultView;
    const scale = Math.min(2, win.devicePixelRatio || 1);
    const canvas = doc.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const unit = height / 97.4; // 1cqh
    const w = width * 1.32;
    const h = height * 1.28;
    const cell = (w - unit * 4) / 5;
    const tall = cell * 1.5;
    ctx.scale(scale, scale);
    ctx.translate(width / 2, height / 2);
    ctx.rotate(((face === 'back' ? 9 : -9) * Math.PI) / 180);
    ctx.translate(-w / 2, -h / 2 - h * 0.03);
    ctx.imageSmoothingQuality = 'high';
    const picks = wallCards(cards, face);
    for (let i = 0; i < picks.length; i += 1) {
        const img = artImage(doc, picks[i].art?.capsule ?? [], '');
        img.loading = 'eager';
        if (!img.complete) await new Promise((resolve) => { img.addEventListener('load', resolve, { once: true }); win.setTimeout(resolve, 1500); });
        await img.decode?.().catch(() => {});
        if (!alive()) return null;
        const col = i % 5;
        const x = col * (cell + unit);
        const y = Math.floor(i / 5) * (tall + unit) - (col % 2 ? tall * 0.34 : 0);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(x, y, cell, tall, unit * 0.8);
        ctx.shadowColor = 'rgb(0 0 0 / 0.6)';
        ctx.shadowBlur = unit * 1.2 * scale;
        ctx.shadowOffsetY = unit * 0.6 * scale;
        ctx.fillStyle = '#0b0c10';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgb(255 255 255 / 0.16)';
        ctx.lineWidth = unit * 0.24;
        ctx.stroke();
        ctx.clip();
        if (img.naturalWidth) {
            // object-fit: cover
            const fit = Math.max(cell / img.naturalWidth, tall / img.naturalHeight);
            const [iw, ih] = [img.naturalWidth * fit, img.naturalHeight * fit];
            ctx.drawImage(img, x + (cell - iw) / 2, y + (tall - ih) / 2, iw, ih);
        }
        ctx.restore();
        await new Promise((resolve) => win.setTimeout(resolve, 8)); // 一次只拼一张，不占着主线程
    }
    return canvas;
}

/**
 * 封面 / 封底画。cards 是整册，owner 是署名；指针位置写在 --px / --py 上，烫金和高光跟着滑。
 * 会被裁掉的底图直接铺在 .ac-cover 上，字和纹样都在 .ac-cover__face 里：印刷导出时底图往外多铺一圈出血。
 */
export function createCoverArt(doc, { cards, owner, hinge = 'left', style, face = 'front', showStats = true, baked = null }) {
    const root = make(doc, 'ac-cover');
    root.dataset.cover = style;
    root.dataset.face = face;
    const dated = datedOf(cards);
    const panel = make(doc, 'ac-cover__face');

    if (style === 'wall') {
        let wall = baked;
        if (!wall) {
            wall = make(doc, 'ac-cover__wall');
            for (const card of wallCards(cards, face)) {
                const cell = make(doc, 'ac-cover__cell');
                cell.append(artImage(doc, card.art?.capsule ?? [], ''));
                wall.append(cell);
            }
        }
        root.append(wall, make(doc, 'ac-cover__scrim'));
    } else {
        const foil = make(doc, 'ac-cover__foil');
        foil.append(make(doc, '', 'i'));
        panel.append(foil);
    }
    const plate = make(doc, 'ac-cover__plate');
    const name = make(doc, 'ac-cover__name');
    name.textContent = STR.book.title;
    const sub = make(doc, 'ac-cover__sub');
    sub.textContent = STR.book.subtitle;
    if (face === 'front') {
        const medal = make(doc, 'ac-cover__medal');
        medal.append(make(doc, '', 'i'));
        plate.append(name, sub);
        const foot = make(doc, 'ac-cover__foot');
        const years = dated.length ? [dated[0], dated.at(-1)].map((c) => new Date(c.completedAt * 1000).getFullYear()) : null;
        for (const text of [owner?.persona, years && (years[0] === years[1] ? String(years[0]) : `${years[0]} – ${years[1]}`)]) {
            if (!text) continue;
            const node = make(doc, '', 'span');
            node.textContent = text;
            foot.append(node);
        }
        panel.append(medal, plate, foot);
    } else {
        const motto = make(doc, 'ac-cover__motto');
        motto.textContent = STR.book.backMotto;
        plate.append(name, sub);
        const base = make(doc, 'ac-cover__base');
        const first = dated.length ? formatCardDate(dated[0].completedAt).replace(/\D/g, '') : '';
        base.append(plate, createBarcode(doc, `${first}${String(cards.length).padStart(4, '0')}`));
        panel.append(motto, createBackCopy(doc, dated, cards, showStats), base);
    }
    root.append(panel, make(doc, `ac-cover__hinge ac-cover__hinge--${hinge}`), make(doc, 'ac-cover__light'));
    return root;
}

/**
 * @param {object} host
 *   book / board：真书的节点；pageOf(face) 是封面 / 封底盖住的那一页，blockOf(side) 是那一侧的书口
 *   behind()：封面盖着时要停用的节点（书页、年份标签）
 *   coverStyle() / getCards() / showStats / owner / sequential / reduceMotion / play(node, keyframes, options)（销毁时统一取消）
 *   later(fn, ms)
 */
export function createBookCover({ doc, book, board, pageOf, blockOf, behind, coverStyle, getCards, showStats, owner, sequential, reduceMotion, play, later, onRequestOpen }) {
    let face = 'front';
    let side = 1; // 合着的书在哪半边：1 右、-1 左。左开本的封面在右，封底在左
    const baked = new Map(); // face → { key, canvas }：趁空拼好的海报墙
    let node = null; // 合着或正在开合时才有
    let lid = null;
    let disposed = false;

    /** 拼好的海报墙还对得上现在的卡、窗口大小才用 */
    function wallKey(which) {
        return `${book.clientHeight}|${wallCards(getCards(), which).map((card) => card.art?.capsule?.[0] ?? card.appid).join('|')}`;
    }
    const warming = new Set();
    /** 停在书的两端时调用：趁空把这一头的海报墙拼好 */
    async function warm(which) {
        if (disposed || coverStyle() !== 'wall' || warming.has(which)) return;
        const key = wallKey(which);
        if (baked.get(which)?.key === key) return;
        warming.add(which);
        // 书板 786 × 1000，高是书的 97.4%
        const height = book.clientHeight * 0.974;
        const canvas = await bakeWall(doc, getCards(), which, height * 0.786, height, () => !disposed).catch(() => null);
        warming.delete(which);
        if (!canvas || disposed) return;
        canvas.className = 'ac-cover__baked';
        baked.set(which, { key, canvas });
    }

    function build(which) {
        face = which;
        side = (face === 'front') === sequential ? 1 : -1;
        node = make(doc, 'ac-shut');
        node.dataset.side = book.dataset.shutSide = side > 0 ? 'right' : 'left';
        book.dataset.shutFace = face;
        lid = make(doc, 'ac-shut__lid');
        const outer = make(doc, 'ac-shut__outer');
        outer.setAttribute('role', 'button');
        outer.tabIndex = 0;
        outer.setAttribute('aria-label', face === 'front' ? STR.book.coverOpen : STR.book.backOpen);
        const art = createCoverArt(doc, { cards: getCards(), owner, hinge: side > 0 ? 'left' : 'right', style: coverStyle(), face, showStats, baked: baked.get(face)?.key === wallKey(face) ? baked.get(face).canvas : null });
        outer.append(art);
        const inner = make(doc, 'ac-shut__inner');
        const pages = make(doc, 'ac-book__pages');
        const lining = pageOf(face).cloneNode(true);
        lining.append(make(doc, 'ac-shut__dim'));
        pages.append(lining);
        inner.append(board.cloneNode(true), blockOf(side > 0 ? 'left' : 'right').cloneNode(true), pages);
        inner.setAttribute('aria-hidden', 'true');
        inner.inert = true;
        lid.append(outer);
        for (const part of ['fore', 'head', 'tail']) lid.append(make(doc, `ac-shut__rim ac-shut__rim--${part}`));
        lid.append(inner);
        const hint = make(doc, 'ac-shut__hint');
        hint.textContent = face === 'front' ? STR.book.coverHint : STR.book.backHint;
        node.append(lid, hint);
        const gleam = (x, y) => {
            art.style.setProperty('--px', x.toFixed(3));
            art.style.setProperty('--py', y.toFixed(3));
        };
        outer.addEventListener('pointermove', (event) => {
            if (event.pointerType === 'touch' || reduceMotion?.matches) return;
            const box = outer.getBoundingClientRect();
            gleam(((event.clientX - box.left) / box.width) * 2 - 1, ((event.clientY - box.top) / box.height) * 2 - 1);
        });
        outer.addEventListener('pointerleave', () => gleam(0, 0));
        outer.addEventListener('click', (event) => {
            event.stopPropagation();
            if (book.dataset.shut === 'closed') onRequestOpen();
        });
        outer.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            if (book.dataset.shut === 'closed') onRequestOpen();
        });
        // 封面盖着的书页不能被 Tab 到，也读不到
        for (const item of behind()) item.inert = true;
        book.append(node);
    }
    function drop() {
        node?.remove();
        node = lid = null;
        delete book.dataset.shutSide;
        delete book.dataset.shutFace;
        for (const item of behind()) item.inert = false;
    }

    const away = () => `${-25 * side}% 0px`; // 合上的书挪到桌面正中
    const turned = () => -180 * side;

    /** 直接合上，不做动画（打开收藏册时就停在封面） */
    function shutNow(which = 'front') {
        if (disposed) return;
        if (node && face !== which) drop();
        if (!node) build(which);
        book.dataset.shut = 'closed';
    }
    /** 直接打开，不做动画（要跳到别的页、要入册时） */
    function openNow() {
        drop();
        delete book.dataset.shut;
    }

    /** 光从书里涌出来，带起一把金色微尘 */
    function glow() {
        const light = make(doc, 'ac-shut__glow');
        light.dataset.side = node.dataset.side;
        book.append(light);
        play(light, [{ opacity: 0 }, { opacity: 1, offset: 0.34 }, { opacity: 0 }], { duration: OPEN_MS * 1.15, delay: 130, easing: 'ease-out' }).then(() => light.remove());
        const unit = book.clientHeight / 100;
        const dust = make(doc, 'ac-shut__dust');
        dust.style.left = `${50 + 25 * side}%`;
        for (let i = 0; i < 20; i += 1) {
            const mote = make(doc, 'ac-intro__spark', 'i');
            const size = (0.8 + Math.random() * 1.7) * unit;
            mote.style.width = mote.style.height = `${size}px`;
            dust.append(mote);
            const x = (Math.random() - 0.5) * 62 * unit;
            const y = (Math.random() - 0.35) * 60 * unit;
            const rise = (14 + Math.random() * 26) * unit;
            play(mote, [
                { transform: `translate(${x}px, ${y}px) scale(.2) rotate(0deg)`, opacity: 0 },
                { transform: `translate(${x + (Math.random() - 0.5) * 8 * unit}px, ${y - rise * 0.5}px) scale(1) rotate(50deg)`, opacity: 0.95, offset: 0.35 },
                { transform: `translate(${x + (Math.random() - 0.5) * 16 * unit}px, ${y - rise}px) scale(.3) rotate(110deg)`, opacity: 0 },
            ], { duration: 900 + Math.random() * 800, delay: 300 + Math.random() * 420, easing: 'cubic-bezier(.2,.7,.3,1)' });
        }
        book.append(dust);
        later(() => dust.remove(), 2600);
    }

    /** 翻开封面。落定后 resolve */
    async function open() {
        if (!node || book.dataset.shut !== 'closed') return;
        if (reduceMotion?.matches) return openNow();
        const current = node;
        book.dataset.shut = 'swinging';
        play(book, [{ translate: away() }, { translate: '0% 0px' }], { duration: OPEN_MS * 0.9, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'backwards' });
        play(lid.querySelector('.ac-shut__dim'), [{ opacity: 0.85 }, { opacity: 0.5, offset: 0.6 }, { opacity: 0 }], { duration: OPEN_MS, easing: EASE_SWING });
        const swing = play(lid, [{ transform: 'rotateY(0deg)' }, { transform: `rotateY(${turned()}deg)` }], { duration: OPEN_MS, easing: EASE_SWING });
        glow();
        await swing;
        if (disposed || node !== current) return;
        openNow();
    }

    /** 合上，停在封面或封底 */
    async function close(which = 'front') {
        if (node || disposed) return;
        if (reduceMotion?.matches) return shutNow(which);
        build(which);
        const current = node;
        lid.style.transform = `rotateY(${turned()}deg)`;
        book.dataset.shut = 'swinging';
        void node.offsetWidth;
        // 封面图先解码、画好再起转；最多等一小会儿，慢的图转起来以后再补
        await Promise.race([
            Promise.all([...node.querySelectorAll('.ac-cover img')].map((img) => img.decode?.().catch(() => {}))),
            new Promise((resolve) => later(resolve, 220)),
        ]);
        await new Promise((resolve) => later(resolve, 34));
        if (disposed || node !== current) return;
        play(lid.querySelector('.ac-shut__dim'), [{ opacity: 0 }, { opacity: 0.6, offset: 0.45 }, { opacity: 0.85 }], { duration: CLOSE_MS, easing: EASE_SWING });
        play(book, [{ translate: '0% 0px' }, { translate: away() }], { duration: CLOSE_MS, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' });
        await play(lid, [{ transform: `rotateY(${turned()}deg)` }, { transform: 'rotateY(0deg)' }], { duration: CLOSE_MS, easing: 'cubic-bezier(.5,0,.42,1)' });
        if (disposed || node !== current) return;
        lid.style.removeProperty('transform');
        book.dataset.shut = 'closed';
        for (const anim of [...lid.getAnimations(), ...book.getAnimations()]) if (anim.playState === 'finished') anim.cancel();
    }

    return {
        open,
        close,
        warm,
        shutNow,
        openNow,
        focus: () => node?.querySelector('.ac-shut__outer')?.focus({ preventScroll: true }),
        get shut() { return !!node; },
        /** 合着时朝上的是哪一面：front / back；书开着是 null */
        get face() { return node ? face : null; },
        /** 换了卡或换了封面样式：重画一张。键盘焦点留在封面上 */
        refresh() {
            if (book.dataset.shut !== 'closed') return;
            const focused = node.contains(doc.activeElement);
            const which = face;
            drop();
            shutNow(which);
            if (focused) this.focus();
        },
        destroy() {
            disposed = true;
            baked.clear();
            drop();
        },
    };
}
