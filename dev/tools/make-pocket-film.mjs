/**
 * 生成透明护卡袋：src/css/ac/pocketfilm.css
 *
 * 用法：node dev/tools/make-pocket-film.mjs
 *
 * 照实体集邮册 / 卡册的侧开袋来：一整张透明膜热压在内页上，三边是压纹的封边，靠书脊的一边是袋口，
 * 袋口中间有半圆的取卡缺口；卡片把膜撑起来，所以卡沿外面有一道绷紧的亮线，角上拉出几条细褶。
 * 整张膜烘成一张透明位图；绷紧线和细褶另烘一小张，只贴在有卡的袋上（空袋是平的）。
 * 两张图画在同一层里，翻页时不重绘；会动的只有原来就有的那条反光带。
 *
 * 画布 7275 × 9440，1cqh = 100 单位，等于一页的大小（见 book.css 的卡槽尺寸）。
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [W, H] = [7275, 9440];
const SINGLE = { cards: [[994.6, 689.6]], w: 5285.7, h: 7400, r: 296, pad: 165, notch: 430 };
const FOUR = { cards: [[972.5, 913.4], [3802.5, 913.4], [972.5, 4743.4], [3802.5, 4743.4]], w: 2500, h: 3500, r: 140, pad: 165, notch: 225 };
const n = (v) => String(Math.round(v));
const svg = (body, defs = '', [w, h] = [W, H]) => `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${n(w)} ${n(h)}' preserveAspectRatio='none'><defs>${defs}</defs>${body}</svg>`;

function seeded(seed) {
    let t = seed >>> 0;
    return () => {
        t = (Math.imul(t, 1664525) + 1013904223) >>> 0;
        return t / 4294967296;
    };
}
/** 整张膜的外框 */
function sheet(spec) {
    const xs = spec.cards.map((c) => c[0]);
    const ys = spec.cards.map((c) => c[1]);
    return { x0: Math.min(...xs) - spec.pad, y0: Math.min(...ys) - spec.pad, x1: Math.max(...xs) + spec.w + spec.pad, y1: Math.max(...ys) + spec.h + spec.pad };
}

/** 膜的形状：袋口那条边（右页在左侧）开着半圆缺口。四卡时靠外一列的袋口另见 innerMouths */
function shape(spec) {
    const { x0, y0, x1, y1 } = sheet(spec);
    const c = 90;
    let d = `M${n(x0 + c)} ${n(y0)}H${n(x1 - c)}Q${n(x1)} ${n(y0)} ${n(x1)} ${n(y0 + c)}V${n(y1 - c)}Q${n(x1)} ${n(y1)} ${n(x1 - c)} ${n(y1)}H${n(x0 + c)}Q${n(x0)} ${n(y1)} ${n(x0)} ${n(y1 - c)}`;
    const rows = [...new Set(spec.cards.map((card) => card[1]))].sort((a, b) => b - a);
    for (const y of rows) {
        const mid = y + spec.h / 2;
        const reach = spec.notch + spec.pad;
        d += `V${n(mid + spec.notch)}C${n(x0 + reach)} ${n(mid + spec.notch * 0.9)} ${n(x0 + reach)} ${n(mid - spec.notch * 0.9)} ${n(x0)} ${n(mid - spec.notch)}`;
    }
    return `${d}V${n(y0 + c)}Q${n(x0)} ${n(y0)} ${n(x0 + c)} ${n(y0)}Z`;
}

/**
 * 四卡时靠外那一列也朝书脊开口：口子在两列中间那道封边的外侧，同样有半圆缺口。
 * 返回 cut（从膜上挖掉的缺口）和 lip（袋口那条膜边，绕过缺口）。
 */
function innerMouths(spec) {
    const inner = Math.min(...spec.cards.map((card) => card[0]));
    let cut = '';
    let lip = '';
    for (const [x, y] of spec.cards) {
        if (x === inner) continue;
        const edge = (inner + spec.w + x) / 2 + 62;
        const reach = edge + spec.notch + (x - edge);
        const mid = y + spec.h / 2;
        const arc = `C${n(reach)} ${n(mid - spec.notch * 0.9)} ${n(reach)} ${n(mid + spec.notch * 0.9)} ${n(edge)} ${n(mid + spec.notch)}`;
        cut += `M${n(edge)} ${n(mid - spec.notch)}${arc}Z`;
        lip += `M${n(edge)} ${n(y - 70)}V${n(mid - spec.notch)}${arc}V${n(y + spec.h + 70)}`;
    }
    return { cut, lip };
}

/** 封边：压纹带 + 两侧亮线；袋口：一道更亮的膜边 */
function seams(spec) {
    const { x0, y0, x1, y1 } = sheet(spec);
    const band = 92;
    const bands = [[x0, y0, x1 - x0, band], [x0, y1 - band, x1 - x0, band], [x1 - band, y0, band, y1 - y0]];
    if (spec.cards.length > 1) {
        const mx = (spec.cards[0][0] + spec.w + spec.cards[1][0]) / 2;
        const my = (spec.cards[0][1] + spec.h + spec.cards[2][1]) / 2;
        bands.push([mx - band / 2, y0, band, y1 - y0], [x0, my - band / 2, x1 - x0, band]);
    }
    const rects = bands.map(([x, y, w, h]) => `<rect x='${n(x)}' y='${n(y)}' width='${n(w)}' height='${n(h)}'/>`).join('');
    const edges = bands.map(([x, y, w, h]) => (w > h ? `M${n(x)} ${n(y + band)}h${n(w)}M${n(x)} ${n(y)}h${n(w)}` : `M${n(x)} ${n(y)}v${n(h)}M${n(x + band)} ${n(y)}v${n(h)}`)).join('');
    const line = shape(spec) + innerMouths(spec).lip;
    return svg(
        `<g fill='#fff' fill-opacity='.1'>${rects}</g><g fill='url(#p)'>${rects}</g>` +
            `<path d='${edges}' fill='none' stroke='#fff' stroke-width='9' stroke-opacity='.34'/>` +
            `<path d='${line}' fill='none' stroke='#000' stroke-width='26' stroke-opacity='.28' transform='translate(12 16)'/>` +
            `<path d='${line}' fill='none' stroke='#fff' stroke-width='15' stroke-opacity='.72'/>`,
        `<pattern id='p' width='44' height='44' patternUnits='userSpaceOnUse'><path d='M0 44L44 0M0 0L44 44' stroke='#fff' stroke-width='6' stroke-opacity='.3'/></pattern>`,
    );
}

/** 两头渐细的软亮线：中间鼓、两端收成尖，粗到细叠三遍。不用模糊滤镜（滤镜每次光栅化都要重算） */
function taper([ax, ay], [cx, cy], [bx, by], width, alpha) {
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
    return [[1, 0.2], [0.5, 0.3], [0.2, 0.26]]
        .map(([k, a]) => {
            const o = width * k;
            return `<path d='M${n(ax)} ${n(ay)}Q${n(cx + nx * o)} ${n(cy + ny * o)} ${n(bx)} ${n(by)}Q${n(cx - nx * o)} ${n(cy - ny * o)} ${n(ax)} ${n(ay)}Z' fill-opacity='${(alpha * a).toFixed(3)}'/>`;
        })
        .join('');
}

/** 褶皱那张小图：一只袋子连四周 pad 的范围，卡在正中 */
const tenseBox = (spec) => [spec.w + spec.pad * 2, spec.h + spec.pad * 2];

/** 膜被卡撑起来的样子：卡沿的绷紧线、角上两道短褶 */
function tense(spec, seed) {
    const random = seeded(seed);
    const { w, h, r, pad: x, pad: y } = spec;
    const s = w / 5285.7;
    const t = Math.max(0.6, s);
    const o = 40 * t;
    let lines = '';
    // 绷紧线：膜从卡沿翻下去的那道棱，上、左朝着灯，最亮；下、右只剩一点。左边那道到缺口为止
    lines += taper([x - o, y + h * 0.5 - spec.notch], [x - o * 1.2, y + h * 0.2], [x - o * 0.4, y + r * 0.5], 46 * t, 0.9);
    lines += taper([x + r * 0.5, y - o * 0.4], [x + w * 0.3, y - o * 1.2], [x + w * 0.74, y - o], 46 * t, 0.95);
    lines += taper([x + w + o, y + h * 0.52], [x + w + o * 1.2, y + h * 0.8], [x + w + o * 0.4, y + h - r * 0.5], 38 * t, 0.45);
    lines += taper([x + w - r * 0.5, y + h + o * 0.4], [x + w * 0.68, y + h + o * 1.2], [x + w * 0.3, y + h + o], 38 * t, 0.45);
    // 软褶：从角上顺着卡边散开，长短不一；只有朝灯的左上角明显
    const fold = (cx, cy, degrees, len, bend, width, alpha) => {
        const a = (degrees * Math.PI) / 180;
        const l = len * s * (0.85 + random() * 0.3);
        const [ux, uy] = [Math.cos(a), Math.sin(a)];
        lines += taper([cx, cy], [cx + ux * l * 0.42 - uy * bend * s, cy + uy * l * 0.42 + ux * bend * s], [cx + ux * l, cy + uy * l], width * t, alpha);
    };
    fold(x + 60 * s, y + 90 * s, 74, 900, 60, 60, 0.3);
    fold(x + 110 * s, y + 60 * s, 18, 800, -50, 54, 0.28);
    fold(x + w - 60 * s, y + h - 110 * s, 252, 800, 50, 50, 0.18);
    fold(x + w - 120 * s, y + h - 60 * s, 199, 700, -40, 44, 0.16);
    return svg(`<g fill='#fff'>${lines}</g>`, '', tenseBox(spec));
}

/** 膜面上一条很淡的斜反光。再重就会盖住卡面上的字 */
function gloss(spec, seed) {
    const random = seeded(seed);
    let sheen = '';
    spec.cards.forEach(([x, y], index) => {
        const { w, h } = spec;
        const s = w / 5285.7;
        // 卡和卡之间错开一点
        const skew = (index % 2 ? 340 : 0) * s + random() * 180 * s;
        const band = (from, width, alpha) => {
            const [a, b] = [x + w * from + skew, x + w * (from + width) + skew];
            const lean = h * 0.36;
            return `<path d='M${n(a + lean)} ${n(y - 20)}C${n(a + lean * 0.7)} ${n(y + h * 0.3)} ${n(a + lean * 0.42)} ${n(y + h * 0.55)} ${n(a - lean * 0.1)} ${n(y + h + 20)}H${n(b - lean * 0.1)}C${n(b + lean * 0.3)} ${n(y + h * 0.62)} ${n(b + lean * 0.8)} ${n(y + h * 0.36)} ${n(b + lean)} ${n(y - 20)}Z' fill='url(#g)' fill-opacity='${alpha}'/>`;
        };
        sheen += `<g clip-path='url(#c${index})'>${band(0.04, 0.16, 0.1)}${band(0.24, 0.03, 0.13)}</g>`;
    });
    const clips = spec.cards.map(([x, y], i) => `<clipPath id='c${i}'><rect x='${n(x - 20)}' y='${n(y - 20)}' width='${n(spec.w + 40)}' height='${n(spec.h + 40)}' rx='${n(spec.r)}'/></clipPath>`).join('');
    return svg(sheen, `<linearGradient id='g' x1='0' y1='0' x2='0.25' y2='1'><stop offset='0' stop-color='#fff'/><stop offset='.45' stop-color='#fff' stop-opacity='.42'/><stop offset='1' stop-color='#fff' stop-opacity='.1'/></linearGradient>${clips}`);
}

/** 膜本身的雾度，缺口处没有膜 */
const haze = (spec) => svg(`<path fill='#fff' fill-opacity='.028' fill-rule='evenodd' d='${shape(spec)}${innerMouths(spec).cut}'/>`);
/** 缺口里不该有反光：烘图时用它抠掉 */
const holes = (spec) => svg(`<path fill-rule='evenodd' d='M0 0H${W}V${H}H0Z${shape(spec)}${innerMouths(spec).cut}'/>`);

/**
 * 三层在这里叠成一张透明位图。翻页时每一面只贴一张图：
 * 早先直接用 SVG 加遮罩，四卡连翻时每页都要现画，帧间隔明显变长。
 */
const [PW, PH] = [1310, 1700];
async function bake(browser, layers, [w, h] = [W, H]) {
    const page = await browser.newPage();
    const size = { PW: Math.round((PW * w) / W), PH: Math.round((PH * h) / H) };
    const url = await page.evaluate(async ({ layers, PW, PH }) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: PW, height: PH });
        const ctx = canvas.getContext('2d');
        for (const [text, mode] of layers) {
            const image = new Image();
            image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text.replace('<svg ', `<svg width='${PW}' height='${PH}' `))}`;
            await image.decode();
            ctx.globalCompositeOperation = mode;
            ctx.drawImage(image, 0, 0, PW, PH);
        }
        return canvas.toDataURL('image/webp', 0.86);
    }, { layers, ...size });
    await page.close();
    return url;
}

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'C:/Users/Kevin/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ channel: 'msedge' });
const sheetOf = (spec, seed) => bake(browser, [[haze(spec), 'source-over'], [gloss(spec, seed), 'source-over'], [holes(spec), 'destination-out'], [seams(spec), 'source-over']]);
const tenseOf = (spec, seed) => bake(browser, [[tense(spec, seed), 'source-over']], tenseBox(spec));
const [single, four, singleTense, fourTense] = await Promise.all([sheetOf(SINGLE, 11), sheetOf(FOUR, 29), tenseOf(SINGLE, 11), tenseOf(FOUR, 29)]);
await browser.close();
const inset = (spec) => {
    const { x0, y0, x1, y1 } = sheet(spec);
    const pc = (v, all) => `${((v / all) * 100).toFixed(3)}%`;
    return `inset(${pc(y0, H)} ${pc(W - x1, W)} ${pc(H - y1, H)} ${pc(x0, W)} round 0.9cqh)`;
};
const ON = ':root:root:not([data-ac-film="off"])';
/** 每只袋子的褶皱贴在哪：background-position 的百分比按「容器减图」算 */
const places = (spec) => {
    const [w, h] = tenseBox(spec);
    const pc = (v) => `${(v * 100).toFixed(3)}%`;
    return {
        size: `${pc(w / W)} ${pc(h / H)}`,
        at: spec.cards.map(([x, y]) => `${pc((x - spec.pad) / (W - w))} ${pc((y - spec.pad) / (H - h))}`),
    };
};
const block = (perPage, spec, url, tenseUrl) => {
    const { size, at } = places(spec);
    const book = `${ON} .ac-book[data-per-page="${perPage}"]`;
    // 左页的格子本来就是镜像排的（book.css），图也整张翻过来，所以两边都是第 n 格贴第 n 张
    const filled = (slot) => `${book} .ac-page:has(> .ac-slot[data-slot="${slot}"]:is(:not(.ac-slot--empty, [data-incoming], [data-inspecting]), [data-seated])) > .ac-page__film`;
    const rules = at.map((_, i) => `${filled(i)} { --tense-${i}: var(--film-tense); }`);
    return `${book} .ac-page__film {
    --film-sheet: url("${url}");
    --film-tense: url("${tenseUrl}");
    clip-path: ${inset(spec)};
}
${book} .ac-page__film::before {
    background-image: var(--film-sheet)${at.map((_, i) => `, var(--tense-${i}, none)`).join('')};
    background-size: 100% 100%${`, ${size}`.repeat(at.length)};
    background-position: 0 0${at.map((p) => `, ${p}`).join('')};
}
${rules.join('\n')}
${book} .ac-intro-film .ac-page__film { ${at.map((_, i) => `--tense-${i}: var(--film-tense);`).join(' ')} }
`;
};
const css = `/* 成就收藏册 · 透明护卡袋的图。由 dev/tools/make-pocket-film.mjs 生成，不要手改；用法见 pocket.css。 */
${block(1, SINGLE, single, singleTense)}${block(4, FOUR, four, fourTense)}`;
const output = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src/css/ac/pocketfilm.css');
writeFileSync(output, css, 'utf8');
console.log(`[pocket-film] ${output}  ${(Buffer.byteLength(css) / 1024).toFixed(1)} KB`);
