/**
 * 串门的小宠物：六种造型的像素图层和配色（MIT License，原创像素）。
 *
 * 和御三家共用同一张 32×28 的像素网格（见 pixelpets.js），身子小一圈，一眼看得出是客人。
 * 造型由好友的账号决定，每次来都是同一只；颜色取自 TA 的头像。
 */

import { L, SHARED_COLORS } from './pixelpets.js';

const BODY = L(3, 2, [
    '.qqqqqqqq.',
    'q########q',
    '##########',
    '##########',
    '##########',
    's########s',
]);
/** 落地、起跳前压扁的一拍 */
const BODY_LOW = L(2, 3, [
    '.qqqqqqqqqq.',
    '############',
    '############',
    '############',
    's##########s',
]);

const LEGS = {
    stand: ['.##....##.', '.##....##.'],
    a: ['.##....##.', '.##.......'],
    b: ['.##....##.', '.......##.'],
    tuck: ['.##....##.'],
};

const EYES = {
    open: ['o....o', 'o....o'],
    shut: ['......', 'oo..oo'],
    happy: ['.o..o.', 'o....o'],
};

/**
 * 每种造型：
 *   back 画在身子后面（尾巴），front 画在身子上（耳朵、脸），eyes 眼睛的位置，feet 脚的颜色。
 */
const SPECIES = {
    bunny: {
        label: '小兔',
        back: [L(1, 6, ['ww', 'ww'])],
        front: [
            L(2, -3, ['.q........q.', '##........##', '#i........i#', '#i........i#', '#i........i#', '.##......##.']),
            L(6, 5, ['wppw', 'wwww']),
        ],
        eyes: [5, 3],
        blush: [],
    },
    fox: {
        label: '小狐狸',
        back: [L(-2, 2, ['.ww..', 'wwq..', '###..', '####.', '.####', '..###'])],
        front: [
            L(3, 0, ['#........#', '##......##']),
            L(4, 1, ['i......i']),
            L(3, 5, ['ww......ww', 'www.oo.www', '.wwwwwwww.']),
        ],
        eyes: [5, 3],
        blush: [],
    },
    bear: {
        label: '小熊',
        back: [],
        front: [
            L(2, 0, ['.##......##.', '####....####', '#i#......#i#']),
            L(6, 5, ['iooi', 'iiii']),
        ],
        eyes: [5, 3],
        blush: [L(4, 5, ['p......p'])],
    },
    duck: {
        label: '小鸭',
        back: [L(1, 4, ['#..', '##.', '.##'])],
        front: [
            L(5, 5, ['.aaaa.', 'aAAAAa']),
        ],
        eyes: [5, 3],
        blush: [L(4, 5, ['p......p'])],
        feet: 'a',
    },
    frog: {
        label: '小青蛙',
        back: [],
        front: [
            L(3, 0, ['.qq....qq.', '####..####', '####..####']),
            L(5, 5, ['s....s', '.ssss.']),
        ],
        eyes: [4, 1],
        eyeShapes: {
            open: ['wo....ow', 'wo....ow'],
            shut: ['........', 'oo....oo'],
            happy: ['.o....o.', 'o.o..o.o'],
        },
        blush: [L(3, 4, ['p........p'])],
    },
    penguin: {
        label: '小企鹅',
        back: [],
        front: [
            L(4, 3, ['www..www', 'wwwwwwww', 'wwwwwwww', 'wwwwwwww', '.wwwwww.']),
            L(7, 5, ['aa']),
        ],
        eyes: [5, 3],
        blush: [L(4, 5, ['p......p'])],
        feet: 'a',
    },
};

export const SPECIES_IDS = Object.keys(SPECIES);
export const speciesLabel = (id) => SPECIES[id]?.label ?? '';

/** 两只小手。up 扶着头顶的卡，wave 是右手招呼 */
const HANDS = {
    down: [L(2, 5, ['#', 's']), L(13, 5, ['#', 's'])],
    up: [L(1, 3, ['#.', '##']), L(13, 3, ['.#', '##'])],
    waveA: [L(2, 5, ['#', 's']), L(13, 2, ['.#', '##', '#.'])],
    waveB: [L(2, 5, ['#', 's']), L(13, 3, ['..#', '###'])],
};

/**
 * @param {string} species
 * @param {'idle'|'walk'|'wave'|'happy'|'squash'|'air'|'sleep'} pose
 * @param {number} tick   动画拍
 * @param {{eyes?: 'open'|'shut'|'happy', look?: -1|0|1, carrying?: boolean}} opts
 */
export function visitorLayers(species, pose, tick, { eyes = 'open', look = 0, carrying = false } = {}) {
    const kind = SPECIES[species] ?? SPECIES.bear;
    const beat = tick % 4;
    // 睡着时趴低，每隔两拍起伏一下
    const low = pose === 'squash' || (pose === 'sleep' && beat < 2);
    let sink = 0;
    let legs = LEGS.stand;
    let hands = carrying && pose !== 'idle' ? HANDS.up : HANDS.down;
    let face = eyes;

    if (pose === 'walk') {
        legs = [LEGS.a, LEGS.stand, LEGS.b, LEGS.stand][beat];
        if (beat % 2) sink = -3;
    } else if (pose === 'wave') {
        hands = beat < 2 ? HANDS.waveA : HANDS.waveB;
        face = 'happy';
    } else if (pose === 'happy') {
        face = 'happy';
        if (beat % 2) sink = -3;
    } else if (pose === 'sleep') {
        face = 'shut';
    } else if (pose === 'air') {
        legs = LEGS.tuck;
    }

    const drop = low ? 1 : 0;
    const shift = (layer, dx = 0) => (dx || drop ? { ...layer, ox: layer.ox + dx, oy: layer.oy + drop } : layer);
    const [ex, ey] = kind.eyes;
    const eyeRows = (kind.eyeShapes ?? EYES)[face] ?? EYES.open;
    const feet = kind.feet ? legs.map((row) => row.replaceAll('#', kind.feet)) : legs;

    return {
        sink,
        layers: [
            L(3, 8, feet),
            ...kind.back.map((layer) => shift(layer)),
            low ? BODY_LOW : BODY,
            ...kind.front.map((layer) => shift(layer)),
            shift(L(ex, ey, eyeRows), look),
            ...kind.blush.map((layer) => shift(layer)),
            shift(hands[0]),
            shift(hands[1]),
        ],
    };
}

/* ── 配色 ───────────────────────────────────────────────────────────────── */

const hsl = (h, s, l) => `hsl(${Math.round(h)} ${Math.round(s)}% ${Math.round(l)}%)`;

/** 由一个色相推出整套颜色。gray 为头像基本没有颜色时用的奶灰 */
export function paletteOf({ hue = 210, gray = false } = {}, species = '') {
    const deep = species === 'penguin';
    // 黄色压暗就成了土色，要亮、要饱和；绿、青在同样的亮度下偏刺眼，压一点
    const yellow = hue >= 36 && hue < 68;
    const green = hue >= 68 && hue < 185;
    const s = gray ? 12 : yellow ? 82 : green ? 46 : 60;
    const l = deep ? (yellow || green ? 36 : 42) : gray ? 74 : yellow ? 68 : green ? 60 : 67;
    return {
        ...SHARED_COLORS,
        '#': hsl(hue, s, l),
        q: hsl(hue, s + 6, Math.min(90, l + 12)),
        s: hsl(hue - 6, s - 4, l - 15),
        i: hsl(hue + 8, Math.max(20, s - 6), 88),
        a: '#f5a742',
        A: '#d97f27',
        accent: hsl(hue, gray ? 14 : 70, 80),
    };
}

/** 账号 → 稳定的伪随机数 */
export function hashOf(id) {
    let x = Number(BigInt.asUintN(32, BigInt(id || 0))) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    return (x ^ (x >>> 16)) >>> 0;
}

export const speciesOf = (id) => SPECIES_IDS[hashOf(id) % SPECIES_IDS.length];

/** 头像像素里最显眼的色相：按饱和度加权分 24 格，取最重的一格。几乎没有颜色时 gray 为 true */
export function dominantHue(data) {
    const bins = new Float64Array(24);
    let colored = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
        count += 1;
        if (max < 0.16 || d < 0.1) continue;
        const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        const weight = (d / max) * max;
        bins[Math.floor(h * 4) % 24] += weight;
        colored += weight;
    }
    if (!count || colored / count < 0.05) return { hue: 38, gray: true };
    let best = 0;
    // 相邻三格一起看，避免颜色刚好落在分界上
    const near = (k) => bins[(k + 23) % 24] + bins[k] * 2 + bins[(k + 1) % 24];
    for (let k = 1; k < 24; k += 1) if (near(k) > near(best)) best = k;
    return { hue: best * 15 + 7, gray: false };
}
