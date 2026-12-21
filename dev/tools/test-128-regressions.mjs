import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createPreviewServer } from './preview-server.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'playwright');
const server = createPreviewServer();
await new Promise(resolve => server.listen(Number(process.env.AC_TEST_PORT || 49129),'127.0.0.1',resolve));
let browser;
try {
    browser = await chromium.launch(process.env.AC_CHROMIUM ? { executablePath: process.env.AC_CHROMIUM } : { channel: 'msedge' });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.goto('http://127.0.0.1:' + server.address().port + '/theme/src/css/ac/card.css');
    await page.setContent('<!doctype html><style>*{box-sizing:border-box}main{width:420px;height:588px;position:relative;container-type:size}</style><main></main>');
    await page.addStyleTag({ url:'/theme/src/css/ac/card.css' });
    const result = await page.evaluate(async () => {
        const { createCardFront, frontArtUrls } = await import('/theme/src/js/ac/cardview.js');
        const { setCoverOverrides } = await import('/theme/src/js/ac/coveredit.js');
        const { computeRarityCounts, buildArt } = await import('/theme/src/js/ac/model.js');
        const { mountDualMascotStage } = await import('/theme/plugin/src/pixelpets.js');
        const img = (w,h) => 'data:image/svg+xml,' + encodeURIComponent('<svg width="'+w+'" height="'+h+'" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="teal"/></svg>');
        const wide = img(920,430), portrait = img(600,900);
        const check = async (art, x, s) => {
            setCoverOverrides({4150720:{front:{s,x,y:-8}}});
            const data = {rgAchievements: Array.from({length:34},(_,i)=>({flAchieved:i<3?4:18}))};
            const card = createCardFront(document, {appid:4150720, name:'测试',art,total:35,playtimeMin:620,...computeRarityCounts(data,35)});
            document.querySelector('main').replaceChildren(card);
            const image = card.querySelector('.ac-cf__art');
            if (image.hasAttribute('src')) await new Promise(resolve => {
                image.addEventListener('load',resolve,{once:true});
                image.addEventListener('error',()=>{ if (!image.hasAttribute('src')) resolve(); });
            });
            if (!image.hasAttribute('src')) return {missing:image.hasAttribute('data-missing')};
            await image.decode();
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            await Promise.all(card.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition).map(a=>a.finished));
            const f = image.parentNode.getBoundingClientRect(), r = image.getBoundingClientRect();
            const blank = Math.max(0,r.left-f.left,r.top-f.top,f.right-r.right,f.bottom-r.bottom);
            const counts = [...card.querySelectorAll('.ac-cf__stat:not(.ac-cf__stat--time) b')].map(el=>Number(el.textContent));
            return {blank,counts,wide:image.src===wide};
        };
        const fallback = await check({hero:[],capsule:[portrait],header:[wide]},0,1);
        const dirty = await check({hero:['/assets/4150720/library_header_schinese.jpg?c=1',
            '/assets/4150720/library_capsule.jpg','/assets/4150720/library_600x900.jpg'],header:[wide],capsule:[portrait]},0,1);
        const failed = await check({hero:['/deliberate-404/library_hero.jpg'],header:[wide],capsule:[portrait]},0,1);
        const path = '0b2e119f292fa34eb765f05684715f3a8cb5812e/library_hero.jpg';
        const art = buildArt(4150720, {}, {strHeroImage:path});
        const hd = frontArtUrls(art,{hiRes:true});
        const custom = '/customimages/4150720_hero.png?v=9';
        if (!hd[0].includes(path.replace('.jpg','_2x.jpg')) ||
            !frontArtUrls(art)[0].includes('/assets/4150720/'+path) ||
            !hd.some(u=>u.includes('/assets/4150720/library_hero.jpg')) ||
            hd.some(u=>!u.includes('library_hero')) ||
            frontArtUrls({hero:[custom,...art.hero]},{hiRes:true})[0]!==custom) throw Error('Hero 顺序错误');
        const narrow = await check({hero:[portrait]},18,1.02);
        const other = await check({hero:[wide]},-31,1.2);
        const stage = document.createElement('div');
        document.body.append(stage);
        const rig = mountDualMascotStage(stage,{autoTheater:false,alwaysAnimate:true});
        rig.setPaused(true);
        let draws = 0;
        for (const canvas of stage.querySelectorAll('[data-mascot-id] canvas')) {
            const ctx = canvas.getContext('2d'), clear = ctx.clearRect.bind(ctx);
            ctx.clearRect = (...args) => { draws++; clear(...args); };
        }
        rig.stepTick(100);
        const idleDraws = draws;
        // 跳马时地面伙伴用 wow。逐拍读回三只桌宠的脸，检查有表情变化且不出现实心黑方块。
        rig.triggerDemo('wow');
        const faces = [...stage.querySelectorAll('[data-mascot-id] canvas')];
        const expressions = faces.map(() => new Set());
        for (let tick = 0; tick < 9; tick++) {
            for (const [i, canvas] of faces.entries()) {
                const { data } = canvas.getContext('2d').getImageData(24, 51, 48, 24);
                const ink = (x, y) => {
                    const p = ((3 * y + 1) * 48 + 3 * x + 1) * 4;
                    return data[p] === 20 && data[p + 1] === 20 && data[p + 2] === 19;
                };
                const pixels = [];
                for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) {
                    if (!ink(x, y)) continue;
                    pixels.push(y * 16 + x);
                    if (x && y && ink(x - 1, y) && ink(x, y - 1) && ink(x - 1, y - 1))
                        throw Error('跳马惊讶表情仍有黑方块，桌宠 ' + i + ' 第 ' + tick + ' 拍');
                }
                expressions[i].add(pixels.join(','));
            }
            rig.stepTick();
        }
        if (faces.length !== 3 || expressions.some(set => set.size < 3)) throw Error('三只桌宠都应有完整的惊讶反应');
        rig.dispose();
        return {fallback,dirty,failed,narrow,other,idleDraws};
    });
    console.log(result);
    assert.deepEqual(errors,[]);
    assert.ok(result.narrow.blank < 0.1 && result.other.blank < 0.1,'封面应盖满取景框');
    for (const key of ['fallback','dirty','failed']) assert.equal(result[key].missing,true,'正面缺失 Hero 时不能换成横幅或竖封面 '+key);
    assert.deepEqual(result.other.counts,[3,31,1]);
    assert.ok(result.idleDraws < 100,'静止画面无需每拍重画');
} finally {
    await browser?.close();
    server.close();
}
