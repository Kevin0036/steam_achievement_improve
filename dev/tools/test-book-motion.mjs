/**
 * 翻页手感和入册动画的验收：node --test tools/test-book-motion.mjs
 *
 * 手感没法用眼睛回归，所以测可以量化的部分：
 *   · 滚轮：一格一页、停手后最多再翻一页、很快停稳、反向立刻改向；
 *   · 入册：三档的分档规则、时长、音效的电平和起音、收尾不留残余。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test, before, after } from 'node:test';
import { createPreviewServer } from './preview-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'C:/Users/Kevin/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const THEME = path.join(HERE, '..', '..', 'millennium', 'themes', 'AchievementCollection');
const load = (file) => import(pathToFileURL(path.join(THEME, 'src/js/ac', file)).href);
const { HEAVY_END, HEAVY_LAND_AT, introTierOf, STANDARD_LAND_AT } = await load('introfx.js');
const { ARC, FORGE } = await load('introgl.js');
const { INTRO_LEAD, renderIntroSfx } = await load('introsound.js');

let browser;
let server;
let base;

before(async () => {
    server = createPreviewServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ ...(process.env.AC_CHROMIUM ? { executablePath: process.env.AC_CHROMIUM } : { channel: 'msedge' }), headless: true });
});

after(async () => {
    await browser?.close();
    await new Promise((resolve) => server?.close(resolve));
});

async function openBook(query = 'binding=sequential&fresh=1&at=30') {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${base}/preview/cardpack.html?${query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.ac-leaf[data-visible] .ac-card');
    await page.waitForTimeout(500);
    const box = await page.locator('.ac-book__pages').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    return { page, errors };
}

/** 记录每次页码变化的时刻：滚轮停手之后书还翻了几页、多久才停 */
const recorder = () => {
    const state = { turns: [], wheels: [] };
    window.__motion = state;
    let last = window.__book.page;
    // 在滚轮事件发生的当下记录，排除测试工具本身的延迟
    window.addEventListener('wheel', (event) => {
        state.wheels.push({ at: performance.now(), page: window.__book.page, dy: event.deltaY });
    }, { capture: true, passive: true });
    const tick = () => {
        if (window.__book.page !== last) {
            last = window.__book.page;
            state.turns.push({ page: last, at: performance.now() });
        }
        requestAnimationFrame(tick);
    };
    tick();
};

/* ── 滚轮 ─────────────────────────────────────────────────────────────── */

test('滚一格只翻一页，页码当场更新', async () => {
    const { page, errors } = await openBook();
    await page.evaluate(recorder);
    const before = await page.evaluate(() => window.__book.page);
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(800);
    const { turns, wheels, now } = await page.evaluate(() => ({ ...window.__motion, now: window.__book.page }));
    assert.equal(now - before, 1);
    const took = turns[0].at - wheels[0].at;
    assert.ok(took < 120, `页码过了 ${took.toFixed(0)}ms 才更新`);
    assert.deepEqual(errors, []);
    await page.close();
});

test('隔一小会儿滚两格：两格都算数，不会吞掉第二格', async () => {
    const { page, errors } = await openBook();
    const before = await page.evaluate(() => window.__book.page);
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(120);
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(900);
    assert.equal((await page.evaluate(() => window.__book.page)) - before, 2);
    assert.deepEqual(errors, []);
    await page.close();
});

test('一次大滚动：几页同时在空中，停手后最多再起飞一页', async () => {
    const { page, errors } = await openBook();
    await page.evaluate(recorder);
    let mostInAir = 0;
    for (let i = 0; i < 30; i += 1) {
        await page.mouse.wheel(0, 120);
        await page.waitForTimeout(25);
        mostInAir = Math.max(mostInAir, await page.evaluate(() => document.querySelectorAll('.ac-leaf.is-flying').length));
    }
    const stoppedAt = await page.evaluate(() => performance.now());
    await page.waitForTimeout(1500);
    assert.ok(mostInAir >= 3, `空中最多只有 ${mostInAir} 页，看不到翻页过程`);
    assert.equal(await page.locator('.ac-leaf.is-flying').count(), 0, '书页要全部落定');
    assert.ok((await page.locator('.ac-leaf').count()) <= 8, '落定后不能留着多余的叶');
    const { turns } = await page.evaluate(() => ({ turns: window.__motion.turns }));
    const after = turns.filter((turn) => turn.at > stoppedAt);
    const settled = (turns.at(-1)?.at ?? stoppedAt) - stoppedAt;
    console.log('大滚动', { 共翻: turns.length, 停手后: after.length, 停稳ms: Math.round(settled) });
    assert.ok(turns.length >= 3, '滚动期间应该连续翻页');
    assert.ok(after.length <= 1, `停手后又起飞了 ${after.length} 页`); // 页码是起飞时更新的，最多还欠一页
    assert.ok(settled < 300, `停手后 ${settled.toFixed(0)}ms 页码才停`);
    assert.deepEqual(errors, []);
    await page.close();
});

test('快滚时落点一侧始终垫着书页，不露空洞', async () => {
    const { page, errors } = await openBook();
    await page.evaluate(() => {
        window.__rest = { lowest: Infinity, frames: 0 };
        const watch = () => {
            if (document.querySelector('.ac-leaf.is-flying')) {
                window.__rest.frames += 1;
                const resting = document.querySelectorAll('.ac-leaf[data-turned]:not(.is-flying)').length;
                window.__rest.lowest = Math.min(window.__rest.lowest, resting);
            }
            requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
    });
    for (let i = 0; i < 24; i += 1) {
        await page.mouse.wheel(0, 120);
        await page.waitForTimeout(25);
    }
    await page.waitForTimeout(900);
    const { lowest, frames } = await page.evaluate(() => window.__rest);
    assert.ok(frames > 20, `只采到 ${frames} 帧`);
    assert.ok(lowest >= 1, `有 ${lowest} 叶垫底`);
    assert.deepEqual(errors, []);
    await page.close();
});

test('飞过的页来回翻，阴影不会粘在页面上', async () => {
    const { page, errors } = await openBook();
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(700);
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(700);
    const shades = await page.evaluate(() => [...document.querySelectorAll('.ac-leaf__face > .ac-page__shade')].map((node) => Number(getComputedStyle(node).opacity)));
    assert.ok(shades.length > 0);
    assert.ok(shades.every((value) => value === 0), `残留阴影：${Math.max(...shades)}`);
    assert.deepEqual(errors, []);
    await page.close();
});

for (const [name, query] of [['单卡', ''], ['四卡', '&perPage=4']]) {
    test(`书签（${name}）：拉一下很快动起来，等图时册子不被空白页盖住，主线程不长时间卡死`, async () => {
        const { page, errors } = await openBook(`binding=sequential&fresh=1&at=40${query}`);
        await page.evaluate(() => {
            window.__long = [];
            new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) window.__long.push(Math.round(entry.duration));
            }).observe({ entryTypes: ['longtask'] });
            window.__pull = {};
            document.querySelector('.ac-book__ribbon').addEventListener('pointerup', () => {
                window.__pull.at = performance.now();
                const watch = () => {
                    const stage = document.querySelector('.ac-riffle');
                    if (stage && !window.__pull.hidden) {
                        window.__pull.hidden = getComputedStyle(stage).visibility;
                        // 图早就在缓存里时第一帧就能露面；要保证的是露面时封面和第一叶的图都已经到位
                        const first = [stage.querySelector('.ac-riffle__cover'), stage.querySelector('.ac-riffle__leaf')];
                        window.__pull.ready = first.every((node) => [...(node?.querySelectorAll('img') ?? [])]
                            .every((img) => img.complete && img.naturalWidth > 0));
                    }
                    if (stage && getComputedStyle(stage).visibility === 'visible') {
                        window.__pull.shown = performance.now();
                        return;
                    }
                    requestAnimationFrame(watch);
                };
                watch();
            }, { capture: true });
        });
        const ribbon = await page.locator('.ac-book__ribbon').boundingBox();
        await page.mouse.click(ribbon.x + ribbon.width / 2, ribbon.y + ribbon.height - 6);
        await page.waitForSelector('.ac-riffle', { state: 'attached' });
        await page.waitForSelector('.ac-riffle', { state: 'detached', timeout: 6000 });
        const { pull, long } = await page.evaluate(() => ({ pull: window.__pull, long: window.__long }));
        const lag = pull.shown - pull.at;
        console.log(`书签${name}`, '起翻', `${Math.round(lag)}ms`, '最长任务', Math.max(0, ...long));
        assert.ok(pull.hidden === 'hidden' || pull.ready, '图到位之前不能露面');
        assert.ok(lag < 420, `拉书签后 ${Math.round(lag)}ms 才动`);
        assert.ok(Math.max(0, ...long) < 300, `主线程卡了 ${Math.max(...long)}ms`);
        assert.deepEqual(errors, []);
        await page.close();
    });
}

test('翻页后星星保持正常亮度，不会在等闪烁延迟时亮得刺眼', async () => {
    const { page, errors } = await openBook();
    for (let i = 0; i < 3; i += 1) {
        await page.mouse.wheel(0, 120);
        await page.waitForTimeout(60);
    }
    await page.waitForTimeout(750);
    const { count, brightest } = await page.evaluate(() => {
        const dust = [...document.querySelectorAll('.ac-leaf[data-visible] .ac-cf__spark--dust')];
        return { count: dust.length, brightest: Math.max(...dust.map((node) => Number(getComputedStyle(node).opacity))) };
    });
    assert.ok(count > 0, '要有星点可查');
    assert.ok(brightest <= 0.33, `星点亮到了 ${brightest}`);
    assert.deepEqual(errors, []);
    await page.close();
});

test('滚到书的两端：翻不动时不报错、不留飞行层', async () => {
    const { page, errors } = await openBook('binding=sequential&fresh=1&at=2');
    for (let i = 0; i < 16; i += 1) {
        await page.mouse.wheel(0, -120);
        await page.waitForTimeout(30);
    }
    await page.waitForTimeout(900);
    assert.equal(await page.evaluate(() => window.__book.page), 0);
    assert.equal(await page.locator('.ac-leaf.is-flying').count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
});

test('翻完之后页面可以正常点击翻页', async () => {
    const { page, errors } = await openBook();
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(800);
    const before = await page.evaluate(() => window.__book.page);
    const box = await page.locator('.ac-book__pages').boundingBox();
    await page.mouse.click(box.x + box.width * 0.94, box.y + box.height * 0.97);
    await page.waitForTimeout(1300);
    assert.equal(await page.evaluate(() => window.__book.page), before + 1);
    assert.deepEqual(errors, []);
    await page.close();
});

test('飞行途中销毁册子不报错', async () => {
    const { page, errors } = await openBook();
    await page.mouse.wheel(0, 120);
    await page.evaluate(() => window.__book.destroy());
    await page.waitForTimeout(700);
    assert.deepEqual(errors, []);
    await page.close();
});

test('书签跳转：掠过足够多的页，全程不报错，落点正确', async () => {
    const { page, errors } = await openBook('binding=sequential&fresh=1&at=40');
    // 书签上半截压在书底下，点露在外面的尾巴
    const ribbon = await page.locator('.ac-book__ribbon').boundingBox();
    await page.mouse.click(ribbon.x + ribbon.width / 2, ribbon.y + ribbon.height - 6);
    await page.waitForFunction(() => document.querySelectorAll('.ac-riffle__leaf').length >= 12, null, { timeout: 2500 });
    await page.waitForSelector('.ac-riffle', { state: 'detached', timeout: 6000 });
    const { pageNow, count } = await page.evaluate(() => ({ pageNow: window.__book.page, count: window.__book.pageCount }));
    assert.ok(pageNow === 0 || pageNow === count, `落在第 ${pageNow} 页`);
    assert.deepEqual(errors, []);
    await page.close();
});

test('反向滚动立刻改向，不把欠的页翻完', async () => {
    const { page, errors } = await openBook();
    await page.evaluate(recorder);
    for (let i = 0; i < 8; i += 1) {
        await page.mouse.wheel(0, 120);
        await page.waitForTimeout(25);
    }
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(900);
    const { wheels, now } = await page.evaluate(() => ({ ...window.__motion, now: window.__book.page }));
    const reverse = wheels.find((wheel) => wheel.dy < 0);
    // 页码起飞时就更新了，反向后往回翻一页：不能比反向那一刻更靠前
    const delta = now - reverse.page;
    assert.ok(delta <= 0, `反向后还往前多翻了：${delta}`);
    assert.deepEqual(errors, []);
    await page.close();
});

/* ── 分档 ─────────────────────────────────────────────────────────────── */

test('按游玩时长分三档，时长未知走标准档', () => {
    const tier = (hours) => introTierOf({ playtimeMin: hours * 60 });
    assert.equal(tier(0.5), 'fast');
    assert.equal(tier(14.9), 'fast');
    assert.equal(tier(15), 'standard');
    assert.equal(tier(50), 'standard');
    assert.equal(tier(50.1), 'heavy');
    assert.equal(tier(400), 'heavy');
    for (const card of [{ playtimeMin: null }, { playtimeMin: 0 }, {}, null]) assert.equal(introTierOf(card), 'standard');
});

/* ── 音效 ─────────────────────────────────────────────────────────────── */

test('入册音效：确定、不爆音、音量压得住、不是硬切进来的', () => {
    const rate = 48000;
    const first = renderIntroSfx(rate);
    const second = renderIntroSfx(rate);
    for (const tier of ['lightning', 'fire', 'standard', 'heavy']) {
        const samples = first[tier];
        assert.deepEqual(samples, second[tier], `${tier} 每次渲染应该一致`);
        assert.ok(samples.every(Number.isFinite), `${tier} 不能有 NaN`);
        const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
        assert.ok(peak <= 0.4, `${tier} 峰值 ${peak}`);
        assert.ok(Math.abs(samples.at(-1)) < 1e-3, `${tier} 结尾要收干净`);

        // 落点之前有预告：开头是渐入的，且落点前已经有声音，声音不是凭空冒出来的
        const land = Math.round((INTRO_LEAD[tier] / 1000) * rate);
        const rms = (from, to) => Math.sqrt(samples.slice(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from));
        assert.ok(rms(0, 96) < rms(land - 2400, land), `${tier} 开头要比落点前轻`);
        assert.ok(rms(land - 2400, land) > 1e-3, `${tier} 落点前要有预告`);

        // 落点不能一个采样就冲到顶
        const window = samples.slice(land, land + 4).reduce((max, value) => Math.max(max, Math.abs(value)), 0);
        assert.ok(window < peak, `${tier} 落点起音太硬`);
    }
});

/* ── 入册流程 ─────────────────────────────────────────────────────────── */

const INSTRUMENT = () => {
    const state = { contexts: [], starts: [] };
    window.__sound = state;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
        constructor(...args) { super(...args); state.contexts.push(this); }
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function patched(when = 0, offset = 0) {
        state.starts.push({ delay: when - this.context.currentTime, offset, seconds: this.buffer?.duration ?? 0 });
        return start.call(this, when, offset);
    };
};

async function runTier(page, tier, style = null) {
    return page.evaluate(async ([name, fast]) => {
        const startedAt = performance.now();
        const card = await window.__demoIntro(name, fast);
        return { name: card?.name, elapsed: performance.now() - startedAt };
    }, [tier, style]);
}

const leftovers = (page) => page.evaluate(() => ({
    nodes: document.querySelectorAll('.ac-intro, .ac-intro-veil, .ac-intro-burst, .ac-intro-sparks, .ac-intro-fx, .ac-intro-overlay, .ac-intro-film, [data-seated]').length,
    incoming: document.querySelectorAll('.ac-slot[data-incoming]').length,
    intro: document.querySelector('.ac-book').hasAttribute('data-intro'),
    transform: document.querySelector('.ac-book').style.transform,
}));

// 上限只防卡住不收尾：起播前要翻到那一页、等封面图，机器忙的时候会多出一两秒
for (const [tier, style, min] of [
    ['fast', 'lightning', ARC.end],
    ['fast', 'fire', FORGE.end],
    ['standard', null, STANDARD_LAND_AT],
    ['heavy', null, HEAVY_END],
]) {
    test(`入册「${style ?? tier}」：时长对得上，播完不留残余`, async () => {
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        const errors = [];
        page.on('pageerror', (err) => errors.push(err.message));
        await page.addInitScript(INSTRUMENT);
        await page.goto(`${base}/preview/cardpack.html?binding=sequential&fresh=1`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.ac-card');
        await page.mouse.click(8, 8); // 解锁音频，和用户点进卡包一样
        await page.waitForTimeout(400);
        const { name, elapsed } = await runTier(page, tier, style);
        console.log(style ?? tier, name, `${Math.round(elapsed)}ms`);
        assert.ok(name, '要有这一档的卡');
        assert.ok(elapsed > min && elapsed < min + 3000, `${tier} 播了 ${elapsed.toFixed(0)}ms`);
        assert.deepEqual(await leftovers(page), { nodes: 0, incoming: 0, intro: false, transform: '' });
        const visible = await page.locator('.ac-leaf[data-visible] .ac-card').allTextContents();
        assert.ok(visible.join(' ').includes(name), `入册后要看得到 ${name}`);
        assert.deepEqual(errors, []);
        await page.close();
    });
}

/** 等替身卡挂上动画（节点先挂、动画稍后才加），全部停住，好按时刻查看 */
async function freeze(page, style) {
    await page.evaluate((fast) => { window.__demoIntro('fast', fast); }, style);
    await page.waitForFunction(() => document.querySelector('.ac-intro__card')?.getAnimations().length > 0);
    await page.evaluate(() => {
        window.__held = document.getAnimations().filter((anim) => anim.effect?.target?.closest?.('.ac-intro'));
        window.__at = (ms) => window.__held.forEach((anim) => { anim.pause(); anim.currentTime = ms; });
    });
}

test('快速通关：卡片就在卡槽里现身，不倾斜、不横移', async () => {
    const moments = { lightning: [ARC.strike + 5, ARC.land + 55, ARC.end - 50], fire: [FORGE.start + 200, FORGE.land, FORGE.end - 50] };
    for (const style of ['lightning', 'fire']) {
        const { page, errors } = await openBook('binding=sequential&fresh=1&introSound=0');
        await freeze(page, style);
        const rects = await page.evaluate((times) => times.map((ms) => {
            window.__at(ms);
            const box = document.querySelector('.ac-intro__card').getBoundingClientRect();
            return { x: box.left + box.width / 2, y: box.top + box.height / 2, height: box.height, ratio: box.height / box.width };
        }), moments[style]);
        const rest = rects.at(-1);
        for (const rect of rects) {
            assert.ok(Math.abs(rect.x - rest.x) < 1.5, `${style} 横移了：${JSON.stringify(rects)}`);
            assert.ok(Math.abs(rect.y - rest.y) < rest.height * 0.03, `${style} 离开了卡槽：${JSON.stringify(rects)}`);
            assert.ok(Math.abs(rect.ratio - 1.4) < 0.02, `${style} 倾斜或变形了：${JSON.stringify(rects)}`);
        }
        assert.deepEqual(errors, []);
        await page.close();
    }
});

test('火焰：火线从卡槽底往上走，烧到哪里卡片才露到哪里', async () => {
    assert.ok(FORGE.start < FORGE.land && FORGE.land < FORGE.burn && FORGE.burn < FORGE.end);
    const { page, errors } = await openBook('binding=sequential&fresh=1&introSound=0');
    await freeze(page, 'fire');
    // 舞台的裁切上边界：100% 是一点没露，0% 是整张露出来
    const hidden = await page.evaluate((times) => times.map((ms) => {
        window.__at(ms);
        const stage = document.querySelector('.ac-intro__card').closest('.ac-intro');
        return parseFloat(/inset\(([-\d.]+)/.exec(getComputedStyle(stage).clipPath)?.[1]);
    }), [0.02, 0.3, 0.6, 0.98].map((k) => FORGE.start + (FORGE.land - FORGE.start) * k));
    assert.ok(hidden[0] > 85, `刚点着时卡片还不能露面：${hidden}`);
    assert.ok(hidden.every((v, i) => i === 0 || v < hidden[i - 1]), `应该一路往上露：${hidden}`);
    assert.ok(hidden[3] < 15, `烧到顶时要整张露出来：${hidden}`);
    assert.deepEqual(errors, []);
    await page.close();
});

test('书签：中段的叶去掉星星高光但保留封面和文字，首尾保持完整', async () => {
    const { page, errors } = await openBook('binding=sequential&fresh=1&at=8&perPage=4');
    const ribbon = await page.locator('.ac-book__ribbon').boundingBox();
    await page.mouse.click(ribbon.x + ribbon.width / 2, ribbon.y + ribbon.height - 6);
    await page.waitForFunction(() => document.querySelectorAll('.ac-riffle__leaf').length >= 9, null, { timeout: 2500 });
    const report = await page.evaluate(() => {
        const leaves = [...document.querySelectorAll('.ac-riffle__leaf')];
        const lite = leaves.filter((leaf) => leaf.classList.contains('ac-riffle__leaf--lite'));
        return {
            firstFull: !leaves[0].classList.contains('ac-riffle__leaf--lite'),
            lite: lite.length,
            heaviest: Math.max(...lite.map((leaf) => leaf.querySelectorAll('*').length)),
            sparks: lite.reduce((sum, leaf) => sum + leaf.querySelectorAll('.ac-cf__spark, .ac-card__glare, .ac-cb__gloss, .ac-card__shadow').length, 0),
            titles: lite.reduce((sum, leaf) => sum + leaf.querySelectorAll('.ac-cf__title, .ac-cf__perfect, .ac-cf__stats').length, 0),
            art: lite.reduce((sum, leaf) => sum + leaf.querySelectorAll('.ac-cf__art, .ac-cb__art').length, 0),
        };
    });
    assert.ok(report.firstFull, '第一叶要和真实页面一致');
    assert.ok(report.lite >= 6, `只有 ${report.lite} 叶去掉了特效`);
    assert.equal(report.sparks, 0, '中段不带星星和高光');
    assert.ok(report.titles > 0, '文字要保留');
    assert.ok(report.art > 0, '封面要保留');
    assert.ok(report.heaviest < 200, `一叶就有 ${report.heaviest} 个节点`);
    await page.waitForSelector('.ac-riffle', { state: 'detached', timeout: 6000 });
    assert.deepEqual(errors, []);
    await page.close();
});

test('入册特效不干扰其他区域：画布只罩卡槽附近，碰不到左页', async () => {
    for (const style of ['lightning', 'fire']) {
        const { page, errors } = await openBook('binding=sequential&fresh=1&introSound=0');
        await page.evaluate((fast) => { window.__demoIntro('fast', fast); }, style);
        await page.waitForSelector('.ac-intro-fx', { state: 'attached' });
        const gap = await page.evaluate(() => {
            const book = document.querySelector('.ac-book').getBoundingClientRect();
            const canvas = document.querySelector('.ac-intro-fx').getBoundingClientRect();
            return (canvas.left - book.left) / book.width;
        });
        assert.ok(gap > 0.3, `${style} 的画布伸到了左页中央：${gap}`);
        await page.waitForSelector('.ac-intro-fx', { state: 'detached', timeout: 6000 });
        assert.deepEqual(errors, []);
        await page.close();
    }
});

test('快速通关不指定演出时，闪电和火焰轮流播，刷新后接着轮', async () => {
    const { page, errors } = await openBook('binding=sequential&fresh=1&introSound=0');
    const play = () => page.evaluate(async () => {
        let seen = null;
        const watch = new MutationObserver(() => {
            if (document.querySelector('.ac-intro-heat')) seen = 'fire';
            if (document.querySelector('.ac-intro-plate')) seen = 'lightning';
        });
        watch.observe(document.body, { childList: true, subtree: true });
        await window.__demoIntro('fast');
        watch.disconnect();
        return seen;
    });
    const first = await play();
    const second = await play();
    assert.deepEqual([first, second].sort(), ['fire', 'lightning']);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.ac-card');
    await page.waitForTimeout(500);
    assert.equal(await play(), first, '刷新后要接着轮');
    assert.deepEqual(errors, []);
    await page.close();
});

test('闪电和火焰的画布真的画出了东西，全程不报错', async () => {
    for (const style of ['lightning', 'fire']) {
        const { page, errors } = await openBook('binding=sequential&fresh=1&introSound=0');
        await page.evaluate((fast) => { window.__demoIntro('fast', fast); }, style);
        await page.waitForSelector('.ac-intro-fx', { state: 'attached' });
        // WebGL 画完这一帧就会清掉，所以排在它后面同一帧里抄出来数
        const lit = await page.evaluate(() => new Promise((resolve) => {
            const copy = document.createElement('canvas');
            const pen = copy.getContext('2d', { willReadFrequently: true });
            const until = performance.now() + 1000;
            let most = 0;
            const count = () => {
                const canvas = document.querySelector('.ac-intro-fx');
                if (!canvas || performance.now() > until) return resolve(most);
                [copy.width, copy.height] = [canvas.width, canvas.height];
                pen.drawImage(canvas, 0, 0);
                const { data } = pen.getImageData(0, 0, copy.width, copy.height);
                let n = 0;
                for (let i = 3; i < data.length; i += 16) if (data[i] > 24) n += 1;
                most = Math.max(most, n);
                requestAnimationFrame(count);
            };
            requestAnimationFrame(count);
        }));
        assert.ok(lit > 200, `${style} 画布上只有 ${lit} 个亮点`);
        await page.waitForSelector('.ac-intro-fx', { state: 'detached', timeout: 6000 });
        assert.deepEqual(errors, []);
        await page.close();
    }
});

test('音效的落点对得上动画的落槽', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.addInitScript(INSTRUMENT);
    await page.goto(`${base}/preview/cardpack.html?binding=sequential&fresh=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.ac-card');
    await page.mouse.click(8, 8);
    await page.waitForTimeout(400);
    for (const [tier, style, act, land] of [['fast', 'lightning', 'lightning', ARC.land], ['fast', 'fire', 'fire', FORGE.land], ['standard', null, 'standard', STANDARD_LAND_AT], ['heavy', null, 'heavy', HEAVY_LAND_AT]]) {
        await page.evaluate(() => { window.__sound.starts.length = 0; });
        await runTier(page, tier, style);
        const started = await page.evaluate(() => window.__sound.starts);
        assert.equal(started.length, 1, `${act} 只响一次`);
        // 反推声音落点：开始时刻 + lead - 已跳过的部分，和动画落点相差不超过 150ms
        const soundLand = started[0].delay * 1000 + INTRO_LEAD[act] - started[0].offset * 1000;
        assert.ok(Math.abs(soundLand - land) < 150, `${act} 声音落点 ${soundLand.toFixed(0)} / 动画 ${land}`);
    }
    await page.close();
});

test('标准和厚重从侧面插进去，落槽的震动也是横的', async () => {
    const { page, errors } = await openBook('binding=sequential&fresh=1&introSound=0');
    for (const tier of ['standard', 'heavy']) {
        const seen = await page.evaluate(async (name) => {
            const book = document.querySelector('.ac-book');
            const range = { x: [0, 0], y: 0, side: null };
            let on = true;
            const watch = () => {
                const slot = document.querySelector('.ac-slot[data-inserting]');
                if (slot) range.side = slot.closest('.ac-page--left') ? 'left' : 'right';
                const css = getComputedStyle(book).transform;
                if (css !== 'none') {
                    const m = new DOMMatrix(css);
                    range.x = [Math.min(range.x[0], m.e), Math.max(range.x[1], m.e)];
                    range.y = Math.max(range.y, Math.abs(m.f));
                }
                if (on) requestAnimationFrame(watch);
            };
            watch();
            await window.__demoIntro(name);
            on = false;
            return range;
        }, tier);
        const [back, push] = seen.side === 'right' ? seen.x : [-seen.x[1], -seen.x[0]];
        assert.ok(push > 0.5, `${tier} 要顺着插入方向顶一下：${JSON.stringify(seen)}`);
        assert.ok(back < 0 && -back < push, `${tier} 回弹要比顶出去的小：${JSON.stringify(seen)}`);
        assert.equal(seen.y, 0, `${tier} 不该上下震`);
    }
    assert.deepEqual(errors, []);
    await page.close();
});

test('厚重档总时长和常量一致', () => {
    assert.ok(HEAVY_END > HEAVY_LAND_AT);
    assert.ok(HEAVY_END >= 5000 && HEAVY_END <= 6000, `${HEAVY_END}`);
});

test('关掉音效后完全不出声', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.addInitScript(INSTRUMENT);
    await page.goto(`${base}/preview/cardpack.html?binding=sequential&fresh=1&introSound=0`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.ac-card');
    await page.mouse.click(8, 8);
    await page.waitForTimeout(300);
    await runTier(page, 'fast');
    assert.deepEqual(await page.evaluate(() => window.__sound.contexts.length), 0);
    await page.close();
});

test('没有用户手势时：动画照常，音效跳过，之后也不会补响', async () => {
    // page.evaluate 自带用户手势，所以这里让预览页自己定时触发入册，
    // 播完之前不能调用任何 evaluate / waitForSelector
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.addInitScript(INSTRUMENT);
    await page.goto(`${base}/preview/cardpack.html?binding=sequential&fresh=1&intro=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6500);
    assert.deepEqual(await leftovers(page), { nodes: 0, incoming: 0, intro: false, transform: '' });
    const silent = await page.evaluate(() => ({
        created: window.__sound.contexts.length,
        state: window.__sound.contexts[0]?.state,
        starts: window.__sound.starts.length,
    }));
    assert.equal(silent.created, 1, '入册时应该尝试过出声');
    assert.equal(silent.state, 'suspended');
    assert.equal(silent.starts, 0, '解锁不了就不能排上音效');
    await page.mouse.click(8, 8);
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => window.__sound.starts.length), 0, '解锁后不能补响');
    assert.deepEqual(errors, []);
    await page.close();
});

test('入册中途离开：书销毁时不报错', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${base}/preview/cardpack.html?binding=sequential&fresh=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.ac-card');
    await page.evaluate(() => {
        window.__demoIntro('fast', 'fire');
        setTimeout(() => window.__book.destroy(), 900);
    });
    await page.waitForTimeout(1800);
    assert.deepEqual(errors, []);
    await page.close();
});

test('前后翻页时预排星点合在一层，阅读时原位恢复每颗动画', async () => {
    const { page, errors } = await openBook('binding=sequential&perPage=4&fresh=1&at=18');
    try {
        for (const dir of [1, -1]) {
            const report = await page.evaluate(async dir => {
                const pages = document.querySelector('.ac-book__pages');
                const old = pages.querySelector('[data-reading] .ac-cf__spark--dust');
                const roll = () => pages.dispatchEvent(new WheelEvent('wheel', { deltaY: dir*100, bubbles: true, cancelable: true }));
                roll();
                const paused = getComputedStyle(old).animationPlayState;
                const box = pages.querySelector('.ac-leaf[data-show-front] > .ac-leaf__face--front .ac-cf__sparkles, .ac-leaf[data-show-back] > .ac-leaf__face--back .ac-cf__sparkles');
                const print = box.querySelector('.ac-cf__dust-print');
                const marks = print?.querySelector('path').getAttribute('d').match(/M/g)?.length;
                const compact = !!marks && !box.querySelector('.ac-cf__spark--dust') &&
                    getComputedStyle(print).opacity === '0.32' && !box.getAnimations({subtree:true}).length;
                await Promise.all([...pages.querySelectorAll('.is-flying')].flatMap(n => n.getAnimations().map(a => a.finished)));
                await new Promise(resolve => requestAnimationFrame(resolve));
                const dust = [...box.querySelectorAll('.ac-cf__spark--dust')];
                const resumed = !!box.closest('[data-reading]') && !box.querySelector('svg') && dust.length > 0 &&
                    dust.every(n => getComputedStyle(n).animationPlayState === 'running' && n.getAnimations().length === 1);
                return { paused, compact, resumed, count: dust.length, marks };
            }, dir);
            assert.equal(report.paused, 'paused');
            assert.ok(report.resumed);
            if (dir > 0) {
                assert.ok(report.compact);
                assert.equal(report.count, report.marks);
            }
        }
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('滚轮把远端卡页移到空闲时段，翻完恢复装饰，关册取消排队任务', async () => {
    const { page, errors } = await openBook('binding=sequential&perPage=4&fresh=1&at=18');
    try {
        const result = await page.evaluate(() => {
            const tasks = new Map();
            let id = 0;
            window.requestIdleCallback = cb => { tasks.set(++id, cb); return id; };
            window.cancelIdleCallback = key => tasks.delete(key);
            const pages = document.querySelector('.ac-book__pages');
            const leaves = () => [...pages.querySelectorAll('.ac-leaf')];
            const before = new Set(leaves());
            const page = window.__book.page;
            const wheel = () => pages.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true, bubbles: true }));
            window.__probe = { tasks, wheel };
            wheel();
            const now = window.__book.page;
            const onInput = leaves().filter(node => !before.has(node)).length;
            const reading = pages.querySelectorAll('[data-reading]').length;
            const pending = tasks.size;
            for (const [key, fn] of tasks) {
                tasks.delete(key);
                fn();
            }
            const added = leaves().filter(node => !before.has(node));
            return { turns: now - page, onInput, reading, pending, added: added.length,
                active: added.some(node => node.querySelector('[tabindex="0"]')) };
        });
        assert.deepEqual(result, { turns: 1, onInput: 0, reading: 0, pending: 1, added: 1, active: false });
        await page.waitForSelector('.ac-leaf.is-flying', { state: 'detached' });
        assert.equal(await page.locator('.ac-leaf__face[data-reading] .ac-page__film:visible').count(), 2);
        const cleanup = await page.evaluate(() => {
            const { tasks, wheel } = window.__probe;
            wheel();
            const queued = tasks.size;
            window.__book.destroy();
            return { queued, left: tasks.size };
        });
        assert.deepEqual(cleanup, { queued: 1, left: 0 });
        assert.deepEqual(errors, []);
    } finally {
        await page.close();
    }
});

test('连滚只加快先起飞的叶和对应阴影，落页恢复完整卡面', async () => {
    const { page, errors } = await openBook('binding=sequential&perPage=4&fresh=1&at=18');
    try {
        const result = await page.evaluate(async () => {
            const pages = document.querySelector('.ac-book__pages');
            const wheel = () => pages.dispatchEvent(new WheelEvent('wheel', { deltaY:100, cancelable:true, bubbles:true }));
            const first = window.__book.page;
            wheel();
            const leaf = pages.querySelector('.ac-leaf.is-flying');
            const motion = leaf.getAnimations()[0];
            const speed = motion.playbackRate;
            const alwaysVisible = ['.ac-page__film','.ac-cf__rays','.ac-cf__sparkles','.ac-cf__spark'].every(selector=>{
                const node = leaf.querySelector(selector);
                return node && getComputedStyle(node).display !== 'none';
            });
            const onTop = [...pages.querySelectorAll('.ac-leaf:is([data-rest],[data-visible],.is-flying)')];
            const under = [...pages.querySelectorAll('.ac-leaf:not([data-rest],[data-visible],.is-flying)')];
            const stacked = onTop.length >= 3 && under.length > 0 &&
                onTop.every(n=>getComputedStyle(n).opacity === '1') &&
                under.every(n=>getComputedStyle(n).opacity === '0');
            const shadows = [...leaf.querySelectorAll('.ac-page__shade')].flatMap(n=>n.getAnimations());
            const nextTurn = new Promise(resolve => {
                const observer = new MutationObserver(() => {
                    if (window.__book.page === first+2) {
                        observer.disconnect();
                        resolve();
                    }
                });
                observer.observe(pages,{attributes:true,subtree:true,attributeFilter:['class']});
                setTimeout(()=>{ observer.disconnect();resolve(); },1000);
            });
            wheel();
            await nextTurn;
            await Promise.all([motion,...shadows].map(a=>a.ready));
            return { alwaysVisible, stacked, turns:window.__book.page-first, speed, follow:motion.playbackRate,
                shades:shadows.map(a=>a.playbackRate) };
        });
        assert.deepEqual(result,{alwaysVisible:true,stacked:true,turns:2,speed:1,follow:2,shades:[2,2]});
        await page.waitForSelector('.ac-leaf.is-flying',{state:'detached'});
        const visible = page.locator('.ac-leaf__face[data-reading] .ac-cf__rays');
        assert.ok(await visible.count()>0);
        assert.ok(await visible.first().isVisible());
        assert.equal(await page.locator('.ac-leaf.is-trailing,.ac-leaf[data-rest]').count(),0);
        assert.deepEqual(errors,[]);
    } finally {
        await page.close();
    }
});
