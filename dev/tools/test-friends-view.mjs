/**
 * node --test tools/test-friends-view.mjs
 *
 * 好友宠物串门、好友新卡快报在真浏览器里的样子：进场、换位、互动中途被打断、信封拆开和收回。
 * 用 preview/friends.html，好友是编的。环境变量：AC_PLAYWRIGHT_MODULE / AC_CHROMIUM。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, describe, it } from 'node:test';
import { createPreviewServer } from './preview-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'playwright');

let browser;
let base;
const server = createPreviewServer();

before(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}/preview/friends.html?empty&quiet`;
    browser = await chromium.launch(process.env.AC_CHROMIUM ? { executablePath: process.env.AC_CHROMIUM } : { channel: 'msedge' });
});
after(async () => {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
});

/** 打开预览，等 n 位客人都站定 */
async function open(n) {
    const page = await browser.newPage({ viewport: { width: 1360, height: 820 } });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => { if (msg.type() === 'warning') errors.push(msg.text()); });
    await page.goto(base);
    await page.waitForFunction(() => window.preview);
    if (n) {
        await page.evaluate((n) => {
            const { set, playing, FRIENDS } = preview;
            set([1245620, 413150, 367520].slice(0, n).map((appid, i) => playing(FRIENDS[i], appid)));
        }, n);
        await page.waitForFunction((n) => preview.visitors.ready() === n, n, { timeout: 40000 });
    }
    return {
        page, errors,
        /** 从左到右每位客人的位置 */
        where: () => page.evaluate(() => [...document.querySelectorAll('.ac-guest')]
            .map((node) => ({ id: node.dataset.guest, x: Math.round(new DOMMatrixReadOnly(getComputedStyle(node).transform).m41) }))
            .sort((a, b) => a.x - b.x)),
        /** 御三家空下来就开演；演完的结果放在 window.done */
        play: (choice) => page.evaluate(async (choice) => {
            for (let i = 0; i < 120; i += 1) {
                const task = preview.visitors.play(choice);
                const started = await Promise.race([task.then(() => false), new Promise((resolve) => setTimeout(() => resolve(true), 60))]);
                if (started) {
                    window.done = null;
                    task.then((ok) => { window.done = ok; });
                    return true;
                }
                await new Promise((resolve) => setTimeout(resolve, 200));
            }
            return false;
        }, choice),
        over: () => page.waitForFunction(() => window.done !== null, null, { timeout: 20000 }),
        props: () => page.locator('.ac-prop').count(),
    };
}

describe('好友宠物串门', { concurrency: 3 }, () => {
    it('里面那位要玩时先和最外面的换位；演完不留道具，客人之间不重叠', async () => {
        const { page, errors, where, play, over, props } = await open(3);
        const before = await where();
        assert.ok(await play({ id: 'snack', index: 2 }));
        await over();
        const after = await where();
        assert.deepEqual(after.map((g) => g.x), before.map((g) => g.x));
        assert.deepEqual(after.map((g) => g.id), [before[2].id, before[1].id, before[0].id]);
        assert.equal(await props(), 0);
        assert.deepEqual(errors, []);
        await page.close();
    });

    it('追到一半御三家没空了，客人从半路跑回原位；球扔到一半好友下线，球跟着收走', async () => {
        const { page, errors, where, play, props } = await open(2);
        const home = await where();
        assert.ok(await play({ id: 'chase', index: 0 }));
        await page.waitForFunction((x) => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.ac-guest')).transform).m41 < x - 40, home[1].x);
        await page.evaluate(() => preview.rig.triggerDemo('doze'));
        await page.waitForTimeout(4000);
        assert.deepEqual(await where(), home);
        await page.evaluate(() => preview.rig.triggerDemo('greet'));
        assert.ok(await play({ id: 'ball', index: 0 }));
        await page.waitForSelector('.ac-prop', { state: 'attached' });
        await page.evaluate(() => preview.set([]));
        await page.waitForFunction(() => !document.querySelector('.ac-guest') && !document.querySelector('.ac-prop'), null, { timeout: 12000 });
        assert.equal(await props(), 0);
        assert.deepEqual(errors, []);
        await page.close();
    });

    it('信封落在旁边时不演追逐，客人不会从信封后面穿过去', async () => {
        const { page, errors, where, play, over } = await open(2);
        await page.evaluate(() => preview.send(preview.news(3)));
        await page.waitForSelector('.ac-mail', { state: 'attached' });
        await page.waitForTimeout(2200);
        const home = await where();
        const started = await play({ id: 'chase', index: 0 });
        for (let i = 0; i < 6; i += 1) {
            await page.waitForTimeout(200);
            assert.deepEqual(await where(), home);
        }
        if (started) await over();
        assert.deepEqual(errors, []);
        await page.close();
    });
});

describe('好友新卡快报', { concurrency: 3 }, () => {
    it('信封还没自己拆开就点了，也算数', async () => {
        const { page, errors } = await open(0);
        await page.evaluate(() => preview.send(preview.news(3)));
        await page.waitForFunction(() => document.querySelector('.ac-mail') && document.querySelector('.ac-mail').dataset.behind === undefined, null, { polling: 20 });
        assert.equal(await page.locator('.ac-fnews').count(), 0);
        await page.evaluate(() => document.querySelector('.ac-mail__hit').click());
        await page.waitForSelector('.ac-fnews', { timeout: 4000 });
        assert.deepEqual(errors, []);
        await page.close();
    });

    /** 商店上的图由这里应答：net.hold 里的先压着不给，net.down 时整个断网，missing 里的给 404 */
    const store = async (page, { hold = [], missing = [], down = false } = {}) => {
        const net = { asked: [], down, release: null };
        const gate = new Promise((resolve) => { net.release = resolve; });
        await page.route('**/store_item_assets/**', async (route) => {
            const file = route.request().url().split('/apps/')[1].split('?')[0];
            net.asked.push(file);
            if (net.down) return route.abort();
            if (missing.some((part) => file.endsWith(part))) return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' });
            if (hold.some((part) => file.endsWith(part))) await gate;
            const [w, h, color] = file.endsWith('header.jpg') ? [460, 215, '#d05a3c'] : [1920, 620, '#3c8ad0'];
            return route.fulfill({
                contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' },
                body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${color}"/></svg>`,
            }).catch(() => {});
        });
        await page.evaluate(async () => {
            const at = (id, file) => `https://shared.steamstatic.com/store_item_assets/steam/apps/${id}/${file}?t=1`;
            window.entries = (count) => preview.news(count).map((entry, i) => ({ ...entry, card: {
                ...entry.card, appid: 900 + i,
                art: { hero: [at(900 + i, 'library_hero.jpg')], header: [at(900 + i, 'header.jpg')], capsule: [], logo: [] },
            } }));
            window.view = await import('/theme/plugin/src/friendnewsview.js');
            window.covers = await import('/theme/plugin/src/friendcovers.js');
        });
        return net;
    };
    const shown = (page) => page.evaluate(() => [...document.querySelectorAll('.ac-fnews .ac-cf')].map((card) => {
        const art = card.querySelector('.ac-cf__art');
        return { art: art.dataset.shown !== undefined, src: art.getAttribute('src') ?? '', wide: art.naturalWidth, tone: card.style.getPropertyValue('--ac-tone') };
    }));
    const PLAIN = 'hsl(222 20% 34%)';

    it('封面还没下好：先垫着虚化的底图和亮一点的底色，不是黑卡；到了再淡入', async () => {
        const { page, errors } = await open(0);
        const net = await store(page, { hold: ['library_hero.jpg'] });
        await page.evaluate(() => { view.openFriendNews(document, entries(3)); });
        await page.waitForFunction(() => document.querySelectorAll('.ac-fnews__blur').length === 3);
        for (const card of await shown(page)) assert.deepEqual([card.art, card.tone], [false, PLAIN]);
        net.release();
        await page.waitForFunction(() => document.querySelectorAll('.ac-fnews .ac-cf__art[data-shown]').length === 3);
        for (const card of await shown(page)) assert.notEqual(card.tone, PLAIN);
        assert.deepEqual(errors, []);
        await page.close();
    });

    it('送信用的先下高清图，没有高清的用普通的，没有主视觉的用横幅；全下好了一摊开就在，看完从内存里删掉', async () => {
        const { page } = await open(0);
        const net = await store(page, { missing: ['901/library_hero_2x.jpg', '901/library_hero.jpg', '902/library_hero_2x.jpg'] });
        const whole = await page.evaluate(async () => {
            window.parcel = covers.createCovers({ hd: true });
            const done = await parcel.load(entries(9));
            view.openFriendNews(document, entries(9), { covers: parcel });
            return done;
        });
        assert.equal(whole, true);
        assert.equal(new Set(net.asked.map((file) => file.split('/')[0])).size, 9, '九张都下了，不只是露出来的');
        assert.deepEqual(net.asked.filter((file) => /^90[0-2]\//.test(file)).sort(), [
            '900/library_hero_2x.jpg', '901/header.jpg', '901/library_hero.jpg', '901/library_hero_2x.jpg', '902/library_hero.jpg', '902/library_hero_2x.jpg',
        ]);
        const cards = await shown(page);
        assert.ok(cards.length === 6 && cards.every((card) => card.art && card.src.startsWith('blob:')), '一摊开就在，用的是内存里那份');
        await page.waitForFunction(() => [...document.querySelectorAll('.ac-fnews .ac-cf__art')].every((art) => art.naturalWidth));
        assert.equal((await shown(page))[1].wide, 460);
        const alive = () => page.evaluate((src) => fetch(src).then(() => true, () => false), cards[0].src);
        assert.equal(await alive(), true);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.ac-fnews'));
        assert.equal(await alive(), false, '收起来就删');
        await page.close();
    });

    it('断网时说没下全；网络回来接着下剩的，下过的不再下', async () => {
        const { page } = await open(0);
        const net = await store(page);
        const load = (count) => page.evaluate((count) => (window.parcel ??= covers.createCovers({ hd: true })).load(entries(count)), count);
        assert.equal(await load(2), true);
        net.down = true;
        assert.equal(await load(4), false);
        net.down = false;
        net.asked.length = 0;
        assert.equal(await load(4), true);
        assert.deepEqual(net.asked.sort(), ['902/library_hero_2x.jpg', '903/library_hero_2x.jpg']);
        await page.close();
    });

    it('从面板点开的不一直干等，到点照样打开；只下普通大小的图', async () => {
        const { page } = await open(0);
        const net = await store(page, { hold: ['library_hero.jpg', 'header.jpg'] });
        const [whole, waited] = await page.evaluate(async () => {
            const parcel = covers.createCovers();
            const start = performance.now();
            const done = await parcel.load(view.firstLook(entries(9)), 400);
            view.openFriendNews(document, entries(9), { covers: parcel });
            return [done, performance.now() - start];
        });
        assert.equal(whole, false);
        assert.ok(waited < 1500, `等了 ${waited}`);
        assert.ok((await shown(page)).every((card) => card.tone === PLAIN));
        assert.equal(net.asked.filter((file) => file.includes('_2x')).length, 0);
        await page.close();
    });

    it('信封没拆就收走、或者被新的一封换掉：都会说一声，好删掉封面', async () => {
        const { page } = await open(0);
        await page.evaluate(() => {
            window.gone = [];
            const letter = (name) => ({ title: name, avatars: [], count: 1, onOpen() {}, onDismiss() {}, onGone: () => gone.push(name) });
            preview.mail.deliver(letter('甲'));
            preview.mail.deliver(letter('乙'));
        });
        assert.deepEqual(await page.evaluate(() => gone), ['甲']);
        await page.waitForTimeout(2600);
        await page.evaluate(() => preview.mail.withdraw());
        await page.waitForFunction(() => gone.length === 2);
        await page.close();
    });

    it('点信封摊开真卡面，Esc 收回去，信封也收走', async () => {
        const { page, errors } = await open(0);
        await page.evaluate(() => preview.send(preview.news(3)));
        await page.waitForTimeout(2600);
        const mail = await page.locator('.ac-mail').boundingBox();
        await page.mouse.click(mail.x + mail.width / 2, mail.y + mail.height - 14);
        await page.waitForSelector('.ac-fnews');
        assert.equal(await page.locator('.ac-fnews .ac-cf').count(), 3);
        await page.waitForTimeout(1200);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('.ac-fnews') && !document.querySelector('.ac-mail'), null, { timeout: 8000 });
        assert.deepEqual(errors, []);
        await page.close();
    });
});
