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
        const { createCardFront } = await import('/theme/src/js/ac/cardview.js');
        const { setCoverOverrides } = await import('/theme/src/js/ac/coveredit.js');
        const { computeRarityCounts } = await import('/theme/src/js/ac/model.js');
        const { mountDualMascotStage } = await import('/theme/plugin/src/pixelpets.js');
        const img = (w,h) => 'data:image/svg+xml,' + encodeURIComponent('<svg width="'+w+'" height="'+h+'" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="teal"/></svg>');
        const wide = img(920,430), portrait = img(600,900);
        const check = async (art, x, s) => {
            setCoverOverrides({4150720:{front:{s,x,y:-8}}});
            const data = {rgAchievements: Array.from({length:34},(_,i)=>({flAchieved:i<3?4:18}))};
            const card = createCardFront(document, {appid:4150720, name:'测试',art,total:35,playtimeMin:620,...computeRarityCounts(data,35)});
            document.querySelector('main').replaceChildren(card);
            const image = card.querySelector('.ac-cf__art');
            await image.decode();
            if (!image.complete) await new Promise(resolve => image.addEventListener('load',resolve,{once:true}));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            await Promise.all(card.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition).map(a=>a.finished));
            const f = image.parentNode.getBoundingClientRect(), r = image.getBoundingClientRect();
            const blank = Math.max(0,r.left-f.left,r.top-f.top,f.right-r.right,f.bottom-r.bottom);
            const counts = [...card.querySelectorAll('.ac-cf__stat:not(.ac-cf__stat--time) b')].map(el=>Number(el.textContent));
            return {blank,counts,wide:image.src===wide};
        };
        const fallback = await check({hero:[],capsule:[portrait],header:[wide]},0,1);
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
        rig.dispose();
        return {fallback,narrow,other,idleDraws};
    });
    console.log(result);
    assert.deepEqual(errors,[]);
    assert.ok(result.narrow.blank < 0.1 && result.other.blank < 0.1,'封面应盖满取景框');
    assert.ok(result.fallback.wide,'主视觉加载失败时优先横幅');
    assert.deepEqual(result.fallback.counts,[3,31,1]);
    assert.ok(result.idleDraws < 100,'静止画面无需每拍重画');
} finally {
    await browser?.close();
    server.close();
}
