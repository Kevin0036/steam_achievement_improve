/**
 * 新手引导和更新提示的回归测试。跑的是预览页和真实的 book.js / onboarding.js，用真实的鼠标操作。
 *
 * 预览服务要先开着：npm run preview
 * Playwright 的位置用 AC_PLAYWRIGHT_MODULE 指定（同 test-book-motion.mjs）。
 */

import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'C:/Users/Kevin/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const BASE = process.env.AC_PREVIEW_URL ?? 'http://127.0.0.1:4173';
const STEPS = ['翻开封面', '翻一页', '把卡片抽出来', '调一下封面', '拉一下书签', '再翻一页，把书合上'];

let browser;
before(async () => {
    browser = await chromium.launch({ ...(process.env.AC_CHROMIUM ? { executablePath: process.env.AC_CHROMIUM } : { channel: 'msedge' }), headless: true });
});
after(async () => { await browser?.close(); });

async function openBook(query, viewport = { width: 1280, height: 800 }, options = {}) {
    const context = await browser.newContext({ viewport, ...options });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(`${BASE}/preview/cardpack.html?owner=Player&introSound=0&${query}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.ac-book');
    await page.waitForTimeout(700);
    return { page, errors };
}
async function openGuide(query = 'binding=sequential', viewport, options) {
    const opened = await openBook(query, viewport, options);
    await opened.page.evaluate(() => { window.__onboard(); });
    await opened.page.waitForSelector('.ac-guide__bar');
    return opened;
}
const step = (page) => page.evaluate(() => document.querySelector('.ac-guide__title')?.textContent ?? null);
const stamps = (page) => page.evaluate(() => document.querySelectorAll('.ac-guide__stamp[data-done]').length);
const next = (page) => page.click('.ac-guide__next');
const reach = (page, title) => page.waitForFunction((t) => document.querySelector('.ac-guide__title')?.textContent === t, title, { timeout: 9000 });
async function goToStep(page, title) {
    for (const name of STEPS) {
        await reach(page, name);
        await page.waitForTimeout(250);
        if (name === title) return;
        await next(page);
    }
}

// 每条测试各开一个独立的窗口，三条一起跑
describe('新手引导', { concurrency: 3 }, () => {
    for (const [name, query, viewport] of [
        ['单卡', 'binding=sequential', undefined],
        ['四卡最新优先', 'perPage=4&years=1&tabs=1', undefined],
        ['小窗口', 'binding=sequential', { width: 900, height: 560 }],
    ]) {
        test(`${name}：一路点下一步能走完，说明栏不出窗口，结束停在封面并记得原来那页`, async () => {
            const { page, errors } = await openGuide(`${query}&fresh=1&at=20`, viewport);
            for (const title of STEPS) {
                await reach(page, title);
                await page.waitForTimeout(250);
                const fits = await page.evaluate(async () => {
                    // 等说明栏滑入停稳再量
                    await Promise.all(document.querySelector('.ac-guide__bar').getAnimations().map((a) => a.finished));
                    const r = document.querySelector('.ac-guide__bar').getBoundingClientRect();
                    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
                });
                assert.ok(fits, `${title} 说明栏出窗口`);
                await next(page);
            }
            await page.waitForSelector('.ac-onboarding--finish');
            assert.equal(await stamps(page), 4, '没抽卡、没调封面就不给那两枚章');
            assert.equal(await page.textContent('.ac-onboarding__title'), '基本操作就这些');
            await page.click('.ac-onboarding__next');
            await page.waitForSelector('.ac-guide', { state: 'detached' });
            const end = await page.evaluate(() => ({ face: window.__book.closedFace, page: window.__book.page }));
            assert.equal(end.face, 'front');
            assert.ok(end.page > 0, '翻开要能回到原来那页');
            assert.deepEqual(errors, []);
            await page.context().close();
        });
    }

    test('亲手翻开、翻页都算做到，盖章后自动走下一步', async () => {
        const { page, errors } = await openGuide('binding=sequential&fresh=1');
        await reach(page, '翻开封面');
        await page.click('.ac-shut__outer');
        await reach(page, '翻一页');
        assert.equal(await stamps(page), 1);
        await page.waitForTimeout(300);
        await page.mouse.move(800, 420);
        await page.mouse.wheel(0, 120);
        await reach(page, '把卡片抽出来');
        assert.equal(await stamps(page), 2);
        assert.deepEqual(errors, []);
        await page.context().close();
    });

    test('抽出卡片换成转卡的说明，Esc 只放回卡片，放回才盖章', async () => {
        const { page, errors } = await openGuide('binding=sequential&fresh=1&at=12');
        await goToStep(page, '把卡片抽出来');
        const at = await page.evaluate(() => {
            const r = [...document.querySelectorAll('.ac-leaf[data-visible] .ac-card')].find((n) => n.tabIndex === 0).getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await page.waitForTimeout(260);
        await page.mouse.move(at.x + 90, at.y, { steps: 8 });
        await page.mouse.up();
        await page.waitForFunction(() => /Esc/.test(document.querySelector('.ac-guide__desc').textContent));
        assert.equal(await stamps(page), 2);
        await page.waitForTimeout(900);
        await page.keyboard.press('Escape');
        await reach(page, '调一下封面');
        assert.equal(await stamps(page), 3);
        assert.deepEqual(errors, []);
        await page.context().close();
    });

    test('抽卡这一步点了「重新入册」：等入册动画播完才盖章', async () => {
        const { page, errors } = await openGuide('binding=sequential&fresh=1&at=12');
        await goToStep(page, '把卡片抽出来');
        await page.locator('.ac-leaf[data-visible] .ac-card[tabindex="0"]').first().press('Enter');
        await page.waitForSelector('.ac-inspect[data-phase="ready"]');
        await page.waitForTimeout(400);
        await page.click('.ac-inspect__replay');
        await page.waitForSelector('.ac-intro', { state: 'attached' });
        await page.waitForTimeout(500);
        assert.equal(await stamps(page), 2, '还在演，先不盖章');
        await page.waitForFunction(() => !document.querySelector('.ac-book[data-intro]'), null, { timeout: 15000 });
        await reach(page, '调一下封面');
        assert.equal(await stamps(page), 3);
        assert.deepEqual(errors, []);
        await page.context().close();
    });

    test('停在没有卡的年份页时，抽卡这一步先摊开到最近的一页卡', async () => {
        const { page, errors } = await openBook('binding=sequential&years=1&fresh=1&atYear=2025');
        await page.waitForTimeout(2600);
        await page.evaluate(() => { window.__onboard(); });
        await goToStep(page, '把卡片抽出来');
        assert.ok(await page.evaluate(() => [...document.querySelectorAll('.ac-leaf[data-visible] .ac-card')].some((n) => n.tabIndex === 0)));
        assert.deepEqual(errors, []);
        await page.context().close();
    });

    test('长按右键打开取景编辑器：引导让开，Esc 只关编辑器，回来盖章走下一步', async () => {
        const { page, errors } = await openGuide('binding=sequential&fresh=1&at=12');
        await goToStep(page, '调一下封面');
        const at = await page.evaluate(() => {
            const r = [...document.querySelectorAll('.ac-leaf[data-visible] .ac-card')].find((n) => n.tabIndex === 0).getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await page.mouse.move(at.x, at.y);
        await page.mouse.down({ button: 'right' });
        await page.waitForSelector('.ac-coveredit', { timeout: 3000 });
        await page.mouse.up({ button: 'right' });
        await page.waitForFunction(() => document.querySelector('.ac-guide.is-away'));
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.ac-coveredit') && document.querySelector('.ac-guide:not(.is-away)'));
        await reach(page, '拉一下书签');
        assert.equal(await stamps(page), 3);
        assert.deepEqual(errors, []);
        await page.context().close();
    });

    test('右方向键等于下一步，Esc 和 × 都能退出并清干净', async () => {
        const { page, errors } = await openGuide('binding=sequential&fresh=1');
        await reach(page, '翻开封面');
        await page.keyboard.press('ArrowRight');
        await reach(page, '翻一页');
        await page.keyboard.press('Escape');
        await page.waitForSelector('.ac-guide', { state: 'detached' });
        await page.evaluate(() => { window.__onboard(); });
        await page.click('.ac-guide__skip');
        await page.waitForSelector('.ac-guide', { state: 'detached' });
        assert.deepEqual(errors, []);
        await page.context().close();
    });

    test('册子不在时不抛错，直接收场', async () => {
        const { page, errors } = await openBook('binding=sequential');
        const closed = await page.evaluate(async () => {
            const { showOnboarding } = await import('/theme/src/js/ac/onboarding.js');
            const empty = document.createElement('div');
            document.body.append(empty);
            let calls = 0;
            const guide = showOnboarding(empty, { onClose: () => { calls += 1; } });
            guide.destroy();
            empty.remove();
            return calls;
        });
        assert.equal(closed, 1);
        assert.deepEqual(errors, []);
        await page.context().close();
    });

    test('新用户看引导，看过旧引导的只看更新提示，看过的不再弹', async () => {
        const { page } = await openBook('binding=sequential');
        const result = await page.evaluate(async () => {
            const { markIntroSeen, pendingIntro } = await import('/theme/src/js/ac/onboarding.js');
            const key = 'ac:v1:onboarding';
            const check = (value) => {
                if (value == null) localStorage.removeItem(key);
                else localStorage.setItem(key, value);
                return pendingIntro();
            };
            const seen = { fresh: check(null), junk: check('yes'), v1: check('1'), v2: check('2'), v3: check('3') };
            localStorage.setItem(key, '2');
            markIntroSeen();
            seen.after = pendingIntro();
            return seen;
        });
        assert.deepEqual(result, { fresh: 'guide', junk: 'guide', v1: 'news', v2: 'news', v3: null, after: null });
        await page.context().close();
    });

    test('更新提示：摆着自己的封面和封底，能接着走引导，Esc 关闭', async () => {
        const { page, errors } = await openBook('binding=sequential&cover=1&fresh=1');
        await page.evaluate(() => { window.__news(); });
        assert.equal(await page.locator('.ac-onboarding--news .ac-cover').count(), 2);
        await page.keyboard.press('Escape');
        await page.waitForSelector('.ac-onboarding', { state: 'detached' });
        await page.evaluate(() => { window.__news(); });
        await page.click('.ac-onboarding__prev');
        await reach(page, '翻开封面');
        assert.equal(await page.locator('.ac-onboarding').count(), 0);
        assert.deepEqual(errors, []);
        await page.context().close();
    });

    test('减少动态效果时示范指针不动', async () => {
        const { page } = await openGuide('binding=sequential&fresh=1', undefined, { reducedMotion: 'reduce' });
        await page.waitForSelector('.ac-guide__ghost[data-gesture]', { state: 'attached' });
        await page.waitForTimeout(200);
        assert.equal(await page.evaluate(() => document.querySelector('.ac-guide').getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length), 0);
        await page.context().close();
    });
});
