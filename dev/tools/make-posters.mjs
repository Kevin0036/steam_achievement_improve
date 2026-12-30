/**
 * 把 shoot-poster-assets.mjs 抓的素材排成展示图（1920×1280）。
 *
 *   node tools/make-posters.mjs community <输出目录>   社区帖子用：带版本号和页码，PNG
 *   node tools/make-posters.mjs readme                 README 用：不带版本号，中英各一套，写进 docs/images/show-*.webp
 *
 * 素材目录是 AC_POSTER_ASSETS；需要 Playwright（AC_PLAYWRIGHT_MODULE），README 版还要 PATH 里的 ffmpeg。
 */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AC_PLAYWRIGHT_MODULE ?? 'playwright');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = process.env.AC_POSTER_ASSETS ?? path.join(tmpdir(), 'ac-posters');
const [mode = 'community', target] = process.argv.slice(2);
/** 社区帖一版一套：只排 post 是这一版的 */
const VERSION = process.env.AC_POSTER_VERSION ?? 'v1.3.1';
const names = readdirSync(ASSETS);

const asset = (name) => pathToFileURL(path.join(ASSETS, name)).href;
/** 录下来的帧里离 ms 最近的一张 */
const frame = (kind, ms) => asset(names.filter((n) => n.startsWith(`${kind}-`)).sort((a, b) => Math.abs(parseInt(a.split('-')[1], 10) - ms) - Math.abs(parseInt(b.split('-')[1], 10) - ms))[0]);
/** 徽章图标就是卡片上那枚，从样式里取 */
const badge = readFileSync(path.join(HERE, '..', '..', 'src', 'css', 'ac', 'art.css'), 'utf8').match(/--ac-badge-img:\s*(url\((?:"[^"]*"|'[^']*'|[^)]*)\))/)[1];

const img = (src, style = '', cls = '') => `<img class="${cls}" src="${src}" style="${style}">`;
const cap = (title, text = '') => `<div class="cap"><b>${title}</b>${text ? `<span>${text}</span>` : ''}</div>`;

const POSTERS = [
    {
        id: 'hero', accent: '#ffd98a', glow: '#23548f', tag: 'STEAM LIBRARY', only: 'readme',
        zh: ['每款全成就，', '变成一张收藏卡', 'Steam 库里多出一页「成就卡包」。打满一款，自动收进一张，像翻集邮册一样翻看。', '打满全成就', '变成一张卡', '收进你的册子', '全成就'],
        en: ['Every 100% game ', 'becomes a card', 'A new page in your Steam library. Finish a game, and its card joins an album you can flip through.', 'Finish a game', 'Get its card', 'It joins your album', '100%'],
        body: (t) => {
            const { spot, ratio } = JSON.parse(readFileSync(path.join(ASSETS, 'hero.json'), 'utf8'));
            const W = 1056;
            const H = W / ratio;
            const pc = (v) => `${(v * 100).toFixed(2)}%`;
            const arrow = '<svg class="arrow" viewBox="0 0 60 40"><path d="M4 20h48M36 5l16 15-16 15"/></svg>';
            const step = (n, text) => `<div class="step"><i>${n}</i>${text}</div>`;
            return `<div class="flow"><div>${step(1, t[3])}<div class="game">${img(asset('hero-cover.jpg'))}<div class="bar"><b>${t[6]}</b><s></s></div></div></div>${arrow}
                <div>${step(2, t[4])}${img(asset('hero-card.png'), 'width:262px')}</div>${arrow}
                <div>${step(3, t[5])}<div style="position:relative;width:${W}px;height:${H}px;margin:0 -28px">${img(asset('hero-book.png'), 'width:100%')}<u style="left:${pc(spot.x)};top:${pc(spot.y)};width:${pc(spot.w)};height:${pc(spot.h)}"></u></div></div></div>`;
        },
    },
    {
        id: 'covers', post: 'v1.3.0', accent: '#f2cf86', glow: '#8a5a1c', tag: 'COVER & BACK',
        zh: ['册子有', '封面了', '打开先看到封面，翻开自动回到上次那一页。封底记着整本的合计。', '海报墙', '你的全成就游戏拼成一面墙', '烫金纹章', '四款册子各一套，设置里随时换'],
        en: ['A real ', 'cover', 'Opens on the cover, then flips back to where you left off. Totals live on the back.', 'Poster wall', 'Built from your own perfect games', 'Gilded crest', 'One design for each of the four albums'],
        body: (t) => `<div class="row" style="gap:44px"><div><div class="row" style="gap:28px">${img(asset('cover-wall.png'), 'height:700px', 'book')}${img(asset('back-wall.png'), 'height:700px', 'book')}</div>${cap(t[3], t[4])}</div>
            <div><div class="grid" style="grid-template-columns:auto auto;gap:24px">${['grid', 'dots', 'astral', 'velvet'].map((a) => img(asset(`cover-foil-${a}.png`), 'height:338px', 'book')).join('')}</div>${cap(t[5], t[6])}</div></div>`,
    },
    {
        id: 'inspect', post: 'v1.3.0', accent: '#8fdcff', glow: '#1c5a94', tag: 'POCKET & CARD',
        zh: ['透明卡袋 · ', '抽出来看', '卡片插在一层透明膜里。按住左键拖出来，转一转能看到鎏金的边。', '透明卡袋', '侧边留了取卡口', '鎏金边', '左右拖着转，按 F 翻面'],
        en: ['Clear sleeves, ', 'real cards', 'Cards sit behind a clear film. Drag one out and turn it to see the gilded edge.', 'Clear sleeve', 'With a thumb notch on the side', 'Gilded edge', 'Drag to turn it, press F to flip'],
        body: (t) => `<div class="row" style="gap:36px;align-items:flex-end"><div>${img(asset('book-grid.png'), 'width:1010px;margin:0 0 22px -14px')}${cap(t[3], t[4])}</div>
            <div><div class="row" style="gap:0;height:760px;align-items:center"><div class="cut" style="width:350px;height:730px;background-image:url(${asset('inspect-edge.png')});background-size:${4800 * 0.335}px;background-position:${-1896 * 0.335 + 4}px ${-307 * 0.335 + 9}px"></div><div class="cut" style="width:380px;height:560px;background-image:url(${asset('inspect-back.png')});background-size:${4800 * 0.255}px;background-position:${-1710 * 0.255 + 8}px ${-367 * 0.255 + 12}px"></div></div>${cap(t[5], t[6])}</div></div>`,
    },
    {
        id: 'intro', accent: '#ffb35c', glow: '#8a3216', tag: 'NEW CARD', only: 'community', post: 'v1.3.0',
        zh: ['新卡入册 · ', '火与电', '15 小时以内打满的游戏，两种演出轮流上场。', '火焰', '从卡槽底下烧上去，卡片从火里露出来', '闪电', '一道电劈下来，电流沿着边框走'],
        en: ['New cards, ', 'fire & lightning', 'Games perfected within 15 hours take turns between two entrances.', 'Fire', 'Burns up from the slot and reveals the card', 'Lightning', 'One strike, then current runs along the frame'],
        body: (t) => {
            const shot = (kind, ms) => `<div class="shot" style="background-image:url(${frame(kind, ms)})"></div>`;
            return `<div class="row" style="gap:40px"><div><div class="row" style="gap:20px">${shot('fire', 740)}${shot('fire', 1000)}</div>${cap(t[3], t[4])}</div><div><div class="row" style="gap:20px">${shot('bolt', 850)}${shot('bolt', 1150)}</div>${cap(t[5], t[6])}</div></div>`;
        },
    },
    {
        id: 'print', post: 'v1.3.0', accent: '#86e3c3', glow: '#14614f', tag: 'PRINT READY',
        zh: ['封面封底 · ', '也能印', '300 DPI，四周留 3 mm 出血。烫金封面另外配一张透明底的烫金层。', '封面与封底', '跟着你现在用的册子和封面走', '烫金层', '透明 PNG，和封面按同尺寸对齐'],
        en: ['Print the ', 'covers too', '300 DPI with 3 mm bleed. Gilded covers come with a separate transparent foil layer.', 'Front and back', 'Matches the album and cover you are using', 'Foil layer', 'Transparent PNG, aligned to the cover'],
        body: (t) => {
            const sheet = (name, cls = '') => `<div class="sheet ${cls}">${img(asset(name), 'height:660px')}<i></i></div>`;
            return `<div class="row" style="gap:64px"><div><div class="row" style="gap:44px">${sheet('print-front.jpg')}${sheet('print-back.jpg')}</div>${cap(t[3], t[4])}</div><div>${sheet('print-front-foil.png', 'foil')}${cap(t[5], t[6])}</div></div>`;
        },
    },
    {
        id: 'guide', accent: '#c3a8ff', glow: '#4a2f96', tag: 'HANDS-ON GUIDE', only: 'community', post: 'v1.3.0',
        zh: ['新手引导 · ', '边玩边学', '一只指针在书上演给你看，照着做就盖一枚章，从封面玩到封底。'],
        body: () => `<div class="screen" style="background-image:url(${asset('guide.png')})"></div>`,
    },
    {
        id: 'visit', accent: '#ffafc8', glow: '#8c2f58', tag: 'FRIENDS DROP BY', only: 'community', post: 'v1.3.1',
        zh: ['好友', '来串门了', '好友开始玩游戏，TA 的小动物就会跑进底栏，头上顶着正在玩的那一款。', '六种小动物', '每位好友固定是其中一种，毛色取自 TA 的头像'],
        body: (t) => `<div class="stage">${img(asset('visit.png'), 'width:100%')}</div>
            <div class="zoo">${JSON.parse(readFileSync(path.join(ASSETS, 'species.json'), 'utf8')).map(([id]) => `<i style="background-image:url(${asset(`species-${id}.png`)})"></i>`).join('')}<div><b>${t[3]}</b><span>${t[4]}</span></div></div>`,
    },
    {
        id: 'plays', accent: '#ffd36b', glow: '#7d5a10', tag: 'PLAY TOGETHER', only: 'community', post: 'v1.3.1',
        zh: ['来了就', '一起玩', '打完招呼，你的三只桌宠会自己找客人玩。把桌宠拎到客人旁边放下，马上就开始。'],
        body: () => `<div class="tiles">${[['highFive', 787, 202, '击掌'], ['ball', 1495, 180, '传球'], ['chase', 1364, 338, '你追我赶'], ['cheer', 1986, 205, '看 TA 在玩什么'], ['snack', 1470, 201, '分零食'], ['doze', 4577, 245, '一起打盹']]
            .map(([id, ms, center, name]) => `<div><div class="tile" style="background-image:url(${frame(`play_${id}`, ms)});background-position:${Math.round(280 - center * 2.3)}px 100%"></div><b>${name}</b></div>`).join('')}</div>`,
    },
    {
        id: 'news', accent: '#ff9d8c', glow: '#8c332a', tag: 'WEEKLY NEWS', only: 'community', post: 'v1.3.1',
        zh: ['好友的', '新卡快报', '每周一封，告诉你最近 7 天有谁打满了新游戏。', '底栏收到一封信', '点一下就拆开', '好友这周的新卡', '点好友的名字可以去聊聊'],
        body: (t) => `<div class="row" style="gap:28px;align-items:flex-end"><div><div class="stage" style="width:624px;margin-bottom:96px">${img(asset('news-mail.png'), 'width:100%')}</div>${cap(t[3], t[4])}</div>
            <div><div class="cut" style="width:1076px;height:716px;background-image:url(${asset('news-fan.png')});background-size:${1600 * 1.13}px;background-position:${538 - 800 * 1.13}px ${-168 * 1.13}px"></div>${cap(t[5], t[6])}</div></div>`,
    },
    {
        id: 'hours', accent: '#8fdcff', glow: '#1c5a94', tag: 'TIME TO 100%', only: 'community', post: 'v1.3.1',
        zh: ['打满那一刻，', '玩了多久', '设置里的「卡面时长」可以换成全成就时长。以前的旧卡会自动推算，不用手填。', '总时长', '打满以后又玩的也算在内', '全成就时长', '停在最后一个成就解锁时', '推不准的写「≤」', '意思是最多这么久'],
        body: (t) => `<div class="row" style="justify-content:space-between">${['total', 'clear', 'upper'].map((name, i) => `<div><div class="hours" ${name === 'total' ? '' : 'data-on'}>${img(asset(`hours-${name}.png`), 'width:476px')}<u></u></div>${cap(t[3 + i * 2], t[4 + i * 2])}</div>`).join('')}</div>`,
    },
];

function html(poster, lang, page, total) {
    const t = poster[lang];
    const community = mode === 'community';
    return `<!doctype html><html lang="${lang === 'zh' ? 'zh-CN' : 'en'}"><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{position:relative;width:1920px;height:1280px;overflow:hidden;color:#fff;font-family:"Segoe UI","Microsoft YaHei UI","Microsoft YaHei",sans-serif;background:radial-gradient(1200px 900px at 100% 4%,${poster.glow} 0%,transparent 70%),linear-gradient(160deg,#0c1626,#0a111f 60%,#0b1424)}
header{position:absolute;top:0;left:96px;right:96px;height:140px;display:flex;align-items:center;gap:22px;border-bottom:2px solid rgba(255,255,255,.14)}
header i{width:42px;height:54px;background:${badge} center/contain no-repeat}
header b{font-size:33px;font-weight:700}
header em{padding:5px 16px;border:2px solid rgba(255,255,255,.22);border-radius:10px;font:600 22px Consolas,monospace;color:#c6d4e6}
header span{margin-left:auto;font:700 23px Consolas,monospace;letter-spacing:.2em;color:${poster.accent}}
header u{margin-left:26px;font:700 23px Consolas,monospace;letter-spacing:.08em;text-decoration:none}
h1{position:absolute;top:186px;left:93px;font-size:${lang === 'zh' ? 98 : 92}px;font-weight:700;line-height:1.3;white-space:nowrap}
h1 span{color:${poster.accent}}
p{position:absolute;top:334px;left:98px;font-size:${lang === 'zh' ? 35 : 33}px;line-height:1.5;color:#c3d0e2;white-space:nowrap}
main{position:absolute;top:430px;left:96px;right:96px;height:800px}
.row{display:flex}.grid{display:grid}
img{display:block}
.book{border-radius:4px 10px 10px 4px;box-shadow:0 26px 60px rgba(0,0,0,.55)}
.cap{display:flex;align-items:baseline;gap:18px;margin-top:26px;font-size:26px;white-space:nowrap}
.cap span{font-size:23px;color:#a9b8cc}
main .flow{display:flex;align-items:center;justify-content:space-between;height:780px}
.flow>div{position:relative}
.step{position:absolute;bottom:100%;left:0;display:flex;align-items:center;gap:14px;margin-bottom:22px;font-size:27px;font-weight:700;white-space:nowrap}
.step i{display:grid;place-items:center;width:38px;height:38px;border-radius:50%;font-size:21px;font-style:normal;color:#14110a;background:${poster.accent}}
.flow>div:last-child .step{margin-bottom:4px}
.arrow{flex:none;width:50px;fill:none;stroke:${poster.accent};stroke-width:5;stroke-linecap:round;stroke-linejoin:round}
.game{width:262px;overflow:hidden;border-radius:10px;background:#16202d;box-shadow:0 22px 50px rgba(0,0,0,.5)}
.game img{width:100%;aspect-ratio:2/3;object-fit:cover}
.bar{padding:14px 16px 18px;font-size:21px}
.bar s{display:block;height:9px;margin-top:10px;border-radius:5px;background:linear-gradient(90deg,#3f8cff,#7fd0ff)}
.flow u{position:absolute;border-radius:12px;box-shadow:0 0 0 4px ${poster.accent},0 0 46px 6px ${poster.accent}99}
.cut{background-repeat:no-repeat}
.shot{width:412px;height:636px;border-radius:14px;background-size:${2400 * 0.573}px;background-position:${-1274 * 0.573}px ${-66 * 0.573}px;box-shadow:0 22px 50px rgba(0,0,0,.5),0 0 0 1px rgba(255,255,255,.1)}
.sheet{position:relative;box-shadow:0 24px 56px rgba(0,0,0,.5)}
.sheet.foil{background:#1b2531;box-shadow:0 0 0 2px rgba(255,255,255,.12),0 24px 56px rgba(0,0,0,.5)}
.sheet i{position:absolute;inset:9px;outline:2px dashed rgba(255,255,255,.75)}
.screen{width:1728px;height:800px;border-radius:18px;background-size:cover;background-position:50% 0;box-shadow:0 0 0 2px rgba(255,255,255,.14),0 30px 70px rgba(0,0,0,.55)}
.stage{overflow:hidden;border-radius:18px;background:linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.02));box-shadow:0 0 0 2px rgba(255,255,255,.12),0 26px 60px rgba(0,0,0,.45)}
.zoo{display:flex;align-items:center;margin-top:28px}
.zoo i{width:180px;height:140px;margin-left:-10px;background:50% 100%/250px auto no-repeat;image-rendering:pixelated}
.zoo div{margin-left:auto;text-align:right;white-space:nowrap}
.zoo b{display:block;font-size:30px}.zoo span{display:block;margin-top:10px;font-size:23px;color:#a9b8cc}
.tiles{display:grid;grid-template-columns:repeat(3,560px);gap:26px 24px}
.tiles b{display:block;margin-top:16px;font-size:28px}
.tile{height:300px;border-radius:18px;background-repeat:no-repeat;background-size:${460 * 2.3}px auto;background-color:rgba(255,255,255,.045);box-shadow:0 0 0 2px rgba(255,255,255,.12),0 20px 44px rgba(0,0,0,.4)}
.hours{position:relative}.hours[data-on] u{position:absolute;left:65%;top:81.5%;width:27%;height:13%;border-radius:14px;box-shadow:0 0 0 4px ${poster.accent},0 0 40px 4px ${poster.accent}88}
</style><header><i></i><b>${lang === 'zh' ? '成就收藏册' : 'Achievement Collection'}</b>${community ? `<em>${VERSION}</em>` : ''}<span>${poster.tag}</span>${community ? `<u>${String(page).padStart(2, '0')} / ${String(total).padStart(2, '0')}</u>` : ''}</header>
<h1>${t[0]}<span>${t[1]}</span></h1><p>${t[2]}</p><main>${poster.body(t)}</main></html>`;
}

const out = target ?? path.join(HERE, '..', '..', 'docs', 'images');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
    const list = POSTERS.filter((p) => (!p.only || p.only === mode) && (mode !== 'community' || p.post === VERSION));
    const jobs = list.flatMap((poster, i) => (mode === 'community' ? ['zh'] : ['zh', 'en']).map((lang) => [poster, lang, i + 1]));
    await Promise.all(jobs.map(async ([poster, lang, n]) => {
        const stem = mode === 'community' ? `${String(n).padStart(2, '0')}-${poster.id}` : `show-${poster.id}${lang === 'en' ? '.en' : ''}`;
        const source = path.join(ASSETS, `${stem}.html`);
        writeFileSync(source, html(poster, lang, n, list.length));
        const page = await browser.newPage({ viewport: { width: 1920, height: 1280 } });
        await page.goto(pathToFileURL(source).href, { waitUntil: 'networkidle' });
        const wide = await page.evaluate(() => [...document.querySelectorAll('h1,p,main>*')].map((n) => Math.round(n.getBoundingClientRect().left + n.scrollWidth)).filter((right) => right > 1830));
        if (wide.length) console.warn(`[超宽] ${stem}`, wide);
        const png = path.join(mode === 'community' ? out : ASSETS, `${stem}.png`);
        await page.screenshot({ path: png });
        await page.close();
        rmSync(source);
        if (mode !== 'community') {
            execFileSync(process.env.AC_FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y', '-i', png, '-vf', 'scale=1600:-2:flags=lanczos', '-c:v', 'libwebp', '-quality', '88', path.join(out, `${stem}.webp`)]);
            rmSync(png);
        }
        console.log(stem);
    }));
} finally {
    await browser.close();
}
