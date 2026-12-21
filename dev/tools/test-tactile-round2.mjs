/**
 * node --test tools/test-tactile-round2.mjs
 *
 * 质感第 2 轮（B1 开窗卡纸 + 整页透明护卡膜 + 四卡页加宽卡纸桥 / C1 新卡来处 / C2 落槽插入）的预览页与接口测试。
 * 只依赖和正式实现约好的接口，不碰实现细节：
 *   html[data-ac-film="off|a|b"]   预览用，off 隐藏膜并恢复旧卡槽（= 第 1 轮样式）；不写 = 正式默认 A
 *   html[data-ac-origin="a|b|c"]   新卡来处，显式写了才走新的入册路径（标准 / 厚重两档都有）；
 *                                  不写：标准档 = 恢复原版（HEAD）演出（金环、无来处路径、无 data-inserting），厚重档 = 默认 B
 *   .ac-page--cards > .ac-page__film   卡片页每面仅一层，简化叶（lite）不创建；膜里 .ac-film__band 负责反光
 *   入册落槽末段由实现临时给目标 .ac-slot 和同一面的 .ac-page__film 加 data-inserting，播完撤掉；显式来处时不再有 .ac-intro-ring
 *   intro-tiers.html 的来处按钮多一枚 [data-origin="default"]：清掉地址栏 ?origin= 和 iframe 里的 html[data-ac-origin]
 * 瞬间量一律用 MutationObserver 记录「曾经出现过」，不靠轮询抓某一帧。
 *
 * 触感第 2 轮复审（docs/reviews/2026-12-13-opus-tactile-r2-review.md）新增的回归：
 *   §2.2  开窗斜面上、左暗（--win-dim）下、右亮（--win-lit），四风格 × 单 / 四卡
 *   §3.1  开膜悬停：两轴倾角 ≤ 5°、不放大（--lift 1）、卡片按窗口圆角裁切；关膜保持旧值（11° / 14° / 1.035 / 不裁）
 *   §3.4  膜光带 A .07 / B .14
 *   §4.1  减弱动态下光带 will-change: auto；光带只在翻页 / 飞行时提层
 *   §4.2  四卡无指针视差、单卡保留
 *   （§2.1 方案 F 的卡面高光、.ac-card__tilt 只在交互时提层，在 test-tactile-round1.mjs）
 *
 * 桥宽的量法（只有 bridgeGaps() 一处，正式实现若换了量法改这里）：
 *   同一个卡页里，相邻两个窗框的净距，除以书高的 1/100（= cqh）。窗框 = .ac-slot 外框再加上 ::after 往外多出的那一圈。
 *
 * 环境变量沿用 test-tactile-round1：AC_PLAYWRIGHT_MODULE / AC_CHROMIUM；
 * 想拿别的主题副本试，设 AC_THEME_ROOT（preview-server 读它）。
 */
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

const CARD_PAGE = 'binding=sequential&owner=Player&fresh=1&introSound=0';

/** 打开一页；要 cardpack 的页会等册子起来。收集页面和 iframe 里的脚本错误，测试结束时必须为空。 */
async function open(t, path, { reducedMotion, viewport = { width: 1280, height: 800 } } = {}) {
    const page = await browser.newPage({ viewport, ...(reducedMotion ? { reducedMotion } : {}) });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
    await page.goto(base + path, { waitUntil: 'domcontentloaded' });
    if (path.startsWith('cardpack')) await page.waitForFunction(() => !!window.__book);
    return page;
}
const cardpack = (t, query = '', options) => open(t, `cardpack.html?${CARD_PAGE}${query ? `&${query}` : ''}`, options);

// ── 页面内用的小函数（evaluate 里不能引用外面的变量，所以都是自包含的） ──────────────────────

/** 每个卡页的膜层数、有没有散落在卡页之外、可见的有几层 */
const inspectFilms = () => {
    const hidden = el => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0 || r.width === 0 || r.height === 0;
    };
    const faces = [...document.querySelectorAll('.ac-page--cards')];
    const all = [...document.querySelectorAll('.ac-page__film')];
    return {
        faces: faces.length,
        perFace: faces.map(f => [...f.children].filter(c => c.classList.contains('ac-page__film')).length),
        total: all.length,
        strays: all.filter(f => !f.parentElement?.classList.contains('ac-page--cards')).length,
        onNonCardPages: document.querySelectorAll('.ac-page:not(.ac-page--cards) .ac-page__film').length,
        withBand: all.filter(f => f.querySelector('.ac-film__band')).length,
        visible: all.filter(f => !hidden(f)).length,
    };
};

/** 四卡页相邻窗框的净距（cqh）。每个卡页返回 { h: 0|1 号横向, v: 0|2 号纵向 }，量不到就是 null。 */
const bridgeGaps = () => {
    const book = document.querySelector('.ac-book');
    const unit = book.clientHeight / 100;
    const frameOf = slot => {
        const r = slot.getBoundingClientRect();
        const a = getComputedStyle(slot, '::after');
        const framed = a.content !== 'none' && a.position === 'absolute';
        const dx = framed ? -parseFloat(a.left) || 0 : 0;
        const dy = framed ? -parseFloat(a.top) || 0 : 0;
        return { x: r.left - dx, y: r.top - dy, w: r.width + 2 * dx, h: r.height + 2 * dy };
    };
    const gap = (a, b, axis) => {
        const [p, s] = axis === 'x' ? ['x', 'w'] : ['y', 'h'];
        return (Math.max(a[p], b[p]) - Math.min(a[p] + a[s], b[p] + b[s])) / unit;
    };
    return [...document.querySelectorAll('.ac-leaf[data-visible] .ac-page--cards')].map(face => {
        const slots = Object.fromEntries([...face.querySelectorAll('.ac-slot[data-slot]')].map(s => [s.dataset.slot, frameOf(s)]));
        if (!slots[0] || !slots[1] || !slots[2]) return null;
        return { h: gap(slots[0], slots[1], 'x'), v: gap(slots[0], slots[2], 'y') };
    }).filter(Boolean);
};

/** 膜和窗口的外观快照：A / B 一定要有可见差别；off 一定要和开着的不同 */
const lookOf = () => {
    const pick = ['opacity', 'mixBlendMode', 'backgroundImage', 'backgroundColor', 'filter', 'backdropFilter', 'boxShadow', 'borderRadius', 'maskImage', 'clipPath', 'transform'];
    const read = (el, pseudo = null) => {
        if (!el) return null;
        const s = getComputedStyle(el, pseudo);
        return Object.fromEntries(pick.map(p => [p, s[p]]));
    };
    const film = document.querySelector('.ac-page--cards > .ac-page__film');
    const band = film?.querySelector('.ac-film__band');
    const slot = document.querySelector('.ac-page--cards .ac-slot');
    return {
        film: read(film), filmBefore: read(film, '::before'), filmAfter: read(film, '::after'),
        band: read(band), bandBefore: read(band, '::before'), bandAfter: read(band, '::after'),
        slotAfter: read(slot, '::after'),
        unit: document.querySelector('.ac-book').clientHeight / 100,
    };
};

// ───────────────────────────────────────────────────────────────────────────
// 1. 对照预览页 tactile-round2.html

test('对照页：旧版 / A / B 可任意并排，四风格、单四卡可切，地址栏参数可复现', async t => {
    const page = await open(t, 'tactile-round2.html?v=off,a,b&album=dots&n=4&at=12');
    const ready = n => page.waitForFunction(count => document.querySelectorAll('iframe[data-ready]').length === count, n);
    await ready(3);
    const flags = () => page.$$eval('.pane', panes => panes.map(p => {
        const w = p.querySelector('iframe').contentWindow;
        return {
            film: p.dataset.film,
            attr: w.document.documentElement.dataset.acFilm,
            album: w.document.getElementById('host').dataset.album ?? 'grid',
            perPage: new URLSearchParams(w.location.search).get('perPage'),
            perFace: [...new Set([...w.document.querySelectorAll('.ac-page--cards')].map(f => f.querySelectorAll('.ac-slot').length))],
        };
    }));

    // 固定顺序 旧 | A | B，每一格显式写了自己的属性（不靠正式默认值）
    let got = await flags();
    assert.deepEqual(got.map(g => g.film), ['off', 'a', 'b']);
    assert.deepEqual(got.map(g => g.attr), ['off', 'a', 'b']);
    assert.ok(got.every(g => g.album === 'dots' && g.perPage === '4' && g.perFace.join() === '4'), JSON.stringify(got));

    // 留下的格子不重载、不丢页码；新加入的格子对齐到留下的格子翻到的那一页
    const probe = film => page.evaluate(f => {
        const w = document.querySelector(`.pane[data-film="${f}"] iframe`).contentWindow;
        return { marker: w.__marker ?? null, page: w.__book.page, index: w.__book.index, count: w.__book.pageCount };
    }, film);
    await page.evaluate(() => {
        const w = document.querySelector('.pane[data-film="a"] iframe').contentWindow;
        w.__marker = 'kept';
        w.__book.goTo(30);
    });
    const kept = await probe('a');
    assert.ok(kept.page > 0 && kept.page < kept.count, `A 应该翻到了中间：${JSON.stringify(kept)}`);
    await page.click('[data-key="v"] [data-val="b"]');
    assert.deepEqual(await probe('a'), kept, '隐藏 B 之后 A 不能被重载或回到别的页');
    assert.deepEqual(await page.$$eval('.pane', ps => ps.map(p => p.dataset.film)), ['off', 'a']);
    await page.click('[data-key="v"] [data-val="b"]');
    await ready(3);
    assert.deepEqual(await page.$$eval('.pane', ps => ps.map(p => p.dataset.film)), ['off', 'a', 'b']);
    assert.deepEqual(await probe('a'), kept, '重新加入 B 之后 A 仍然不动');
    const joined = await probe('b');
    assert.deepEqual([joined.page, joined.index], [kept.page, kept.index], '新加入的 B 要和 A 在同一页');
    // 在最前面加入也一样（旧版先退出再回来，A、B 都不动）
    await page.click('[data-key="v"] [data-val="off"]');
    await page.click('[data-key="v"] [data-val="off"]');
    await ready(3);
    assert.deepEqual(await page.$$eval('.pane', ps => ps.map(p => p.dataset.film)), ['off', 'a', 'b']);
    assert.deepEqual(await probe('a'), kept);
    assert.deepEqual(await probe('off').then(p => [p.page, p.index]), [kept.page, kept.index]);

    // 多选：退出 A，只剩 旧 | B；再退出到只剩 B 时，最后一格点不掉
    await page.click('[data-key="v"] [data-val="a"]');
    assert.deepEqual((await flags()).map(g => g.film), ['off', 'b']);
    assert.equal(await page.locator('iframe').count(), 2);
    await page.click('[data-key="v"] [data-val="off"]');
    await page.click('[data-key="v"] [data-val="b"]');
    assert.equal(await page.locator('iframe').count(), 1, '最后一格点不掉');
    assert.equal(await page.locator('[data-key="v"] [aria-pressed="true"]').getAttribute('data-val'), 'b');
    await page.click('[data-key="v"] [data-val="a"]');
    await ready(2);
    assert.deepEqual((await flags()).map(g => g.film), ['a', 'b']);

    // 四种册子风格就地切换：不重载 iframe（做个标记看它还在），页码保留
    await page.evaluate(() => document.querySelectorAll('iframe').forEach(f => { f.contentWindow.__marker = 'same-document'; }));
    for (const album of ['astral', 'velvet', 'grid', 'dots']) {
        await page.click(`[data-key="album"] [data-val="${album}"]`);
        got = await page.$$eval('iframe', frames => frames.map(f => ({
            album: f.contentDocument.getElementById('host').dataset.album ?? 'grid',
            marker: f.contentWindow.__marker,
        })));
        assert.ok(got.every(g => g.album === album && g.marker === 'same-document'), `${album}: ${JSON.stringify(got)}`);
    }

    // 单 / 四卡要重排：单卡每页一个窗
    await page.click('[data-key="n"] [data-val="1"]');
    await ready(2);
    got = await flags();
    assert.ok(got.every(g => g.perPage === null && g.perFace.join() === '1'), JSON.stringify(got));

    // 地址栏记下了全部选择；用它重开一个页面，状态完全一致
    const search = await page.evaluate(() => location.search);
    for (const [key, value] of [['v', 'a,b'], ['album', 'dots'], ['at', '12']]) {
        assert.equal(new URLSearchParams(search).get(key), value, `${key} in ${search}`);
    }
    const again = await open(t, `tactile-round2.html${search}`);
    await again.waitForFunction(() => document.querySelectorAll('iframe[data-ready]').length === 2);
    assert.deepEqual(await again.$$eval('.pane', panes => panes.map(p => p.dataset.film)), ['a', 'b']);
    assert.equal(await again.$eval('[data-key="album"] [aria-pressed="true"]', e => e.dataset.val), 'dots');
    assert.equal(await again.$eval('iframe', f => f.contentDocument.getElementById('host').dataset.album), 'dots');
});

test('对照页：默认就是 旧版 | A | B 三栏，非法参数回到默认，同步翻页作用于每一格', async t => {
    const page = await open(t, 'tactile-round2.html?v=zzz&album=nope&n=9');
    await page.waitForFunction(() => document.querySelectorAll('iframe[data-ready]').length === 3);
    assert.deepEqual(await page.$$eval('.pane', ps => ps.map(p => p.dataset.film)), ['off', 'a', 'b']);
    assert.equal(await page.$eval('[data-key="album"] [aria-pressed="true"]', e => e.dataset.val), 'grid');
    assert.equal(await page.$eval('[data-key="n"] [aria-pressed="true"]', e => e.dataset.val), '1');
    // 顶部信息条能读出每一格的状态；旧版不能露出膜
    await page.waitForFunction(() => document.querySelectorAll('#info > span').length === 3);
    assert.ok(!(await page.locator('#info .warn').count()), await page.locator('#info').innerText());

    const pageOf = () => page.$$eval('iframe', fs => fs.map(f => f.contentWindow.__book.page));
    const before = await pageOf();
    await page.click('[data-turn] [data-dir="1"]');
    await page.waitForFunction(b => [...document.querySelectorAll('iframe')].every((f, i) => f.contentWindow.__book.page !== b[i]), before);
    const turned = await pageOf();
    assert.equal(new Set(turned).size, 1, `三格应当翻到同一页：${turned}`);
});

// ───────────────────────────────────────────────────────────────────────────
// 2. 膜的接口：A / B / 旧版

test('A、B、旧版：属性对得上，旧版没有可见的膜且恢复旧卡槽，A 与 B 外观有区别', async t => {
    const looks = {};
    for (const film of ['off', 'a', 'b']) {
        const page = await cardpack(t, `film=${film}&at=12`);
        assert.equal(await page.evaluate(() => document.documentElement.dataset.acFilm), film);
        const films = await page.evaluate(inspectFilms);
        looks[film] = await page.evaluate(lookOf);
        if (film === 'off') {
            assert.equal(films.visible, 0, '旧版不能有可见的膜');
            // 旧卡槽：单卡 ::after 圆角 3.8cqh、外扩 0.9cqh（第 1 轮样式）
            const { unit, slotAfter } = looks.off;
            assert.ok(Math.abs(parseFloat(slotAfter.borderRadius) - 3.8 * unit) < 0.6, `旧卡槽圆角 ${slotAfter.borderRadius}`);
        } else {
            assert.ok(films.visible >= 1, `${film} 要有可见的膜：${JSON.stringify(films)}`);
            assert.ok(films.withBand >= 1, '膜里要有 .ac-film__band');
        }
    }
    const sig = (key, parts) => JSON.stringify(parts.map(p => looks[key][p]));
    const parts = ['film', 'filmBefore', 'filmAfter', 'band', 'bandBefore', 'bandAfter'];
    assert.notEqual(sig('a', parts), sig('b', parts), 'A 克制 与 B 清晰 的膜外观不能一样');
    assert.notEqual(
        JSON.stringify([looks.off.slotAfter, looks.off.film]),
        JSON.stringify([looks.a.slotAfter, looks.a.film]),
        '开着膜时的卡槽 / 膜要和旧版不同',
    );
});

test('不写 film / origin 就是正式默认；非法值被忽略；预览钩子可以就地切换', async t => {
    const page = await cardpack(t);
    const read = () => page.evaluate(() => ({ film: document.documentElement.dataset.acFilm ?? null, origin: document.documentElement.dataset.acOrigin ?? null }));
    assert.deepEqual(await read(), { film: null, origin: null });
    assert.equal(await page.evaluate(() => window.__setFilm('b')), 'b');
    assert.equal(await page.evaluate(() => window.__setOrigin('c')), 'c');
    assert.deepEqual(await read(), { film: 'b', origin: 'c' });
    await page.evaluate(() => { window.__setFilm('nope'); window.__setOrigin(null); });
    assert.deepEqual(await read(), { film: null, origin: null });

    const bogus = await cardpack(t, 'film=zzz&origin=q');
    assert.deepEqual(await bogus.evaluate(() => ({ film: document.documentElement.dataset.acFilm ?? null, origin: document.documentElement.dataset.acOrigin ?? null })), { film: null, origin: null });
    const set = await cardpack(t, 'film=a&origin=b');
    assert.deepEqual(await set.evaluate(() => ({ film: document.documentElement.dataset.acFilm, origin: document.documentElement.dataset.acOrigin })), { film: 'a', origin: 'b' });
});

test('第 1 轮对照页里的 iframe 默认关闭新膜，只有 round1 如此', async t => {
    const page = await open(t, 'tactile-round1.html?v=both&album=grid&at=12');
    await page.waitForFunction(() => {
        const frames = [...document.querySelectorAll('iframe')];
        return frames.length === 2 && frames.every(f => f.hasAttribute('data-ready') && !!f.contentWindow.__book);
    });
    const frames = await page.$$eval('iframe', fs => fs.map(f => {
        const doc = f.contentDocument;
        return {
            film: doc.documentElement.dataset.acFilm,
            origin: doc.documentElement.dataset.acOrigin ?? null,
            shown: [...doc.querySelectorAll('.ac-page__film')].filter(n => {
                const s = f.contentWindow.getComputedStyle(n);
                const r = n.getBoundingClientRect();
                return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0 && r.width > 0;
            }).length,
        };
    }));
    assert.deepEqual(frames.map(f => f.film), ['off', 'off']);
    assert.deepEqual(frames.map(f => f.shown), [0, 0]);
    assert.deepEqual(frames.map(f => f.origin), [null, null]);

    // 直接开 cardpack.html（或被别的页嵌着）不受影响：不写属性 = 正式默认
    const direct = await cardpack(t);
    assert.equal(await direct.evaluate(() => document.documentElement.dataset.acFilm ?? null), null);
    const round2 = await open(t, 'tactile-round2.html?v=a');
    await round2.waitForFunction(() => document.querySelectorAll('iframe[data-ready]').length === 1);
    assert.equal(await round2.$eval('iframe', f => f.contentDocument.documentElement.dataset.acFilm), 'a');
});

// ───────────────────────────────────────────────────────────────────────────
// 3. 每面仅一层膜、简化叶跳过

for (const [name, query] of [['单卡', ''], ['四卡', 'perPage=4']]) {
    for (const film of ['a', 'b']) {
        test(`${name} · 膜 ${film.toUpperCase()}：每个卡页恰好一层膜，非卡页没有，翻页后依然如此`, async t => {
            const page = await cardpack(t, `film=${film}&at=12${query ? `&${query}` : ''}`);
            const check = async when => {
                const r = await page.evaluate(inspectFilms);
                assert.ok(r.faces >= 2, `${when}: 只有 ${r.faces} 个卡页`);
                assert.ok(r.perFace.every(n => n === 1), `${when}: 每面膜层数 ${r.perFace}`);
                assert.equal(r.total, r.faces, `${when}: 膜总数和卡页数对不上 ${JSON.stringify(r)}`);
                assert.equal(r.strays, 0, `${when}: 膜只能是 .ac-page--cards 的直接子节点`);
                assert.equal(r.onNonCardPages, 0, `${when}: 非卡页不画膜`);
                assert.equal(r.withBand, r.total, `${when}: 每层膜里都要有 .ac-film__band`);
            };
            await check('起始');
            await page.evaluate(() => window.__book.goTo(40));
            await page.waitForTimeout(250);
            await check('goTo(40) 之后');
            await page.evaluate(() => window.__book.turn(1));
            await page.waitForFunction(() => !document.querySelector('.ac-book').hasAttribute('data-turning'), null, { timeout: 4000 });
            await check('翻一页之后');
        });
    }
}

test('书签快速翻阅：简化叶不创建膜，首尾完整叶照常一面一层', async t => {
    const page = await cardpack(t, 'film=a&at=8&perPage=4');
    // 在叶挂上去的当下记住它们，不靠翻阅中途抓某一帧；翻完撤掉后节点还在手里，照样能查
    await page.evaluate(() => {
        const seen = new Set();
        window.__riffleSeen = seen;
        new MutationObserver(records => {
            for (const r of records) {
                for (const node of r.addedNodes) {
                    if (node.nodeType !== 1) continue;
                    for (const leaf of [node, ...node.querySelectorAll('.ac-riffle__leaf')]) {
                        if (leaf.classList?.contains('ac-riffle__leaf')) seen.add(leaf);
                    }
                }
            }
        }).observe(document.querySelector('.ac-book'), { childList: true, subtree: true });
    });
    const ribbon = await page.locator('.ac-book__ribbon').boundingBox();
    await page.mouse.click(ribbon.x + ribbon.width / 2, ribbon.y + ribbon.height - 6);
    await page.waitForSelector('.ac-riffle', { state: 'attached', timeout: 4000 });
    await page.waitForSelector('.ac-riffle', { state: 'detached', timeout: 8000 });
    const report = await page.evaluate(() => {
        const leaves = [...window.__riffleSeen];
        const lite = leaves.filter(l => l.classList.contains('ac-riffle__leaf--lite'));
        const full = leaves.filter(l => !l.classList.contains('ac-riffle__leaf--lite'));
        const films = list => list.reduce((sum, l) => sum + l.querySelectorAll('.ac-page__film').length, 0);
        const cardFaces = list => list.reduce((sum, l) => sum + l.querySelectorAll('.ac-page--cards').length, 0);
        const perFace = full.flatMap(l => [...l.querySelectorAll('.ac-page--cards')].map(f => [...f.children].filter(c => c.classList.contains('ac-page__film')).length));
        return { lite: lite.length, full: full.length, liteFilms: films(lite), liteCardFaces: cardFaces(lite), fullFilms: films(full), perFace };
    });
    assert.ok(report.lite >= 6, `简化叶只有 ${report.lite} 片`);
    assert.ok(report.liteCardFaces > 0, '简化叶里要有卡页，否则这条断言没意义');
    assert.equal(report.liteFilms, 0, '简化叶不创建膜');
    assert.ok(report.full >= 1 && report.fullFilms >= 1, `完整叶（${report.full}）要带膜：${JSON.stringify(report)}`);
    assert.ok(report.perFace.every(n => n === 1), `完整叶每个卡页一层：${report.perFace}`);
    // 翻完回到正常页面，也没有残留的第二层
    const after = await page.evaluate(inspectFilms);
    assert.ok(after.perFace.every(n => n === 1) && after.total === after.faces, JSON.stringify(after));
});

// ───────────────────────────────────────────────────────────────────────────
// 4. 桥宽

test('四卡页：开着膜时卡纸桥 ≥ 2.2cqh，旧版保持原来的窄桥', async t => {
    const gaps = {};
    for (const film of ['off', 'a', 'b']) {
        const page = await cardpack(t, `film=${film}&at=12&perPage=4`);
        const list = await page.evaluate(bridgeGaps);
        assert.ok(list.length >= 1, `${film}: 量不到四卡页的窗框`);
        gaps[film] = {
            h: Math.min(...list.map(g => g.h)),
            v: Math.min(...list.map(g => g.v)),
        };
    }
    console.log('桥宽 cqh', JSON.stringify(gaps));
    const NEED = 2.2;
    for (const film of ['a', 'b']) {
        assert.ok(gaps[film].h >= NEED, `${film} 横向桥 ${gaps[film].h.toFixed(2)}cqh`);
        assert.ok(gaps[film].v >= NEED, `${film} 纵向桥 ${gaps[film].v.toFixed(2)}cqh`);
        assert.ok(gaps[film].h > gaps.off.h + 0.3, `${film} 应比旧版（${gaps.off.h.toFixed(2)}）明显加宽`);
    }
    assert.ok(gaps.off.h < NEED, `旧版桥宽 ${gaps.off.h.toFixed(2)}cqh 不该已经达标，否则「恢复旧卡槽」没有生效`);
});

// ───────────────────────────────────────────────────────────────────────────
// 4b. 触感第 2 轮复审（Opus r2）回归：斜面受光、膜光带强度、悬停、提层

const rgbOf = css => (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
const lumaOf = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const within = (a, b, eps) => a.every((v, i) => Math.abs(v - b[i]) <= eps);

// §2.2：窗口是凹进去的，灯在左上（--ac-light-az 215deg）。
// 上、左内斜面背光 = 暗（--win-dim，中间调，约为亮面亮度的 0.55–0.7，不能再近黑）；下、右内斜面迎光 = 亮（--win-lit，值不变）。
const BEVEL = {
    grid: { lit: [0xb4, 0xb0, 0xa3], dim: [0x7c, 0x79, 0x70] },
    dots: { lit: [0xc9, 0xb4, 0x8d], dim: [0x8f, 0x7f, 0x63] },
    astral: { lit: [0xa4, 0xb3, 0xd6], dim: [0x5a, 0x62, 0x76] },
    velvet: { lit: [0xd7, 0xcc, 0xaa], dim: [0x85, 0x7e, 0x69] },
};
for (const [album, want] of Object.entries(BEVEL)) {
    for (const [name, query, width] of [['单卡', '', 0.65], ['四卡', 'perPage=4', 0.5]]) {
        test(`§2.2 开窗斜面 · ${album} · ${name}：凹窗读法，上、左暗，下、右亮`, async t => {
            const page = await cardpack(t, `film=a&at=12&album=${album}${query ? `&${query}` : ''}`);
            const got = await page.evaluate(() => {
                const book = document.querySelector('.ac-book');
                const slot = document.querySelector('.ac-leaf[data-visible] .ac-slot:not(.ac-slot--empty)');
                const s = getComputedStyle(slot, '::after');
                return {
                    top: s.borderTopColor, right: s.borderRightColor, bottom: s.borderBottomColor, left: s.borderLeftColor,
                    widthPx: parseFloat(s.borderTopWidth),
                    unit: book.clientHeight / 100,
                    shadow: s.boxShadow,
                };
            });
            const [top, right, bottom, left] = [got.top, got.right, got.bottom, got.left].map(rgbOf);
            assert.deepEqual([top, bottom], [left, right], `上 = 左、下 = 右：${JSON.stringify(got)}`);
            assert.deepEqual(bottom, want.lit, `下、右 = --win-lit：${got.bottom}`);
            assert.ok(within(top, want.dim, 6), `上、左应约为 --win-dim ${want.dim}，实际 ${got.top}`);
            assert.ok(lumaOf(bottom) > lumaOf(top), '下、右要比上、左亮（迎光）');
            const ratio = lumaOf(top) / lumaOf(bottom);
            assert.ok(ratio >= 0.5 && ratio <= 0.75, `暗面 / 亮面亮度比 ${ratio.toFixed(2)}，应在 0.5–0.75`);
            assert.ok(lumaOf(top) >= 85, `暗面不能近黑（亮度 ${lumaOf(top).toFixed(0)}）`);
            // Chrome 把边框宽度向下取整到整数设备像素，所以只比到 1px 以内
            const wantPx = width * got.unit;
            assert.ok(got.widthPx <= wantPx + 0.01 && got.widthPx > wantPx - 1.01, `斜面宽度 ${got.widthPx}px，应约 ${wantPx.toFixed(2)}px（${width}cqh）`);
            assert.match(got.shadow, /rgba\(0, 0, 0, 0\.6\)/, '外圈 0.06cqh 描边保留，负责把窗口和纸面切开');
        });
    }
}

// §3.4 / §2.1：膜光带 A .07、B .14（原来 .10 / .26）
for (const [film, want] of [['a', 0.07], ['b', 0.14]]) {
    test(`§3.4 膜光带强度 · 膜 ${film.toUpperCase()}：--film-band = ${want}，光带渐变峰值同步`, async t => {
        const page = await cardpack(t, `film=${film}&at=12`);
        const got = await page.evaluate(() => {
            const layer = document.querySelector('.ac-leaf[data-visible] .ac-page--cards > .ac-page__film');
            const band = layer.querySelector('.ac-film__band');
            const alphas = [...getComputedStyle(band).backgroundImage.matchAll(/rgba?\(\s*255,\s*255,\s*255(?:,\s*([\d.]+))?\s*\)/g)]
                .map(m => (m[1] === undefined ? 1 : Number(m[1])));
            return { band: parseFloat(getComputedStyle(layer).getPropertyValue('--film-band')), peak: Math.max(...alphas) };
        });
        assert.ok(Math.abs(got.band - want) < 1e-6, `--film-band ${got.band}`);
        assert.ok(Math.abs(got.peak - want) <= 0.006, `光带渐变峰值 ${got.peak}，应约 ${want}`);
    });
}

/** 在第一张可见正面卡上依次悬停到 spots（占卡面的比例），读倾角、放大、裁切。 */
async function hoverProbe(page, spots) {
    const card = page.locator('.ac-leaf[data-visible]:not([data-turned]) .ac-leaf__face--front .ac-card').first();
    const box = await card.boundingBox();
    const samples = [];
    for (const [fx, fy] of spots) {
        await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
        await card.locator('css=:scope[data-hover]').waitFor({ timeout: 3000 });
        await page.waitForTimeout(150); // 倾角在下一帧才写
        samples.push(await card.evaluate(el => {
            const num = name => parseFloat(el.style.getPropertyValue(name));
            return { rx: num('--rx'), ry: num('--ry'), lift: parseFloat(getComputedStyle(el).getPropertyValue('--lift')) };
        }));
    }
    const geometry = await card.evaluate(el => {
        const slot = el.closest('.ac-slot');
        const book = el.closest('.ac-book');
        const win = getComputedStyle(slot, '::after');
        const clip = getComputedStyle(el).clipPath;
        const round = /round\s+([\d.]+)px/.exec(clip);
        const slotStyle = getComputedStyle(slot);
        const cardStyle = getComputedStyle(el);
        return {
            clip,
            clipRadius: round ? Number(round[1]) : null,
            // 也认「卡盒自己 overflow:clip / hidden + 圆角」的写法：倾斜层同样出不了窗口
            cardClips: ['hidden', 'clip'].includes(cardStyle.overflow),
            cardRadius: parseFloat(cardStyle.borderTopLeftRadius),
            // 卡槽本身的圆角就是窗口内沿圆角（斜面画在它外面；斜面边框宽会被取整，不拿它倒推）
            windowRadius: parseFloat(slotStyle.borderTopLeftRadius),
            bevelOuter: parseFloat(win.borderTopLeftRadius),
            slotClips: ['hidden', 'clip'].includes(slotStyle.overflow),
            slotRadius: parseFloat(slotStyle.borderTopLeftRadius),
            unit: book.clientHeight / 100,
        };
    });
    return { samples, geometry };
}
const HOVER_SPOTS = [[0.5, 0.01], [0.5, 0.99], [0.01, 0.5], [0.99, 0.5], [0.12, 0.12], [0.88, 0.88]];
const peak = (samples, key) => Math.max(...samples.map(s => Math.abs(s[key])));

// §3.1：开膜时卡片在膜下面，不能放大、不能翘出窗口
for (const [name, query, ri] of [['单卡', '', 2.4], ['四卡', 'perPage=4', 1.15]]) {
    for (const film of ['a', 'b']) {
        test(`§3.1 开膜悬停 · ${name} · 膜 ${film.toUpperCase()}：两轴倾角 ≤ 5°，不放大，卡片按窗口圆角裁切`, async t => {
            const page = await cardpack(t, `film=${film}&at=12${query ? `&${query}` : ''}`);
            const { samples, geometry } = await hoverProbe(page, HOVER_SPOTS);
            for (const s of samples) {
                assert.ok(Math.abs(s.rx) <= 5.001 && Math.abs(s.ry) <= 5.001, `倾角超过 5°：${JSON.stringify(samples)}`);
                assert.equal(s.lift, 1, `被膜压住的卡不再放大（--lift ${s.lift}）`);
            }
            assert.ok(peak(samples, 'rx') >= 2 && peak(samples, 'ry') >= 2, `仍要能看出翘动（不能被压成 0）：${JSON.stringify(samples)}`);
            // 裁切半径要和窗口内沿圆角一致（遮罩、斜面、裁切同一个圆角）
            const radius = geometry.clipRadius ?? (geometry.cardClips ? geometry.cardRadius : geometry.slotClips ? geometry.slotRadius : null);
            assert.ok(radius != null, `卡片（或卡槽）要按窗口圆角裁切：${JSON.stringify(geometry)}`);
            assert.ok(Math.abs(geometry.windowRadius - ri * geometry.unit) < 0.6, `窗口圆角 ${geometry.windowRadius}px，应为 ${ri}cqh`);
            assert.ok(Math.abs(radius - geometry.windowRadius) < 0.6, `裁切圆角 ${radius}px 与窗口圆角 ${geometry.windowRadius}px 对不上`);
        });
    }

    test(`§3.1 关膜保持旧值 · ${name}：倾角最大 11° / 14°，放大 1.035，不裁切`, async t => {
        const page = await cardpack(t, `film=off&at=12${query ? `&${query}` : ''}`);
        const { samples, geometry } = await hoverProbe(page, HOVER_SPOTS);
        const rx = peak(samples, 'rx'), ry = peak(samples, 'ry');
        assert.ok(rx >= 10 && rx <= 11.01, `上下最大倾角 ${rx}，应保持约 11°`);
        assert.ok(ry >= 13 && ry <= 14.01, `左右最大倾角 ${ry}，应保持约 14°`);
        assert.ok(samples.every(s => Math.abs(s.lift - 1.035) < 0.001), `关膜仍放大 1.035：${JSON.stringify(samples)}`);
        assert.equal(geometry.clip, 'none', '关膜时卡片不裁切');
    });
}

// §4.2：四卡页不跟随指针做光带视差（悬停一张卡会重合成整页）；单卡保留
for (const [name, query, parallax] of [['单卡', '', true], ['四卡', 'perPage=4', false]]) {
    for (const film of ['a', 'b']) {
        test(`§4.2 光带指针视差 · ${name} · 膜 ${film.toUpperCase()}：${parallax ? '保留，随指针移动' : '取消，悬停不写 --film-fx / --film-fy'}`, async t => {
            const page = await cardpack(t, `film=${film}&at=12${query ? `&${query}` : ''}`);
            const card = page.locator('.ac-leaf[data-visible]:not([data-turned]) .ac-leaf__face--front .ac-card').first();
            const box = await card.boundingBox();
            const read = () => card.evaluate(el => {
                const layer = el.closest('.ac-page--cards')?.querySelector(':scope > .ac-page__film');
                const band = layer?.querySelector('.ac-film__band');
                return {
                    fx: layer?.style.getPropertyValue('--film-fx') ?? null,
                    fy: layer?.style.getPropertyValue('--film-fy') ?? null,
                    translate: band ? getComputedStyle(band).translate : null,
                };
            });
            const rest = await read();
            assert.ok(rest.translate != null, '这一页要有膜和光带');
            await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
            await card.locator('css=:scope[data-hover]').waitFor({ timeout: 3000 });
            await page.waitForTimeout(450); // translate 的过渡 0.22s
            const a = await read();
            await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8);
            await page.waitForTimeout(450);
            const b = await read();
            if (parallax) {
                assert.ok(Number(a.fx) < 0 && Number(b.fx) > 0 && Number(a.fy) < 0 && Number(b.fy) > 0, `单卡光带要随指针：${JSON.stringify({ a, b })}`);
                assert.notEqual(a.translate, b.translate);
            } else {
                assert.deepEqual([a.fx, a.fy, b.fx, b.fy], ['', '', '', ''], `四卡悬停不该写光带视差变量：${JSON.stringify({ a, b })}`);
                assert.deepEqual([a.translate, b.translate], [rest.translate, rest.translate], '四卡光带位置不随指针变');
            }
        });
    }
}

// §4.1：光带 will-change 只在翻页 / 飞行（.is-turning / .is-flying 的叶）上挂，静止一律 auto
/** 每帧看一遍所有光带：非 auto 的必须在翻页 / 飞行的叶上。 */
const startBandSampler = () => {
    const state = { frames: 0, turning: 0, flying: 0, stray: [], stop: false };
    window.__bandSampler = state;
    const tick = () => {
        if (state.stop) return;
        state.frames += 1;
        for (const band of document.querySelectorAll('.ac-film__band')) {
            const willChange = getComputedStyle(band).willChange;
            if (willChange === 'auto') continue;
            const leaf = band.closest('.ac-leaf');
            if (leaf?.classList.contains('is-turning')) state.turning += 1;
            else if (leaf?.classList.contains('is-flying')) state.flying += 1;
            else if (state.stray.length < 5) state.stray.push({ willChange, leaf: leaf?.className ?? null, visible: leaf?.hasAttribute('data-visible') });
        }
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
};
const allBandsAuto = () => [...document.querySelectorAll('.ac-film__band')]
    .filter(b => getComputedStyle(b).willChange !== 'auto').length;

for (const [film, query] of [['a', ''], ['b', 'perPage=4']]) {
    test(`§4.1 光带提层 · 膜 ${film.toUpperCase()}${query ? ' · 四卡' : ' · 单卡'}：静止 auto，只在翻页 / 滚轮飞页时提层，结束即撤`, async t => {
        const page = await cardpack(t, `film=${film}&at=12${query ? `&${query}` : ''}`);
        assert.ok(await page.evaluate(() => document.querySelectorAll('.ac-leaf[data-visible] .ac-film__band').length) >= 1);
        assert.equal(await page.evaluate(allBandsAuto), 0, '静止时所有光带（含可见叶）都不提层');

        // 普通翻页
        await page.evaluate(startBandSampler);
        await page.evaluate(() => window.__book.turn(1));
        await page.waitForFunction(() => !document.querySelector('.ac-book').hasAttribute('data-turning'), null, { timeout: 4000 });
        await page.waitForTimeout(250);
        let sampled = await page.evaluate(() => { window.__bandSampler.stop = true; return window.__bandSampler; });
        assert.ok(sampled.turning > 0, `翻页时光带应在 .is-turning 的叶上提层：${JSON.stringify(sampled)}`);
        assert.deepEqual(sampled.stray, [], '翻页时只有翻动的那一叶提层');
        assert.equal(await page.evaluate(allBandsAuto), 0, '翻完撤层');

        // 滚轮飞页
        const album = await page.locator('.ac-book').boundingBox();
        await page.mouse.move(album.x + album.width / 2, album.y + album.height / 2);
        await page.evaluate(startBandSampler);
        await page.mouse.wheel(0, 600);
        await page.waitForFunction(() => window.__bandSampler.flying > 0, null, { timeout: 4000 });
        await page.waitForFunction(() => !document.querySelector('.ac-leaf.is-flying') && !document.querySelector('.ac-book[data-riffle]'), null, { timeout: 8000 });
        await page.waitForTimeout(250);
        sampled = await page.evaluate(() => { window.__bandSampler.stop = true; return window.__bandSampler; });
        assert.ok(sampled.flying > 0, `飞页时光带应在 .is-flying 的叶上提层：${JSON.stringify(sampled)}`);
        assert.deepEqual(sampled.stray, [], '飞页时只有飞行的叶提层');
        assert.equal(await page.evaluate(allBandsAuto), 0, '飞完撤层');
    });
}

// ───────────────────────────────────────────────────────────────────────────
// 5. 减弱动效

for (const [film, origin] of [['a', 'b'], ['b', 'b'], ['a', null], ['b', 'c']]) {
    test(`减弱动效 · 膜 ${film.toUpperCase()} · 来处 ${origin ?? '不写'}：膜保持静态，无动画，光带不提层，指针移动不改变反光，入册不演插入`, async t => {
        const page = await cardpack(t, `film=${film}&at=12${origin ? `&origin=${origin}` : ''}`, { reducedMotion: 'reduce' });
        const films = await page.evaluate(inspectFilms);
        assert.ok(films.visible >= 1 && films.perFace.every(n => n === 1), `静态下膜仍然要在：${JSON.stringify(films)}`);

        const motion = () => page.evaluate(() => {
            const bands = [...document.querySelectorAll('.ac-page__film, .ac-film__band')];
            const snapshot = bands.map(el => ['', '::before', '::after'].map(p => {
                const s = getComputedStyle(el, p);
                return [s.transform, s.opacity, s.backgroundPosition, s.backgroundImage].join('|');
            }).join('~'));
            return {
                names: bands.map(el => getComputedStyle(el).animationName),
                running: document.getAnimations({ subtree: true }).filter(a => {
                    const target = a.effect?.target;
                    return target?.closest?.('.ac-page__film');
                }).length,
                snapshot,
            };
        });
        const rest = await motion();
        assert.ok(rest.names.every(n => n === 'none'), `减弱动效下膜不能有 CSS 动画：${rest.names}`);
        assert.equal(rest.running, 0);
        // §4.1：减弱动效下光带的 will-change 要真的是 auto（可见叶上的选择器优先级曾压过媒体查询里的覆盖）
        const promoted = await page.evaluate(() => [...document.querySelectorAll('.ac-film__band')].filter(b => getComputedStyle(b).willChange !== 'auto').length);
        assert.equal(promoted, 0, '减弱动效下光带不能常驻提层');
        assert.ok(await page.evaluate(() => document.querySelectorAll('.ac-leaf[data-visible] .ac-film__band').length) >= 1, '可见叶上要有光带，否则上一条断言没意义');

        const card = page.locator('.ac-leaf[data-visible] .ac-card').first();
        const box = await card.boundingBox();
        await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
        await page.waitForTimeout(400);
        await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8);
        await page.waitForTimeout(400);
        const moved = await motion();
        assert.equal(moved.running, 0);
        assert.deepEqual(moved.snapshot, rest.snapshot, '指针移动后膜的反光不应变化');

        // 减弱动效下入册直接换成新样子：没有演出，也就没有插入态和金环
        const log = await page.evaluate(async () => {
            const seen = { inserting: 0, ring: 0, ghost: 0 };
            new MutationObserver(records => {
                for (const r of records) {
                    if (r.type === 'attributes') seen.inserting += 1;
                    for (const n of r.addedNodes) {
                        if (n.nodeType !== 1) continue;
                        if (n.matches('.ac-intro-ring') || n.querySelector('.ac-intro-ring')) seen.ring += 1;
                        if (n.matches('.ac-intro') || n.querySelector('.ac-intro')) seen.ghost += 1;
                    }
                }
            }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-inserting'] });
            const card = await window.__demoIntro('standard');
            return { name: card?.name, ...seen, left: document.querySelectorAll('[data-inserting]').length };
        });
        assert.ok(log.name);
        assert.deepEqual({ inserting: log.inserting, ring: log.ring, ghost: log.ghost, left: log.left }, { inserting: 0, ring: 0, ghost: 0, left: 0 });
    });
}

// ───────────────────────────────────────────────────────────────────────────
// 6. 入册：来处 A / B / C × 标准 / 厚重

/** 在册子上装好记录器：谁在什么时候被加上 / 撤掉 data-inserting，有没有金环，演出里新增了哪些临时节点 */
const installRecorder = () => {
    const faceIds = new WeakMap();
    let faceCount = 0;
    const idOf = face => {
        if (!face) return null;
        if (!faceIds.has(face)) faceIds.set(face, ++faceCount);
        return faceIds.get(face);
    };
    const kindOf = el => el.classList.contains('ac-slot') ? 'slot' : el.classList.contains('ac-page__film') ? 'film' : 'other';
    const log = { on: [], off: [], rings: 0, added: [], origin: document.documentElement.dataset.acOrigin ?? null };
    const refs = [];
    window.__rec = { log, refs };
    // 在这张一次性测试页记录实际提交给 WAAPI 的动作，不依赖能否恰好截到插入的那一帧。
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, timing) {
        const result = animate.call(this, frames, timing);
        if (!Array.isArray(frames)) return result;
        if (this.matches('.ac-intro__card') && frames[0]?.transform) {
            const matrix = new DOMMatrix(frames[0].transform);
            log.entry = { opacity: frames[0].opacity ?? 1, y: matrix.f, scale: Math.hypot(matrix.a, matrix.b) };
        }
        if (this.matches('.ac-intro-sleeve')) {
            log.sleeve = !!this.querySelector('.ac-intro-sleeve__notch') && !!this.parentNode.querySelector('.ac-intro-sleeve-shadow');
        }
        if (this.matches('.ac-intro') && frames[0]?.clipPath) {
            log.cover = frames.map(f => f.clipPath);
            log.insertAt = timing.delay;
        }
        if (this.matches('.ac-slot .ac-card__tilt') && frames[0]?.translate) {
            const card = this.parentNode;
            const page = card.closest('.ac-page');
            const book = page.closest('.ac-book').getBoundingClientRect();
            log.side = card.getBoundingClientRect().x < book.x + book.width / 2 ? 'left' : 'right';
            log.position = Number(card.closest('.ac-slot').dataset.slot);
            log.overflow = getComputedStyle(card).overflow;
            log.width = card.getBoundingClientRect().width;
            log.under = frames.map(f => [f.offset * timing.duration, parseFloat(f.translate), Number(f.scale)]);
        }
        if (this.matches('.ac-intro__card')) {
            log.motion = frames.map(f => {
                const m = new DOMMatrix(f.transform);
                return [f.offset * timing.duration, m.e, Math.hypot(m.a, m.b)];
            });
        }
        if (this.matches('.ac-intro-film-pulse > i')) {
            log.ridge = frames.filter(f => f.opacity > 0).map(f => new DOMMatrix(f.transform).e);
        }
        if (this.matches('.ac-film__band') && frames.some(f => f.translate)) log.pulse = true;
        return result;
    };
    new MutationObserver(records => {
        for (const r of records) {
            if (r.type === 'attributes') {
                const el = r.target;
                const entry = {
                    kind: kindOf(el),
                    t: performance.now(),
                    face: idOf(el.closest('.ac-page--cards')),
                    index: el.closest('.ac-slot')?.dataset.index ?? el.dataset.index ?? null,
                    ghost: !!document.querySelector('.ac-intro__card'),
                    origin: document.documentElement.dataset.acOrigin ?? null,
                    slotsInFace: el.classList.contains('ac-page__film')
                        ? [...el.parentElement.querySelectorAll('.ac-slot[data-inserting]')].length : null,
                };
                (el.hasAttribute('data-inserting') ? log.on : log.off).push(entry);
                continue;
            }
            for (const node of r.addedNodes) {
                if (node.nodeType !== 1) continue;
                if (node.matches('.ac-intro-ring') || node.querySelector('.ac-intro-ring')) log.rings += 1;
                const parent = r.target;
                if (parent.classList?.contains('ac-book') || parent.classList?.contains('ac-slot') || parent.classList?.contains('ac-page__film')) {
                    refs.push(node);
                    log.added.push(`${parent.className}>${node.className || node.tagName}`);
                }
            }
        }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-inserting'] });
};

/** 在页面（或 iframe）里播一档入册，返回演出记录。要先 installRecorder。 */
const runIntro = (target, tier, slot = null) => target.evaluate(async ([name, position]) => {
    const t0 = performance.now();
    const card = await window.__demoIntro(name, null, position);
    const t1 = performance.now();
    // 原版演出落槽后那圈金环还要淡出 0.8–1.5s 才摘掉：等它走完再查残留（新路径没有金环，不会等）
    for (const end = t1 + 2500; document.querySelector('.ac-intro-ring') && performance.now() < end;) {
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    const index = window.__rec.log.on.find(e => e.kind === 'slot')?.index ?? null;
    return {
        appid: card?.appid, name: card?.name, t0, t1,
        filledTilts: [...document.querySelectorAll('.ac-card__tilt')].flatMap(el => el.getAnimations()).filter(a => a.effect.getKeyframes().some(f => f.translate)).length,
        landedAppid: index == null ? null : window.__book.cards[Number(index)]?.appid,
        log: window.__rec.log,
        leftover: {
            inserting: document.querySelectorAll('[data-inserting]').length,
            intro: document.querySelectorAll('[class*="ac-intro"]').length,
            incoming: document.querySelectorAll('.ac-slot[data-incoming]').length,
            bookIntro: document.querySelector('.ac-book').hasAttribute('data-intro'),
            bookTransform: document.querySelector('.ac-book').style.transform,
            transients: window.__rec.refs.filter(n => n.isConnected).map(n => n.className || n.tagName),
            origin: document.documentElement.dataset.acOrigin ?? null,
        },
        films: (() => {
            const faces = [...document.querySelectorAll('.ac-page--cards')];
            return faces.map(f => [...f.children].filter(c => c.classList.contains('ac-page__film')).length);
        })(),
        visibleHasCard: [...document.querySelectorAll('.ac-leaf[data-visible] .ac-card')].some(c => c.dataset.appid === String(card?.appid)),
    };
}, [tier, slot]);

/** 清空记录器里的计数（同一个文档里连播几次时用），不重复打补丁 */
const resetRecorder = () => {
    const { log, refs } = window.__rec;
    log.on.length = 0;
    log.off.length = 0;
    log.added.length = 0;
    log.rings = 0;
    refs.length = 0;
    for (const key of ['entry', 'sleeve', 'cover', 'under', 'pulse', 'ridge', 'motion', 'side', 'width', 'overflow', 'insertAt']) delete log[key];
};

/** 新路径（显式来处，或厚重档默认 B）：末段才给目标卡槽和膜加 data-inserting，无金环，播完全部清理 */
function assertInsertionPath(run, { path, attr, label, maxMs, filmOff = false }) {
    assert.ok(run.name, `册子里要有「${label}」档的卡`);
    const elapsed = run.t1 - run.t0;
    assert.ok(elapsed < maxMs, `${label}档播了 ${elapsed.toFixed(0)}ms`);

    // 末段：目标卡槽和同一面的膜都被临时标过
    const slotOn = run.log.on.filter(e => e.kind === 'slot');
    const filmOn = run.log.on.filter(e => e.kind === 'film');
    assert.ok(slotOn.length >= 1, `没有目标 .ac-slot 被标 data-inserting：${JSON.stringify(run.log.on)}`);
    assert.ok(filmOn.length >= 1, `没有 .ac-page__film 被标 data-inserting：${JSON.stringify(run.log.on)}`);
    assert.ok(run.log.on.every(e => e.kind !== 'other'), `data-inserting 只该出现在卡槽和膜上：${JSON.stringify(run.log.on)}`);
    assert.ok(filmOn.some(f => slotOn.some(s => s.face === f.face)), '被标的膜要和被标的卡槽在同一个卡页上');
    assert.equal(run.landedAppid, run.appid, '被标的卡槽里最后落的就是这张新卡');
    const first = Math.min(...run.log.on.map(e => e.t));
    const ratio = (first - run.t0) / elapsed;
    assert.ok(ratio >= 0.75 && ratio < 1, `data-inserting 应在演出末段出现，实际在 ${(ratio * 100).toFixed(0)}%`);
    assert.equal(run.log.entry.opacity, 1);
    assert.equal(Boolean(run.log.sleeve), path === 'b');
    if (path === 'a') assert.ok(run.log.entry.y > 0);
    if (path === 'c') assert.ok(run.log.entry.scale > 1.2);
    const { cover, under, width, motion, side, insertAt, ridge, overflow } = run.log;
    const dir = side === 'right' ? 1 : -1;
    const keep = dir > 0
        ? 'polygon(-1000% -1000%, 0% -1000%, 0% 1100%, -1000% 1100%)'
        : 'polygon(100% -1000%, 1100% -1000%, 1100% 1100%, 100% 1100%)';
    assert.deepEqual(cover, [keep, keep], '袋口外侧的静态半平面');
    assert.equal(overflow, 'clip', '真卡提前显现前已裁切');
    const i = motion.findIndex(([t]) => Math.abs(t - insertAt) < 0.01);
    assert.ok(i > 0 && Math.abs(motion[i][1] + dir * width) < 0.1);
    const speed = k => dir * (motion[k][1] - motion[k - 1][1]) / (motion[k][0] - motion[k - 1][0]);
    assert.ok(speed(i) > 0 && Math.abs(speed(i + 1) / speed(i) - 1) < 0.25, '袋口两侧速度连续');
    assert.ok(under.length > 15);
    for (const [t, x, scale] of under) {
        if (t < insertAt - 0.01) {
            assert.ok(Math.abs(x + dir * width) < 0.1);
            continue;
        }
        const sample = motion.find(([ms]) => Math.abs(ms - t) < 0.01);
        assert.ok(sample && Math.abs(sample[1] - x) < 0.1 && dir * x <= 0, '替身与真卡同步');
        assert.equal(sample[2], 1, '回弹只放大膜下真卡，替身不得伸出袋口');
        assert.ok(scale >= 1 && scale <= 1.004);
    }
    assert.equal(Math.max(...under.map(f => f[2])), 1.004);
    assert.deepEqual(under.at(-1).slice(1), [0, 1]);
    assert.equal(run.filledTilts, 0, '落槽后撤销真卡 WAAPI 填充');
    assert.equal(!!run.log.pulse, !filmOff);
    if (filmOff) assert.equal(ridge, undefined);
    else assert.ok(ridge.length > 0 && ridge.every(x => dir > 0 ? x >= 0 : x + width * 0.26 <= width), '亮脊不跨袋口');
    // 曾经出现过，并且都被撤掉了
    assert.ok(run.log.off.length >= run.log.on.length, `标了 ${run.log.on.length} 次，只撤了 ${run.log.off.length} 次`);
    console.log(`来处 ${attr ?? `默认(${path})`} ${label}: data-inserting 在 ${(ratio * 100).toFixed(0)}% 出现，替身还在=${slotOn[0].ghost}`);

    // 不再有金环
    assert.equal(run.log.rings, 0, '新路径的标准 / 厚重档不再有 .ac-intro-ring');

    // 清理：没有残留标记、替身、临时节点；来处属性没被动过；每个卡页仍然一层膜；新卡落进了可见的册页
    assert.deepEqual(run.leftover, {
        inserting: 0, intro: 0, incoming: 0, bookIntro: false, bookTransform: '', transients: [], origin: attr,
    });
    assert.ok(run.films.length >= 2 && run.films.every(n => n === 1), `演出后每个卡页一层膜：${run.films}`);
    assert.ok(run.visibleHasCard, '入册后要看得到这张卡');
}

/** 不写 origin 的标准档：恢复原版（HEAD）演出。没有来处路径，没有 data-inserting / 替身互补裁切 / 推光，落槽还是那圈金环。 */
function assertOriginalStandard(run, { label = '标准' } = {}) {
    assert.ok(run.name, `册子里要有「${label}」档的卡`);
    const elapsed = run.t1 - run.t0;
    assert.ok(elapsed > 2000 && elapsed < 4500, `原版标准档约 2.3–4.0s，实际 ${elapsed.toFixed(0)}ms`);
    assert.deepEqual(run.log.on, [], `不写 origin 的标准档不该出现 data-inserting：${JSON.stringify(run.log.on)}`);
    assert.equal(Boolean(run.log.sleeve), false, '没有卡套（卡套只属于来处 B）');
    assert.equal(run.log.cover, undefined, '没有替身半平面裁切');
    assert.equal(run.log.under, undefined, '没有真卡互补显现');
    assert.notEqual(run.log.pulse, true, '没有膜面推光');
    assert.ok(run.log.rings >= 1, `原版演出落槽有一圈金环 .ac-intro-ring：${run.log.rings}`);
    assert.ok(run.log.entry && run.log.entry.opacity < 1, `原版从小处淡入起手（opacity<1），实际 ${JSON.stringify(run.log.entry)}`);
    assert.deepEqual(run.leftover, {
        inserting: 0, intro: 0, incoming: 0, bookIntro: false, bookTransform: '', transients: [], origin: null,
    });
    assert.ok(run.films.length >= 2 && run.films.every(n => n === 1), `演出后每个卡页一层膜：${run.films}`);
    assert.ok(run.visibleHasCard, '入册后要看得到这张卡');
}

for (const [binding, slot, film, tier, mirror = false] of [
    ['newest', 0, 'off', 'heavy'], ['newest', 1, 'b', 'heavy'],
    ['sequential', 0, 'b', 'standard', true],
    ['sequential', 2, 'a', 'heavy'], ['sequential', 3, 'off', 'standard'],
]) {
    test(`四卡侧开 · ${binding} · 槽 ${slot} · 膜 ${film} · ${tier}${mirror ? ' · 左页模拟' : ''}`, async t => {
        const attr = tier === 'standard' ? 'b' : null;
        const page = await open(t, `cardpack.html?binding=${binding}&perPage=4&film=${film}&introSound=0${attr ? '&origin=b' : ''}`);
        // 两种装订都把完整正面置于右页。仅此用例把卡页平移到书脊左侧，覆盖反向半平面。
        if (mirror) await page.addStyleTag({ content: '.ac-page--right.ac-page--cards { translate: -100% 0 }' });
        const index = binding === 'newest' ? await page.evaluate(() => window.__book.cards.length) - 1 - slot : slot;
        await page.evaluate(installRecorder);
        const run = await runIntro(page, tier, index);
        assert.equal(run.log.side, mirror ? 'left' : 'right');
        assert.equal(run.log.position, slot);
        assert.equal(Number(run.log.on.find(e => e.kind === 'slot').index), index);
        assertInsertionPath(run, { path: 'b', attr, label: tier, maxMs: 9500, filmOff: film === 'off' });
    });
}

test('厚重档在抽套和入袋途中销毁，取消动画并撤下所有临时节点', async t => {
    for (const phase of ['.ac-intro-sleeve', '.ac-slot[data-inserting]']) {
        const page = await cardpack(t, 'film=b&perPage=4');
        await page.evaluate(() => { window.done = window.__demoIntro('heavy'); });
        await page.waitForSelector(phase, { state: 'attached', timeout: 9000 });
        assert.deepEqual(await page.evaluate(async () => {
            const animations = document.getAnimations().filter(a => a.constructor === Animation);
            window.__book.destroy();
            await window.done;
            await new Promise(requestAnimationFrame);
            return [animations.length > 0, animations.filter(a => a.playState !== 'idle').length,
                document.querySelectorAll('[class*="ac-intro"], [data-inserting], .ac-book').length];
        }), [true, 0, 0]);
    }
});

for (const origin of ['a', 'b', 'c']) {
    for (const [tier, label, maxMs] of [['standard', '标准', 7000], ['heavy', '厚重', 9500]]) {
        test(`来处 ${origin.toUpperCase()} · ${label}档（显式）：末段才给目标卡槽和膜加 data-inserting，无金环，播完全部清理`, async t => {
            const page = await cardpack(t, `film=a&origin=${origin}`);
            assert.equal(await page.evaluate(() => document.documentElement.dataset.acOrigin), origin);
            await page.waitForTimeout(300);
            await page.evaluate(installRecorder);
            const run = await runIntro(page, tier);
            assertInsertionPath(run, { path: origin, attr: origin, label, maxMs });
        });
    }
}

test('不写 origin · 标准档：恢复原版（HEAD）演出，不走来处路径，膜 A / B 下都一样', async t => {
    for (const film of ['a', 'b']) {
        const page = await cardpack(t, `film=${film}`);
        assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-ac-origin')), false);
        await page.waitForTimeout(300);
        await page.evaluate(installRecorder);
        assertOriginalStandard(await runIntro(page, 'standard'), { label: `标准 · 膜 ${film.toUpperCase()}` });
        await page.close();
    }
});

test('不写 origin · 厚重档：默认走 B（卡套抽出），行为与显式 origin=b 一致，属性仍然不写', async t => {
    const page = await cardpack(t, 'film=a');
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-ac-origin')), false);
    await page.waitForTimeout(300);
    await page.evaluate(installRecorder);
    assertInsertionPath(await runIntro(page, 'heavy'), { path: 'b', attr: null, label: '厚重', maxMs: 9500 });
});

test('不写 origin：预览里再写入 / 清除 data-ac-origin，两档随之在「默认 / 显式」之间就地切换', async t => {
    const page = await cardpack(t, 'film=a');
    await page.waitForTimeout(300);
    await page.evaluate(installRecorder);
    assertOriginalStandard(await runIntro(page, 'standard'));
    // 显式 a：同一份册子，立刻改走新路径
    assert.equal(await page.evaluate(() => window.__setOrigin('a')), 'a');
    await page.evaluate(resetRecorder);
    assertInsertionPath(await runIntro(page, 'standard'), { path: 'a', attr: 'a', label: '标准', maxMs: 7000 });
    // 清除后回到原版
    assert.equal(await page.evaluate(() => window.__setOrigin(null)), null);
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-ac-origin')), false);
    await page.evaluate(resetRecorder);
    assertOriginalStandard(await runIntro(page, 'standard'));
});

// ───────────────────────────────────────────────────────────────────────────
// 7. 入册挑选页 intro-tiers.html

test('入册页：来处「默认 / A / B / C」传入 cardpack，就地切换不重载，地址栏可复现，原有档位和演示照旧', async t => {
    const page = await open(t, 'intro-tiers.html');
    const cardFrame = () => page.frames().find(f => f.url().includes('cardpack.html'));
    const ready = () => page.waitForFunction(() => {
        const w = document.getElementById('frame').contentWindow;
        return !!w?.__introCard && [...document.querySelectorAll('.tier [data-role="card"]')].every(s => s.textContent !== '—');
    }, null, { timeout: 20000 });
    await ready();

    // 原有的东西都在
    assert.equal(await page.locator('.tier').count(), 5);
    assert.equal(await page.locator('[data-sweep]').count(), 2);
    for (const id of ['perPage', 'slot', 'album', 'sound']) assert.equal(await page.locator('#' + id).count(), 1, id);

    // 四枚来处按钮：默认（不写）+ A / B / C。起手是「默认」：地址栏、iframe 地址、<html> 都不带来处
    assert.deepEqual((await page.$$eval('[data-origin]', bs => bs.map(b => b.dataset.origin))).sort(), ['a', 'b', 'c', 'default']);
    assert.equal(await page.locator('[data-origin][aria-pressed="true"]').count(), 1);
    assert.equal(await page.locator('[data-origin][aria-pressed="true"]').getAttribute('data-origin'), 'default');
    assert.equal(new URL(cardFrame().url()).searchParams.has('origin'), false);
    assert.equal(await cardFrame().evaluate(() => document.documentElement.hasAttribute('data-ac-origin')), false);
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).has('origin')), false);

    // 切换：不重载（标记还在），属性随之改变（default = 清掉），地址栏同步（显式 a 也要写进地址栏，因为 a 不再是默认）
    await cardFrame().evaluate(() => { window.__marker = 'same-document'; });
    for (const origin of ['b', 'c', 'a', 'default', 'c', 'default']) {
        await page.click(`[data-origin="${origin}"]`);
        assert.equal(await cardFrame().evaluate(() => document.documentElement.dataset.acOrigin ?? null), origin === 'default' ? null : origin);
        assert.equal(await cardFrame().evaluate(() => document.documentElement.hasAttribute('data-ac-origin')), origin !== 'default');
        assert.equal(await cardFrame().evaluate(() => window.__marker), 'same-document');
        assert.equal(await page.locator('[data-origin][aria-pressed="true"]').count(), 1);
        assert.equal(await page.locator('[data-origin][aria-pressed="true"]').getAttribute('data-origin'), origin);
        const search = new URLSearchParams(await page.evaluate(() => location.search));
        assert.equal(search.get('origin'), origin === 'default' ? null : origin, `${origin}: ${search}`);
    }

    // 点「默认」之后册子重载（换风格）：iframe 的地址里没有 origin，<html> 也不写
    await page.selectOption('#album', 'dots');
    await page.waitForFunction(() => {
        const w = document.getElementById('frame').contentWindow;
        return !w.__marker && !!w.__demoIntro && !!w.__introCard && w.document.getElementById('host')?.dataset.album === 'dots';
    }, null, { timeout: 20000 });
    assert.equal(new URL(cardFrame().url()).searchParams.has('origin'), false);
    assert.equal(await cardFrame().evaluate(() => document.documentElement.hasAttribute('data-ac-origin')), false);
    assert.equal(await page.locator('[data-origin][aria-pressed="true"]').getAttribute('data-origin'), 'default');
    await cardFrame().evaluate(() => { window.__marker = 'same-document'; });

    // 选 C 后照常播一档：按钮、来处属性、清理都正常（闪电最短）
    await page.click('[data-origin="c"]');
    await page.click('#sound'); // 关掉音效：会重载 iframe，旧文档上的标记消失、新文档的 __demoIntro 出现才算好了
    await page.waitForFunction(() => {
        const w = document.getElementById('frame').contentWindow;
        return !w.__marker && !!w.__demoIntro && !!w.__introCard;
    }, null, { timeout: 20000 });
    await page.click('[data-tier="fast"][data-style="lightning"]');
    await page.waitForFunction(() => document.querySelector('[data-tier="fast"][data-style="lightning"]').getAttribute('aria-pressed') === 'true');
    await page.waitForFunction(() => !document.querySelector('[data-tier="fast"][data-style="lightning"]').disabled, null, { timeout: 15000 });
    assert.equal(await cardFrame().evaluate(() => document.documentElement.dataset.acOrigin), 'c');
    assert.equal(await cardFrame().evaluate(() => document.querySelectorAll('.ac-intro, .ac-intro-ring, [data-inserting]').length), 0);

    // 地址栏复现：来处 + 膜 + 风格 + 四卡
    const again = await open(t, 'intro-tiers.html?origin=b&film=off&album=astral&perPage=4');
    await again.waitForFunction(() => !!document.getElementById('frame').contentWindow?.__introCard, null, { timeout: 20000 });
    const frame2 = again.frames().find(f => f.url().includes('cardpack.html'));
    assert.deepEqual(await frame2.evaluate(() => ({
        origin: document.documentElement.dataset.acOrigin,
        film: document.documentElement.dataset.acFilm,
        album: document.getElementById('host').dataset.album,
        slots: document.querySelectorAll('.ac-leaf[data-visible] .ac-slot[data-slot="3"]').length > 0,
    })), { origin: 'b', film: 'off', album: 'astral', slots: true });
    assert.equal(await again.locator('#film').inputValue(), 'off');
    assert.equal(await again.locator('[data-origin][aria-pressed="true"]').getAttribute('data-origin'), 'b');
    assert.equal(await again.locator('#perPage').inputValue(), '4');
    assert.equal(await again.locator('#album').inputValue(), 'astral');
    // 地址栏带着 ?origin=b 进来，点「默认」清掉地址栏的 origin 和 iframe 里的 <html data-ac-origin>
    await again.click('[data-origin="default"]');
    assert.equal(await again.evaluate(() => new URLSearchParams(location.search).has('origin')), false);
    assert.equal(await frame2.evaluate(() => document.documentElement.hasAttribute('data-ac-origin')), false);
    assert.equal(await again.locator('[data-origin][aria-pressed="true"]').getAttribute('data-origin'), 'default');
    // 其他选择还在地址栏里
    assert.deepEqual([...new URLSearchParams(await again.evaluate(() => location.search)).keys()].sort(), ['album', 'film', 'perPage']);

    // 膜下拉：换成 B 要重载并带上属性；正式默认（空）就是不写属性
    await again.selectOption('#film', 'b');
    await again.waitForFunction(() => {
        const frame = document.getElementById('frame');
        return frame.contentDocument?.documentElement?.dataset.acFilm === 'b' && !!frame.contentWindow?.__book;
    }, null, { timeout: 15000 });
    // 选了「默认」之后重载的册子也不带 origin
    assert.equal(new URL(again.frames().find(f => f.url().includes('cardpack.html')).url()).searchParams.has('origin'), false);
    await again.selectOption('#film', '');
    await again.waitForFunction(() => {
        const doc = document.getElementById('frame').contentDocument;
        return doc?.readyState === 'complete' && !doc.documentElement.hasAttribute('data-ac-film') && !!document.getElementById('frame').contentWindow.__book;
    }, null, { timeout: 15000 });
    assert.equal(await again.evaluate(() => new URLSearchParams(location.search).has('film')), false);
    assert.equal(await again.evaluate(() => document.getElementById('frame').contentDocument.documentElement.hasAttribute('data-ac-origin')), false);
});

test('入册页：地址栏写了无效来处（zzz / q）视同默认，来处按钮只亮「默认」', async t => {
    for (const bogus of ['zzz', 'q']) {
        const page = await open(t, `intro-tiers.html?origin=${bogus}`);
        await page.waitForFunction(() => !!document.getElementById('frame').contentWindow?.__introCard, null, { timeout: 20000 });
        assert.equal(await page.locator('[data-origin][aria-pressed="true"]').count(), 1);
        assert.equal(await page.locator('[data-origin][aria-pressed="true"]').getAttribute('data-origin'), 'default');
        const frame = page.frames().find(f => f.url().includes('cardpack.html'));
        assert.equal(await frame.evaluate(() => document.documentElement.hasAttribute('data-ac-origin')), false);
        await page.close();
    }
});

test('入册页端到端：默认来处 = 标准档原版演出 / 厚重档走 B；点显式来处改走新路径；再点「默认」回到原版', async t => {
    const page = await open(t, 'intro-tiers.html');
    const cardFrame = () => page.frames().find(f => f.url().includes('cardpack.html'));
    const ready = () => page.waitForFunction(() => {
        const w = document.getElementById('frame').contentWindow;
        return !!w?.__introCard && !!w.__demoIntro && [...document.querySelectorAll('.tier [data-role="card"]')].every(s => s.textContent !== '—');
    }, null, { timeout: 20000 });
    await ready();
    // 关掉音效（会重载 iframe）：旧文档上的标记消失、新文档就绪才算好
    await cardFrame().evaluate(() => { window.__marker = 'before-reload'; });
    await page.click('#sound');
    await page.waitForFunction(() => {
        const w = document.getElementById('frame').contentWindow;
        return !w.__marker && !!w.__demoIntro && !!w.__introCard;
    }, null, { timeout: 20000 });
    await ready();
    await page.waitForTimeout(300);
    await cardFrame().evaluate(installRecorder);

    const play = async tier => {
        await cardFrame().evaluate(resetRecorder);
        await page.click(`[data-tier="${tier}"]`);
        await page.waitForFunction(name => document.querySelector(`[data-tier="${name}"]`).getAttribute('aria-pressed') === 'true', tier);
        await page.waitForFunction(name => !document.querySelector(`[data-tier="${name}"]`).disabled, tier, { timeout: 25000 });
        return cardFrame().evaluate(() => ({
            log: JSON.parse(JSON.stringify(window.__rec.log)),
            leftover: document.querySelectorAll('[data-inserting], .ac-intro, .ac-slot[data-incoming]').length,
            attr: document.documentElement.getAttribute('data-ac-origin'),
        }));
    };

    // 默认：标准档 = 原版（金环、没有 data-inserting / 卡套）
    let got = await play('standard');
    assert.deepEqual([got.log.on.length, Boolean(got.log.sleeve), got.leftover, got.attr], [0, false, 0, null], JSON.stringify(got));
    assert.ok(got.log.rings >= 1, '默认标准档：原版落槽金环');

    // 显式 A：标准档改走新路径（插入态、无金环）
    await page.click('[data-origin="a"]');
    got = await play('standard');
    assert.ok(got.log.on.length >= 1 && got.log.rings === 0 && !got.log.sleeve && got.leftover === 0 && got.attr === 'a', JSON.stringify(got));

    // 回到默认：厚重档 = B（卡套抽出 + 插入态，属性仍然不写）
    await page.click('[data-origin="default"]');
    got = await play('heavy');
    assert.ok(got.log.on.length >= 1 && got.log.rings === 0 && got.log.sleeve === true && got.leftover === 0 && got.attr === null, JSON.stringify(got));

    // 再默认标准档：又是原版
    got = await play('standard');
    assert.deepEqual([got.log.on.length, Boolean(got.log.sleeve), got.leftover, got.attr], [0, false, 0, null], JSON.stringify(got));
    assert.ok(got.log.rings >= 1);
});
