/**
 * 御三家和客人一起玩的几出小戏（MIT License）。
 *
 * 每一出都由一位客人和一只御三家当主角：御三家那只向 rig.borrow() 借来，演完还回去。
 * 只写「谁先动、谁接着动」，跑、跳、换表情的办法由 visitorpets.js（客人）和 pixelpets.js（御三家）给。
 * 中途客人要走、或者用户把宠物拎起来了，等待的那一步会抛出来，这一出就地结束。
 */

import { L, drawLayers } from './pixelpets.js';

const PROPS = {
    ball: { size: 5, palette: { r: '#f25c6b', w: '#fffaf2', b: '#4c9cf0', y: '#ffcf4a' }, rows: ['.rrw.', 'rrwwb', 'rwwbb', 'wyybb', '.yyb.'] },
    cookie: { size: 5, palette: { n: '#d99a55', N: '#7a4526', q: '#f0bd7d' }, rows: ['.qqq.', 'qnNnn', 'nnnNn', 'nNnnn', '.nnn.'] },
};
/** 两个人面对面站，中心相距多少 */
const SIDE = 52;

/**
 * 一出戏拿到的东西：
 *   g 客人，pet 御三家那只，others 场上另外几位客人，edge 往左最远能跑到哪儿（信封挡着就到信封为止）；
 *   wait / run / jump / pose / flip 让客人动，pet.walk / pet.pose / pet.hop 让御三家动；
 *   toss 扔东西，fx / burst 冒小图案。
 */
export const PLAYS = {
    /** 击掌：凑到跟前，蹲一下，一起跳起来 */
    async highFive({ g, pet, wait, pose, jump, fx, burst }) {
        await pet.walk(g.x + SIDE);
        pose(g, 'squash');
        pet.squash();
        await wait(190);
        pet.pose('happy', 900, 'left');
        pet.hop(-5.4);
        await Promise.all([jump(g, 24, 400), (async () => {
            await wait(170);
            burst(g.x + 48 + SIDE / 2, -52, 7);
            fx('glints', g.x + 40 + SIDE / 2, -58);
        })()]);
        pose(g, 'happy');
        pet.pose('happy', 1000, 'left');
        fx('pinkHeart', g.x + 43 + SIDE / 2, -52, { sway: 3 });
        await wait(1000);
    },

    /** 传球：来回颠五下，场上还有别的客人就一起传 */
    async ball({ g, pet, others, wait, pose, toss, flip, fx, burst, crowd }) {
        await pet.walk(g.x + SIDE + 22);
        const friend = others.find((o) => o.x < g.x && g.x - o.x < 150);
        const team = [pet, g, ...(friend ? [friend] : [])];
        const order = friend ? [0, 1, 2, 1, 0, 1, 2] : [0, 1, 0, 1, 0, 1];
        crowd('watch', 5200, 'left');
        pet.pose('happy', 500, 'left');
        // 客人用头上的封面顶球，封面也跟着颠一下
        const spot = (who) => ({ x: who.x + 48, y: who.hasCard ? -86 : -38 });
        for (let i = 1; i < order.length; i += 1) {
            const from = team[order[i - 1]];
            const to = team[order[i]];
            const flight = toss('ball', spot(from), spot(to), { height: i % 2 ? 22 : 30, duration: 560, spin: to.x > from.x ? 360 : -360 });
            for (const one of team) if (one !== pet && one !== from) pose(one, 'idle', { look: from.x > one.x ? 1 : -1 });
            await flight;
            if (to === pet) pet.squash();
            else {
                pose(to, 'squash');
                if (to.hasCard) flip(to, 7, false);
                to.face = team[order[i + 1] ?? order[i - 1]].x > to.x ? 1 : -1;
            }
            await wait(90);
            if (to === pet) pet.pose('happy', 420, 'left');
            else pose(to, 'happy');
        }
        // 最后一下顶到半空，啪地变成彩纸
        const last = team[order.at(-1)];
        await toss('ball', spot(last), { x: last.x + 48, y: -118 }, { height: 6, duration: 330, spin: 200, up: true });
        burst(last.x + 48, -114, 12);
        for (const one of team) if (one !== pet) pose(one, 'happy');
        pet.pose('wow', 900, 'left');
        fx('note', g.x + 40, -84);
        await wait(1100);
    },

    /** 你追我赶：客人先跑，御三家追；跑到头换过来追回来。左边还有客人就一窝蜂一起跑 */
    async chase({ g, pet, others, edge, wait, run, pose, puff }) {
        const home = g.x;
        const pack = others.filter((o) => o.x < home).map((who) => ({ who, home: who.x }));
        const room = Math.min(home, ...pack.map((one) => one.home)) - edge;
        const far = home - Math.min(190, room);
        if (home - far < 90) return false;
        const together = (shift) => Promise.all(pack.map(async (one, i) => {
            await wait(90 * (i + 1));
            await run(one.home - shift, one.who);
        }));
        await pet.walk(home + SIDE);
        pet.pose('startled', 420, 'left');
        g.face = 1;
        pose(g, 'wave');
        for (const one of pack) pose(one.who, 'idle', { look: 1 });
        await wait(520);
        puff(home + 60);
        // 里面的先跑，给后面的让路
        const flee = Promise.all([together(home - far), wait(pack.length ? 200 : 0).then(() => run(far))]);
        flee.catch(() => {});
        await wait(pack.length ? 420 : 230);
        await Promise.all([flee, pet.walk(far + SIDE + 8, 'fast')]);
        for (const one of pack) { one.who.face = 1; pose(one.who, 'happy'); }
        pose(g, 'squash');
        pet.squash();
        await wait(260);
        puff(far + 40);
        const back = pet.walk(home + SIDE + 6, 'fast');
        await wait(260);
        await Promise.all([back, run(home), together(0)]);
        for (const one of pack) { one.who.face = 1; pose(one.who, 'happy'); }
        g.face = 1;
        pose(g, 'happy');
        pet.pose('jiggle', 1000, 'left');
        await wait(1100);
        return true;
    },

    /** 看 TA 在玩什么：凑过来抬头看，客人把卡抛起来亮给它看，它举荧光棒打气 */
    async cheer({ g, pet, wait, pose, flip, fx }) {
        if (!g.hasCard) return false;
        await pet.walk(g.x + SIDE + 4);
        pose(g, 'idle', { look: 1 });
        pet.pose('wow', 1000, 'left', { sym: 'surprise' });
        await wait(520);
        pose(g, 'squash');
        await wait(110);
        pose(g, 'happy');
        flip(g, 26, true);
        fx('glints', g.x + 40, -84);
        await wait(720);
        pet.pose('cheerSticks', 2500, 'left');
        for (let i = 0; i < 3; i += 1) {
            fx('note', g.x + 34 + i * 10, -80, { sway: 4 });
            await wait(420);
            flip(g, 9, false);
            await wait(420);
        }
        return true;
    },

    /** 分零食：御三家自己先吃着，掰一块扔过去 */
    async snack({ g, pet, wait, pose, toss, bite, fx }) {
        await pet.walk(g.x + SIDE + 8);
        pose(g, 'idle', { look: 1 });
        pet.pose('wave', 700, 'left');
        await wait(480);
        await toss('cookie', { x: pet.x + 48, y: -30 }, { x: g.x + 48, y: -12 }, { height: 30, duration: 520, spin: -180 });
        pet.pose('donut', 2300, 'left');
        await bite(g, 'cookie');
        pose(g, 'happy');
        fx('heart', g.x + 42, -84, { sway: 4 });
        await wait(900);
    },
};

/** 每出戏的名字，按出场次数轮着来 */
export const PLAY_IDS = Object.keys(PLAYS);

/** 舞台上的小道具：扔、啃 */
export function createProps(host, { scale }) {
    const doc = host.ownerDocument;
    const live = new Set();

    const make = (name) => {
        const { size, palette, rows } = PROPS[name];
        const node = doc.createElement('div');
        node.className = 'ac-prop';
        const canvas = doc.createElement('canvas');
        canvas.width = canvas.height = Math.round(size * 3 * scale);
        canvas.style.width = canvas.style.height = `${size * 3}px`;
        node.append(canvas);
        host.append(node);
        live.add(node);
        const paint = (keep = size) => {
            const ctx = canvas.getContext('2d');
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            ctx.clearRect(0, 0, size * 3, size * 3);
            drawLayers(ctx, [L(-8, -17, rows.map((row) => '.'.repeat(size - keep) + row.slice(size - keep)))], palette);
        };
        paint();
        return { node, canvas, paint, half: size * 1.5, drop: () => { live.delete(node); node.remove(); } };
    };

    return {
        /** 沿抛物线从 from 扔到 to；up 表示只往上，不落下来 */
        toss(name, from, to, { height, duration, spin = 0, up = false }) {
            const prop = make(name);
            const x = (p) => `${(p.x - prop.half).toFixed(1)}px`;
            const y = (value) => `${(value + prop.half).toFixed(1)}px`;
            const peak = Math.min(from.y, to.y) - height;
            const across = prop.node.animate([{ transform: `translateX(${x(from)})` }, { transform: `translateX(${x(to)})` }], { duration, fill: 'forwards' });
            prop.canvas.animate(up
                ? [{ transform: `translateY(${y(from.y)}) rotate(0deg)`, easing: 'cubic-bezier(.2,.7,.4,1)' }, { transform: `translateY(${y(to.y)}) rotate(${spin}deg)` }]
                : [
                    { transform: `translateY(${y(from.y)}) rotate(0deg)`, easing: 'cubic-bezier(.25,.6,.5,1)' },
                    { transform: `translateY(${y(peak)}) rotate(${spin / 2}deg)`, offset: 0.5, easing: 'cubic-bezier(.5,0,.75,.4)' },
                    { transform: `translateY(${y(to.y)}) rotate(${spin}deg)` },
                ], { duration, fill: 'forwards' });
            return { finished: across.finished.catch(() => {}), drop: prop.drop };
        },
        /** 抱在手里，一口一口变小 */
        hold(name, at) {
            const prop = make(name);
            prop.node.style.transform = `translate(${at.x - prop.half}px, ${at.y + prop.half}px)`;
            return { bite: (left) => prop.paint(left), drop: prop.drop };
        },
        clear() {
            for (const node of live) node.remove();
            live.clear();
        },
    };
}
