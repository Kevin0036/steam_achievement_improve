/**
 * node --test tools/test-tactile-round3.mjs
 *
 * 质感第 3 轮（B3 抽出检视 + B6 实体卡边 + 零延迟翻页与完整生命周期清理）接口与交互测试。
 * 只依赖约定好的 DOM / 交互接口，不碰 book.js / inspect.js 内部实现细节：
 *   入口：
 *     · .ac-slot > .ac-card[tabindex="0"] > span.ac-inspect-trigger 点击
 *     · 聚焦 .ac-card[tabindex="0"] 按 Space / Enter
 *     · 在 .ac-card[tabindex="0"] 上左键按下拖动 ≥ 10px
 *     · 单击卡面 / 空白页零延迟翻页（无双击等待定时器），右键长按仍走封面取景
 *   检视层：
 *     · .ac-book[data-inspecting] > .ac-inspect[data-phase=opening|ready|closing]
 *     · .ac-inspect__veil + .ac-inspect__stage > .ac-inspect__card > .ac-inspect__rotor
 *     · .ac-inspect__rotor > .ac-inspect__face--front / --back（基类 .ac-inspect__face，内含 .ac-card > .ac-card__tilt > .ac-cf / .ac-cb）
 *     · .ac-inspect__rotor > .ac-rim > i（一圈鎏金卡边，cardrim.js）
 *     · .ac-inspect__controls（与 stage 同级）> button.ac-inspect__replay（只读册子和减弱动态时没有）+ button.ac-inspect__close
 *     · 原卡槽标记 .ac-slot[data-inspecting]（侧开空窗）
 *   检视交互与清理：
 *     · rotor inline style.transform 含 rotateY；水平拖动一倍卡宽约 180°，连续 360° 拖转
 *     · F 键翻面；点背景 veil / 按 Esc / 点 .ac-inspect__close 插回；R 键与 .ac-inspect__replay 重新入册
 *     · 检视期间阻止滚轮翻页；只读 / 借阅可用；减弱动态可用；goTo / replaceCards / destroy 立即清理
 *
 * 环境变量沿用 test-tactile-round2：AC_PLAYWRIGHT_MODULE / AC_CHROMIUM / AC_THEME_ROOT。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test, before, after } from 'node:test';
import { createPreviewServer } from './preview-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'playwright');

let browser;
let base;
const server = createPreviewServer();

before(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}/preview/`;
    browser = await chromium.launch(process.env.AC_CHROMIUM
        ? { executablePath: process.env.AC_CHROMIUM }
        : { channel: 'msedge' });
});

after(async () => {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
});

const CARD_PAGE = 'binding=sequential&owner=Player&fresh=1&introSound=0';

/** 打开预览页；收集未捕获异常并在测试结束时关闭页面、断言零报错。 */
async function open(t, path, { reducedMotion, viewport = { width: 1280, height: 800 } } = {}) {
    const page = await browser.newPage({ viewport, ...(reducedMotion ? { reducedMotion } : {}) });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    t.after(async () => {
        await page.close();
        assert.deepEqual(errors, [], `页面出现未捕获错误: ${JSON.stringify(errors)}`);
    });
    await page.goto(base + path, { waitUntil: 'domcontentloaded' });
    if (path.startsWith('cardpack')) await page.waitForFunction(() => !!window.__book);
    if (path.startsWith('borrow')) await page.waitForFunction(() => !!window.__room?.book);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    return page;
}

const cardpack = (t, query = '', options) => open(t, `cardpack.html?${CARD_PAGE}${query ? `&${query}` : ''}`, options);

/** 找一张当前摊开可交互卡（front=右页正面，back=左页封面）。 */
function activeCard(page, side = 'front', index = 0) {
    const leaf = side === 'front'
        ? '.ac-leaf[data-visible]:not([data-turned]) .ac-leaf__face--front'
        : '.ac-leaf[data-visible][data-turned] .ac-leaf__face--back';
    return page.locator(`${leaf} .ac-slot > .ac-card[tabindex="0"]`).nth(index);
}

/** 返回卡面上避开 .ac-inspect-trigger 角标的安全点击 / 拖拽起点。 */
async function safeCardPoint(card) {
    const box = await card.boundingBox();
    assert.ok(box && box.width > 20 && box.height > 20, `卡片不可见: ${JSON.stringify(box)}`);
    const trigger = card.locator(':scope > .ac-inspect-trigger');
    const tb = (await trigger.count()) ? await trigger.first().boundingBox() : null;
    const hitTrigger = (x, y) => tb && x >= tb.x - 4 && x <= tb.x + tb.width + 4 && y >= tb.y - 4 && y <= tb.y + tb.height + 4;
    for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.5], [0.5, 0.25], [0.5, 0.75], [0.75, 0.5]]) {
        const x = box.x + box.width * fx;
        const y = box.y + box.height * fy;
        if (!hitTrigger(x, y)) return { x, y, box };
    }
    assert.fail(`找不到避开角标的卡面坐标: card=${JSON.stringify(box)}, trigger=${JSON.stringify(tb)}`);
}

async function waitInspectReady(page, timeout = 4000) {
    await page.waitForSelector('.ac-book[data-inspecting] > .ac-inspect[data-phase="ready"]', { timeout });
}

async function waitInspectClosed(page, timeout = 4000) {
    await page.waitForFunction(
        () => !document.querySelector('.ac-inspect') && !document.querySelector('[data-inspecting]'),
        null,
        { timeout },
    );
}

/** 解析 .ac-inspect__rotor inline transform 里的 rotateY 角度。 */
function readRotorY(page) {
    return page.evaluate(() => {
        const rotor = document.querySelector('.ac-inspect__rotor');
        if (!rotor) return null;
        const inline = rotor.style.transform;
        const m = /rotateY\(\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(?:deg)?\s*\)/i.exec(inline);
        return { inline, deg: m ? Number(m[1]) : null };
    });
}

/** 安装阶段记录器：监听 .ac-book 下 .ac-inspect 的 data-phase 变更轨迹。 */
async function installPhaseRecorder(page) {
    await page.evaluate(() => {
        window.__inspectPhases = [];
        const push = el => {
            const phase = el?.getAttribute?.('data-phase');
            if (phase && window.__inspectPhases.at(-1) !== phase) window.__inspectPhases.push(phase);
        };
        const existing = document.querySelector('.ac-inspect');
        if (existing) push(existing);
        window.__inspectPhaseObserver?.disconnect();
        const mo = new MutationObserver(records => {
            for (const r of records) {
                if (r.type === 'childList') {
                    for (const n of r.addedNodes) {
                        if (n.nodeType === 1 && n.classList.contains('ac-inspect')) push(n);
                    }
                } else if (r.type === 'attributes' && r.target.classList?.contains('ac-inspect')) {
                    push(r.target);
                }
            }
        });
        mo.observe(document.querySelector('.ac-book'), {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['data-phase'],
        });
        window.__inspectPhaseObserver = mo;
    });
}

/** 找到可命中 .ac-inspect__veil 的屏幕坐标（避开 card 与 controls）。 */
async function veilClickPoint(page) {
    const pt = await page.evaluate(() => {
        const veil = document.querySelector('.ac-inspect__veil');
        if (!veil) return null;
        const r = veil.getBoundingClientRect();
        const candidates = [
            [r.left + 24, r.top + 24],
            [r.right - 24, r.top + 24],
            [r.left + 24, r.bottom - 24],
            [r.left + r.width * 0.08, r.top + r.height * 0.5],
            [r.right - r.width * 0.08, r.top + r.height * 0.5],
        ];
        for (const [x, y] of candidates) {
            const hit = document.elementFromPoint(x, y);
            if (hit === veil || hit?.closest('.ac-inspect__veil')) return { x, y };
        }
        return null;
    });
    assert.ok(pt, '找不到可点击的 .ac-inspect__veil 背景坐标');
    return pt;
}

async function closeViaEsc(page) {
    await page.keyboard.press('Escape');
    await waitInspectClosed(page);
}

/** 测量一次鼠标水平拖动（steps 步）引起的 rotor rotateY 变化。 */
async function dragRotor(page, startX, endX, y, steps = 20) {
    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(endX, y, { steps });
    await page.waitForTimeout(100);
    const during = await readRotorY(page);
    await page.mouse.up();
    await page.waitForTimeout(120);
    const after = await readRotorY(page);
    return { during, after };
}

/** 抽出入口辅助：通过左键拖拽打开检视。 */
async function pullCard(page, card, dy = -24) {
    const pt = await safeCardPoint(card);
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.down({ button: 'left' });
    await page.mouse.move(pt.x, pt.y + dy, { steps: 6 });
    await page.mouse.up({ button: 'left' });
}

// ───────────────────────────────────────────────────────────────────────────
// 1. 抽出入口全覆盖：无角标干扰 / 聚焦 Space & Enter / 左键拖动 10px（单卡与四卡）

for (const [label, query] of [['单卡', 'at=12'], ['四卡', 'at=12&perPage=4']]) {
    test(`抽出入口（${label}）：卡片无角标按钮，聚焦 Space / Enter 与左键拖动 10px 均打开且不翻页`, async t => {
        const page = await cardpack(t, query);
        const startPage = await page.evaluate(() => window.__book.page);
        const frontCard = activeCard(page, 'front', 0);
        const expectedAppid = await frontCard.getAttribute('data-appid');

        // 1) 卡片上不应渲染破坏美观的 .ac-inspect-trigger 按钮
        assert.equal(await page.locator('.ac-inspect-trigger').count(), 0, '卡片上不应再渲染角标按钮');

        // 2) 聚焦卡按 Space 与 Enter
        for (const key of [' ', 'Enter']) {
            await frontCard.focus();
            await page.keyboard.press(key);
            await waitInspectReady(page);
            assert.equal(await page.evaluate(() => window.__book.page), startPage, `按 ${key === ' ' ? 'Space' : key} 打开时不能翻页`);
            assert.equal(await page.locator('.ac-inspect__face--front .ac-card').getAttribute('data-appid'), expectedAppid);
            await closeViaEsc(page);
        }

        // 3) 左键拖动 ≥ 10px 打开；顺便在背面卡（左页封面）再验一次拖拽
        await pullCard(page, frontCard);
        await waitInspectReady(page);
        assert.equal(await page.evaluate(() => window.__book.page), startPage, '拖拽抽出正面卡不能翻页');
        await closeViaEsc(page);

        const backCard = activeCard(page, 'back', 0);
        const backAppid = await backCard.getAttribute('data-appid');
        await pullCard(page, backCard);
        await waitInspectReady(page);
        assert.equal(await page.evaluate(() => window.__book.page), startPage, '拖拽抽出背面卡不能翻页');
        assert.equal(await page.locator('.ac-inspect__face--back .ac-card').getAttribute('data-appid'), backAppid);
        await closeViaEsc(page);
    });
}

// ───────────────────────────────────────────────────────────────────────────
// 2. 单击翻页零延迟

test('单击翻页零延迟：左键单击卡面与空白页在同一个 click 事件内起翻，不等待双击定时器也不打开检视', async t => {
    const page = await cardpack(t, 'at=12&perPage=4');

    const clickAndMeasure = async (x, y, travel = 0) => {
        const beforePage = await page.evaluate(() => {
            // 在同一次 click 从捕获到冒泡的过程中验证，无需依赖机器负载或宽松的计时阈值。
            const probe = window.__turnProbe = {};
            window.addEventListener('click', () => { probe.start = performance.now(); }, { capture: true, once: true });
            window.addEventListener('click', () => {
                probe.turning = document.querySelector('.ac-book').dataset.turning;
                probe.elapsed = performance.now() - probe.start;
            }, { once: true });
            return window.__book.page;
        });
        await page.mouse.move(x, y);
        await page.mouse.down();
        if (travel) await page.mouse.move(x, y - travel, { steps: 3 });
        await page.mouse.up();
        const probe = await page.evaluate(() => window.__turnProbe);
        assert.ok(probe.turning, 'click 冒泡到窗口时就应处于翻页状态');
        console.log('点击至翻页事件冒泡', probe.elapsed, 'ms');
        await page.waitForFunction(
            prev => window.__book.page !== prev && !document.querySelector('.ac-book')?.hasAttribute('data-turning'),
            beforePage,
            { timeout: 4000 },
        );
        assert.equal(await page.locator('.ac-inspect').count(), 0, '单击翻页不应打开检视');
        return { beforePage, afterPage: await page.evaluate(() => window.__book.page) };
    };

    // 单击右页卡面 -> 立即向后翻 1 页
    const frontCard = activeCard(page, 'front', 0);
    const frontPt = await safeCardPoint(frontCard);
    const r1 = await clickAndMeasure(frontPt.x, frontPt.y);
    assert.equal(r1.afterPage, r1.beforePage + 1);

    // 左页按下后轻移 8px 松手 -> 立即向前翻回 1 页
    const backCard = activeCard(page, 'back', 0);
    const backPt = await safeCardPoint(backCard);
    const r2 = await clickAndMeasure(backPt.x, backPt.y, 8);
    assert.equal(r2.afterPage, r2.beforePage - 1);

    // 单击空白页缘 -> 同样零延迟翻页
    const pagePt = await page.evaluate(() => {
        const rightFace = document.querySelector('.ac-leaf[data-visible]:not([data-turned]) .ac-leaf__face--front');
        const r = rightFace.getBoundingClientRect();
        return { x: r.right - 12, y: r.top + 12 };
    });
    const r3 = await clickAndMeasure(pagePt.x, pagePt.y);
    assert.equal(r3.afterPage, r3.beforePage + 1);
});

// ───────────────────────────────────────────────────────────────────────────
// 3. 右键取景互斥

test('右键取景：长按右键仍打开封面取景器且不打开检视；检视期间长按右键不打开取景器', async t => {
    const page = await cardpack(t, 'at=12');
    const card = activeCard(page, 'front', 0);
    const pt = await safeCardPoint(card);

    // 右键长按（含轻微抖动 <8px）只开 .ac-coveredit，不开 .ac-inspect
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(pt.x + 3, pt.y - 3, { steps: 4 });
    await page.waitForSelector('.ac-coveredit', { timeout: 3000 });
    await page.mouse.up({ button: 'right' });
    assert.equal(await page.locator('.ac-inspect').count(), 0, '右键长按不能触发检视');

    // Esc 关掉取景器后，卡片仍可正常抽出检视
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.ac-coveredit'), null, { timeout: 2000 });

    await pullCard(page, card);
    await waitInspectReady(page);

    // 检视期间右键长按不能弹出取景器
    const iBox = await page.locator('.ac-inspect__card').boundingBox();
    await page.mouse.move(iBox.x + iBox.width / 2, iBox.y + iBox.height / 2);
    await page.mouse.down({ button: 'right' });
    await page.waitForTimeout(700);
    await page.mouse.up({ button: 'right' });
    assert.equal(await page.locator('.ac-coveredit').count(), 0, '检视期间右键不能打开封面取景器');
    await closeViaEsc(page);
});

// ───────────────────────────────────────────────────────────────────────────
// 4. 接口 DOM 约定、侧开空窗与 B6 实体边

test('DOM 接口约定与侧开空窗：阶段流转、层级结构、真实卡面、原卡槽空窗与 B6 实体边', async t => {
    const page = await cardpack(t, 'at=12&perPage=4');
    await installPhaseRecorder(page);

    const card = activeCard(page, 'front', 1);
    const sourceAppid = await card.getAttribute('data-appid');
    const sourceIndex = await card.getAttribute('data-index');
    const sourceBox = await card.boundingBox();

    await pullCard(page, card);
    await waitInspectReady(page);

    const structure = await page.evaluate(() => {
        const book = document.querySelector('.ac-book[data-inspecting]');
        const inspect = book?.querySelector(':scope > .ac-inspect');
        const veil = inspect?.querySelector(':scope > .ac-inspect__veil');
        const stage = inspect?.querySelector(':scope > .ac-inspect__stage');
        const controls = inspect?.querySelector(':scope > .ac-inspect__controls');
        const flipBtn = controls?.querySelector('button.ac-inspect__flip');
        const closeBtn = controls?.querySelector('button.ac-inspect__close');
        const controlButtons = controls ? controls.querySelectorAll('button').length : 0;
        const cardWrap = stage?.querySelector(':scope > .ac-inspect__card');
        const rotor = cardWrap?.querySelector(':scope > .ac-inspect__rotor');
        const front = rotor?.querySelector(':scope > .ac-inspect__face.ac-inspect__face--front');
        const back = rotor?.querySelector(':scope > .ac-inspect__face.ac-inspect__face--back');
        const rim = [...(rotor?.querySelectorAll(':scope > .ac-rim > i') ?? [])];

        const vacatedSlots = [...document.querySelectorAll('.ac-slot[data-inspecting]')];
        const vacated = vacatedSlots[0];
        const vacatedCard = vacated?.querySelector(':scope > .ac-card');
        const isHidden = el => {
            if (!el) return true;
            const s = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0 || r.width === 0 || r.height === 0;
        };

        const edgeInfo = el => {
            if (!el) return null;
            const s = getComputedStyle(el);
            return {
                tag: el.tagName,
                w: el.offsetWidth,
                h: el.offsetHeight,
                bg: s.backgroundColor,
                transform: s.transform,
            };
        };

        return {
            hasBookAttr: !!book,
            phase: inspect?.getAttribute('data-phase') ?? null,
            hasVeil: !!veil,
            hasStage: !!stage,
            hasControls: !!controls,
            controlsSiblingOfStage: !!controls && !!stage && controls.parentElement === stage.parentElement,
            hasFlipBtn: !!flipBtn,
            hasCloseBtn: !!closeBtn,
            controlButtons,
            hasRotor: !!rotor,
            rotorTransformStyle: rotor ? getComputedStyle(rotor).transformStyle : null,
            rotorInlineTransform: rotor?.style.transform ?? '',
            frontOk: !!front?.querySelector(':scope > .ac-card > .ac-card__tilt > .ac-cf'),
            backOk: !!back?.querySelector(':scope > .ac-card > .ac-card__tilt > .ac-cb'),
            frontBackface: front ? getComputedStyle(front).backfaceVisibility : null,
            backBackface: back ? getComputedStyle(back).backfaceVisibility : null,
            frontAppid: front?.querySelector(':scope > .ac-card')?.dataset.appid ?? null,
            backAppid: back?.querySelector(':scope > .ac-card')?.dataset.appid ?? null,
            rim: rim.map(edgeInfo),
            vacatedCount: vacatedSlots.length,
            vacatedCardIndex: vacatedCard?.dataset.index ?? null,
            vacatedCardAppid: vacatedCard?.dataset.appid ?? null,
            vacatedSlotVisible: vacated ? !isHidden(vacated) : false,
            vacatedCardHidden: isHidden(vacatedCard),
            inspectCardRect: cardWrap?.getBoundingClientRect() ?? null,
            bookHeight: book?.clientHeight ?? 0,
        };
    });

    assert.equal(structure.hasBookAttr, true, '应有 .ac-book[data-inspecting]');
    assert.equal(structure.phase, 'ready');
    assert.ok(structure.hasVeil && structure.hasStage && structure.hasControls && structure.controlsSiblingOfStage);
    assert.equal(structure.hasFlipBtn, false, '底部操作栏不应显示多余的翻面按钮');
    assert.equal(structure.hasCloseBtn, true, '底部操作栏应保留放回按钮');
    assert.equal(structure.controlButtons, 2, '底部操作栏应只有重新入册和放回');
    assert.ok(structure.hasRotor && structure.rotorTransformStyle === 'preserve-3d');
    assert.match(structure.rotorInlineTransform, /rotateY\(/i, 'rotor inline transform 应含 rotateY');
    assert.ok(structure.frontOk && structure.backOk, '正反面内需挂 .ac-card > .ac-card__tilt > 真实卡面');
    assert.equal(structure.frontBackface, 'hidden');
    assert.equal(structure.backBackface, 'hidden');
    assert.equal(structure.frontAppid, sourceAppid);
    assert.equal(structure.backAppid, sourceAppid);

    // 侧开空窗：只有一个原卡槽被标 data-inspecting，且卡槽自身可见、槽内原卡已隐藏腾空
    assert.equal(structure.vacatedCount, 1);
    assert.equal(structure.vacatedCardAppid, sourceAppid);
    assert.equal(structure.vacatedCardIndex, sourceIndex);
    assert.equal(structure.vacatedSlotVisible, true, '原卡槽应保留为可见空窗');
    assert.equal(structure.vacatedCardHidden, true, '抽出期间原卡槽内的原卡应隐藏');

    // 四卡模式下放大后的检视卡明显大于原卡槽尺寸
    assert.ok(
        structure.inspectCardRect && structure.inspectCardRect.height > sourceBox.height * 1.4,
        `检视卡高度 ${structure.inspectCardRect?.height}px 应明显大于四卡原卡 ${sourceBox.height}px`,
    );

    // 鎏金卡边：四条直边加四个圆角，每一片都有实体宽高和 3D 变换
    assert.ok(structure.rim.length >= 8, `卡边只有 ${structure.rim.length} 片`);
    for (const info of structure.rim) {
        assert.ok(info.w > 0 && info.h > 0, `卡边尺寸异常: ${JSON.stringify(info)}`);
        assert.notEqual(info.transform, 'none', '卡边应有 3D 变换');
    }

    // 关闭时应经历 closing 阶段，且关闭后空窗恢复可见
    await closeViaEsc(page);
    const phases = await page.evaluate(() => window.__inspectPhases);
    assert.ok(
        phases.includes('opening') && phases.includes('ready') && phases.includes('closing'),
        `阶段流转应包含 opening -> ready -> closing，实际 ${JSON.stringify(phases)}`,
    );
    assert.ok(phases.indexOf('opening') < phases.indexOf('ready') && phases.indexOf('ready') < phases.indexOf('closing'));
    assert.equal(await card.isVisible(), true, '插回后原卡应恢复可见');
});

// ───────────────────────────────────────────────────────────────────────────
// 5. 360° 拖转、B6 侧边投影可见、F 键与翻转按钮翻面

test('360° 拖转、B6 侧边投影厚度与 F 键翻面', async t => {
    const page = await cardpack(t, 'at=12');
    await pullCard(page, activeCard(page, 'front', 0));
    await waitInspectReady(page);

    const cardBox = await page.locator('.ac-inspect__card').boundingBox();
    const startX = cardBox.x + cardBox.width * 0.25;
    const cy = cardBox.y + cardBox.height * 0.5;
    const y0 = (await readRotorY(page)).deg;
    assert.notEqual(y0, null, '初始 rotor 应有 rotateY');

    // 先拖 0.5 倍卡宽（约 ±90°），验证 B6 实体侧边在屏幕上有实际投影宽度
    await page.mouse.move(startX, cy);
    await page.mouse.down();
    await page.mouse.move(startX + cardBox.width * 0.5, cy, { steps: 10 });
    await page.waitForTimeout(80);
    const halfDeg = (await readRotorY(page)).deg;
    const edgeWidths = await page.evaluate(() =>
        [...document.querySelectorAll('.ac-inspect .ac-rim > i')].map(el => el.getBoundingClientRect().width),
    );
    assert.ok(Math.abs(Math.abs(halfDeg - y0) - 90) <= 30, `半倍卡宽拖动应约 90°，实际 ${halfDeg - y0}`);
    assert.ok(Math.max(...edgeWidths) > 0.3, `侧转约 90° 时 B6 实体边应在屏幕露出厚度: ${JSON.stringify(edgeWidths)}`);

    // 继续拖完剩余 0.5 倍卡宽（累计 1 倍卡宽），旋转约 180°
    await page.mouse.move(startX + cardBox.width, cy, { steps: 10 });
    await page.waitForTimeout(100);
    const during1 = (await readRotorY(page)).deg;
    assert.ok(Math.abs(Math.abs(during1 - y0) - 180) <= 35, `一倍卡宽拖动应约 180°，实际 ${during1 - y0}`);
    await page.mouse.up();
    await page.waitForTimeout(120);
    const y1 = (await readRotorY(page)).deg;

    // 再同向拖一倍卡宽：累计 360° 不被夹断在 180°
    const drag2 = await dragRotor(page, startX, startX + cardBox.width, cy, 20);
    const y2 = drag2.during.deg;
    assert.equal(Math.sign(during1 - y0), Math.sign(y2 - y1), '第二次同向拖动应继续顺向旋转完成 360°');
    assert.ok(Math.abs(Math.abs(y2 - y0) - 360) <= 55, `两倍卡宽连续拖转应约 360°，实际 ${y2 - y0}`);

    // F 键翻面（小写 f + 大写 F）与 .ac-inspect__flip 按钮翻面
    const flipAndCheck = async (trigger, label) => {
        const before = (await readRotorY(page)).deg;
        await trigger();
        await page.waitForFunction(
            prev => {
                const m = /rotateY\(\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(?:deg)?\s*\)/i.exec(
                    document.querySelector('.ac-inspect__rotor')?.style.transform ?? '',
                );
                if (!m) return false;
                return Math.abs(Math.abs(Number(m[1]) - prev) - 180) <= 12;
            },
            before,
            { timeout: 2500 },
        );
        const after = (await readRotorY(page)).deg;
        assert.ok(Math.abs(Math.abs(after - before) - 180) <= 12, `${label} 应翻面约 180°（${before} -> ${after}）`);
    };

    await flipAndCheck(() => page.keyboard.press('f'), 'F 键（第 1 次）');
    await flipAndCheck(() => page.keyboard.press('Shift+F'), 'Shift+F（第 2 次）');

    await closeViaEsc(page);
});

// ───────────────────────────────────────────────────────────────────────────
// 6. 背景 / Esc / 关闭按钮插回，及检视期间滚轮阻止

test('三种插回方式（veil 背景 / Esc / 关闭按钮）与检视期间滚轮阻止', async t => {
    const page = await cardpack(t, 'at=12&perPage=4');
    const card = activeCard(page, 'front', 0);
    const startPage = await page.evaluate(() => window.__book.page);

    // 1) 检视期间滚轮阻止，并用 veil 背景点击插回
    await pullCard(page, card);
    await waitInspectReady(page);
    const center = await page.locator('.ac-inspect__card').boundingBox();
    await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2);
    await page.mouse.wheel(0, 320);
    await page.mouse.wheel(0, -320);
    await page.waitForTimeout(220);
    assert.equal(await page.evaluate(() => window.__book.page), startPage, '检视期间滚轮不能翻页');
    assert.equal(await page.locator('.ac-leaf.is-flying').count(), 0, '检视期间滚轮不应触发飞页');
    assert.equal(await page.locator('.ac-inspect').count(), 1, '滚轮不能关掉检视');

    const veilPt = await veilClickPoint(page);
    await page.mouse.click(veilPt.x, veilPt.y);
    await waitInspectClosed(page);

    // 2) Esc 插回
    await pullCard(page, card);
    await waitInspectReady(page);
    await closeViaEsc(page);

    // 3) 关闭按钮插回
    await pullCard(page, card);
    await waitInspectReady(page);
    await page.click('button.ac-inspect__close');
    await waitInspectClosed(page);

    // 插回之后滚轮翻页恢复可用
    const albumBox = await page.locator('.ac-book').boundingBox();
    await page.mouse.move(albumBox.x + albumBox.width / 2, albumBox.y + albumBox.height / 2);
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(prev => window.__book.page !== prev, startPage, { timeout: 3000 });
});

// ───────────────────────────────────────────────────────────────────────────
// 7. 只读借阅可用（borrow.html?reader=1 与 cardpack?readOnly=1）

test('只读借阅可用：borrow.html 借阅器与 cardpack?readOnly=1 均可抽出、翻面、插回且禁用右键取景', async t => {
    const borrow = await open(t, 'borrow.html?reader=1&perPage=4');
    await borrow.evaluate(() => window.__room.book.goTo(0));
    const bCard0 = activeCard(borrow, 'front', 0);
    await bCard0.waitFor({ state: 'visible', timeout: 3000 });

    const beforePage = await borrow.evaluate(() => window.__room.book.page);
    await pullCard(borrow, bCard0);
    await waitInspectReady(borrow);
    const y0 = (await readRotorY(borrow)).deg;
    await borrow.keyboard.press('f');
    await borrow.waitForFunction(
        prev => {
            const m = /rotateY\(\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(?:deg)?\s*\)/i.exec(
                document.querySelector('.ac-inspect__rotor')?.style.transform ?? '',
            );
            return m && Math.abs(Math.abs(Number(m[1]) - prev) - 180) <= 12;
        },
        y0,
        { timeout: 2500 },
    );
    await borrow.click('button.ac-inspect__close');
    await waitInspectClosed(borrow);
    assert.equal(await borrow.evaluate(() => window.__room.book.page), beforePage);

    // 借阅模式下长按右键不能开取景器，但左键拖拽仍能抽出检视
    const bCard = activeCard(borrow, 'front', 0);
    const bPt = await safeCardPoint(bCard);
    await borrow.mouse.move(bPt.x, bPt.y);
    await borrow.mouse.down({ button: 'right' });
    await borrow.waitForTimeout(650);
    await borrow.mouse.up({ button: 'right' });
    assert.equal(await borrow.locator('.ac-coveredit').count(), 0);

    // cardpack?readOnly=1 下左键拖拽打开
    const ro = await cardpack(t, 'readOnly=1&at=12&perPage=4');
    const roPt = await safeCardPoint(activeCard(ro, 'front', 0));
    await ro.mouse.move(roPt.x, roPt.y);
    await ro.mouse.down({ button: 'left' });
    await ro.mouse.move(roPt.x, roPt.y - 24, { steps: 6 });
    await ro.mouse.up({ button: 'left' });
    await waitInspectReady(ro);
    await closeViaEsc(ro);
});

// ───────────────────────────────────────────────────────────────────────────
// 8. 减弱动态

test('减弱动态：prefers-reduced-motion: reduce 下可立即打开、拖转/F 翻面与插回且无长时间动画', async t => {
    const page = await cardpack(t, 'at=12&perPage=4', { reducedMotion: 'reduce' });
    const card = activeCard(page, 'front', 0);

    await pullCard(page, card);
    await waitInspectReady(page, 1000);

    const animInfo = await page.evaluate(() => {
        const inspect = document.querySelector('.ac-inspect');
        const rotor = document.querySelector('.ac-inspect__rotor');
        const running = document.getAnimations({ subtree: true }).filter(a => a.effect?.target?.closest?.('.ac-inspect')).length;
        return {
            inspectDur: getComputedStyle(inspect).transitionDuration,
            rotorDur: getComputedStyle(rotor).transitionDuration,
            running,
        };
    });
    assert.equal(animInfo.running, 0, '减弱动态下检视浮层不应运行连续动画');

    const y0 = (await readRotorY(page)).deg;
    await page.keyboard.press('f');
    await page.waitForFunction(
        prev => {
            const m = /rotateY\(\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(?:deg)?\s*\)/i.exec(
                document.querySelector('.ac-inspect__rotor')?.style.transform ?? '',
            );
            return m && Math.abs(Math.abs(Number(m[1]) - prev) - 180) <= 12;
        },
        y0,
        { timeout: 1000 },
    );

    await page.click('button.ac-inspect__close');
    await waitInspectClosed(page, 1000);
    assert.equal(await card.isVisible(), true);
});

// ───────────────────────────────────────────────────────────────────────────
// 9. goTo / replaceCards / destroy 清理

test('生命周期清理：检视中调用 goTo / replaceCards / destroy 立即清理浮层、属性与全局监听', async t => {
    const page = await cardpack(t, 'at=12&perPage=4');

    // A) goTo 清理
    await activeCard(page, 'front', 0).press('Enter');
    await waitInspectReady(page);
    const beforePage = await page.evaluate(() => window.__book.page);
    await page.evaluate(() => window.__book.goTo(32));
    await waitInspectClosed(page);
    assert.notEqual(await page.evaluate(() => window.__book.page), beforePage, 'goTo 应正常翻到目标页');

    // goTo 之后新页面的检视仍可用
    await activeCard(page, 'front', 0).press('Enter');
    await waitInspectReady(page);

    // B) replaceCards 清理
    await page.evaluate(() => window.__book.replaceCards(window.__book.cards.slice().reverse()));
    await waitInspectClosed(page);

    // replaceCards 之后新卡仍可正常打开并清理
    await activeCard(page, 'front', 0).press('Enter');
    await waitInspectReady(page);

    // C) ready 阶段调用 destroy 清理
    await page.evaluate(() => window.__book.destroy());
    assert.equal(await page.locator('.ac-book, .ac-inspect, [data-inspecting]').count(), 0, 'destroy 后应清除整册与检视残留');

    // destroy 后派发键盘 / 滚轮 / 指针移动不应抛出异常
    await page.keyboard.press('Escape');
    await page.keyboard.press('f');
    await page.mouse.wheel(0, 120);
    await page.mouse.move(100, 100);

    // D) opening 途中直接 destroy 也能彻底清理
    const page2 = await cardpack(t, 'at=12');
    await activeCard(page2, 'front', 0).press('Enter');
    await page2.waitForSelector('.ac-inspect', { state: 'attached', timeout: 1500 });
    await page2.evaluate(() => window.__book.destroy());
    await page2.waitForTimeout(80);
    assert.equal(await page2.locator('.ac-book, .ac-inspect, [data-inspecting]').count(), 0, 'opening 中途 destroy 不能留残余');
});

test('B5 端详微倾在 30/60/120Hz 等时同角，切回标签限步，收敛后停止请求帧', async t => {
    const page = await cardpack(t, 'at=12&perPage=4');
    await activeCard(page).press('Enter');
    await waitInspectReady(page);
    // 端详时停在微微抬头、侧身的姿态：等它转到位、不再请求帧，再接管时钟
    const REST = 8;
    await page.waitForFunction(rest => Number(/rotateX\(([-+.\de]+)deg/.exec(document.querySelector('.ac-inspect__rotor').style.transform)?.[1]) === rest, REST);
    await page.waitForTimeout(400);
    const samples = await page.evaluate(() => {
        const card = document.querySelector('.ac-inspect__card');
        const rotor = card.querySelector('.ac-inspect__rotor');
        const r = card.getBoundingClientRect();
        const nativeFrame = window.requestAnimationFrame;
        const originalNow = performance.now;
        let time = 0;
        let next;
        const step = ms => {
            time += ms;
            const tick = next;
            next = null;
            tick?.(time);
        };
        const read = () => Number(/rotateX\(([-+.\de]+)deg/.exec(rotor.style.transform)[1]);
        try {
            // 同步推进真实组件的 rAF 回调，不等待显示器，不替换弹簧函数。
            window.requestAnimationFrame = fn => { next = fn; return 1; };
            performance.now = () => time;
            return [30, 60, 120, 1].map(hz => {
                card.dispatchEvent(new PointerEvent('pointermove', { clientX: r.x + r.width / 2, clientY: r.y + r.height * 0.75 }));
                for (let k = 0; k < hz * 0.2; k++) step(1000 / hz);
                const angle = read();
                card.dispatchEvent(new PointerEvent('pointerleave'));
                for (let k = 0; k < 180 && next; k++) step(1000 / 60);
                return { angle, resting: read(), idle: !next };
            });
        } finally {
            window.requestAnimationFrame = nativeFrame;
            performance.now = originalNow;
        }
    });
    console.log('30 / 60 / 120 Hz 与长帧', samples);
    for (const sample of samples) {
        assert.equal(sample.resting, REST);
        assert.ok(sample.idle);
    }
    assert.ok(samples[0].angle > -7.5 && samples[0].angle < 3);
    assert.ok(samples.slice(1, 3).every(s => Math.abs(s.angle - samples[0].angle) < 0.01));
    assert.ok(samples[3].angle > REST - 1.5 && samples[3].angle < REST);
    await closeViaEsc(page);
});

test('最新优先四卡双侧固定袋口，抽出中 Esc 可沿原路撤回，原卡与替身同步', async t => {
    const page = await open(t, 'cardpack.html?binding=newest&at=12&perPage=4&owner=Player&film=off');
    for (const side of ['left', 'right']) {
        const source = page.locator(`.ac-page--${side} .ac-slot > .ac-card[tabindex="0"]`).first();
        await source.press('Enter');
        const probe = await page.evaluate(() => {
            const stage = document.querySelector('.ac-inspect__stage');
            const mover = stage.querySelector('.ac-inspect__card');
            const slot = document.querySelector('.ac-slot[data-inspecting]');
            const tilt = slot.querySelector('.ac-card__tilt');
            const route = mover.getAnimations()[0].effect;
            const cut = route.getKeyframes()[1].computedOffset * route.getTiming().duration;
            const animations = document.getAnimations().filter(a => a.constructor === Animation
                && (a.effect.target === tilt || stage.parentNode.contains(a.effect.target)));
            const values = [0.25, 0.5, 0.75].map(t => {
                for (const a of animations) { a.pause(); a.currentTime = t * cut; }
                const s = stage.getBoundingClientRect();
                return { clip: getComputedStyle(stage).clipPath, seam: s.left - slot.getBoundingClientRect().left,
                    offset: mover.getBoundingClientRect().left - s.left, real: parseFloat(getComputedStyle(tilt).translate) };
            });
            for (const a of animations) a.play();
            return values;
        });
        assert.equal(new Set(probe.map(s => s.clip)).size, 1);
        assert.notEqual(probe[0].clip, 'none');
        assert.ok(probe.every(s => Math.abs(s.seam) < 0.1 && Math.abs(s.offset - s.real) < 0.1));
        assert.equal(Math.sign(probe[1].offset), side === 'right' ? -1 : 1);
        await closeViaEsc(page);
        assert.deepEqual(await source.evaluate(el => el.querySelector('.ac-card__tilt').getAnimations().map(a => [a.constructor.name, a.transitionProperty])), []);
        assert.equal(await source.evaluate(el => document.activeElement === el), true);
    }
});

test('检视收起后滚轮翻页不反复写入焦点，静止时只让摊开的卡片闪烁', async t => {
    const page = await cardpack(t, 'at=18&perPage=4');
    const card = activeCard(page);
    await card.focus();
    await page.keyboard.press('Enter');
    await waitInspectReady(page);
    await closeViaEsc(page);
    assert.ok(await card.evaluate(el => el === document.activeElement));
    const during = await page.evaluate(() => {
        const pages = document.querySelector('.ac-book__pages');
        const before = window.__book.page;
        const observer = new MutationObserver(() => {});
        observer.observe(pages, { subtree: true, attributes: true, attributeFilter: ['tabindex'], attributeOldValue: true });
        pages.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
        const repeated = observer.takeRecords().filter(r => r.oldValue === r.target.getAttribute('tabindex')).length;
        observer.disconnect();
        const animations = pages.getAnimations({ subtree: true }).filter(a => a.animationName?.startsWith('ac-twinkle'));
        return { turns: window.__book.page - before, repeated, twinkles: animations.filter(a=>a.playState !== "paused").length,
            staleFocus: !!document.activeElement.closest('.ac-card[tabindex="-1"]') };
    });
    assert.deepEqual(during, { turns: 1, repeated: 0, twinkles: 0, staleFocus: false });
    await page.waitForSelector('.ac-leaf.is-flying', { state: 'detached' });
    const rest = await page.evaluate(() => {
        const stars = [...document.querySelectorAll('.ac-leaf .ac-cf__spark')].filter(n => n.getAnimations().length);
        return { active: stars.length, hidden: stars.filter(n => n.closest('.ac-card').tabIndex !== 0).length };
    });
    assert.ok(rest.active > 0);
    assert.equal(rest.hidden, 0);
    assert.ok(await page.evaluate(() => document.activeElement.matches('.ac-leaf[data-visible] .ac-card[tabindex="0"]')));
});

test('检视星光：长按拖出和键盘抽出、翻回正面时大小星继续闪烁，书页暂停', async t => {
    const page = await cardpack(t, 'at=12&perPage=4');
    async function checkStars() {
        const result = await page.evaluate(async () => {
            const front = document.querySelector('.ac-inspect__face--front');
            const stars = ['.ac-cf__spark:not(.ac-cf__spark--dust)', '.ac-cf__spark--dust']
                .map(selector => front.querySelector(selector));
            const sample = () => stars.map(star => star.getAnimations()[0]?.currentTime);
            const before = sample();
            await new Promise(resolve => setTimeout(resolve, 200));
            const after = sample();
            return {
                state: stars.map(star => getComputedStyle(star).animationPlayState),
                advanced: after.map((time, i) => time > before[i]),
                background: [...document.querySelectorAll('.ac-leaf .ac-cf__spark')]
                    .some(star => star.getAnimations().some(a => a.playState === 'running')),
            };
        });
        assert.deepEqual(result, { state: ['running', 'running'], advanced: [true, true], background: false });
    }
    const card = activeCard(page);
    const { x, y } = await safeCardPoint(card);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(500);
    await page.mouse.move(x, y - 35, { steps: 6 });
    await page.mouse.up();
    await waitInspectReady(page);
    await checkStars();
    for (const side of ['back', 'front']) {
        await page.keyboard.press('f');
        await page.waitForSelector(`.ac-inspect__rotor[data-side="${side}"]`, { timeout: 3000 });
    }
    await checkStars();
    await closeViaEsc(page);
    await card.press('Enter');
    await waitInspectReady(page);
    await checkStars();
    await closeViaEsc(page);
});

/* ── 重新入册 ─────────────────────────────────────────────────────────── */

const LEFTOVERS = '.ac-intro, .ac-intro-veil, .ac-intro-burst, .ac-intro-film, .ac-inspect, [data-incoming], [data-inserting], [data-inspecting], [data-intro]';

/** 摊开到一张游玩时长落在 (from, to] 分钟里的卡，返回它的下标 */
const showTier = (page, from, to) => page.evaluate(([a, b]) => {
    const i = window.__book.cards.findIndex((c, n) => n > 4 && c.playtimeMin > a && c.playtimeMin <= b);
    window.__book.goTo(i);
    return i;
}, [from, to]);
const cardAt = (page, i) => page.locator(`.ac-card[tabindex="0"][data-index="${i}"]`).first();
async function openCard(page, i) {
    await cardAt(page, i).press('Enter');
    await waitInspectReady(page);
}
const introStarted = (page) => page.waitForSelector('.ac-intro', { state: 'attached', timeout: 6000 });
const introDone = (page) => page.waitForFunction(() => !document.querySelector('.ac-inspect, .ac-book[data-intro]'), null, { timeout: 15000 });
/** 记下同时在演的替身卡最多有几张、一共演了几次 */
const countStages = (page) => page.evaluate(() => {
    window.__stages = { most: 0, total: 0 };
    new MutationObserver((records) => {
        window.__stages.most = Math.max(window.__stages.most, document.querySelectorAll('.ac-intro').length);
        for (const r of records) for (const n of r.addedNodes) if (n.classList?.contains('ac-intro')) window.__stages.total += 1;
    }).observe(document.querySelector('.ac-book'), { childList: true });
});

test('重新入册：三档都能重看，播完停在原页、不留痕迹，还能马上再来一次', async t => {
    await Promise.all([['fast', 0, 899], ['standard', 900, 3000], ['heavy', 3000, 1e9]].map(async ([tier, from, to]) => {
        const page = await cardpack(t, 'fast=lightning');
        const i = await showTier(page, from, to);
        const state = () => page.evaluate(() => ({ page: window.__book.page, order: window.__book.cards.map((c) => c.appid).join() }));
        const before = await state();
        await countStages(page);
        for (let round = 1; round <= (tier === 'fast' ? 2 : 1); round += 1) {
            await openCard(page, i);
            await page.click('.ac-inspect__replay');
            await introStarted(page);
            assert.ok(await page.evaluate((n) => document.querySelector(`.ac-slot[data-index="${n}"]`).hasAttribute('data-incoming'), i), `${tier}：演出时卡槽是空的`);
            await introDone(page);
            assert.equal(await page.evaluate(() => window.__stages.total), round, `${tier}：每点一次只演一遍`);
        }
        assert.deepEqual(await state(), before, `${tier}：页码和卡片顺序不变`);
        assert.equal(await page.locator(LEFTOVERS).count(), 0, `${tier}：没有残留`);
        assert.equal(await page.evaluate(() => document.activeElement?.dataset.index), String(i), `${tier}：焦点还给这张卡`);
        assert.equal(await cardAt(page, i).evaluate((n) => getComputedStyle(n).visibility), 'visible');
    }));
});

test('厚重档：端详时有金粉，卡片插进膜里以后旁边不留粒子', async t => {
    const page = await cardpack(t);
    const i = await showTier(page, 3000, 1e9);
    await openCard(page, i);
    await page.evaluate(() => {
        window.__motes = { admiring: 0, seated: 0, samples: 0 };
        const sample = () => {
            const landing = document.querySelector('.ac-slot[data-inserting]');
            const shown = [...document.querySelectorAll('.ac-intro__mote')]
                .filter((n) => Number(getComputedStyle(n).opacity) * Number(getComputedStyle(n.parentElement).opacity) > 0.03).length;
            if (landing) window.__motes.samples += 1;
            const key = landing ? 'seated' : 'admiring';
            window.__motes[key] = Math.max(window.__motes[key], shown);
            requestAnimationFrame(sample);
        };
        sample();
    });
    await page.click('.ac-inspect__replay');
    await introDone(page);
    const motes = await page.evaluate(() => window.__motes);
    assert.ok(motes.samples > 5, JSON.stringify(motes));
    assert.ok(motes.admiring > 5, JSON.stringify(motes));
    assert.equal(motes.seated, 0, JSON.stringify(motes));
});

test('重新入册：从背面那一页抽出来的，先翻回正面再演', async t => {
    const page = await cardpack(t);
    const i = await showTier(page, 900, 3000);
    const at = await page.evaluate(() => window.__book.page);
    await page.evaluate((n) => window.__book.goTo(n + 1), i);
    assert.equal(await page.evaluate(() => window.__book.page), at + 1);
    await openCard(page, i);
    await page.click('.ac-inspect__replay');
    await introDone(page);
    assert.equal(await page.evaluate(() => window.__book.page), at);
    assert.equal(await page.locator(LEFTOVERS).count(), 0);
});

test('重新入册：R 键和 Tab 可用，离场途中再按什么都不会打断或重演', async t => {
    const page = await cardpack(t, 'fast=fire');
    const i = await showTier(page, 0, 899);
    await countStages(page);
    await openCard(page, i);
    const focused = () => page.evaluate(() => document.activeElement?.className);
    assert.equal(await focused(), 'ac-inspect__close', '默认停在放回上');
    await page.keyboard.press('Tab');
    assert.equal(await focused(), 'ac-inspect__replay');
    await page.keyboard.press('Tab');
    assert.equal(await focused(), 'ac-inspect__close');
    await page.keyboard.press('r');
    assert.equal(await page.getAttribute('.ac-inspect', 'data-phase'), 'leaving');
    for (const key of ['r', 'Escape', 'f']) await page.keyboard.press(key);
    await introStarted(page);
    await introDone(page);
    assert.equal(await page.evaluate(() => window.__stages.total), 1);
    assert.equal(await page.locator(LEFTOVERS).count(), 0);
});

test('重新入册：借来的册子和减弱动态时没有这个按钮', async t => {
    for (const [query, options] of [['readOnly=1'], ['', { reducedMotion: 'reduce' }]]) {
        const page = await cardpack(t, query, options);
        await openCard(page, await showTier(page, 900, 3000));
        assert.equal(await page.locator('.ac-inspect__controls button').count(), 1);
        await page.keyboard.press('r');
        assert.equal(await page.getAttribute('.ac-inspect', 'data-phase'), 'ready');
        await closeViaEsc(page);
    }
});

test('重新入册途中来了新卡：排在后面，一张一张演', async t => {
    const page = await cardpack(t, 'fast=lightning');
    const i = await showTier(page, 0, 899);
    await countStages(page);
    await openCard(page, i);
    await page.click('.ac-inspect__replay');
    await introStarted(page);
    const done = await page.evaluate(() => {
        const cards = window.__book.cards.slice();
        const fresh = cards.findLast((c) => c.playtimeMin > 0 && c.playtimeMin < 900);
        return window.__book.introduce(cards, [fresh.appid]);
    });
    assert.equal(done, true);
    assert.deepEqual(await page.evaluate(() => window.__stages), { most: 1, total: 2 });
    assert.equal(await page.locator(LEFTOVERS).count(), 0);
});

test('重新入册途中关掉册子：立刻停下，不报错', async t => {
    await Promise.all(['leaving', 'flying'].map(async (when) => {
        const page = await cardpack(t);
        await openCard(page, await showTier(page, 900, 3000));
        await page.click('.ac-inspect__replay');
        if (when === 'flying') await introStarted(page);
        await page.evaluate(() => window.__book.destroy());
        await page.waitForTimeout(900);
        assert.equal(await page.locator('.ac-book, .ac-inspect, .ac-intro').count(), 0, when);
    }));
});

test('新卡刚入册完，不用翻页就能抽出来', async t => {
    const page = await cardpack(t, 'fast=lightning');
    const i = await page.evaluate(async () => {
        const cards = window.__book.cards.slice();
        const at = cards.findLastIndex((c) => c.playtimeMin > 0 && c.playtimeMin < 900);
        await window.__book.introduce(cards, [cards[at].appid]);
        return at;
    });
    await openCard(page, i);
    await closeViaEsc(page);
});
