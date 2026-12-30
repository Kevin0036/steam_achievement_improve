/**
 * 成就收藏册 · 状态层
 *
 * 一个极小的状态容器：展示层只读它、订阅它，不认识任何 Steam API。
 * 另外承担两件事：
 *
 *   1. **取消令牌**（需求文档技术原则第 5 条）
 *      一个单调递增的 generation。任何异步操作开始时捕获当前值，
 *      回调返回时若 generation 已变化就直接丢弃结果。
 *      触发递增：页面卸载、路由离开、手动刷新、数据源切换。
 *
 *   2. **增量通知**
 *      完成日期是一个一个补上来的。每次都让 77 张卡整体重渲染太浪费，
 *      所以 emit 会带上「这次变了哪些 appid」，卡片组件按 appid 订阅。
 *
 *   3. **新收录**
 *      和上次记下的「已收进册子的游戏」比一比，多出来的就是新全成就的游戏。
 *      页面等它们的完成日期到了再播入册动画，播完调 markIntroduced() 记下来。
 */

import * as data from './datasource.js';
import * as cache from './cache.js';
import * as accounts from './accounts.js';
import { boundByReplay, needsClearTime, resolveClear, sameCompletion } from './cleartime.js';
import { latestReplayYear, REPLAY_FIRST_YEAR } from './yearreplay.js';
import {
    applyCustomArtToCard,
    applySetsToCard,
    availableSortKeys,
    buildArt,
    buildCard,
    buildCatalogueIndex,
    classify,
    completionEvidence,
    computeCompletedAt,
    computeRarityCounts,
    confirmCompletion,
    hasSetProgress,
    mergeExtraProgress,
    setSignature,
    sortCards,
    summarize,
    summarizeSets,
    suspectSets,
    verifyExtraCompletion,
} from './model.js';
import { pruneTones } from './tone.js';
import { Generation, log, warn, tagged } from './utils.js';

const out = tagged('store');

/** 相邻两次日期请求之间留一点间隔，避免把序列打满 */
const DATE_FETCH_GAP_MS = 180;
/** 读取失败的隔这么久再试一次 */
const DATE_RETRY_DELAY_MS = 1500;
/** 每轮日期补全中，一个游戏最多请求这么多次：第一次 + 失败后重试一次 */
const MAX_ATTEMPTS = 2;
/** 稀有数来自全球解锁率，会慢慢漂移：取回超过这么久的，顺带刷新 */
const RARE_REFRESH_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** 每次打开卡包最多顺带刷新这么多条，不会某天一下子把整册重新请求一遍 */
const RARE_REFRESH_PER_OPEN = 4;
const DATE_FETCH_PER_OPEN = 80;
const REVIEW_BUDGET_MS = 12000;
const METADATA_LIMIT = 100;
const METADATA_BUDGET_MS = 30000;
const MISSING_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const ERROR_COOLDOWN_MS = 5 * 60 * 1000;
/** 一批解锁率没查完时，歇这么久接着查下一批 */
const RARITY_BATCH_GAP_MS = 5000;
/** 请求没成（超时 / 报错）：再试的间隔，一次比一次长 */
const RARITY_ERROR_DELAYS_MS = [5, 15, 60, 6 * 60].map((min) => min * 60 * 1000);
/** Steam 答了、但没给解锁率：隔几小时再问，最长三天 */
const RARITY_EMPTY_DELAYS_MS = [6, 24, 72].map((hour) => hour * 60 * 60 * 1000);
/** 还没连上 Steam：不记到游戏头上，过一会儿整批再来 */
const RARITY_OFFLINE_DELAYS_MS = [15, 30, 60, 300].map((sec) => sec * 1000);
/** 册子开着时最多等这么久再自动重试，更久的留给下次打开 */
const RARITY_WAIT_MAX_MS = 60 * 60 * 1000;
/** 集合成绩单里还缺解锁率时，这么久就重查一次 */
const SETS_UNRATED_MS = RARITY_EMPTY_DELAYS_MS[0];
/** 成就集合的成绩单多久重查一次：稀有数会漂移，按 30 天轮换（和全球完成率同一个期限） */
const SETS_REFRESH_MS = RARE_REFRESH_AGE_MS;
/**
 * 蓝紫徽章的卡查得勤一点：游戏又出了新的 DLC 集合、你还没买时，进度指纹不会变
 * （没买的集合不算进进度），只有重查成就表才知道它该退回蓝徽章。
 */
const SETS_RECHECK_ALL_MS = 3 * 24 * 60 * 60 * 1000;

let failures = new Map();
function cooling(kind, card) {
    const entry = failures.get(`${kind}:${card.appid}`);
    // 1.3.0 及以前没拿到解锁率会等满 7 天（记录里没有次数）：升级后立即重查。
    // 旧版把只有 strHeroURL 的正常响应当成缺图，升级后立即重查。
    if (kind === 'art' && entry?.reason === 'request-unavailable') return false;
    if (kind === 'rarity' && !(entry?.tries > 0)) return false;
    return entry?.total === card.total && entry.retryAt > Date.now();
}

function recordFailure(kind, card, reason, ttl = MISSING_COOLDOWN_MS) {
    failures.set(`${kind}:${card.appid}`, { total: card.total, reason, retryAt: Date.now() + ttl });
    cache.writeFailures(failures);
}

/** 解锁率没取到：同一个原因连着失败，间隔逐次拉长 */
function recordRarityFailure(card, reason, delays) {
    const key = `rarity:${card.appid}`;
    const last = failures.get(key);
    const tries = last?.total === card.total && last.reason === reason && last.tries > 0 ? last.tries + 1 : 1;
    const at = Date.now();
    failures.set(key, { total: card.total, reason, tries, at, retryAt: at + delays[Math.min(tries, delays.length) - 1] });
    cache.writeFailures(failures);
}

function clearFailure(kind, appid) {
    if (failures.delete(`${kind}:${appid}`)) cache.writeFailures(failures);
}

const listeners = new Set();
const generation = new Generation();

let state = initialState();
let cardIndices = new Map();
let artCursor = 0;

function findCard(appid) {
    return state.cards[cardIndices.get(appid)];
}

function initialState() {
    return {
        /** idle | loading | ready | not-ready | empty | error */
        phase: 'idle',
        /** 主数据源没就绪（m_achievementProgress 为空）。
         *  即便有缓存可以撑着，也必须明确告诉用户「正在等待 Steam 数据」，
         *  不能让缓存冒充成最新状态。 */
        waitingForSource: false,
        cards: [],
        /** 数据未知的库内游戏（total === 0），不进入卡包 */
        unknownApps: [],
        /** 库内完全没有缓存的游戏数量（只报数，不逐条列出） */
        noCacheCount: 0,
        summary: { cardCount: 0, achievementCount: 0, datedCount: 0, totalLibraryApps: 0 },
        /** 册子的主人（昵称 / 头像），拿不到就是 null —— 见 datasource.getOwner() */
        owner: null,
        /** 首屏用的是本地派生缓存 */
        fromCache: false,
        stale: false,
        syncing: false,
        error: null,
        syncedAt: null,
        sortKeys: ['name', 'recent', 'achievements', 'catalogue'],
        /** unavailable：确定取不到完成日期的 appid（补日期入口据此出现） */
        dates: { enabled: true, running: false, done: 0, total: 0, ok: 0, failed: 0, unavailable: new Set() },
        /** 手动补日期的修订号：每次改一张手动日期 +1，展示层据此在补日期期间也重排 */
        manualRevision: 0,
        /** 用户手动隐藏的卡片 appid 列表与修订号（仅影响展示、导出与借阅，不丢本地数据） */
        hiddenAppids: [],
        hiddenRevision: 0,
        /** 新收录、还没播入册动画的游戏；ready = 它们的完成日期已经有结果（拿到或确定拿不到） */
        intro: { appids: [], ready: false },
        /**
         * 早就在册子里、这次 DLC 成就集合也全部打通的卡：等着播徽章翻新动画。
         * from 是只算本体时的杯数（翻新前那张蓝徽章卡上的数字），见 detectUpgrades。
         */
        upgrade: { changes: [] },
        /** 库外游戏扫描：正在核对玩过但已不在库里的游戏 */
        extraScan: {
            running: false,
            finished: false,
            done: 0,
            total: 0,
            added: [],
            rejected: [],
            rejectedTotal: 0,
            unavailable: [],
        },
    };
}

/* ── 订阅 ───────────────────────────────────────────────────────────────── */

export function getState() {
    return state;
}

export function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function emit(changedAppids = null, reason = 'update') {
    for (const listener of [...listeners]) {
        try {
            listener({ changedAppids, reason });
        } catch (err) {
            warn('订阅者抛错（已忽略）', err);
        }
    }
}

function setState(patch, changedAppids = null, reason = 'update') {
    if (patch.cards && reason !== 'card-patched' && patch.cards !== state.cards) {
        cardIndices = new Map(patch.cards.map((card, index) => [card.appid, index]));
    }
    state = { ...state, ...patch };
    emit(changedAppids, reason);
}

/* ── 手动补的完成日期 ───────────────────────────────────────────────────── */

/** appid → 秒级时间戳；load() 时从缓存读入，set / clear 时就地维护 */
let manualDates = new Map();

/** appid → 分钟；和手动日期一样，load() 时读入、set / clear 时就地维护 */
let manualTimes = new Map();

/** appid → { minutes, at }；手动填的全成就时长，维护方式同上 */
let manualClears = new Map();
/** 上次看册子时的卡片：里面的总时长和最后游玩时间，可能比现在的更靠近打满那一刻 */
let previousReadings = new Map();

/** 用户隐藏的卡片 appid 集合（按账号隔离，保存在 cache.readHidden） */
let hiddenAppids = new Set();
let hiddenLoaded = false;

function syncHiddenFromCache() {
    ensureAccountScope();
    hiddenAppids = cache.readHidden();
    hiddenLoaded = true;
    return hiddenAppids;
}

/** @returns {Set<number>} 当前账号的隐藏卡片 appid 集合副本 */
export function getHiddenAppids() {
    if (!hiddenLoaded) syncHiddenFromCache();
    return new Set(hiddenAppids);
}

/** 供借阅室 / 外部调用读取未隐藏的当前卡片列表 */
export function getVisibleCards() {
    const hidden = getHiddenAppids();
    if (hidden.size === 0) return state.cards;
    return state.cards.filter((card) => !hidden.has(card.appid));
}

/** 供隐藏卡片管理面板读取全量卡片（还没打开过卡包时，从本地派生缓存兜底） */
export function getAllCards() {
    ensureAccountScope();
    if (state.cards.length > 0) return state.cards;
    const cached = cache.readState();
    return Array.isArray(cached?.cards) ? cached.cards : [];
}

/**
 * 批量保存隐藏卡片集合，立即通知卡册重排与统计更新。
 * @param {Iterable<number>} appids
 * @returns {number[]} 规范化后的隐藏 appid 列表
 */
export function setHiddenAppids(appids) {
    ensureAccountScope();
    const nextSet = new Set(
        [...(appids ?? [])].map(Number).filter((id) => Number.isInteger(id) && id > 0),
    );
    const list = [...nextSet].sort((a, b) => a - b);
    hiddenAppids = nextSet;
    hiddenLoaded = true;
    cache.writeHidden(list);
    setState(
        {
            hiddenAppids: list,
            hiddenRevision: (state.hiddenRevision ?? 0) + 1,
        },
        null,
        'hidden',
    );
    out.log(`隐藏卡片已更新：共隐藏 ${list.length} 张`);
    return list;
}

/**
 * 手动日期优先级最高：接口取不到日期的卡（家庭共享移除等）靠它进入时间排序和年份页。
 * 同时清掉缓存里已经被用户撤销、但 state 快照还没重写时残留的旧手动日期。
 */
function applyManualDates(cards) {
    let changed = false;
    const next = cards.map((card) => {
        const manual = manualDates.get(card.appid);
        if (manual != null) {
            if (card.completedAt === manual && card.completedAtSource === 'manual') return card;
            changed = true;
            return { ...card, completedAt: manual, completedAtSource: 'manual' };
        }
        if (card.completedAtSource === 'manual') {
            changed = true;
            return { ...card, completedAt: null, completedAtSource: 'none' };
        }
        return card;
    });
    return changed ? next : cards;
}

/** 手动时长覆盖接口值；撤销后由 clearManualTime 退回接口值 */
function applyManualTimes(cards) {
    let changed = false;
    const next = cards.map((card) => {
        const manual = manualTimes.get(card.appid);
        if (manual != null) {
            if (card.playtimeMin === manual && card.playtimeSource === 'manual') return card;
            changed = true;
            return { ...card, playtimeMin: manual, playtimeSource: 'manual' };
        }
        if (card.playtimeSource === 'manual') {
            changed = true;
            return { ...card, playtimeMin: null, playtimeSource: 'none' };
        }
        return card;
    });
    return changed ? next : cards;
}

/* ── 全成就时长 ─────────────────────────────────────────────────────────── */

const readingOf = (card) =>
    card?.playtimeSource === 'api' ? { playtime: card.playtimeMin, lastPlayed: card.lastPlayed } : null;

/**
 * 给卡片配上全成就时长（见 cleartime.js）。算出来的存进缓存、和完成时间绑在一起，以后不再重算。
 * 要在合并手动日期 / 时长之前调用：手动日期只精确到天，手动时长也不是 Steam 的读数。
 *
 * 卡片上多出的字段：
 *   clearMin / clearSource  卡面用的那个：蓝徽章是本体打满时，蓝紫徽章是本体和 DLC 集合都打满时，和杯数同一口径
 *   clearMax                推不出来时已知的上限：之后再玩也不会变大
 *   clearAt                 它对应的完成时间
 *   clearBaseMin            本体打满时的时长（徽章翻新从它开始涨）
 */
function attachClearTimes(cards) {
    const records = cache.readClearTimes();
    const samples = cache.readUnlockSamples();
    const replay = new Map([...cache.readReplay()].filter(([, { months }]) => months).map(([year, { months }]) => [year, months]));
    let changed = false;

    const judge = (card, scope, completedAt) => {
        const record = records.get(card.appid);
        const known = sameCompletion(record?.[scope]?.at, completedAt) ? record[scope] : null;
        if (known?.minutes != null) return known;
        const live = readingOf(card);
        const result = resolveClear({
            completedAt,
            samples: samples.get(card.appid),
            live,
            previous: readingOf(previousReadings.get(card.appid)),
            bound: boundByReplay({ appid: card.appid, ...live, completedAt, replay }),
        });
        // 以前知道的上限一直成立，后来又玩了也不会把它顶上去
        if (result.minutes == null && known?.max != null) result.max = Math.min(known.max, result.max ?? Infinity);
        if (result.minutes != null || (result.max != null && result.max !== known?.max)) {
            const { source, minutes, max } = result;
            records.set(card.appid, { ...record, [scope]: minutes != null ? { at: completedAt, minutes, source } : { at: completedAt, max } });
            changed = true;
        }
        return result;
    };

    const next = cards.map((card) => {
        if (card.source === 'external') return card;
        const base = judge(card, 'base', card.completedAt);
        const shown = card.allSets === true ? judge(card, 'all', card.sets?.allCompletedAt) : base;
        return {
            ...card,
            clearMin: shown.minutes ?? null,
            clearSource: shown.source,
            clearMax: shown.max ?? null,
            clearAt: (card.allSets === true ? card.sets?.allCompletedAt : card.completedAt) ?? null,
            clearBaseMin: base.minutes ?? null,
        };
    });
    if (changed) cache.writeClearTimes(records);
    return next;
}

/** 撤销手动全成就时长后退回的值：缓存里算过就用它，否则回到「推不出来」 */
function computedClear(card) {
    const known = cache.readClearTimes().get(card.appid)?.[card.allSets === true ? 'all' : 'base'];
    return known?.minutes != null && sameCompletion(known.at, card.clearAt)
        ? { clearMin: known.minutes, clearSource: known.source }
        : { clearMin: null, clearSource: 'none' };
}

/** 上次没取到的年份隔这么久再试 */
const REPLAY_RETRY_MS = 24 * 60 * 60 * 1000;
let replayTask = null;

/**
 * 还有推不出来的卡：取 Steam 年度回顾，用每个月的时长再推一次。
 * 只在卡面选了全成就时长时由页面调用；取到的年份存在本地，以后不再请求。
 */
export function refineClearTimes() {
    replayTask ??= refineWithReplay()
        .catch((err) => out.log(`用年度回顾推全成就时长失败：${err?.message ?? err}`))
        .finally(() => { replayTask = null; });
    return replayTask;
}

async function refineWithReplay() {
    const isCurrent = accountGuard();
    // 手动日期只精确到天，不能拿来算
    const waiting = () => state.cards.filter((card) => needsClearTime(card) && card.clearAt > 0 && card.completedAtSource !== 'manual');
    const cards = waiting();
    if (cards.length === 0) return;

    const first = Math.min(...cards.map((card) => new Date(card.clearAt * 1000).getUTCFullYear()));
    const years = cache.readReplay();
    let fetched = false;
    for (let year = Math.max(REPLAY_FIRST_YEAR, first); year <= latestReplayYear(); year += 1) {
        const known = years.get(year);
        if (known?.months || (known && Date.now() - known.triedAt < REPLAY_RETRY_MS)) continue;
        const months = await data.requestReplay(year);
        if (!isCurrent()) return;
        years.set(year, { triedAt: Date.now(), months });
        fetched = true;
    }
    if (!fetched) return;
    cache.writeReplay(years);

    const targets = waiting();
    const refined = new Map(applyManualClears(attachClearTimes(targets)).map((card) => [card.appid, card]));
    const better = targets.filter((card) => {
        const next = refined.get(card.appid);
        return next.clearMin !== card.clearMin || next.clearMax !== card.clearMax;
    });
    out.log(`年度回顾：${targets.length} 张推不出来的，${better.length} 张有了更准的时长`);
    if (better.length === 0) return;
    const changed = new Set(better.map((card) => card.appid));
    setState({ cards: state.cards.map((card) => (changed.has(card.appid) && card.source !== 'external' ? refined.get(card.appid) : card)) });
}

/** 手动填的优先；但填完以后又重新打满过、而且这次算得出来，就用新算的 */
function applyManualClears(cards) {
    let changed = false;
    const next = cards.map((card) => {
        const manual = card.source === 'external' ? null : manualClears.get(card.appid);
        if (manual) {
            if (card.clearSource === 'manual' && card.clearMin === manual.minutes) return card;
            const outdated = manual.at != null && card.clearAt != null && !sameCompletion(manual.at, card.clearAt);
            if (outdated && card.clearMin != null) return card;
            changed = true;
            return { ...card, clearMin: manual.minutes, clearSource: 'manual' };
        }
        if (card.clearSource === 'manual') {
            changed = true;
            return { ...card, ...computedClear(card) };
        }
        return card;
    });
    return changed ? next : cards;
}

/** 用户手动填的日期、时长、全成就时长，一起盖到卡片上 */
const applyManual = (cards) => applyManualClears(applyManualTimes(applyManualDates(cards)));

/** 用客户端当前 appStore 实时刷新所有本账号卡片的本地自定义封面（缓存首屏和重新打开卡包都能 0ms 同步） */
function applyLiveCustomArt(cards) {
    let changed = false;
    let customCount = 0;
    const next = cards.map((card) => {
        if (!card || card.source === 'external') return card;
        const overview = data.getOverview(card.appid);
        if (!overview) return card;
        const customArt = data.getCustomArt(overview);
        if (customArt) customCount += 1;
        const updated = applyCustomArtToCard(card, customArt);
        if (updated !== card) changed = true;
        return updated;
    });
    if (changed && customCount > 0) out.log(`本地自定义封面：已实时同步 ${customCount} 款游戏`);
    return changed ? next : cards;
}

/** 接口里的游玩时长（分钟）；概览不存在或没有这个字段就是 null */
function apiPlaytime(appid) {
    const minutes = data.getOverview(appid)?.minutes_playtime_forever;
    return Number.isFinite(minutes) ? minutes : null;
}

/* ── 组装卡片 ───────────────────────────────────────────────────────────── */

function assemble() {
    const { status, entries } = data.readEffectiveProgress();
    if (status !== 'ready') {
        return { status, cards: [], unknownApps: [], noCacheCount: 0 };
    }

    // Steam 详情可能只给了横幅。后台补齐之前沿用同一游戏上次的 Hero 目录，
    // 不复用自定义图、其他游戏的地址或旧的缓存版本号。
    const assetsFor = appid => {
        const assets = data.getLibraryAssets(appid);
        if (assets?.strHeroImage) return assets;
        const prefix = '/assets/' + appid + '/';
        const previous = findCard(appid);
        const urls = previous?.art?.hero;
        if (previous?.source === 'external' || !Array.isArray(urls)) return assets;
        for (const url of urls) {
            if (typeof url !== 'string' || !url.startsWith(prefix)) continue;
            const path = url.slice(prefix.length).split('?')[0];
            if (/^[a-f0-9]{40}\/library_hero(?:_[a-z0-9-]+)*\.(?:jpe?g|png|webp)$/i.test(path)) {
                return { ...assets, strHeroImage: path };
            }
        }
        return assets;
    };
    const libraryApps = data.listLibraryApps();
    const catalogue = buildCatalogueIndex(libraryApps.map((a) => a.appid));
    const extras = cache.readExtras(data.getAccountFingerprint());

    // 手动收录的库外游戏：Steam 已不再给进度时用收录时确认过的总数；
    // 如果客户端/服务端后来又有进度，则仍以进度为准（加了新成就就要重新打满）
    const progressOf = (appid) => {
        const extra = extras.get(appid);
        if (!extra) return entries.get(appid) ?? null;
        return mergeExtraProgress(extra, entries.get(appid) ?? null);
    };
    const sourceOf = (appid) => (extras.has(appid) ? 'manual-extra' : 'client-cache');

    const cards = [];
    const unknownApps = [];
    /** 明确没打满的（不是「不知道」）：游戏加了新成就后会落到这里 */
    const incomplete = [];
    let noCacheCount = 0;

    for (const overview of libraryApps) {
        const appid = overview?.appid;
        if (!Number.isFinite(appid)) continue;

        const progress = progressOf(appid);

        if (!progress) {
            // 客户端压根没缓存这个游戏 —— 不算「未知」，只是没数据，不做任何断言
            noCacheCount += 1;
            continue;
        }

        const state_ = classify(progress);
        if (state_ === 'unknown') {
            unknownApps.push({ appid, name: overview.display_name || `App ${appid}`, total: progress.total ?? null });
            continue;
        }
        if (state_ === 'incomplete') incomplete.push(appid);
        if (state_ !== 'complete') continue;

        cards.push(
            buildCard({
                appid,
                overview,
                libraryAssets: assetsFor(appid),
                customArt: data.getCustomArt(overview),
                progress,
                completedAt: null, // 稍后由日期补全流程填
                catalogueIndex: catalogue.get(appid) ?? null,
                source: sourceOf(appid),
            }),
        );
    }

    // mapCache 里有、但库列表里没有的游戏（隐藏 / 家庭共享 / 已移除）也一并收进来，
    // 否则「卡片数量与客户端数据一致」这条验收对不上。
    const seen = new Set(libraryApps.map((a) => a?.appid));
    for (const [appid, entry] of entries) {
        if (seen.has(appid)) continue;
        // 服务端批量进度里也可能有库外游戏「看似全满」的残缺条目（扫描时批量查过）。
        // 它们只是扫描线索，不能直接变成卡片；库外卡片只认客户端本地缓存和复核过的收录。
        if (!data.getProgressEntry(appid)) continue;
        const progress = progressOf(appid);
        const state_ = classify(progress);
        if (state_ === 'incomplete') incomplete.push(appid);
        if (state_ !== 'complete') continue;
        const overview = data.getOverview(appid);
        cards.push(
            buildCard({
                appid,
                overview,
                libraryAssets: assetsFor(appid),
                customArt: data.getCustomArt(overview),
                progress,
                completedAt: null,
                catalogueIndex: catalogue.get(appid) ?? null,
                source: sourceOf(appid),
            }),
        );
        seen.add(appid);
    }

    // 手动收录的库外游戏：服务端可能也有一条残缺进度（扫描时批量查过），
    // 以收录时核对过的结论为准；只有总数变大（游戏加了新成就）才重新判定。
    for (const [appid, extra] of extras) {
        if (seen.has(appid)) continue;
        const progress = progressOf(appid);
        if (classify(progress) !== 'complete') continue;
        const overview = data.getOverview(appid);
        const card = buildCard({
            appid,
            overview,
            libraryAssets: assetsFor(appid),
            customArt: data.getCustomArt(overview),
            progress,
            completedAt: null,
            catalogueIndex: catalogue.get(appid) ?? null,
            source: 'manual-extra',
        });
        if (card.nameMissing && extra.name) {
            card.name = extra.name;
            card.nameMissing = false;
        }
        cards.push(card);
        seen.add(appid);
    }

    return { status: 'ready', cards, unknownApps, incomplete, noCacheCount };
}

/* ── 新收录 ─────────────────────────────────────────────────────────────── */

/**
 * 和「已收进册子的游戏」比一比，返回新收录的 appid。
 *
 * 第一次（从来没记录过）不算新收录：把现有的全部记下，什么动画都不播。
 * 明确变回「没打满」的游戏（加了新成就）从记录里移出 —— 下次再打满时它会作为新收录再入册一次。
 * 只是「不知道」（total 为 0、数据缺失）的不移出，免得数据没到齐时误播动画。
 *
 * @param {boolean} [persist=true]  false 时只读不写（首屏缓存阶段用）
 */
function detectFresh(cards, incomplete = [], persist = true) {
    const shelved = cache.readShelved();
    const current = cards.map((c) => c.appid);
    if (!shelved) {
        if (persist) cache.writeShelved(current);
        return [];
    }
    if (persist) {
        let changed = false;
        for (const appid of incomplete) if (shelved.delete(appid)) changed = true;
        if (changed) cache.writeShelved(shelved);
    }
    return current.filter((appid) => !shelved.has(appid));
}

/**
 * 「新卡」里完成日期早于上次看册子的那些（留一天余量，日期按秒、看册子按毫秒）。
 * 日期还不知道的不算：真正刚打完的游戏日期要等补全，不能因为没日期就不播动画。
 */
function resurfacedCards(cards, fresh, lastSeenAt) {
    if (!Number.isFinite(lastSeenAt) || lastSeenAt <= 0 || fresh.length === 0) return [];
    const ids = new Set(fresh);
    const cutoff = lastSeenAt / 1000 - 86400;
    return cards.filter((card) => ids.has(card.appid) && Number.isFinite(card.completedAt) && card.completedAt < cutoff).map((card) => card.appid);
}

/** 入册动画播完：记进「已收进册子」 */
export function markIntroduced(appids) {
    const shelved = cache.readShelved() ?? new Set();
    for (const appid of appids) shelved.add(appid);
    cache.writeShelved(shelved);
    const rest = state.intro.appids.filter((appid) => !appids.includes(appid));
    setState({ intro: { appids: rest, ready: rest.length === 0 || state.intro.ready } }, null, 'intro-done');
    out.log(`新收录入册：${appids.join(', ')}`);
}

/* ── 徽章翻新 ───────────────────────────────────────────────────────────── */

/**
 * 早就在册子里、这次本体和所有 DLC 成就集合都打通了的卡：要播徽章翻新动画（蓝 → 蓝紫）。
 * 和「已经给你看过的蓝紫徽章」（cache upgraded）比一比：
 *   · 第一次（升级到这一版后从没记录过）：现有的蓝紫全记下，不播动画；
 *   · 新收录的卡本来就要播入册动画，直接以蓝紫入册，不再翻新一次；
 *   · 退回蓝徽章的（游戏又出了新的 DLC 集合）移出记录，以后打通时再翻新一次。
 * from 是翻新前那张蓝徽章卡上的数字：杯数取集合成绩单里只算本体的那份，
 * 游玩时长取上次给你看的那一册（上次已经是蓝紫的话就不再涨时长）。
 *
 * @param {boolean} [persist=true]  false 时只读不写（首屏缓存阶段用）
 * @returns {Array<{appid:number, from:{rare?:number, common?:number, total?:number, playtimeMin?:number}}>}
 */
function detectUpgrades(cards, fresh, previousCards, persist = true) {
    const purple = cards.filter((card) => card.allSets === true);
    const recorded = cache.readUpgraded();
    if (!recorded) {
        if (persist) cache.writeUpgraded(purple.map((card) => card.appid));
        return [];
    }
    const shelved = cache.readShelved() ?? new Set();
    const freshSet = new Set(fresh);
    let changed = false;
    for (const card of cards) {
        if (card.allSets !== true && card.sets && recorded.delete(card.appid)) changed = true;
    }
    const changes = [];
    for (const card of purple) {
        if (recorded.has(card.appid)) continue;
        if (freshSet.has(card.appid) || !shelved.has(card.appid)) {
            recorded.add(card.appid);
            changed = true;
            continue;
        }
        const base = card.sets?.base;
        const before = previousCards.get(card.appid);
        changes.push({
            appid: card.appid,
            from: {
                rare: base?.rare,
                common: base?.common,
                total: base?.total,
                playtimeMin: before && before.allSets !== true ? before.playtimeMin : card.playtimeMin,
                // 本体打满时的时长（卡面选了全成就时长时，翻新从它涨起）；推不出来就不带
                ...(card.clearBaseMin != null ? { clearMin: card.clearBaseMin } : {}),
            },
        });
    }
    if (changed && persist) cache.writeUpgraded(recorded);
    return changes;
}

/** 徽章翻新播完：记进「已经看过的蓝紫徽章」 */
export function markUpgraded(appids) {
    const recorded = cache.readUpgraded() ?? new Set();
    for (const appid of appids) recorded.add(appid);
    cache.writeUpgraded(recorded);
    const rest = state.upgrade.changes.filter((change) => !appids.includes(change.appid));
    setState({ upgrade: { changes: rest } }, null, 'upgrade-done');
    out.log(`徽章翻新：${appids.join(', ')}`);
}

/** 新收录的完成日期都有结果了（或者补全流程已经结束），就可以播动画了 */
function settleIntro() {
    const { appids, ready } = state.intro;
    if (ready || appids.length === 0) return;
    const dated = new Set(state.cards.filter((c) => c.completedAt != null).map((c) => c.appid));
    if (state.dates.running && !appids.every((appid) => dated.has(appid) || settled.has(appid))) return;
    clearTimeout(backfillToken?.timer);
    setState({ intro: { appids, ready: true } }, null, 'intro-ready');
}

/* ── 全成就复核 ─────────────────────────────────────────────────────────── */

/**
 * 服务端 Player.GetAchievementsProgress 对部分游戏只返回它已知的成就子集
 * （例如 45 个成就的游戏被报成 3/3）。凡是「本地 mapCache 不能证明全成就」的卡，
 * 都用 Apps.GetMyAchievementsForApp 的完整个人列表复核；
 * 接口不可用时退回本地 achievements 汇总缓存；两者都没有就维持原判（铁律 2）。
 */
const completionChecks = new Map();
let completionReport = { checked: 0, rejected: [], unverified: [], sets: 0 };

/**
 * 成就集合的成绩单：同一个进度指纹下用缓存，否则去 Steam 查一次（成就表 + 本人记录）。
 *   force = false 时只查「从进度上看得出用了集合」的游戏（见 model.js suspectSets）；
 *   force = true 是复核对不上时追查（只有一个本体集合、DLC 集合没买的游戏走这条）。
 * 查不到时同一个指纹下的旧结论照用：接口失败不等于成绩变了（铁律 2）。
 * @returns {Promise<{sets:object|null, unavailable?:boolean, known?:boolean}>}
 */
async function judgeSets(appid, progress, setsCache, reserve, { force = false } = {}) {
    const sig = setSignature(progress);
    const cached = setsCache.get(appid);
    const age = Date.now() - (cached?.checkedAt ?? 0);
    const unrated = (cached?.sets.allSets ? cached.sets.all : cached?.sets.base)?.unrated > 0;
    const maxAge = unrated ? SETS_UNRATED_MS : cached?.sets.allSets ? SETS_RECHECK_ALL_MS : SETS_REFRESH_MS;
    if (cached && cached.sig === sig && age < maxAge) return { sets: cached.sets };
    if (!force && !cached && !suspectSets(progress)) return { sets: null };

    if (!reserve(appid)) return { unavailable: true };
    const summary = summarizeSets(await data.requestAchievementSets(appid));
    if (!summary) {
        if (cached && cached.sig === sig) return { sets: cached.sets };
        return { sets: null, unavailable: true, known: cached?.sets.hasSets === true };
    }
    const { groups, ...sets } = summary;
    setsCache.set(appid, { sig, checkedAt: Date.now(), sets });
    // 两个日期都打出来：卡上的金色日期取本体那天，排查「金色日期和全集合日期是同一天」这类反馈时直接看日志
    const day = (seconds) => (Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString().slice(0, 10) : '—');
    out.log(
        `成就集合 ${appid}：本体 ${sets.base.achieved}/${sets.base.total}${sets.base.complete ? `（${day(sets.base.completedAt)} 完成）` : ''}`
        + ` · DLC 集合 ${sets.dlcCompleted}/${sets.dlcSets}${sets.allSets ? ` → 蓝紫徽章（全集合 ${day(sets.all.completedAt)}）` : ''}`,
    );
    return { sets };
}

/** 集合成绩单换成日期缓存的一条：完成日期取本体集合打满的时间，杯数照卡面的口径 */
function setDateEntry(sets, checkedAt) {
    const scope = sets.allSets ? sets.all : sets.base;
    return {
        completedAt: sets.base.completedAt,
        rare: scope.rare,
        common: scope.common,
        unrated: scope.unrated,
        total: scope.total,
        fetchedAt: checkedAt,
    };
}

async function confirmCompletions(cards, isCurrent) {
    if (!data.probeAchievementsApi()) {
        out.log('全成就复核：个人成就接口不可用，改用服务端解锁记录');
    }

    const effective = data.readEffectiveProgress();
    const fingerprint = data.getAccountFingerprint() ?? 'anon';
    const extras = cache.readExtras(fingerprint === 'anon' ? null : fingerprint);
    const setsCache = cache.readSets();
    const originalSets = new Map(setsCache);
    const deadline = Date.now() + REVIEW_BUDGET_MS;
    const requested = new Set();
    const deferred = new Set();
    const reserve = (appid) => {
        if (Date.now() >= deadline || (!requested.has(appid) && requested.size >= DATE_FETCH_PER_OPEN)) {
            deferred.add(appid);
            return false;
        }
        requested.add(appid);
        return true;
    };
    const kept = [];
    // 进度可能还停在旧的 34/34。只有本人更完整且全解锁的列表能上调总数，集合另走成绩单。
    const confirmedCard = (card, progress, evidence) => {
        const total = evidence?.total;
        if (suspectSets(progress) || !Number.isInteger(total) || total <= card.total ||
            evidence.achieved !== total) return card;
        return { ...card, total, unlocked: total, unrated: total };
    };
    const dates = new Map();
    /** 按成就集合判定的卡：日期 / 杯数以集合成绩单为准，覆盖旧的日期缓存 */
    const setDates = new Map();
    const rejected = [];
    const unverified = [];
    let checked = 0;
    let judgedBySets = 0;

    /** 用集合成绩单下结论：本体集合都完成才留下；留下的按蓝 / 蓝紫改写杯数 */
    const settleBySets = (card, sets) => {
        checked += 1;
        judgedBySets += 1;
        if (!sets.base.complete) {
            rejected.push({ appid: card.appid, evidence: { total: sets.base.total, achieved: sets.base.achieved, sets: true } });
            return;
        }
        kept.push(applySetsToCard(card, sets));
        setDates.set(card.appid, setDateEntry(sets, setsCache.get(card.appid)?.checkedAt ?? Date.now()));
    };

    // Rotate only the review order. Preserve the input order in the published snapshot.
    const reviewCursor = cache.readReviewCursor();
    const start = reviewCursor ? Math.max(0, cards.findIndex(card => card.appid === reviewCursor)) : 0;
    const candidates = start ? [...cards.slice(start), ...cards.slice(0, start)] : cards;
    let yieldedAt = 0;
    for (const card of candidates) {
        if (requested.size - yieldedAt >= 10) {
            yieldedAt = requested.size;
            await sleep(0);
        }
        if (!isCurrent()) return null;

        // 手动收录时已经用完整列表确认过；Steam 已不提供这款游戏的进度
        if (extras.has(card.appid)) {
            kept.push(card);
            continue;
        }

        // 本地 mapCache 也可能只缓存了成就子集（3/45 被记成 3/3），
        // 不能单凭它放行，同样要用完整个人列表复核。
        const progress = effective.entries.get(card.appid) ?? null;

        // 用了成就集合的游戏：完整个人列表里有 DLC 集合的成就，拿它复核会把本体全成就误判成没打满。
        // 改看集合成绩单（成就表里每个成就属于哪个集合），本体集合都完成就算。
        if (hasSetProgress(progress)) {
            const verdict = await judgeSets(card.appid, progress, setsCache, reserve);
            if (!isCurrent()) return null;
            if (verdict.sets) {
                settleBySets(card, verdict.sets);
                continue;
            }
            if (verdict.unavailable) {
                // 看得出用了集合、却查不到：照进度的结论留着，下次再查（铁律 2）
                unverified.push(card.appid);
                kept.push(card);
                continue;
            }
        }

        /**
         * 完整个人列表说没打满，但进度里有集合字段：可能是 DLC 集合的成就混了进去
         * （编程农场就是这样：本体 59 个全拿了，列表里还有没买的 DLC 集合的成就）。
         * 剔除之前查一次集合成绩单，以它为准；查不到就先留着，不凭一份对不上的列表剔掉。
         * @returns {Promise<boolean|null>} true = 已按集合下了结论；null = 书已换代
         */
        const rescueBySets = async () => {
            if (!hasSetProgress(progress)) return false;
            const verdict = await judgeSets(card.appid, progress, setsCache, reserve, { force: true });
            if (!isCurrent()) return null;
            if (verdict.sets) {
                settleBySets(card, verdict.sets);
                return true;
            }
            unverified.push(card.appid);
            kept.push(card);
            return true;
        };

        const key = `${fingerprint}:${card.appid}`;
        const memo = completionChecks.get(key);
        if (memo && memo.claimed === card.total && memo.lastPlayed === card.lastPlayed) {
            if (memo.ok) kept.push(confirmedCard(card, progress, memo.evidence));
            else {
                const rescued = await rescueBySets();
                if (rescued === null) return null;
                if (!rescued) rejected.push({ appid: card.appid, evidence: memo.evidence });
            }
            continue;
        }

        if (!reserve(card.appid)) {
            unverified.push(card.appid);
            kept.push(card);
            continue;
        }
        const result = await data.requestAchievements(card.appid);
        if (!isCurrent()) return null;
        let evidence = result.ok ? completionEvidence(result.data) : null;
        if (!evidence && Date.now() < deadline) {
            // 已移出家庭库的游戏可能查不到个人成就列表，服务端解锁记录仍然可用
            const user = await data.requestUserAchievements(card.appid);
            if (!isCurrent()) return null;
            if (user) evidence = user;
        }
        if (!evidence && Date.now() < deadline) evidence = await data.requestAchievementSummary(card.appid);
        if (!isCurrent()) return null;

        if (!evidence) {
            completionChecks.delete(key);
            unverified.push(card.appid);
            kept.push(card);
            continue;
        }

        checked += 1;
        const ok = confirmCompletion(progress ?? card, evidence);
        completionChecks.set(key, { claimed: card.total, lastPlayed: card.lastPlayed, ok, evidence });
        if (!ok) {
            const rescued = await rescueBySets();
            if (rescued === null) return null;
            if (!rescued) rejected.push({ appid: card.appid, evidence });
            continue;
        }

        const confirmed = confirmedCard(card, progress, evidence);
        kept.push(confirmed);
        const completedAt = evidence.completedAt ?? (result.ok ? computeCompletedAt(result.data) : null);
        if (completedAt != null) {
            dates.set(card.appid, {
                completedAt,
                rare: null,
                common: null,
                unrated: confirmed.total,
                total: confirmed.total,
                fetchedAt: 0,
            });
        }
    }

    const nextCursor = deferred.values().next().value ?? null;
    if (nextCursor !== reviewCursor) cache.writeReviewCursor(nextCursor);
    if (start) {
        const indices = new Map(cards.map((card, i) => [card.appid, i]));
        kept.sort((a, b) => indices.get(a.appid) - indices.get(b.appid));
    }
    if ([...setsCache].some(([id, entry]) => entry !== originalSets.get(id))) {
        cache.writeSets(setsCache, { immediate: true });
        try {
            const allSets = [...setsCache]
                .filter(([, entry]) => entry?.sets?.allSets === true)
                .map(([appid]) => appid);
            globalThis.dispatchEvent?.(new CustomEvent('ac:sets-updated', { detail: { allSets, scope: data.getAccountFingerprint() } }));
        } catch {
            /* Node 测试环境没有 CustomEvent 时忽略 */
        }
    }
    completionReport = { checked, rejected, unverified, sets: judgedBySets };
    if (judgedBySets > 0) {
        const purple = kept.filter((card) => card.allSets === true).length;
        out.log(`成就集合：${judgedBySets} 款按集合判定，其中 ${purple} 款本体和 DLC 集合都打通（蓝紫徽章）`);
    }
    if (rejected.length > 0 || unverified.length > 0) {
        const nameOf = new Map(cards.map((card) => [card.appid, card.name]));
        const label = (appid) => nameOf.get(appid) || `App ${appid}`;
        const list = (items) => {
            const text = items.slice(0, 12).map((item) => label(item.appid ?? item)).join('、');
            return items.length > 12 ? `${text} 等 ${items.length} 款` : text;
        };
        out.log(
            `全成就复核：剔除 ${rejected.length} 款${rejected.length ? `（${list(rejected)}）` : ''}`
            + ` · 未能复核 ${unverified.length} 款${unverified.length ? `（${list(unverified)}）` : ''}`,
        );
    } else if (checked > 0) {
        out.log(`全成就复核：${checked} 款候选全部确认`);
    }
    return {
        cards: kept, dates, setDates, report: completionReport, deferred,
        remaining: DATE_FETCH_PER_OPEN - requested.size,
    };
}

/* ── 账号作用域与多账号合并 ─────────────────────────────────────────────── */

/** 当前登录的 accountId；拿不到时多账号合并整体停用 */
let currentAccountId = null;
let activeScope;
let loadSequence = 0;

function accountGuard() {
    const valid = generation.guard();
    const scope = data.getAccountFingerprint();
    return () => valid() && scope === data.getAccountFingerprint();
}

/**
 * 缓存键按账号隔离。页面在首次渲染（读页码）之前就要调用它，
 * 否则会先读到上一个账号的缓存键。
 */
export function ensureAccountScope() {
    const fingerprint = data.getAccountFingerprint();
    if (activeScope !== undefined && activeScope !== fingerprint) {
        // Same document, new login: preserve subscribers, discard the old user's snapshot.
        resetStore();
        completionChecks.clear();
        completionReport = { checked: 0, rejected: [], unverified: [], sets: 0 };
        data.resetServiceProgress();
        data.resetProgressBootstrap();
    }
    activeScope = fingerprint;
    cache.setAccountScope(fingerprint);
    return fingerprint;
}

async function resolveAccountId(isCurrent = accountGuard()) {
    try {
        const owner = await data.getOwner();
        if (!isCurrent()) return null;
        currentAccountId = owner?.accountId ?? null;
    } catch {
        if (!isCurrent()) return null;
        currentAccountId = null;
    }
    // 登录信息可能比首次探测晚到：确认账号后重新落一次缓存作用域
    ensureAccountScope();
    return currentAccountId;
}

/** 当前账号自己的卡永远优先：同一款游戏两边都有时，外部卡直接不出现 */
function withExternal(cards, external) {
    if (external.length === 0) return cards;
    const own = new Set(cards.map((card) => card.appid));
    return [...cards, ...external.filter((card) => !own.has(card.appid))];
}

function mergedCards(cards) {
    return withExternal(cards, accounts.getCards({ currentAccountId }));
}

/** 外部卡没有 syncedAt 之外的版本号，这里用界面看得到的字段判断是否需要重绘 */
function externalSignature(cards) {
    return cards
        .map((card) => `${card.appid}:${card.owner?.persona ?? ''}:${card.owner?.avatar ?? ''}:`
            + `${card.name}:${card.total}:${card.completedAt ?? 0}:${card.playtimeMin ?? 0}:`
            + `${card.rare ?? -1}:${card.common ?? -1}:${card.unrated ?? -1}`)
        .join('|');
}

/**
 * 设置面板改过多账号来源后重新合并；只有外部卡真的变了才 emit。
 * @returns {number} 现在合并了几张外部卡
 */
export function applyExternalAccounts() {
    const external = accounts.getCards({ currentAccountId });
    const before = state.cards.filter((card) => card.source === 'external');
    if (externalSignature(external) === externalSignature(before)) return external.length;

    const cards = withExternal(
        state.cards.filter((card) => card.source !== 'external'),
        external,
    );
    setState(
        {
            cards,
            summary: summarize(cards, state.summary.totalLibraryApps ?? data.listLibraryApps().length),
            sortKeys: availableSortKeys(cards),
        },
        null,
        'external',
    );
    out.log(`多账号合并：当前显示 ${external.length} 张外部卡`);
    return external.length;
}

/** 后台取回别的账号的快照；失败不打扰正常加载，设置面板里能看到来源状态 */
function refreshExternalAccounts(accountId, isCurrent) {
    accounts.refreshAll({
        currentAccountId: accountId,
        isCurrent,
        onUpdate: () => {
            if (isCurrent()) applyExternalAccounts();
        },
    })
        .then((result) => {
            if (!isCurrent()) return;
            if (result?.failed > 0) out.log(`多账号合并：${result.failed} 个来源取回失败`);
        })
        .catch((err) => warn('多账号合并刷新失败', err));
}

/* 设置面板用的入口：账号 id 只在内部使用，不显示、不进界面文案 */

export async function ensureAccountId() {
    if (currentAccountId == null) await resolveAccountId();
    return currentAccountId;
}

export function getCurrentAccountId() {
    return currentAccountId;
}

export function getAccountSources() {
    return accounts.listSources({ currentAccountId });
}

export function accountsEnabled() {
    return accounts.readConfig().enabled;
}

export function setAccountsEnabled(enabled) {
    accounts.setEnabled(enabled);
    applyExternalAccounts();
}

export function addAccountSource(code) {
    return accounts.addSourceByCode(code);
}

export function removeAccountSource(id) {
    const removed = accounts.removeSource(id);
    applyExternalAccounts();
    return removed;
}

/** 设置面板的「刷新快照」；force=false 时沿用 10 分钟节流 */
export async function refreshAccountSources({ force = false } = {}) {
    const isCurrent = accountGuard();
    if (currentAccountId == null) return { ok: false, reason: 'no-account', fetched: 0, failed: 0 };
    const result = await accounts.refreshAll({
        currentAccountId,
        force,
        isCurrent,
        onUpdate: () => {
            if (isCurrent()) applyExternalAccounts();
        },
    });
    if (isCurrent()) applyExternalAccounts();
    return result;
}

/* ── 加载 ───────────────────────────────────────────────────────────────── */

function showReviewSnapshot(assembled) {
    if (state.cards.length || !assembled.cards.length) return;
    const own = applyManual(assembled.cards);
    const cards = mergedCards(own);
    setState({
        phase: 'ready', cards, syncing: true, fromCache: true,
        summary: summarize(cards, data.listLibraryApps().length),
        sortKeys: availableSortKeys(cards),
        intro: { appids: detectFresh(own, [], false), ready: false },
        upgrade: { changes: [] },
    }, null, 'review-pending');
}

/**
 * @param {{ silent?: boolean }} [options]
 *        silent = true 时不清屏，用客户端数据静默校正首屏缓存
 */
export async function load({ silent = false } = {}) {
    stopCachedMetadata();
    stopDateBackfill();
    ensureAccountScope();
    if (state.dates.running) state = { ...state, dates: { ...state.dates, running: false } };
    const seq = ++loadSequence;
    const valid = accountGuard();
    const isCurrent = () => seq === loadSequence && valid();
    const accountId = await resolveAccountId(isCurrent);
    if (!isCurrent()) return;
    manualDates = cache.readManualDates();
    manualTimes = cache.readManualTimes();
    manualClears = cache.readManualClears();
    const hiddenList = [...syncHiddenFromCache()].sort((a, b) => a - b);
    if (JSON.stringify(state.hiddenAppids) !== JSON.stringify(hiddenList)) {
        state = { ...state, hiddenAppids: hiddenList };
    }
    failures = cache.readFailures();
    // 上次给你看的那一册：徽章翻新时，翻新前的游玩时长从这里取；它的保存时间就是你上次看册子的时候
    const previous = cache.readState();
    const previousCards = new Map((previous?.cards ?? []).map((card) => [card.appid, card]));
    previousReadings = previousCards;
    const lastSeenAt = previous?.savedAt ?? 0;

    // 1) 先上本地派生缓存，让首屏立刻有东西（同时用 appStore 实时校准本地自定义封面，老游戏换图立刻生效）
    if (!silent) {
        const cached = previous;
        if (cached && cached.cards.length > 0) {
            const ownCards = applyLiveCustomArt(applyManual(cached.cards));
            const cachedCards = mergedCards(ownCards);
            setState(
                {
                    phase: 'ready',
                    cards: cachedCards,
                    fromCache: true,
                    stale: cached.stale,
                    syncing: false,
                    error: null,
                    summary: summarize(cachedCards, data.listLibraryApps().length),
                    sortKeys: availableSortKeys(cachedCards),
                    // 缓存里可能已经有上次没来得及入册的新卡：先藏着，别在首屏一闪而过
                    intro: { appids: detectFresh(ownCards, [], false), ready: false },
                    // 上次查到了、但还没来得及播翻新动画的蓝紫徽章：先按旧样子摆着
                    upgrade: { changes: detectUpgrades(ownCards, [], previousCards, false) },
                },
                null,
                'cache',
            );
        } else {
            setState({ phase: 'loading', error: null }, null, 'loading');
        }
    } else {
        // 再次打开卡包（silent 模式）：立刻校准一次本地自定义封面，无需等后台复核结束
        const refreshed = applyLiveCustomArt(state.cards);
        setState(refreshed !== state.cards ? { syncing: true, cards: refreshed } : { syncing: true });
    }

    refreshExternalAccounts(accountId, isCurrent);

    // 2) 读客户端数据（这是唯一的数据真相来源）
    let assembled;
    let toppedUp = new Set();
    try {
        assembled = assemble();
        const retainedAppids = new Set([
            ...state.cards.map((card) => card.appid),
            ...(cache.readShelved() ?? []),
            ...manualDates.keys(),
            ...manualTimes.keys(),
            ...cache.readExtras(data.getAccountFingerprint()).keys(),
        ]);
        // 服务端进度是 Steam 自己算「完美游戏」的口径，先把本地缓存缺口补齐
        showReviewSnapshot(assembled);
        const remote = await data.ensureServiceProgress({ retainedAppids });
        if (!isCurrent()) return;
        if (remote.stale) return;
        toppedUp = new Set(remote.added ?? []);
        if (remote.changed?.length) assembled = assemble();
        if (remote.pending?.length || !remote.count) {
            // A completely empty service response can also mean the API isn't ready yet.
            const pending = remote.pending?.length ? remote.pending : null;
            const result = await data.ensureProgressCache({ retainedAppids, pending });
            if (!isCurrent()) return;
            for (const id of result.toppedUp) toppedUp.add(id);
            if (assembled.status !== 'ready' || result.added.length) assembled = assemble();
        }
    } catch (err) {
        if (!isCurrent()) return;
        out.fail('组装卡片时出错', err);
        // 铁律 2：出错 => 保留现有卡片，只报错，绝不清空
        setState({ phase: 'error', syncing: false, error: err?.message ?? String(err) }, null, 'error');
        return;
    }

    if (!isCurrent()) {
        out.log('加载结果已过期（generation 变化），丢弃');
        return;
    }

    if (assembled.status !== 'ready') {
        // 数据源没就绪 —— 有缓存就先撑着（但必须明确标注数据未就绪），
        // 没有缓存就走「正在等待 Steam 数据…」。
        const hasCache = state.cards.length > 0;
        const cards = mergedCards(state.cards.filter((card) => card.source !== 'external'));
        setState(
            {
                phase: hasCache ? 'ready' : 'not-ready',
                cards,
                summary: summarize(cards, state.summary.totalLibraryApps ?? data.listLibraryApps().length),
                sortKeys: availableSortKeys(cards),
                syncing: false,
                fromCache: hasCache,
                waitingForSource: true,
                error: null,
            },
            null,
            'not-ready',
        );
        return;
    }

    // 全成就复核：服务端返回的残缺 schema 不能单独作为入册依据
    showReviewSnapshot(assembled);
    const validation = await confirmCompletions(assembled.cards, isCurrent);
    if (!validation || !isCurrent()) return;
    assembled = { ...assembled, cards: validation.cards };

    // 3) 用客户端数据校正（客户端永远优先，缓存只是首屏加速）
    //    完成日期 / 稀有数来自之前按需请求的结果；名字只沿用本次会话里 appInfoStore 查到的
    //    （不从本地缓存里拿 —— 缓存不能覆盖客户端，铁律 3）
    const dates = cache.readDates();
    for (const [appid, entry] of validation.dates) {
        const known = dates.get(appid);
        // 同样的总数也可能有新的解锁记录。保留奖杯缓存，防止不完整的列表把日期推回去。
        dates.set(appid, known?.total === entry.total
            ? { ...known, completedAt: Math.max(known.completedAt ?? 0, entry.completedAt) }
            : entry);
        clearFailure('date', appid);
    }
    // 按成就集合判定的卡：日期和杯数来自集合成绩单（只算本体 / 本体 + DLC），盖掉按整张成就表算的旧值
    for (const [appid, entry] of validation.setDates) dates.set(appid, entry);
    if (validation.dates.size || validation.setDates.size) cache.writeDates(dates);
    // 手动日期 / 时长放在成就接口之后合并：用户填的就是最终值，接口后来取到了也以手动为准
    const cards = applyManual(
        attachClearTimes(
            assembled.cards.map((card) => {
                let next = card;
                const known = dates.get(card.appid);
                // 成就总数变了（游戏加了新成就、又被重新打满）：旧的完成日期不算数，重新取
                if (known && known.total === card.total) {
                    next = {
                        ...next,
                        completedAt: known.completedAt,
                        completedAtSource: known.completedAt != null ? 'achievements-api' : 'none',
                        rare: known.rare,
                        common: known.common,
                        unrated: Number.isFinite(known.unrated) ? known.unrated : known.rare == null ? card.total : 0,
                        rarityFetchedAt: known.fetchedAt,
                    };
                }
                if (next.nameMissing && resolvedNames.has(card.appid)) next = { ...next, name: resolvedNames.get(card.appid), nameMissing: false };
                return next;
            }),
        ),
    );

    const shown = mergedCards(cards);
    const summary = summarize(shown, data.listLibraryApps().length);

    // 补缓存才浮出来的老游戏不是「新全成就」：直接记为已入册，不播入册动画。
    // 真正刚完成的游戏会先被 Steam 的成就通知写进 mapCache，不会走到这里。
    const shelved = cache.readShelved();
    if (shelved && toppedUp.size > 0) {
        let changed = false;
        for (const card of cards) {
            if (toppedUp.has(card.appid) && !shelved.has(card.appid)) {
                shelved.add(card.appid);
                changed = true;
            }
        }
        if (changed) cache.writeShelved(shelved);
    }
    const unverified = new Set(validation.report.unverified);
    const detected = detectFresh(cards, assembled.incomplete)
        .filter((appid) => !toppedUp.has(appid) && !unverified.has(appid));
    // 完成日期早于你上次看册子的「新卡」，其实是以前就打完、这次才露面的（之前被误判没收进来，
    // 或者换了判定口径）：和补缓存浮出来的老游戏一样，直接记为已入册，不播入册动画
    const resurfaced = resurfacedCards(cards, detected, lastSeenAt);
    if (resurfaced.length > 0) {
        const shelvedNow = cache.readShelved() ?? new Set();
        for (const appid of resurfaced) shelvedNow.add(appid);
        cache.writeShelved(shelvedNow);
        out.log(`以前就打完、这次才收进册子 ${resurfaced.length} 款（不播入册动画）：${resurfaced.join(', ')}`);
    }
    const fresh = detected.filter((appid) => !resurfaced.includes(appid));
    if (fresh.length > 0) out.log(`新收录 ${fresh.length} 款：${fresh.join(', ')}`);
    // 这次才收进册子的卡（新收录和以前就打完的）直接以现在的徽章入册，不再翻新一次
    const upgrades = detectUpgrades(cards.filter(c => !unverified.has(c.appid)), detected, previousCards);
    if (upgrades.length > 0) out.log(`徽章翻新 ${upgrades.length} 款：${upgrades.map((change) => change.appid).join(', ')}`);

    setState(
        {
            phase: cards.length === 0 && shown.length === 0 ? 'empty' : 'ready',
            cards: shown,
            unknownApps: assembled.unknownApps,
            noCacheCount: assembled.noCacheCount,
            summary,
            fromCache: false,
            stale: false,
            syncing: false,
            waitingForSource: false,
            error: null,
            syncedAt: Date.now(),
            sortKeys: availableSortKeys(shown),
            intro: { appids: fresh, ready: false },
            upgrade: { changes: upgrades },
        },
        null,
        'client',
    );

    cache.writeState(cards);
    pruneTones(cards.map((card) => card.appid));
    out.log(getDiagnostics());

    // 4) 不在库里的游戏补上真名
    fillMissingNames(cards, isCurrent);

    // Global percentages and artwork load independently of completion dates.
    startCachedMetadata(cards, dates, new Set(fresh), isCurrent);

    // 5) 后台串行补完成日期；绝不再从个人成就接口取全球完成率。
    startDateBackfill(cards, dates, fresh, isCurrent, validation.remaining, validation.deferred);
}

/** appInfoStore 查到的游戏名（只在内存里，本次会话有效） */
const resolvedNames = new Map();

let metadataController = null;

function stopCachedMetadata() {
    metadataController?.abort();
    metadataController = null;
}

function sameArt(before, after) {
    return Object.keys(after).every(key => {
        const urls = before?.[key];
        return urls?.length === after[key].length && after[key].every((url, i) => url === urls[i]);
    });
}

/** 等一会儿；关上册子（signal 取消）时马上结束，不留定时器 */
function rest(ms, signal) {
    return new Promise((resolve) => {
        const done = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', done);
            resolve();
        };
        const timer = setTimeout(done, ms);
        signal.addEventListener('abort', done, { once: true });
        if (signal.aborted) done();
    });
}

const lacksRarity = (c) => c.rare == null || c.common == null || c.unrated !== 0 || c.rare + c.common !== c.total;

/**
 * 还缺解锁率、现在可以查的卡。没查过的在前（新入册的最先，再按最近游玩），
 * 查过没拿到的按上次查的时间从早到晚 —— 几款一直超时的游戏不会每次都挡在最前面。
 */
function rarityQueue(cards, fresh) {
    const askedAt = (c) => failures.get(`rarity:${c.appid}`)?.at ?? 0;
    return cards.filter((c) => lacksRarity(c) && !cooling('rarity', c)).sort((a, b) =>
        askedAt(a) - askedAt(b)
        || Number(fresh.has(b.appid)) - Number(fresh.has(a.appid))
        || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
}

function startCachedMetadata(cards, dates, fresh, isCurrent) {
    const controller = new AbortController();
    metadataController = controller;
    const signal = controller.signal;
    const active = () => !signal.aborted && isCurrent();

    // Each worker is serial; global stats never wait for artwork or date requests.
    (async () => {
        // 按成就集合判定的卡，杯数来自集合成绩单（只算本体，或本体 + DLC），整张成就表的全球完成率会算错口径；
        // 它们的稀有数随成绩单按期重查（见 judgeSets）
        const own = () => cards.map((c) => findCard(c.appid)).filter((c) => c && !c.sets);
        const aging = own().filter((c) => !lacksRarity(c) && !cooling('rarity', c)
            && Date.now() - (dates.get(c.appid)?.fetchedAt ?? 0) > RARE_REFRESH_AGE_MS)
            .sort((a, b) => (dates.get(a.appid)?.fetchedAt ?? 0) - (dates.get(b.appid)?.fetchedAt ?? 0))
            .slice(0, RARE_REFRESH_PER_OPEN);

        /** 查一批（最多 30 秒）。@returns {Promise<{updated:number, offline:boolean}>} */
        const runBatch = async (batch) => {
            const deadline = Date.now() + METADATA_BUDGET_MS;
            let updated = 0;
            let offline = false;
            for (const card of batch) {
                if (!active() || Date.now() >= deadline) break;
                const result = await data.requestGlobalAchievements(card.appid, { signal, expectedTotal: card.total });
                if (!active()) break;
                const current = findCard(card.appid);
                if (!current) continue;
                const rarity = computeRarityCounts(result, current.total);
                const missing = rarity?.unrated ?? current.total;
                // 带 reason = 接口这次没成，手里最多是本地缓存里的旧表：过几分钟就值得再问
                if (missing > 0 && result?.reason === 'offline') offline = true;
                else if (missing > 0 && (result?.reason || !rarity)) recordRarityFailure(current, result?.reason ?? 'error', RARITY_ERROR_DELAYS_MS);
                else if (missing > 0) {
                    const why = missing < current.total ? 'partial' : result.rgAchievements.length > current.total ? 'total-mismatch' : 'no-rates';
                    recordRarityFailure(current, why, RARITY_EMPTY_DELAYS_MS);
                } else clearFailure('rarity', card.appid);
                if (missing === current.total) continue;
                // A partial response must not erase a more complete classification.
                if (current.rare != null && Number.isFinite(current.unrated) && rarity.unrated > current.unrated) continue;
                const fetchedAt = Date.now();
                patchCard(card.appid, { ...rarity, raritySource: result.source, rarityFetchedAt: fetchedAt });
                const known = dates.get(card.appid);
                dates.set(card.appid, {
                    completedAt: known?.total === current.total ? known.completedAt : null,
                    total: current.total, ...rarity, fetchedAt,
                });
                cache.writeDates(dates);
                updated++;
                await sleep(DATE_FETCH_GAP_MS);
            }
            return { updated, offline };
        };

        /** 下一批隔多久开始；null = 没有要查的，或者要等太久，留给下次打开 */
        const nextWait = () => {
            const waiting = own().filter(lacksRarity);
            if (waiting.length === 0) return null;
            if (rarityQueue(waiting, fresh).length > 0) return RARITY_BATCH_GAP_MS;
            const wait = Math.min(...waiting.map((c) => failures.get(`rarity:${c.appid}`).retryAt)) - Date.now();
            return wait <= RARITY_WAIT_MAX_MS ? Math.max(wait, RARITY_BATCH_GAP_MS) : null;
        };

        let offlineRounds = 0;
        for (let round = 0; active(); round += 1) {
            const batch = rarityQueue(own(), fresh);
            if (round === 0) batch.push(...aging);
            const { updated, offline } = await runBatch(batch.slice(0, METADATA_LIMIT));
            if (!active()) return;
            if (round === 0 || updated > 0) {
                cache.writeState(state.cards);
                cache.flushWrites();
                out.log(`全球完成率：更新 ${updated}/${cards.length} 款`);
            }
            const wait = nextWait();
            if (wait == null) return;
            offlineRounds = offline ? offlineRounds + 1 : 0;
            await rest(offline ? RARITY_OFFLINE_DELAYS_MS[Math.min(offlineRounds, RARITY_OFFLINE_DELAYS_MS.length) - 1] : wait, signal);
        }
    })().catch((err) => warn('读取全球完成率失败', err));

    (async () => {
        const deadline = Date.now() + METADATA_BUDGET_MS;
        let requests = 0;
        const start = artCursor;
        for (let i = 0; i < cards.length; i++) {
            if (!active()) return;
            if (Date.now() >= deadline || requests >= METADATA_LIMIT) break;
            const card = cards[(start + i) % cards.length];
            artCursor = (start + i + 1) % cards.length;
            if (i && i % 50 === 0) {
                await sleep(0);
                if (!active()) return;
            }
            const details = data.getLibraryAssets(card.appid);
            const existing = details?.strHeroImage ? details : null;
            if (!existing && cooling('art', card)) continue;
            if (!existing) requests++;
            const assets = existing ?? await data.requestLibraryAssets(card.appid, { signal });
            if (!active()) return;
            if (!assets?.strHeroImage) {
                recordFailure('art', card, 'hero-path-unavailable', ERROR_COOLDOWN_MS);
                continue;
            }
            clearFailure('art', card.appid);
            const overview = data.getOverview(card.appid);
            const art = buildArt(card.appid, overview, assets, data.getCustomArt(overview));
            const current = findCard(card.appid);
            if (current && !sameArt(current.art, art)) {
                patchCard(card.appid, { art });
                // 写入队列会合并，提前关册也会在 pause() 一并保存已补齐的目录。
                cache.writeState(state.cards);
            }
        }
        if (active()) {
            cache.writeState(state.cards);
            cache.flushWrites();
        }
    })().catch((err) => warn('读取封面详情失败', err));
}

/** 名字只剩 appid 的卡（游戏已不在库里），用 appInfoStore 查真名后就地替换 */
function fillMissingNames(cards, isCurrent) {
    const missing = cards.filter((c) => c.nameMissing).map((c) => c.appid);
    if (missing.length === 0) return;

    data.resolveAppNames(missing)
        .then((names) => {
            if (!isCurrent() || names.size === 0) return;
            for (const [appid, name] of names) resolvedNames.set(appid, name);
            for (const [appid, name] of names) patchCard(appid, { name, nameMissing: false });
            cache.writeState(state.cards);
            out.log(`补上了 ${names.size} 个游戏名`);
        })
        .catch((err) => warn('查询游戏名失败（卡片上暂时显示 appid）', err));
}

/** 手动刷新：递增 generation，丢弃所有在途结果 */
export async function refresh() {
    invalidateWork();
    data.resetInFlight();
    data.resetProgressBootstrap();
    data.resetServiceProgress();
    completionChecks.clear();
    stopDateBackfill();
    log('手动刷新，已丢弃所有在途请求');
    await load({ silent: false });
}

/* ── 完成日期补全（串行 · 去重 · 限流） ─────────────────────────────────── */

let backfillToken = null;
/** 当前这一轮里已经有结果的游戏（拿到日期，或确定拿不到） */
const settled = new Set();
/** 确定取不到完成日期的游戏（接口没有解锁时间 / 重试后仍失败），只在本次运行里有效 */
const dateUnavailable = new Set();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function stopDateBackfill() {
    if (backfillToken) {
        clearTimeout(backfillToken.timer);
        backfillToken.cancelled = true;
        backfillToken = null;
    }
}

/**
 * 这一轮要请求哪些游戏、按什么顺序：
 *   1. 新收录的（入册动画在等它们的日期）；
 *   2. 还没有日期的，按最近游玩时间从近到远 —— 最近玩的多半也是最近打满的，
 *      册子最前面几页最先补齐；
 * 完成日期本身不会过期，所以平时打开卡包几乎不发请求。
 */
function planDateRequests(cards, known, fresh, limit, deferred) {
    const first = [];
    const missing = [];
    for (const card of cards) {
        // 用户手动填过日期的，不再请求成就接口（多半也取不到）
        if (manualDates.has(card.appid)) continue;
        // 按成就集合判定的卡：日期是本体集合打满的时间，来自集合成绩单；
        // 个人成就列表里混着 DLC 集合的解锁时间，拿它算会把日期算到 DLC 上
        if (card.sets) continue;
        if (deferred.has(card.appid) || cooling('date', card)) continue;
        const entry = known.get(card.appid);
        if (!entry || entry.total !== card.total || entry.completedAt == null) {
            (fresh.has(card.appid) ? first : missing).push(card);
        }
    }
    missing.sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0));
    return [...first, ...missing].slice(0, limit).map((c) => c.appid);
}

/** 这一轮根本不会去取日期（设置里关了，或者客户端没有成就接口）：没有日期的卡只能靠手动补 */
function markUndatedUnavailable(cards) {
    for (const card of cards) {
        if (card.completedAt == null && !manualDates.has(card.appid)) dateUnavailable.add(card.appid);
    }
}

function startDateBackfill(cards, known, fresh, isCurrent, limit, deferred) {
    stopDateBackfill();
    settled.clear();
    dateUnavailable.clear();
    for (const card of cards) {
        // 按集合判定、成绩单里又没有解锁时间的卡，这一轮不会去取日期：直接给出补日期入口
        if (card.completedAt == null && (cooling('date', card) || (card.sets && !manualDates.has(card.appid)))) {
            dateUnavailable.add(card.appid);
        }
    }
    state = { ...state, dates: { ...state.dates, unavailable: new Set(dateUnavailable) } };

    if (!state.dates.enabled) {
        out.log('完成日期读取已在主题设置里关闭');
        markUndatedUnavailable(cards);
        setState({ dates: { ...state.dates, enabled: false, running: false, unavailable: new Set(dateUnavailable) } });
        settleIntro();
        return;
    }
    if (!data.probeAchievementsApi()) {
        warn('SteamClient.Apps.GetMyAchievementsForApp 不可用，完成日期全部留空');
        markUndatedUnavailable(cards);
        setState({ dates: { ...state.dates, running: false, total: 0, done: 0, unavailable: new Set(dateUnavailable) } });
        settleIntro();
        return;
    }

    const freshSet = new Set(fresh);
    const targets = planDateRequests(cards, known, freshSet, limit, deferred);
    const queued = new Set(targets);
    for (const id of freshSet) if (!queued.has(id)) settled.add(id);

    if (targets.length === 0) {
        setState({ dates: { ...state.dates, running: false, total: 0, done: 0, ok: state.summary.datedCount } });
        settleIntro();
        return;
    }

    const token = { cancelled: false };
    backfillToken = token;
    if (targets.some(id => freshSet.has(id))) {
        // An offline date lookup must not hold an otherwise verified card indefinitely.
        token.timer = setTimeout(() => {
            if (token.cancelled || !isCurrent() || state.intro.ready) return;
            for (const id of freshSet) settled.add(id);
            settleIntro();
        }, 8500);
    }

    const dates = known;
    const attempts = new Map();
    const queue = targets.map((appid) => ({ appid, notBefore: 0 }));
    let retriesLeft = limit - targets.length;
    let done = 0;
    let ok = 0;
    let failed = 0;

    setState({
        dates: { enabled: true, running: true, done: 0, total: targets.length, ok: 0, failed: 0, unavailable: new Set(dateUnavailable) },
    });
    // 新收录的日期可能早就在缓存里了（上次没来得及播动画），那就不用等这一轮
    settleIntro();
    out.log(`开始补完成日期：${targets.length} 款`);

    /** 这个游戏有结果了（拿到日期，或确定拿不到） */
    const finish = (appid, hasDate) => {
        settled.add(appid);
        done += 1;
        if (hasDate) {
            ok += 1;
            dateUnavailable.delete(appid);
        } else {
            failed += 1;
            if (!manualDates.has(appid)) dateUnavailable.add(appid);
        }
    };

    (async () => {
        while (queue.length > 0) {
            // 两道取消检查：路由离开/卸载置的 token，以及 generation 是否已经换代。
            // 任何一个变化都不再继续，也不把结果写回 state。
            if (token.cancelled || !isCurrent()) return;

            const { appid, notBefore } = queue.shift();
            if (notBefore > Date.now()) await sleep(notBefore - Date.now());
            if (token.cancelled || !isCurrent()) return;

            attempts.set(appid, (attempts.get(appid) ?? 0) + 1);
            const result = await data.requestAchievements(appid);
            if (token.cancelled || !isCurrent()) return;

            const card = findCard(appid);
            if (result.ok) {
                const completedAt = computeCompletedAt(result.data);
                if (completedAt != null && card) {
                    clearFailure('date', appid);
                    dates.set(appid, {
                        completedAt, rare: card.rare, common: card.common, unrated: card.unrated,
                        total: card.total, fetchedAt: card.rarityFetchedAt ?? 0,
                    });
                    cache.writeDates(dates);
                    // 接口结果照常存进日期缓存（清除手动日期时还能退回来），
                    // 但绝不能覆盖用户当前填的手动日期
                    if (!manualDates.has(appid)) {
                        // 日期到了才能算全成就时长；playtimeSource 是 manual 的卡没有 Steam 读数，照样算不出来
                        const [dated] = applyManualClears(attachClearTimes([{ ...card, completedAt }]));
                        const { clearMin, clearSource, clearMax, clearAt, clearBaseMin } = dated;
                        patchCard(appid, { completedAt, completedAtSource: 'achievements-api', clearMin, clearSource, clearMax, clearAt, clearBaseMin });
                    }
                    finish(appid, true);
                } else {
                    // 拿到了成就列表却没有可用的解锁时间：这是确定的结果，这次运行里不再问
                    attempts.set(appid, MAX_ATTEMPTS);
                    if (card) recordFailure('date', card, 'no-unlock-time');
                    finish(appid, card?.completedAt != null);
                }
            } else if (retriesLeft > 0 && result.reason !== 'api-unavailable' && attempts.get(appid) < MAX_ATTEMPTS) {
                retriesLeft -= 1;
                // 隔一会儿再试一次：新收录的插到最前面（入册动画在等它），其余的排到最后
                const retry = { appid, notBefore: Date.now() + DATE_RETRY_DELAY_MS };
                if (freshSet.has(appid)) queue.unshift(retry);
                else queue.push(retry);
                out.log(`${appid} 的成就读取失败（${result.reason}），稍后重试一次`);
            } else {
                // 已经有日期的（只是顺带刷新稀有数）失败了也不要紧，旧值照用
                if (card) recordFailure('date', card, result.reason, ERROR_COOLDOWN_MS);
                finish(appid, card?.completedAt != null);
                out.log(`${appid} 的成就读取失败：${result.reason}`);
            }

            setState(
                { dates: { ...state.dates, done, ok, failed, unavailable: new Set(dateUnavailable) } },
                [appid],
                'dates-progress',
            );
            if (freshSet.has(appid)) settleIntro();

            await sleep(DATE_FETCH_GAP_MS);
        }

        if (token.cancelled || !isCurrent()) return;
        cache.writeState(state.cards);
        cache.flushWrites();
        setState(
            { dates: { ...state.dates, running: false, done, ok, failed, unavailable: new Set(dateUnavailable) } },
            null,
            'dates-done',
        );
        settleIntro();
        out.log(`完成日期补全结束：取得 ${ok}，未取得 ${failed}`);
    })().catch((err) => {
        if (!isCurrent() || token.cancelled) return;
        warn('完成日期补全流程异常', err);
        setState({ dates: { ...state.dates, running: false } }, null, 'dates-stopped');
        settleIntro();
    }).finally(() => {
        clearTimeout(token.timer);
        if (backfillToken === token) backfillToken = null;
    });
}

/** 只替换一张卡，避免整表重渲染 */
function patchCard(appid, patch, extra = null) {
    const index = cardIndices.get(appid);
    if (index == null) return;

    const cards = state.cards.slice();
    cards[index] = { ...cards[index], ...patch };

    const delta = Number(cards[index].completedAt != null) - Number(state.cards[index].completedAt != null);
    const datedCount = state.summary.datedCount + delta;
    setState(
        {
            cards,
            summary: delta ? { ...state.summary, datedCount } : state.summary,
            sortKeys: delta ? availableSortKeys(cards) : state.sortKeys,
            ...(extra ?? {}),
        },
        [appid],
        'card-patched',
    );
}

/* ── 手动补的完成日期（展示层入口） ─────────────────────────────────────── */

/** @param {number} completedAt 秒级时间戳 */
export function setManualDate(appid, completedAt) {
    if (!Number.isFinite(appid) || !Number.isFinite(completedAt) || completedAt <= 0) return false;
    const card = findCard(appid);
    if (!card || card.source === 'external') return false;

    manualDates.set(appid, completedAt);
    cache.writeManualDates(manualDates);
    // 补日期流程还在跑的时候也立即重排：manualRevision 会让展示层重新装订
    patchCard(appid, { completedAt, completedAtSource: 'manual' }, {
        manualRevision: state.manualRevision + 1,
    });
    out.log(`手动补完成日期：${appid}`);
    return true;
}

/** 撤销手动日期后这张卡应该回到的状态：接口缓存里还有同版本的日期就用它，否则无日期 */
function cachedDateState(card, known) {
    if (known && known.total === card.total && known.completedAt != null) {
        return { completedAt: known.completedAt, completedAtSource: 'achievements-api' };
    }
    return { completedAt: null, completedAtSource: 'none' };
}

/**
 * 撤销手动日期。成就接口之前取到过有效日期的，退回那个值；否则回到「无日期」。
 */
export function clearManualDate(appid) {
    if (!manualDates.has(appid)) return false;
    const card = findCard(appid);
    if (card?.source === 'external') return false;
    manualDates.delete(appid);
    cache.writeManualDates(manualDates);

    const known = cache.readDates().get(appid);
    const restore = card ? cachedDateState(card, known) : { completedAt: null, completedAtSource: 'none' };
    // 手动填过的卡这一轮不会去请求日期，退回无日期后要重新算作「取不到」，
    // 否则它会从补日期列表里消失，入口按钮也可能跟着不见
    if (restore.completedAt == null) dateUnavailable.add(appid);
    patchCard(appid, restore, {
        manualRevision: state.manualRevision + 1,
        dates: { ...state.dates, unavailable: new Set(dateUnavailable) },
    });
    out.log(`已撤销手动完成日期：${appid}`);
    return true;
}

/** @param {number} minutes 手动填的完成时长 */
export function setManualTime(appid, minutes) {
    if (!Number.isFinite(appid) || !Number.isFinite(minutes) || minutes <= 0) return false;
    const card = findCard(appid);
    if (!card || card.source === 'external') return false;

    const rounded = Math.max(1, Math.round(minutes));
    manualTimes.set(appid, rounded);
    cache.writeManualTimes(manualTimes);
    patchCard(appid, { playtimeMin: rounded, playtimeSource: 'manual' }, {
        manualRevision: state.manualRevision + 1,
    });
    out.log(`手动补完成时长：${appid}`);
    return true;
}

/** 撤销手动时长：接口里有概览就用接口值，没有就回到「没有时长」 */
export function clearManualTime(appid) {
    if (!manualTimes.has(appid)) return false;
    const card = findCard(appid);
    if (card?.source === 'external') return false;
    manualTimes.delete(appid);
    cache.writeManualTimes(manualTimes);

    const minutes = apiPlaytime(appid);
    patchCard(appid, { playtimeMin: minutes, playtimeSource: minutes == null ? 'none' : 'api' }, {
        manualRevision: state.manualRevision + 1,
    });
    out.log(`已撤销手动完成时长：${appid}`);
    return true;
}

/** @param {number} minutes 手动填的全成就时长；Steam 的总时长不受影响 */
export function setManualClear(appid, minutes) {
    if (!Number.isFinite(appid) || !Number.isFinite(minutes) || minutes <= 0) return false;
    const card = findCard(appid);
    if (!card || card.source === 'external') return false;

    const rounded = Math.max(1, Math.round(minutes));
    manualClears.set(appid, { minutes: rounded, at: card.clearAt ?? null });
    cache.writeManualClears(manualClears);
    patchCard(appid, { clearMin: rounded, clearSource: 'manual' }, {
        manualRevision: state.manualRevision + 1,
    });
    out.log(`手动补全成就时长：${appid}`);
    return true;
}

/** 撤销手动全成就时长 */
export function clearManualClear(appid) {
    if (!manualClears.has(appid)) return false;
    const card = findCard(appid);
    if (card?.source === 'external') return false;
    manualClears.delete(appid);
    cache.writeManualClears(manualClears);
    if (card) patchCard(appid, computedClear(card), { manualRevision: state.manualRevision + 1 });
    out.log(`已撤销手动全成就时长：${appid}`);
    return true;
}

/** 弹窗里的「清除」：这张卡的日期和时长一起撤销 */
export function clearManualEntry(appid) {
    const hadDate = clearManualDate(appid);
    const hadTime = clearManualTime(appid);
    const hadClear = clearManualClear(appid);
    return hadDate || hadTime || hadClear;
}

/**
 * 一键清除所有手动日期与时长。插件设置面板可能还没 load() 过卡包数据，
 * 所以以缓存里的手动填写为准，同时清掉内存里的那一份。
 * @returns {number} 清掉了几张卡
 */
export function clearAllManualEntries() {
    const clearedDates = new Set([...cache.readManualDates().keys(), ...manualDates.keys()]);
    const clearedTimes = new Set([...cache.readManualTimes().keys(), ...manualTimes.keys()]);
    const clearedClears = new Set([...cache.readManualClears().keys(), ...manualClears.keys()]);
    const cleared = new Set([...clearedDates, ...clearedTimes, ...clearedClears]);
    if (cleared.size === 0) return 0;

    manualDates = new Map();
    manualTimes = new Map();
    manualClears = new Map();
    cache.writeManualDates(manualDates);
    cache.writeManualTimes(manualTimes);
    cache.writeManualClears(manualClears);

    const known = cache.readDates();
    let changed = false;
    const cards = state.cards.map((card) => {
        let next = card;
        if (clearedDates.has(card.appid)) {
            next = { ...next, ...cachedDateState(card, known.get(card.appid)) };
            // 同 clearManualDate：退回无日期的卡重新算作「取不到」
            if (next.completedAt == null && card.source !== 'external') dateUnavailable.add(card.appid);
            changed = true;
        }
        if (clearedTimes.has(card.appid)) {
            const minutes = apiPlaytime(card.appid);
            next = { ...next, playtimeMin: minutes, playtimeSource: minutes == null ? 'none' : 'api' };
            changed = true;
        }
        if (next.clearSource === 'manual') {
            next = { ...next, ...computedClear(next) };
            changed = true;
        }
        return next;
    });

    if (changed) {
        const datedCount = cards.filter((c) => c.completedAt != null).length;
        setState(
            {
                cards,
                summary: { ...state.summary, datedCount },
                sortKeys: availableSortKeys(cards),
                manualRevision: state.manualRevision + 1,
                dates: { ...state.dates, unavailable: new Set(dateUnavailable) },
            },
            null,
            'manual-entries-cleared',
        );
    }
    out.log(`已清除全部手动填写：${cleared.size} 款`);
    return cleared.size;
}

/* ── 库外游戏的扫描收录 ─────────────────────────────────────────────────── */

/** 一次扫描最多向服务端批量核对这么多款，避免把老账号的全部历史都翻一遍 */
const EXTRA_SCAN_LIMIT = 300;
/** 批量进度看起来全满 / 查不到时，最多再逐个深挖这么多款（时间预算会提前收工） */
const EXTRA_VERIFY_LIMIT = 40;
/** 深挖的时间预算：到点先收工，已经确认的照常入册 */
const EXTRA_VERIFY_BUDGET_MS = 90000;
/** 结果里最多列这么多款「未满」，避免弹窗被几十行刷屏 */
const EXTRA_REPORT_LIMIT = 12;

function setScanState(patch) {
    setState({ extraScan: { ...state.extraScan, ...patch } }, null, 'extra-scan');
}

/**
 * 收齐三份证据，判断一款库外游戏是否真的全成就。
 * 完整个人列表 → 官方成就表 → 服务端进度 / 个人解锁记录，逐级降级。
 */
async function inspectExtraGame(appid, isCurrent) {
    const personalResult = await data.requestAchievements(appid);
    if (!isCurrent()) return {};
    const personal = personalResult.ok ? completionEvidence(personalResult.data) : null;
    const global = await data.requestGlobalAchievements(appid);
    if (!isCurrent()) return {};
    const officialTotal = Array.isArray(global?.rgAchievements) && global.rgAchievements.length > 0
        ? global.rgAchievements.length
        : null;

    let service = null;
    let user = null;
    let evidence = verifyExtraCompletion({ personal, officialTotal });

    if (evidence.status !== 'complete') {
        service = await data.requestServiceProgress(appid);
        if (!isCurrent()) return {};
        evidence = verifyExtraCompletion({ personal, officialTotal, service });

        // 服务端看到的总数比官方 schema 少，可能只是残缺进度（3/45 报成 3/3）；
        // 这种时候不能据此拒绝，用完整个人列表再确认一次。
        const serviceTotal = Number(service?.total);
        const servicePartial = Number.isFinite(officialTotal)
            && (!Number.isFinite(serviceTotal) || serviceTotal < officialTotal);
        if (evidence.status !== 'complete' && (evidence.status === 'unavailable' || servicePartial)) {
            user = await data.requestUserAchievements(appid);
            if (user) {
                evidence = verifyExtraCompletion({
                    personal: { total: user.total, achieved: user.achieved },
                    officialTotal,
                    service,
                });
            }
        }
    }

    const completedAt = (personalResult.ok ? computeCompletedAt(personalResult.data) : null)
        ?? user?.completedAt
        ?? null;
    return { evidence, completedAt };
}

/** 复核通过后写入缓存；不负责刷新界面 */
async function persistExtraGame(appid, evidence, completedAt, isCurrent) {
    const owner = data.getAccountFingerprint();
    if (!owner) return null;
    const names = await data.resolveAppNames([appid]);
    if (!isCurrent()) return null;
    const name = names.get(appid) ?? null;

    const extras = cache.readExtras(owner);
    extras.set(appid, {
        total: evidence.total,
        unlocked: Number.isFinite(evidence.unlocked) ? evidence.unlocked : evidence.total,
        name,
        addedAt: Date.now(),
    });
    cache.writeExtras(owner, extras);

    if (completedAt != null) {
        const dates = cache.readDates();
        const known = dates.get(appid);
        if (!known || known.total !== evidence.total || known.completedAt == null) {
            dates.set(appid, known?.total === evidence.total ? { ...known, completedAt } : {
                completedAt,
                rare: null,
                common: null,
                unrated: evidence.total,
                total: evidence.total,
                fetchedAt: 0,
            });
            cache.writeDates(dates);
        }
    }

    const shelved = cache.readShelved() ?? new Set();
    shelved.add(appid);
    cache.writeShelved(shelved);
    return { appid, name, total: evidence.total, completedAt };
}

/** 撤销收录：连同这张卡的手动日期/时长和日期缓存一起清掉 */
export async function removeExtraGame(appid) {
    const owner = data.getAccountFingerprint();
    if (!owner) return false;
    const extras = cache.readExtras(owner);
    if (!extras.delete(appid)) return false;
    cache.writeExtras(owner, extras);

    if (manualDates.delete(appid)) cache.writeManualDates(manualDates);
    if (manualTimes.delete(appid)) cache.writeManualTimes(manualTimes);
    if (manualClears.delete(appid)) cache.writeManualClears(manualClears);

    const dates = cache.readDates();
    if (dates.delete(appid)) cache.writeDates(dates);
    const shelved = cache.readShelved();
    if (shelved && shelved.delete(appid)) cache.writeShelved(shelved);

    await load({ silent: true });
    out.log(`已移除库外收录：${appid}`);
    return true;
}

const noopScan = { running: false };

/**
 * 扫描「玩过、但已经不在库里」的游戏，把其中确认全成就的收进册子。
 * 已移出家庭库的游戏不会再出现在库列表里，但客户端通常还记着游玩时长。
 *
 * 老账号的游玩记录可能上百条，逐款深挖代价太大：先用一次批量接口筛掉
 * 明确没打完的，只把「进度看似全满」和「服务端没记录」的少数几款交给
 * 完整个人列表复核。宁可漏收录，也不把没打完的游戏收进来。
 */
export async function scanOutsideGames() {
    ensureAccountScope();
    if (state.extraScan.running) return state.extraScan;
    const isCurrent = accountGuard();
    setScanState({
        running: true,
        finished: false,
        done: 0,
        total: 0,
        added: [],
        rejected: [],
        rejectedTotal: 0,
        unavailable: [],
    });
    // 刷新 / 换账号会让 generation 失效；别把 running 留在 true 卡死下一次扫描
    const stale = () => noopScan;

    try {
        const played = await data.requestPlayedApps();
        if (!isCurrent()) return stale();
        if (!played) {
            setScanState({ running: false });
            out.log('扫描库外游戏：客户端没有提供游玩记录');
            return { ok: false, reason: 'unavailable', added: [] };
        }

        const owner = data.getAccountFingerprint();
        if (!owner) {
            setScanState({ running: false });
            return { ok: false, reason: 'no-account', added: [] };
        }

        const library = new Set(data.listLibraryApps().map((app) => app?.appid).filter(Number.isFinite));
        const extras = cache.readExtras(owner);
        const known = new Set(state.cards.map((card) => card.appid));
        const candidates = played
            .filter((row) => row.playtime > 0 && !library.has(row.appid) && !extras.has(row.appid) && !known.has(row.appid))
            .sort((a, b) => b.playtime - a.playtime || b.lastPlayed - a.lastPlayed)
            .slice(0, EXTRA_SCAN_LIMIT);

        if (candidates.length === 0) {
            setScanState({ running: false, finished: true });
            out.log('扫描库外游戏：没有需要核对的游戏');
            return { ok: true, scanned: 0, added: [], rejected: [], unavailable: [] };
        }

        const progress = await data.requestServiceProgressBatch(candidates.map((row) => row.appid));
        if (!isCurrent()) return stale();

        const completeLooking = [];
        const unknown = [];
        const rejected = [];
        for (const row of candidates) {
            const entry = progress.get(row.appid);
            const total = Number(entry?.total);
            const unlocked = Number(entry?.unlocked);
            if (Number.isFinite(total) && total > 0 && Number.isFinite(unlocked) && unlocked < total) {
                rejected.push({ appid: row.appid, name: null, unlocked, total });
                continue;
            }
            const looksComplete = entry
                && (entry.all_unlocked === true
                    || (Number.isFinite(total) && total > 0 && Number.isFinite(unlocked) && unlocked >= total));
            (looksComplete ? completeLooking : unknown).push(row);
        }

        const verifyQueue = [...completeLooking, ...unknown].slice(0, EXTRA_VERIFY_LIMIT);
        const reportable = rejected.slice(0, EXTRA_REPORT_LIMIT);
        const names = await data.resolveAppNames(
            [...new Set([...verifyQueue, ...reportable].map((row) => row.appid))],
        );
        if (!isCurrent()) return stale();
        const nameOf = (appid) => names.get(appid) ?? null;
        for (const item of reportable) item.name = nameOf(item.appid);

        const added = [];
        const unavailable = [];
        let rejectedTotal = rejected.length;
        let done = 0;
        setScanState({ total: verifyQueue.length, rejected: [...reportable], rejectedTotal });

        const startedAt = Date.now();
        for (const candidate of verifyQueue) {
            if (!isCurrent()) return stale();
            if (Date.now() - startedAt > EXTRA_VERIFY_BUDGET_MS) break;
            const { evidence, completedAt } = await inspectExtraGame(candidate.appid, isCurrent);
            if (!isCurrent()) return stale();
            if (evidence.status === 'complete') {
                const saved = await persistExtraGame(candidate.appid, evidence, completedAt, isCurrent);
                if (!isCurrent()) return stale();
                if (saved) added.push(saved);
            } else if (evidence.status === 'incomplete') {
                rejectedTotal += 1;
                if (rejected.length < EXTRA_REPORT_LIMIT) {
                    rejected.push({ appid: candidate.appid, name: nameOf(candidate.appid), ...evidence });
                }
            } else {
                unavailable.push({ appid: candidate.appid, name: nameOf(candidate.appid) });
            }
            done += 1;
            setScanState({
                done,
                added: [...added],
                rejected: [...rejected],
                rejectedTotal,
                unavailable: [...unavailable],
            });
        }

        if (added.length > 0) await load({ silent: true });
        if (!isCurrent()) return stale();
        setScanState({ running: false, finished: true });
        const skipped = verifyQueue.length - done;
        out.log(
            `扫描库外游戏：核对 ${candidates.length} 款，深入复核 ${done} 款，收录 ${added.length} 款`
            + `${rejectedTotal > 0 ? `，未满 ${rejectedTotal} 款` : ''}`
            + `${unavailable.length > 0 ? `，无法复核 ${unavailable.length} 款` : ''}`
            + `${skipped > 0 ? `，超时跳过 ${skipped} 款` : ''}`,
        );
        return { ok: true, scanned: candidates.length, verified: done, added, rejected, unavailable };
    } catch (err) {
        if (!isCurrent()) return stale();
        warn('扫描库外游戏失败', err);
        setScanState({ running: false });
        return { ok: false, reason: 'error', added: [] };
    }
}

/* ── 册子的主人 ─────────────────────────────────────────────────────────── */

let ownerLoaded = false;

/** 取当前账号的昵称/头像（拿不到就算了，卡面会只显示完成日期） */
export async function loadOwner() {
    if (ownerLoaded || state.owner) return;
    const isCurrent = accountGuard();
    ownerLoaded = true;
    try {
        const owner = await data.getOwner();
        if (!isCurrent()) return;
        if (owner?.accountId != null) {
            currentAccountId = owner.accountId;
            ensureAccountScope();
        }
        applyExternalAccounts();
        if (owner?.persona || owner?.avatar) {
            setState({ owner }, null, 'owner');
            out.log('当前账号', owner);
        } else {
            // 好友/个人资料数据可能还没就绪：下次打开卡包时再试
            ownerLoaded = false;
            out.log('暂时拿不到当前账号的昵称/头像，卡面只显示完成日期', owner);
        }
    } catch (err) {
        warn('读取当前账号信息失败', err);
    }
}

/* ── 派生视图：按完成时间倒序（最近完成的排在最前面） ───────────────────── */

export function selectVisibleCards() {
    return sortCards(state.cards, 'completed');
}

export function setDatesEnabled(enabled) {
    setState({ dates: { ...state.dates, enabled } });
}

/* ── 生命周期 ───────────────────────────────────────────────────────────── */

/**
 * 路由离开 / 页面卸载时调用。
 *
 * 刻意**不清空** state（同一会话里回到页面时能立刻出内容），
 * 但必须停掉后台的日期补全循环，并让所有在途结果作废 ——
 * 这是需求文档「不遗留持续运行的定时器」的落地。
 */
function invalidateWork() {
    generation.bump();
    if (!state.owner) ownerLoaded = false;
    if (state.extraScan.running) setScanState({ running: false, finished: false });
}

export function pause() {
    invalidateWork();
    stopCachedMetadata();
    stopDateBackfill();
    data.resetInFlight();
    cache.flushWrites();
    if (state.dates.running) {
        setState({ dates: { ...state.dates, running: false } }, null, 'paused');
    }
}

export function dispose() {
    resetStore();
    listeners.clear();
}

function resetStore() {
    artCursor = 0;
    cardIndices.clear();
    cache.flushWrites();
    resolvedNames.clear();
    manualDates = new Map();
    manualTimes = new Map();
    manualClears = new Map();
    previousReadings = new Map();
    hiddenAppids = new Set();
    hiddenLoaded = false;
    failures.clear();
    settled.clear();
    dateUnavailable.clear();
    currentAccountId = null;
    ownerLoaded = false;
    generation.bump();
    stopCachedMetadata();
    stopDateBackfill();
    data.resetInFlight();
    state = initialState();
}

/**
 * 一条可复制的数据概况，用来排查「Steam 显示的全成就数和卡包对不上」。
 * 口径与卡册一致：库内 = appStore 全部条目，全成就 = assemble() 出的卡数，
 * total=0 包含 total 缺失的条目，无缓存 = 库内完全没有进度条目的游戏。
 * mapCache 是本地缓存条数；服务端 = Player.GetAchievementsProgress 补到的条数。
 */
export function getDiagnostics() {
    const local = data.readProgress();
    const effective = data.readEffectiveProgress();
    const stats = data.getServiceProgressStats();
    const library = data.listLibraryApps().length;
    const batch = stats.requested > 0
        ? `（请求 ${stats.requested} 款 · 失败 ${stats.failed} 批${stats.skipped > 0 ? ` · 跳过 ${stats.skipped} 批` : ''}）`
        : '';
    const remote = `服务端 ${stats.count}${stats.unavailable ? '（不可用）' : ''} 条${batch}`;

    if (effective.status !== 'ready') {
        return `成就收藏册诊断：缓存未就绪 · 库内 ${library} 款 · mapCache ${local.entries.size} 条 · ${remote}`;
    }

    const assembled = assemble();
    let zeroTotal = 0;
    for (const entry of effective.entries.values()) {
        if (!Number.isFinite(entry?.total) || entry.total <= 0) zeroTotal += 1;
    }
    const rejected = completionReport.rejected;
    const rejectedIds = new Set(rejected.map((item) => item.appid));
    const shown = assembled.cards.filter((card) => !rejectedIds.has(card.appid)).length;
    const review = rejected.length > 0
        ? ` · 复核剔除 ${rejected.length}（${rejected.slice(0, 8).map((item) => item.appid).join(',')}${rejected.length > 8 ? '…' : ''}）`
        : '';
    const external = state.cards.filter((card) => card.source === 'external').length;
    const merged = external > 0 ? ` · 多账号 ${external}` : '';
    const hours = { unlock: 0, estimate: 0, replay: 0, manual: 0, none: 0, pending: 0 };
    for (const card of state.cards) if (card.clearSource in hours) hours[card.clearSource] += 1;
    const clear = ` · 全成就时长 记录 ${hours.unlock} 反推 ${hours.estimate} 回顾 ${hours.replay} 手动 ${hours.manual} 推不出 ${hours.none}${hours.pending > 0 ? ` 等更新 ${hours.pending}` : ''}`;
    const years = [...cache.readReplay()].map(([year, { months }]) => `${year}${months ? '✓' : '×'}`).join(' ');
    const replay = years ? ` · 年度回顾 ${years}` : '';
    // 卡面上还是问号的：没有失败记录的是还没轮到
    const lacking = new Map();
    for (const card of state.cards) {
        if (!(card.unrated > 0)) continue;
        const why = card.source === 'external' ? 'external' : failures.get(`rarity:${card.appid}`)?.reason ?? 'queued';
        lacking.set(why, (lacking.get(why) ?? 0) + 1);
    }
    const rates = lacking.size > 0 ? ` · 缺解锁率 ${[...lacking].map(([why, n]) => `${why} ${n}`).join(' ')}` : '';
    return `成就收藏册诊断：库内 ${library} 款 · mapCache ${local.entries.size} 条 · ${remote} · 全成就 ${shown}${review} · total=0 ${zeroTotal} · 无缓存 ${assembled.noCacheCount}${merged}${rates}${clear}${replay}`;
}

/** 供 selftest 用 */
export const __debug = { generation, assemble, initialState };
