/**
 * 成就收藏册 · 底部栏像素桌宠（MIT License）
 *
 * 100% 原创像素美术、粒子画布、多阶段剧情动画与弹性物理引擎，零外部依赖，跨窗口安全：
 *   · 角色：小橙蟹（crab）、小紫猫（cat）、小白龙（dragon），PX = 3 整格渲染；
 *   · 独立像素粒子层（fxCanvas）：飘升爱心、金色反光、彩屑、像素泡泡、漂浮音符、暖火余烬与打盹 ZzZ；
 *   · 多阶段动画：蝴蝶停留、6 段种花开花、拉面/蓝鱼/蛋糕进食、热饮袅袅、拆信阅读、激光点扑击、
 *     奖杯欢呼、手柄打游戏、吹像素泡泡、荧光棒应援（带光轨）、麦克风哼歌、暖火淡定、伸懒腰理毛；
 *   · 伙伴互动剧情：互相招手、贴贴摸头、跳马越顶（Leapfrog）、三宠举杯庆典；
 *   · 鼠标物理交互：左键 5 段递进戳一戳、长按抚摸、右键投喂、拖拽甩腿（另一只眼神实时追随）、
 *     抛落重力弹跳与弹性落地缓冲、以及轻轻叠叠乐。
 */

const PX = 3;
const CANVAS_W = 96;
const CANVAS_H = 84;
const OX = 8;
const OY = 17;
const TICK_MS = 95;
const DOZE_TICK_MS = 340;
const DOZE_AFTER_MS = 45000;
const DOZE_AFTER_NIGHT_MS = 30000;

/* ── 调色板 ─────────────────────────────────────────────────────────────── */

const SHARED_COLORS = {
    o: '#141413', // 瞳孔
    k: '#aba49c', // 柔和符灰
    w: '#fffef8', // 亮白高光
    W: '#e8fff2', // 冰白荧光芯
    c: '#f0e2c6', // 信纸米
    r: '#eb5360', // 红心/蜡封/感叹
    p: '#f7a1b5', // 腮红/糖霜
    y: '#f2c54b', // 鎏金
    Y: '#ffe48a', // 亮金高光
    B: '#5da6f0', // 蓝蝴蝶/碗沿/手柄蓝键
    b: '#cfe9ff', // 浅蓝泡泡/高光
    D: '#6c8aa8', // 瓷杯/餐盘
    d: '#4f6882', // 瓷器暗部
    n: '#8d5f3c', // 木色/饼底/泥土
    N: '#694326', // 深土/深木
    g: '#76e38f', // 嫩叶/绿荧光棒
    G: '#47a660', // 深叶绿
    t: 'rgba(118, 227, 143, 0.36)', // 绿荧光光轨
    m: '#ff78d4', // 粉荧光棒
    u: 'rgba(255, 120, 212, 0.36)', // 粉荧光光轨
    f: '#e86f30', // 暖火橙
    F: '#b53924', // 深火红
    l: '#6f6a64', // 支架/手柄灰
    Z: '#2c2b30', // 手柄深灰
    L: '#ff3b4f', // 激光红点
    z: 'rgba(255, 59, 79, 0.28)', // 激光淡红光束
    M: '#e2dcd2', // 鱼骨
    A: '#1164dc', // 蓝鱼背鳍
    C: '#17c8ff', // 亮蓝鱼鳞
    I: '#124393', // 深蓝鱼尾
    v: '#b8a8ff', // 浅紫泡泡
    e: 'rgba(210, 224, 240, 0.55)', // 热气轻烟
    h: '#80d8ff', // 水滴 / 透明睡泡蓝
    T: '#9fffe4', // 喷壶受光面
    J: '#29c5af', // 薄荷绿搪瓷
    K: '#117586', // 壶底和背光面
};

const PALETTES = {
    dragon: {
        ...SHARED_COLORS,
        '#': '#f2efff', q: '#ffffff', s: '#c2b6eb',
        v: '#9785c8',
    },
    crab: {
        ...SHARED_COLORS,
        '#': '#d97757',
        s: '#b95b3f',
        q: '#ec9679', // 顶部柔和受光边
    },
    cat: {
        ...SHARED_COLORS,
        '#': '#947fd6',
        s: '#715bb4',
        q: '#b4a2ea', // 顶部/耳尖柔和受光
    },
};

/* ── 像素图层工具 ───────────────────────────────────────────────────────── */

const L = (ox, oy, rows, extra = null) =>
    extra ? { ox, oy, rows, ...extra } : { ox, oy, rows };

function drawLayers(ctx, layers, palette, { mirror = false, tyPx = 0 } = {}) {
    const anchorX = (OX + 8) * PX;

    const paint = (list, flip) => {
        ctx.save();
        if (flip) {
            ctx.translate(anchorX, 0);
            ctx.scale(-1, 1);
            ctx.translate(-anchorX, 0);
        }
        let lastColor = '';
        for (const layer of list) {
            if (!layer || !layer.rows) continue;
            for (let ry = 0; ry < layer.rows.length; ry += 1) {
                const row = layer.rows[ry];
                const py = (OY + layer.oy + ry) * PX;
                for (let rx = 0; rx < row.length; rx += 1) {
                    const ch = row[rx];
                    if (ch === '.' || ch === ' ') continue;
                    const color = palette[ch];
                    if (!color) continue;
                    let run = 1;
                    while (rx + run < row.length && row[rx + run] === ch) run += 1;
                    if (color !== lastColor) {
                        ctx.fillStyle = color;
                        lastColor = color;
                    }
                    ctx.fillRect((OX + layer.ox + rx) * PX, py, run * PX, PX);
                    rx += run - 1;
                }
            }
        }
        ctx.restore();
    };

    const grounded = [];
    const backProps = [];
    const elastic = [];
    const frontGrounded = [];
    const symbols = [];
    for (const item of layers) {
        if (!item) continue;
        if (item.back) backProps.push(item);
        else if (item.frontGrounded) frontGrounded.push(item);
        else if (item.grounded) grounded.push(item);
        else if (item.sym) symbols.push(item);
        else elastic.push(item);
    }

    if (backProps.length) paint(backProps, mirror);
    if (grounded.length) paint(grounded, mirror);

    ctx.save();
    ctx.translate(0, Math.round(tyPx / PX) * PX);
    paint(elastic, mirror);
    ctx.restore();

    if (frontGrounded.length) paint(frontGrounded, mirror);

    if (symbols.length) {
        ctx.save();
        ctx.translate(0, Math.round(tyPx / PX) * PX);
        const placed = mirror
            ? symbols.map((s) => {
                  const w = Math.max(1, ...s.rows.map((r) => r.length));
                  return { ...s, ox: 16 - (s.ox + w) };
              })
            : symbols;
        paint(placed, false);
        ctx.restore();
    }
}

/* ── 角色像素骨架（带微妙受光高光与暗面层次） ──────────────────────────── */

const BODY = {
    crabStand: L(2, 0, [
        'q##########q',
        '############',
        '############',
        '############',
        '############',
        '############',
        '############',
        's##########s',
    ]),
    crabSquash: L(1, 2, [
        '.qqqqqqqqqqqq.',
        '##############',
        '##############',
        '##############',
        '##############',
        's############s',
    ]),
    crabTall: L(2, -1, [
        'q##########q',
        '############',
        '############',
        '############',
        '############',
        '############',
        '############',
        '############',
        's##########s',
    ]),
    crabTurnL: L(2, 0, ['q##########s', ...Array(6).fill('###########s'), 's##########s']),
    crabTurnR: L(2, 0, ['s##########q', ...Array(6).fill('s###########'), 's##########s']),
    crabLeanL: L(1, 0, ['q##########q.', '############.', '############.', '############.', '.############', '.############', '.############', '.s##########s']),
    crabLeanR: L(2, 0, ['.q##########q', '.############', '.############', '.############', '############.', '############.', '############.', 's##########s.']),

    catStand: L(2, 1, [
        'q##########q',
        '############',
        '############',
        '############',
        '############',
        '############',
        's##########s',
    ]),
    catSquash: L(1, 2, [
        '.qqqqqqqqqqqq.',
        '##############',
        '##############',
        '##############',
        '##############',
        's############s',
    ]),
    catTall: L(2, 0, [
        'q##########q',
        '############',
        '############',
        '############',
        '############',
        '############',
        '############',
        's##########s',
    ]),
    catLoaf: L(1, 4, [
        '.qqqqqqqqqqqq.',
        '##############',
        '##############',
        '##############',
        '##############',
        's############s',
    ]),
    catStretch: L(2, 0, [
        's##########q',
        '############',
        '############',
        '.###########',
        '.###########',
        '..##########',
        '############',
        's##########s',
    ]),
    catTurnL: L(2, 1, ['q##########s', ...Array(5).fill('###########s'), 's##########s']),
    catTurnR: L(2, 1, ['s##########q', ...Array(5).fill('s###########'), 's##########s']),
    catLeanL: L(1, 1, ['q##########q.', '############.', '############.', '############.', '.############', '.############', '.s##########s']),
    catLeanR: L(2, 1, ['.q##########q', '.############', '.############', '.############', '############.', '############.', 's##########s.']),
};

const EARS = {
    stand: L(2, -1, ['q..........q', '#q........q#']),
    tall: L(2, -2, ['q..........q', '#q........q#']),
    nod: L(2, 0, ['q..........q', '#q........q#']),
    squash: L(2, 1, ['q..........q', '#q........q#']),
    loaf: L(2, 2, ['q..........q', '#q........q#']),
    twitchL: L(2, -1, ['...........q', '#q........q#']),
    twitchR: L(2, -1, ['q...........', '#q........q#']),
    airplane: L(0, 0, ['q#............#q', '###..........###']),
};

const EYES_CRAB = {
    open: L(4, 2, ['o......o', 'o......o']),
    left: L(3, 2, ['o......o', 'o......o']),
    right: L(5, 2, ['o......o', 'o......o']),
    up: L(4, 1, ['o......o', 'o......o']),
    upL: L(3, 1, ['o......o', 'o......o']),
    upR: L(5, 1, ['o......o', 'o......o']),
    half: L(4, 3, ['o......o']),
    shut: L(3, 3, ['oo......oo']),
    happy: L(3, 2, ['.o......o.', 'o.o....o.o']),
    wide: L(3, 2, ['oo......oo', 'oo......oo']),
    squint: L(4, 2, ['o......o', '.o....o.', 'o......o']),
    blink: L(3, 3, ['ss......ss']),
};

const EYES_CAT = Object.fromEntries(
    Object.entries(EYES_CRAB).map(([k, v]) => [k, L(v.ox, v.oy + 1, v.rows)]),
);
EYES_CAT.loafShut = L(3, 6, ['oo......oo']);
EYES_CAT.loafHalf = L(4, 6, ['o......o']);

const BLUSH = {
    crab: L(3, 5, ['p........p']),
    cat: L(3, 6, ['p........p']),
};

const LEGS = {
    stand: L(3, 8, ['#.#....#.#', '#.#....#.#']),
    crouch: L(3, 8, ['#.#....#.#', '#.#....#.#']),
    tuck: L(4, 8, ['#.#..#.#', '#.#..#.#']),
    walkA: L(3, 8, ['#.#....#.#', '#......#..']),
    walkB: L(3, 8, ['#.#....#.#', '..#......#']),
    dangleA: L(3, 8, ['#.#....#.#', '#.#.......', '#.#.......']),
    dangleB: L(3, 8, ['#.#....#.#', '.......#.#', '.......#.#']),
    flailA: L(2, 8, ['#...#..#...#', '#..........#']),
    flailB: L(4, 8, ['#.#..#.#', '..#..#..']),
    flailC: L(2, 8, ['#..#....#..#', '...#....#...']),
};

const CLAWS = {
    stubL: L(0, 5, ['q#', '##']),
    stubR: L(14, 5, ['#q', '##']),
    frontL: L(0, 5, ['ss', 'ss']),
    frontR: L(14, 5, ['ss', 'ss']),
    upL: L(0, -1, ['q#', '##', '#.']),
    upR: L(14, -1, ['#q', '##', '.#']),
    lowR: L(14, 7, ['###', '###']),
    reachR: L(14, 4, ['###..', '#####']),
    waveR: L(14, 0, ['.#q', '.##', '#..']),
    openL: L(0, 4, ['##', '.#', '##']),
    openR: L(14, 4, ['##', '#.', '##']),
};

const PAWS = {
    cheer: L(0, 2, ['#..............#', '#..............#']),
    up: L(0, 0, ['q#............#q', '##............##']),
    upR: L(14, 0, ['#q', '##']),
    groom1: L(12, 4, ['ss', 'ss']),
    groom2: L(12, 3, ['ss', 'ss']),
};

const TAIL = {
    up: L(14, 3, ['.q', '.#', '.#', '##']),
    sway: L(14, 3, ['.#', '.#', 's#', '#.']),
    curl: L(14, 4, ['q#', '.#', 's#']),
    loaf: L(14, 6, ['.#', '.#', 's#']),
    puff: L(14, 2, ['.q', '##', '##', 's#', '#.']),
    // 持右手道具时尾巴自然摆向左侧，避免和杯子/信纸/手柄重叠
    leftUp: L(0, 3, ['q.', '#.', '#.', '##']),
    leftSway: L(0, 3, ['#.', '#.', '#s', '.#']),
    leftCurl: L(0, 4, ['#q', '#.', '#s']),
};

/* ── 精致多帧道具 ───────────────────────────────────────────────────────── */

// 右手边展示食物，停两拍，再把咬过的一侧送到嘴边。三个角色共用节拍。
const MEAL_TICKS = 30;
const MEAL_END = 23;
const FOOD = {
    donut: [
        ['..pppp..', '.pwpBpp.', 'pYp..npr', 'ppn..pwr', 'rpppmppn', '.nprpyn.', '..nnnn..'],
        ['....pp..', '....Bpp.', '.....npr', '.....pwr', '..ppmppn', '.nprpyn.', '..nnnn..'],
        ['........', '........', '......pr', '.....pwr', '....mppn', '....pyn.', '....nn..'],
    ],
    cake: [
        ['...gG..', '..rwr..', '..rrr..', '.wwwwww', 'wYwYwwY', 'prprprp', 'YYYYYyy', 'ccccccc'],
        ['...gG..', '..rwr..', '..rrr..', '...wwww', '...YwwY', '..prprp', '.YYYYyy', '.cccccc'],
        ['.......', '.......', '.......', '.....ww', '....wwY', '....prp', '...YYyy', '...cccc'],
    ],
    fish: [
        ['...AA.......', '..ACCCA...AC', '.ChwChCA.ACC', 'CwoChCCCACA.', 'hwwhACCh.ACC', '.bwwwwb...AC', '...bbA......'],
        ['....A.......', '....CCA...AC', '...MhCCA.ACC', 'MMMMhCCCACA.', '...MACCh.ACC', '....wwb...AC', '.....A......'],
        ['............', '..........AC', '...M.M...AC.', 'MMMMMMMMMA..', '...M.M...AC.', '..........AC', '............'],
    ],
    bowl: [
        ['.YygYwY.', 'wwwwwwww', '.BbbBbB.', '..DDDD..'],
        ['..yyYw..', 'wwwwwwww', '.BbbBbB.', '..DDDD..'],
        ['........', 'wbbbbbbw', '.BbbBbB.', '..DDDD..'],
    ],
    noodles: [
        ['.......nnn.', '....nnn....', '...Yy......'],
        ['.......nnn.', '....nnn....', '..YY.......', '..yY.......'],
        ['.......nnn.', '....nnn....', 'oYYY.......', '..yY.......'],
    ],
    steam: [
        ['.e..e', 'e....', '.e.e.'],
        ['e....', '.e.e.', '....e'],
    ],
    mug: ['wnnnnw..', 'wwwwwbDD', 'wrwrwb.D', 'wrrrwbDD', 'bbrbbD..', '.DDDD...'],
};

// 咬三口，每口之间会收手、眨眼。碎屑落在嘴边，避免道具挡住眼睛。
function mealProps(kind, c) {
    const done = c >= MEAL_END;
    const phase = Math.floor(c / 8);
    const beat = c % 8;
    const lift = [0, 0, 1, 2, 2, 1, 0, 0][beat];
    const bite = !done && (beat === 4 || beat === 5);
    const piece = phase + (beat >= 5 ? 1 : 0);
    if (kind === 'bowl') {
        const bowl = L(10, 6, FOOD.bowl[done ? 2 : Math.min(1, phase)]);
        const sticks = !done && L(8, lift ? 2 : 3, FOOD.noodles[lift]);
        const steam = !done && L(14, 0, FOOD.steam[Math.floor(c / 3) % 2]);
        return { prop1: bowl, prop2: sticks, backProp: steam, bite };
    }
    if (kind === 'fish') {
        // 鱼头先送到嘴边。第二口露出鱼骨，提着尾巴看一会儿再放下。
        const bone = c >= 13;
        const fish = !done && L(bone ? 12 : 12 - lift * 2, 3,
            FOOD.fish[bone ? 2 : c >= 5 ? 1 : 0]);
        const crumbs = c < 15 && beat >= 5 && beat < 7 && L(8, beat + 1, ['b..', '..C']);
        return { prop1: fish, prop2: crumbs, bite: bite && !bone };
    }
    const cake = kind === 'cake';
    const food = !done && piece < 3 && L(14 - 2 * lift - piece * 2, cake ? 2 : 3, FOOD[kind][piece]);
    const crumbs = !done && beat >= 5 && beat < 7 && L(8, beat, ['Y..', '..p']);
    return { prop1: food, prop2: crumbs, bite };
}

const PROPS = {
    envClosed: L(13, 4, ['ccccccccc','cwwwwwwwc','ccwwwwwcc','wwccrccww','cwwrrrwwc','ccccccccc']),
    envOpen: L(13, 1, ['....c....','...cwc...','..cwwwc..','.cwwwwwc.','ccccccccc','cwwwwwwwc','ccwwwwwcc','ccccccccc']),
    letter: L(13, 0, ['cccccccc','cwwwwwwc','cwDDDDwc','cwwwwwwc','cwDDDwwc','cwwpwpwc','cwwrrrwc','cwwwrwwc','cccccccc']),

    // 6 阶段种花（松土 → 种子 → 浇水嫩芽 → 展叶 → 花苞 → 鎏金珊瑚盛开）+ 迷你水壶
    soil: L(16, 8, ['.nnn.', 'nNNNn'], { grounded: true }),
    seed: L(16, 8, ['.nyn.', 'nNNNn'], { grounded: true }),
    sprout1: L(16, 6, ['g..g','.GG.','..G.', 'nNNn'], { grounded: true }),
    sprout2: L(15, 4, ['...g..','gg.G.g','.G.GG.','..GG..','...G..','.nNNn.'], { grounded: true }),
    bud: L(15, 2, ['...p..','..prp.','..GgG.','...G..','gg.G.g','.GGGG.','...G..','.nNNn.'], { grounded: true }),
    bloom1: L(15, -1, ['..ppp..','.prprp.','ppYwYpp','pryyypr','.ppppp.','...G...','gg.G.gg','.GGGGG.','...G...','...G...','.nnNNn.'], { grounded: true }),
    bloom2: L(15, -1, ['..ppp..','ppwpwpp','prYYYrp','.pywyp.','..prp..','...G...','...G.gg','gg.GG..','..GG...','...G...','.nnNNn.'], { grounded: true }),
    // 提起、倾倒。镂空提手和侧把、金色花洒，壶底搭在举起的手上。
    waterCan: L(10, -9, [
        '....TTTT.....',
        '...T....J....',
        '...J....J...Y',
        '..TYYYYYYJ.Yy',
        '.TJTJJJJJKTy.',
        'T.JTJJJJKTJ..',
        'J.JJJJJJJJ...',
        '.JKJJJJJK....',
        '...KKKKK.....',
    ]),
    pouringCan: L(10, -9, [
        '.....TTT......',
        '....T...TJ....',
        '...J.....J....',
        '..TYYY...J....',
        '.TJTJJYYy...Y.',
        'T.JTJJJJKTTYYy',
        'J.JJJJJJJJK...',
        '.JKKJJJKK.....',
        '....KKKK......',
    ]),
    drops: [
        L(18, -3, ['....w', '....h', '.....', '..h..', '..b..', '.....', '.C...', 'b..h.', 'h....']),
        L(18, -3, ['...h.', '....b', '....C', '.....', '...w.', '...h.', '.....', '..b..', 'h....', 'C....']),
        L(18, -3, ['....b', '.....', '...h.', '...C.', '.....', '..b..', '....h', '..C..', '.w...', '.h...']),
    ],

    // 奖杯双耳留空，反光从杯沿扫过。
    trophy1: L(13, -6, ['..YYYYYY..','yyYwYYyyyy','y.ywYYyy.y','.yyyyyyyy.','...fyyf...','....yy....','...yYYy...','..nnnnnn..','..NYYYYN..']),
    trophy2: L(13, -6, ['..YYwwwY..','yyyYYwwYyy','y.yyYYwY.y','.yyyyyyyy.','...fyyf...','....yy....','...yYYy...','..nnnnnn..','..NYYYYN..']),

    // 迷你双色游戏手柄（小摇杆、彩键和握把轮廓）
    pad1: L(3, 5, ['.DDDDDDDD.', 'DZZwBZZrZD', 'DZZBBZyZgD', 'DZZlZZZBZD', 'DD......DD']),
    pad2: L(3, 5, ['.DDDDDDDD.', 'DwBZZZZrZD', 'DBBZZZyZwD', 'DZlZZZZBZD', 'DD......DD']),

    // 4 帧带残影光轨的荧光棒（下移 2 格与举起的爪/钳无缝衔接）
    stickUpL: L(-1, -6, ['WW', 'gg', 'gg', 'gg', 'gg', 'gg']),
    stickLT_L: L(-5, -6, ['tt...', 'tW...', 'tgg..', '.tgg.', '..tgg', '...gg']),
    stickRT_L: L(-1, -6, ['...tt', '...Wt', '..ggt', '.ggt.', 'ggt..', 'gg...']),
    stickUpR: L(15, -6, ['WW', 'mm', 'mm', 'mm', 'mm', 'mm']),
    stickRT_R: L(15, -6, ['...uu', '...Wu', '..mmu', '.mmu.', 'mmu..', 'mm...']),
    stickLT_R: L(11, -6, ['uu...', 'uW...', 'umm..', '.umm.', '..umm', '...mm']),

    // 升降立麦（站在角色右侧前方，带高光银色麦头、斜支杆与声波）
    micLow: L(14, 8, ['.ll.', 'llll'], { frontGrounded: true }),
    micMid: L(14, 5, ['.lw.', 'lwwl', '.ll.', '..l.', 'llll'], { frontGrounded: true }),
    micFull: L(14, 2, ['.lw.', 'lwwl', '.ll.', '..l.', '..l.', '..l.', '..l.', 'llll'], { frontGrounded: true }),
    wave1: L(11, 2, ['.b', 'b.', '.b']),
    wave2: L(10, 1, ['..b', '.b.', 'b..', '.b.', '..b']),

    // 睡眠透明呼吸小泡泡
    snot1: L(11, 4, ['hb', 'bb']),
    snot2: L(11, 3, ['.hh.', 'hwwb', 'h.bb', '.bb.']),

    // 在角色旁边留出火堆的轮廓，火芯与木柴分层。
    fire0: L(-8, 0, ['...f....','..Ff..f.','..Fff.f.','.ffYfFf.','.fYYyfF.','FfYwYYF.','FfYwYfF.','.FfffF..','nNnnnNn.','NNnNnNN.'], { back: true }),
    fire1: L(-8, -1, ['....f...','....fF..','..f.Ff..','.ffFff..','.ffYfFf.','FfYYyff.','FfYwYyF.','FfYwYfF.','.FfffF..','nNnnnNn.','NNnNnNN.'], { back: true }),
    fire2: L(-8, 1, ['..f..f..','..FffFf.','.FfYfff.','.fYYyFf.','FfYwYYF.','FfYwYfF.','.FfffF..','nNnnnNn.','NNnNnNN.'], { back: true }),
};

// 每两拍经过一个路点，最后停在额头再起飞。
const BUTTERFLY_PATH = [
    [17, 0], [18, -2], [16, -5], [13, -7], [9, -9], [5, -8], [1, -7],
    [-4, -5], [-5, -3], [-3, -6], [1, -8], [4, -6], [5, -4], [5, -4],
    [5, -4], [9, -7], [14, -5],
];
const BUTTERFLY = [
    ['B...B','hB.Bh','bhYhb','.B.B.'],
    ['.B.B.','.hYh.','.bYb.','..k..'],
    ['.....','hB.Bh','BbYbB','..k..'],
];

const SYM = (ox, oy, rows) => ({ ox, oy, rows, sym: true });
const SYMS = {
    heart: SYM(5, -9, ['.p.p.', 'prrrp', '.rrr.', '..r..']),
    crown: SYM(4, -10, ['...Y...', 'Y..y..Y', 'yyYYYyy', 'yYyryYy', '.yyyyy.']),
    note: SYM(5, -8, ['..kk.', '..k.k', '..k..', 'kkk..', 'kk...']),
    q: SYM(5, -9, ['.kkk.', 'k...k', '...k.', '..k..', '.....', '..k..']),
    bang: SYM(6, -8, ['.r.', '.r.', '.r.', '...', '.r.']),
    surprise: SYM(4, -10, ['...YY...', 'Y..yy..Y', '.Y.yy.Y.', '........', '...YY...']),
    huff: SYM(14, -6, ['..www.', '.wwwwb', '..bbb.', '.w....', 'b.....']),
    tilde: SYM(5, -7, ['.k...', 'k.k.k', '...k.']),
};

/* ── 姿态拼装 ───────────────────────────────────────────────────────────── */

// 白龙与橙蟹共用方块身体、眼睛和四只脚。龙角跟着额头起伏，短翼和尾巴独立摆动。
const DRAGON = {
    horns: L(2, -3, ['q..........q', 'ss........ss', '.s........s.']),
    tail: [
        L(-2, 6, ['q....', '##..#', '.###s']),
        L(-2, 7, ['q...#', '####s']),
    ],
    wings: [
        ['..ss', '.ssv', 'sv.v'],
        ['sss.', '.svs', '.v.v'],
        ['ss..', '.ss.', '.svs', '.v.v'],
    ].map((rows, i) => L(-1, 3 - i * 2, rows.map(row => row + '..........' + [...row].reverse().join('')))),
};

function buildLayers(actor, pose, tick, opts = {}) {
    const isCat = actor.kind === 'cat';
    const eyesSet = isCat ? EYES_CAT : EYES_CRAB;
    const isDragon = actor.kind === 'dragon';
    const lt = Math.max(0, tick - actor.clipStartTick);
    const f2 = Math.floor(lt / 2) % 2 === 0;
    const f3 = Math.floor(lt / 3) % 2 === 0;
    const p4 = Math.floor(lt / 2) % 4;

    let body = isCat ? BODY.catStand : BODY.crabStand;
    let ears = isCat ? EARS.stand : null;
    let eyes = eyesSet.open;
    let legs = LEGS.stand;
    let clawL = isCat ? null : CLAWS.stubL;
    let clawR = isCat ? null : CLAWS.stubR;
    let paws = null;
    let tail = isCat ? TAIL.up : null;
    let blush = null;
    let backProp = null;
    let prop1 = null;
    let prop2 = null;
    let extraSym = null;
    let sinkPx = 0;
    let shift = 0;
    let detail = null;

    if (pose === 'idle') {
        const bAge = tick - actor.blinkTick;
        const blinking = (bAge >= 0 && bAge < 2) || (actor.blinkDouble && bAge >= 4 && bAge < 6);
        if (blinking) {
            eyes = eyesSet.blink;
        } else if (opts.lookTarget) {
            eyes = eyesSet[opts.lookTarget] || eyesSet.open;
        } else if (actor.glanceDir < 0) {
            eyes = eyesSet.left;
        } else if (actor.glanceDir > 0) {
            eyes = eyesSet.right;
        }
        if (isCat) {
            if (tick - actor.twitchTick >= 0 && tick - actor.twitchTick < 2) {
                ears = actor.twitchSide === 'L' ? EARS.twitchL : EARS.twitchR;
            }
            const tCycle = Math.floor(tick / 5) % 4;
            tail = tCycle === 1 ? TAIL.sway : tCycle === 3 ? TAIL.curl : TAIL.up;
        }
        if (!isCat && !isDragon && tick % 42 < 6) {
            if (tick % 42 < 3) clawL = CLAWS.openL;
            else clawR = CLAWS.openR;
        }
        if (tick - actor.breathTick >= 0 && tick - actor.breathTick < 3) {
            body = isCat ? BODY.catTall : BODY.crabTall;
            if (isCat) ears = EARS.tall;
            eyes = L(eyes.ox, eyes.oy - 1, eyes.rows);
        }
    } else if (pose === 'walk') {
        legs = [LEGS.walkA, LEGS.stand, LEGS.walkB, LEGS.tuck][p4];
        if (p4 % 2) sinkPx = -PX;
        eyes = eyesSet.right;
        if (isCat) {
            tail = [TAIL.leftCurl, TAIL.leftUp, TAIL.leftSway, TAIL.leftUp][p4];
            ears = p4 === 2 ? EARS.twitchR : EARS.stand;
        } else {
            body = BODY.crabTurnR;
            clawL = p4 === 0 ? CLAWS.openL : CLAWS.stubL;
            clawR = p4 === 2 ? CLAWS.openR : CLAWS.stubR;
        }
    } else if (pose === 'sleep') {
        const bubbleBig = Math.floor(tick / 3) % 2 === 1;
        if (isCat) {
            body = BODY.catLoaf;
            ears = EARS.loaf;
            eyes = EYES_CAT.loafShut;
            legs = null;
            tail = TAIL.loaf;
            prop1 = bubbleBig ? L(11, 5, ['.hh.', 'hwwb', 'h.bb', '.bb.']) : L(11, 6, ['hb', 'bb']);
        } else {
            body = BODY.crabSquash;
            eyes = EYES_CRAB.shut;
            legs = LEGS.tuck;
            sinkPx = PX;
            prop1 = bubbleBig ? PROPS.snot2 : PROPS.snot1;
        }
        if (bubbleBig) sinkPx -= PX;
        if (tick % 12 === 11) prop1 = L(12, 3, ['.b.b', '....', 'b..b']);
        if (isCat && tick % 12 === 0) ears = EARS.nod;
    } else if (pose === 'dangle') {
        body = isCat ? BODY.catStand : f2 ? BODY.crabTurnL : BODY.crabTurnR;
        // 保留原有小眼睛，向上看拎起自己的手，偶尔眨眼。
        const glance = lt % 24;
        eyes = glance === 11 ? eyesSet.shut : glance < 6 ? eyesSet.upL : glance > 15 ? eyesSet.upR : eyesSet.up;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        legs = [LEGS.dangleA, LEGS.flailA, LEGS.dangleB, LEGS.flailB][p4];
        if (isCat) {
            ears = f3 ? EARS.stand : EARS.twitchL;
            tail = f2 ? TAIL.sway : TAIL.curl;
        } else {
            clawL = CLAWS.upL;
            clawR = CLAWS.upR;
        }
    } else if (pose === 'squash') {
        body = isCat ? BODY.catSquash : BODY.crabSquash;
        legs = LEGS.crouch;
        eyes = eyesSet.half;
        if (isCat) ears = EARS.squash;
    } else if (pose === 'tall') {
        body = isCat ? BODY.catTall : BODY.crabTall;
        ears = isCat ? EARS.tall : null;
        eyes = eyesSet.up;
        if (isCat) tail = TAIL.puff;
    } else if (pose === 'happy' || pose === 'pet') {
        eyes = eyesSet.happy;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        if (f2) {
            body = isCat ? BODY.catSquash : BODY.crabSquash;
            legs = LEGS.crouch;
        }
        if (isCat) {
            ears = f2 ? EARS.squash : EARS.stand;
            paws = PAWS.cheer;
            tail = f2 ? TAIL.puff : TAIL.up;
        } else {
            clawL = CLAWS.upL;
            clawR = CLAWS.upR;
        }
        if (pose === 'pet') {
            eyes = p4 === 1 ? eyesSet.happy : eyesSet.shut;
            shift = [0, 1, 0, -1][p4];
            if (isCat) paws = f2 ? PAWS.groom1 : PAWS.upR;
            else clawL = f2 ? CLAWS.stubL : CLAWS.openL;
        } else if (!f2 && !actor.stackedOn) sinkPx = -PX;
    } else if (pose === 'jiggle') {
        body = isCat ? (f2 ? BODY.catLeanL : BODY.catLeanR) : f2 ? BODY.crabLeanL : BODY.crabLeanR;
        eyes = eyesSet.happy;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        legs = [LEGS.flailA, LEGS.flailB, LEGS.flailC][tick % 3];
        if (isCat) tail = TAIL.puff;
        else {
            clawL = CLAWS.upL;
            clawR = CLAWS.upR;
        }
    } else if (pose === 'tilt') {
        body = isCat ? BODY.catTurnL : BODY.crabTurnL;
        eyes = eyesSet.half;
        if (isCat) {
            ears = EARS.nod;
            tail = TAIL.curl;
        }
    } else if (pose === 'wow') {
        // 跳马与碰撞：先眯眼一缩，再仰头看，最后松一口气。
        const flinch = lt < 2;
        const relieved = lt >= 7;
        eyes = flinch ? eyesSet.squint : relieved ? eyesSet.happy : eyesSet.up;
        blush = L(3, (isCat ? 6 : 5) + (flinch ? 1 : 0), ['pp......pp']);
        if (!flinch && !relieved) detail = L(7, isCat ? 5 : 4, ['rr', 'pp']);
        if (isCat) {
            body = flinch ? BODY.catSquash : relieved ? BODY.catStand : BODY.catTall;
            ears = flinch ? EARS.squash : relieved ? EARS.stand : EARS.tall;
            paws = flinch ? PAWS.cheer : relieved ? null : PAWS.up;
            tail = relieved ? TAIL.sway : TAIL.puff;
        } else if (!relieved) {
            body = flinch ? BODY.crabSquash : BODY.crabTall;
            clawL = flinch ? CLAWS.openL : CLAWS.upL;
            clawR = flinch ? CLAWS.openR : CLAWS.upR;
        }
    } else if (pose === 'startled') {
        // 第四戳：一缩、捧脸，落地再偷偷睁眼。跳马和碰撞沿用 wow。
        const flinch = lt < 4;
        const peeking = lt >= 4 && lt < 8;
        eyes = flinch ? eyesSet.squint : peeking ? L(4, isCat ? 3 : 2, ['o.......', 'o.....oo']) : eyesSet.happy;
        blush = L(3, isCat ? 6 : 5, ['pp......pp']);
        if (lt < 7) extraSym = SYMS.surprise;
        if (flinch) legs = LEGS.tuck;
        if (isCat) {
            ears = flinch ? EARS.airplane : EARS.stand;
            tail = flinch ? TAIL.puff : TAIL.sway;
        }
        if (lt < 8) paws = L(2, isCat ? 7 : 6, ['qq........qq', 'ss........ss']);
    } else if (pose === 'sulk') {
        // 第五戳：鼓脸哼一声，红着脸往旁边瞄，最后慢慢消气。
        const puff = lt < 9;
        const peek = lt >= 9 && lt < 15;
        body = puff ? (isCat ? BODY.catSquash : BODY.crabSquash) : isCat ? BODY.catTurnL : BODY.crabTurnL;
        eyes = puff ? L(3, 2, ['o........o', '.oo....oo.']) : peek ? eyesSet.left : lt < 22 ? eyesSet.shut : eyesSet.happy;
        blush = puff ? L(2, 5, ['ppp......ppp', '.p........p.']) : L(3, isCat ? 6 : 5, ['pp......pp']);
        if (lt < 15) detail = L(7, 5, ['oo']);
        if (lt >= 3 && lt < 10) extraSym = { ...SYMS.huff, oy: -3 - Math.floor((lt - 3) / 2) };
        legs = LEGS.tuck;
        if (isCat) {
            ears = puff ? EARS.airplane : peek ? EARS.twitchR : EARS.stand;
            tail = f3 ? TAIL.curl : TAIL.sway;
        } else {
            clawL = CLAWS.frontL;
            clawR = CLAWS.frontR;
        }
    } else if (pose === 'stretch') {
        const c = lt % 18;
        const reach = c >= 3 && c < 13;
        eyes = c >= 15 ? eyesSet.happy : eyesSet.shut;
        if (reach) {
            body = isCat ? BODY.catStretch : BODY.crabTall;
            extraSym = SYMS.tilde;
            detail = L(7, 5, c < 10 ? ['oo', 'op'] : ['oo']);
            if (isCat) {
                ears = EARS.tall;
                tail = TAIL.leftUp;
                paws = L(13, 8, ['q###', 'ssss']);
            } else {
                clawL = CLAWS.upL;
                clawR = CLAWS.upR;
            }
        } else if (c < 15) {
            body = isCat ? BODY.catSquash : BODY.crabSquash;
            legs = LEGS.tuck;
        }
    } else if (pose === 'groom') {
        const wash = lt % 12;
        eyes = wash < 3 ? eyesSet.right : wash < 10 ? eyesSet.shut : eyesSet.happy;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        if (isCat) {
            ears = wash < 5 ? EARS.nod : EARS.stand;
            paws = wash < 5 ? L(9, 6, ['qq', 'ss']) : wash < 10 ? (f2 ? PAWS.groom1 : PAWS.groom2) : null;
            if (wash < 5) detail = L(7, 6, [f2 ? 'op' : 'o.']);
            tail = f3 ? TAIL.leftCurl : TAIL.leftSway;
        } else {
            clawR = [CLAWS.frontR, CLAWS.openR, CLAWS.waveR, CLAWS.upR][p4];
            if (isDragon && wash < 9) paws = L(12, f2 ? 5 : 4, ['qqs', 'ss.']);
        }
        if (wash >= 9) detail = L(15, -3, ['..w..Y', '.w..Y.', 'Y.....']);
    } else if (pose === 'snack' || pose === 'donut') {
        const c = lt % MEAL_TICKS;
        const kind = pose === 'donut' ? 'donut' : isCat ? 'fish' : actor.kind === 'dragon' ? 'cake' : 'bowl';
        const meal = mealProps(kind, c);
        const done = c >= MEAL_END;
        const chewing = !done && c % 8 >= 5;
        ({ prop1, prop2, backProp } = meal);
        eyes = done ? eyesSet.happy : meal.bite ? eyesSet.shut : chewing ? eyesSet.half : eyesSet.right;
        if ((meal.bite || c % 8 === 3) && !done && (kind !== 'fish' || c < 13)) eyes = L(3, 2, ['oo....oo']);
        if (chewing || done) blush = isCat ? BLUSH.cat : BLUSH.crab;
        if (isCat) {
            ears = meal.bite ? EARS.nod : EARS.stand;
            tail = f3 ? TAIL.leftUp : TAIL.leftSway;
        } else {
            clawR = done ? CLAWS.upR : CLAWS.frontR;
        }
        if (!done && kind !== 'bowl' && !meal.bite && prop1) {
            paws = L(kind === 'fish' ? prop1.ox - 1 : prop1.ox + 2 * Math.floor(c / 8) - 1, 7, ['q#', 's#']);
        }
        if (meal.bite && kind !== 'bowl') paws = L(7, 5, ['oo', '.p']);
        if (chewing) {
            body = isCat ? BODY.catTurnR : BODY.crabTurnR;
            if (!prop2) prop2 = L(7, 5, [c % 2 ? 'oo' : '.o']);
        }
        if (kind === 'fish' && c >= 13 && !done) {
            eyes = c < 18 ? eyesSet.right : eyesSet.happy;
            tail = TAIL.leftCurl;
        }
        if (done) {
            prop1 = null;
            if (isCat) paws = PAWS.groom1;
            if (c < MEAL_END + 3) sinkPx = -PX;
        }
    } else if (pose === 'coffee' || pose === 'campfire') {
        const c = lt % 20;
        if (pose === 'campfire') {
            backProp = [PROPS.fire0, PROPS.fire1, PROPS.fire2, PROPS.fire1][p4];
            if (isCat) tail = null;
        }
        const lift = [1, 2, 3, 3, 3, 3, 2, 1][c - 6] || 0;
        const sipping = lift === 3;
        eyes = sipping ? L(3, 2, ['oo.....oo']) : c >= 14 ? eyesSet.happy : lift ? eyesSet.up : eyesSet.right;
        if (c >= 9) blush = isCat ? BLUSH.cat : BLUSH.crab;
        prop1 = L(14 - 2 * lift, 4, FOOD.mug);
        prop2 = L(prop1.ox + 1, prop1.oy - 3, FOOD.steam[f3 ? 0 : 1]);
        if (isCat && !backProp) tail = TAIL.leftCurl;
        if (!isCat) clawR = CLAWS.frontR;
        paws = L(prop1.ox - 1, 7, ['q#', 'ss']);
        if (sipping) detail = L(7, 4, ['o']);
        if (c === 14 || c === 15) eyes = eyesSet.shut;
    } else if (pose === 'letter') {
        const c = lt % 28;
        body = isCat ? BODY.catTurnR : BODY.crabTurnR;
        eyes = c > 20 ? eyesSet.happy : c > 10 ? (f3 ? eyesSet.left : eyesSet.right) : eyesSet.open;
        prop1 = c < 6 ? PROPS.envClosed : c < 11 ? PROPS.envOpen : PROPS.letter;
        if (c >= 8 && c <= 10) detail = L(14, 13 - c, ['wwwwwww', 'wDDDDww', 'wwwwwcw']);
        if (c > 10) {
            prop1 = { ...prop1, ox: c > 20 ? 14 : 12, oy: c > 20 ? 1 : 0 };
            detail = L(prop1.ox - 1, 6, ['qq', 'ss']);
        }
        if (c > 20) blush = isCat ? BLUSH.cat : BLUSH.crab;
        if (isCat) {
            ears = EARS.nod;
            tail = TAIL.leftCurl;
        }
    } else if (pose === 'butterfly') {
        const c = lt % 34;
        const [x, y] = BUTTERFLY_PATH[Math.floor(c / 2)];
        const perched = c >= 24 && c < 30;
        prop1 = L(x, y, BUTTERFLY[[0, 1, 2, 1][perched ? p4 : c % 4]]);
        eyes = perched ? eyesSet.happy : x > 10 ? eyesSet.upR : x < 2 ? eyesSet.upL : eyesSet.up;
        if (perched) {
            blush = isCat ? BLUSH.cat : BLUSH.crab;
            detail = L(14, -6, SYMS.heart.rows);
            if (isCat) ears = EARS.nod;
        } else if (x > 12) {
            if (isCat) paws = PAWS.upR;
            else clawR = CLAWS.upR;
        } else if (x < 0 && !isCat) clawL = CLAWS.upL;
        if (isCat) tail = f3 ? TAIL.leftSway : TAIL.leftUp;
    } else if (pose === 'flower') {
        const c = lt % 32;
        const crouch = c < 7;
        const watering = c >= 6 && c < 18;
        body = crouch ? (isCat ? BODY.catSquash : BODY.crabSquash) : isCat ? BODY.catStand : BODY.crabStand;
        legs = crouch ? LEGS.crouch : LEGS.stand;
        if (!isCat && crouch) clawR = CLAWS.lowR;
        if (c < 4) prop1 = PROPS.soil;
        else if (c < 12) prop1 = PROPS.seed;
        else if (c < 17) prop1 = PROPS.sprout1;
        else if (c < 20) prop1 = PROPS.sprout2;
        else if (c < 23) prop1 = PROPS.bud;
        else prop1 = f2 ? PROPS.bloom1 : PROPS.bloom2;
        if (watering) {
            const pouring = c >= 9 && c < 16;
            prop2 = pouring ? PROPS.pouringCan : PROPS.waterCan;
            paws = L(13, 0, ['qq#', '#ss', '#..']);
            if (pouring) {
                const drops = PROPS.drops[(c - 9) % 3];
                detail = c < 12 ? drops : L(drops.ox, drops.oy, drops.rows.slice(0, 8));
            }
        } else if (crouch) {
            paws = L(13, f2 ? 6 : 7, ['qq#', 'ss.']);
        }
        eyes = c >= 23 ? eyesSet.happy : watering ? eyesSet.upR : crouch ? eyesSet.half : eyesSet.right;
        if (c >= 23) {
            blush = isCat ? BLUSH.cat : BLUSH.crab;
            extraSym = SYMS.heart;
        }
        if (isCat) {
            ears = crouch ? EARS.squash : EARS.stand;
            tail = TAIL.leftSway;
        }
    } else if (pose === 'laser') {
        const c = lt % 16;
        const pounce = c >= 9 && c < 13;
        const x = [14, 15, 16, 18, 20, 20, 19, 18, 18, 18, 18, 18, 18, 20, 21, 20][c];
        body = pounce ? (isCat ? BODY.catStretch : BODY.crabLeanR) : isCat ? BODY.catSquash : BODY.crabSquash;
        eyes = pounce ? eyesSet.wide : c > 5 && c < 9 ? eyesSet.half : eyesSet.right;
        legs = pounce ? LEGS.tuck : LEGS.crouch;
        prop1 = L(x - 1, 5, ['...z', '.pp.', 'pwLp', 'pLLp', '.pp.'], { grounded: true });
        if (pounce) {
            shift = [2, 4, 4, 3][c - 9];
            sinkPx = [-2, -3, -1, 0][c - 9] * PX;
            detail = L(13, 7, ['q###', 'sss.']);
        }
        if (isCat) {
            ears = EARS.airplane;
            tail = TAIL.leftUp;
        } else {
            clawL = CLAWS.openL;
            clawR = CLAWS.openR;
        }
    } else if (pose === 'nuzzle') {
        // 角色在自己的局部坐标里向右靠，渲染时再按这对伙伴的位置镜像。
        const rub = [0, 1, 2, 1, 0, 1, 2, 1][Math.floor(lt / 2) % 8];
        body = isCat ? BODY.catLeanR : BODY.crabLeanR;
        eyes = rub === 0 ? eyesSet.happy : eyesSet.shut;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        shift = rub > 0 ? 1 : 0;
        if (rub === 2) sinkPx = -PX;
        if (isCat) {
            ears = rub === 2 ? EARS.nod : EARS.stand;
            tail = f3 ? TAIL.leftUp : TAIL.leftSway;
        } else {
            clawR = null;
        }
    } else if (pose === 'watch') {
        eyes = f3 ? eyesSet.right : eyesSet.happy;
        if (isCat) tail = TAIL.leftSway;
        else clawR = CLAWS.openR;
    } else if (pose === 'polish') {
        // 奖杯摆在脚边，用蓝布来回擦拭，最后在杯沿闪光。
        const c = lt % 26;
        const wiping = c < 18;
        body = wiping ? (isCat ? BODY.catLeanR : BODY.crabLeanR) : body;
        eyes = wiping ? eyesSet.right : eyesSet.happy;
        if (isCat) tail = f3 ? TAIL.leftSway : TAIL.leftCurl;
        prop1 = L(13, 1, (wiping ? PROPS.trophy1 : PROPS.trophy2).rows);
        if (wiping) {
            const x = [12, 14, 16, 14][p4];
            const y = [4, 3, 2, 3][p4];
            prop2 = L(x, y, ['.bhhh', 'bhhBB', 'hBBB.', 'BB.B.']);
            detail = L(x - 1, y + 1, ['qq', 'ss']);
        } else {
            detail = L(17, -4, c < 22 ? ['..w..Y', '.w..Y.', 'Y.....'] : ['...Y.', '..w..', '.Y..Y']);
            blush = isCat ? BLUSH.cat : BLUSH.crab;
        }
    } else if (pose === 'trophy') {
        eyes = eyesSet.happy;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        const lift = lt < 5 ? [6, 4, 2, 0, -1][lt] : lt > 21 ? Math.min(6, (lt - 21) * 2) : 0;
        prop1 = { ...(f2 ? PROPS.trophy1 : PROPS.trophy2), oy: -6 + lift };
        detail = L(13, 1 + lift, ['qq#', 'ss.']);
        if (lift > 2) eyes = eyesSet.right;
        if (f3) {
            body = isCat ? BODY.catTall : BODY.crabTall;
            if (isCat) ears = EARS.tall;
        }
        if (isCat) {
            paws = PAWS.upR;
            tail = TAIL.leftUp;
        } else {
            clawR = CLAWS.upR;
        }
    } else if (pose === 'gaming') {
        const c = lt % 30;
        const win = c > 23;
        body = win ? (isCat ? BODY.catTall : BODY.crabTall) : f2 ? (isCat ? BODY.catLeanL : BODY.crabLeanL) : isCat ? BODY.catLeanR : BODY.crabLeanR;
        eyes = win ? eyesSet.happy : f2 ? eyesSet.left : eyesSet.right;
        if (!win) {
            prop1 = { ...(f2 ? PROPS.pad1 : PROPS.pad2), ox: f2 ? 2 : 4, oy: c % 4 ? 5 : 6 };
            detail = L(prop1.ox - 1, prop1.oy + 1, ['qq........qq', 's#........#s', 'ss........ss']);
            if (c >= 19) eyes = eyesSet.wide;
        } else if (c < 27) sinkPx = -2 * PX;
        if (win) {
            blush = isCat ? BLUSH.cat : BLUSH.crab;
            extraSym = SYMS.crown;
            if (isCat) paws = PAWS.up;
            else {
                clawL = CLAWS.upL;
                clawR = CLAWS.upR;
            }
        } else if (!isCat) {
            clawR = CLAWS.frontR;
        }
        if (isCat) tail = win ? TAIL.puff : TAIL.leftSway;
    } else if (pose === 'bubbles') {
        const puff = lt % 8 < 3;
        body = puff ? (isCat ? BODY.catSquash : BODY.crabSquash) : isCat ? BODY.catStand : BODY.crabStand;
        eyes = puff ? eyesSet.half : eyesSet.happy;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        if (isCat) tail = TAIL.leftSway;
        const c = lt % 8;
        if (c < 6) {
            detail = L(8, 6, ['o.hh', '..h.', '..G.']);
            if (c >= 3) prop1 = L(12, 5, c === 3 ? ['hb', 'bh'] : ['.hh.', 'hw.b', 'b..h', '.bb.']);
        }
    } else if (pose === 'cheerSticks') {
        const beat = p4;
        if (beat % 2) sinkPx = -PX;
        detail = L(-1, -1, ['gg..............mm', 'qq..............qq', 'ss..............ss']);
        body = beat % 2 === 0 ? (isCat ? BODY.catSquash : BODY.crabSquash) : isCat ? BODY.catStand : BODY.crabStand;
        legs = beat % 2 === 0 ? LEGS.crouch : LEGS.stand;
        eyes = eyesSet.happy;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        prop1 = [PROPS.stickLT_L, PROPS.stickUpL, PROPS.stickRT_L, PROPS.stickUpL][beat];
        prop2 = [PROPS.stickRT_R, PROPS.stickUpR, PROPS.stickLT_R, PROPS.stickUpR][beat];
        if (isCat) {
            paws = PAWS.up;
            tail = TAIL.puff;
        } else {
            clawL = CLAWS.upL;
            clawR = CLAWS.upR;
        }
    } else if (pose === 'micSing') {
        const c = lt % 32;
        body = isCat
            ? [BODY.catLeanR, BODY.catSquash, BODY.catLeanL, BODY.catStand][p4]
            : [BODY.crabLeanR, BODY.crabSquash, BODY.crabLeanL, BODY.crabStand][p4];
        eyes = f3 ? eyesSet.happy : eyesSet.open;
        prop1 = c < 3 ? PROPS.micLow : c < 6 ? PROPS.micMid : c > 29 ? PROPS.micMid : PROPS.micFull;
        if (c >= 6 && c <= 29) {
            prop2 = L(18, 1, (f2 ? PROPS.wave1 : PROPS.wave2).rows);
            detail = L(7, 5, f2 ? ['oo', 'op'] : ['oo']);
            if (c >= 24) eyes = eyesSet.shut;
        }
        if (isCat) {
            paws = PAWS.cheer;
            tail = TAIL.leftSway;
        } else {
            clawL = f3 ? CLAWS.upL : CLAWS.stubL;
            clawR = f3 ? CLAWS.stubR : CLAWS.upR;
        }
    } else if (pose === 'holder') {
        // 托住伙伴时保持头顶与上一层脚底相接，着陆的下压动作由短序列负责。
        body = isCat ? BODY.catTall : BODY.crabStand;
        eyes = eyesSet.happy;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        if (isCat) {
            ears = EARS.tall;
            tail = f3 ? TAIL.sway : TAIL.up;
            paws = f3 ? PAWS.up : PAWS.cheer;
        } else {
            clawL = f3 ? CLAWS.upL : CLAWS.stubL;
            clawR = f3 ? CLAWS.stubR : CLAWS.upR;
        }
        if (p4 === 3) eyes = eyesSet.shut;
    } else if (pose === 'wave') {
        eyes = p4 === 0 ? eyesSet.right : eyesSet.happy;
        blush = isCat ? BLUSH.cat : BLUSH.crab;
        if (p4 === 1) sinkPx = -PX;
        if (isCat) {
            ears = EARS.nod;
            paws = f2 ? PAWS.upR : PAWS.cheer;
            tail = TAIL.up;
        } else {
            clawR = f2 ? CLAWS.waveR : CLAWS.upR;
        }
    } else if (pose === 'spinHop') {
        body = isCat
            ? [BODY.catTurnR, BODY.catStand, BODY.catTurnL, BODY.catSquash][p4]
            : [BODY.crabTurnR, BODY.crabStand, BODY.crabTurnL, BODY.crabSquash][p4];
        eyes = p4 === 3 ? eyesSet.happy : eyesSet.open;
        legs = p4 === 3 ? LEGS.crouch : LEGS.tuck;
        if (isCat) tail = TAIL.puff;
    }

    // 身体下压（squash）时自动贴合猫耳与眼睛，绝不留缝
    const squashed = body === BODY.crabSquash || body === BODY.catSquash;
    if (squashed) {
        if (isCat && (ears === EARS.stand || ears === EARS.nod || ears === EARS.tall)) ears = EARS.squash;
        if (eyes && eyes !== EYES_CAT.loafShut && eyes !== EYES_CAT.loafHalf) {
            eyes = L(eyes.ox, eyes.oy + 1, eyes.rows);
        }
    }

    if (isDragon) {
        const flap = ['dangle', 'wave', 'startled', 'trophy', 'spinHop', 'stretch', 'happy', 'pet', 'jiggle', 'holder', 'walk', 'groom', 'nuzzle', 'laser', 'cheerSticks'].includes(pose);
        const frame = pose === 'sleep' ? 0 : [0, 1, 2, 1][flap ? p4 : Math.floor(tick / 9) % 4];
        const offset = body === BODY.crabLeanL ? -1 : body === BODY.crabLeanR ? 1 : 0;
        const horns = DRAGON.horns;
        ears = offset || body.oy ? L(horns.ox + offset, body.oy + horns.oy, horns.rows) : horns;
        tail = DRAGON.tail[pose === 'sleep' ? 1 : Math.floor(tick / 6) % 2];
        clawL = DRAGON.wings[frame];
        // 靠着伙伴的一侧收起翅膀，留出脸颊和眼睛。
        if (pose === 'nuzzle') clawL = L(clawL.ox, clawL.oy, clawL.rows.map(row => row.slice(0, 4)));
        if (pose === 'sleep') clawL = L(-1, 5, DRAGON.wings[0].rows);
        clawR = null;
    }

    const layers = [backProp, legs, tail, body, ears, eyes, blush, clawL, clawR, paws, prop1, prop2, detail];
    if (shift) {
        for (let i = 0; i < layers.length; i++) {
            const layer = layers[i];
            if (layer && !layer.grounded) layers[i] = { ...layer, ox: layer.ox + shift };
        }
    }
    const symLayer = opts.sym && SYMS[opts.sym] ? SYMS[opts.sym] : extraSym;

    if (symLayer) layers.push(symLayer);
    return { sinkPx, layers };
}

/* ── 像素粒子特效绘制器（爱心 / 金色反光 / 彩屑 / 泡泡 / 音符 / 余烬 / ZzZ） ── */

const PARTICLE_SPRITES = {
    heart: { color: '#f25c6b', rows: ['.x.x.', 'xxxxx', '.xxx.', '..x..'] },
    pinkHeart: { color: '#ff90b3', rows: ['.x.x.', 'xxxxx', '.xxx.', '..x..'] },
    glints: { color: '#fff3b0', rows: ['..x..x', '.x..x.', 'x.....'] },
    note: { color: '#b8c8e2', rows: ['.xx', '.x.', 'xx.'] },
    zSmall: { color: '#9fb0c8', rows: ['xxx', '.x.', 'xxx'] },
    zBig: { color: '#b9cae2', rows: ['xxxx', '..x.', '.x..', 'xxxx'] },
    bubble: { color: '#9ee8ff', hi: '#ffffff', rows: ['.xx.', 'xwx.', 'x..x', '.xx.'] },
    bubbleLav: { color: '#cbb8ff', hi: '#ffffff', rows: ['.xx.', 'xwx.', 'x..x', '.xx.'] },
    ember: { color: '#ff9642', rows: ['x'] },
};

/**
 * 像素画布的放大倍数。屏幕缩放是 125% / 150% 时，一格不是整数个像素，格子之间会露出细缝；
 * 画布按最接近的整数格子画，再由浏览器缩到位（image-rendering: pixelated）。
 */
const inkScale = (dpr) => Math.max(PX, Math.round(PX * Math.min(dpr || 1, 2))) / PX;

/* ── 主舞台挂载 ─────────────────────────────────────────────────────────── */

export function mountDualMascotStage(hostEl, options = {}) {
    if (!hostEl) return null;
    const doc = hostEl.ownerDocument;
    const win = doc?.defaultView || (typeof window !== 'undefined' ? window : null);
    if (!doc || !win) return null;

    let disposed = false;
    let parked = false;
    let blurred = false;
    let userPaused = false;
    let dozing = false;
    let vramReclaimed = false;
    let tickIdx = 0;
    let tickTimer = null;
    let theaterTimer = null;
    let demoLoopTimer = null;
    let currentInterval = 0;
    let lastActivityAt = performance.now();
    let theaterCursor = 0;
    let duetUntil = 0;
    let nuzzleCursor = 0;
    let popoverRightWidth = Number(options.popoverRightWidth || 0);
    let reducedMotion = Boolean(options.reducedMotion);
    const alignMode = options.align === 'center' ? 'center' : 'right';
    const autoTheater = options.autoTheater !== false;
    const alwaysAnimate = Boolean(options.alwaysAnimate);
    const minStageW = Number(options.minStageWidth || 170);
    const pendingTimers = new Set();
    const cleanups = [];
    const dragCancelHooks = [];

    const readDpr = () => Math.min(win.devicePixelRatio || 1, 2);
    let dpr = readDpr();

    const rand = (a, b) => a + Math.random() * (b - a);
    const ticksIn = (minMs, maxMs) => Math.max(1, Math.round(rand(minMs, maxMs) / TICK_MS));
    const isLateNight = () => {
        const h = new Date().getHours();
        return h >= 23 || h < 5;
    };
    const isHidden = () => Boolean(doc.hidden);
    const isDetached = () => hostEl.isConnected === false;
    const shouldSleepVram = () => disposed || parked || isHidden() || isDetached();

    const later = (ms, fn) => {
        const id = setTimeout(() => {
            pendingTimers.delete(id);
            if (!disposed) fn();
        }, ms);
        pendingTimers.add(id);
        return id;
    };

    try {
        const mq = win.matchMedia?.('(prefers-reduced-motion: reduce)');
        if (mq && options.reducedMotion === undefined) reducedMotion = Boolean(mq.matches);
        const onMq = (e) => {
            reducedMotion = Boolean(e?.matches);
            syncTimer();
        };
        mq?.addEventListener?.('change', onMq);
        cleanups.push(() => mq?.removeEventListener?.('change', onMq));
    } catch {
        /* 忽略 */
    }

    let cachedStageW = 0;
    let fxDirty = false;
    const refreshStageWidth = () => {
        const w = hostEl.clientWidth || hostEl.getBoundingClientRect().width || 0;
        if (w > 0) {
            const next = Math.max(minStageW, Math.round(w));
            if (next !== cachedStageW) {
                cachedStageW = next;
                fxDirty = true;
            }
        }
        return cachedStageW || Math.max(minStageW, 420);
    };
    const readStageWidth = () => (cachedStageW > 0 ? cachedStageW : refreshStageWidth());

    const maxActorX = (w = readStageWidth()) => {
        const reserve = popoverRightWidth > 0 ? Math.min(w - 150, popoverRightWidth + 16) : 0;
        return Math.max(12, w - 88 - reserve);
    };
    const clampX = (x, w = readStageWidth()) => Math.max(4, Math.min(maxActorX(w), Math.round(x)));

    const makeActor = (id, kind, label, phase) => ({
        id,
        kind,
        label,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        rot: 0,
        mirror: false,
        faceDir: 'right',
        patrolDir: 1,
        dragging: false,
        ballistic: false,
        spinSpeed: 0,
        stackedOn: null,
        stackLevel: 0,
        nextDonut: false,
        clipPose: null,
        clipUntil: 0,
        clipStartTick: 0,
        clipSym: null,
        clipRot: 0,
        seq: null,
        seqStart: 0,
        pokeCount: 0,
        lastPokeAt: 0,
        blinkTick: -99,
        blinkDouble: false,
        nextBlink: phase + ticksIn(2200, 5600),
        breathTick: -99,
        nextBreath: phase + ticksIn(2600, 4400),
        twitchTick: -99,
        twitchSide: 'R',
        nextTwitch: phase + ticksIn(5000, 9500),
        glanceDir: 0,
        glanceUntil: 0,
        nextGlanceAt: performance.now() + rand(2800, 6800),
        el: null,
        canvas: null,
        ctx: null,
        lastKey: '',
        idleLayers: null,
        lastTransform: '',
        lastZ: '',
        lastInAir: false,
    });

    const actors = {
        crab: makeActor('crab', 'crab', '小橙蟹桌宠', 0),
        cat: makeActor('cat', 'cat', '小紫猫桌宠', 14),
        dragon: makeActor('dragon', 'dragon', '小白龙桌宠', 7),
    };
    const troupe = Object.values(actors);

    while (hostEl.firstChild) hostEl.removeChild(hostEl.firstChild);

    for (const a of troupe) {
        const btn = doc.createElement('div');
        btn.className = 'ag-v2-mascot-actor';
        btn.setAttribute('data-mascot-id', a.id);
        btn.setAttribute('role', 'button');
        btn.setAttribute('tabindex', '0');
        btn.setAttribute('aria-label', a.label);

        const cv = doc.createElement('canvas');
        cv.className = 'ag-v2-mascot-canvas';
        cv.style.transformOrigin = '50% 78%';
        cv.width = Math.round(CANVAS_W * inkScale(dpr));
        cv.height = Math.round(CANVAS_H * inkScale(dpr));
        btn.appendChild(cv);

        a.el = btn;
        a.canvas = cv;
        a.ctx = cv.getContext('2d');
        hostEl.appendChild(btn);
    }

    // 独立像素粒子画布（浮空爱心、金色彩屑、泡泡、音符、打盹 ZzZ）
    const fxCanvas = doc.createElement('canvas');
    fxCanvas.className = 'ag-v2-chroma-fx';
    fxCanvas.style.cssText = 'position:absolute;left:0;bottom:0;pointer-events:none;z-index:42;image-rendering:pixelated;';
    hostEl.appendChild(fxCanvas);
    const fxCtx = fxCanvas.getContext('2d');
    const FX_H = 140;
    const particles = [];

    const spawnParticle = (kind, x, y, opts = {}) => {
        if (reducedMotion || particles.length > 48) return;
        fxDirty = true;
        particles.push({
            kind,
            x,
            y,
            vx: opts.vx ?? rand(-0.4, 0.4),
            vy: opts.vy ?? rand(-1.3, -0.7),
            gravity: opts.gravity ?? 0,
            sway: opts.sway ?? 0,
            phase: rand(0, Math.PI * 2),
            life: 0,
            maxLife: opts.maxLife ?? 16,
            color: opts.color || null,
            size: opts.size || 2,
        });
    };

    const burstConfetti = (cx, cy, count = 10) => {
        const colors = ['#ffe074', '#6ee7f5', '#9b8aff', '#ff85c8', '#76e38f'];
        for (let i = 0; i < count; i += 1) {
            const ang = -Math.PI * rand(0.15, 0.85);
            const spd = rand(1.6, 3.6);
            spawnParticle('dot', cx, cy, {
                vx: Math.cos(ang) * spd,
                vy: Math.sin(ang) * spd - 0.8,
                gravity: 0.22,
                maxLife: Math.round(rand(12, 20)),
                color: colors[i % colors.length],
                size: i % 3 === 0 ? 3 : 2,
            });
        }
    };

    const renderParticles = () => {
        if (shouldSleepVram() || !fxCtx) return;
        if (!fxDirty) return;
        fxDirty = false;
        if (particles.length === 0) {
            if (fxCanvas.width > 0) {
                fxCanvas.width = 0;
                fxCanvas.height = 0;
            }
            return;
        }
        const stageW = readStageWidth();
        const needW = Math.round(stageW * dpr);
        const needH = Math.round(FX_H * dpr);
        if (fxCanvas.width !== needW || fxCanvas.height !== needH) {
            fxCanvas.width = needW;
            fxCanvas.height = needH;
            fxCanvas.style.width = `${stageW}px`;
            fxCanvas.style.height = `${FX_H}px`;
        }
        fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        fxCtx.clearRect(0, 0, stageW, FX_H);
        fxCtx.imageSmoothingEnabled = false;

        for (let i = particles.length - 1; i >= 0; i -= 1) {
            const p = particles[i];
            const alpha = p.life > p.maxLife * 0.7 ? Math.max(0, 1 - (p.life - p.maxLife * 0.7) / (p.maxLife * 0.3)) : 1;
            const px = Math.round((p.x + (p.sway ? Math.sin(p.phase + p.life * 0.45) * p.sway : 0)) / 2) * 2;
            const py = Math.round((FX_H + p.y) / 2) * 2;

            fxCtx.globalAlpha = alpha;
            if (p.kind === 'dot') {
                fxCtx.fillStyle = p.color || '#ffe074';
                fxCtx.fillRect(px, py, p.size, p.size);
            } else {
                const sp = PARTICLE_SPRITES[p.kind];
                if (sp) {
                    const cell = p.size;
                    for (let ry = 0; ry < sp.rows.length; ry += 1) {
                        const row = sp.rows[ry];
                        for (let rx = 0; rx < row.length; rx += 1) {
                            const ch = row[rx];
                            if (ch === '.') continue;
                            fxCtx.fillStyle = ch === 'w' && sp.hi ? sp.hi : p.color || sp.color;
                            fxCtx.fillRect(px + rx * cell, py + ry * cell, cell, cell);
                        }
                    }
                }
            }
        }
        fxCtx.globalAlpha = 1;
    };

    const stepParticles = () => {
        if (particles.length === 0) return;
        fxDirty = true;
        for (let i = particles.length - 1; i >= 0; i -= 1) {
            const p = particles[i];
            p.life += 1;
            p.x += p.vx;
            p.y += p.vy;
            p.vy += p.gravity;
            if (p.life >= p.maxLife) {
                if ((p.kind === 'bubble' || p.kind === 'bubbleLav') && particles.length < 44) {
                    for (let k = 0; k < 4; k += 1) {
                        const ang = (k / 4) * Math.PI * 2 + 0.5;
                        particles.push({
                            kind: 'dot',
                            x: p.x + 4,
                            y: p.y + 4,
                            vx: Math.cos(ang) * 1.4,
                            vy: Math.sin(ang) * 1.4,
                            gravity: 0.08,
                            sway: 0,
                            phase: 0,
                            life: 0,
                            maxLife: 5,
                            color: '#dcf5ff',
                            size: 2,
                        });
                    }
                }
                particles.splice(i, 1);
            }
        }
    };

    const otherOf = (actor, test = () => true) => {
        let closest = null;
        for (const candidate of troupe) {
            if (candidate === actor || !test(candidate)) continue;
            if (!closest || Math.abs(actor.x - candidate.x) < Math.abs(actor.x - closest.x)) closest = candidate;
        }
        return closest;
    };
    const riderOf = holder => troupe.find(a => a.stackedOn === holder.id);
    const actorCenterX = (a) => a.x + CANVAS_W / 2;
    const actorHeadY = (a) => a.y - 46;

    const getRestPositions = () => {
        const w = readStageWidth();
        const gap = Math.min(alignMode === 'center' ? 82 : 76, Math.floor((maxActorX(w) - 4) / 2));
        const right = alignMode === 'center' ? Math.round((w - CANVAS_W) / 2) + gap : maxActorX(w) - 6;
        return { crab: clampX(right - gap * 2), cat: clampX(right - gap), dragon: clampX(right) };
    };

    // 按位置从左至右推开，再从右边界回推，防止拖放或缩窄窗口后两只挤在墙角。
    const separateGround = () => {
        const ground = troupe.filter(a => !a.dragging && !a.stackedOn && !a.ballistic && a.y >= -3).sort((a, b) => a.x - b.x);
        if (ground.length < 2) return;
        const max = maxActorX();
        const gap = Math.min(66, Math.floor((max - 4) / (ground.length - 1)));
        for (let i = 1; i < ground.length; i++) ground[i].x = Math.max(ground[i].x, ground[i - 1].x + gap);
        ground.at(-1).x = Math.min(max, ground.at(-1).x);
        for (let i = ground.length - 2; i >= 0; i--) ground[i].x = Math.min(ground[i].x, ground[i + 1].x - gap);
    };

    const resetHome = (soft = false) => {
        const pos = getRestPositions();
        for (const a of troupe) {
            if (a.dragging || a.stackedOn) continue;
            const target = pos[a.id];
            if (soft && !reducedMotion && Math.abs(a.x - target) > 8 && a.y === 0) {
                startClip(a, 'walk', 360, { patrolDir: target > a.x ? 1 : -1 });
            }
            a.x = target;
            if (a.y > 0) a.y = 0;
        }
        separateGround();
    };

    const stackStep = 10 * PX;
    // 只从地面向上找空位。拖动时已先解除上下连接，因而不会把自己叠到自己身上。
    const findLanding = (actor) => {
        const base = otherOf(actor, a => !a.stackedOn && !a.dragging && !a.ballistic);
        if (!base || Math.abs(actor.x - base.x) > 32) return null;
        let top = base;
        for (let next = riderOf(top); next; next = riderOf(top)) top = next;
        const height = top.y - actor.y;
        return height >= (top === base ? 10 : 0) && height <= 68 ? top : null;
    };

    const syncStacked = () => {
        // 伙伴顺序由拖放决定。由下至上同步，避免先绘制上层时读到上一帧的位置。
        for (const base of troupe) {
            if (base.stackedOn) continue;
            base.stackLevel = 0;
            let holder = base;
            for (let rider = riderOf(holder); rider; rider = riderOf(holder)) {
                rider.stackLevel = holder.stackLevel + 1;
                rider.x = holder.x;
                rider.y = holder.y - stackStep;
                rider.rot = holder.rot * 0.5;
                holder = rider;
            }
        }
    };

    const dismountIfStackedOn = (holder) => {
        const rider = riderOf(holder);
        if (!rider) return;
        rider.stackedOn = null;
        const side = rider.x > readStageWidth() * 0.5 ? -1 : 1;
        startBallistic(rider, side * 3.4, -5.2);
        ensurePhysicsLoop();
    };

    /** 多拍弹性姿态序列：[[pose, ticks], ...] */
    const playSeq = (actor, steps) => {
        actor.seq = steps.map(([pose, ticks]) => ({ pose, ticks }));
        actor.seqStart = tickIdx;
    };

    const readSeqPose = (actor) => {
        if (!actor.seq) return null;
        let k = Math.max(0, tickIdx - actor.seqStart);
        for (const st of actor.seq) {
            if (k < st.ticks) return st.pose;
            k -= st.ticks;
        }
        actor.seq = null;
        return null;
    };

    const startClip = (actor, pose, durMs, opts = {}) => {
        const now = performance.now();
        actor.lastKey = '';
        actor.clipPose = pose;
        actor.patrol = opts.patrolDir !== undefined;
        actor.clipUntil = now + durMs;
        actor.clipStartTick = tickIdx;
        actor.clipSym = opts.sym || null;
        actor.clipRot = Number(opts.rot || 0);
        if (opts.mirror !== undefined) actor.mirror = Boolean(opts.mirror);
        if (opts.patrolDir !== undefined) {
            actor.patrolDir = opts.patrolDir >= 0 ? 1 : -1;
            actor.faceDir = actor.patrolDir > 0 ? 'right' : 'left';
            actor.mirror = actor.patrolDir < 0;
        } else if (opts.face) {
            actor.faceDir = opts.face;
            actor.mirror = opts.face === 'left';
        }
    };

    const startBallistic = (actor, vx, vy) => {
        if (actor.stackedOn || actor.dragging) return;
        if (reducedMotion) {
            actor.y = 0;
            actor.vx = 0;
            actor.vy = 0;
            actor.rot = 0;
            actor.ballistic = false;
            separateGround();
            renderAll();
            return;
        }
        actor.ballistic = true;
        actor.spinSpeed = actor.clipPose === 'spinHop' && actor.clipUntil > performance.now() ? -vy : 0;
        actor.vx = Math.max(-14, Math.min(14, vx));
        actor.vy = Math.max(-14, Math.min(8, vy));
        actor.el?.setAttribute('data-direct', '1');
        syncTimer();
    };

    const resolvePose = (actor, now) => {
        if (actor.dragging) return 'dangle';
        // 连点时上一跳的落地缓冲不能盖住刚触发的表情。
        if (now < actor.clipUntil && (actor.clipPose === 'startled' || actor.clipPose === 'sulk')) return actor.clipPose;
        if (actor.ballistic && actor.y < -3) {
            if (now < actor.clipUntil && ['spinHop', 'trophy', 'happy', 'wow', 'jiggle', 'groom'].includes(actor.clipPose)) return actor.clipPose;
            return 'dangle';
        }
        const seqPose = readSeqPose(actor);
        if (seqPose) return seqPose;
        if (actor.clipPose && now < actor.clipUntil) return actor.clipPose;
        if (riderOf(actor)) return 'holder';
        if (dozing) return 'sleep';
        return 'idle';
    };

    /* ── 渲染与显存回收 ─────────────────────────────────────────────────── */

    const reclaimVram = () => {
        if (vramReclaimed) return;
        vramReclaimed = true;
        particles.length = 0;
        fxDirty = false;
        fxCanvas.width = 0;
        fxCanvas.height = 0;
        for (const a of troupe) {
            if (a.canvas) {
                a.canvas.width = 0;
                a.canvas.height = 0;
                a.lastKey = '';
            }
        }
    };

    const renderActor = (actor, now) => {
        if (shouldSleepVram()) return;
        vramReclaimed = false;
        const scale = inkScale(dpr);
        const needW = Math.round(CANVAS_W * scale);
        const needH = Math.round(CANVAS_H * scale);
        if (actor.canvas.width !== needW || actor.canvas.height !== needH) {
            actor.canvas.width = needW;
            actor.canvas.height = needH;
            actor.lastKey = '';
        }

        const pose = resolvePose(actor, now);
        const sym = actor.clipPose && now < actor.clipUntil ? actor.clipSym : null;
        const rot = actor.dragging || actor.ballistic ? actor.rot : actor.clipPose && now < actor.clipUntil ? actor.clipRot : 0;

        // 另一只被拎在空中时，地上的伙伴眼神实时追随它
        const other = otherOf(actor, a => a.dragging || a.ballistic);
        let lookTarget = null;
        if (pose === 'idle' && other) {
            const dx = (other.x - actor.x) * (actor.mirror ? -1 : 1);
            const high = other.y < -28;
            lookTarget = high ? (dx < -16 ? 'upL' : dx > 16 ? 'upR' : 'up') : dx < 0 ? 'left' : 'right';
        }

        const { sinkPx, layers } = buildLayers(actor, pose, tickIdx, { sym, lookTarget });

        const tx = actor.ballistic ? Math.round(actor.x * 2) / 2 : Math.round(actor.x);
        const ty = actor.ballistic ? Math.round(actor.y * 2) / 2 : Math.round(actor.y);
        // 只旋转画布，保留点击区域，避免整圈翻转时脚和角被画布裁掉。
        if (actor.ballistic && actor.spinSpeed > 0) {
            const progress = Math.min(1, (1 + actor.vy / actor.spinSpeed) / 2);
            actor.canvas.style.transform = 'rotate(' + (actor.mirror ? -1 : 1) * 360 * progress + 'deg)';
        } else if (rot) {
            actor.canvas.style.transform = 'rotate(' + Math.round(rot) + 'deg)';
        } else if (actor.canvas.style.transform) {
            actor.canvas.style.transform = '';
        }
        const tr = `translate3d(${tx}px, ${ty}px, 0)`;
        if (tr !== actor.lastTransform) {
            actor.lastTransform = tr;
            actor.el.style.transform = tr;
        }
        const z = actor.dragging ? '38' : actor.stackedOn ? String(27 + actor.stackLevel) : actor.id === 'cat' ? '22' : '21';
        if (z !== actor.lastZ) {
            actor.lastZ = z;
            actor.el.style.zIndex = z;
        }
        const inAir = Boolean(actor.dragging || actor.stackedOn || actor.y < -4);
        if (inAir !== actor.lastInAir) {
            actor.lastInAir = inAir;
            if (inAir) actor.el.setAttribute('data-air', '1');
            else actor.el.removeAttribute('data-air');
        }

        // 待机的常规图层是共享像素模板。位置已独立更新，只在模板变化时重画。
        if (pose === 'idle' && actor.lastKey && actor.idleLayers &&
            actor.idleMirror === actor.mirror && actor.idleDpr === dpr &&
            layers.length === actor.idleLayers.length && layers.every((layer, i) => layer === actor.idleLayers[i])) return;
        actor.idleLayers = pose === 'idle' ? layers : null;
        actor.idleMirror = actor.mirror;
        actor.idleDpr = dpr;
        const frameKey = `${pose}|${tickIdx}|${actor.mirror ? 1 : 0}|${sinkPx}|${Math.round(rot)}|${sym || ''}|${lookTarget || ''}|${dpr}`;
        if (frameKey === actor.lastKey) return;
        actor.lastKey = frameKey;

        const ctx = actor.ctx;
        if (!ctx) return;
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
        ctx.imageSmoothingEnabled = false;
        drawLayers(ctx, layers, PALETTES[actor.kind], {
            mirror: actor.mirror,
            tyPx: sinkPx,
        });
    };

    const renderAll = (now = performance.now()) => {
        if (shouldSleepVram()) {
            reclaimVram();
            return;
        }
        syncStacked();
        for (const a of troupe) renderActor(a, now);
        renderParticles();
    };

    /* ── 物理步进（dt 归一化重力弹跳 + 弹性落地序列） ────────────────────── */

    let physRaf = 0;
    let lastPhysAt = 0;
    const stepPhysics = () => {
        physRaf = 0;
        if (disposed || shouldSleepVram()) {
            lastPhysAt = 0;
            return;
        }
        const now = performance.now();
        // 以 60fps (16.667ms) 为 1.0 基准步长，钳制范围防止高刷过快或 Steam 偶尔卡顿后瞬移
        const step = lastPhysAt > 0 ? Math.min(2.5, Math.max(0.25, (now - lastPhysAt) / 16.6667)) : 1;
        lastPhysAt = now;
        let anyMoving = false;
        const maxX = maxActorX();

        for (const a of troupe) {
            if (!a.ballistic) continue;
            anyMoving = true;
            const prevVy = a.vy;
            a.vy += 0.62 * step;
            a.x += a.vx * step;
            a.y += 0.5 * (prevVy + a.vy) * step;
            a.vx *= Math.pow(0.985, step);
            a.rot = Math.max(-16, Math.min(16, -a.vx * 1.1));

            if (a.x <= 4) {
                a.x = 4;
                a.vx = Math.abs(a.vx) * 0.58;
            } else if (a.x >= maxX) {
                a.x = maxX;
                a.vx = -Math.abs(a.vx) * 0.58;
            }

            if (a.y >= 0) {
                a.y = 0;
                if (Math.abs(a.vy) > 3.6) {
                    a.spinSpeed = 0;
                    a.vy = -a.vy * 0.36;
                    a.vx *= 0.68;
                } else {
                    a.x = Math.round(a.x);
                    a.vy = 0;
                    a.vx = 0;
                    a.rot = 0;
                    a.ballistic = false;
                    a.el?.removeAttribute('data-direct');
                    // 三拍弹性缓冲落地（下压 → 轻回弹 → 回正）
                    if (a.clipPose === 'spinHop') a.clipUntil = 0;
                    if (a.clipPose !== 'trophy' || a.clipUntil <= now) playSeq(a, [['squash', 2], ['tall', 1], ['squash', 1]]);
                    separateGround();
                }
            }
        }

        renderAll(now);
        if (anyMoving) physRaf = win.requestAnimationFrame(stepPhysics);
        else {
            lastPhysAt = 0;
            syncTimer();
        }
    };

    const ensurePhysicsLoop = () => {
        if (!physRaf && !disposed) {
            lastPhysAt = performance.now();
            physRaf = win.requestAnimationFrame(stepPhysics);
        }
    };

    /* ── 自主日常剧场与伙伴互动剧情 ─────────────────────────────────────── */

    const DAILY_CRAB = ['walk', 'snack', 'coffee', 'letter', 'butterfly', 'flower', 'polish', 'gaming', 'bubbles', 'stretch', 'spinHop', 'wave'];
    const DAILY_DRAGON = ['walk', 'wave', 'snack', 'donut', 'stretch', 'butterfly', 'polish', 'spinHop', 'bubbles', 'coffee', 'gaming'];
    const DAILY_CAT = ['walk', 'polish', 'groom', 'snack', 'laser', 'coffee', 'butterfly', 'flower', 'letter', 'bubbles', 'gaming', 'stretch', 'spinHop'];
    const RARE_CLIPS = ['cheerSticks', 'micSing', 'campfire'];

    const isStageBusy = () => troupe.some((a) => a.dragging || a.ballistic || a.stackedOn);

    const runLeapfrog = (jumper, other = otherOf(jumper)) => {
        const dir = other.x >= jumper.x ? 1 : -1;
        playSeq(jumper, [['squash', 2]]);
        later(190, () => {
            if (isStageBusy() || dozing || jumper.clipPose === 'trophy' && jumper.clipUntil > performance.now()) return;
            startClip(jumper, 'spinHop', 850, { face: dir > 0 ? 'right' : 'left' });
            // 水平速度按距离计算，越过伙伴后留出约一只的身位。
            const gap = Math.abs(other.x - jumper.x);
            startBallistic(jumper, dir * Math.min(7, (gap + 57) / 24), -8.1);
            ensurePhysicsLoop();
            startClip(other, 'wow', 850, { sym: 'bang', face: dir > 0 ? 'left' : 'right' });
            spawnParticle('glints', actorCenterX(jumper) - 4, actorHeadY(jumper), { vy: -1.4, maxLife: 12 });
            renderAll();
        });
    };

    const pairs = [[actors.cat, actors.dragon], [actors.crab, actors.dragon], [actors.crab, actors.cat]];
    const runNuzzle = () => {
        const pair = pairs[nuzzleCursor++ % pairs.length];
        const [left, right] = [...pair].sort((a, b) => a.x - b.x);
        const friend = troupe.find(a => !pair.includes(a));
        // 隔着第三只时，旁观者跳到外侧让出位置。动画只作用于画布，不抢拖拽坐标。
        if (friend.x > left.x && friend.x < right.x) {
            if (!reducedMotion) friend.canvas.animate?.([
                { translate: '0 0' }, { translate: '0 -50px', offset: 0.32 },
                { translate: '0 -50px', offset: 0.58 }, { translate: '0 0' },
            ], { duration: 380, easing: 'ease-out' });
            [friend.x, right.x] = [right.x, friend.x];
        }
        const middle = (left.x + right.x) / 2;
        left.x = clampX(middle - 23);
        right.x = clampX(middle + 23);
        startClip(left, 'walk', 360, { face: 'right' });
        startClip(right, 'walk', 360, { face: 'left' });
        startClip(friend, 'wave', 2050, { face: friend.x < middle ? 'right' : 'left' });
        later(360, () => {
            if (isStageBusy() || dozing || pair.some(a => a.clipPose !== 'walk')) return;
            startClip(left, 'nuzzle', 1600, { face: 'right' });
            startClip(right, 'nuzzle', 1600, { face: 'left' });
            const cx = (actorCenterX(left) + actorCenterX(right)) / 2;
            spawnParticle('pinkHeart', cx - 8, -50, { sway: 3, maxLife: 17 });
            later(590, () => {
                if (pair.every(a => !a.dragging && a.clipPose === 'nuzzle')) {
                    spawnParticle('heart', cx - 1, -48, { sway: 3, maxLife: 16 });
                }
            });
            renderAll();
        });
        later(2020, () => {
            if (!isStageBusy()) { separateGround(); renderAll(); }
        });
    };

    const runDuet = (forced = null) => {
        const now = performance.now();
        duetUntil = now + 2800;
        const pick = forced || (Math.random() < 0.34 ? 'greet' : Math.random() < 0.65 ? 'nuzzle' : 'leapfrog');
        const crabLeft = actors.cat.x >= actors.crab.x;

        if (pick === 'greet') {
            startClip(actors.crab, 'wave', 2100, { face: crabLeft ? 'right' : 'left' });
            startClip(actors.cat, 'happy', 2100, { face: crabLeft ? 'left' : 'right' });
            startClip(actors.dragon, 'wave', 2100, { face: actors.dragon.x > actors.cat.x ? 'left' : 'right', sym: 'heart' });
            spawnParticle('heart', actorCenterX(actors.crab) - 6, actorHeadY(actors.crab), { sway: 4, vy: -1.0, maxLife: 18 });
            spawnParticle('note', actorCenterX(actors.cat) - 4, actorHeadY(actors.cat), { sway: 3, vy: -1.1, maxLife: 18 });
        } else if (pick === 'nuzzle') {
            runNuzzle();
        } else if (pick === 'leapfrog') {
            const row = [...troupe].sort((a, b) => a.x - b.x);
            const jumper = Math.random() < 0.5 ? row[0] : row[2];
            const other = row[1];
            const dist = Math.abs(other.x - jumper.x);
            if (dist > 82) {
                const dir = other.x > jumper.x ? 1 : -1;
                const walkMs = Math.min(1000, Math.round((dist - 62) * 10));
                startClip(jumper, 'walk', walkMs, { patrolDir: dir });
                later(walkMs, () => { if (!isStageBusy() && !dozing) runLeapfrog(jumper); });
            } else {
                runLeapfrog(jumper);
            }
        } else if (pick === 'twinCheer') {
            for (const [i, pet] of troupe.entries()) {
                if (pet.dragging) continue;
                pet.seq = null;
                startClip(pet, 'trophy', 2400, { face: 'right' });
                startBallistic(pet, 0, -4.4 - i * .4);
                burstConfetti(actorCenterX(pet), actorHeadY(pet), 9);
            }
            ensurePhysicsLoop();
        }
        renderAll(now);
    };

    const scheduleTheater = (delayMs) => {
        clearTimeout(theaterTimer);
        theaterTimer = null;
        if (!autoTheater || disposed || dozing || parked || (!alwaysAnimate && blurred) || isHidden() || isDetached() || reducedMotion) return;
        theaterTimer = setTimeout(() => {
            theaterTimer = null;
            if (!autoTheater || disposed || dozing || parked || (!alwaysAnimate && blurred) || isHidden() || isDetached() || reducedMotion) return;
            const now = performance.now();
            if (!isStageBusy() && now >= duetUntil) {
                if (troupe.every(a => !a.clipPose || now >= a.clipUntil) && Math.random() < 0.3) {
                    runDuet();
                } else {
                    const target = troupe[theaterCursor % troupe.length];
                    theaterCursor += 1;
                    if (!target.clipPose || now >= target.clipUntil) {
                        if (Math.random() < 0.1) {
                            const clip = RARE_CLIPS[Math.floor(Math.random() * RARE_CLIPS.length)];
                            startClip(target, clip, 3600);
                        } else {
                            const pool = target.id === 'dragon' ? DAILY_DRAGON : target.id === 'cat' ? DAILY_CAT : DAILY_CRAB;
                            const night = isLateNight();
                            const clip = night && Math.random() < 0.3
                                ? Math.random() < 0.5 ? 'coffee' : 'stretch'
                                : pool[Math.floor(Math.random() * pool.length)];
                            if (clip === 'walk') {
                                const w = readStageWidth();
                                const dir = target.x > w * 0.65 ? -1 : target.x < w * 0.25 ? 1 : Math.random() < 0.5 ? -1 : 1;
                                startClip(target, 'walk', 2900, { patrolDir: dir });
                            } else if (clip === 'spinHop') {
                                startClip(target, 'spinHop', 1200);
                                startBallistic(target, 0, -5.0);
                                ensurePhysicsLoop();
                                burstConfetti(actorCenterX(target), -42, 6);
                            } else if (clip === 'polish') {
                                startClip(target, 'polish', 26 * TICK_MS, { face: 'right' });
                            } else {
                                startClip(target, clip, clip === 'snack' || clip === 'donut' ? MEAL_TICKS * TICK_MS : 3400);
                            }
                        }
                        renderAll(now);
                    }
                }
            }
            scheduleTheater();
        }, delayMs ?? Math.round(rand(4200, 6800)));
    };

    /* ── 唤醒、打盹与心跳节拍 ───────────────────────────────────────────── */

    const wakeUp = () => {
        if (!dozing) return;
        dozing = false;
        lastActivityAt = performance.now();
        startClip(actors.cat, 'stretch', 950);
        startClip(actors.crab, 'wave', 850);
        startClip(actors.dragon, 'stretch', 1000);
        syncTimer();
        scheduleTheater(3000);
        renderAll();
    };

    const markActivity = () => {
        lastActivityAt = performance.now();
        if (dozing && !parked && !isHidden() && !blurred) wakeUp();
    };

    const onHeartbeat = () => {
        if (disposed || shouldSleepVram() || ((!alwaysAnimate && blurred) && !troupe.some((a) => a.ballistic))) {
            if (shouldSleepVram()) reclaimVram();
            syncTimer();
            return;
        }
        const now = performance.now();
        tickIdx += 1;

        stepParticles();

        // 巡逻走路 + 偶遇自动跳马越顶
        if (!reducedMotion && !dozing) {
            const maxX = maxActorX();
            for (const a of troupe) {
                if (a.dragging || a.ballistic || a.stackedOn || riderOf(a)) continue;
                if (a.clipPose === 'walk' && a.patrol && now < a.clipUntil) {
                    const nextX = a.x + a.patrolDir * 2.5;
                    const other = otherOf(a, candidate => (candidate.x - a.x) * a.patrolDir > 0);
                    const hitOther = other &&
                        !other.dragging &&
                        !other.ballistic &&
                        !other.stackedOn &&
                        Math.abs(nextX - other.x) < 66;
                    if (hitOther && autoTheater && Math.random() < 0.35 && now >= duetUntil) {
                        duetUntil = now + 1800;
                        a.clipUntil = 0;
                        runLeapfrog(a, other);
                    } else if (nextX <= 8 || nextX >= maxX - 4 || hitOther) {
                        a.patrolDir = -a.patrolDir;
                        a.faceDir = a.patrolDir > 0 ? 'right' : 'left';
                        a.mirror = a.patrolDir < 0;
                    } else {
                        a.x = nextX;
                    }
                    separateGround();
                }
            }
        }

        // 按当前姿态周期性发射氛围像素粒子（泡泡、音符、爱心、反光、余烬、ZzZ）
        for (const a of troupe) {
            const pose = resolvePose(a, now);
            const cx = actorCenterX(a);
            const lt = tickIdx - a.clipStartTick;
            if (pose === 'bubbles' && lt % 8 === 6) {
                spawnParticle(Math.random() < 0.5 ? 'bubble' : 'bubbleLav', cx + (a.mirror ? -26 : 16), -22, {
                    vx: (a.mirror ? -1 : 1) * rand(0.4, 0.9),
                    vy: rand(-1.3, -0.8),
                    sway: 4,
                    maxLife: 20,
                    size: 2,
                });
            } else if ((pose === 'cheerSticks' || pose === 'micSing') && lt % 6 === 1) {
                spawnParticle('note', cx + rand(-14, 10), -54, { sway: 4, vy: -1.0, maxLife: 16, size: 2 });
            } else if (pose === 'pet' && lt % 5 === 1) {
                spawnParticle('pinkHeart', cx + rand(-10, 4), a.y - 48, { sway: 4, vy: -1.0, maxLife: 16, size: 2 });
            } else if (pose === 'campfire' && tickIdx % 3 === 0) {
                spawnParticle('ember', cx + (a.mirror ? 36 : -36) + rand(-6, 6), -26, { vx: rand(-0.3, 0.3), vy: rand(-1.5, -0.8), maxLife: 12, size: 2 });
            } else if (pose === 'flower' && (lt % 32) === 23) {
                burstConfetti(cx + (a.mirror ? -30 : 30), -32, 7);
            } else if ((pose === 'snack' || pose === 'donut') && lt % MEAL_TICKS === MEAL_END) {
                spawnParticle('heart', cx - 6, a.y - 48, { sway: 3, vy: -1.0, maxLife: 18, size: 2 });
            } else if (pose === 'gaming' && (lt % 30) === 24) {
                burstConfetti(cx, -54, 7);
            } else if (pose === 'letter' && (lt % 28) === 21) {
                spawnParticle('pinkHeart', cx - 5, -48, { sway: 3, vy: -1.0, maxLife: 16, size: 2 });
            } else if (pose === 'trophy' && lt % 10 === 2) {
                spawnParticle('glints', cx + rand(-16, 12), -54, { vy: -0.9, maxLife: 13, size: 2 });
            } else if (pose === 'sleep' && tickIdx % 4 === (a.id === 'cat' ? 2 : 0)) {
                spawnParticle(Math.random() < 0.5 ? 'zSmall' : 'zBig', cx + 8, -32, { vx: 0.4, vy: -0.9, sway: 2, maxLife: 14, size: 2 });
            }
        }

        // 独立待机微动作
        for (const a of troupe) {
            if (tickIdx >= a.nextBlink) {
                a.blinkTick = tickIdx;
                a.blinkDouble = Math.random() < 0.25;
                a.nextBlink = tickIdx + ticksIn(2400, 6200);
            }
            if (tickIdx >= a.nextBreath) {
                a.breathTick = tickIdx;
                a.nextBreath = tickIdx + ticksIn(2800, 4600);
            }
            if (a.kind === 'cat' && tickIdx >= a.nextTwitch) {
                a.twitchTick = tickIdx;
                a.twitchSide = Math.random() < 0.5 ? 'L' : 'R';
                a.nextTwitch = tickIdx + ticksIn(5200, 9600);
            }
            if (now >= a.glanceUntil) a.glanceDir = 0;
            if (now >= a.nextGlanceAt && (!a.clipPose || now >= a.clipUntil)) {
                a.glanceDir = Math.random() < 0.5 ? -1 : 1;
                a.glanceUntil = now + rand(700, 1400);
                a.nextGlanceAt = now + rand(3200, 7600);
            }
        }

        // 自动打盹
        const dozeLimit = isLateNight() ? DOZE_AFTER_NIGHT_MS : DOZE_AFTER_MS;
        if (autoTheater && !dozing && !isStageBusy() && now - lastActivityAt > dozeLimit) {
            dozing = true;
            clearTimeout(theaterTimer);
            theaterTimer = null;
            syncTimer();
        }

        renderAll(now);
    };

    const syncTimer = () => {
        const paused =
            disposed ||
            parked ||
            userPaused ||
            isHidden() ||
            isDetached() ||
            (!alwaysAnimate && blurred && !troupe.some((a) => a.ballistic)) ||
            (reducedMotion && !troupe.some((a) => a.ballistic));
        const target = paused ? 0 : dozing ? DOZE_TICK_MS : TICK_MS;
        if (target === currentInterval) return;
        if (tickTimer !== null) {
            clearInterval(tickTimer);
            tickTimer = null;
        }
        currentInterval = target;
        if (target > 0) tickTimer = setInterval(onHeartbeat, target);
    };

    /* ── 鼠标交互：5 段戳、长按抚摸、右键投喂、拖拽与叠叠乐 ──────────────── */

    const triggerPoke = (actor) => {
        const now = performance.now();
        markActivity();
        if (actor.stackedOn) {
            actor.stackedOn = null;
            startBallistic(actor, actor.x > readStageWidth() * 0.5 ? -3.2 : 3.2, -5.0);
            ensurePhysicsLoop();
        }
        if (now - actor.lastPokeAt > 4500) actor.pokeCount = 0;
        actor.pokeCount += 1;
        actor.lastPokeAt = now;

        const cx = actorCenterX(actor);
        if (actor.pokeCount === 1) {
            startClip(actor, actor.kind === 'cat' && Math.random() < 0.45 ? 'groom' : 'happy', 850);
            startBallistic(actor, 0, -4.6);
            ensurePhysicsLoop();
            spawnParticle('pinkHeart', cx - 5, -48, { vy: -1.1, maxLife: 14, size: 2 });
        } else if (actor.pokeCount === 2) {
            startClip(actor, 'jiggle', 950);
            spawnParticle('note', cx - 4, -50, { sway: 3, vy: -1.1, maxLife: 16, size: 2 });
        } else if (actor.pokeCount === 3) {
            startClip(actor, 'tilt', 1100, { rot: -9, sym: 'q' });
        } else if (actor.pokeCount === 4) {
            startClip(actor, 'startled', 1150);
            startBallistic(actor, 0, -3.6);
            ensurePhysicsLoop();
        } else {
            actor.pokeCount = 0;
            startClip(actor, 'sulk', 3000, { face: 'left' });
        }
        renderAll(now);
    };

    const bindPointer = (actor) => {
        let downX = 0;
        let downY = 0;
        let startX = 0;
        let startY = 0;
        let lastX = 0;
        let lastY = 0;
        let lastT = 0;
        let dragScale = 1;
        let moved = false;
        let petTimer = 0;
        let petFired = false;
        let moveRaf = 0;
        let pendingMove = null;

        const flushMove = () => {
            moveRaf = 0;
            const pt = pendingMove;
            pendingMove = null;
            if (!pt || lastT === 0 || disposed) return;

            const dx = (pt.x - downX) / dragScale;
            const dy = (pt.y - downY) / dragScale;
            if (!moved && Math.hypot(dx, dy) < 5) return;

            if (!moved) {
                moved = true;
                clearTimeout(petTimer);
                dismountIfStackedOn(actor);
                actor.stackedOn = null;
                actor.ballistic = false;
                actor.clipUntil = 0;
                actor.seq = null;
                actor.dragging = true;
                actor.el.setAttribute('data-dragging', '1');
                actor.el.setAttribute('data-direct', '1');
            }

            const now = performance.now();
            const dt = Math.max(6, now - lastT);
            actor.vx = actor.vx * 0.45 + (((pt.x - lastX) / dragScale / dt) * 16.6667) * 0.55;
            actor.vy = actor.vy * 0.45 + (((pt.y - lastY) / dragScale / dt) * 16.6667) * 0.55;
            actor.rot = Math.max(-15, Math.min(15, -actor.vx * 0.85));
            lastX = pt.x;
            lastY = pt.y;
            lastT = now;

            actor.x = clampX(startX + dx);
            actor.y = Math.max(-175, Math.min(0, startY + dy));

            const other = otherOf(actor);
            if (!other.dragging && !other.stackedOn && !riderOf(other) && actor.y > -10 && Math.abs(actor.x - other.x) < 38) {
                if (Math.abs(actor.vx) > 2.3 && !other.ballistic) {
                    const pushDir = actor.vx >= 0 ? 1 : -1;
                    startClip(other, 'wow', 750, { sym: 'bang', face: pushDir > 0 ? 'left' : 'right' });
                    startBallistic(other, pushDir * Math.min(5.2, Math.abs(actor.vx) * 0.55), -3.0);
                    ensurePhysicsLoop();
                }
            }

            renderAll(now);
        };

        const stopDemoLoop = () => {
            if (demoLoopTimer === null) return;
            clearInterval(demoLoopTimer);
            demoLoopTimer = null;
        };
        const onDown = (e) => {
            if (e.button !== 0 || disposed) return;
            stopDemoLoop();
            e.preventDefault();
            e.stopPropagation();
            markActivity();
            refreshStageWidth();
            // 预览台可放大，指针坐标仍以窗口像素计算。仅按下时量一次。
            dragScale = actor.el.getBoundingClientRect().width / CANVAS_W || 1;
            actor.el.setPointerCapture?.(e.pointerId);
            downX = lastX = e.clientX;
            downY = lastY = e.clientY;
            startX = actor.x;
            startY = actor.y;
            lastT = performance.now();
            moved = false;
            petFired = false;
            pendingMove = null;
            if (moveRaf) {
                win.cancelAnimationFrame?.(moveRaf);
                moveRaf = 0;
            }

            clearTimeout(petTimer);
            petTimer = setTimeout(() => {
                if (!moved && lastT > 0 && !disposed) {
                    petFired = true;
                    startClip(actor, 'pet', 1600);
                    spawnParticle('pinkHeart', actorCenterX(actor) - 6, actor.y - 48, { sway: 4, vy: -1.0, maxLife: 18, size: 2 });
                    renderAll();
                }
            }, 340);
        };

        const onMove = (e) => {
            if (lastT === 0 || disposed) return;
            if (!moved && Math.hypot(e.clientX - downX, e.clientY - downY) < 5) return;
            pendingMove = { x: e.clientX, y: e.clientY };
            if (!moveRaf) moveRaf = win.requestAnimationFrame(flushMove);
        };

        const finishDrag = (e, cancelled = false) => {
            if (lastT === 0) return;
            clearTimeout(petTimer);
            if (moveRaf) {
                win.cancelAnimationFrame?.(moveRaf);
                moveRaf = 0;
            }
            if (pendingMove && !cancelled) flushMove();
            else pendingMove = null;

            const prevT = lastT;
            lastT = 0;
            try {
                if (e) actor.el.releasePointerCapture?.(e.pointerId);
            } catch {
                /* 忽略 */
            }

            if (moved) {
                moved = false;
                actor.dragging = false;
                actor.el.removeAttribute('data-dragging');
                const now = performance.now();
                if (cancelled || now - prevT > 80) {
                    actor.vx = 0;
                    actor.vy = 0;
                }
                const gentle = Math.hypot(actor.vx, actor.vy) < 4.6;
                const other = !cancelled && gentle && findLanding(actor);
                if (other) {
                    actor.stackedOn = other.id;
                    actor.vx = 0;
                    actor.vy = 0;
                    actor.rot = 0;
                    actor.el.removeAttribute('data-direct');
                    startClip(actor, 'happy', 1100);
                    playSeq(other, [['squash', 2]]);
                    const high = actorHeadY(other) - stackStep;
                    spawnParticle('heart', actorCenterX(other) - 5, high, { sway: 4, vy: -1.0, maxLife: 18, size: 2 });
                    burstConfetti(actorCenterX(other), high + 6, 6);
                    renderAll(now);
                    return;
                }

                startBallistic(actor, actor.vx * 0.82, actor.vy * 0.82);
                ensurePhysicsLoop();
                return;
            }

            if (!cancelled && !petFired) triggerPoke(actor);
        };

        const onUp = (e) => finishDrag(e, false);
        const onCancel = (e) => finishDrag(e, true);
        const onContext = (e) => {
            stopDemoLoop();
            e.preventDefault();
            e.stopPropagation();
            markActivity();
            startClip(actor, actor.nextDonut ? 'donut' : 'snack', MEAL_TICKS * TICK_MS);
            actor.nextDonut = !actor.nextDonut;
            renderAll();
        };
        const onKey = (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                triggerPoke(actor);
            }
        };

        actor.el.addEventListener('pointerdown', onDown);
        actor.el.addEventListener('pointermove', onMove);
        actor.el.addEventListener('pointerup', onUp);
        actor.el.addEventListener('pointercancel', onCancel);
        actor.el.addEventListener('contextmenu', onContext);
        actor.el.addEventListener('keydown', onKey);
        dragCancelHooks.push(() => finishDrag(null, true));

        cleanups.push(() => {
            clearTimeout(petTimer);
            if (moveRaf) {
                win.cancelAnimationFrame?.(moveRaf);
                moveRaf = 0;
            }
            pendingMove = null;
            actor.el.removeEventListener('pointerdown', onDown);
            actor.el.removeEventListener('pointermove', onMove);
            actor.el.removeEventListener('pointerup', onUp);
            actor.el.removeEventListener('pointercancel', onCancel);
            actor.el.removeEventListener('contextmenu', onContext);
            actor.el.removeEventListener('keydown', onKey);
        });
    };

    for (const a of troupe) bindPointer(a);

    /* ── 窗口事件监听 ───────────────────────────────────────────────────── */

    const onBlur = () => {
        blurred = true;
        for (const fn of dragCancelHooks) fn();
        syncTimer();
    };
    const onFocus = () => {
        blurred = false;
        const nextDpr = readDpr();
        if (nextDpr !== dpr) {
            dpr = nextDpr;
            if (particles.length > 0) fxDirty = true;
        }
        refreshStageWidth();
        syncTimer();
        scheduleTheater();
        renderAll();
    };
    const onVis = () => {
        syncTimer();
        if (shouldSleepVram()) reclaimVram();
        else {
            refreshStageWidth();
            if (particles.length > 0) fxDirty = true;
            renderAll();
        }
    };
    const onResize = () => {
        const nextDpr = readDpr();
        if (nextDpr !== dpr) {
            dpr = nextDpr;
            if (particles.length > 0) fxDirty = true;
        }
        const w = refreshStageWidth();
        for (const a of troupe) a.x = clampX(a.x, w);
        separateGround();
        renderAll();
    };

    const RO = win.ResizeObserver || globalThis.ResizeObserver;
    if (typeof RO === 'function') {
        try {
            const stageRo = new RO(() => {
                if (disposed) return;
                const prev = cachedStageW;
                const w = refreshStageWidth();
                if (w !== prev) {
                    for (const a of troupe) a.x = clampX(a.x, w);
                    separateGround();
                    renderAll();
                }
            });
            stageRo.observe(hostEl);
            cleanups.push(() => {
                try {
                    stageRo.disconnect();
                } catch {
                    /* 忽略 */
                }
            });
        } catch {
            /* 忽略 */
        }
    }

    win.addEventListener('blur', onBlur);
    win.addEventListener('focus', onFocus);
    win.addEventListener('resize', onResize, { passive: true });
    doc.addEventListener('visibilitychange', onVis);
    cleanups.push(() => {
        win.removeEventListener('blur', onBlur);
        win.removeEventListener('focus', onFocus);
        win.removeEventListener('resize', onResize);
        doc.removeEventListener('visibilitychange', onVis);
    });

    refreshStageWidth();
    resetHome(false);
    renderAll();
    syncTimer();
    scheduleTheater(2800);

    return {
        setState(next = {}) {
            if (next.popoverRightWidth !== undefined) {
                const prev = popoverRightWidth;
                popoverRightWidth = Number(next.popoverRightWidth || 0);
                if (popoverRightWidth !== prev) resetHome(true);
            }
            if (next.reducedMotion !== undefined) {
                reducedMotion = Boolean(next.reducedMotion);
                syncTimer();
            }
            renderAll();
        },
        notify(event) {
            if (disposed) return;
            if (event === 'activity') {
                markActivity();
                return;
            }
            if (event === 'aura-complete') {
                markActivity();
                runDuet('twinCheer');
            }
        },
        triggerDemo(rawKind, opts = {}) {
            if (disposed) return;
            markActivity();
            if (demoLoopTimer !== null) {
                clearInterval(demoLoopTimer);
                demoLoopTimer = null;
            }
            for (const timer of pendingTimers) clearTimeout(timer);
            pendingTimers.clear();
            particles.length = 0;
            fxDirty = true;
            duetUntil = 0;
            const kind = rawKind === 'thisIsFine' ? 'campfire' : rawKind;
            const loop = Boolean(opts.loop);
            const dur = loop ? 3600000 : 3600;
            for (const a of troupe) {
                for (const animation of a.canvas.getAnimations?.() ?? []) animation.cancel();
                a.stackedOn = null;
                a.ballistic = false;
                a.y = 0;
                a.rot = 0;
                a.mirror = false;
                a.faceDir = 'right';
                a.lastKey = '';
                a.pokeCount = 0;
                a.clipSym = null;
                a.clipRot = 0;
                a.seq = null;
                a.clipPose = null;
                a.clipUntil = 0;
                a.el.removeAttribute('data-direct');
            }
            resetHome(false);
            if (kind === 'idle') {
                dozing = false;
            } else if (kind === 'greet' || kind === 'nuzzle' || kind === 'leapfrog' || kind === 'twinCheer' || kind === 'duet') {
                dozing = false;
                if (loop && kind === 'greet') {
                    startClip(actors.crab, 'wave', dur, { face: 'right' });
                    startClip(actors.cat, 'happy', dur, { face: 'left' });
                    startClip(actors.dragon, 'wave', dur, { face: 'left', sym: 'heart' });
                    spawnParticle('heart', actorCenterX(actors.crab) - 6, -48, { sway: 4, vy: -1.0, maxLife: 18 });
                    spawnParticle('note', actorCenterX(actors.cat) - 4, -48, { sway: 3, vy: -1.1, maxLife: 18 });
                    demoLoopTimer = setInterval(() => {
                        if (userPaused || shouldSleepVram()) return;
                        spawnParticle('heart', actorCenterX(actors.crab) - 6, -48, { sway: 4, vy: -1.0, maxLife: 18 });
                        spawnParticle('note', actorCenterX(actors.cat) - 4, -48, { sway: 3, vy: -1.1, maxLife: 18 });
                    }, 1800);
                } else {
                    const duetKey = kind === 'duet' ? null : kind;
                    runDuet(duetKey);
                    if (loop) {
                        demoLoopTimer = setInterval(() => {
                            if (userPaused || shouldSleepVram()) return;
                            if (isStageBusy()) return;
                            if (duetKey !== 'nuzzle') resetHome(false);
                            runDuet(duetKey);
                        }, kind === 'leapfrog' ? 2400 : 3200);
                    }
                }
            } else if (kind === 'doze') {
                dozing = true;
                syncTimer();
            } else if (kind === 'stack') {
                dozing = false;
                actors.crab.x = actors.cat.x;
                playSeq(actors.crab, [['squash', 2], ['tall', 1]]);
                actors.cat.stackedOn = 'crab';
                actors.dragon.stackedOn = 'cat';
                syncStacked();
                startClip(actors.dragon, 'happy', dur);
                const heart = () => spawnParticle('heart', actorCenterX(actors.dragon) - 5, actorHeadY(actors.dragon), { sway: 4, vy: -1.0, maxLife: 18, size: 2 });
                heart();
                if (loop) {
                    demoLoopTimer = setInterval(() => {
                        if (userPaused || shouldSleepVram()) return;
                        heart();
                    }, 2200);
                }
            } else if (kind === 'poke') {
                dozing = false;
                troupe.forEach(triggerPoke);
                if (loop) {
                    demoLoopTimer = setInterval(() => {
                        if (userPaused || shouldSleepVram()) return;
                        troupe.forEach(triggerPoke);
                    }, 1500);
                }
            } else if (kind === 'spinHop') {
                dozing = false;
                const hop = () => {
                    for (const [i, pet] of troupe.entries()) {
                        startClip(pet, 'spinHop', 1100);
                        startBallistic(pet, 0, -4.8 - i * .4);
                        burstConfetti(actorCenterX(pet), actorHeadY(pet), 6);
                    }
                    ensurePhysicsLoop();
                };
                hop();
                if (loop) {
                    demoLoopTimer = setInterval(() => {
                        if (!userPaused && !shouldSleepVram()) hop();
                    }, 1750);
                }
            } else if (kind === 'walk') {
                dozing = false;
                for (const pet of troupe) startClip(pet, 'walk', dur, { patrolDir: 1 });
            } else if (kind === 'trophy') {
                // 日常只由一只擦杯，试玩时轮换主角，便于依次检查三只的动作。
                const duration = 26 * TICK_MS;
                let turn = 0;
                const polish = () => {
                    if (shouldSleepVram() || isStageBusy()) return;
                    const owner = troupe[turn++ % troupe.length];
                    for (const pet of troupe) {
                        startClip(pet, pet === owner ? 'polish' : 'watch', duration,
                            { face: pet.x > owner.x ? 'left' : 'right' });
                    }
                    renderAll();
                };
                polish();
                if (loop) demoLoopTimer = setInterval(() => { if (!userPaused) polish(); }, duration);
            } else if (kind === 'dangle') {
                dozing = false;
                actors.crab.y = -18;
                actors.cat.y = -18;
                actors.dragon.y = -18;
                startClip(actors.dragon, 'dangle', dur, { rot: -6 });
                startClip(actors.crab, 'dangle', dur, { rot: -8 });
                startClip(actors.cat, 'dangle', dur, { rot: 8 });
                if (!loop) later(dur, () => {
                    for (const pet of troupe) if (pet.clipPose === 'dangle' && !pet.dragging) startBallistic(pet, 0, 0);
                    ensurePhysicsLoop();
                });
            } else {
                dozing = false;
                const clipOpts = kind === 'sulk' ? { face: 'left' } : kind === 'tilt' ? { rot: -9, sym: 'q' } : kind === 'wow' ? { sym: 'bang' } : {};
                for (const pet of troupe) startClip(pet, kind, dur, clipOpts);
            }
            syncTimer();
            renderAll();
        },
        setPaused(on = true) {
            userPaused = Boolean(on);
            syncTimer();
        },
        /** 地上三只现在的横坐标，串门的客人靠它找空位 */
        positions: () => troupe.filter((a) => !a.dragging && !a.stackedOn).map((a) => a.x),
        /** 来客人了：离得最近、手上空着的一只转过去招手 */
        greet(x) {
            if (disposed || reducedMotion || isStageBusy()) return;
            const now = performance.now();
            const pet = [...troupe].sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
            markActivity();
            if (now < duetUntil) return;
            startClip(pet, 'wave', 1800, { face: x < pet.x ? 'left' : 'right' });
            spawnParticle('heart', actorCenterX(pet) - 6, actorHeadY(pet), { sway: 4, vy: -1.0, maxLife: 18 });
            syncTimer();
            renderAll();
        },
        /**
         * 借一只去和客人玩。借走期间御三家自己的小剧场停着，用完要 release。
         * 都忙着（吃东西、被拎着、打盹）时返回 null。
         * @param {number} x      客人的横坐标，借离得最近的
         * @param {string} [id]   指定要哪一只
         */
        borrow(x, id) {
            const now = performance.now();
            if (disposed || parked || reducedMotion || dozing || isStageBusy() || now < duetUntil) return null;
            const pet = troupe
                .filter((a) => (id ? a.id === id : !a.clipPose || now >= a.clipUntil || a.clipPose === 'walk'))
                .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
            if (!pet) return null;
            duetUntil = Infinity;
            const home = Math.abs(pet.x - x) < 70 ? getRestPositions()[pet.id] : pet.x;
            let walking = null;
            const stop = () => { clearInterval(walking); walking = null; };
            const free = () => !disposed && !parked && !dozing && !pet.dragging && !pet.stackedOn;
            const show = (pose, ms, face, extra) => {
                if (!free()) return;
                pet.seq = null;
                startClip(pet, pose, ms, { face, ...extra });
                syncTimer();
                renderAll();
            };
            const walk = (to, pace) => new Promise((resolve) => {
                stop();
                const goal = clampX(to);
                const step = pace === 'fast' ? 16 : 10;
                const move = () => {
                    const left = goal - pet.x;
                    if (!free() || Math.abs(left) < 2) {
                        stop();
                        if (free()) { pet.clipUntil = 0; renderAll(); }
                        resolve();
                        return;
                    }
                    pet.x += Math.sign(left) * Math.min(step, Math.abs(left));
                    renderAll();
                };
                if (Math.abs(goal - pet.x) >= 2) show('walk', 20000, goal > pet.x ? 'right' : 'left');
                walking = setInterval(move, TICK_MS);
            });
            return {
                id: pet.id,
                get x() { return pet.x; },
                free,
                walk,
                pose: show,
                squash() { if (free()) { playSeq(pet, [['squash', 2], ['tall', 1]]); renderAll(); } },
                hop(vy) { if (free()) { startBallistic(pet, 0, vy); ensurePhysicsLoop(); } },
                /** 另外两只在旁边看着 */
                crowd(pose, ms, face) {
                    for (const a of troupe) {
                        if (a !== pet && !a.dragging && !a.stackedOn && (!a.clipPose || performance.now() >= a.clipUntil)) startClip(a, pose, ms, { face });
                    }
                },
                async release() {
                    stop();
                    if (free() && Math.abs(pet.x - home) > 6) await walk(home);
                    if (free()) { pet.clipUntil = 0; separateGround(); renderAll(); }
                    duetUntil = performance.now() + 1500;
                },
            };
        },
        dozing: () => dozing,
        /** 正被拎着或飞在空中的那只在哪儿，没有就是 null */
        aloft() {
            const pet = troupe.find((a) => a.dragging || a.ballistic);
            return pet ? { id: pet.id, x: pet.x, held: pet.dragging } : null;
        },
        fx: (kind, x, y, extra = {}) => { if (!disposed) spawnParticle(kind, x, y, { vy: -1, maxLife: 18, ...extra }); },
        burst: (x, y, count) => { if (!disposed) burstConfetti(x, y, count); },
        /** 脚边扬起一小撮灰 */
        puff(x) {
            if (disposed) return;
            for (const side of [-1, -1, 1, 1]) {
                spawnParticle('dot', x + side * rand(4, 12), -7, {
                    vx: side * rand(0.5, 1.6), vy: rand(-1.1, -0.3), gravity: 0.05,
                    maxLife: 7, color: '#aab4c6', size: Math.random() < 0.5 ? 3 : 2,
                });
            }
        },
        stepTick(steps = 1) {
            if (disposed) return;
            for (let i = 0; i < steps; i += 1) onHeartbeat();
        },
        park(on = true) {
            if (disposed) return;
            parked = Boolean(on);
            if (parked) {
                clearTimeout(theaterTimer);
                theaterTimer = null;
                syncTimer();
                reclaimVram();
            } else {
                refreshStageWidth();
                if (particles.length > 0) fxDirty = true;
                syncTimer();
                scheduleTheater();
                renderAll();
            }
        },
        resume() {
            if (disposed || !parked) return;
            parked = false;
            refreshStageWidth();
            if (particles.length > 0) fxDirty = true;
            syncTimer();
            scheduleTheater();
            renderAll();
        },
        dispose() {
            disposed = true;
            if (tickTimer !== null) clearInterval(tickTimer);
            if (theaterTimer !== null) clearTimeout(theaterTimer);
            if (demoLoopTimer !== null) clearInterval(demoLoopTimer);
            if (physRaf) win.cancelAnimationFrame?.(physRaf);
            for (const id of pendingTimers) clearTimeout(id);
            pendingTimers.clear();
            reclaimVram();
            for (const fn of cleanups) {
                try {
                    fn();
                } catch {
                    /* 忽略 */
                }
            }
            fxCanvas.remove();
            for (const a of troupe) a.el?.remove();
        },
    };
}

/* 串门的小宠物（visitorsprites.js / visitorpets.js）用同一套网格和画法 */
export { PX, CANVAS_W, CANVAS_H, L, SHARED_COLORS, drawLayers, inkScale };

export default { mountDualMascotStage };
