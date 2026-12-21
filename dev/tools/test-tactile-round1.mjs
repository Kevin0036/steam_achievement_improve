/** node --test tools/test-tactile-round1.mjs */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test, before, after } from 'node:test';
import { createPreviewServer } from './preview-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'playwright');
let browser, base;
const server = createPreviewServer();
before(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + server.address().port + '/preview/';
    browser = await chromium.launch(process.env.AC_CHROMIUM
        ? { executablePath: process.env.AC_CHROMIUM } : { channel: 'msedge' });
});
after(async () => {
    await browser?.close();
    server.close();
});

async function open(t, path = 'cardpack.html?binding=sequential&at=40&owner=Player') {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    await page.goto(base + path, { waitUntil: 'domcontentloaded' });
    if (path.startsWith('cardpack')) await page.waitForFunction(() => !!window.__book);
    return page;
}

test('扉页、中段和末页的纸边都留在缝线内，书脊、丝带和年份签对齐', async t => {
    const page = await open(t, 'cardpack.html?binding=sequential&years=1&tabs=1&owner=Player');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const index of [0, 39, 999]) {
        const result = await page.evaluate(i => {
            window.__book.goTo(i);
            const node = selector => document.querySelector(selector);
            const rect = selector => node(selector).getBoundingClientRect();
            const board = rect('.ac-book__board'), pages = rect('.ac-book__pages');
            const seam = getComputedStyle(node('.ac-book__board'), '::before');
            const inset = parseFloat(seam.top) + parseFloat(seam.borderTopWidth);
            const [left, right] = [...document.querySelectorAll('.ac-book__block')].map(block =>
                new DOMMatrix(getComputedStyle(block, '::before').transform));
            const bottom = Math.max(left.f, right.f);
            const ribbon = rect('.ac-book__ribbon');
            const tab = rect('.ac-book__tab');
            return {
                gaps: [pages.left + left.e - board.left, board.right - pages.right - right.e,
                    pages.top - board.top, board.bottom - pages.bottom - bottom].map(x => x - inset),
                center: (board.left + board.right - pages.left - pages.right) / 2,
                ribbon: document.elementFromPoint(ribbon.x + ribbon.width / 2, board.bottom + 10)?.closest('.ac-book__ribbon') != null,
                tab: document.elementFromPoint(tab.x + tab.width / 2, tab.y + tab.height / 2)?.closest('.ac-book__tab') != null,
            };
        }, index);
        assert.ok(result.gaps.every(x => x > 0), JSON.stringify(result));
        assert.ok(Math.abs(result.center) < 0.1);
        assert.ok(result.ribbon && result.tab, JSON.stringify(result));
    }
});

test('纸边只有两块，越过 20 叶后仍连续增减，减少动态效果时立即落定', async t => {
    const page = await open(t);
    const read = async () => page.locator('.ac-book__block').evaluateAll(nodes => nodes.map(el => ({
        leaves: Number(el.dataset.leaves),
        depth: parseFloat(el.style.getPropertyValue('--block-depth')),
        bottom: parseFloat(el.style.getPropertyValue('--block-bottom')),
        transition: getComputedStyle(el, '::before').transitionProperty,
    })));
    const a = await read();
    assert.equal(a.length, 2);
    assert.ok(a.every(x => x.leaves > 20 && x.transition === 'transform'));
    await page.evaluate(() => window.__book.goTo(40));
    const b = await read();
    for (const [i, sign] of [1, -1].entries()) {
        assert.equal(b[i].leaves - a[i].leaves, sign);
        assert.ok(sign * (b[i].depth - a[i].depth) > 0);
        assert.ok(sign * (b[i].bottom - a[i].bottom) > 0);
    }
    // P0-1 核对：总厚度按对数压缩，左右按实际叶数比例切分，从首页翻到中段右侧明显变薄
    await page.evaluate(() => window.__book.goTo(0));
    const start = await read();
    await page.evaluate(() => window.__book.goTo(12));
    const early = await read();
    const expectedRatio = early[0].leaves / early[1].leaves;
    const actualRatio = early[0].depth / early[1].depth;
    assert.ok(Math.abs(actualRatio - expectedRatio) < 0.05, `ratio ${actualRatio} vs ${expectedRatio}`);
    assert.ok(start[1].depth - b[1].depth > 1.0, `right edge delta too small: ${start[1].depth} -> ${b[1].depth}`);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.ok((await read()).every(x => x.transition === 'none'));
});

test('固定左上光源，反射与指针反向，投影保持在右下且零滤镜重绘', async t => {
    const page = await open(t);
    const face = page.locator('.ac-leaf[data-visible]:not([data-turned]) .ac-leaf__face--front .ac-card').first();
    const box = await face.boundingBox();
    const read = async () => face.evaluate(el => {
        const glare = el.querySelector('.ac-card__glare');
        const shadow = el.querySelector('.ac-card__shadow');
        const spot = new DOMMatrix(getComputedStyle(glare, '::before').transform);
        const coreStyle = getComputedStyle(glare, '::after');
        const core = new DOMMatrix(coreStyle.transform);
        const cast = new DOMMatrix(getComputedStyle(shadow).transform);
        const layers = ['::before', '::after'].map(p => getComputedStyle(shadow, p));
        return {
            x: spot.e, y: spot.f, cx: core.e, cy: core.f, coreBlend: coreStyle.mixBlendMode,
            dx: cast.e, dy: cast.f,
            transitions: [getComputedStyle(shadow), ...layers].map(s => s.transitionProperty),
            filters: layers.map(s => s.filter),
            boxShadows: layers.map(s => s.boxShadow),
            opacity: layers.map(s => Number(s.opacity)),
        };
    });
    const rest = await read();
    const tilt = async ratio => {
        await page.mouse.move(box.x + box.width * ratio, box.y + box.height * ratio);
        await face.locator('css=:scope[data-hover]').waitFor({ timeout: 3000 });
        await page.waitForTimeout(500);
        return read();
    };
    const a = await tilt(.25), b = await tilt(.75);
    assert.ok(a.x > b.x && a.y > b.y);
    assert.ok(a.cx > b.cx && a.cy > b.cy);
    assert.equal(a.coreBlend, 'screen');
    assert.ok(a.dx > 0 && a.dy > 0 && b.dx > 0 && b.dy > 0);
    assert.deepEqual(a.transitions, ['transform', 'opacity', 'opacity']);
    assert.ok(rest.filters.every(v => v === 'none'));
    assert.ok(rest.boxShadows.every(v => v && v !== 'none'));
    assert.deepEqual(rest.boxShadows, b.boxShadows);
    assert.ok(rest.opacity[0] > b.opacity[0] && rest.opacity[1] < b.opacity[1]);
});

test('新旧预览可切换四种桌面，旧版隐藏新增纸边与光斑', async t => {
    const page = await open(t, 'tactile-round1.html?v=both&album=grid&at=12');
    await page.waitForFunction(() => document.querySelectorAll('iframe[data-ready]').length === 2);
    const old = page.frameLocator('[data-mode="old"] iframe');
    const next = page.frameLocator('[data-mode="new"] iframe');
    await old.locator('.ac-book__block').first().waitFor({ state: 'attached' });
    await old.locator('.ac-book__block').first().waitFor({ state: 'hidden' });
    await next.locator('.ac-book__block').first().waitFor({ state: 'visible' });
    assert.equal(await old.locator('.ac-card__glare').first().evaluate(e => getComputedStyle(e, '::before').content), 'none');
    const materials = new Set();
    for (const album of ['dots', 'astral', 'velvet', 'grid']) {
        await page.click('[data-val="' + album + '"]');
        materials.add(await next.locator('.ac-album').evaluate(e => getComputedStyle(e).backgroundImage));
    }
    assert.equal(materials.size, 4);
    await page.click('[data-val="4"]');
    await page.waitForFunction(() => [...document.querySelectorAll('iframe[data-ready]')].filter(f =>
        f.contentWindow.location.search.includes('perPage=4') && f.contentWindow.__book).length === 2);
    await page.click('[data-val="new"]');
    assert.equal(await page.locator('iframe').count(), 1);
});

// ── 触感第 2 轮复审（docs/reviews/2026-12-13-opus-tactile-r2-review.md）§2.1 / §4.2 的卡面回归 ──────────────────

/** 渐变里依次出现的白色 alpha（透明停靠点是 rgba(0,0,0,0)，不算） */
const whiteAlphas = image => [...image.matchAll(/rgba?\(\s*255,\s*255,\s*255(?:,\s*([\d.]+))?\s*\)/g)]
    .map(m => (m[1] === undefined ? 1 : Number(m[1])));
/** 径向渐变的椭圆半径（百分比） */
const ellipseOf = image => {
    const m = /radial-gradient\(\s*(?:ellipse\s+)?([\d.]+)%\s+([\d.]+)%/.exec(image);
    return m ? [Number(m[1]), Number(m[2])] : null;
};
/** 线性渐变里的停靠位置（百分比） */
const stopsOf = image => [...image.slice(image.indexOf('linear-gradient')).matchAll(/([\d.]+)%/g)].map(m => Number(m[1]));
const closeTo = (actual, expected, eps, label) => assert.ok(
    actual.length === expected.length && actual.every((v, i) => Math.abs(v - expected[i]) <= eps),
    `${label}：${JSON.stringify(actual)}，应为 ${JSON.stringify(expected)}（±${eps}）`);

test('§2.1 方案 F：悬停高光光核 / 宽光 / 斜光带压暗，混合方式与层级不变，开膜时再乘 0.7，关膜 1.0', async t => {
    for (const [film, factor] of [[null, 0.7], ['a', 0.7], ['b', 0.7], ['off', 1]]) {
        const tag = `film=${film ?? '默认'}`;
        const page = await open(t, 'cardpack.html?binding=sequential&at=40&owner=Player' + (film ? `&film=${film}` : ''));
        const face = page.locator('.ac-leaf[data-visible]:not([data-turned]) .ac-leaf__face--front .ac-card').first();
        const box = await face.boundingBox();
        await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
        await face.locator('css=:scope[data-hover]').waitFor({ timeout: 3000 });
        await page.waitForTimeout(700); // 反光 opacity 过渡 0.36s
        const read = await face.evaluate(el => {
            const glare = el.querySelector('.ac-card__glare');
            const part = pseudo => {
                const s = getComputedStyle(glare, pseudo);
                return { image: s.backgroundImage, blend: s.mixBlendMode, opacity: Number(s.opacity) };
            };
            return { before: part('::before'), after: part('::after'), z: getComputedStyle(glare).zIndex };
        });
        // ::before 宽光（overlay）：径向 .32→.07 变 .16→.03，椭圆 32%×24% 变 30%×22%；斜光带峰值 .15→.07，41/49/57 变 44/49/54
        closeTo(whiteAlphas(read.before.image), [0.16, 0.03, 0.07], 0.006, `${tag} 宽光 / 斜光带 alpha`);
        closeTo(ellipseOf(read.before.image) ?? [], [30, 22], 0.3, `${tag} 宽光椭圆`);
        closeTo(stopsOf(read.before.image), [44, 49, 54], 0.3, `${tag} 斜光带宽度（10%）`);
        // ::after 光核（screen）：.22 变 .08，8%×6% 变 6%×4.5%
        closeTo(whiteAlphas(read.after.image), [0.08, 0.02], 0.006, `${tag} 光核 alpha`);
        closeTo(ellipseOf(read.after.image) ?? [], [6, 4.5], 0.3, `${tag} 光核椭圆`);
        // 不动混合方式与层级（换 normal 会变塑料，z-index:auto 会掉到内容下面）
        assert.equal(read.before.blend, 'overlay', tag);
        assert.equal(read.after.blend, 'screen', tag);
        assert.equal(read.z, '5', tag);
        // 开膜时膜本身已经有反光，卡面高光再乘 0.7；关膜（第 1 轮样式）不乘
        for (const part of [read.before, read.after]) {
            assert.ok(Math.abs(part.opacity - factor) < 0.02, `${tag} 悬停时高光 opacity ${part.opacity}，应为 ${factor}`);
        }
        await page.close();
    }
});

test('§4.2 卡片倾斜层只在交互时提层：静止（含可见叶）auto，悬停 / 按住封面才提，离开即撤', async t => {
    const page = await open(t);
    const state = () => page.evaluate(() => {
        const nodes = [...document.querySelectorAll('.ac-card__tilt')];
        return {
            total: nodes.length,
            visible: nodes.filter(n => n.closest('.ac-leaf[data-visible]')).length,
            promoted: nodes.filter(n => getComputedStyle(n).willChange !== 'auto').length,
        };
    });
    const rest = await state();
    assert.ok(rest.total > 0 && rest.visible > 0, JSON.stringify(rest));
    assert.equal(rest.promoted, 0, `静止时不该有倾斜层常驻提层：${JSON.stringify(rest)}`);

    const face = page.locator('.ac-leaf[data-visible]:not([data-turned]) .ac-leaf__face--front .ac-card').first();
    const box = await face.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await face.locator('css=:scope[data-hover]').waitFor({ timeout: 3000 });
    const hover = await face.evaluate(el => ({
        own: getComputedStyle(el.querySelector('.ac-card__tilt')).willChange,
        promoted: [...document.querySelectorAll('.ac-card__tilt')].filter(n => getComputedStyle(n).willChange !== 'auto').length,
    }));
    assert.ok(hover.own.includes('transform'), `悬停的卡要提层：${hover.own}`);
    assert.equal(hover.promoted, 1, '只有悬停的这一张提层');

    await page.mouse.move(2, 2);
    await page.waitForFunction(() => !document.querySelector('.ac-card[data-hover]'), null, { timeout: 3000 });
    assert.equal((await state()).promoted, 0, '离开后撤层');

    // 按住封面编辑的卡也算交互（选择器 .ac-card[data-cover-press] .ac-card__tilt）
    const pressed = await face.evaluate(el => {
        el.setAttribute('data-cover-press', '');
        const value = getComputedStyle(el.querySelector('.ac-card__tilt')).willChange;
        el.removeAttribute('data-cover-press');
        return value;
    });
    assert.ok(pressed.includes('transform'), `按住封面时要提层：${pressed}`);
    assert.equal((await state()).promoted, 0);
});
