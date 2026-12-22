/**
 * 抓展示图（make-posters.mjs）用的高清素材，写进 AC_POSTER_ASSETS（默认系统临时目录下的 ac-posters）。
 *
 *   node tools/shoot-poster-assets.mjs              全部
 *   node tools/shoot-poster-assets.mjs covers fire  只抓其中几组（covers / hero / books / inspect / guide / print / fire / bolt）
 *
 * 跑的是预览页（先 npm run preview），昵称一律是 Player，不带真实账号名。
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'playwright');
const OUT = process.env.AC_POSTER_ASSETS ?? path.join(tmpdir(), 'ac-posters');
const BASE = process.env.AC_PREVIEW_URL ?? 'http://127.0.0.1:4173';
const only = process.argv.slice(2);
const want = (name) => only.length === 0 || only.includes(name);
const QUERY = 'binding=sequential&owner=Player&fresh=1&toolbar=0&introSound=0';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const file = (name) => path.join(OUT, name);

async function open(query, scale = 2, viewport = { width: 1600, height: 900 }) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: scale });
    await page.goto(`${BASE}/preview/cardpack.html?${QUERY}&${query}`, { waitUntil: 'load' });
    await page.waitForSelector('.ac-card');
    await page.mouse.move(2, 2);
    await page.waitForFunction(() => [...document.querySelectorAll('.ac-shut img, .ac-leaf[data-visible] img, .ac-page--base img')].every((img) => img.complete), null, { timeout: 20000 });
    await page.waitForTimeout(1200);
    return page;
}
const rectOf = (page, selector) => page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
}, selector);
/** 只留要的那一样，其余背景全部透明 */
const clear = (page) => page.addStyleTag({ content: 'html, body, #host, .ac-cardpack, .ac-album { background: transparent !important; } #host::before, #host::after { display: none !important; }' });

async function covers() {
    for (const [name, query] of [['wall', 'coverArt=wall'], ...['grid', 'dots', 'astral', 'velvet'].map((a) => [`foil-${a}`, `coverArt=foil&album=${a}`])]) {
        const page = await open(`cover=1&${query}`);
        await page.screenshot({ path: file(`cover-${name}.png`), clip: await rectOf(page, '.ac-shut__outer') });
        await page.evaluate(() => window.__book.showCover('back'));
        await page.waitForTimeout(900);
        await page.screenshot({ path: file(`back-${name}.png`), clip: await rectOf(page, '.ac-shut__outer') });
        await page.close();
    }
}
/** 首图：同一款游戏的封面、它的卡、以及收着它的那一页 */
async function hero() {
    const page = await open('perPage=4&years=1&tabs=1&at=21');
    const r = await rectOf(page, '.ac-book');
    const game = await page.evaluate(() => {
        const card = [...document.querySelectorAll('.ac-leaf[data-visible] .ac-card')].filter((n) => n.querySelector('.ac-cf')).at(-1);
        const at = card.getBoundingClientRect();
        const data = window.__book.cards[Number(card.dataset.index)];
        return { index: Number(card.dataset.index), appid: data.appid, at: { x: at.x, y: at.y, width: at.width, height: at.height }, count: card.querySelector('.ac-cf').innerText };
    });
    await clear(page);
    const clip = { x: r.x - 34, y: r.y - 10, width: r.width + 68, height: Math.min(r.height + 50, 900 - r.y + 10) };
    await page.screenshot({ path: file('hero-book.png'), omitBackground: true, clip });
    await page.close();
    const single = await open(`at=${game.index + 1}`);
    const card = single.locator(`.ac-leaf[data-visible] .ac-card[data-index="${game.index}"]:has(.ac-cf)`).first();
    await clear(single);
    await single.addStyleTag({ content: '.ac-page__film, .ac-page::before, .ac-page::after { display: none !important; }' });
    await card.screenshot({ path: file('hero-card.png'), omitBackground: true });
    const cover = await single.evaluate((i) => {
        const back = [...document.querySelectorAll(`.ac-card[data-index="${i}"]`)].find((n) => !n.querySelector('.ac-cf'));
        return back?.querySelector('img')?.src ?? null;
    }, game.index);
    writeFileSync(file('hero-cover.jpg'), await (await single.request.get(cover)).body());
    // 卡在册子图里的位置（占图宽高的比例），展示图照着它描一圈光
    const spot = { x: (game.at.x - clip.x) / clip.width, y: (game.at.y - clip.y) / clip.height, w: game.at.width / clip.width, h: game.at.height / clip.height };
    writeFileSync(file('hero.json'), JSON.stringify({ spot, ratio: clip.width / clip.height }));
    console.log('hero', game.appid, game.count.replace(/\s+/g, ' '), cover);
    await single.close();
}
async function books() {
    for (const [name, query] of [['grid', 'album=grid&at=14'], ['dots', 'album=dots&at=14'], ['astral', 'album=astral&at=14'], ['velvet', 'album=velvet&at=14'], ['4up', 'perPage=4&at=20']]) {
        const page = await open(query);
        const r = await rectOf(page, '.ac-book');
        await clear(page);
        await page.screenshot({ path: file(`book-${name}.png`), omitBackground: true, clip: { x: r.x - 20, y: r.y - 10, width: r.width + 40, height: Math.min(r.height + 50, 900 - r.y + 10) } });
        if (name === 'grid') {
            const slot = await rectOf(page, '.ac-leaf[data-visible] .ac-slot');
            console.log('slot', JSON.stringify(slot), JSON.stringify(r));
        }
        await page.close();
    }
}
async function inspect() {
    const page = await open('at=14', 3);
    await page.evaluate(() => [...document.querySelectorAll('.ac-card[tabindex="0"]')].find((n) => n.querySelector('.ac-cf')).focus());
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
    await clear(page);
    await page.addStyleTag({ content: '.ac-book__pages, .ac-book::before, .ac-book::after, .ac-book > :not(.ac-inspect) { visibility: hidden !important; } .ac-inspect__veil { display: none !important; } .ac-inspect > :not(.ac-inspect__stage):not(:has(.ac-inspect__card)):not(.ac-inspect__card) { opacity: 0 !important; }' });
    const box = await page.locator('.ac-inspect__card').boundingBox();
    for (const [name, dx] of [['front', -70], ['edge', -190], ['back', -430]]) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 - 10, { steps: 14 });
        await page.waitForTimeout(500);
        await page.screenshot({ path: file(`inspect-${name}.png`), omitBackground: true });
        await page.mouse.up();
        await page.waitForTimeout(900);
    }
    await page.close();
}
/** 新手引导：示范指针把卡往外拖的那一刻 */
async function guide() {
    const page = await open('at=14&years=1&tabs=1&onboard=1');
    const step = (title) => page.waitForFunction((t) => document.querySelector('.ac-guide__title')?.textContent === t, title, { timeout: 15000 });
    await step('翻开封面');
    await page.locator('.ac-guide__next').click();
    await step('翻一页');
    await page.waitForTimeout(900);
    await page.locator('.ac-guide__next').click();
    await step('把卡片抽出来');
    await page.waitForSelector('.ac-guide__ghost[data-gesture="drag"]', { state: 'attached' });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: file('guide.png') });
    await page.close();
}
/** 真的导出一份封面印刷文件，从压缩包里取出来 */
async function print() {
    const page = await open('coverArt=foil&album=astral');
    const files = await page.evaluate(async () => {
        const out = await window.__exportBuild({ types: { covers: true, cards: false, tickets: false, stamps: false } });
        const bytes = new Uint8Array(await (out.blob ?? out).arrayBuffer());
        const view = new DataView(bytes.buffer);
        const list = [];
        // 压缩包是「只存不压」的，照本地文件头一个个往后数
        for (let at = 0; view.getUint32(at, true) === 0x04034b50;) {
            const size = view.getUint32(at + 18, true);
            const name = view.getUint16(at + 26, true);
            const from = at + 30 + name + view.getUint16(at + 28, true);
            let text = '';
            const body = bytes.subarray(from, from + size);
            for (let i = 0; i < body.length; i += 8192) text += String.fromCharCode(...body.subarray(i, i + 8192));
            list.push([new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + name)), btoa(text)]);
            at = from + size;
        }
        return list;
    });
    const names = { '封面.jpg': 'print-front.jpg', '封底.jpg': 'print-back.jpg', '封面_烫金层.png': 'print-front-foil.png', '封底_烫金层.png': 'print-back-foil.png' };
    for (const [name, data] of files) {
        const to = names[name.split('/').at(-1)];
        if (to) writeFileSync(file(to), Buffer.from(data, 'base64'));
    }
    console.log('print', files.map(([name]) => name).join(' '));
    await page.close();
}
/** 入册：抓真实运行的连续帧，文件名是播放开始后的毫秒数 */
async function intro(kind, style) {
    // 录屏只有 1 倍清晰度，直接把窗口开大
    const page = await open('', 1, { width: 2400, height: 1350 });
    const cdp = await page.context().newCDPSession(page);
    const frames = [];
    cdp.on('Page.screencastFrame', (f) => {
        frames.push([f.metadata.timestamp, f.data]);
        cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await page.evaluate((s) => window.__demoIntro('fast', s), style); // 先演一遍，图片和着色器都热好
    await page.waitForTimeout(600);
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1, maxWidth: 2400, maxHeight: 1350 });
    const t0 = Date.now() / 1000;
    await page.evaluate((s) => window.__demoIntro('fast', s), style);
    await cdp.send('Page.stopScreencast');
    const slot = await rectOf(page, '.ac-page--base .ac-slot, .ac-leaf[data-visible] .ac-slot');
    for (const [t, data] of frames) if (t >= t0) writeFileSync(file(`${kind}-${String(Math.round((t - t0) * 1000)).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
    console.log(kind, frames.length, JSON.stringify(slot));
    await page.close();
}

try {
    const jobs = { covers, hero, books, inspect, guide, print, fire: () => intro('fire', 'fire'), bolt: () => intro('bolt', 'lightning') };
    const names = Object.keys(jobs).filter(want);
    // 截图可以一起跑，录动画的单独跑，免得抢显卡掉帧
    await Promise.all(names.filter((n) => !['fire', 'bolt'].includes(n)).map((n) => jobs[n]()));
    for (const n of names.filter((n) => ['fire', 'bolt'].includes(n))) await jobs[n]();
} finally {
    await browser.close();
}
