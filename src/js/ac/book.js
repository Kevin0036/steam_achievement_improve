/**
 * 成就收藏册 · 书本（翻页 + 悬停检视 + 新卡入册）
 *
 * 版式：一本摊开的集邮册，两种装订方式：
 *
 *   · 最新优先（右开本）：右页 = 当前这一页的正面（完整卡面），左页 = 下一叶的背面
 *     （游戏胶囊封面）。阅读方向跟着右页走；翻页时左页绕书脊向右转过去。
 *     按完成时间**正序**装订：第一页是 No.001，往后编号递增，最近完美通关的游戏在册子的最后。
 *     没有记忆页码时直接摊在最新一页。
 *
 *   · 顺序入册（默认，左开本）：扉页在左、第 1 页正面在右，翻页时右页绕书脊向左转过去。
 *     卡片按**完成时间先后**编号（新打完的接在最后；以前打完、后来才露面的插回它的日期，后面的编号顺延）。
 *     没有记忆页码时从扉页 / 第 1 页打开。
 *
 * 结构：每一「页」占一叶（leaf），一页放 1 张或 4 张卡（主题设置「单页卡片数量」）。
 *       最新优先时叶的正面是左页、背面是右页；顺序入册时正好相反。
 *       集邮册的内页是硬卡纸，所以这里刻意做成刚性翻转，再用明暗变化表现翻起与落下。
 *         · 最新优先：未翻的叶叠在左边，已翻的叶叠在右边；
 *           最底下右边垫扉页、左边垫「未完待续」。
 *         · 顺序入册：未翻的叶叠在右边，已翻的叶叠在左边；
 *           最底下左边垫扉页、右边垫「未完待续」。
 *       k 是**页码**，不是卡片数组下标。store 给的卡片在最新优先下按完成时间倒序（新的在前），
 *       在顺序入册下按完成时间正序（旧的在前）。
 *
 * 交互：
 *   · 鼠标悬停在卡片上 → 3D 检视（跟随指针倾斜 + 反光），离开回正；
 *   · 单击书页任意位置 → 翻一页，和滚轮一样不分卡片页、年份页、目录页；
 *     按钮类控件（换徽章、目录行）照常响应，不会顺带翻页；
 *   · 滚轮 → 按滚动距离翻页：一个事件最多折算一格，滚一格绝不会翻两页；
 *     几页可以同时在空中，页码当场更新，所以既跟手又看得到翻页的过程；
 *   · 点书签 / 向下拉书签 → 快速掠向离得最远的一端；
 *   · 键盘：卡片可聚焦，Enter / 空格 等同于单击。不绑定方向键。
 *
 * 新卡入册（introduce）：新全成就的游戏先空着卡槽，卡片背面朝上从书的正中浮现，
 *       翻到正面，再落进自己的卡槽。好几张时从最早的一张开始，一页一页往前收。
 *
 * 性能：只保留当前位置前后各两叶的 DOM（其余按需创建 / 回收），卡再多 DOM 也是这么几叶；
 *       指针事件统一委托在书页容器上，并按帧节流；入册动画只动 transform / opacity。
 */

import STR from './strings.js';
import { createBookCover } from './bookcover.js';
import { ARC, FORGE, createIntroGl, playArcIntro, playForgeIntro } from './introgl.js';
import { addRim } from './cardrim.js';
import { inspectCard, watchPull } from './inspect.js';
import { artImage, createCardBack, createCardFront, createCardStats, createSetsRule, formatSerial, formatSerialRange, frontArtUrls, setCardStats, startPageSparkles } from './cardview.js';
import { applyCoverEdit, flushCoverEdits, getBack, getFront, resetCover, setBack, setCoverOverrides, setFront } from './coveredit.js';
import { getTone, peekTone, toneToCss } from './tone.js';
import { createYearPage, normalizeSelection, openYearPicker, yearKeyOf, yearLabel } from './yearpages.js';
import { createTreePage, treeTypeName } from './treepage.js';
import { createYearIndex, createYearMonths } from './yearfill.js';
import { FIRE, HEAVY_LAND_AT, introTierOf, LIGHTNING, nextFastAct, peekFastAct, playFireIntro, playHeavyIntro, playLightningIntro, seatNudge, STANDARD, STANDARD_FLY_AT, STANDARD_LAND_AT } from './introfx.js';
import { createIntroSound } from './introsound.js';
import { playUpgrade, upgradeOrbCount, upgradeSteps, upgradeTimeline } from './upgradefx.js';
import { cardBeforeUpgrade } from './model.js';
import { createPetHouse } from './pethouse.js';

const TURN_MS = 1000; // 与 book.css 里的 --ac-turn 保持一致
const WHEEL_FLIGHT_MS = 540; // 滚轮翻页时每一页在空中飞多久：不挡操作，所以可以慢一点、看得清
const WHEEL_LAUNCH_GAP_MS = 90; // 连续滚动时两页的起飞间隔，决定快滚时书页掠过的密度
const WHEEL_CROSS_AT = 0.23; // 飞行曲线走到这个比例时书页正好立在书脊上（90°）
const WHEEL_STEP = 100; // 累计多少滚轮距离翻一页（Windows 上一格通常是 100 / 120）
const WHEEL_MAX_QUEUE = 1; // 正在翻的那页之外最多再欠一页：停手后书最多再翻一页就停
const RIFFLE_LEAVES = 16; // 书签快速翻阅时真正掠过的叶数：远跳时从全书均匀取样，末尾几叶连续
const RIFFLE_LEAVES_DENSE = 10; // 四卡一叶 8 张卡，同样的叶数负担是单卡的 4 倍，实测 10 叶才稳在 55 帧
const RIFFLE_TAIL = 3; // 最后这几叶必须是连续的，落定时才接得上终点
const RIFFLE_TURN_MS = 560; // 起步和收尾时每一叶掠过的时间
const RIFFLE_FAST_TURN_MS = 400; // 中段最快的那几叶：飞得快，空中同时叠着的整页就少，显卡压力主要在这里
const RIFFLE_STAGGER_MS = 44; // 中段相邻两叶的起翻间隔，两头会慢下来
const RIFFLE_STAGGER_DENSE_MS = 70; // 四卡叶数少，间隔拉开，总时长和单卡差不多
const RIFFLE_WAIT_MS = 260; // 起翻前最多等图这么久，再久拉书签就有延迟感了
const RIFFLE_FULL_TAIL = 3; // 末尾这么多叶保留完整效果：减速收尾看得清，落定后也要和真实页面一模一样
const RIFFLE_FAST_PEAK = 0.6; // 速度到了这个程度的叶算「高速段」，再去掉投影
const RIFFLE_EAGER = 3; // 先建好这么多叶就起翻，其余的边翻边建，否则四卡时主线程要卡半秒多
const RIFFLE_CROSS_AT = 0.38; // 同 WHEEL_CROSS_AT，书签翻阅用的曲线不同
const KEEP_BEHIND = 2;
const KEEP_AHEAD = 2;
const TILT_X = 11; // 上下最大倾角（deg）
const TILT_Y = 14; // 左右最大倾角（deg）
const FILM_TILT_X = 4.4;
const FILM_TILT_Y = 5;

/** 书口年份索引：一列最多放这么多个标签，再多就折叠成「…」；尺寸单位都是 cqh */
const TAB_MAX = 12;
const TAB_EDGE = 4;
const TAB_PITCH_MAX = 12;
const TAB_HEIGHT_MAX = 7.2;

/** 封面取景：悬停后长按右键多久进入编辑器；按住期间指针允许的抖动 */
const COVER_HOLD_MS = 560;
const COVER_HOLD_SLOP = 8;
/** 编辑器里每累计多少滚轮距离缩放一档（Windows 上一格通常是 100 / 120） */
const COVER_ZOOM_STEP = 100;

/** 单页一张时，一次最多给这么多张新卡播入册动画（最新的几张），再多的直接放进册子 */
const MAX_INTRO = 3;
/** 重新入册时卡片往哪儿离场：和这一档入册的开场对上（见 introfx.js） */
const REPLAY_EXIT = Object.freeze({ fast: 'up', heavy: 'down', standard: 'center' });
/** 单页一张时的卡槽高度（cqh），入册动画用它把长度单位换算回卡片尺度 */
const SLOT_HEIGHT_CQH = 74;
/** 卡片插画在卡面上露出部分的宽高比，供取色时裁出同一块区域 */
const ART_VISIBLE_RATIO = 1.25;

const TURN_PULL = 3; // 翻页时外沿被手拽着往上翘的角度（deg），翻到一半最明显
const TURN_EASE = 'cubic-bezier(0.55, 0.05, 0.25, 1)'; // 同 tokens.css 的 --ac-ease-page

/**
 * 一叶从 from 翻到 to（度）。中途带一点斜切：靠书脊的边钉住，外沿被拽着先走，
 * 看起来是捏着书角翻过去的，而不是一块硬板在转。只多几个关键帧，不多任何图层。
 */
function leafFrames(from, to, pull) {
    const frames = [];
    for (let i = 0; i <= 10; i += 1) {
        const p = i / 10;
        const lift = Math.sin(Math.PI * p) * pull * (to < 0 || from < 0 ? -1 : 1);
        frames.push({ transform: `rotateY(${(from + (to - from) * p).toFixed(3)}deg) skewY(${lift.toFixed(3)}deg)` });
    }
    return frames;
}

function el(doc, tag, className, attrs) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
        for (const [key, value] of Object.entries(attrs)) {
            if (value == null || value === false) continue;
            if (key === 'text') node.textContent = value;
            else node.setAttribute(key, value === true ? '' : String(value));
        }
    }
    return node;
}

/** 固定的两块纸边只在翻页时更新：总厚度按对数压缩，左右两侧按实际叶数占比线性切分。 */
function setBlockDepth(block, leaves, total) {
    const key = `${leaves}/${total}`;
    if (block.dataset.leavesKey === key) return;
    block.dataset.leavesKey = key;
    block.dataset.leaves = String(leaves);
    const totalDepth = Math.min(2.6, Math.max(0.8, 0.42 * Math.log2(total + 1)));
    const ratio = total > 0 ? leaves / total : 0;
    const width = Math.max(0.25, totalDepth * ratio);
    block.style.setProperty('--block-depth', `${width.toFixed(4)}cqh`);
    block.style.setProperty('--block-bottom', `${(0.3 + width * 0.11).toFixed(4)}cqh`);
}

/**
 * @param {HTMLElement} container
 * @param {object} options
 * @param {Array}  options.cards  最新优先：按**完成时间倒序**；顺序入册：按**完成时间正序**
 * @param {object} [options.owner] { persona, avatar }
 * @param {number} [options.perPage] 每页卡片数：1（默认）或 4
 * @param {'newest'|'sequential'} [options.binding] 装订方式，默认 sequential（顺序入册）
 * @param {boolean} [options.showStats] 扉页是否显示收藏卡 / 金杯 / 银杯统计，默认 true
 * @param {boolean} [options.yearPages] 按完成年份分组，每组前插入四页：月份足迹、年份页、年度最爱、本年目录
 * @param {() => boolean} [options.introSound] 入册时是否播音效；每次入册时才读，改设置不用重建册子
 * @param {() => ?string} [options.introFastStyle] 指定快速通关的演出（'lightning' 或 'fire'），预览用；不传时两种轮流
 * @param {boolean} [options.yearTree] 用年度之树代替月份足迹（默认关闭）；页面层已用 TREE_FEATURE 收起这一项
 * @param {number|Record<string, number>} [options.yearTargets] 每年期望达成的全成就目标（数字 = 统一目标）
 * @param {boolean} [options.yearIndex] 书口显示年份索引标签，点击跳到那一年的年份页
 * @param {Record<string, {badges: Array, banners: Array}>} [options.yearSelections] 年份页已选槽位
 * @param {(yearKey: string, selection: object) => void} [options.onYearChange] 用户改完某年的槽位
 * @param {{page?: number, appid?: number|null}} [options.initial] 上次看到的页（优先按 appid 锚定）
 * @param {(position: {page: number, appid: number|null}) => void} [options.onPage] 每次翻页停稳后回调
 * @param {boolean} [options.readOnly] 只读模式：关闭封面编辑器与年份页选择器（借阅室）
 * @param {Record<number, {front?: object, back?: object}>} [options.coverOverrides] 快照里的封面取景
 * @param {boolean} [options.startClosed] 打开时停在合上的封面；没给时直接摊开
 * @param {() => ('wall'|'foil')} [options.coverStyle] 封面样式；设置改了以后调 refreshCover()
 * @param {?{name?: string, sprites: Record<string, string>, credit?: string, lines?: string[]}} [options.petHouse]
 *        装了桌宠插件时传入：「未完待续」换成成就小屋（pethouse.js）；不传保持原样
 * @returns {{ destroy(): void, turn(dir: 1|-1): void, goTo(index: number): void,
 *             updateCard(appid: number, card: object, options?: {deferYearRegroup?: boolean}): boolean,
 *             replaceCards(cards: Array, options?: {keepAppid?: number|null, atStart?: boolean}): void,
 *             introduce(cards: Array, appids: number[]): Promise<boolean>,
 *             get cards(): Array, get index(): number, get page(): number,
 *             get pageCount(): number, get yearSelections(): object,
 *             get position(): {page: number, appid: number|null} }}
 */
export function createBook(container, { cards, owner = {}, perPage: requestedPerPage = 1, binding = 'sequential', showStats = true, yearPages = false, yearTree = false, yearTargets = null, yearIndex = false, yearSelections = null, introSound = null, introFastStyle = null, onYearChange = null, initial = null, onPage = null, readOnly = false, coverOverrides = null, petHouse = null, startClosed = false, coverStyle = () => 'wall' }) {
    const doc = container.ownerDocument;
    const win = doc.defaultView;
    const perPage = Number(requestedPerPage) === 4 ? 4 : 1;
    const sequential = binding === 'sequential';
    let list = cards.slice(); // Own the array: updateCard must not mutate the page's cached view.
    let n = list.length;
    let yearMode = !!yearPages;
    /** 年度之树是保留的旧路径；默认跨页前后是月份足迹和本年目录 */
    const treeMode = yearMode && !!yearTree;
    const fillMode = yearMode && !treeMode;
    const tabsMode = yearMode && !!yearIndex;
    /** 每年的目标款数：可以传一个数（所有年份统一）或按年份的对象 */
    const targetFor = (key) => {
        const raw = typeof yearTargets === 'number' ? yearTargets : (yearTargets?.[key] ?? yearTargets?.default);
        const value = Math.round(Number(raw));
        return Number.isFinite(value) && value > 0 ? Math.min(999, value) : 12;
    };
    /** 年份键 → 3 个徽章槽 + 3 个横幅槽；没选过的年份按空槽处理 */
    const yearSel = {};
    for (const [key, value] of Object.entries(yearSelections ?? {})) {
        if (key === 'unknown') continue;
        yearSel[key] = normalizeSelection(value);
    }
    const selectionFor = (key) => yearSel[key] ?? normalizeSelection(null);
    const reduceMotion = win.matchMedia?.('(prefers-reduced-motion: reduce)');

    /* 分页与分叶：每一年会在第一张卡前插入手账，所以「叶」不再等于「卡片页」。
       年份页与年度最爱左右相对，各占一叶；这两叶的另一面是月份足迹和本年目录。
       sections 按阅读顺序（无年份的最前，然后年份升序）；
       pageEntries 是卡片页，承载编号与槽位；
       leafPlan 是每一叶的两面（cards / year / annual / yearmonths / yearindex）。 */
    let sections = [];
    let pageEntries = [];
    let leafPlan = [];
    let leafTotal = 0;
    let pageByIndex = new Map();
    let spreadByIndex = new Map();
    /** 有年份的章节（按年份升序）：树页的轮转次序、书口索引都用它 */
    let yearEntries = [];

    /** 对开页总数 = 叶数；扉页 /「未完待续」不算 */
    const pageCount = () => leafTotal;

    function buildPagination() {
        const order = [];
        if (!yearMode) {
            const indices = list.map((_, i) => i);
            order.push({ key: 'all', known: false, indices: sequential ? indices : indices.reverse() });
        } else {
            const buckets = new Map();
            for (let i = 0; i < n; i += 1) {
                const key = yearKeyOf(list[i]);
                if (!buckets.has(key)) buckets.set(key, []);
                buckets.get(key).push(i);
            }
            const keys = [...buckets.keys()].sort((a, b) => {
                if (a === 'unknown') return -1;
                if (b === 'unknown') return 1;
                return Number(a) - Number(b);
            });
            for (const key of keys) {
                const bucket = buckets.get(key);
                // 最新优先的 list 是完成时间倒序，页内再倒回来才是正序；顺序入册本来就是正序
                order.push({ key, known: key !== 'unknown', indices: sequential ? bucket : [...bucket].reverse() });
            }
        }

        sections = [];
        pageEntries = [];
        leafPlan = [];
        pageByIndex = new Map();
        spreadByIndex = new Map();

        let serial = 0;
        for (const raw of order) {
            const section = { key: raw.key, known: raw.known, cards: raw.indices, pages: [] };
            for (let at = 0; at < raw.indices.length; at += perPage) {
                const chunk = raw.indices.slice(at, at + perPage);
                const page = {
                    section,
                    cards: chunk,
                    serialFrom: serial + 1,
                    serialTo: serial + chunk.length,
                };
                serial += chunk.length;
                page.folio =
                    perPage === 1 ? formatSerial(page.serialFrom) : formatSerialRange(page.serialFrom, page.serialTo);
                pageEntries.push(page);
                section.pages.push(page);
            }
            sections.push(section);
        }

        const frontView = sequential ? 'full' : 'covers';
        const backView = sequential ? 'covers' : 'full';
        for (const section of sections) {
            section.pages.forEach((page, pi) => {
                if (section.known && pi === 0) {
                    // 年份页占左页、年度最爱占右页，各用一叶
                    if (fillMode) {
                        // 足迹在跨页之前、目录在跨页之后：两种装订方向都让目录挨着这一年的第一张卡
                        leafPlan.push(
                            sequential
                                ? { front: { kind: 'yearmonths', section }, back: { kind: 'year', section } }
                                : { front: { kind: 'yearmonths', section }, back: { kind: 'annual', section } },
                            sequential
                                ? { front: { kind: 'annual', section }, back: { kind: 'yearindex', section } }
                                : { front: { kind: 'year', section }, back: { kind: 'yearindex', section } },
                        );
                    } else if (sequential) {
                        // 以下是保留的年度之树路径（TREE_FEATURE），另一面留空页
                        leafPlan.push(
                            { front: { kind: 'tree', section }, back: { kind: 'year', section } },
                            { front: { kind: 'annual', section }, back: { kind: 'blank' } },
                        );
                    } else {
                        leafPlan.push(
                            { front: { kind: 'blank' }, back: { kind: 'annual', section } },
                            { front: { kind: 'year', section }, back: { kind: 'tree', section } },
                        );
                    }
                }
                leafPlan.push({
                    front: { kind: 'cards', page, view: frontView },
                    back: { kind: 'cards', page, view: backView },
                });
            });
        }
        leafTotal = leafPlan.length;

        leafPlan.forEach((spec, li) => {
            for (const side of ['front', 'back']) {
                const face = spec[side];
                if (face.kind !== 'cards') continue;
                for (const index of face.page.cards) {
                    if (!pageByIndex.has(index)) pageByIndex.set(index, face.page);
                    if (face.view === 'full') spreadByIndex.set(index, sequential ? li : li + 1);
                }
            }
        });

        // 每年的年份页落在哪一叶的哪一面：书口索引要跳到的对开页 = 叶号 +（背面才 +1）
        const yearFaceAt = new Map();
        leafPlan.forEach((spec, li) => {
            for (const side of ['front', 'back']) {
                const face = spec[side];
                if (face.kind === 'year' && !yearFaceAt.has(face.section.key)) {
                    yearFaceAt.set(face.section.key, { leaf: li, side });
                }
            }
        });
        // 月份足迹都在某一叶的正面：两种装订方向下，正面露出来的对开页号都等于叶号
        const monthsLeafOf = new Map();
        leafPlan.forEach((spec, li) => {
            if (spec.front.kind === 'yearmonths') monthsLeafOf.set(spec.front.section.key, li);
        });
        yearEntries = sections
            .filter((section) => section.known)
            .map((section, order) => {
                const face = yearFaceAt.get(section.key);
                return {
                    key: section.key,
                    section,
                    order,
                    count: section.cards.length,
                    spread: face ? face.leaf + (face.side === 'back' ? 1 : 0) : 0,
                    months: monthsLeafOf.get(section.key) ?? null,
                };
            });
    }

    buildPagination();

    const clampLeaf = (value) => Math.max(0, Math.min(leafTotal, Math.trunc(Number(value)) || 0));
    const faceSpec = (leafIndex, side) => leafPlan[leafIndex]?.[side] ?? null;
    /** 当前对开页左边那一页最靠前的一张卡（没有卡片页时返回 -1） */
    function firstCardAtSpread(spread) {
        const probes = sequential
            ? [
                  [spread - 1, 'back'],
                  [spread, 'front'],
              ]
            : [
                  [spread, 'front'],
                  [spread - 1, 'back'],
              ];
        for (const [li, side] of probes) {
            const spec = faceSpec(li, side);
            if (spec?.kind === 'cards' && spec.page.cards.length > 0) return spec.page.cards[0];
        }
        return -1;
    }
    const spreadOfIndex = (index) => spreadByIndex.get(index) ?? 0;
    /**
     * 找回「这张卡排在最前面」的那一开，和 currentPosition() 记位置的口径一致。
     * 单页一张时同一张卡正反两面各占一开，只按卡找会差一页，每次重开都往回退一点。
     */
    function spreadLedBy(index, hint = null) {
        const at = clampLeaf(spreadOfIndex(index));
        const near = [at, at - 1, at + 1].map(clampLeaf);
        if (Number.isFinite(hint)) near.unshift(clampLeaf(hint));
        return near.find((spread) => firstCardAtSpread(spread) === index) ?? at;
    }

    /** 当前对开页露出的年份 / 年度最爱 / 年度之树（左右可能同时有；没有就返回空数组） */
    function specialFacesAtSpread(spread) {
        const probes = sequential
            ? [
                  [spread - 1, 'back'],
                  [spread, 'front'],
              ]
            : [
                  [spread, 'front'],
                  [spread - 1, 'back'],
              ];
        const faces = [];
        for (const [li, side] of probes) {
            const spec = faceSpec(li, side);
            if (['year', 'annual', 'tree', 'yearmonths', 'yearindex'].includes(spec?.kind)) faces.push(spec);
        }
        return faces;
    }

    // 最新优先：左页显示第 k 叶的正面，右页显示第 k-1 叶的背面；k = leafTotal 时左边是「未完待续」
    // 顺序入册：左页显示第 k-1 叶的背面，右页显示第 k 叶的正面；k = leafTotal 时右边是「未完待续」
    // 没有记忆时：最新优先摊在最新一页；顺序入册从扉页 / 第 1 页开始（翻页提示在扉页上）
    let k = sequential ? 0 : pageCount();
    {
        // 上次看到的那一页：appid 优先（换每页数量 / 卡片重排后仍然落在同一张卡上），页码兜底
        const found = initial?.appid != null ? list.findIndex((c) => c.appid === initial.appid) : -1;
        if (found >= 0) k = spreadLedBy(found, initial.page);
        else if (Number.isFinite(initial?.page)) k = clampLeaf(initial.page);
    }
    let busy = false;
    let disposed = false;
    const leaves = new Map();
    const timers = new Set();
    const animations = new Set();
    /** 封面取景编辑器（同一时间只有一个）；coverHold 是「右键按住」的计时器 */
    let coverEditor = null;
    let coverHold = null;
    let inspection = null;
    let cancelDrag = null;
    /** 滚轮：累计的滚动距离，以及排队等着翻的页（+1 向前 / -1 向后） */
    let wheelAccum = 0;
    let wheelQueue = [];
    let wheelPumping = false;
    /** 这一轮滚轮翻页的状态，见 launchLeaf；flying 是此刻在空中的叶 */
    let flight = null;
    const flying = new Set();
    /** 入册音效：第一次入册时才创建 */
    let introAudio = null;
    /** 火和电的显卡画布：undefined = 还没试过，null = 这台机器用不了 */
    let introGl;
    /** 书签正在被拉住 / 正在播放快速翻阅 */
    let pull = null;
    let riffleStage = null;
    /** 书口年份索引上一帧的布局签名（没变就不重建按钮） */
    let tabSignature = '';

    /** 还没入册的新卡（卡槽先空着，等入册动画） */
    let hidden = new Set();
    let introducing = false;
    /** 入册动画期间来的整册重排，等动画播完再做 */
    let deferredCards = null;
    /** 入册动画的 resolve：书被销毁时用它告诉调用方「没播完」 */
    let finishIntro = null;
    /** 正在演（或最近演完）的那一场，后来的排在它后面 */
    let onStage = null;

    /* ── 骨架 ─────────────────────────────────────────────────────────── */

    const album = el(doc, 'div', 'ac-album', { role: 'region', 'aria-label': STR.book.label, tabindex: '-1' });
    const book = el(doc, 'div', 'ac-book', { 'data-per-page': String(perPage), 'data-binding': binding });
    if (readOnly) {
        book.classList.add('ac-book--readonly');
        // 只读册子不读访客本机的取景记录：没有快照取景时也显式置空
        setCoverOverrides(coverOverrides && typeof coverOverrides === 'object' ? coverOverrides : {});
    } else if (coverOverrides) {
        setCoverOverrides(coverOverrides);
    }
    const ribbon = el(doc, 'div', 'ac-book__ribbon', {
        role: 'button',
        tabindex: '0',
        title: STR.book.bookmark,
        'aria-label': STR.book.bookmark,
    });
    const board = el(doc, 'div', 'ac-book__board', { 'aria-hidden': 'true' });
    const leftBlock = el(doc, 'div', 'ac-book__block ac-book__block--left', { 'aria-hidden': 'true' });
    const rightBlock = el(doc, 'div', 'ac-book__block ac-book__block--right', { 'aria-hidden': 'true' });
    const pages = el(doc, 'div', 'ac-book__pages');
    const live = el(doc, 'div', 'ac-sr-only', { 'aria-live': 'polite' });
    const tabStrips = tabsMode
        ? {
              left: el(doc, 'div', 'ac-book__tabs ac-book__tabs--left'),
              right: el(doc, 'div', 'ac-book__tabs ac-book__tabs--right'),
          }
        : null;

    let titleStats = null;
    let house = null; // 成就小屋：只有传了 petHouse 才有
    const titlePage = buildTitlePage();
    const endPage = buildEndPage();
    pages.append(titlePage, endPage);
    renderTitleStats();
    book.append(ribbon, board, leftBlock, rightBlock, pages);
    if (tabStrips) {
        tabStrips.left.addEventListener('click', onTabClick);
        tabStrips.right.addEventListener('click', onTabClick);
        book.append(tabStrips.left, tabStrips.right);
    }
    album.append(book, live);
    container.append(album);

    function paper(face) {
        face.append(el(doc, 'div', 'ac-page__paper', { 'aria-hidden': 'true' }));
    }

    function shade(face) {
        face.append(el(doc, 'div', 'ac-page__shade', { 'aria-hidden': 'true' }));
    }

    /** 扉页统计里的一格：数值 + 小标签；金杯 / 银杯带一枚奖杯图标 */
    function titleStat(kind, label) {
        const cell = el(doc, 'div', `ac-title__stat ac-title__stat--${kind}`);
        const main = el(doc, 'div', 'ac-title__stat-main');
        if (kind !== 'cards') main.append(el(doc, 'i', 'ac-title__trophy', { 'aria-hidden': 'true' }));
        const value = el(doc, 'b', null, { text: kind === 'cards' ? String(n) : '—' });
        main.append(value);
        cell.append(main);
        cell.append(el(doc, 'span', 'ac-title__stat-label', { text: label }));
        return { cell, value };
    }

    /** 扉页：最新优先在右边，顺序入册在左边 */
    function buildTitlePage() {
        const page = el(doc, 'div', `ac-page ac-page--${sequential ? 'left' : 'right'} ac-page--base ac-page--title`);
        paper(page);
        const box = el(doc, 'div', 'ac-title');
        box.append(el(doc, 'div', 'ac-title__badge', { 'aria-hidden': 'true' }));
        box.append(el(doc, 'div', 'ac-title__name', { text: STR.book.title }));
        box.append(el(doc, 'div', 'ac-title__sub', { text: STR.book.subtitle }));
        box.append(el(doc, 'div', 'ac-title__rule', { 'aria-hidden': 'true' }));
        if (owner.persona) {
            const who = el(doc, 'div', 'ac-title__owner');
            if (owner.avatar) who.append(artImage(doc, owner.avatar, 'ac-title__avatar'));
            who.append(el(doc, 'span', null, { text: owner.persona }));
            box.append(who);
        }

        const stats = el(doc, 'div', 'ac-title__stats');
        if (showStats) {
            const cards = titleStat('cards', STR.book.statsCards);
            const gold = titleStat('gold', STR.book.statsGold);
            const silver = titleStat('silver', STR.book.statsSilver);
            stats.append(
                cards.cell,
                el(doc, 'i', 'ac-title__stats-sep', { 'aria-hidden': 'true' }),
                gold.cell,
                el(doc, 'i', 'ac-title__stats-sep', { 'aria-hidden': 'true' }),
                silver.cell,
            );
            titleStats = { root: stats, cards, gold, silver };
            box.append(stats);
        }

        page.append(box);
        // 顺序入册从扉页开始翻，翻页提示放在这里
        if (sequential && n > 0) page.append(el(doc, 'div', 'ac-page-hint', { text: readOnly ? STR.book.hintReadOnly : STR.book.hint }));
        shade(page);
        return page;
    }

    /** 「未完待续」：最新优先在左边，顺序入册在右边 —— 下一款打满的游戏就收在它前面 */
    function buildEndPage() {
        const page = el(doc, 'div', `ac-page ac-page--${sequential ? 'right' : 'left'} ac-page--base ac-page--end`);
        paper(page);
        if (petHouse?.sprites) {
            house = createPetHouse(doc, { cards: list, pet: petHouse });
            page.classList.add('ac-page--house');
            page.append(house.node);
            shade(page);
            return page;
        }
        const box = el(doc, 'div', 'ac-end');
        box.append(el(doc, 'div', 'ac-end__mark', { 'aria-hidden': 'true' }));
        box.append(el(doc, 'div', 'ac-end__title', { text: STR.book.endTitle }));
        box.append(el(doc, 'div', 'ac-end__desc', { text: STR.book.endDesc }));
        page.append(box);
        // 最新优先默认摊在最新一页，「未完待续」就在左手边，提示放这里第一眼能看到
        if (!sequential && n > 0) page.append(el(doc, 'div', 'ac-page-hint', { text: readOnly ? STR.book.hintReadOnly : STR.book.hint }));
        shade(page);
        return page;
    }

    /** 扉页统计：册内卡片总数 + 所有卡片的金杯 / 银杯合计（未统计的显示 —，不猜 0） */
    function renderTitleStats() {
        if (!titleStats) return;
        let gold = 0;
        let silver = 0;
        let goldKnown = false;
        let silverKnown = false;
        for (const card of list) {
            if (Number.isFinite(card.rare)) {
                gold += card.rare;
                goldKnown = true;
            }
            if (Number.isFinite(card.common)) {
                silver += card.common;
                silverKnown = true;
            }
        }
        titleStats.cards.value.textContent = String(n);
        titleStats.gold.value.textContent = goldKnown ? String(gold) : '—';
        titleStats.silver.value.textContent = silverKnown ? String(silver) : '—';
        titleStats.root.setAttribute('aria-label', STR.book.statsLabel(n, goldKnown ? gold : null, silverKnown ? silver : null));
    }

    /**
     * side 是叶的面；view 决定画卡正面还是胶囊封面。
     * 最新优先：front 落在左页（封面）、back 落在右页（完整卡面）；
     * 顺序入册正好相反。年份页拆分叶时两面可以是不同的 view。
     */
    function buildCard(i, side, view, lite = false, printDust = false) {
        const card = list[i];
        const faceUp = view === 'full';
        const node = el(doc, 'div', 'ac-card', {
            role: 'button',
            tabindex: '-1',
            'data-side': side,
            'data-index': String(i),
            'data-appid': String(card.appid),
            'aria-keyshortcuts': 'Enter Space',
            'aria-description': STR.inspect.open,
            'aria-label': faceUp ? STR.card.front(card.name) : STR.card.back(card.name),
        });
        const tilt = el(doc, 'div', 'ac-card__tilt');
        tilt.append(faceUp ? createCardFront(doc, card, { owner, lite, printDust }) : createCardBack(doc, card, { lite }));
        if (!lite) node.append(el(doc, 'div', 'ac-card__shadow', { 'aria-hidden': 'true' }));
        node.append(tilt);
        return node;
    }

    /** 用户挑完槽位：写回内存、通知展示层，并把这一年的正反两面重画 */
    function refreshYearFaces(yearKey) {
        for (const [li, leaf] of leaves) {
            const spec = leafPlan[li];
            for (const side of ['front', 'back']) {
                const target = spec[side];
                if (!target || (target.kind !== 'year' && target.kind !== 'annual')) continue;
                if (target.section.key !== yearKey) continue;
                const face = leaf.querySelector(`.ac-leaf__face--${side}`);
                if (!face) continue;
                face.replaceChildren();
                fillFace(face, target, side);
                // 换完槽位就地重画：大红章不再重盖、插袋不再反光（邮戳照样补盖）
                face.dataset.quiet = '';
            }
        }
        syncYearFocus();
    }

    function openPicker(yearKey, section, mode, slot) {
        if (disposed) return;
        openYearPicker({
            doc,
            host: album,
            mode,
            yearKey,
            slot,
            games: section.cards.map((i) => list[i]),
            selection: selectionFor(yearKey),
            onChange: (next) => {
                yearSel[yearKey] = next;
                try {
                    onYearChange?.(yearKey, next);
                } catch {
                    /* 展示层写缓存失败不影响当前页面 */
                }
                refreshYearFaces(yearKey);
            },
        });
    }

    function fillFace(face, spec, side, lite = false, printDust = false) {
        paper(face);
        if (spec.kind === 'blank') {
            face.classList.add('ac-page--blank');
            shade(face);
            return;
        }
        if (spec.kind === 'year' || spec.kind === 'annual') {
            face.append(
                createYearPage(doc, {
                    mode: spec.kind,
                    yearKey: spec.section.key,
                    games: spec.section.cards.map((i) => list[i]),
                    selection: selectionFor(spec.section.key),
                    onPick: readOnly ? null : (mode, slot) => openPicker(spec.section.key, spec.section, mode, slot),
                }),
            );
            shade(face);
            return;
        }
        if (spec.kind === 'yearmonths') {
            face.append(
                createYearMonths(doc, {
                    yearKey: spec.section.key,
                    year: yearLabel(spec.section.key),
                    games: spec.section.cards.map((i) => list[i]),
                    indices: spec.section.cards,
                    onJump: jumpToCard,
                }),
            );
            shade(face);
            return;
        }
        if (spec.kind === 'yearindex') {
            face.append(
                createYearIndex(doc, {
                    yearKey: spec.section.key,
                    year: yearLabel(spec.section.key),
                    entries: spec.section.pages.flatMap((page) =>
                        page.cards.flatMap((index, position) =>
                            index == null
                                ? []
                                : [{ index, serial: formatSerial(page.serialFrom + position), game: list[index] }],
                        ),
                    ),
                    onJump: jumpToCard,
                }),
            );
            shade(face);
            return;
        }
        if (spec.kind === 'tree') {
            const entry = yearEntries.find((item) => item.key === spec.section.key);
            face.append(
                createTreePage(doc, {
                    yearKey: spec.section.key,
                    year: yearLabel(spec.section.key),
                    games: spec.section.cards.map((i) => list[i]),
                    target: targetFor(spec.section.key),
                    index: entry?.order ?? 0,
                }),
            );
            shade(face);
            return;
        }

        const page = spec.page;
        face.classList.add('ac-page--cards');
        for (let s = 0; s < perPage; s += 1) {
            const slot = el(doc, 'div', 'ac-slot', { 'data-slot': String(s) });
            const index = page.cards[s];
            if (index != null) {
                slot.dataset.index = String(index);
                slot.append(buildCard(index, side, spec.view, lite, printDust));
                // 待入册的卡单独藏起来（一页里其余已入册的卡照常显示）
                if (hidden.has(list[index].appid)) slot.setAttribute('data-incoming', '');
            } else {
                slot.classList.add('ac-slot--empty');
            }
            face.append(slot);
        }
        // 整页一层的透明护卡膜（遮罩在 CSS 里只留窗口，反光带是里面唯一的子节点）。
        // 简化叶 / 高速叶完全不建；html[data-ac-film="off"] 时由 CSS 隐藏
        if (!lite) {
            const film = el(doc, 'div', 'ac-page__film', { 'aria-hidden': 'true' });
            film.append(el(doc, 'i', 'ac-film__band'));
            face.append(film);
        }
        // 编号按页序连续：第 1 页是 No.001，往后递增；年份分页不会让一页跨年
        face.append(el(doc, 'div', 'ac-page__folio', { text: page.folio, 'aria-hidden': 'true' }));
        shade(face);
    }

    /** leaf 的哪一面落在左页 / 右页，跟着装订方向走 */
    const pageSideOf = (side) =>
        sequential ? (side === 'front' ? 'right' : 'left') : side === 'front' ? 'left' : 'right';

    function buildFace(leafIndex, side, lite = false) {
        const spec = faceSpec(leafIndex, side);
        const face = el(doc, 'div', `ac-leaf__face ac-leaf__face--${side} ac-page ac-page--${pageSideOf(side)}`);
        const reading = !flight && leafIndex === (side === 'front' ? k : k - 1);
        fillFace(face, spec, side, lite, !reading);
        return face;
    }

    /** 不带翻面的平页，书签快速翻阅时用来盖住出发时的那一半对开页 */
    function buildFlatFace(leafIndex, side) {
        const spec = faceSpec(leafIndex, side);
        const face = el(doc, 'div', `ac-page ac-page--${pageSideOf(side)} ac-page--base`);
        fillFace(face, spec, side);
        return face;
    }

    function applyTone(root, card) {
        getTone(doc, card.appid, frontArtUrls(card.art), ART_VISIBLE_RATIO).then((tone) => {
            if (tone && !disposed) root.querySelector('.ac-cf')?.style.setProperty('--ac-tone', toneToCss(tone));
        });
    }

    /** lite：一闪而过的页，卡上不带星星和高光，底色只取缓存里现成的，不为它现场采样 */
    function buildLeaf(leafIndex, { lite = false } = {}) {
        const leaf = el(doc, 'div', 'ac-leaf', { 'data-index': String(leafIndex) });
        leaf.append(buildFace(leafIndex, 'front', lite), buildFace(leafIndex, 'back', lite));

        // 只有正面需要底色。滚动中先读缓存，落页后才补采样。
        for (const front of leaf.querySelectorAll('.ac-slot[data-index] .ac-cf')) {
            const slot = front.closest('.ac-slot');
            const card = list[Number(slot.dataset.index)];
            if (!lite && !flight) {
                applyTone(slot, card);
                continue;
            }
            const tone = peekTone(card.appid, frontArtUrls(card.art));
            if (tone) front.style.setProperty('--ac-tone', toneToCss(tone));
            else if (!lite) front.dataset.pendingTone = '';
        }
        return leaf;
    }

    /* ── 布局：维护可见窗口内的叶，设置叠放次序 ─────────────────────────── */

    // 滚动时下一叶已在窗口内。再远一叶留给空闲时间准备，避免和起翻在同一帧创建。
    let warmup = null;
    const useIdle = !!(win.requestIdleCallback && win.cancelIdleCallback);
    const stackOrder = i => 100 - (i < k ? k - 1 - i : i - k);

    function cancelWarmup() {
        if (warmup == null) return;
        if (useIdle) win.cancelIdleCallback(warmup);
        else win.clearTimeout(warmup);
        warmup = null;
    }

    function attachLeaf(i) {
        const leaf = buildLeaf(i);
        leaves.set(i, leaf);
        pages.append(leaf);
        return leaf;
    }

    function warmLeaf(i) {
        const run = flight;
        const page = k;
        const prepare = () => {
            warmup = null;
            if (disposed || flight !== run || page !== k || leaves.has(i)) return;
            const leaf = attachLeaf(i);
            leaf.toggleAttribute('data-turned', i < k);
            leaf.style.zIndex = String(stackOrder(i));
            for (const button of leaf.querySelectorAll('.ac-year button')) button.tabIndex = -1;
        };
        warmup = useIdle
            ? win.requestIdleCallback(prepare, { timeout: 55 })
            : win.setTimeout(prepare, 24);
    }

    function layout() {
        const total = pageCount();
        // 可见的两叶（k-1、k）+ 翻页时会被揭开的两叶（k-2、k+1）+ 前后各预载一叶
        const lo = Math.max(0, k - 1 - KEEP_BEHIND);
        const hi = Math.min(total - 1, k + KEEP_AHEAD);

        for (const [i, leaf] of leaves) {
            // 空中的叶等落定才回收；落点那一摞的顶叶也要留着，不然新页落下之前会露出空洞
            const held = flying.has(leaf) || i === flight?.rest;
            if ((i < lo || i > hi) && !held) {
                leaf.remove();
                leaves.delete(i);
            }
        }
        cancelWarmup();
        const laterIndex = flight ? (flight.dir > 0 ? k + KEEP_AHEAD : k - 1 - KEEP_BEHIND) : -1;
        for (let i = lo; i <= hi; i += 1) {
            if (leaves.has(i)) continue;
            if (i === laterIndex) warmLeaf(i);
            else attachLeaf(i);
        }

        for (const [i, leaf] of leaves) {
            const turned = i < k;
            leaf.toggleAttribute('data-turned', turned);
            // 左边一摞：第 k 叶在最上；右边一摞：第 k-1 叶在最上
            if (!flying.has(leaf)) leaf.style.zIndex = String(stackOrder(i));
            const visible = i === k || i === k - 1;
            leaf.toggleAttribute('data-visible', visible);
            // 正面在第 k 叶、背面在第 k-1 叶露出来；年份页的盖章动画按这个触发
            leaf.toggleAttribute('data-show-front', i === k);
            leaf.toggleAttribute('data-show-back', i === k - 1);
            // 一次只给正在阅读的两面开装饰层；连滚中间页不反复启停。
            const front = leaf.firstElementChild;
            const back = leaf.lastElementChild;
            front.toggleAttribute('data-reading', !flight && i === k);
            back.toggleAttribute('data-reading', !flight && i === k - 1);
            if (!flight && visible) {
                // 只在最终落页展开星点。刚翻走的卡保留原动画，按 CSS 暂停在原相位。
                startPageSparkles(i === k ? front : back);
                for (const node of leaf.querySelectorAll('.ac-cf[data-pending-tone]')) {
                    delete node.dataset.pendingTone;
                    const slot = node.closest('.ac-slot');
                    applyTone(slot, list[Number(slot.dataset.index)]);
                }
            }
            if (i !== k) delete leaf.querySelector('.ac-leaf__face--front')?.dataset.quiet;
            if (i !== k - 1) delete leaf.querySelector('.ac-leaf__face--back')?.dataset.quiet;
        }
        syncCardFocus();
        syncYearFocus();
        syncYearTabs();

        // 书口厚度：最新优先是左边越翻越薄、右边越翻越厚；顺序入册正好相反
        setBlockDepth(leftBlock, sequential ? k : total - k, total);
        setBlockDepth(rightBlock, sequential ? total - k : k, total);
        book.toggleAttribute('data-at-start', k === 0);
        book.toggleAttribute('data-at-end', k === total);
    }

    /** 只有摊开的两面上的卡能点、能抽出来、能用键盘选中（都看 tabIndex） */
    function syncCardFocus() {
        for (const [i, leaf] of leaves) {
            for (const card of leaf.querySelectorAll('.ac-card')) {
                const active = (card.dataset.side === 'front' && i === k) || (card.dataset.side === 'back' && i === k - 1);
                // 待入册的卡槽还是空的，别让键盘焦点落进去
                const next = active && !card.closest('.ac-slot[data-incoming]') ? 0 : -1;
                if (card.tabIndex !== next) card.tabIndex = next;
            }
        }
    }

    /** 年份页上的槽位按钮只有落在当前摊开的两面时才进入 Tab 顺序 */
    function syncYearFocus() {
        for (const [i, leaf] of leaves) {
            for (const side of ['front', 'back']) {
                const face = leaf.querySelector(`.ac-leaf__face--${side}`);
                if (!face) continue;
                const active = (side === 'front' && i === k) || (side === 'back' && i === k - 1);
                const next = active ? 0 : -1;
                for (const button of face.querySelectorAll('.ac-year button')) {
                    if (button.tabIndex !== next) button.tabIndex = next;
                }
            }
        }
    }

    /* ── 书口年份索引 ─────────────────────────────────────────────────────── */

    /** 当前摊开页属于哪一年（树页也算；扉页 / 未完待续这类没有年份的返回 null） */
    function currentYearKey() {
        const specials = specialFacesAtSpread(k);
        if (specials.length > 0) return specials[0].section.key;
        const index = firstCardAtSpread(k);
        if (index >= 0) return pageByIndex.get(index)?.section.key ?? null;
        return null;
    }

    /** 当前年份在 yearEntries 里的位置；在册子两端时给 -1 / length（标签全在已翻过的一侧） */
    function currentYearOrder() {
        const index = yearEntries.findIndex((entry) => entry.key === currentYearKey());
        if (index >= 0) return index;
        return k >= pageCount() ? yearEntries.length : -1;
    }

    /** 标签太多时只留下当前与首尾，其余折叠成「…」 */
    function visibleYearTabs(cur) {
        const total = yearEntries.length;
        if (total <= TAB_MAX) return yearEntries.map((_, i) => ({ i }));
        const anchor = Math.max(0, Math.min(total - 1, cur));
        let keep = new Set([0, total - 1, anchor]);
        const slots = (set) => {
            const list = [...set].sort((a, b) => a - b);
            let gaps = 0;
            for (let i = 1; i < list.length; i += 1) if (list[i] - list[i - 1] > 1) gaps += 1;
            return list.length + gaps;
        };
        for (let d = 1; d < total; d += 1) {
            const next = new Set([...keep, anchor - d, anchor + d].filter((i) => i >= 0 && i < total));
            if (slots(next) > TAB_MAX) break;
            keep = next;
        }
        const list = [...keep].sort((a, b) => a - b);
        const visible = [];
        list.forEach((i, k) => {
            if (k > 0 && i - list[k - 1] > 1) visible.push({ gap: [list[k - 1] + 1, i - 1] });
            visible.push({ i });
        });
        return visible;
    }

    function onTabClick(event) {
        const button = event.target.closest?.('.ac-book__tab');
        if (!button) return;
        jumpToYear(button.dataset.year);
    }

    /** 摊开到某一年的年份页（不播翻页动画，和书口标签的用法一致） */
    function jumpToYear(key) {
        if (inspection) return;
        if (!tabsMode || disposed || busy || introducing || coverEditor || riffleStage) return;
        uncover();
        const entry = yearEntries.find((item) => item.key === key);
        if (!entry) return;
        resetWheel();
        resetTilt();
        cancelCoverHold();
        k = clampLeaf(entry.spread);
        layout();
        announcePosition();
        notifyPage();
    }

    /** 年份标签：当前年份金色，翻过的年份在已翻过的那一侧，没翻的在另一侧 */
    function syncYearTabs() {
        if (!tabStrips) return;
        const cur = currentYearOrder();
        const visible = visibleYearTabs(cur);
        const signature = `${cur}|${visible
            .map((entry) => (entry.gap ? `g${entry.gap[0]}-${entry.gap[1]}` : entry.i))
            .join(',')}|${yearEntries.map((entry) => `${entry.key}:${entry.count}:${entry.spread}`).join(',')}`;
        if (signature === tabSignature) return;
        tabSignature = signature;

        if (yearEntries.length < 2) {
            tabStrips.left.replaceChildren();
            tabStrips.right.replaceChildren();
            return;
        }

        const pitch = Math.min(TAB_PITCH_MAX, (100 - TAB_EDGE * 2) / visible.length);
        const height = Math.min(TAB_HEIGHT_MAX, pitch * 0.82);
        // 年份少时整列在书口居中，别都挤在书头
        const top = (100 - visible.length * pitch) / 2;
        const focusYear = doc.activeElement?.closest?.('.ac-book__tab')?.dataset.year ?? null;
        const left = doc.createDocumentFragment();
        const right = doc.createDocumentFragment();

        visible.forEach((entry, i) => {
            const gap = !!entry.gap;
            const from = gap ? entry.gap[0] : entry.i;
            const to = gap ? entry.gap[1] : entry.i;
            const mid = gap ? Math.round((from + to) / 2) : entry.i;
            const item = yearEntries[mid];
            const year = String(item.key);
            const active = !gap && entry.i === cur;
            const button = el(doc, 'button', `ac-book__tab${gap ? ' ac-book__tab--gap' : ''}`, {
                type: 'button',
                'data-year': year,
                title: gap
                    ? STR.book.yearTabGap(String(yearEntries[from].key), String(yearEntries[to].key), to - from + 1)
                    : STR.book.yearTab(year, item.count) + (treeMode ? ` · ${treeTypeName(item.order)}` : ''),
                'aria-label': gap ? STR.book.yearTabGapJump(year) : STR.book.yearTabJump(year),
                'aria-current': active ? 'true' : null,
            });
            if (gap) button.append(el(doc, 'i', null, { 'aria-hidden': 'true' }));
            else button.append(el(doc, 'span', null, { text: year }));
            if (active) button.dataset.active = '';
            button.style.top = `${(top + i * pitch).toFixed(2)}cqh`;
            button.style.height = `${(gap ? height * 0.68 : height).toFixed(2)}cqh`;
            // 顺序入册：翻过的旧年份在左；最新优先从书末往回读，翻过的新年份在左
            const side = sequential ? (to < cur ? 'left' : 'right') : to > cur ? 'left' : 'right';
            (side === 'left' ? left : right).append(button);
        });

        tabStrips.left.replaceChildren(left);
        tabStrips.right.replaceChildren(right);
        if (focusYear) {
            const again =
                book.querySelector(`.ac-book__tab[data-year="${focusYear}"]`) ??
                book.querySelector('.ac-book__tab[data-active]');
            again?.focus({ preventScroll: true });
        }
    }

    /** 可见窗口整个重建（换了卡片顺序 / 跳到别处时） */
    function rebuild() {
        cancelInspection();
        coverEditor?.close(true);
        cancelFlight();
        for (const leaf of leaves.values()) leaf.remove();
        leaves.clear();
        layout();
    }

    /* ── 翻页 ─────────────────────────────────────────────────────────── */

    /** 第 spread 个对开页的右页：最新优先是上一叶的背面；顺序入册是这一叶的正面 */
    const rightFaceAt = (spread) =>
        sequential
            ? spread < pageCount()
                ? leaves.get(spread)?.querySelector('.ac-leaf__face--front')
                : endPage
            : spread > 0
              ? leaves.get(spread - 1)?.querySelector('.ac-leaf__face--back')
              : titlePage;
    /** 第 spread 个对开页的左页：最新优先是这一叶的正面；顺序入册是上一叶的背面 */
    const leftFaceAt = (spread) =>
        sequential
            ? spread > 0
                ? leaves.get(spread - 1)?.querySelector('.ac-leaf__face--back')
                : titlePage
            : spread < pageCount()
              ? leaves.get(spread)?.querySelector('.ac-leaf__face--front')
              : endPage;

    function later(fn, ms, localTimers) {
        const id = win.setTimeout(() => {
            timers.delete(id);
            localTimers?.delete(id);
            fn();
        }, ms);
        timers.add(id);
        localTimers?.add(id);
    }

    const wait = (ms) => new Promise((resolve) => later(resolve, ms));

    /**
     * 当前停在哪一页。appid 取当前摊开的左页上最靠前的一张卡；
     * 年份 / 年度最爱、扉页、「未完待续」这类没有卡片页的对开页只记页码。
     */
    function currentPosition() {
        const total = pageCount();
        const page = Math.min(openTo ?? k, total);
        if (specialFacesAtSpread(page).length > 0) return { page, appid: null };
        const index = firstCardAtSpread(page);
        return { page, appid: index >= 0 ? list[index].appid : null };
    }

    /** 小屋摊开时桌宠才动，翻走就暂停视频 */
    function syncHouse() {
        house?.setActive(!riffleStage && Math.min(k, pageCount()) >= pageCount());
    }

    /** 停在书的两端：下一步多半是合书，趁空把封面 / 封底拼好 */
    function warmCover() {
        const face = readOnly ? null : coverPast(-1) ?? coverPast(1);
        if (!face) return;
        later(() => {
            if (!disposed && !flight && !riffleStage && !introducing && (coverPast(-1) ?? coverPast(1)) === face) bookCover.warm(face);
        }, 260);
    }

    function notifyPage() {
        if (disposed) return;
        warmCover();
        syncHouse();
        try {
            onPage?.(currentPosition());
        } catch {
            /* 展示层回写出错不能影响翻页 */
        }
    }

    /** 播报当前页（左页）；返回这一页最靠前的那张卡 */
    function announcePosition() {
        const specials = specialFacesAtSpread(k);
        if (specials.length > 0) {
            live.textContent =
                specials.length > 1
                    ? `${STR.year.yearAria(specials[0].section.key)}，${STR.year.annualTitle}`
                    : specials[0].kind === 'year'
                      ? STR.year.yearAria(specials[0].section.key)
                      : specials[0].kind === 'annual'
                        ? `${STR.year.annualTitle} · ${specials[0].section.key}`
                        : specials[0].kind === 'yearmonths'
                          ? STR.yearFill.monthsAria(specials[0].section.key)
                          : specials[0].kind === 'yearindex'
                            ? STR.yearFill.indexAria(specials[0].section.key)
                            : STR.tree.pageAria(specials[0].section.key);
            return null;
        }
        const index = firstCardAtSpread(k);
        const card = index >= 0 ? list[index] : null;
        live.textContent = card ? `${formatPosition()} ${card.name}` : k >= pageCount() ? STR.book.endTitle : STR.book.title;
        return card;
    }

    /** 翻页动画的时长跟着这次翻页走（CSS 里的 --ac-turn 同时管翻转和明暗） */
    function setTurnDuration(ms) {
        if (ms === TURN_MS) album.style.removeProperty('--ac-turn');
        else album.style.setProperty('--ac-turn', `${ms}ms`);
    }

    /* ── 封面和封底：扉页再往前、最后一页再往后翻一页就把书合上 ─────────────────────────────── */

    const bookCover = createBookCover({
        doc, book, board, owner, showStats, sequential, reduceMotion, play, later,
        pageOf: (face) => (face === 'front' ? titlePage : endPage),
        blockOf: (side) => (side === 'left' ? leftBlock : rightBlock),
        behind: () => [pages, ...(tabStrips ? [tabStrips.left, tabStrips.right] : [])],
        coverStyle,
        getCards: () => list.filter((card) => !hidden.has(card.appid)), // 还没入册的卡先不上封面
        onRequestOpen: () => openCover(),
    });
    /** 卡片资料是一张一张补上来的：攒一会儿再重画封面 */
    let coverStale = false;
    function refreshCoverSoon() {
        if (!bookCover.shut || coverStale) return;
        coverStale = true;
        later(() => {
            coverStale = false;
            if (!disposed) bookCover.refresh();
        }, 200);
    }
    /** 滚轮停稳在扉页多久之后，再滚一格才算要合上书：一口气滚到头不会顺手把书关了 */
    let restedAt = 0;
    /**
     * 合着时书其实停在扉页（k = 0），这里记着翻开以后该接着快翻到第几页；没有就是 null。
     * 对外报的页码也以它为准，不然停在封面的时候会把「上次看到哪」冲掉。
     */
    let openTo = null;
    /** 书合着时换了页码：封面朝上就停在扉页，页码记到 openTo；封底朝上就跟到最后一页 */
    function parkAtCover() {
        if (bookCover.face === 'back') {
            openTo = null;
            k = pageCount();
            return;
        }
        openTo = k || null;
        k = 0;
    }

    async function openCover() {
        if (disposed || busy || inspection || !bookCover.shut) return false;
        busy = true;
        resetWheel();
        const focusAfter = album.contains(doc.activeElement);
        await bookCover.open();
        busy = false;
        if (disposed) return false;
        restedAt = win.performance.now();
        afterTurn(focusAfter);
        if (openTo !== null) {
            const target = clampLeaf(openTo);
            openTo = null;
            if (target !== k) riffleTo(target);
        }
        return true;
    }
    async function closeCover(face = 'front') {
        // 借阅室里翻的是朋友的册子，没有封面和封底
        if (disposed || readOnly || busy || inspection || bookCover.shut || k !== (face === 'front' ? 0 : pageCount()) || introducing || coverEditor || riffleStage) return false;
        prepareTurn();
        const focusAfter = album.contains(doc.activeElement);
        busy = true;
        resetWheel();
        await bookCover.close(face);
        busy = false;
        if (disposed) return false;
        live.textContent = face === 'front' ? STR.book.coverStatus : STR.book.backStatus;
        if (focusAfter) bookCover.focus();
        return true;
    }
    /** 要直接跳到某一页：封面不演动画，立刻让开。开合途中不打断 */
    function uncover() {
        openTo = null;
        if (bookCover.shut && !busy) bookCover.openNow();
    }

    /** 往 dir 再翻一页就出了书页：返回那一头的封面 / 封底 */
    const coverPast = (dir) => (dir < 0 && k === 0 ? 'front' : dir > 0 && k === pageCount() ? 'back' : null);

    function turn(dir) {
        if (inspection) return;
        stopDrag();
        if (busy || disposed || introducing || coverEditor) return;
        if (bookCover.shut) {
            if (dir === (bookCover.face === 'front' ? 1 : -1)) openCover();
            return;
        }
        const face = coverPast(dir);
        if (face) {
            closeCover(face);
            return;
        }
        const focusAfter = album.contains(doc.activeElement);
        flip(dir).then((moved) => {
            if (moved) afterTurn(focusAfter);
        });
    }

    function resetWheel() {
        wheelAccum = 0;
        wheelQueue.length = 0;
    }

    /**
     * 滚轮翻页按距离算，但**每个事件最多折算一格**：
     * 鼠标滚一格（delta 100 / 120）只会翻一页，不会因为加速度或惯性一下翻两页；
     * 欠账最多一页：滚得比书页起飞还快时，多出来的距离直接作废，不攒着慢慢还，
     * 否则手已经停了书还在翻。反向滚动清掉还没翻的页，空中的页加速落下后立刻改向。
     */
    function onWheel(event) {
        if (inspection) {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        stopDrag();
        if (disposed || introducing || event.ctrlKey) return;
        if (coverEditor) {
            coverEditor.wheel(event);
            return;
        }
        cancelCoverHold();
        let delta = event.deltaY;
        if (!delta) return;
        if (event.deltaMode === 1) delta *= 16;
        else if (event.deltaMode === 2) delta *= album.clientHeight || 600;
        event.preventDefault();
        if (riffleStage) {
            resetWheel();
            return;
        }

        const dir = Math.sign(delta);
        const pending = wheelQueue[0] ?? Math.sign(wheelAccum);
        if (pending && dir !== pending) resetWheel();
        if (wheelQueue.length >= WHEEL_MAX_QUEUE) {
            wheelAccum = 0;
            return;
        }

        wheelAccum += dir * Math.min(Math.abs(delta), WHEEL_STEP);
        while (Math.abs(wheelAccum) >= WHEEL_STEP && wheelQueue.length < WHEEL_MAX_QUEUE) {
            wheelAccum -= dir * WHEEL_STEP;
            wheelQueue.push(dir);
        }
        pumpWheel();
    }

    async function pumpWheel() {
        if (wheelPumping) return;
        wheelPumping = true;
        try {
            while (!disposed && wheelQueue.length > 0) {
                if (introducing || riffleStage) {
                    resetWheel();
                    return;
                }
                // 点击翻页 / 书签正在动：等它停稳再接着翻，别打断当前动画
                if (busy && !flight) {
                    await wait(40);
                    continue;
                }
                // 反向：让空中的页赶紧落下，两个方向的页不能穿插着飞
                if (flight && flight.dir !== wheelQueue[0]) {
                    for (const [anim, shades] of flight.anims) {
                        anim.updatePlaybackRate(3);
                        for (const shade of shades) shade.updatePlaybackRate(3);
                    }
                    await flight.done;
                    continue;
                }
                const step = wheelQueue.shift();
                if (bookCover.shut) {
                    resetWheel();
                    if (step === (bookCover.face === 'front' ? 1 : -1)) await openCover();
                    continue;
                }
                const face = flight ? null : coverPast(step);
                if (face && !readOnly) {
                    const rested = win.performance.now() - restedAt > 260;
                    resetWheel();
                    if (rested) await closeCover(face);
                    continue;
                }
                if (!launchLeaf(step)) {
                    // 已经到书的两端：剩下的排队页作废，下一格可以立刻往回翻
                    resetWheel();
                    return;
                }
                await wait(WHEEL_LAUNCH_GAP_MS);
            }
        } finally {
            wheelPumping = false;
        }
    }

    /**
     * 一页飞起时的明暗：翻起的那一面渐暗，落下的那一面渐亮（和点击翻页同一个效果）。
     * 只留 backwards：叶子落定后还要继续用，阴影不能粘在上面。
     */
    function lightLeaf(leaf, dir, options, shadows) {
        const front = leaf.querySelector('.ac-leaf__face--front > .ac-page__shade');
        const back = leaf.querySelector('.ac-leaf__face--back > .ac-page__shade');
        const [rising, falling] = dir > 0 ? [front, back] : [back, front];
        const timing = { ...options, fill: 'backwards' };
        if (rising) play(rising, [{ opacity: 0 }, { opacity: 0.2, offset: 0.4 }, { opacity: 0.9 }], timing, shadows);
        if (falling) play(falling, [{ opacity: 0.9 }, { opacity: 0.35, offset: 0.55 }, { opacity: 0 }], timing, shadows);
    }

    function endFlight(run) {
        if (flight !== run) return;
        leaves.get(run.rest)?.removeAttribute('data-rest');
        flight = null;
        delete book.dataset.riffle;
        busy = false;
        run.finish();
    }

    function prepareTurn() {
        // 检视收起后焦点还在原卡上。先移出将翻走的页面，避免改 tabIndex 时触发同步布局。
        const focused = doc.activeElement;
        const fromCard = pages.contains(focused) && focused.matches('.ac-card');
        if (fromCard) album.focus({ preventScroll: true });
        resetTilt();
        return fromCard;
    }

    /** 飞到一半要整册重排（日期补全、换卡）：直接停下，页码已经是对的 */
    function cancelFlight() {
        if (!flight) return;
        const run = flight;
        cancelWarmup();
        for (const [anim, shades] of run.anims) {
            anim.cancel();
            for (const shade of shades) shade.cancel();
        }
        for (const leaf of flying) leaf.classList.remove('is-flying', 'is-trailing');
        flying.clear();
        endFlight(run);
        notifyPage();
    }

    /**
     * 滚轮翻页：书页就地掀起来飞，页码当场更新，下一格滚轮不用等上一页落地，
     * 所以几页可以同时在空中，既跟手又看得到翻页的过程。
     * 飞的就是书里那一叶，不用另建 DOM，所以不会有图还没解码的空白帧；
     * 空中的叶由 layout 放过（不回收、不改叠放次序），落定后再交还给它。
     * 没有可翻的叶时返回 false。
     */
    function launchLeaf(dir) {
        const index = dir > 0 ? k : k - 1;
        const leaf = leaves.get(index);
        if (!leaf) return false;
        const fromCard = prepareTurn();

        if (reduceMotion?.matches) {
            k += dir;
            layout();
            afterTurn(fromCard && doc.activeElement === album);
            return true;
        }

        if (!flight) {
            let finish;
            const done = new Promise((resolve) => { finish = resolve; });
            flight = { dir, fromCard, order: 0, rest: dir > 0 ? k - 1 : k, anims: new Map(), done, finish };
            busy = true;
            leaves.get(flight.rest)?.setAttribute('data-rest', '');
            book.dataset.riffle = '';
        }
        const run = flight;
        // 后页已经跟上时，把前页缓慢收尾的阶段缩短。孤立滚动仍用完整时长。
        for (const [motion, shades] of run.anims) {
            if (motion.playbackRate !== 1) continue;
            motion.updatePlaybackRate(2);
            for (const shade of shades) shade.updatePlaybackRate(2);
        }
        const order = run.order;
        run.order += 1;

        // 第一叶保留完整反光。只简化有重叠的后续叶，落地或取消时恢复。
        if (flying.size) leaf.classList.add('is-trailing');
        flying.add(leaf);
        leaf.classList.add('is-flying');
        // 书脊这一侧先起飞的压在上面，过了书脊反过来：后翻过去的压住先翻过去的
        leaf.style.zIndex = String(100000 - order);
        later(() => {
            if (flying.has(leaf)) leaf.style.zIndex = String(50000 + order);
        }, WHEEL_FLIGHT_MS * WHEEL_CROSS_AT);
        k += dir;
        layout();

        // 左开本绕左侧书脊翻，用负角才是先朝读者掀起来
        const turned = sequential ? -180 : 180;
        // 起步就有速度：滚轮一动书页马上离开桌面，这是跟手感的来源
        const timing = { duration: WHEEL_FLIGHT_MS, easing: 'cubic-bezier(.2,.25,.2,1)' };
        const shades = new Set();
        lightLeaf(leaf, dir, timing, shades);
        const anim = leaf.animate(
            dir > 0 ? leafFrames(0, turned, TURN_PULL * 0.8) : leafFrames(turned, 0, TURN_PULL * 0.8),
            { ...timing, fill: 'both' },
        );
        animations.add(anim);
        run.anims.set(anim, shades);
        anim.finished
            .catch(() => {})
            .then(() => {
                animations.delete(anim);
                run.anims.delete(anim);
                if (disposed || flight !== run) return;
                flying.delete(leaf);
                leaf.classList.remove('is-flying', 'is-trailing');
                anim.cancel(); // 交回给 CSS：layout 已经按页码设好 data-turned
                const previous = run.rest;
                // 同一帧多个 finished 回调的先后顺序不影响落点。
                if ((index - previous) * dir > 0) {
                    leaves.get(previous)?.removeAttribute('data-rest');
                    run.rest = index;
                    if (run.anims.size) leaf.dataset.rest = '';
                }
                if (run.anims.size) {
                    // 起飞时已按新页码排好窗口。中途落页只交接垫底页，避免全册再排一次。
                    leaf.style.zIndex = String(stackOrder(index));
                    const covered = run.rest === index ? previous : index;
                    const floor = leaves.get(covered);
                    if (floor && !flying.has(floor) && (covered < k - 1 - KEEP_BEHIND || covered > k + KEEP_AHEAD)) {
                        floor.remove();
                        leaves.delete(covered);
                    }
                    return;
                }
                endFlight(run);
                restedAt = win.performance.now();
                layout();
                // 连滚期间只在最终落页还焦，期间用户点了别处就不再抢回。
                afterTurn(run.fromCard && doc.activeElement === album);
            });
        return true;
    }

    /** 翻一页的动画本体，翻完 resolve(true)；没有可翻的叶时 resolve(false) */
    function flip(dir, duration = TURN_MS) {
        const i = dir > 0 ? k : k - 1;
        const leaf = leaves.get(i);
        if (!leaf) return Promise.resolve(false);

        prepareTurn();
        setTurnDuration(duration);

        if (reduceMotion?.matches) {
            k += dir;
            layout();
            setTurnDuration(TURN_MS);
            return Promise.resolve(true);
        }

        busy = true;
        book.dataset.turning = dir > 0 ? 'forward' : 'backward';

        // 明暗：翻起的那一面逐渐变暗、落下的那一面逐渐变亮；
        // 被揭开的下一页上，翻页投下的阴影逐渐退去；即将被盖住的那一页逐渐被阴影罩住。
        const front = leaf.querySelector('.ac-leaf__face--front');
        const back = leaf.querySelector('.ac-leaf__face--back');
        const marks = [];
        const mark = (face, value) => {
            if (!face) return;
            face.dataset.shade = value;
            marks.push(face);
        };
        if (dir > 0) {
            mark(front, 'dim');
            mark(back, 'light');
            // 被揭开的是翻完之后露出来的那一页；被盖住的是翻起的叶压下去的那一页
            if (sequential) {
                mark(rightFaceAt(k + 1), 'reveal');
                mark(leftFaceAt(k), 'cover');
            } else {
                mark(leftFaceAt(k + 1), 'reveal');
                mark(rightFaceAt(k), 'cover');
            }
        } else {
            mark(back, 'dim');
            mark(front, 'light');
            if (sequential) {
                mark(leftFaceAt(k - 2), 'reveal');
                mark(rightFaceAt(k), 'cover');
            } else {
                mark(rightFaceAt(k - 2), 'reveal');
                mark(leftFaceAt(k), 'cover');
            }
        }

        leaf.classList.add('is-turning');
        leaf.style.zIndex = '300';
        // 先让浏览器记住起点，再切换终点，transition 才会生效
        void leaf.offsetWidth;
        leaf.toggleAttribute('data-turned', dir > 0);
        const turned = sequential ? -180 : 180;
        play(leaf, dir > 0 ? leafFrames(0, turned, TURN_PULL) : leafFrames(turned, 0, TURN_PULL), { duration, easing: TURN_EASE, fill: 'none' });

        return new Promise((resolve) => {
            later(() => {
                leaf.classList.remove('is-turning');
                for (const face of marks) delete face.dataset.shade;
                delete book.dataset.turning;
                k += dir;
                layout();
                busy = false;
                setTurnDuration(TURN_MS);
                resolve(true);
            }, duration + 30);
        });
    }

    function afterTurn(focusAfter) {
        const card = announcePosition();
        notifyPage();
        if (!focusAfter) return;
        // 键盘用户：焦点落在新摊开那一页的第一张卡上（同一张卡的封面可能也在别的叶上）
        const i = card ? firstCardAtSpread(k) : -1;
        const target =
            i >= 0 ? [...album.querySelectorAll(`.ac-card[data-index="${i}"]`)].find((node) => node.tabIndex === 0) : null;
        (target ?? album).focus?.({ preventScroll: true });
    }

    const formatPosition = () => {
        if (perPage === 1) {
            const index = firstCardAtSpread(k);
            const page = index >= 0 ? pageByIndex.get(index) : null;
            return page ? `${page.serialFrom} / ${n}` : STR.book.title;
        }
        return STR.book.pageStatus(Math.min(k + 1, pageCount()), pageCount());
    };

    /* ── 封面取景：悬停卡片长按右键，放大后在编辑器里缩放 / 拖动 ────────────
       正面：滚轮 100%–120%，拖动换位置；背面：默认 / 拉伸两种显示方式二选一。
       再次长按右键（或按完成 / Esc）保存并退出。 */

    function cancelCoverHold() {
        if (!coverHold) return;
        win.clearTimeout(coverHold.timer);
        coverHold.card.removeAttribute('data-cover-press');
        win.removeEventListener('pointermove', onCoverHoldMove, true);
        win.removeEventListener('pointerup', onCoverHoldEnd, true);
        win.removeEventListener('pointercancel', onCoverHoldEnd, true);
        coverHold = null;
    }

    function onCoverHoldMove(event) {
        if (!coverHold || event.pointerId !== coverHold.pointerId) return;
        if (Math.hypot(event.clientX - coverHold.x, event.clientY - coverHold.y) > COVER_HOLD_SLOP) cancelCoverHold();
    }

    function onCoverHoldEnd(event) {
        if (!coverHold || event.pointerId !== coverHold.pointerId) return;
        cancelCoverHold();
    }

    function startCoverHold(card, event) {
        cancelCoverHold();
        const hold = { card, x: event.clientX, y: event.clientY, pointerId: event.pointerId, timer: 0 };
        coverHold = hold;
        hold.timer = win.setTimeout(() => {
            if (coverHold !== hold || disposed) return;
            cancelCoverHold();
            openCoverEditor(card);
        }, COVER_HOLD_MS);
        card.setAttribute('data-cover-press', '');
        win.addEventListener('pointermove', onCoverHoldMove, true);
        win.addEventListener('pointerup', onCoverHoldEnd, true);
        win.addEventListener('pointercancel', onCoverHoldEnd, true);
    }

    function showCoverToast(text) {
        const node = el(doc, 'div', 'ac-coveredit-toast', { role: 'status', text });
        album.append(node);
        later(() => node.remove(), 1900);
    }

    function openCoverEditor(sourceCard) {
        if (readOnly || coverEditor || disposed) return;
        const appid = Number(sourceCard.dataset.appid);
        const card = list.find((c) => c.appid === appid);
        if (!card) return;

        resetTilt();
        resetWheel();
        const face = sourceCard.querySelector('.ac-cf') ? 'front' : 'back';

        const root = el(doc, 'div', 'ac-coveredit', {
            role: 'dialog',
            tabindex: '-1',
            'aria-modal': 'true',
            'aria-label': face === 'front' ? STR.coverEdit.frontTitle(card.name) : STR.coverEdit.backTitle(card.name),
        });
        const backdrop = el(doc, 'div', 'ac-coveredit__backdrop', { 'aria-hidden': 'true' });
        const panel = el(doc, 'div', 'ac-coveredit__panel');

        const head = el(doc, 'div', 'ac-coveredit__head');
        head.append(
            el(doc, 'div', 'ac-coveredit__eyebrow', {
                text: face === 'front' ? STR.coverEdit.frontEyebrow : STR.coverEdit.backEyebrow,
            }),
            el(doc, 'div', 'ac-coveredit__name', { text: card.name }),
        );
        const readout = el(doc, 'div', 'ac-coveredit__value');
        head.append(readout);

        const stage = el(doc, 'div', 'ac-coveredit__stage', { 'data-face': face });
        const box = el(doc, 'div', 'ac-card');
        box.dataset.appid = String(appid);
        const tilt = el(doc, 'div', 'ac-card__tilt');
        tilt.append(face === 'front' ? createCardFront(doc, card, { owner, hiRes: true }) : createCardBack(doc, card));
        box.append(el(doc, 'div', 'ac-card__shadow', { 'aria-hidden': 'true' }), tilt);
        stage.append(box);

        const artframe = box.querySelector('.ac-cf__artframe');
        if (artframe) artframe.append(el(doc, 'div', 'ac-coveredit__guides', { 'aria-hidden': 'true' }));
        const artImageNode = box.querySelector('.ac-cf__art');

        // 原图取景条（只有正面）：整张 library_hero 铺出来，蓝框标出卡片上真正露出的范围
        let source = null;
        let sourceImg = null;
        let sourceCrop = null;
        let sourceMeta = null;
        if (face === 'front') {
            source = el(doc, 'figure', 'ac-coveredit__source', { 'aria-label': STR.coverEdit.sourceLabel });
            const view = el(doc, 'div', 'ac-coveredit__source-view');
            sourceImg = el(doc, 'img', null, { alt: '', draggable: 'false', decoding: 'async' });
            sourceCrop = el(doc, 'div', 'ac-coveredit__source-crop', { 'aria-hidden': 'true' });
            view.append(sourceImg, sourceCrop);
            sourceMeta = el(doc, 'figcaption', 'ac-coveredit__source-meta');
            source.append(view, sourceMeta);
            source.hidden = true;
        }

        const hud = el(doc, 'div', 'ac-coveredit__hud');
        // 背面没有缩放，只切换显示方式：默认铺满卡片（上下各裁一点），拉伸横向铺满
        const modeButtons = [];
        if (face === 'back') {
            const modes = el(doc, 'div', 'ac-coveredit__modes', {
                role: 'group',
                'aria-label': STR.coverEdit.backModeLabel,
            });
            for (const [mode, label] of [
                ['fit', STR.coverEdit.modeFit],
                ['stretch', STR.coverEdit.modeStretch],
            ]) {
                const button = el(doc, 'button', 'ac-coveredit__mode', { type: 'button', text: label });
                button.addEventListener('click', () => {
                    edit = setBack(appid, mode);
                    applyCoverEdit(box, appid);
                    sync();
                });
                modes.append(button);
                modeButtons.push([mode, button]);
            }
            hud.append(modes);
        }
        hud.append(
            el(doc, 'p', 'ac-coveredit__hint', {
                text: face === 'front' ? STR.coverEdit.frontHint : STR.coverEdit.backHint,
            }),
        );
        const actions = el(doc, 'div', 'ac-coveredit__actions');
        const resetButton = el(doc, 'button', 'ac-coveredit__btn', { type: 'button', text: STR.coverEdit.reset });
        const doneButton = el(doc, 'button', 'ac-coveredit__btn ac-coveredit__btn--primary', {
            type: 'button',
            text: STR.coverEdit.done,
        });
        actions.append(resetButton, doneButton);
        hud.append(actions, el(doc, 'div', 'ac-coveredit__foot', { text: STR.coverEdit.saveHint }));

        panel.append(head, stage, hud);
        root.append(backdrop, panel);
        if (source) root.append(source);
        album.append(root);
        root.focus?.({ preventScroll: true });

        let edit = face === 'front' ? getFront(appid) : getBack(appid);

        /** 按当前缩放 / 位移算出取景框在原图上占的比例，画到原图条上 */
        const updateSource = () => {
            if (!source) return;
            const nw = artImageNode?.naturalWidth ?? 0;
            const nh = artImageNode?.naturalHeight ?? 0;
            // 竖版兜底封面不画这条：它本来就是完整的商品图，没有横向取景可言
            if (!artframe || !nw || !nh || nw / nh < 1.2) {
                source.hidden = true;
                return;
            }
            source.hidden = false;
            const url = artImageNode.currentSrc || artImageNode.src;
            if (url && sourceImg.getAttribute('src') !== url) sourceImg.src = url;

            const fw = artframe.clientWidth;
            const fh = artframe.clientHeight;
            if (!fw || !fh) return;
            const ratio = nw / nh;
            // 与 card.css 一致：图片显示高度 = max(框高, 框宽/比例) × 缩放
            const shownH = Math.max(fh, fw / ratio) * edit.s;
            const shownW = shownH * ratio;
            const visibleW = Math.min(1, fw / shownW);
            const visibleH = Math.min(1, fh / shownH);
            const cx = 0.5 - edit.x / 100;
            const cy = 0.5 - edit.y / 100;
            const left = Math.min(1 - visibleW, Math.max(0, cx - visibleW / 2));
            const top = Math.min(1 - visibleH, Math.max(0, cy - visibleH / 2));
            sourceCrop.style.left = `${left * 100}%`;
            sourceCrop.style.top = `${top * 100}%`;
            sourceCrop.style.width = `${visibleW * 100}%`;
            sourceCrop.style.height = `${visibleH * 100}%`;
            sourceMeta.textContent = STR.coverEdit.sourceMeta(nw, nh, Math.round(visibleW * 100));
        };

        const sync = () => {
            if (face === 'front') {
                readout.textContent = `${Math.round(edit.s * 100)}%`;
                updateSource();
                return;
            }
            readout.textContent = edit.mode === 'stretch' ? STR.coverEdit.modeStretch : STR.coverEdit.modeFit;
            for (const [mode, button] of modeButtons) {
                button.setAttribute('aria-pressed', String(edit.mode === mode));
            }
        };
        sync();
        artImageNode?.addEventListener('load', updateSource);

        let drag = null;
        let zoomAccum = 0;

        const onWheelEdit = (event) => {
            if (face !== 'front') return;
            event.preventDefault();
            event.stopPropagation();
            let delta = event.deltaY;
            if (!delta) return;
            if (event.deltaMode === 1) delta *= 16;
            else if (event.deltaMode === 2) delta *= album.clientHeight || 600;
            zoomAccum += delta;
            let moved = false;
            while (Math.abs(zoomAccum) >= COVER_ZOOM_STEP) {
                const dir = Math.sign(zoomAccum);
                zoomAccum -= dir * COVER_ZOOM_STEP;
                // 向上滚（delta < 0）放大
                const next = Math.round((edit.s - dir * 0.02) * 100) / 100;
                edit = setFront(appid, { s: next });
                moved = true;
            }
            if (!moved) return;
            applyCoverEdit(box, appid);
            sync();
        };

        const onDown = (event) => {
            if (event.button !== 0 || face !== 'front' || !event.target.closest?.('.ac-card')) return;
            event.preventDefault();
            drag = { id: event.pointerId, x: event.clientX, y: event.clientY, baseX: edit.x, baseY: edit.y };
            stage.setAttribute('data-dragging', '');
            try {
                stage.setPointerCapture?.(event.pointerId);
            } catch {
                /* 指针已释放时捕获会失败；拖动仍然跟着 pointermove 走 */
            }
        };

        const onMove = (event) => {
            if (!drag || event.pointerId !== drag.id) return;
            const rect = (artframe ?? box).getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            // 按原图比例和当前缩放算出图片的显示尺寸：位移百分比相对图片自身，
            // 直接从 100% 起拖也能 1:1 跟手，不用等高度过渡结束
            const nw = artImageNode?.naturalWidth ?? 0;
            const nh = artImageNode?.naturalHeight ?? 0;
            const ratio = nw > 0 && nh > 0 ? nw / nh : 3.1;
            const shownH = Math.max(rect.height, rect.width / ratio) * edit.s;
            const shownW = shownH * ratio;
            const dx = ((event.clientX - drag.x) / shownW) * 100;
            const dy = ((event.clientY - drag.y) / shownH) * 100;
            // 横幅通常可左右拖动，竖图在 100% 时也可上下取景。
            const maxX = Math.max(0, ((shownW - rect.width) / (2 * shownW)) * 100);
            const maxY = Math.max(0, ((shownH - rect.height) / (2 * shownH)) * 100);
            // 若加载了另一张比例不同的图，先从当前可见位置开始拖，避免指针空走。
            const pan = (base, delta, limit) => {
                const clip = value => Math.min(limit, Math.max(-limit, value));
                return clip(clip(base) + delta);
            };
            const x = pan(drag.baseX, dx, maxX);
            const y = pan(drag.baseY, dy, maxY);
            edit = setFront(appid, {
                x: Math.round(x * 100) / 100,
                y: Math.round(y * 100) / 100,
            });
            applyCoverEdit(box, appid);
            sync();
        };

        const onUp = (event) => {
            if (!drag || event.pointerId !== drag.id) return;
            drag = null;
            stage.removeAttribute('data-dragging');
            try {
                stage.releasePointerCapture?.(event.pointerId);
            } catch {
                /* 指针可能已经被系统释放 */
            }
        };

        // 再次长按右键：保存退出
        let closeHold = null;
        const cancelCloseHold = () => {
            if (!closeHold) return;
            win.clearTimeout(closeHold);
            closeHold = null;
            root.removeAttribute('data-holding');
            win.removeEventListener('pointerup', onCloseUp, true);
            win.removeEventListener('pointercancel', onCloseUp, true);
            win.removeEventListener('pointermove', onCloseMove, true);
        };
        const onCloseUp = () => cancelCloseHold();
        const onCloseMove = (event) => {
            if (!closeHold) return;
            if (event.buttons & 2) return;
            cancelCloseHold();
        };
        const onRightDown = (event) => {
            if (event.button !== 2) return;
            event.preventDefault();
            cancelCloseHold();
            root.setAttribute('data-holding', '');
            closeHold = win.setTimeout(() => {
                closeHold = null;
                root.removeAttribute('data-holding');
                closeEditor(true);
            }, COVER_HOLD_MS);
            win.addEventListener('pointerup', onCloseUp, true);
            win.addEventListener('pointercancel', onCloseUp, true);
            win.addEventListener('pointermove', onCloseMove, true);
        };

        const onKeyDown = (event) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            closeEditor(true);
        };

        function closeEditor(save) {
            if (closed) return;
            closed = true;
            cancelCloseHold();
            doc.removeEventListener('keydown', onKeyDown, true);
            stage.removeEventListener('pointerdown', onDown);
            stage.removeEventListener('pointermove', onMove);
            stage.removeEventListener('pointerup', onUp);
            stage.removeEventListener('pointercancel', onUp);
            root.removeEventListener('wheel', onWheelEdit);
            root.remove();
            coverEditor = null;
            if (!save) {
                flushCoverEdits();
                return;
            }
            flushCoverEdits();
            for (const node of book.querySelectorAll(`.ac-card[data-appid="${appid}"]`)) applyCoverEdit(node, appid);
            showCoverToast(face === 'front' ? STR.coverEdit.savedFront : STR.coverEdit.savedBack);
            if (sourceCard.isConnected) sourceCard.focus?.({ preventScroll: true });
        }

        let closed = false;
        coverEditor = { root, wheel: onWheelEdit, close: closeEditor };

        root.addEventListener('wheel', onWheelEdit, { passive: false });
        root.addEventListener('pointerdown', onRightDown);
        stage.addEventListener('pointerdown', onDown);
        stage.addEventListener('pointermove', onMove);
        stage.addEventListener('pointerup', onUp);
        stage.addEventListener('pointercancel', onUp);
        doc.addEventListener('keydown', onKeyDown, true);
        resetButton.addEventListener('click', () => {
            edit = resetCover(appid, face);
            applyCoverEdit(box, appid);
            sync();
        });
        doneButton.addEventListener('click', () => closeEditor(true));
        root.addEventListener('click', (event) => {
            if (event.target === root || event.target === backdrop) closeEditor(true);
        });
    }

    /* ── 悬停检视 ─────────────────────────────────────────────────────── */

    let hovered = null;
    let hoveredRect = null;
    let hoveredFilm; // undefined = 还没取；null = 这一页没有膜（简化叶 / 年份页）
    let frame = 0;
    let pending = null;

    function applyTilt() {
        frame = 0;
        if (!pending || !hovered) return;
        const { x, y } = pending;
        pending = null;
        // .ac-card 本身不做 transform（倾斜的是内部 .ac-card__tilt），悬停期间尺寸位置恒定，缓存 rect 避免每帧同步布局读取
        const rect = hoveredRect ?? (hoveredRect = hovered.getBoundingClientRect());
        if (!rect.width || !rect.height) return;
        const px = Math.min(1, Math.max(0, (x - rect.left) / rect.width));
        const py = Math.min(1, Math.max(0, (y - rect.top) / rect.height));
        if (hoveredFilm === undefined) {
            hoveredFilm = hovered.closest('.ac-page')?.querySelector(':scope > .ac-page__film') ?? null;
        }
        // 预览可原地切换膜；只缓存节点，不缓存开关。膜下卡片只能轻微翘动。
        const underFilm = hoveredFilm && doc.documentElement.dataset.acFilm !== 'off';
        const s = hovered.style;
        s.setProperty('--rx', `${((0.5 - py) * 2 * (underFilm ? FILM_TILT_X : TILT_X)).toFixed(2)}deg`);
        s.setProperty('--ry', `${((px - 0.5) * 2 * (underFilm ? FILM_TILT_Y : TILT_Y)).toFixed(2)}deg`);
        // 四卡页共用静止光带，避免悬停一张卡时重合成整页。
        if (underFilm && perPage === 1 && !reduceMotion?.matches) {
            hoveredFilm.style.setProperty('--film-fx', ((px - 0.5) * 2).toFixed(3));
            hoveredFilm.style.setProperty('--film-fy', ((py - 0.5) * 2).toFixed(3));
        }
    }

    function resetTilt() {
        if (!hovered) return;
        hovered.removeAttribute('data-hover');
        hovered.closest('.ac-slot')?.removeAttribute('data-hover');
        hovered.style.removeProperty('--rx');
        hovered.style.removeProperty('--ry');
        if (hoveredFilm) {
            hoveredFilm.style.removeProperty('--film-fx');
            hoveredFilm.style.removeProperty('--film-fy');
        }
        hoveredFilm = undefined;
        hovered = null;
        hoveredRect = null;
        pending = null;
    }

    function onPointerMove(event) {
        if (inspection || busy || introducing || coverEditor || event.pointerType === 'touch') return;
        const card = event.target.closest?.('.ac-card');
        if (card !== hovered) {
            resetTilt();
            if (card && card.tabIndex === 0) {
                hovered = card;
                hoveredRect = card.getBoundingClientRect();
                card.setAttribute('data-hover', '');
                // 四宫格里检视卡片时把整个卡槽提到最上层，倾斜出来的边缘不会被邻卡盖住
                card.closest('.ac-slot')?.setAttribute('data-hover', '');
            }
        }
        if (!hovered) return;
        pending = { x: event.clientX, y: event.clientY };
        if (!frame) frame = win.requestAnimationFrame(applyTilt);
    }

    function onPointerLeave() {
        resetTilt();
    }

    function onWindowResize() {
        hoveredRect = null;
    }

    function stopDrag() {
        cancelDrag?.();
        cancelDrag = null;
    }

    function cancelInspection() {
        stopDrag();
        inspection?.();
    }

    function inspect(source) {
        stopDrag();
        if (inspection || busy || disposed || introducing || coverEditor || riffleStage || pull || flight || bookCover.shut) return;
        if (!source?.isConnected || source.tabIndex !== 0 || !source.closest('.ac-slot')) return;
        cancelCoverHold();
        resetWheel();
        resetTilt();
        const card = list[Number(source.dataset.index)];
        inspection = inspectCard({
            book, source, card, owner, applyTone, reduceMotion,
            onExit: () => { inspection = null; },
            // 借来的册子不是自己的，不给重新入册
            replay: readOnly ? null : { exit: REPLAY_EXIT[introTierOf(card)], prepare: prepareReplay(card), start: () => replayIntro(card.appid) },
        });
    }

    function activate(card) {
        if (coverEditor || !card || card.tabIndex !== 0) return;
        turn(card.dataset.side === 'front' ? 1 : -1);
    }

    /** 本年目录点一行：直接摊开到那张卡 */
    function jumpToCard(index) {
        if (inspection) return;
        if (busy || disposed || introducing) return;
        uncover();
        resetTilt();
        k = clampLeaf(spreadOfIndex(index));
        layout();
        notifyPage();
    }

    function onClick(event) {
        if (inspection || coverEditor) return;
        const { target } = event;
        const card = target.closest?.('.ac-card');
        if (card) {
            activate(card);
            return;
        }
        // 只读册的邮票和票根在 CSS 里关了指针事件，点击会直接落到页面上
        if (target.closest?.('button, a, input, select, textarea, [role="button"]')) return;
        const page = target.closest?.('.ac-page');
        if (!page) return;
        // 顺序入册从左往右读，最新优先相反；方向和点卡片一致
        turn(page.classList.contains('ac-page--right') === sequential ? 1 : -1);
    }

    function onPointerDown(event) {
        if (disposed || busy || introducing || coverEditor || riffleStage || inspection || pull) return;
        const card = event.target.closest?.('.ac-card');
        if (!card || card.tabIndex !== 0) return;
        stopDrag();
        if (event.button === 0 && event.isPrimary !== false) {
            cancelCoverHold();
            cancelDrag = watchPull(event, () => inspect(card));
        } else if (!readOnly && event.button === 2 && event.pointerType !== 'touch') {
            event.preventDefault();
            startCoverHold(card, event);
        }
    }

    function onDragStart(event) {
        if (event.target.closest?.('.ac-slot > .ac-card')) event.preventDefault();
    }

    /** 卡片上的右键菜单一律吞掉：右键长按是取景入口，短按也不该弹 Steam 的菜单 */
    function onContextMenu(event) {
        if (coverEditor || event.target.closest?.('.ac-card')) event.preventDefault();
    }

    function onKeyDown(event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const card = event.target.closest?.('.ac-card');
        if (!card) return;
        event.preventDefault();
        if (!event.repeat) inspect(card);
    }

    /* ── 书签：点一下 / 往下拉，快速掠向离得最远的一端 ─────────────────────
       默认摊在最新一页，所以第一下拉书签会翻向 No.001~004 所在的「尾页」；
       停在尾页时再拉，则回到最新一页。 */

    /** 这一下要去哪一页：离哪端远就去哪端；一样远时去最新一页 */
    function riffleTarget() {
        const total = pageCount();
        if (total <= 0) return 0;
        return k <= total - k ? total : 0;
    }

    function pageRange(from, to, step) {
        const pages = [];
        for (let p = from; step > 0 ? p <= to : p >= to; p += step) pages.push(p);
        return pages;
    }

    /**
     * 掠过的那一叠叶。距离近就逐叶翻；距离远时第一叶盖住起点，中间从全书均匀取样，
     * 一路看得到沿途的卡，最后几叶连续，翻过去正好是终点，所以看不出跳页。
     */
    function rifflePages(from, target) {
        const forward = target > from;
        const step = forward ? 1 : -1;
        const first = forward ? from : from - 1;
        const last = forward ? target - 1 : target;
        const distance = Math.abs(target - from);
        const count = perPage > 1 ? RIFFLE_LEAVES_DENSE : RIFFLE_LEAVES;
        if (distance <= count) return pageRange(first, last, step);
        const tailStart = last - step * (RIFFLE_TAIL - 1);
        const between = count - RIFFLE_TAIL - 1;
        const middle = [];
        for (let i = 1; i <= between; i += 1) {
            middle.push(Math.round(first + ((tailStart - first) * i) / (between + 1)));
        }
        return [first, ...middle, ...pageRange(tailStart, last, step)];
    }

    /** 第 i 叶处在多快的位置：两头是 0（起步、收尾），正中间是 1 */
    function rifflePeak(i, count) {
        const edge = Math.abs((2 * i) / Math.max(count - 1, 1) - 1);
        return 1 - edge * edge;
    }

    /**
     * 每一叶的起翻时刻和掠过时长：起步和收尾慢、中段快，像手指拨过一叠书页。
     * 中段的叶飞得更快，但落地顺序不能乱：后起翻的叶不能先落下、从前一叶身上穿过去。
     */
    function riffleTiming(count) {
        const delays = [0];
        for (let i = 1; i < count; i += 1) {
            const edge = Math.abs((2 * (i - 0.5)) / Math.max(count - 1, 1) - 1);
            delays.push(delays[i - 1] + (perPage > 1 ? RIFFLE_STAGGER_DENSE_MS : RIFFLE_STAGGER_MS) * (1 + 1.5 * edge * edge));
        }
        const durations = [];
        let landing = 0;
        for (let i = 0; i < count; i += 1) {
            const wanted = RIFFLE_TURN_MS - (RIFFLE_TURN_MS - RIFFLE_FAST_TURN_MS) * rifflePeak(i, count);
            const duration = Math.max(wanted, landing - delays[i]);
            durations.push(duration);
            landing = delays[i] + duration;
        }
        return { delays, durations };
    }

    /**
     * 盖在书上的一叠真实叶：
     *   向前翻——第一叶正面就是出发时的左页，右边先垫一张出发时的右页；
     *   向后翻——第一叶背面就是出发时的右页，左边先垫一张出发时的左页。
     * 终点已经先摊在下面，最后一叶落定时两面都和终点一致，撤掉这一层毫无跳变。
     */
    function buildRiffleStage(from, target) {
        const forward = target > from;
        const stage = el(doc, 'div', 'ac-riffle', { 'aria-hidden': 'true' });
        const cover = forward
            ? from > 0
                ? buildFlatFace(from - 1, 'back')
                : titlePage.cloneNode(true)
            : from < pageCount()
              ? buildFlatFace(from, 'front')
              : endPage.cloneNode(true);
        cover.classList.add('ac-riffle__cover');
        stage.append(cover);

        const plan = rifflePages(from, target);
        const leavesOut = plan.slice(0, RIFFLE_EAGER).map((page, i) => riffleLeaf(page, i, forward, plan.length));
        stage.append(...leavesOut);
        return { stage, cover, forward, leavesOut, plan };
    }

    /**
     * 中段的叶只闪过几十毫秒，却是卡顿的主要来源：每张卡的 3D 倾斜、投影、光泽都会单独
     * 生成图层，四卡时一次翻阅超过一千层，星星又占了一张卡一半以上的节点。
     * 这些叶标成 lite：封面和文字照常，去掉星星高光，样式上压成一张平面图。
     * 第一叶和最后几叶保持完整，起落时才和真实页面严丝合缝。
     */
    function riffleLeaf(page, i, forward, total) {
        const lite = i > 0 && i < total - RIFFLE_FULL_TAIL;
        const leaf = buildLeaf(page, { lite });
        leaf.classList.add('ac-riffle__leaf');
        leaf.classList.toggle('ac-riffle__leaf--lite', lite);
        leaf.classList.toggle('ac-riffle__leaf--fast', lite && rifflePeak(i, total) >= RIFFLE_FAST_PEAK);
        leaf.style.zIndex = String(400 - i);
        // 只露第一叶；后面每一叶在上一叶起翻时再露出来，避免同角度下背面互相盖错
        if (i > 0) leaf.style.visibility = 'hidden';
        if (!forward) leaf.setAttribute('data-turned', '');
        return leaf;
    }

    function riffleToFarEnd() {
        if (disposed || introducing || busy || riffleStage || coverEditor) return;
        if (bookCover.shut) openCover();
        else riffleTo(riffleTarget());
    }

    async function riffleTo(target) {
        if (disposed || introducing || busy || riffleStage || coverEditor) return;
        const focusAfter = album.contains(doc.activeElement);
        resetTilt();
        if (target === k) {
            // 空册子才会走到这里：书签轻轻晃一下，当作回应
            if (!reduceMotion?.matches) {
                play(ribbon, [{ transform: 'translateY(0)' }, { transform: 'translateY(-2px)' }, { transform: 'translateY(0)' }], {
                    duration: 320,
                    easing: 'ease-out',
                });
            }
            return;
        }
        if (reduceMotion?.matches) {
            k = target;
            layout();
            notifyPage();
            announcePosition();
            return;
        }

        const from = k;
        busy = true;
        resetWheel();
        book.dataset.riffle = '';
        const { stage, cover, forward, leavesOut, plan } = buildRiffleStage(from, target);
        riffleStage = stage;
        // 图到位之前先藏着：新建的页还是空白的，直接盖上去书会闪一下
        stage.style.visibility = 'hidden';
        book.append(stage);

        try {
            // 只等一开始就露面的两页，后面的边翻边到，否则拉一下书签要愣半秒
            await Promise.all([cover, leavesOut[0]].map((node) => imagesReady(node, RIFFLE_WAIT_MS)));
            if (disposed) return;
            stage.style.removeProperty('visibility');

            // 终点先摊在下面；上面这一叠仍然盖着起点，所以此刻换页看不出来
            k = target;
            layout();
            const { delays, durations } = riffleTiming(plan.length);
            const startedAt = win.performance.now();
            const landed = [];
            /** 已经落下的叶：被后落下的那一叶整张盖住，就不必每一帧再参与合成 */
            const settled = [];
            const launch = (leaf, i) => {
                const elapsed = win.performance.now() - startedAt;
                // 上一叶起翻的同一刻露出下一叶：新页从翻起的纸边下接上来
                if (i > 0) later(() => { leaf.style.visibility = 'visible'; }, Math.max(0, delays[i - 1] - elapsed));
                // 左开本绕左侧书脊翻，用负角才是先朝读者掀起来
                const turned = sequential ? -180 : 180;
                const delay = Math.max(0, delays[i] - elapsed);
                const timing = { duration: durations[i], delay, easing: 'cubic-bezier(.42,.05,.28,1)' };
                lightLeaf(leaf, forward ? 1 : -1, timing);
                later(() => { leaf.style.zIndex = String(300 + i); }, delay + durations[i] * RIFFLE_CROSS_AT);
                const anim = leaf.animate(
                    forward
                        ? [{ transform: 'rotateY(0deg)' }, { transform: `rotateY(${turned}deg)` }]
                        : [{ transform: `rotateY(${turned}deg)` }, { transform: 'rotateY(0deg)' }],
                    { ...timing, fill: 'both' },
                );
                animations.add(anim);
                landed.push(
                    anim.finished
                        .catch(() => {})
                        .then(() => {
                            animations.delete(anim);
                            // 后落下的叶压在前一叶上面：最后一叶落定后正好是终点那一页，
                            // 撤掉整层时不会再有「终点内容突然跳出来」的一帧。
                            if (disposed) return;
                            leaf.style.zIndex = String(200 + i);
                            for (const below of settled) below.style.visibility = 'hidden';
                            settled.length = 0;
                            settled.push(leaf);
                        }),
                );
            };
            leavesOut.forEach(launch);
            // 其余的叶一帧建一叶：建好时离轮到它还早，图有时间加载
            for (let i = leavesOut.length; i < plan.length; i += 1) {
                await wait(16);
                if (disposed) return;
                const leaf = riffleLeaf(plan[i], i, forward, plan.length);
                stage.append(leaf);
                launch(leaf, i);
            }
            await Promise.all(landed);
            if (disposed) return;
            notifyPage();
            announcePosition();
        } finally {
            if (riffleStage === stage) {
                stage.remove();
                riffleStage = null;
                delete book.dataset.riffle;
                busy = false;
            }
            if (focusAfter && !disposed) ribbon.focus?.({ preventScroll: true });
        }
    }

    function onRibbonPointerDown(event) {
        if (inspection) return;
        if (disposed || introducing || busy || coverEditor || event.button > 0) return;
        event.preventDefault();
        pull = { id: event.pointerId, y: event.clientY, dy: 0 };
        try {
            ribbon.setPointerCapture?.(event.pointerId);
        } catch {
            /* 没有活动的指针时捕获会失败，不影响下拉 */
        }
        // 客户端里 setPointerCapture 不一定生效；挂到窗口上，指针移出细窄的书签也能继续拉
        win.addEventListener('pointermove', onRibbonPointerMove);
        win.addEventListener('pointerup', onRibbonUp);
        win.addEventListener('pointercancel', onRibbonCancel);
        ribbon.setAttribute('data-pulling', '');
    }

    function onRibbonPointerMove(event) {
        if (!pull || event.pointerId !== pull.id) return;
        pull.dy = Math.min(96, Math.max(0, event.clientY - pull.y));
        ribbon.style.transform = `translateY(${(pull.dy * 0.62).toFixed(1)}px)`;
    }

    function endRibbonPull(event, cancelled) {
        if (!pull || event.pointerId !== pull.id) return;
        const dy = pull.dy;
        pull = null;
        ribbon.removeAttribute('data-pulling');
        ribbon.style.removeProperty('transform');
        win.removeEventListener('pointermove', onRibbonPointerMove);
        win.removeEventListener('pointerup', onRibbonUp);
        win.removeEventListener('pointercancel', onRibbonCancel);
        try {
            ribbon.releasePointerCapture?.(event.pointerId);
        } catch {
            /* 指针可能已经被系统释放 */
        }
        // 点一下（几乎没位移）也算：拖拽在客户端里可能只收到一两个 move
        if (!cancelled && (dy >= 16 || dy < 4)) riffleToFarEnd();
    }

    function onRibbonUp(event) {
        endRibbonPull(event, false);
    }

    function onRibbonCancel(event) {
        endRibbonPull(event, true);
    }

    function onRibbonKeyDown(event) {
        if (inspection) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        riffleToFarEnd();
    }

    pages.addEventListener('pointermove', onPointerMove);
    pages.addEventListener('pointerleave', onPointerLeave);
    pages.addEventListener('pointerdown', onPointerDown);
    pages.addEventListener('dragstart', onDragStart);
    pages.addEventListener('contextmenu', onContextMenu);
    pages.addEventListener('click', onClick);
    pages.addEventListener('keydown', onKeyDown);
    album.addEventListener('wheel', onWheel, { passive: false });
    ribbon.addEventListener('pointerdown', onRibbonPointerDown);
    ribbon.addEventListener('pointermove', onRibbonPointerMove);
    ribbon.addEventListener('pointerup', onRibbonUp);
    ribbon.addEventListener('pointercancel', onRibbonCancel);
    ribbon.addEventListener('keydown', onRibbonKeyDown);
    win.addEventListener('resize', onWindowResize, { passive: true });

    // 停在封面：原本该摊开的那一页先记着，翻开以后快翻过去
    if (startClosed) parkAtCover();
    layout();
    if (startClosed) bookCover.shutNow();
    syncHouse();

    /* ── 新卡入册 ─────────────────────────────────────────────────────── */

    /** Web Animations 的小封装：结束（或被取消）时 resolve，销毁书本时统一取消 */
    function play(node, keyframes, options, localAnimations) {
        const anim = node.animate(keyframes, { fill: 'both', ...options });
        animations.add(anim);
        // fill: both 在 finished 后仍接管真卡。保留本次入册的引用，由 cleanup 统一 cancel。
        localAnimations?.add(anim);
        return anim.finished.then(
            () => true,
            () => false,
        ).finally(() => animations.delete(anim));
    }

    /** 备好闪电 / 火焰的显卡画布和着色器。返回能不能用 */
    async function warmIntroGl(act) {
        if (introGl?.lost) introGl = undefined; // 显卡上下文丢了，换一块新的
        if (introGl === undefined) introGl = createIntroGl(doc);
        return introGl ? introGl.warm(act === 'fire' ? 'fire' : 'bolt') : false;
    }

    /** 等替身卡上的图加载出来再开演，最多等 timeout 毫秒 */
    function imagesReady(root, timeout = 1500) {
        const pending = [...root.querySelectorAll('img')].map(
            (img) =>
                new Promise((resolve) => {
                    if (img.complete && img.naturalWidth > 0) return resolve();
                    img.addEventListener('load', resolve);
                    // 候选链换下一张时也会报 error；整条链都失败了才算完
                    img.addEventListener('error', () => win.setTimeout(() => img.dataset.missing !== undefined && resolve(), 0));
                    // load 只代表下载完，解码完才不会在第一帧露出空白
                }).then(() => img.decode?.().catch(() => {})),
        );
        return Promise.race([Promise.all(pending), wait(timeout)]);
    }

    /** 替身卡的一面：和册子里的卡同一套 DOM，所以落进卡槽的那一刻严丝合缝 */
    function ghostFace(card, side) {
        const face = el(doc, 'div', `ac-intro__face ac-intro__face--${side}`);
        const node = el(doc, 'div', 'ac-card');
        const tilt = el(doc, 'div', 'ac-card__tilt');
        // 背面只在翻面前露出半秒：用本机缓存里的 1 倍图，开演前不用等 2 倍图下载
        tilt.append(side === 'front' ? createCardFront(doc, card, { owner }) : createCardBack(doc, card, { hiRes: false }));
        node.append(tilt);
        face.append(node);
        return face;
    }

    /** 翻面那一刻从书中央炸开的一圈星芒 */
    function sparkBurst(u, delay) {
        const box = el(doc, 'div', 'ac-intro-sparks', { 'aria-hidden': 'true' });
        const count = 18;
        for (let s = 0; s < count; s += 1) {
            const spark = el(doc, 'i', 'ac-intro__spark');
            const size = (1.8 + Math.random() * 2.6) * u;
            spark.style.width = `${size}px`;
            spark.style.height = `${size}px`;
            box.append(spark);
            const angle = ((s + Math.random() * 0.6) / count) * Math.PI * 2;
            const dist = (32 + Math.random() * 26) * u;
            const x = Math.cos(angle) * dist;
            const y = Math.sin(angle) * dist * 0.82;
            play(
                spark,
                [
                    { transform: 'translate(-50%, -50%) scale(0.2) rotate(0deg)', opacity: 0 },
                    { transform: `translate(calc(-50% + ${x * 0.55}px), calc(-50% + ${y * 0.55}px)) scale(1) rotate(45deg)`, opacity: 1, offset: 0.35 },
                    { transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(0.4) rotate(90deg)`, opacity: 0 },
                ],
                { duration: 950 + Math.random() * 450, delay: delay + Math.random() * 140, easing: 'cubic-bezier(.2,.7,.3,1)' },
            );
        }
        return box;
    }

    /** 一张卡的完整卡面落在哪一叶的哪一面 */
    function locateFullFace(index) {
        for (let li = 0; li < leafPlan.length; li += 1) {
            const spec = leafPlan[li];
            for (const side of ['front', 'back']) {
                const face = spec[side];
                if (face.kind === 'cards' && face.view === 'full' && face.page.cards.includes(index)) {
                    return { leafIndex: li, side };
                }
            }
        }
        return null;
    }

    /**
     * 读取入册物理来处。只有 html[data-ac-origin=a|b|c] 是显式选择，其余（含没有属性的正式默认）都返回 'default'：
     * 标准档走原版流畅演出，厚重档走来处 B（卡套抽出）。
     */
    /** 见 fly() 里的 env.lane：同一页里正上方还有卡槽才需要让路 */
    function laneOf(slot, at) {
        const page = slot.closest('.ac-page');
        const above = [...page.querySelectorAll('.ac-slot')].some((other) => {
            const box = other.getBoundingClientRect();
            return box.bottom <= at.top + 1 && box.left < at.right && box.right > at.left;
        });
        if (!above) return 0;
        const box = page.getBoundingClientRect();
        return at.left + at.right > box.left + box.right ? 1 : -1;
    }

    function introOriginOf() {
        const value = doc.documentElement?.dataset?.acOrigin?.toLowerCase();
        return value === 'a' || value === 'b' || value === 'c' ? value : 'default';
    }

    /**
     * 一张新卡入册。按游玩时长分三档（见 introfx.js）：闪电、标准、厚重。
     * 标准档：背面朝上从书中央浮现（显式 a/b/c 时按物理来处进场）→ 翻到正面（星芒炸开、流光扫过）→ 从侧面的袋口插进膜下。
     * 厚重档：默认来处 B；显式 a/b/c 时按所选来处。
     * 两种装订都把完整正面放在右页，落下去不用再翻一次。
     */
    async function fly(i) {
        const card = list[i];
        const location = locateFullFace(i);
        const leaf = leaves.get(location?.leafIndex);
        const side = location?.side;
        const slot = leaf?.querySelector(`.ac-leaf__face--${side} .ac-slot[data-index="${i}"]`);
        const reveal = () => {
            hidden.delete(card.appid);
            // 正面和封面的两个卡槽都要放行，它们可能在相邻的两叶上
            for (const node of book.querySelectorAll(`.ac-slot[data-index="${i}"]`)) {
                node.removeAttribute('data-incoming');
            }
        };

        if (reduceMotion?.matches) return reveal();
        const box = book.getBoundingClientRect();
        const at = slot?.getBoundingClientRect();
        if (!at?.width || !box.width) return reveal();

        const x = at.left - box.left;
        const y = at.top - box.top;
        // 出场位置：书的正中（书脊正上方）
        const cx = box.width / 2 - (x + at.width / 2);
        const cy = box.height / 2 - (y + at.height / 2);
        // 单页一张时卡槽高 74cqh，此时 u 恰好是 1cqh；单页四张时等比缩小
        const u = at.height / SLOT_HEIGHT_CQH;
        const film = slot.closest('.ac-page')?.querySelector('.ac-page__film') ?? null;
        const realCard = slot.querySelector('.ac-card') ?? null;

        const veil = el(doc, 'div', 'ac-intro-veil', { 'aria-hidden': 'true' });
        const burst = el(doc, 'div', 'ac-intro-burst', { 'aria-hidden': 'true' });
        burst.style.width = `${128 * u}px`;
        const stage = el(doc, 'div', 'ac-intro', { 'aria-hidden': 'true' });
        stage.style.cssText = `left:${x}px;top:${y}px;width:${at.width}px;height:${at.height}px;visibility:hidden`;
        const mover = el(doc, 'div', 'ac-intro__card');
        const shadow = el(doc, 'div', 'ac-intro__shadow');
        shadow.style.filter = `blur(${2.6 * u}px)`;
        shadow.style.borderRadius = `${3 * u}px`;
        const flipper = el(doc, 'div', 'ac-intro__flip');
        const front = ghostFace(card, 'front');
        const back = ghostFace(card, 'back');
        const sheen = el(doc, 'div', 'ac-intro__sheen');
        sheen.append(el(doc, 'i'));
        front.firstChild.append(sheen);
        flipper.append(front, back);
        // 翻面时看得见的卡边。正面留在原平面上，落槽那一刻和真卡严丝合缝
        if (introTierOf(card) !== 'fast') {
            const rim = addRim(flipper, { width: at.width, height: at.height, offset: 'behind' });
            rim.light(0, -30);
            back.style.transform = `translateZ(${-rim.depth}px) rotateY(180deg)`;
        }
        mover.append(shadow, flipper);
        stage.append(mover);
        applyTone(front, card);
        book.append(stage);

        const extras = [];
        const flyTimers = new Set();
        const flyAnims = new Set();
        let cleaned = false;

        const playLocal = (node, keyframes, options) => play(node, keyframes, options, flyAnims);

        const clearInserting = () => {
            slot.removeAttribute('data-inserting');
            slot.removeAttribute('data-seated');
            film?.removeAttribute('data-inserting');
        };

        const cleanup = () => {
            if (cleaned) return;
            cleaned = true;
            for (const id of flyTimers) {
                win.clearTimeout(id);
                timers.delete(id);
            }
            flyTimers.clear();
            for (const anim of flyAnims) {
                anim.cancel();
                animations.delete(anim);
            }
            flyAnims.clear();
            clearInserting();
            for (const node of [veil, burst, ...extras, stage]) node.remove();
        };

        try {
            const tier = introTierOf(card);
            // 快速通关有两种演出轮流播，音效跟着演出走
            const act = tier === 'fast' ? (introFastStyle?.() ?? nextFastAct(win)) : tier;
            // 等图的同时把着色器编译好；显卡画布用不了时退回 introfx.js 的 canvas 版
            const [, glReady] = await Promise.all([imagesReady(stage), tier === 'fast' ? warmIntroGl(act) : false]);
            if (disposed) return;

            const origin = introOriginOf();
            stage.style.visibility = '';
            book.insertBefore(veil, stage);
            book.insertBefore(burst, stage);
            const pose = (dx, dy, scale, rotate = 0) => `translate(${dx}px, ${dy}px) rotate(${rotate}deg) scale(${scale})`;

            /* ── 轨迹采样 ──────────────────────────────────────────────────────
               来处与入膜的轨迹先在这里写成连续函数（位置、速度处处连续），再按约 16ms 一个点采成线性关键帧。
               替身、膜下真卡、膜面推光共用同一组时间点与同一个取整，所以任何一帧三者的位移都完全相同，
               袋口接缝不会漂，也不会因为两条缓动曲线不一致而在袋口上方停顿。 */
            const hermite = (p0, v0, p1, v1, T, s) => {
                const s2 = s * s;
                const s3 = s2 * s;
                return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * v0 * T + (3 * s2 - 2 * s3) * p1 + (s3 - s2) * v1 * T;
            };
            const ease = (a, b, t) => {
                if (t <= a) return 0;
                if (t >= b) return 1;
                const s = (t - a) / (b - a);
                return s * s * (3 - 2 * s);
            };
            const timeGrid = (marks, step = 16) => {
                const out = [];
                for (let i = 1; i < marks.length; i += 1) {
                    const a = marks[i - 1];
                    const b = marks[i];
                    if (!(b > a)) continue;
                    const n = Math.max(1, Math.ceil((b - a) / step));
                    for (let k = 1; k <= n; k += 1) out.push(k === n ? b : a + ((b - a) * k) / n);
                }
                return out;
            };
            const r3 = (v) => Math.round(v * 1000) / 1000;

            /**
             * 物理来处（标准 / 厚重共用，不用 opacity:0）：A 书下沿递入、B 玻璃纸卡套抽出、C 高处落影。
             * 无显式来处（'default'）时厚重档取 B；标准档用原来的开场：从书中央浮现，不带来处。
             */
            const startOrigin = ({ appear, end, heavy }) => {
                const kind = origin === 'default' ? 'b' : origin;
                const sDx = (heavy ? 4.8 : 3.8) * u;
                const sDy = (heavy ? 6.8 : 5.4) * u;
                const sOp = heavy ? 0.82 : 0.78;
                const holdPose = pose(cx, cy, 1.1, heavy ? -1.2 : -2.5);
                const endShadowEase = heavy ? 'cubic-bezier(.6,0,.4,1)' : 'linear';

                if (origin === 'default' && !heavy) {
                    const lying = `translate(${sDx}px, ${sDy}px) scale(1, 1)`;
                    return {
                        sDx,
                        sDy,
                        sOp,
                        moverFrames: [
                            { transform: pose(cx, cy + 12 * u, 0.66, -7), opacity: 0, offset: 0, easing: 'cubic-bezier(.2,.8,.2,1)' },
                            { transform: holdPose, opacity: 1, offset: appear / end, easing: 'ease-in-out' },
                        ],
                        shadowFrames: [
                            { opacity: 0, transform: lying, offset: 0 },
                            { opacity: sOp, transform: lying, offset: appear / end, easing: endShadowEase },
                        ],
                    };
                }

                if (kind === 'b') {
                    /*
                     * 卡套：哑光玻璃纸（glassine）收藏卡套——暖灰半透、纸纤维絮影、两侧折边、顶口居中一个半月形拇指缺口，
                     * 没有镜面光带，和书页上那层清透的护卡膜是两种材料。卡背朝上装在里面：
                     * 卡套连卡从书下沿外被托进画面，托到半空卡套先停住、顺势被往下抽，卡沿同一条轴线一路减速升到端详位；
                     * 空卡套沉回书下沿、在暗处淡出。整段只有一条轴线上的相对运动，没有横向乱飞。
                     */
                    const sleeve = el(doc, 'div', 'ac-intro-sleeve', { 'aria-hidden': 'true' });
                    const sleeveShadow = el(doc, 'div', 'ac-intro-sleeve-shadow', { 'aria-hidden': 'true' });
                    for (const node of [sleeve, sleeveShadow]) {
                        node.style.cssText = `left:${x}px;top:${y}px;width:${at.width}px;height:${at.height}px;--u:${r3(u)}px`;
                    }
                    sleeve.append(el(doc, 'i', 'ac-intro-sleeve__notch'));
                    // 影子落在书页上（在替身卡下面），卡套正面在替身卡上面
                    book.insertBefore(sleeveShadow, stage);
                    book.insertBefore(sleeve, stage.nextSibling);
                    extras.push(sleeveShadow, sleeve);

                    const hold = { s: 1.1, r: heavy ? -1.2 : -2.5 };
                    const rStart = heavy ? -5.5 : -7;
                    const rad = (hold.r * Math.PI) / 180;
                    const up = [Math.sin(rad), -Math.cos(rad)];
                    const Hs = at.height * hold.s;
                    // 起点：卡套顶口刚好在书下沿外。沿轴线一共要走 D
                    const D = (box.height / 2 + Hs * 0.62) / Math.cos(rad);
                    const base = [cx - up[0] * D, cy - up[1] * D];
                    const vIn = (1.9 * D) / appear;
                    const cardP = (t) => hermite(0, vIn, D, 0, appear, Math.min(1, Math.max(0, t / appear)));
                    const tP = appear * 0.3;
                    const tPeak = tP + appear * 0.14;
                    const tAway = appear + (heavy ? 420 : 240);
                    const pP = cardP(tP);
                    const vP = (cardP(tP + 0.5) - cardP(tP - 0.5)) / 1;
                    const pPeak = pP + vP * (tPeak - tP) * 0.5;
                    const drop = Hs * 1.7;
                    const sleeveP = (t) => {
                        if (t <= tP) return cardP(t);
                        if (t <= tPeak) return hermite(pP, vP, pPeak, 0, tPeak - tP, (t - tP) / (tPeak - tP));
                        const T = tAway - tPeak;
                        return hermite(pPeak, 0, pPeak - drop, (-1.2 * drop) / T, T, Math.min(1, (t - tPeak) / T));
                    };
                    const rotOf = (t) => rStart + (hold.r - rStart) * ease(0, tP, t);
                    const sleeveRot = (t) => rotOf(t) + (heavy ? -2.4 : -3) * ease(tPeak, tAway, t);
                    const sleeveOp = (t) => 1 - ease(tPeak + (tAway - tPeak) * 0.4, tAway, t);
                    const at01 = (ms) => ms / end;
                    const sAt01 = (ms) => ms / tAway;
                    const where = (p) => [base[0] + up[0] * p, base[1] + up[1] * p];

                    const moverFrames = [0, ...timeGrid([0, tP, tPeak, appear])].map((t) => {
                        const [px, py] = where(cardP(t));
                        return { transform: pose(r3(px), r3(py), hold.s, r3(rotOf(t))), opacity: 1, offset: at01(t) };
                    });
                    moverFrames.at(-1).easing = 'ease-in-out';
                    const sleeveFrames = [0, ...timeGrid([0, tP, tPeak, tAway], 20)].map((t) => {
                        const [px, py] = where(sleeveP(t));
                        return { transform: pose(r3(px), r3(py), hold.s, r3(sleeveRot(t))), opacity: r3(sleeveOp(t)), offset: sAt01(t) };
                    });
                    playLocal(sleeve, sleeveFrames, { duration: tAway });
                    playLocal(sleeveShadow, sleeveFrames, { duration: tAway });

                    return {
                        sDx,
                        sDy,
                        sOp,
                        moverFrames,
                        // 卡在卡套里时影子交给卡套；抽出来以后才有自己的投影
                        shadowFrames: [
                            { opacity: 0.12, transform: `translate(${2 * u}px, ${3 * u}px) scale(1.02, 1.02)`, offset: 0 },
                            { opacity: 0.18, transform: `translate(${2.6 * u}px, ${3.8 * u}px) scale(1.02, 1.02)`, offset: at01(tPeak), easing: 'ease-in-out' },
                            { opacity: sOp, transform: `translate(${sDx}px, ${sDy}px) scale(1, 1)`, offset: at01(appear), easing: endShadowEase },
                        ],
                    };
                }

                if (kind === 'c') {
                    const highScale = heavy ? 1.56 : 1.52;
                    const dropY = box.height * 0.54 + at.height * 0.52 * highScale;
                    return {
                        sDx,
                        sDy,
                        sOp,
                        moverFrames: [
                            { transform: pose(cx - 12 * u, cy - dropY, highScale, heavy ? 4.5 : 6), opacity: 1, offset: 0, easing: 'cubic-bezier(.22,.68,.22,1)' },
                            { transform: pose(cx - 4 * u, cy - dropY * 0.32, 1.32, heavy ? 1.8 : 2.5), opacity: 1, offset: (appear * 0.42) / end, easing: 'cubic-bezier(.22,.78,.28,1)' },
                            { transform: holdPose, opacity: 1, offset: appear / end, easing: 'ease-in-out' },
                        ],
                        shadowFrames: [
                            { opacity: 0.24, transform: `translate(${16 * u}px, ${dropY / highScale + 6 * u}px) scale(1.38, 1.38)`, offset: 0, easing: 'cubic-bezier(.22,.68,.22,1)' },
                            { opacity: 0.52, transform: `translate(${9 * u}px, ${(dropY * 0.32) / 1.32 + 6 * u}px) scale(1.18, 1.18)`, offset: (appear * 0.42) / end, easing: 'cubic-bezier(.22,.78,.28,1)' },
                            { opacity: sOp, transform: `translate(${sDx}px, ${sDy}px) scale(1, 1)`, offset: appear / end, easing: endShadowEase },
                        ],
                    };
                }

                // A：书下沿递入，先只露影子再见卡
                const riseY = box.height * 0.54 + at.height * 0.52;
                return {
                    sDx,
                    sDy,
                    sOp,
                    moverFrames: [
                        { transform: pose(cx - 5 * u, cy + riseY, heavy ? 0.94 : 0.92, heavy ? -6.5 : -9), opacity: 1, offset: 0, easing: 'cubic-bezier(.18,.86,.28,1)' },
                        { transform: pose(cx - 1.5 * u, cy + riseY * 0.22, 1.04, heavy ? -2.8 : -4.2), opacity: 1, offset: (appear * 0.48) / end, easing: 'cubic-bezier(.22,.82,.32,1)' },
                        { transform: holdPose, opacity: 1, offset: appear / end, easing: 'ease-in-out' },
                    ],
                    shadowFrames: [
                        { opacity: 0.42, transform: `translate(${3 * u}px, ${-(box.height * 0.24)}px) scale(1.06, 1.06)`, offset: 0, easing: 'cubic-bezier(.22,.75,.35,1)' },
                        { opacity: 0.64, transform: `translate(${3.4 * u}px, ${-3 * u}px) scale(1.03, 1.03)`, offset: (appear * 0.42) / end, easing: 'ease-out' },
                        { opacity: sOp, transform: `translate(${sDx}px, ${sDy}px) scale(1, 1)`, offset: appear / end, easing: endShadowEase },
                    ],
                };
            };

            /**
             * 入膜：侧开袋口，接缝固定不动。
             * 卡槽在右页时袋口是窗口靠书脊的那条竖边（左页反之）——侧开式收藏页，卡从书脊一侧平推进膜下。
             * （顶开袋口要求卡先整张悬在窗口正上方：单卡页那是 74cqh，窗口上沿到屏幕顶只有十几 cqh，卡会大半出屏，所以用侧开。）
             * · 替身在膜上：.ac-intro 在插入段挂一个静态半平面 clip-path，只留袋口外侧；
             * · 真卡在膜下：开膜时卡盒本来就按窗口圆角 overflow:clip，这里只平移它的倾斜层 .ac-card__tilt，由窗口自己裁出袋口内侧；
             * · 两边的位移出自同一个函数、同一组采样点，接缝一帧都不会漂；裁切都是静态的，不随时间插值。
             * 轨迹：端详位 → 一边落向纸面一边对准袋口（需要时先回摆、留出助推距离）→ 带着速度过袋口 → 进袋先加速再收住 →
             * 落底 0.4% 轻回弹（膜下微微一鼓，只放大不缩小，不会在窗口边露出衬底）。全程速度连续，袋口上方不停顿。
             * 膜面推光是一道跟着卡前沿走的竖向亮脊（膜被卡边顶起来），只在窗口里、离袋口越近越淡，不在接缝处勾亮线。
             * 返回 flyAt 之后的替身与投影关键帧（offset 以 end 为全长），由调用方接在前半程后面。
             */
            const scheduleInsert = ({ flyAt, insertAt, seatAt, reboundAt, end, hold, lift, wobble = 0 }) => {
                const W = at.width;
                // 书中心在卡槽左边 → 卡槽在右页，袋口在窗口左沿，卡向右推进；反之亦然
                const dir = cx <= 0 ? 1 : -1;
                const ready = -dir * W;
                const T1 = Math.max(1, insertAt - flyAt);
                const T2 = Math.max(1, seatAt - insertAt);
                const vIn = (0.75 * W) / T2;
                const runUp = 0.14 * W;
                const behind = ready - dir * runUp;
                const backswing = dir * (hold.x - behind) > 0;
                const tAlign = insertAt - Math.min(T1 * 0.36, T2 * 0.55);
                const yDone = insertAt - Math.min(90, T1 * 0.12);
                const sDone = insertAt - Math.min(50, T1 * 0.06);
                const rDone = insertAt - Math.min(110, T1 * 0.14);
                const bounce = 0.004;

                const X = (t) => {
                    if (t <= flyAt) return hold.x;
                    if (t < insertAt) {
                        if (!backswing) return hermite(hold.x, 0, ready, dir * vIn, T1, (t - flyAt) / T1);
                        if (t < tAlign) return hermite(hold.x, 0, behind, 0, tAlign - flyAt, (t - flyAt) / (tAlign - flyAt));
                        return hermite(behind, 0, ready, dir * vIn, insertAt - tAlign, (t - tAlign) / (insertAt - tAlign));
                    }
                    if (t < seatAt) return hermite(ready, dir * vIn, 0, 0, T2, (t - insertAt) / T2);
                    return 0;
                };
                const Y = (t) => hold.y * (1 - ease(flyAt, yDone, t));
                const swell = (t) => (t < reboundAt ? bounce * ease(seatAt, reboundAt, t) : bounce * (1 - ease(reboundAt, end, t)));
                const S = (t) => (t < seatAt ? 1 + (hold.s - 1) * (1 - ease(flyAt, sDone, t)) : 1 + swell(t));
                const R = (t) => {
                    if (t >= rDone) return 0;
                    const p = Math.max(0, (t - flyAt) / (rDone - flyAt));
                    return hold.r * (1 - ease(flyAt, rDone, t)) + wobble * dir * Math.sin(Math.PI * p) ** 2;
                };

                const grid = timeGrid([flyAt, ...(backswing ? [tAlign] : []), insertAt, seatAt, reboundAt, end]);
                const Xs = new Map(grid.map((t) => [t, r3(X(t))]));
                Xs.set(insertAt, r3(ready));

                // 替身：飞到袋口外侧 → 过袋口 → 落底（之后被半平面裁满，不再可见）
                const moverFrames = grid.map((t) => ({ transform: pose(Xs.get(t), r3(Y(t)), t >= seatAt ? 1 : r3(S(t)), r3(R(t))), opacity: 1, offset: t / end }));

                // 替身投影：离纸面越高越远越淡。贴到纸面时收成卡身下面一道很淡的接触影（缩进卡边以内），
                // 所以 insertAt 那一帧挂上半平面裁切时，袋口内侧没有可见的影子被一刀切掉；进袋过程中再淡掉
                const contact = { dx: 0.3 * u, dy: 0.45 * u, op: 0.14, s: 0.96 };
                const shadowFrames = grid.map((t) => {
                    const h = t < insertAt ? (S(t) - 1) / Math.max(1e-6, hold.s - 1) : 0;
                    const fade = 1 - ease(insertAt, insertAt + T2 * 0.8, t);
                    const dx = contact.dx + (lift.dx - contact.dx) * h;
                    const dy = contact.dy + (lift.dy - contact.dy) * h;
                    const sc = contact.s + (1 - contact.s) * h;
                    return {
                        opacity: r3((contact.op + (lift.op - contact.op) * h) * fade),
                        transform: `translate(${r3(dx)}px, ${r3(dy)}px) scale(${r3(sc)}, ${r3(sc)})`,
                        offset: t / end,
                    };
                });

                // 替身的半平面裁切：insertAt 那一帧起只留袋口外侧（之前卡前沿还没到袋口，挂早挂晚都裁不到东西）
                const keep = dir > 0
                    ? 'polygon(-1000% -1000%, 0% -1000%, 0% 1100%, -1000% 1100%)'
                    : 'polygon(100% -1000%, 1100% -1000%, 1100% 1100%, 100% 1100%)';
                playLocal(stage, [{ clipPath: keep }, { clipPath: keep }], { delay: insertAt, duration: Math.max(1, end - insertAt), fill: 'forwards' });

                later(() => {
                    if (disposed || cleaned) return;
                    slot.setAttribute('data-inserting', '');
                    film?.setAttribute('data-inserting', '');
                }, insertAt, flyTimers);
                // 卡插到位，膜才被撑起来（pocket.css 的绷紧线和角褶）
                later(() => {
                    if (!disposed && !cleaned) slot.setAttribute('data-seated', '');
                }, seatAt, flyTimers);

                // 膜下真卡：只平移倾斜层，卡盒按窗口静态裁切。插入前停在袋口外（整张在窗口外，裁满不可见），
                // 提前 120ms 显出来，那时还裁得一点不剩
                const tilt = realCard?.querySelector('.ac-card__tilt');
                if (tilt) {
                    // 位移和显隐分成两条动画：混在一起就只能在主线程跑，会比替身慢一帧，袋口两边对不上
                    const showAt = Math.max(0, insertAt - 120);
                    playLocal(tilt, [
                        { translate: `${r3(ready)}px 0px`, scale: '1', offset: 0 },
                        ...grid
                            .filter((t) => t >= insertAt)
                            .map((t) => ({ translate: `${Xs.get(t)}px 0px`, scale: `${r3(S(t))}`, offset: t / end })),
                    ], { duration: end });
                    playLocal(tilt, [{ visibility: 'hidden' }, { visibility: 'hidden', offset: showAt / end }, { visibility: 'visible', offset: Math.min(insertAt, showAt + 1) / end }, { visibility: 'visible' }], { duration: end });
                }

                // 斜切边接触影：落底瞬间收紧
                const span = Math.max(1, end - insertAt);
                const seatRatio = Math.min(0.9, Math.max(0.2, T2 / span));
                const contactEl = el(doc, 'i', 'ac-intro-contact', { 'aria-hidden': 'true' });
                slot.append(contactEl);
                extras.push(contactEl);
                playLocal(
                    contactEl,
                    [
                        { opacity: 0, transform: 'scale(1.014)', offset: 0, easing: 'ease-in' },
                        { opacity: 0.48, transform: 'scale(1.006)', offset: seatRatio * 0.72, easing: 'cubic-bezier(.2,.85,.3,1)' },
                        { opacity: 1, transform: 'scale(1)', offset: seatRatio, easing: 'ease-out' },
                        { opacity: 0, transform: 'scale(1)', offset: 1 },
                    ],
                    { delay: insertAt, duration: span, fill: 'none' },
                );

                if (film) {
                    const pageBox = film.getBoundingClientRect();
                    // 膜被卡顶起来，整条反光带顺着推进方向让一让，再回位
                    const band = film.querySelector('.ac-film__band');
                    if (band && pageBox.width > 0) {
                        const pushX = dir * pageBox.width * 0.03;
                        const pushY = pageBox.height * 0.006;
                        playLocal(
                            band,
                            [
                                { translate: '0px 0px', offset: 0, easing: 'cubic-bezier(.3,.6,.35,1)' },
                                { translate: `${r3(pushX)}px ${r3(pushY)}px`, offset: seatRatio * 0.7, easing: 'cubic-bezier(.22,1,.36,1)' },
                                { translate: `${r3(-pushX * 0.18)}px ${r3(-pushY * 0.18)}px`, offset: Math.min(0.92, seatRatio + (1 - seatRatio) * 0.5), easing: 'ease-in-out' },
                                { translate: '0px 0px', offset: 1 },
                            ],
                            { delay: insertAt, duration: span, fill: 'none' },
                        );
                    }
                    // 卡前沿顶起的一道竖向亮脊：跟着前沿走，离袋口越近越淡，落底后收掉
                    if (pageBox.width > 0) {
                        const pulse = el(doc, 'div', 'ac-intro-film-pulse', { 'aria-hidden': 'true' });
                        pulse.style.cssText = `left:${at.left - pageBox.left}px;top:${at.top - pageBox.top}px;width:${at.width}px;height:${at.height}px`;
                        const ridge = el(doc, 'i');
                        pulse.append(ridge);
                        film.append(pulse);
                        extras.push(pulse);
                        const ridgeW = W * 0.26;
                        const lead = (t) => (dir > 0 ? Xs.get(t) + W : Xs.get(t));
                        const depth = (t) => (dir > 0 ? Xs.get(t) + W : W - Xs.get(t));
                        const glow = (t) => ease(0.18 * W, 0.36 * W, depth(t)) * (1 - 0.7 * ease(seatAt - T2 * 0.2, reboundAt, t)) * (1 - ease(reboundAt, end, t));
                        const ridgeFrames = [
                            { transform: `translateX(${r3(lead(insertAt) - ridgeW / 2)}px)`, opacity: 0, offset: 0 },
                            { transform: `translateX(${r3(lead(insertAt) - ridgeW / 2)}px)`, opacity: 0, offset: insertAt / end },
                            ...grid
                                .filter((t) => t > insertAt)
                                .map((t) => ({ transform: `translateX(${r3(lead(t) - ridgeW / 2)}px)`, opacity: r3(glow(t)), offset: t / end })),
                        ];
                        playLocal(ridge, ridgeFrames, { duration: end, fill: 'none' });
                    }
                }

                return { moverFrames, shadowFrames, dir };
            };

            const playStandard = () => {
                const { appear, flipAt, flip: flipMs, fly: flyMs } = STANDARD;
                const revealAt = flipAt + flipMs * 0.5;
                const flyAt = STANDARD_FLY_AT;
                const end = flyAt + flyMs;
                const insertAt = flyAt + flyMs * STANDARD.insert;
                const seatAt = STANDARD_LAND_AT;
                const reboundAt = seatAt + (end - seatAt) * 0.45;
                const sparks = sparkBurst(u, revealAt - 60);
                book.insertBefore(sparks, stage);
                extras.push(sparks);

                const at01 = (ms) => ms / end;
                const entry = startOrigin({ appear, end, heavy: false });
                const ins = scheduleInsert({
                    flyAt,
                    insertAt,
                    seatAt,
                    reboundAt,
                    end,
                    hold: { x: cx, y: cy, s: 1.12, r: 0 },
                    lift: { dx: entry.sDx, dy: entry.sDy, op: entry.sOp },
                    wobble: -0.6,
                });
                seatNudge(playLocal, book, { dir: ins.dir, u, landAt: seatAt, amount: 0.28, duration: 380 });

                playLocal(veil, [{ opacity: 0 }, { opacity: 1, offset: at01(appear) }, { opacity: 1, offset: at01(flyAt) }, { opacity: 0, offset: at01(insertAt) }, { opacity: 0 }], {
                    duration: end,
                    easing: 'linear',
                });
                playLocal(
                    burst,
                    [
                        { opacity: 0, transform: 'translate(-50%, -50%) rotate(0deg) scale(0.55)' },
                        { opacity: 0.5, transform: 'translate(-50%, -50%) rotate(6deg) scale(0.85)', offset: at01(appear) },
                        { opacity: 1, transform: 'translate(-50%, -50%) rotate(16deg) scale(1.08)', offset: at01(revealAt + 120) },
                        { opacity: 0.75, transform: 'translate(-50%, -50%) rotate(24deg) scale(1)', offset: at01(flyAt) },
                        { opacity: 0, transform: 'translate(-50%, -50%) rotate(30deg) scale(1.16)', offset: at01(insertAt) },
                        { opacity: 0, transform: 'translate(-50%, -50%) rotate(32deg) scale(1.2)' },
                    ],
                    { duration: end, easing: 'linear' },
                );
                playLocal(
                    shadow,
                    [
                        ...entry.shadowFrames,
                        { opacity: entry.sOp, transform: `translate(${entry.sDx}px, ${entry.sDy}px) scale(1, 1)`, offset: at01(flipAt), easing: 'cubic-bezier(.6,0,.4,1)' },
                        { opacity: entry.sOp, transform: `translate(${entry.sDx}px, ${entry.sDy}px) scale(0.1, 1)`, offset: at01(revealAt), easing: 'cubic-bezier(.6,0,.4,1)' },
                        { opacity: entry.sOp, transform: `translate(${entry.sDx}px, ${entry.sDy}px) scale(1, 1)`, offset: at01(flipAt + flipMs) },
                        { opacity: entry.sOp, transform: `translate(${entry.sDx}px, ${entry.sDy}px) scale(1, 1)`, offset: at01(flyAt) },
                        ...ins.shadowFrames,
                    ],
                    { duration: end },
                );
                playLocal(
                    flipper,
                    [
                        { transform: 'rotateY(180deg)' },
                        { transform: 'rotateY(180deg)', offset: at01(flipAt), easing: 'cubic-bezier(.62,0,.3,1)' },
                        { transform: 'rotateY(-8deg)', offset: at01(flipAt + flipMs * 0.82), easing: 'ease-out' },
                        { transform: 'rotateY(0deg)', offset: at01(flipAt + flipMs) },
                        { transform: 'rotateY(0deg)' },
                    ],
                    { duration: end },
                );
                playLocal(sheen.firstChild, [{ transform: 'translateX(-160%) skewX(-18deg)' }, { transform: 'translateX(330%) skewX(-18deg)' }], {
                    duration: 760,
                    delay: flipAt + flipMs * 0.7,
                    easing: 'cubic-bezier(.3,.1,.3,1)',
                });
                return playLocal(
                    mover,
                    [
                        ...entry.moverFrames,
                        { transform: pose(cx, cy - 1.5 * u, 1.2, 0), opacity: 1, offset: at01(revealAt), easing: 'ease-in-out' },
                        { transform: pose(cx, cy, 1.12, 0), opacity: 1, offset: at01(flipAt + flipMs) },
                        { transform: pose(cx, cy, 1.12, 0), opacity: 1, offset: at01(flyAt) },
                        ...ins.moverFrames,
                    ],
                    { duration: end },
                );
            };

            /**
             * 火和电是直接在卡槽上现身的，替身整段都压在膜外面。收尾前把膜淡进来，
             * 换回真卡的那一帧膜已经盖好了，不会突然多出一层反光。
             */
            const layFilm = (end) => {
                const pageBox = film?.getBoundingClientRect();
                if (!pageBox?.width) return;
                const cover = el(doc, 'div', 'ac-intro-film', { 'aria-hidden': 'true' });
                cover.dataset.side = slot.closest('.ac-page--left') ? 'left' : 'right';
                cover.style.cssText = `left:${x}px;top:${y}px;width:${at.width}px;height:${at.height}px`;
                const sheet = el(doc, 'div');
                sheet.style.cssText = `left:${pageBox.left - at.left}px;top:${pageBox.top - at.top}px;width:${pageBox.width}px;height:${pageBox.height}px`;
                sheet.append(film.cloneNode(true));
                cover.append(sheet);
                book.append(cover);
                extras.push(cover);
                playLocal(cover, [{ opacity: 0 }, { opacity: 1 }], { delay: end - 340, duration: 300, easing: 'ease-in-out', fill: 'both' });
            };

            if (introSound?.()) {
                introAudio ??= createIntroSound(win);
                const landAt = { lightning: glReady ? ARC.land : LIGHTNING.land, fire: glReady ? FORGE.land : FIRE.land, heavy: HEAVY_LAND_AT, standard: STANDARD_LAND_AT }[act];
                introAudio.play(act, landAt);
            }
            const env = {
                doc,
                book,
                play: playLocal,
                pose,
                stage,
                mover,
                shadow,
                flipper,
                sheen,
                veil,
                burst,
                startOrigin,
                scheduleInsert,
                addExtra: (...nodes) => extras.push(...nodes),
                size: { width: box.width, height: box.height },
                target: { x: x + at.width / 2, y: y + at.height / 2 },
                slot: { width: at.width, height: at.height },
                cx,
                cy,
                u,
                // 四卡页下面一排：头顶是上一排的卡，电光要从两侧的空白里下来。-1 走左边、1 走右边，0 从正上方
                lane: laneOf(slot, at),
            };
            const acts = {
                lightning: glReady ? (scene) => playArcIntro(scene, introGl) : playLightningIntro,
                fire: glReady ? (scene) => playForgeIntro(scene, introGl) : playFireIntro,
                heavy: playHeavyIntro,
                standard: playStandard,
            };
            const landed = acts[act](env);
            if (act === 'fire') layFilm(glReady ? FORGE.end : FIRE.end);
            if (act === 'lightning') layFilm(glReady ? ARC.end : LIGHTNING.end);

            await landed;
            if (disposed) return;

            // 落槽：真卡已在膜下就位；放行卡槽并撤去插入态，徽章上掠过一道光
            reveal();
            clearInserting();
            realCard?.setAttribute('data-shine', '');
            later(() => realCard?.removeAttribute('data-shine'), 1600);

            await new Promise((resolve) => win.requestAnimationFrame(resolve));
        } finally {
            cleanup();
        }
    }

    /** 只换掉第 i 张卡的完整卡面（封面那一面不受徽章和杯数影响，不动它，免得图片重新加载闪一下） */
    function refreshFullFace(i) {
        for (const [li, leaf] of leaves) {
            const spec = leafPlan[li];
            for (const side of ['front', 'back']) {
                const face = spec[side];
                if (face.kind !== 'cards' || face.view !== 'full' || !face.page.cards.includes(i)) continue;
                const node = leaf.querySelector(`.ac-leaf__face--${side} .ac-card[data-index="${i}"]`);
                if (!node) continue;
                const fresh = buildCard(i, side, 'full');
                node.replaceWith(fresh);
                applyTone(fresh.parentElement, list[i]);
            }
        }
    }

    /**
     * 徽章翻新（时间轴见 upgradefx.js）：DLC 成就集合也打通了，这张卡从卡槽里再拿起来一次。
     * 进来时卡槽里还是旧样子（蓝徽章、只算本体的杯数）；替身卡被拿起的同一帧，
     * 卡槽里的卡悄悄换成新样子藏着，等替身放回去时再露出来，落槽那一刻严丝合缝。
     * @param {number} i      这张卡在 list 里的下标（此刻 list[i] 还是旧样子）
     * @param {object} after  翻新之后的卡（allSets: true，杯数算上 DLC）
     */
    async function refit(i, after) {
        const before = list[i];
        const finish = () => {
            hidden.delete(after.appid);
            list[i] = after;
            refreshFullFace(i);
        };
        const location = locateFullFace(i);
        const leaf = leaves.get(location?.leafIndex);
        const side = location?.side;
        const slot = leaf?.querySelector(`.ac-leaf__face--${side} .ac-slot[data-index="${i}"]`);
        const box = book.getBoundingClientRect();
        const at = slot?.getBoundingClientRect();
        if (!at?.width || !box.width) return finish();

        const x = at.left - box.left;
        const y = at.top - box.top;
        // 拿在手里时在书的正中（书脊正上方）
        const cx = box.width / 2 - (x + at.width / 2);
        const cy = box.height / 2 - (y + at.height / 2);
        const u = at.height / SLOT_HEIGHT_CQH;

        const veil = el(doc, 'div', 'ac-intro-veil', { 'aria-hidden': 'true' });
        const burst = el(doc, 'div', 'ac-intro-burst', { 'aria-hidden': 'true' });
        burst.style.width = `${128 * u}px`;
        const stage = el(doc, 'div', 'ac-intro', { 'aria-hidden': 'true' });
        stage.style.cssText = `left:${x}px;top:${y}px;width:${at.width}px;height:${at.height}px`;
        const mover = el(doc, 'div', 'ac-intro__card');
        const shadow = el(doc, 'div', 'ac-intro__shadow');
        shadow.style.filter = `blur(${2.6 * u}px)`;
        shadow.style.borderRadius = `${3 * u}px`;
        const flipper = el(doc, 'div', 'ac-intro__flip');
        // 替身就是旧卡：拿起来的那一刻和卡槽里的一模一样
        const front = ghostFace(before, 'front');
        const ghost = front.firstChild;
        const sheen = el(doc, 'div', 'ac-intro__sheen');
        sheen.append(el(doc, 'i'));
        ghost.append(sheen);
        const badge = front.querySelector('.ac-cf__badge');
        const fill = el(doc, 'div', 'ac-upgrade__fill');
        badge?.append(fill);
        // 「全集合 日期」那一行先叠在细线上藏着（净高为 0，替身和卡槽里的旧卡一样高），光球汇入的同时从中间展开
        const rule = front.querySelector('.ac-cf__rule');
        const setsRule = rule ? createSetsRule(doc, after) : null;
        if (setsRule) {
            setsRule.style.marginTop = 'calc(-1px - 5.45cqw)';
            // 开演前先藏好（字和两侧的蓝紫线都透明），怎么展开见 upgradefx.js revealSetsRule
            for (const node of setsRule.children) node.style.opacity = '0';
            rule.after(setsRule);
        }
        flipper.append(front);
        mover.append(shadow, flipper);
        mover.style.opacity = '0'; // 图还没加载好之前先藏着
        stage.append(mover);
        applyTone(front, before);
        book.append(stage);

        await imagesReady(stage);
        if (disposed || !badge) {
            stage.remove();
            if (!disposed) finish();
            return;
        }

        // 宝珠中心离卡槽中心多远（还没开演，替身正压在卡槽上，量出来的就是原尺寸）
        const stageBox = stage.getBoundingClientRect();
        const badgeBox = badge.getBoundingClientRect();
        const orb = {
            dx: badgeBox.left + badgeBox.width / 2 - (stageBox.left + stageBox.width / 2),
            dy: badgeBox.top + (badgeBox.height * 47) / 118 - (stageBox.top + stageBox.height / 2),
            r: badgeBox.width * 0.19,
        };

        // 统计栏换成新卡的版式（第一次拿到稀有成就时会多出金杯那一格），数字先停在旧的上面
        const oldStats = front.querySelector('.ac-cf__stats');
        const stats = createCardStats(doc, after);
        setCardStats(stats, before);
        const gain =
            (Number(after.rare) || 0) - (Number(before.rare) || 0) + (Number(after.common) || 0) - (Number(before.common) || 0);
        const timeline = upgradeTimeline(upgradeOrbCount(gain));
        const steps = upgradeSteps(before, after, timeline.count);

        const extras = [];
        book.insertBefore(veil, stage);
        book.insertBefore(burst, stage);
        const pose = (dx, dy, scale, rotate = 0) => `translate(${dx}px, ${dy}px) rotate(${rotate}deg) scale(${scale})`;

        // 音效先排上：它要同步渲染几十毫秒，这时候卡还压在卡槽里没动，卡顿看不出来
        if (introSound?.()) {
            introAudio ??= createIntroSound(win);
            introAudio.playUpgrade(timeline);
        }

        // 拿起的同一帧：卡位空出来泛着紫光；里面已经悄悄换成新卡藏着，图片趁这几秒加载好
        hidden.add(after.appid);
        slot.setAttribute('data-incoming', '');
        slot.setAttribute('data-upgrade', '');
        list[i] = after;
        refreshFullFace(i);

        const landed = playUpgrade({
            doc,
            book,
            play,
            pose,
            stage,
            mover,
            shadow,
            flipper,
            sheen,
            veil,
            burst,
            addExtra: (...nodes) => extras.push(...nodes),
            size: { width: box.width, height: box.height },
            target: { x: x + at.width / 2, y: y + at.height / 2 },
            slot: { width: at.width, height: at.height },
            cx,
            cy,
            u,
            badge,
            fill,
            ghost,
            orb,
            rule,
            setsRule,
            timeline,
            onAbsorb: (k) => {
                if (k === 0 && oldStats?.isConnected) oldStats.replaceWith(stats);
                return setCardStats(stats, steps[k]);
            },
        });

        await landed;
        if (disposed) return;

        // 放回：真卡现身、替身撤走（同一帧），卡位亮一圈紫光，新徽章的宝珠上再掠过一道光
        hidden.delete(after.appid);
        // 演出途中书可能重建过（比如窗口缩放），卡位节点换了：按下标找，正面和封面的卡位都放行
        for (const node of book.querySelectorAll(`.ac-slot[data-index="${i}"]`)) {
            node.removeAttribute('data-incoming');
            node.removeAttribute('data-upgrade');
        }
        const liveSlot = slot.isConnected
            ? slot
            : (() => {
                  const where = locateFullFace(i);
                  return leaves.get(where?.leafIndex)?.querySelector(`.ac-leaf__face--${where?.side} .ac-slot[data-index="${i}"]`) ?? slot;
              })();
        const ring = el(doc, 'i', 'ac-intro-ring', { 'aria-hidden': 'true' });
        ring.style.borderRadius = `${3 * u}px`;
        ring.style.boxShadow = `0 0 0 ${0.45 * u}px rgba(232, 176, 246, 0.9), 0 0 ${5 * u}px ${1 * u}px rgba(196, 104, 216, 0.45)`;
        liveSlot.append(ring);
        play(ring, [{ opacity: 0.95, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.08)' }], {
            duration: 1300,
            easing: 'cubic-bezier(.2,.8,.2,1)',
        }).then(() => ring.remove());
        const real = liveSlot.querySelector('.ac-card');
        real?.setAttribute('data-shine', '');
        later(() => real?.removeAttribute('data-shine'), 1600);

        await new Promise((resolve) => win.requestAnimationFrame(resolve));
        for (const node of [veil, burst, ...extras, stage]) node.remove();
    }

    /**
     * 一批卡翻新：先按旧样子摆好整册，翻到第一张，逐张拿起来翻新。
     * changes：[{ appid, from: { rare, common, total, playtimeMin } }]，from 是只算本体时的数字。
     */
    async function runUpgrade(newCards, changes) {
        const byId = new Map(changes.map((change) => [change.appid, change.from ?? {}]));
        const after = newCards.slice();
        list = after.map((card) => (byId.has(card.appid) ? cardBeforeUpgrade(card, byId.get(card.appid)) : card));
        n = list.length;
        buildPagination();
        renderTitleStats();

        // 和入册一样从编号小的开始，最后停在最新的那一张上
        const targets = list
            .map((c, i) => (byId.has(c.appid) ? i : -1))
            .filter((i) => i >= 0)
            .sort((a, b) => (sequential ? a - b : b - a));
        const limit = perPage === 1 ? MAX_INTRO : perPage;
        const animated = reduceMotion?.matches ? [] : targets.slice(-limit);
        // 超出上限的、或者系统设置了减少动态效果的，直接换成新样子
        for (const i of targets) if (!animated.includes(i)) list[i] = after[i];

        let currentSpread = spreadOfIndex(animated[0] ?? targets.at(-1) ?? 0);
        k = clampLeaf(currentSpread);
        rebuild();

        for (let s = 0; s < animated.length; s += 1) {
            const i = animated[s];
            const targetSpread = spreadOfIndex(i);
            if (targetSpread !== currentSpread) {
                if (targetSpread === currentSpread + 1) await flip(1);
                else {
                    k = clampLeaf(targetSpread);
                    rebuild();
                }
                currentSpread = k;
            }
            if (disposed) return false;
            // 先让人看清卡槽里还是那枚蓝徽章，再拿起来
            await wait(s === 0 ? 520 : 200);
            if (disposed) return false;
            await refit(i, after[i]);
            if (disposed) return false;
        }

        list = after;
        hidden.clear();
        for (const slot of book.querySelectorAll('.ac-slot[data-incoming], .ac-slot[data-upgrade]')) {
            slot.removeAttribute('data-incoming');
            slot.removeAttribute('data-upgrade');
        }
        renderTitleStats();
        if (targets.length) live.textContent = STR.book.upgraded(targets.map((i) => list[i].name).reverse());
        house?.refresh(list);
        notifyPage();
        return true;
    }

    async function runIntro(newCards, appids) {
        const ids = new Set(appids);
        list = newCards.slice();
        n = list.length;
        buildPagination();
        renderTitleStats();
        // 从编号小的那张开始收，最后停在最新的那一张上：
        // 最新优先的 list 是新的在前，倒序取；顺序入册的 list 是旧的在前，正序取。
        const targets = list
            .map((c, i) => (ids.has(c.appid) ? i : -1))
            .filter((i) => i >= 0)
            .sort((a, b) => (sequential ? a - b : b - a));
        // 单页四张时可以一次收满一页；单页一张时保留原来的 3 张上限
        const limit = perPage === 1 ? MAX_INTRO : perPage;
        const animated = reduceMotion?.matches ? [] : targets.slice(-limit);
        hidden = new Set(animated.map((i) => list[i].appid));

        // 展开第一张新卡所在的对开页（正面朝上）
        let currentSpread = spreadOfIndex(animated[0] ?? targets.at(-1) ?? 0);
        k = clampLeaf(currentSpread);
        rebuild();

        for (let s = 0; s < animated.length; s += 1) {
            const i = animated[s];
            const targetSpread = spreadOfIndex(i);
            if (targetSpread !== currentSpread) {
                // 同页的新卡直接依次落槽；下一张在下一页就真的往后翻，跨页则直接摊到那一页
                if (targetSpread === currentSpread + 1) await flip(1);
                else {
                    k = clampLeaf(targetSpread);
                    rebuild();
                }
                currentSpread = k;
            }
            if (disposed) return false;
            await wait(s === 0 ? 260 : 120);
            if (disposed) return false;
            await fly(i);
            if (disposed) return false;
        }

        hidden.clear();
        for (const slot of book.querySelectorAll('.ac-slot[data-incoming]')) slot.removeAttribute('data-incoming');
        live.textContent = STR.book.introduced(targets.map((i) => list[i].name).reverse());
        house?.refresh(list);
        house?.celebrate(list[targets.at(-1)]);
        notifyPage();
        return true;
    }

    /**
     * 新收录的卡入册。newCards 是含新卡在内、已经排好序的整册；appids 是新卡。
     * @returns {Promise<boolean>} 播完为 true；书在中途被销毁为 false
     */
    function introduce(newCards, appids) {
        return perform(
            () => runIntro(newCards, appids),
            () => {
                hidden.clear();
                rebuild();
            },
        );
    }

    /**
     * 徽章翻新：本体早已全成就的卡，DLC 成就集合也打通了。newCards 是翻新后的整册（这几张 allSets: true、
     * 杯数算上 DLC），changes 列出是哪几张、翻新前只算本体时的数字（见 runUpgrade）。
     * @returns {Promise<boolean>} 播完为 true；书在中途被销毁为 false
     */
    function upgrade(newCards, changes) {
        return perform(
            () => runUpgrade(newCards, changes),
            () => {
                hidden.clear();
                list = newCards.slice();
                n = list.length;
                buildPagination();
                k = clampLeaf(k);
                renderTitleStats();
                rebuild();
            },
        );
    }

    async function runReplay(appid) {
        const index = list.findIndex((card) => card.appid === appid);
        if (index < 0) return true;
        // 从背面那一页抽出来的：正面在相邻的一开，先翻过去
        const target = clampLeaf(spreadOfIndex(index));
        const moved = target !== k;
        if (moved) {
            if (Math.abs(target - k) === 1) await flip(target - k);
            else {
                k = target;
                rebuild();
            }
        }
        if (disposed) return false;
        await wait(120);
        if (disposed) return false;
        await fly(index);
        if (disposed) return false;
        live.textContent = STR.book.replayed(list[index].name);
        if (moved) notifyPage();
        return true;
    }

    /** 卡片抽出来停稳就先备着：着色器现编要将近一秒，小图现下也要几百毫秒，等点下去再做，卡片离场后会干等 */
    function prepareReplay(card) {
        let done = false;
        return () => {
            if (done || disposed) return;
            done = true;
            const box = el(doc, 'div');
            box.append(ghostFace(card, 'front'), ghostFace(card, 'back'));
            void imagesReady(box);
            if (introTierOf(card) === 'fast') void warmIntroGl(introFastStyle?.() ?? peekFastAct(win));
        };
    }

    /**
     * 重新入册：检视里的卡离场之后，把它的入册动画原样再演一遍。只是重看，不改列表，也不动「已入册」的记录。
     * @returns {Promise<boolean>} 播完为 true；书在中途被销毁为 false
     */
    function replayIntro(appid) {
        hidden.add(appid);
        for (const slot of book.querySelectorAll('.ac-slot[data-index]')) {
            if (list[Number(slot.dataset.index)]?.appid === appid) slot.setAttribute('data-incoming', '');
        }
        const recover = () => {
            hidden.clear();
            rebuild();
        };
        return perform(() => runReplay(appid), recover).then((done) => {
            const index = done && !disposed ? list.findIndex((card) => card.appid === appid) : -1;
            const idle = !doc.activeElement || doc.activeElement === doc.body;
            // 焦点还给刚插回去的卡，键盘可以接着操作
            if (index >= 0 && idle) [...book.querySelectorAll(`.ac-card[data-index="${index}"]`)].find((node) => node.tabIndex === 0)?.focus({ preventScroll: true });
            return done;
        });
    }

    /** 入册、翻新和重新入册共用：等翻页停下再开演，演出期间书页不接收指针，演完了再处理排在后面的重排 */
    function perform(run, recover) {
        cancelInspection();
        // 上一场还没演完（比如正在重新入册，又来了新卡）：排在它后面
        if (finishIntro) return onStage.then(() => perform(run, recover));
        onStage = new Promise((resolve) => {
            const settle = (done) => {
                if (finishIntro !== settle) return;
                finishIntro = null;
                introducing = false;
                delete book.dataset.intro;
                // 刚放行的卡马上就能点、能抽出来，不用等下一次翻页
                if (!disposed) syncCardFocus();
                resolve(done);
            };
            const start = () => {
                if (disposed) return settle(false);
                if (busy) return later(start, 120);
                // 书还合着：先把封面翻开，新卡再入册
                if (bookCover.shut) {
                    openTo = null;
                    return openCover().then(start, start);
                }
                introducing = true;
                book.dataset.intro = '';
                resetTilt();
                run().then(
                    (done) => {
                        settle(done);
                        if (done && deferredCards) {
                            const next = deferredCards;
                            deferredCards = null;
                            api.replaceCards(next);
                        }
                    },
                    () => {
                        recover();
                        settle(true);
                    },
                );
            };
            finishIntro = settle;
            start();
        });
        return onStage;
    }

    const api = {
        /** 当前页最靠前那张卡的列表下标（0 = 最新完成的那一张，落在最后一页） */
        get index() {
            const index = firstCardAtSpread(k);
            return index >= 0 ? index : 0;
        },
        get cards() {
            return list;
        },
        /** 当前页码（0 = 从 No.001 摊开的第一页） */
        get page() {
            return openTo ?? k;
        },
        get pageCount() {
            return pageCount();
        },
        /** 年份页已选槽位（预览 / 展示层只读） */
        get yearSelections() {
            return yearSel;
        },
        /** 退出页面时记住用：页码 + 该页第一张卡的 appid */
        get position() {
            return currentPosition();
        },
        turn,
        /** 合上，停在封面（只有摊在扉页时才动）或封底 closeCover('back')（只有摊在最后一页时才动）；翻开。都返回是否真的动了 */
        closeCover,
        openCover,
        /** 等于拉一下书签：一口气翻到册子的另一头（新手引导用） */
        riffleToEnd() {
            if (!inspection) riffleToFarEnd();
        },
        /** 从任何一页直接回到合上的封面（或封底），不演中间的翻页。resumeAt：翻开后接着快翻到这一页 */
        showCover(face = 'front', resumeAt = null) {
            if (busy || disposed || introducing || coverEditor || riffleStage || inspection) return false;
            resetWheel();
            resetTilt();
            openTo = face === 'front' && resumeAt ? clampLeaf(resumeAt) || null : null;
            k = face === 'front' ? 0 : pageCount();
            layout();
            bookCover.openNow(); // 已经合着时重画一张
            bookCover.shutNow(face);
            notifyPage();
            return true;
        },
        /** 封面样式改了：合着的话马上换 */
        refreshCover() {
            if (bookCover.shut) bookCover.refresh();
        },
        get isClosed() {
            return bookCover.shut;
        },
        /** 合着时朝上的那一面：front / back，书开着是 null */
        get closedFace() {
            return bookCover.face;
        },
        introduce,
        upgrade,
        /** 册子里有没有月份足迹（开了年份特殊页、至少有一年有完成日期才有） */
        get hasYearMonths() {
            return yearEntries.some((entry) => entry.months != null);
        },
        /**
         * 不做动画，摊开到一年的月份足迹（新手引导用）：正在看的这一年优先，不在任何一年里就去最近的一年。
         * 返回是否摊开了；翻页途中、入册动画、封面编辑时不动。
         */
        showYearMonths() {
            if (inspection) return false;
            if (busy || disposed || introducing || coverEditor || riffleStage) return false;
            const candidates = yearEntries.filter((entry) => entry.months != null);
            if (candidates.length === 0) return false;
            uncover();
            const current = yearEntries.find((entry) => entry.key === currentYearKey());
            const entry = current?.months != null
                ? current
                : candidates.reduce((best, item) => (Number(item.key) > Number(best.key) ? item : best));
            resetWheel();
            resetTilt();
            cancelCoverHold();
            k = clampLeaf(entry.months);
            layout();
            announcePosition();
            notifyPage();
            return true;
        },
        /**
         * 这一对开页上没有卡（扉页、年份页、尾页）时，不做动画摊开到最近的一页卡（新手引导用）。
         * 先往后找再往前找：扉页之后就是 No.001，年份页之后就是这一年的卡。返回是否动了。
         */
        showNearestCards() {
            if (inspection) return false;
            if (busy || disposed || introducing || coverEditor || riffleStage || n === 0) return false;
            uncover();
            for (let d = 0; d <= leafTotal; d += 1) {
                for (const spread of d === 0 ? [k] : [k + d, k - d]) {
                    if (spread < 0 || spread > leafTotal) continue;
                    const index = firstCardAtSpread(spread);
                    if (index < 0) continue;
                    const to = clampLeaf(spreadOfIndex(index));
                    if (to === k) return false;
                    resetWheel();
                    resetTilt();
                    cancelCoverHold();
                    k = to;
                    layout();
                    announcePosition();
                    notifyPage();
                    return true;
                }
            }
            return false;
        },
        /** 不做动画，直接摊开到第 index 张所在的那一页（那一页在右页） */
        goTo(index) {
            cancelInspection();
            if (busy || disposed || introducing) return;
            uncover();
            resetTilt();
            const card = Math.max(0, Math.trunc(index) || 0);
            k = card >= n ? pageCount() : clampLeaf(spreadOfIndex(card));
            layout();
            notifyPage();
        },
        /**
         * 就地换掉一张卡（完成日期是逐张补上来的，没必要整册重排）。
         * 找不到这张卡就什么都不做。
         */
        updateCard(appid, card, { deferYearRegroup = false } = {}) {
            if (disposed) return false;
            const i = list.findIndex((c) => c.appid === appid);
            if (i < 0) return false;
            if (inspection && book.querySelector('.ac-slot[data-inspecting]')?.dataset.index === String(i)) cancelInspection();
            const beforeYear = yearMode ? yearKeyOf(list[i]) : null;
            list[i] = card;
            const regrouped = yearMode && !deferYearRegroup && yearKeyOf(card) !== beforeYear;
            if (regrouped) {
                // 完成日期补上后这张卡换了年份：分组和分叶都要重排
                buildPagination();
                k = clampLeaf(k);
                if (openTo !== null) openTo = clampLeaf(openTo);
                if (bookCover.face === 'back') k = pageCount();
                renderTitleStats();
                rebuild();
                refreshCoverSoon();
                notifyPage();
                return true;
            }
            renderTitleStats();
            refreshCoverSoon();
            for (const [li, leaf] of leaves) {
                const spec = leafPlan[li];
                for (const side of ['front', 'back']) {
                    const face = spec[side];
                    if (face.kind !== 'cards' || !face.page.cards.includes(i)) continue;
                    const node = leaf.querySelector(`.ac-leaf__face--${side} .ac-card[data-index="${i}"]`);
                    if (!node) continue;
                    const fresh = buildCard(i, side, face.view);
                    node.replaceWith(fresh);
                    if (face.view === 'full') applyTone(fresh.parentElement, card);
                }
            }
            return true;
        },
        /**
         * 换一套卡片（补完日期后重新按完成时间装订）。
         * keepAppid 指定的那张卡会被摊开在同一个位置；atStart 则直接回到第一页。
         */
        replaceCards(newCards, { keepAppid = null, atStart = false } = {}) {
            cancelInspection();
            if (disposed) return;
            if (introducing) {
                // 入册动画还在播：播完再重排，并且停在刚入册的那张上
                deferredCards = newCards.slice();
                return;
            }
            resetTilt();
            list = newCards.slice();
            n = list.length;
            buildPagination();
            if (atStart) {
                k = 0;
            } else if (keepAppid != null) {
                const anchorIndex = list.findIndex((c) => c.appid === keepAppid);
                k = anchorIndex >= 0 ? spreadLedBy(anchorIndex, openTo ?? k) : clampLeaf(openTo ?? k);
            } else {
                k = clampLeaf(openTo ?? k);
            }
            if (bookCover.shut) parkAtCover();
            renderTitleStats();
            house?.refresh(list);
            rebuild();
            refreshCoverSoon();
            notifyPage();
        },
        destroy() {
            cancelInspection();
            disposed = true;
            bookCover.destroy();
            cancelWarmup();
            if (readOnly || coverOverrides) setCoverOverrides(null);
            cancelCoverHold();
            coverEditor?.close(false);
            finishIntro?.(false);
            for (const anim of animations) anim.cancel();
            animations.clear();
            for (const id of timers) win.clearTimeout(id);
            timers.clear();
            if (frame) win.cancelAnimationFrame(frame);
            pages.removeEventListener('pointermove', onPointerMove);
            pages.removeEventListener('pointerleave', onPointerLeave);
            pages.removeEventListener('pointerdown', onPointerDown);
            pages.removeEventListener('dragstart', onDragStart);
            pages.removeEventListener('contextmenu', onContextMenu);
            pages.removeEventListener('click', onClick);
            pages.removeEventListener('keydown', onKeyDown);
            album.removeEventListener('wheel', onWheel);
            tabStrips?.left.removeEventListener('click', onTabClick);
            tabStrips?.right.removeEventListener('click', onTabClick);
            ribbon.removeEventListener('pointerdown', onRibbonPointerDown);
            ribbon.removeEventListener('pointermove', onRibbonPointerMove);
            ribbon.removeEventListener('pointerup', onRibbonUp);
            ribbon.removeEventListener('pointercancel', onRibbonCancel);
            ribbon.removeEventListener('keydown', onRibbonKeyDown);
            win.removeEventListener('pointermove', onRibbonPointerMove);
            win.removeEventListener('pointerup', onRibbonUp);
            win.removeEventListener('pointercancel', onRibbonCancel);
            win.removeEventListener('resize', onWindowResize);
            pull = null;
            resetWheel();
            riffleStage = null;
            cancelFlight();
            introAudio?.destroy();
            introGl?.destroy();
            house?.destroy();
            album.remove();
            leaves.clear();
        },
    };
    return api;
}
