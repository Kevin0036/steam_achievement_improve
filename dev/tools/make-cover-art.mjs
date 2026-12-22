/**
 * 生成四款册子封面和封底的烫金纹样：src/css/ac/coverart.css
 *
 * 用法：node dev/tools/make-cover-art.mjs
 *
 * 纹样当遮罩用（只看不透明度），颜色由 bookcover.css 里会移动的金属渐变给，所以这里一律画白色。
 * 画布 786 × 1000，和封面同比例。徽章圆心在 (393, 372)，书名在 y ≈ 660～760，下方是署名和统计。
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [W, H, CX, CY] = [786, 1000, 393, 372];
const f = (v) => String(Math.round(v * 10) / 10);
const polar = (r, deg, cx = CX, cy = CY) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)];
const pt = ([x, y]) => `${f(x)} ${f(y)}`;
const line = (a, b) => `M${pt(a)}L${pt(b)}`;
const path_ = (d, extra = '') => `<path d='${d}' ${extra}/>`;
const circle = (x, y, r, extra = '') => `<circle cx='${f(x)}' cy='${f(y)}' r='${f(r)}' ${extra}/>`;
const strokes = (width, body, opacity = 1) => `<g fill='none' stroke='#fff' stroke-width='${width}' stroke-linecap='round' stroke-linejoin='round' stroke-opacity='${opacity}'>${body}</g>`;
const fills = (body, opacity = 1) => `<g fill='#fff' fill-opacity='${opacity}'>${body}</g>`;
const svg = (body) => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${W} ${H}' preserveAspectRatio='none'>${body}</svg>`;
const diamond = (x, y, r, k = 1) => path_(`M${f(x)} ${f(y - r)}L${f(x + r * k)} ${f(y)}L${f(x)} ${f(y + r)}L${f(x - r * k)} ${f(y)}Z`);
const star = (x, y, r, k = 0.14) =>
    path_(`M${[0, 1, 2, 3].flatMap((i) => [polar(r, i * 90 - 90, x, y), polar(r * k, i * 90 - 45, x, y)]).map(pt).join('L')}Z`);
/** 四角对称：把左上角的图案翻到另外三个角 */
const corners = (body) =>
    [[1, 1, 0, 0], [-1, 1, W, 0], [1, -1, 0, H], [-1, -1, W, H]].map(([a, d, e, g]) => `<g transform='matrix(${a} 0 0 ${d} ${e} ${g})'>${body}</g>`).join('');

/* 方格黑卡：装饰艺术风。阶梯切角的双线框，徽章背后一把放射的扇面 */
function gridFoil() {
    const step = (i, s) => `M${i + s * 2} ${i}H${W - i - s * 2}V${i + s}H${W - i - s}V${i + s * 2}H${W - i}V${H - i - s * 2}H${W - i - s}V${H - i - s}H${W - i - s * 2}V${H - i}H${i + s * 2}V${H - i - s}H${i + s}V${H - i - s * 2}H${i}V${i + s * 2}H${i + s}V${i + s}H${i + s * 2}Z`;
    let rays = '';
    let tips = '';
    for (let i = 0; i < 48; i += 1) {
        const long = i % 6 === 0 ? 236 : i % 2 === 0 ? 204 : 178;
        rays += line(polar(136, i * 7.5 - 90), polar(long, i * 7.5 - 90));
        if (i % 6 === 0) tips += diamond(...polar(250, i * 7.5 - 90), 7);
    }
    let fan = '';
    for (let i = 0; i <= 6; i += 1) fan += line([62, 62], polar(118, i * 15, 62, 62));
    return svg(
        strokes(5, path_(step(34, 26))) + strokes(2, path_(step(48, 26))) +
        strokes(2.4, path_(rays)) + strokes(4, circle(CX, CY, 128)) + strokes(1.8, circle(CX, CY, 118) + circle(CX, CY, 262)) +
        fills(tips) + strokes(2, corners(path_(fan + 'M62 180A118 118 0 0 0 180 62'))) +
        strokes(2.4, path_(`M140 640H330M456 640H646M140 800H646`)) + fills(diamond(CX, 640, 11, 2.2) + diamond(CX - 42, 640, 5) + diamond(CX + 42, 640, 5) + diamond(CX, 800, 8)),
    );
}

/* 墨点手账：两支月桂抱着徽章，外面一圈针脚，四角是手账里的小星星 */
function dotsFoil() {
    let leaves = '';
    let stem = '';
    for (const side of [-1, 1]) {
        const at = (deg) => polar(196, 90 - side * deg);
        stem += `M${pt(at(8))}A196 196 0 0 ${side > 0 ? 0 : 1} ${pt(at(152))}`;
        for (let i = 0; i < 13; i += 1) {
            const deg = 14 + i * 10.6;
            const [x, y] = at(deg);
            const heading = 90 - side * (deg + 90);
            for (const lean of [-38, 38]) {
                const tip = polar(40 - i * 0.9, heading + lean, x, y);
                const a = polar(24, heading + lean - 28, x, y);
                const b = polar(24, heading + lean + 28, x, y);
                leaves += `M${pt([x, y])}Q${pt(a)} ${pt(tip)}Q${pt(b)} ${pt([x, y])}Z`;
            }
        }
    }
    const frame = (i, r) => `M${i + r} ${i}H${W - i - r}Q${W - i} ${i} ${W - i} ${i + r}V${H - i - r}Q${W - i} ${H - i} ${W - i - r} ${H - i}H${i + r}Q${i} ${H - i} ${i} ${H - i - r}V${i + r}Q${i} ${i} ${i + r} ${i}Z`;
    return svg(
        `<g fill='none' stroke='#fff' stroke-width='3' stroke-dasharray='13 9' stroke-linecap='round'>${path_(frame(40, 34))}</g>` +
        strokes(3, path_(stem)) + fills(path_(leaves)) +
        strokes(2, circle(CX, CY, 134)) + `<g fill='none' stroke='#fff' stroke-width='2.4' stroke-dasharray='1 10' stroke-linecap='round'>${circle(CX, CY, 146)}</g>` +
        fills(star(CX, 132, 24) + star(CX - 46, 150, 11) + star(CX + 46, 150, 11) + corners(star(92, 94, 19) + star(124, 78, 7) + star(76, 128, 7))) +
        strokes(2.6, path_('M196 800C262 786 324 814 393 800S524 786 590 800')) + strokes(2.2, path_('M288 636C322 628 356 644 393 636S464 628 498 636')),
    );
}

/* 月相星图：刻度星盘 + 八相月亮 + 几条星座连线 */
function astralFoil() {
    let ticks = '';
    for (let i = 0; i < 120; i += 1) ticks += line(polar(i % 10 === 0 ? 226 : i % 5 === 0 ? 234 : 240, i * 3), polar(250, i * 3));
    let rays = '';
    for (let i = 0; i < 16; i += 1) {
        const r = i % 2 === 0 ? 210 : 176;
        rays += `M${pt(polar(138, i * 22.5 - 6))}L${pt(polar(r, i * 22.5))}L${pt(polar(138, i * 22.5 + 6))}Z`;
    }
    const moon = (x, y, r, k) => {
        // k：-1 新月 → 0 半月 → 1 满月；符号控制明暗交界线往哪边鼓
        const lit = `M${f(x)} ${f(y - r)}A${r} ${r} 0 0 1 ${f(x)} ${f(y + r)}A${f(Math.abs(k) * r + 0.1)} ${r} 0 0 ${k >= 0 ? 1 : 0} ${f(x)} ${f(y - r)}Z`;
        return strokes(1.8, circle(x, y, r)) + fills(path_(lit));
    };
    let moons = '';
    for (let i = 0; i < 7; i += 1) {
        const [x, y] = polar(292, -144 + i * 18);
        const phase = 1 - Math.abs(i - 3) * 0.62;
        moons += i <= 3 ? moon(x, y, 13 + (3 - Math.abs(i - 3)) * 1.6, phase) : `<g transform='matrix(-1 0 0 1 ${f(x * 2)} 0)'>${moon(x, y, 13 + (3 - Math.abs(i - 3)) * 1.6, phase)}</g>`;
    }
    const constellations = [
        [[92, 700], [150, 744], [138, 826], [214, 866], [262, 930]],
        [[694, 690], [640, 748], [664, 822], [596, 880], [540, 926], [664, 822], [706, 890]],
        [[84, 176], [98, 104], [166, 84]],
        [[702, 176], [688, 104], [620, 84]],
    ];
    let lines = '';
    let nodes = '';
    for (const points of constellations) {
        lines += `M${points.map(pt).join('L')}`;
        nodes += points.map(([x, y], i) => (i % 2 ? circle(x, y, 4.4) : star(x, y, 15))).join('');
    }
    return svg(
        strokes(4, circle(CX, CY, 256)) + strokes(1.8, circle(CX, CY, 218) + circle(CX, CY, 128) + path_(ticks)) + strokes(3, circle(CX, CY, 134)) +
        fills(path_(rays), 0.92) + moons + strokes(1.8, path_(lines), 0.8) + fills(nodes) +
        strokes(3.4, `<rect x='32' y='32' width='${W - 64}' height='${H - 64}' rx='20'/>`) + strokes(1.6, `<rect x='44' y='44' width='${W - 88}' height='${H - 88}' rx='12'/>`),
    );
}

/* 绿绒牌桌：一枚大筹码压在菱格上，四角四种花色 */
function velvetFoil() {
    const suit = {
        spade: 'M0-24C10-10 24-2 24 11C24 22 11 25 4 16C4 23 7 27 11 30H-11C-7 27-4 23-4 16C-11 25-24 22-24 11C-24-2-10-10 0-24Z',
        heart: 'M0 26C-8 12-26 4-26-10C-26-24-7-26 0-11C7-26 26-24 26-10C26 4 8 12 0 26Z',
        club: 'M-4 14C-10 24-26 20-26 7C-26-4-15-8-9-4C-18-16-9-27 0-27S18-16 9-4C15-8 26-4 26 7C26 20 10 24 4 14C4 22 7 27 11 30H-11C-7 27-4 22-4 14Z',
        diamond: 'M0-28L20 0L0 28L-20 0Z',
    };
    const put = (name, x, y, s, turn = 0) => `<path transform='translate(${f(x)} ${f(y)}) rotate(${turn}) scale(${s})' d='${suit[name]}'/>`;
    const names = ['spade', 'heart', 'club', 'diamond'];
    let blocks = '';
    for (let i = 0; i < 8; i += 1) {
        const a = i * 45 - 90;
        blocks += `M${pt(polar(252, a - 9))}A252 252 0 0 1 ${pt(polar(252, a + 9))}L${pt(polar(212, a + 9))}A212 212 0 0 0 ${pt(polar(212, a - 9))}Z`;
    }
    let ring = '';
    for (let i = 0; i < 16; i += 1) ring += put(names[i % 4], ...polar(170, i * 22.5 - 90), 0.6, i * 22.5);
    let lattice = '';
    for (let i = 0; i < 8; i += 1) lattice += `M${f(110 + i * 70.75)} 800l35.4 18l35.3-18l-35.3-18Z`;
    const bracket = 'M34 220V74A40 40 0 0 0 74 34H220M48 206V88A40 40 0 0 0 88 48H206';
    return svg(
        strokes(4, circle(CX, CY, 256)) + strokes(2, circle(CX, CY, 208) + circle(CX, CY, 132) + circle(CX, CY, 264)) + fills(path_(blocks)) + fills(ring) + strokes(3, circle(CX, CY, 138)) +
        strokes(1.8, path_(lattice)) + strokes(4, corners(path_(bracket))) +
        strokes(2, path_(`M220 34H566M220 966H566M34 220V780M752 220V780`)) +
        fills(put('spade', 104, 108, 1.15) + put('heart', 682, 108, 1.15) + put('club', 104, 892, 1.15, 180) + put('diamond', 682, 892, 1.15)),
    );
}

/* 封底：和封面同一套边框，顶上一枚小纹章，中间留给文字 */
const BY = 214;
const backs = {
    '': () => {
        const step = (i, s) => `M${i + s * 2} ${i}H${W - i - s * 2}V${i + s}H${W - i - s}V${i + s * 2}H${W - i}V${H - i - s * 2}H${W - i - s}V${H - i - s}H${W - i - s * 2}V${H - i}H${i + s * 2}V${H - i - s}H${i + s}V${H - i - s * 2}H${i}V${i + s * 2}H${i + s}V${i + s}H${i + s * 2}Z`;
        let rays = '';
        for (let i = 0; i < 32; i += 1) rays += line(polar(46, i * 11.25, CX, BY), polar(i % 4 === 0 ? 92 : 74, i * 11.25, CX, BY));
        return strokes(5, path_(step(34, 26))) + strokes(2, path_(step(48, 26))) + strokes(2.4, path_(rays)) + strokes(3, circle(CX, BY, 40)) + fills(star(CX, BY, 30, 0.3));
    },
    dots: () => {
        const r = 34;
        let laurel = '';
        for (const side of [-1, 1]) for (let i = 0; i < 7; i += 1) {
            const deg = 90 - side * (22 + i * 19);
            const [x, y] = polar(72, deg, CX, BY);
            for (const lean of [-38, 38]) {
                const h = deg - side * 90 + lean;
                laurel += `M${pt([x, y])}Q${pt(polar(15, h - 28, x, y))} ${pt(polar(26, h, x, y))}Q${pt(polar(15, h + 28, x, y))} ${pt([x, y])}Z`;
            }
        }
        return `<g fill='none' stroke='#fff' stroke-width='3' stroke-dasharray='13 9' stroke-linecap='round'><rect x='40' y='40' width='${W - 80}' height='${H - 80}' rx='${r}'/></g>` +
            fills(path_(laurel) + star(CX, BY, 36) + [1, -1].map((m) => `<g transform='matrix(${m} 0 0 1 ${m > 0 ? 0 : W} 0)'>${star(92, 94, 19) + star(124, 78, 7) + star(76, 128, 7)}</g>`).join(''));
    },
    astral: () => {
        let ticks = '';
        for (let i = 0; i < 60; i += 1) ticks += line(polar(i % 5 === 0 ? 74 : 82, i * 6, CX, BY), polar(90, i * 6, CX, BY));
        const moon = `M${CX} ${BY - 46}A46 46 0 1 1 ${CX} ${BY + 46}A34 46 0 0 0 ${CX} ${BY - 46}Z`;
        const points = [[96, 150], [132, 236], [92, 318]];
        const links = [points, points.map(([x, y]) => [W - x, y])];
        return strokes(1.8, path_(ticks) + circle(CX, BY, 60)) + strokes(3, circle(CX, BY, 94)) + fills(path_(moon) + star(CX - 22, BY, 15)) +
            strokes(1.8, path_(links.map((l) => `M${l.map(pt).join('L')}`).join('')), 0.8) + fills(links.flat().map(([x, y], i) => (i % 3 === 1 ? star(x, y, 15) : circle(x, y, 4.4))).join('')) +
            strokes(3.4, `<rect x='32' y='32' width='${W - 64}' height='${H - 64}' rx='20'/>`) + strokes(1.6, `<rect x='44' y='44' width='${W - 88}' height='${H - 88}' rx='12'/>`);
    },
    velvet: () => {
        const spade = 'M0-24C10-10 24-2 24 11C24 22 11 25 4 16C4 23 7 27 11 30H-11C-7 27-4 23-4 16C-11 25-24 22-24 11C-24-2-10-10 0-24Z';
        let blocks = '';
        for (let i = 0; i < 8; i += 1) {
            const at = (r, d) => pt(polar(r, i * 45 + d, CX, BY));
            blocks += `M${at(92, -10)}A92 92 0 0 1 ${at(92, 10)}L${at(74, 10)}A74 74 0 0 0 ${at(74, -10)}Z`;
        }
        return strokes(3, circle(CX, BY, 94)) + strokes(1.8, circle(CX, BY, 72) + circle(CX, BY, 60)) + fills(path_(blocks) + `<path transform='translate(${CX} ${BY - 4}) scale(1.35)' d='${spade}'/>`) +
            strokes(4, corners(path_('M34 220V74A40 40 0 0 0 74 34H220M48 206V88A40 40 0 0 0 88 48H206'))) + strokes(2, path_('M220 34H566M220 966H566M34 220V780M752 220V780'));
    },
};

const dataUri = (text) => `url("data:image/svg+xml,${text.replace(/\n/g, '').replace(/%/g, '%25').replace(/#/g, '%23').replace(/</g, '%3C').replace(/>/g, '%3E')}")`;
const art = { '': gridFoil(), dots: dotsFoil(), astral: astralFoil(), velvet: velvetFoil() };
const css = `/* 成就收藏册 · 封面和封底的烫金纹样。由 dev/tools/make-cover-art.mjs 生成，不要手改。 */
${Object.entries(art).map(([id, body]) => `.ac-cardpack${id ? `[data-album="${id}"]` : ''} {\n    --ac-cover-foil: ${dataUri(body)};\n    --ac-cover-foil-back: ${dataUri(svg(backs[id]()))};\n}`).join('\n')}
`;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const output = path.join(root, 'src/css/ac/coverart.css');
writeFileSync(output, css, 'utf8');
console.log(`[cover-art] ${output}  ${(Buffer.byteLength(css) / 1024).toFixed(1)} KB`);
if (process.argv[2]) for (const [id, body] of Object.entries(art)) writeFileSync(path.join(process.argv[2], `cover-${id || 'grid'}.svg`), body);
