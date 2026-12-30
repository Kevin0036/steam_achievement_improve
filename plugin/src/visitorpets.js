/**
 * 好友宠物串门（MIT License）。
 *
 * 好友开始玩游戏时，一只代表 TA 的小宠物从底栏后面探头、跳上来，跑到御三家旁边，
 * 头上顶着那款游戏的封面；TA 不玩了就挥挥手，跳回底栏后面。
 *
 * 只负责演：谁该来、谁该走由 friendwatch.js 决定，用 update() 交过来。
 * 位移全部交给 Web Animations（合成器跑，不占主线程），画布只在换姿势时重画；
 * 站着不动时每几秒才眨一次眼，窗口失焦后不再有新客人进场。
 */

import { CANVAS_W, CANVAS_H, drawLayers, inkScale } from './pixelpets.js';
import { PLAYS, PLAY_IDS, createProps } from './visitorplay.js';
import { dominantHue, hashOf, paletteOf, speciesOf, visitorLayers } from './visitorsprites.js';

export const MAX_GUESTS = 3;

const FRAME_MS = 95;
/** 相邻两位客人的间距，和离御三家最左一只的距离 */
const GAP = 62;
const TRIO_GAP = 74;
/** 完全藏进底栏后面要下沉多少（卡片顶到脚底） */
const HIDDEN_Y = 80;
const RUN_SPEED = 0.17;
/** 从底栏后面冒头的地方离落脚点多远 */
const RUN_IN = 230;
const RUN_OUT = 150;
const PLATE_MS = 5000;
/** 两出戏之间歇多久；刚进门的很快就会被拉去玩 */
const PLAY_GAP = [8000, 15000];
const PLAY_SOON_MS = 1600;
/** 只是上线、没在玩游戏的好友待多久 */
const ONLINE_STAY_MS = 40000;
const STOP = Symbol('stop');

const rand = (a, b) => a + Math.random() * (b - a);

/** 「玩了多久」只在亲眼看到 TA 开始玩的时候才说得出来 */
export function playedText(since, now = Date.now()) {
    if (!(since > 0)) return '';
    const minutes = Math.floor((now - since) / 60000);
    if (minutes < 1) return '刚开始玩';
    if (minutes < 60) return `玩了 ${minutes} 分钟`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest ? `玩了 ${hours} 小时 ${rest} 分` : `玩了 ${hours} 小时`;
}

/**
 * @param {HTMLElement} host  桌宠舞台
 * @param {object} options
 * @param {object} options.rig            御三家（mountDualMascotStage 的返回值）
 * @param {(info: object) => void} options.onOpen     点了客人
 * @param {(info: object) => void} options.onDismiss  右键送客
 * @param {(info: object) => void} options.onGone     客人自己走了（只上线的那种待够了时间）
 * @param {boolean} [options.autoPlay]    隔一会儿自己找御三家玩；测试时关掉
 */
export function mountVisitors(host, { rig = null, onOpen, onDismiss, onGone, autoPlay = true } = {}) {
    const doc = host.ownerDocument;
    const win = doc.defaultView;
    const reducedMotion = Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const scale = inkScale(win.devicePixelRatio);
    const guests = new Map();
    const hues = new Map();
    let wanted = [];
    let disposed = false;
    let parked = false;
    let blurred = false;
    /** 信封占住的位置 */
    let held = null;
    let pumping = false;
    /** 正在演的那一出 */
    let playing = false;
    let playTimer = null;
    let lastPlays = [];
    let gazeTimer = null;
    const props = createProps(host, { scale });

    const el = (tag, className, parent) => {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        parent?.append(node);
        return node;
    };

    /* ── 头像取色 ───────────────────────────────────────────────────────── */

    const hueOf = (info) => {
        const key = info.avatar || info.id;
        if (hues.has(key)) return hues.get(key);
        const spare = { hue: hashOf(info.id) % 360, gray: false };
        const task = !info.avatar ? Promise.resolve(spare) : new Promise((resolve) => {
            const img = new win.Image();
            const timer = setTimeout(() => resolve(spare), 2500);
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                clearTimeout(timer);
                try {
                    const cv = doc.createElement('canvas');
                    cv.width = cv.height = 24;
                    const ctx = cv.getContext('2d', { willReadFrequently: true });
                    ctx.drawImage(img, 0, 0, 24, 24);
                    resolve(dominantHue(ctx.getImageData(0, 0, 24, 24).data));
                } catch {
                    resolve(spare);
                }
            };
            img.onerror = () => { clearTimeout(timer); resolve(spare); };
            img.src = info.avatar;
        });
        hues.set(key, task);
        return task;
    };

    /* ── 画 ─────────────────────────────────────────────────────────────── */

    const draw = (g) => {
        const { layers, sink } = visitorLayers(g.species, g.pose, g.frame, { eyes: g.eyes, look: g.look, carrying: g.hasCard });
        const ctx = g.ctx;
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
        ctx.imageSmoothingEnabled = false;
        drawLayers(ctx, layers, g.palette, { mirror: g.face < 0, tyPx: sink });
        const ride = sink + (g.pose === 'squash' || (g.pose === 'sleep' && g.frame % 4 < 2) ? 3 : 0);
        if (ride !== g.ride) {
            g.ride = ride;
            g.holder.style.transform = ride ? `translateY(${ride}px)` : '';
        }
    };

    /** 换姿势。走路、挥手这些有多帧的自己按拍重画，其余画一次就停 */
    const pose = (g, name, extra = {}) => {
        clearInterval(g.timer);
        g.timer = null;
        g.pose = name;
        g.frame = 0;
        g.eyes = extra.eyes ?? 'open';
        g.look = extra.look ?? 0;
        g.card.toggleAttribute('data-walking', name === 'walk');
        draw(g);
        if (['walk', 'wave', 'happy', 'sleep'].includes(name) && !reducedMotion) {
            g.timer = setInterval(() => { g.frame += 1; draw(g); }, name === 'walk' ? FRAME_MS : name === 'sleep' ? 720 : FRAME_MS * 1.7);
        }
    };

    const place = (g, x) => {
        g.x = Math.round(x);
        g.el.style.transform = `translate3d(${g.x}px,0,0)`;
    };

    /* ── 演一段：换一段新的，旧的自己停下 ─────────────────────────────────── */

    const perform = (g, script) => {
        const token = (g.token += 1);
        const alive = () => !disposed && g.token === token;
        const check = () => { if (!alive()) throw STOP; };
        const wait = async (ms) => {
            await new Promise((resolve) => setTimeout(resolve, ms));
            check();
        };
        const play = async (node, frames, options, owner = g) => {
            const animation = node.animate?.(frames, options);
            if (animation) {
                owner.animations.add(animation);
                // 窗口最小化时动画时间不走，别让这一段永远等下去
                await Promise.race([
                    animation.finished.catch(() => {}),
                    new Promise((resolve) => setTimeout(resolve, options.duration + 600)),
                ]);
                owner.animations.delete(animation);
            }
            check();
        };
        const lift = (from, to, duration, easing = 'cubic-bezier(.3,.7,.3,1)') => {
            g.body.style.transform = to ? `translateY(${to}px)` : '';
            return play(g.body, [{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }], { duration, easing });
        };
        const run = async (to, who = g) => {
            const from = who.x;
            const distance = Math.abs(to - from);
            if (distance < 3) return;
            who.face = to > from ? 1 : -1;
            pose(who, 'walk');
            place(who, to);
            await play(who.el, [
                { transform: `translate3d(${from}px,0,0)`, easing: 'cubic-bezier(.45,0,.7,1)' },
                { transform: `translate3d(${from + (to - from) * 0.12}px,0,0)`, offset: 0.17 },
                { transform: `translate3d(${to}px,0,0)` },
            ], { duration: Math.max(260, distance / RUN_SPEED) }, who);
        };
        return (async () => {
            try {
                await script({ wait, play, lift, run, alive });
                return true;
            } catch (err) {
                if (err !== STOP) throw err;
                return false;
            }
        })();
    };

    const halt = (g) => {
        g.token += 1;
        clearInterval(g.timer);
        g.timer = null;
        for (const animation of g.animations) animation.cancel();
        g.animations.clear();
    };

    /** 半路叫停：就停在眼睛看到的那个位置，不要一下闪到终点 */
    const freeze = (g) => {
        const at = new win.DOMMatrixReadOnly(win.getComputedStyle(g.el).transform).m41;
        halt(g);
        place(g, at);
    };

    /** 惯性：跑着停下时头上的卡往前倒一下再晃回来 */
    const cardLurch = (g, dir) => g.card.animate?.([
        { transform: `rotate(${dir * 3}deg)` },
        { transform: `rotate(${dir * 17}deg)`, offset: 0.24 },
        { transform: `rotate(${dir * -8}deg)`, offset: 0.52 },
        { transform: `rotate(${dir * 4}deg)`, offset: 0.76 },
        { transform: 'rotate(0deg)' },
    ], { duration: 780, easing: 'ease-in-out' });

    const cardHop = (g, height, extra = '') => g.card.animate?.([
        { transform: 'translateY(0) rotateY(0deg)', easing: 'cubic-bezier(.2,.7,.4,1)' },
        { transform: `translateY(${-height}px) rotateY(${extra ? 180 : 0}deg)`, offset: 0.46, easing: 'cubic-bezier(.6,0,.8,.4)' },
        { transform: `translateY(0) rotateY(${extra ? 360 : 0}deg)`, offset: 0.9 },
        { transform: `translateY(0) rotateY(${extra ? 360 : 0}deg)` },
    ], { duration: extra ? 620 : 420 });

    /* ── 站哪儿 ─────────────────────────────────────────────────────────── */

    const stageWidth = () => host.clientWidth || 420;

    /** 从御三家左边开始往左排，找一个和别人都不挨着的位置 */
    const freeSpot = (self) => {
        const trio = rig?.positions?.() ?? [stageWidth() - 90];
        const others = [...guests.values()].filter((g) => g !== self && g.state !== 'leaving').map((g) => g.goal ?? g.x);
        if (held != null) others.push(held);
        const limit = Math.max(0, stageWidth() - CANVAS_W);
        const first = Math.min(...trio, limit) - TRIO_GAP;
        for (let x = first; x >= 4; x -= 6) {
            if (others.every((o) => Math.abs(o - x) >= GAP)) return x;
        }
        return null;
    };

    const roomFor = () => {
        const trio = rig?.positions?.() ?? [stageWidth() - 90];
        return Math.max(0, Math.min(MAX_GUESTS, Math.floor((Math.min(...trio) - TRIO_GAP - 4) / GAP) + 1 - (held == null ? 0 : 1)));
    };

    /* ── 名牌 ───────────────────────────────────────────────────────────── */

    const writePlate = (g) => {
        const { info } = g;
        g.plateName.textContent = info.name;
        g.plateGame.textContent = info.game || (info.mode === 'online' ? '刚上线' : '');
        g.plateGame.toggleAttribute('data-online', !info.game);
        g.plateHint.textContent = [info.game ? playedText(info.since) : '', '点一下聊天', '右键送客'].filter(Boolean).join('　');
        if (g.plateAvatar.getAttribute('src') !== (info.avatar || '')) {
            if (info.avatar) g.plateAvatar.src = info.avatar;
            else g.plateAvatar.removeAttribute('src');
        }
        g.plate.style.setProperty('--guest', g.palette.accent);
    };

    const showPlate = (g, hovered = false) => {
        for (const other of guests.values()) if (other !== g) hidePlate(other);
        writePlate(g);
        clearTimeout(g.plateTimer);
        g.plate.toggleAttribute('data-hover', hovered);
        const width = g.plate.offsetWidth;
        const x = Math.max(6, Math.min(stageWidth() - width - 6, (g.goal ?? g.x) + CANVAS_W / 2 - width / 2));
        g.plate.style.left = `${Math.round(x)}px`;
        g.plate.setAttribute('data-show', '');
        if (!hovered) g.plateTimer = setTimeout(() => hidePlate(g), PLATE_MS);
    };

    const hidePlate = (g) => {
        clearTimeout(g.plateTimer);
        g.plate.removeAttribute('data-show');
    };

    /* ── 头上的卡 ───────────────────────────────────────────────────────── */

    const setCard = (g, info) => {
        g.hasCard = Boolean(info.game);
        g.el.toggleAttribute('data-card', g.hasCard);
        g.card.replaceChildren();
        if (!g.hasCard) return;
        const letter = el('span', 'ac-guest__letter', g.card);
        letter.textContent = [...info.game][0] ?? '';
        const urls = [...(info.art ?? [])];
        if (!urls.length) return;
        const img = el('img', 'ac-guest__art', g.card);
        img.alt = '';
        img.draggable = false;
        const next = () => {
            const url = urls.shift();
            if (url) img.src = url;
            else img.remove();
        };
        img.addEventListener('error', next);
        next();
    };

    /* ── 一位客人 ───────────────────────────────────────────────────────── */

    const build = (info, tone) => {
        const species = info.species || speciesOf(info.id);
        const g = {
            id: info.id, info, species, palette: paletteOf(tone, species),
            x: 0, goal: null, face: 1, pose: 'idle', frame: 0, eyes: 'open', look: 0, ride: 0,
            state: 'arriving', token: 0, timer: null, plateTimer: null, animations: new Set(), hasCard: false,
        };
        g.el = el('div', 'ac-guest', null);
        g.el.dataset.guest = info.id;
        g.el.style.setProperty('--guest', g.palette.accent);
        g.el.style.setProperty('--guest-deep', g.palette.s);
        g.body = el('div', 'ac-guest__body', g.el);
        g.holder = el('div', 'ac-guest__holder', g.body);
        g.card = el('div', 'ac-guest__card', g.holder);
        const canvas = el('canvas', 'ac-guest__canvas', g.body);
        canvas.width = Math.round(CANVAS_W * scale);
        canvas.height = Math.round(CANVAS_H * scale);
        g.canvas = canvas;
        g.ctx = canvas.getContext('2d');
        g.hit = el('div', 'ac-guest__hit', g.body);

        g.plate = el('div', 'ac-guest-plate', host);
        g.plateAvatar = el('img', 'ac-guest-plate__avatar', g.plate);
        g.plateAvatar.alt = '';
        const lines = el('div', 'ac-guest-plate__lines', g.plate);
        g.plateName = el('b', '', lines);
        g.plateGame = el('span', '', lines);
        g.plateHint = el('small', '', lines);

        g.hit.addEventListener('pointerenter', () => showPlate(g, true));
        g.hit.addEventListener('pointerleave', () => hidePlate(g));
        g.hit.addEventListener('click', () => {
            if (g.state === 'leaving') return;
            if (g.state === 'home') perform(g, async ({ wait }) => {
                pose(g, 'happy');
                cardHop(g, 12);
                await wait(900);
                rest(g);
            });
            onOpen?.(g.info);
        });
        g.hit.addEventListener('contextmenu', (event) => {
            event.preventDefault();
            if (g.state === 'leaving') return;
            onDismiss?.(g.info);
            leave(g);
        });
        setCard(g, info);
        host.append(g.el);
        return g;
    };

    const remove = (g) => {
        halt(g);
        clearTimeout(g.plateTimer);
        g.canvas.width = g.canvas.height = 0;
        g.el.remove();
        g.plate.remove();
        if (guests.get(g.id) === g) guests.delete(g.id);
    };

    /** 站着：大多数时候只是眨眼，偶尔看看旁边，更偶尔把头上的卡抛起来转一圈再接住 */
    const rest = (g) => {
        g.state = 'home';
        g.face = 1;
        pose(g, 'idle');
        perform(g, async ({ wait, run }) => {
            // 玩到一半被打断的，先跑回自己的位置
            if (g.goal != null && Math.abs(g.goal - g.x) > 6) {
                await run(g.goal);
                g.face = 1;
                pose(g, 'idle');
            }
            const until = g.info.mode === 'online' ? (g.leaveAt ??= Date.now() + ONLINE_STAY_MS) : Infinity;
            for (;;) {
                await wait(rand(2400, 5200));
                if (Date.now() > until) {
                    onGone?.(g.info);
                    leave(g);
                    return;
                }
                if (blurred || parked) continue;
                // 御三家打盹了，客人也跟着睡
                if (rig?.dozing?.()) {
                    pose(g, 'sleep');
                    while (rig.dozing()) {
                        rig.fx(Math.random() < 0.5 ? 'zSmall' : 'zBig', g.x + 58, -40, { vx: 0.4, vy: -0.9, sway: 2, maxLife: 14 });
                        for (let i = 0; i < 4 && rig.dozing(); i += 1) await wait(420);
                    }
                    pose(g, 'happy');
                    cardHop(g, 10);
                    await wait(800);
                    pose(g, 'idle');
                    schedulePlay(2500);
                    continue;
                }
                // 御三家挤到身上来了：让一让
                if (!playing && (rig?.positions?.() ?? []).some((x) => Math.abs(x - g.x) < 40)) {
                    const spot = freeSpot(g);
                    if (spot != null && Math.abs(spot - g.x) > 20) {
                        g.goal = spot;
                        await run(spot);
                        g.face = 1;
                        pose(g, 'idle');
                        continue;
                    }
                }
                const dice = Math.random();
                if (dice < 0.62) {
                    pose(g, 'idle', { eyes: 'shut' });
                    await wait(130);
                } else if (dice < 0.86) {
                    pose(g, 'idle', { look: dice < 0.74 ? -1 : 1 });
                    await wait(900);
                } else if (g.hasCard && !reducedMotion) {
                    pose(g, 'squash');
                    await wait(110);
                    pose(g, 'happy');
                    cardHop(g, 24, 'spin');
                    await wait(570);
                    pose(g, 'squash');
                    await wait(120);
                }
                pose(g, 'idle');
            }
        });
    };

    const arrive = (g) => {
        const spot = freeSpot(g);
        if (spot == null) {
            remove(g);
            return Promise.resolve();
        }
        g.goal = spot;
        guests.set(g.id, g);
        if (reducedMotion) {
            place(g, spot);
            rest(g);
            showPlate(g);
            return Promise.resolve();
        }
        const from = Math.max(4, spot - RUN_IN - rand(0, 40));
        return perform(g, async ({ wait, play, lift, run }) => {
            g.el.dataset.behind = '';
            place(g, from);
            pose(g, 'idle');
            // 先冒出头上的卡，再露出眼睛，左右看看
            await lift(HIDDEN_Y, 40, 460);
            await wait(260);
            await lift(40, 12, 340);
            pose(g, 'idle', { look: -1 });
            await wait(330);
            pose(g, 'idle', { look: 1 });
            await wait(380);
            pose(g, 'squash');
            await wait(110);
            // 跳上来
            pose(g, 'air');
            g.body.style.transform = '';
            await play(g.body, [
                { transform: 'translateY(12px)', easing: 'cubic-bezier(.2,.7,.4,1)' },
                { transform: 'translateY(-20px)', offset: 0.55, easing: 'cubic-bezier(.6,0,.9,.5)' },
                { transform: 'translateY(0)' },
            ], { duration: 430 });
            delete g.el.dataset.behind;
            rig?.puff?.(g.x + CANVAS_W / 2);
            pose(g, 'squash');
            await wait(110);
            await run(spot);
            rig?.puff?.(g.x + CANVAS_W / 2 + 14);
            if (g.hasCard) cardLurch(g, 1);
            pose(g, 'squash');
            await wait(120);
            showPlate(g);
            rig?.greet?.(g.x);
            pose(g, 'wave');
            await wait(1700);
            rest(g);
            schedulePlay(PLAY_SOON_MS);
        });
    };

    const leave = (g) => {
        if (g.state === 'leaving') return g.leaving;
        freeze(g);
        g.state = 'leaving';
        hidePlate(g);
        if (reducedMotion || parked) {
            remove(g);
            return Promise.resolve();
        }
        // 还在底栏后面探头就走了：缩回去就行
        const hidden = g.el.dataset.behind !== undefined;
        g.leaving = perform(g, async ({ wait, play, run }) => {
            if (!hidden) {
                pose(g, 'wave');
                await wait(1150);
                await run(Math.max(4, g.x - RUN_OUT));
                pose(g, 'squash');
                await wait(110);
                g.el.dataset.behind = '';
            }
            pose(g, 'air');
            g.body.style.transform = `translateY(${HIDDEN_Y}px)`;
            await play(g.body, [
                { transform: `translateY(${hidden ? 12 : 0}px)`, easing: 'cubic-bezier(.2,.7,.4,1)' },
                { transform: `translateY(${hidden ? 8 : -18}px)`, offset: 0.34, easing: 'cubic-bezier(.5,0,.9,.6)' },
                { transform: `translateY(${HIDDEN_Y}px)` },
            ], { duration: 560 });
            remove(g);
        });
        return g.leaving;
    };

    /** 换了一款游戏：卡抛起来，转到侧面时换成新的 */
    const swap = (g, info) => {
        const before = g.hasCard;
        g.info = info;
        if (g.state !== 'home' || reducedMotion) {
            setCard(g, info);
            draw(g);
            return;
        }
        perform(g, async ({ wait, play }) => {
            pose(g, 'happy');
            if (before) {
                await play(g.card, [
                    { transform: 'translateY(0) rotateY(0)' },
                    { transform: 'translateY(-26px) rotateY(90deg)' },
                ], { duration: 260, easing: 'cubic-bezier(.2,.7,.4,1)' });
            }
            setCard(g, info);
            await play(g.card, [
                { transform: 'translateY(-26px) rotateY(-90deg)' },
                { transform: 'translateY(0) rotateY(0)' },
            ], { duration: 280, easing: 'cubic-bezier(.6,0,.8,.4)' });
            pose(g, 'squash');
            showPlate(g);
            await wait(130);
            rest(g);
        });
    };

    /* ── 和御三家一起玩 ─────────────────────────────────────────────────── */

    const homeGuests = () => [...guests.values()].filter((g) => g.state === 'home');

    const leapFrames = (height) => [
        { transform: 'translateY(0)', easing: 'cubic-bezier(.2,.7,.4,1)' },
        { transform: `translateY(${-height}px)`, offset: 0.48, easing: 'cubic-bezier(.6,0,.8,.4)' },
        { transform: 'translateY(0)' },
    ];

    /**
     * 演一出。
     * @param {{guest?: object, petId?: string, id?: string}} choice  不指定就自己挑
     * @returns {Promise<boolean>} 演成了没有
     */
    const startPlay = async ({ guest = null, petId, id } = {}) => {
        const pool = homeGuests();
        if (playing || !pool.length || !awake() || reducedMotion || rig?.dozing?.()) return false;
        // 多数时候找离御三家最近的，偶尔轮到里面的
        const g = guest ?? (Math.random() < 0.55 ? pool.sort((a, b) => b.x - a.x)[0] : pool[Math.floor(Math.random() * pool.length)]);
        const pet = rig?.borrow?.(g.x, petId);
        if (!pet) return false;
        playing = true;
        const names = id ? [id] : PLAY_IDS.filter((name) => !lastPlays.includes(name)).sort(() => Math.random() - 0.5);
        const cast = pool.filter((other) => other !== g);
        const borrowed = new Set();
        let done = false;
        // 开演了，挂着的名牌先收起来，鼠标正停着的那块除外
        for (const one of guests.values()) if (!one.plate.hasAttribute('data-hover')) hidePlate(one);
        hidePlate(g);
        g.state = 'playing';
        try {
            done = await perform(g, async (stage) => {
                const check = () => { if (!pet.free()) throw STOP; };
                const wait = async (ms) => { await stage.wait(ms); check(); };
                const thrown = async (toss) => {
                    try {
                        await toss.finished;
                    } finally {
                        toss.drop();
                    }
                    await wait(0);
                };
                /** 把场上另一位客人也叫来：先让它停下自己的事。它要走了就叫不动 */
                const call = (who) => {
                    if (who === g || (borrowed.has(who) && who.state === 'playing')) return true;
                    if (who.state !== 'home') return false;
                    freeze(who);
                    borrowed.add(who);
                    who.state = 'playing';
                    hidePlate(who);
                    return true;
                };
                const runAs = async (to, who = g) => {
                    if (!call(who)) return;
                    await stage.run(to, who);
                    check();
                };
                // 御三家在右边。轮到里面那位时，先和最外面的换个位置，免得隔着人玩
                const front = cast.filter((other) => other.state === 'home' && other.x > g.x).sort((a, b) => b.x - a.x)[0];
                if (front) {
                    const [inner, outer] = [g.x, front.x];
                    g.goal = outer;
                    front.goal = inner;
                    pose(g, 'squash');
                    await wait(120);
                    await Promise.all([runAs(outer), runAs(inner, front)]);
                    g.face = 1;
                    pose(g, 'happy');
                    if (front.state === 'playing') rest(front);
                    borrowed.delete(front);
                    await wait(260);
                }
                const context = {
                    g, pet, wait, edge: held != null && held < g.x ? held + GAP : 6, puff: rig.puff, fx: rig.fx, burst: rig.burst, crowd: pet.crowd,
                    get others() { return cast.filter((other) => other.state === 'home' || borrowed.has(other)); },
                    pose(who, name, extra) { if (call(who)) pose(who, name, extra); },
                    run: runAs,
                    async jump(who, height, duration) { pose(who, 'air'); await stage.play(who.body, leapFrames(height), { duration }); check(); },
                    flip: (who, height, spin) => cardHop(who, height, spin ? 'spin' : ''),
                    toss: (name, from, to, options) => thrown(props.toss(name, from, to, options)),
                    async bite(who, name) {
                        const food = props.hold(name, { x: who.x + 48, y: -12 });
                        try {
                            for (const left of [5, 4, 2, 1]) {
                                food.bite(left);
                                pose(who, 'squash');
                                await wait(150);
                                pose(who, 'idle', { eyes: 'happy' });
                                await wait(260);
                            }
                        } finally {
                            food.drop();
                        }
                    },
                };
                for (const name of names) {
                    if ((await PLAYS[name](context)) === false) continue;
                    lastPlays = [...lastPlays, name].slice(-3);
                    break;
                }
            });
        } finally {
            playing = false;
            props.clear();
            for (const one of [g, ...borrowed]) {
                if (one.state !== 'playing') continue;
                freeze(one);
                rest(one);
            }
            await pet.release();
        }
        return done;
    };

    const schedulePlay = (ms) => {
        clearTimeout(playTimer);
        if (disposed || reducedMotion || !autoPlay || !rig?.borrow) return;
        playTimer = setTimeout(async () => {
            const played = await startPlay().catch((err) => { console.warn('[成就收藏册 · 串门]', err); return false; });
            // 御三家正忙：过一会儿再来问
            if (homeGuests().length) schedulePlay(played ? rand(...PLAY_GAP) : 2200);
        }, ms ?? rand(...PLAY_GAP));
    };

    /** 用户拎起一只御三家：客人的眼睛跟着它走；放到谁旁边，就和谁玩 */
    const onGrab = (event) => {
        if (!event.target.closest?.('[data-mascot-id]') || gazeTimer || reducedMotion) return;
        let last = null;
        gazeTimer = setInterval(() => {
            const pet = rig?.aloft?.() ?? null;
            if (!pet) {
                if (!last && ++idleLooks < 40) return;
                clearInterval(gazeTimer);
                gazeTimer = null;
                idleLooks = 0;
                if (!last || disposed) return;
                const dropped = last;
                const near = homeGuests().sort((a, b) => Math.abs(a.x - dropped.x) - Math.abs(b.x - dropped.x))[0];
                for (const g of homeGuests()) pose(g, 'idle');
                if (near && Math.abs(near.x - dropped.x) < 90) {
                    // 等它落稳
                    setTimeout(() => { startPlay({ guest: near, petId: dropped.id }).then((ok) => { if (ok) schedulePlay(); }); }, 420);
                }
                return;
            }
            last = pet;
            for (const g of homeGuests()) {
                const look = Math.abs(pet.x - g.x) < 14 ? 0 : pet.x > g.x ? 1 : -1;
                if (g.pose !== 'idle' || g.look !== look) pose(g, 'idle', { look });
            }
        }, 130);
    };
    let idleLooks = 0;
    host.addEventListener('pointerdown', onGrab, true);

    /* ── 进出排队：一位进来站定了，下一位才冒头 ───────────────────────────── */

    const awake = () => !disposed && !parked && !blurred && !doc.hidden;

    const pump = () => {
        if (pumping || disposed) return;
        pumping = true;
        (async () => {
            while (awake()) {
                const room = roomFor();
                const list = wanted.slice(0, room);
                const extra = [...guests.values()].find((g) => g.state !== 'leaving' && !list.some((w) => w.id === g.id));
                if (extra) {
                    leave(extra);
                    await new Promise((resolve) => setTimeout(resolve, 500));
                    continue;
                }
                const info = list.find((w) => !guests.has(w.id));
                if (!info) break;
                const tone = await hueOf(info);
                if (!awake() || guests.has(info.id) || !wanted.some((w) => w.id === info.id)) continue;
                await arrive(build(info, tone));
            }
        })().catch((err) => console.warn('[成就收藏册 · 串门]', err)).finally(() => { pumping = false; });
    };

    const onBlur = () => { blurred = true; };
    const onFocus = () => { blurred = false; pump(); };
    const onVisible = () => { if (!doc.hidden) pump(); };
    win.addEventListener('blur', onBlur);
    win.addEventListener('focus', onFocus);
    doc.addEventListener('visibilitychange', onVisible);

    return {
        /** @param {Array<{id:string, name:string, avatar:string, mode:'game'|'online', game:string, appid:number, art:string[], since:number}>} list 按优先顺序 */
        update(list) {
            if (disposed) return;
            wanted = list;
            for (const info of list) {
                const g = guests.get(info.id);
                if (!g || g.state === 'leaving') continue;
                if (g.info.key !== info.key) swap(g, info);
                else g.info = info;
            }
            pump();
        },
        /** 给信封找个空位，并占住它；null 是让出来 */
        spot: () => freeSpot(null),
        hold(x) { held = x; pump(); },
        /** 正在场上的客人 */
        present: () => [...guests.values()].filter((g) => g.state !== 'leaving').map((g) => g.id),
        /** 御三家举杯庆祝时，客人跟着跳起来 */
        cheer() {
            if (reducedMotion || !awake()) return;
            for (const g of guests.values()) if (!g.plate.hasAttribute('data-hover')) hidePlate(g);
            homeGuests().forEach((g, i) => perform(g, async ({ wait, play }) => {
                await wait(i * 120);
                for (let k = 0; k < 3; k += 1) {
                    pose(g, 'happy');
                    if (k === 0) cardHop(g, 24, 'spin');
                    await play(g.body, leapFrames(20 - k * 4), { duration: 460 });
                    if (k === 0) rig?.burst?.(g.x + CANVAS_W / 2, -64, 7);
                }
                rest(g);
            }));
        },
        /** 已经站定的有几位 */
        ready: () => homeGuests().length,
        /** 让它们现在就玩一出（预览和测试用）。index 是从右往左数的第几位客人 */
        play: ({ index, ...choice } = {}) => startPlay({
            ...choice,
            guest: index == null ? null : homeGuests().sort((a, b) => b.x - a.x)[index] ?? null,
        }),
        /** 舞台宽度变了：挤到的客人挪一挪 */
        relayout() {
            for (const g of guests.values()) {
                if (g.state !== 'home') continue;
                const trio = rig?.positions?.() ?? [];
                if (g.x <= stageWidth() - CANVAS_W && trio.every((x) => x - g.x >= GAP)) continue;
                const spot = freeSpot(g);
                if (spot == null) { leave(g); continue; }
                g.goal = spot;
                place(g, spot);
            }
            pump();
        },
        park() {
            parked = true;
            // 看不见的时候不演：在路上的直接站好，要走的直接走
            for (const g of [...guests.values()]) {
                hidePlate(g);
                if (g.state === 'leaving') { remove(g); continue; }
                if (g.state === 'arriving' || g.state === 'playing') {
                    props.clear();
                    halt(g);
                    delete g.el.dataset.behind;
                    g.body.style.transform = '';
                    place(g, g.goal);
                    rest(g);
                }
            }
        },
        resume() {
            parked = false;
            pump();
            if (homeGuests().length) schedulePlay(3000);
        },
        dispose() {
            disposed = true;
            clearTimeout(playTimer);
            clearInterval(gazeTimer);
            host.removeEventListener('pointerdown', onGrab, true);
            props.clear();
            win.removeEventListener('blur', onBlur);
            win.removeEventListener('focus', onFocus);
            doc.removeEventListener('visibilitychange', onVisible);
            for (const g of [...guests.values()]) remove(g);
        },
    };
}
