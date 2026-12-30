/**
 * 成就收藏册 · 本地派生缓存
 *
 * 定位：**缓存，不是数据源**。
 *   唯一作用是让卡包打开时立刻有内容，随后用客户端数据静默校正。
 *   任何情况下都不允许用缓存去覆盖客户端状态（铁律 3）。
 *
 * 三份缓存：
 *   state    —— 规范化后的卡片数组，TTL 24 小时，只用于首屏
 *   dates    —— appid → 完成时间 / 稀有成就数。来自按需请求，代价高。
 *               完成时间是既成事实，不会过期：只要成就总数没变，它就一直有效
 *               （游戏加了新成就 → 总数变了 → 这一条作废，等重新全成就后再取）。
 *               稀有数带独立版本；旧统计失效时只清稀有数并保留完成日期，随后由 store 刷新。
 *               每条各自记录取回时间，稀有数（全球解锁率会慢慢漂移）由 store 每次少量轮换刷新，
 *               不会出现「到期那天整册几百个请求一起重来」。
 *               失败名单独存，区分长期缺失与短暂错误。
 *   shelved  —— 已经收进册子的 appid。和当前全成就列表一比，多出来的就是「新收录」，
 *               首次进入卡包时播放入册动画（见 book.js introduce）。
 *   sets     —— 用了成就集合的游戏，上次查到的本体 / DLC 成绩单（见 model.js summarizeSets）。
 *               按进度指纹作废：买了 DLC、打通一个集合、游戏加了集合，指纹都会变，下次打开就重查。
 *   upgraded —— 已经以蓝紫徽章（本体 + 所有 DLC 集合）给你看过的 appid。和当前判定一比，
 *               新变成蓝紫的、又早就在册子里的，就播徽章翻新动画（见 book.js upgrade）。
 *   order    —— 已停用。「顺序入册」以前另记的入册先后，现在两种装订都直接按完成时间排（见 view.js）；
 *               键名还留在旧键迁移清单里，老数据跟着账号走，不再读写。
 *   position —— 上次离开时翻到哪一页。记 appid（该页第一张卡）和页码，回来时优先按 appid
 *               锚定，卡片重排 / 每页数量改了也不会飘走。
 *   manual   —— 用户手动填的完成日期（appid → 秒级时间戳）。优先级高于成就接口：
 *               家庭共享移除、游戏已不在库里等取不到日期的卡，靠它进入时间排序和年份页。
 *               和日期缓存分开存，清除手动日期时还能退回接口取到的值。
 *   manual-time —— 用户手动填的游玩时长（appid → 分钟）。和手动日期一样只存在本地，
 *               用于 Steam 取不到时长的游戏；清除后同样退回接口值。
 *   clear-time —— 全成就时长（见 cleartime.js），本体和「本体 + DLC」各一条，和完成时间绑在一起。
 *               算出来就不再变，之后再玩也不影响；完成时间变了（加了新成就又重新打满）才重算。
 *   manual-clear —— 用户手动填的全成就时长，用于推不出来的游戏。和 manual-time 分开存：
 *               切回「总时长」时，卡面仍然显示 Steam 的总时长。
 *   replay —— Steam 年度回顾里每款游戏每个月的时长，按年存；往年的不会再变，取到一次就不再请求。
 *   info-seen —— 「补日期 / 时长」弹窗里已经看过的卡：不为它们一直在顶栏挂着按钮。
 *   unlock-playtime —— 后台在每次解锁成就时记下的 [解锁时间, 当时的时长]，算全成就时长用。
 */

import { CACHE_VERSION } from './selectors.js';
import { log, warn, tagged } from './utils.js';

const out = tagged('cache');

const NS = 'ac';
const KEY_STATE = `${NS}:v${CACHE_VERSION}:state`;
const KEY_DATES = `${NS}:v${CACHE_VERSION}:completed`;
const KEY_SHELVED = `${NS}:v${CACHE_VERSION}:shelved`;
const KEY_ORDER = `${NS}:v${CACHE_VERSION}:order`;
const KEY_POSITION = `${NS}:v${CACHE_VERSION}:position`;
const KEY_YEAR_SELECTIONS = `${NS}:v${CACHE_VERSION}:yearpages`;
const KEY_MANUAL = `${NS}:v${CACHE_VERSION}:manual`;
const KEY_MANUAL_TIME = `${NS}:v${CACHE_VERSION}:manual-time`;
const KEY_EXTRA = `${NS}:v${CACHE_VERSION}:extra`;
const KEY_FAILURES = `${NS}:v${CACHE_VERSION}:failures`;
const KEY_SETS = `${NS}:v${CACHE_VERSION}:sets`;
const KEY_REVIEW = `${NS}:v${CACHE_VERSION}:review-next`;
const KEY_UPGRADED = `${NS}:v${CACHE_VERSION}:upgraded`;
const KEY_HIDDEN = `${NS}:v${CACHE_VERSION}:hidden`;
const KEY_CLEAR = `${NS}:v${CACHE_VERSION}:clear-time`;
const KEY_MANUAL_CLEAR = `${NS}:v${CACHE_VERSION}:manual-clear`;
const KEY_UNLOCKS = `${NS}:v${CACHE_VERSION}:unlock-playtime`;
const KEY_REPLAY = `${NS}:v${CACHE_VERSION}:replay`;
const KEY_INFO_SEEN = `${NS}:v${CACHE_VERSION}:info-seen`;
const RARE_CACHE_VERSION = 4;
// 完成日期缓存换过两次格式：:dates 是在成就接口还没接通时写下的（失败名单不可信），
// :completion 整份共用一个 30 天期限。两者都直接弃用，见 readDates()。
const LEGACY_KEYS_DATES = [`${NS}:v${CACHE_VERSION}:dates`, `${NS}:v${CACHE_VERSION}:completion`];

/**
 * 按账号隔离的键（前缀 `ac:v1:<账号作用域>:`）。
 * 同一个客户端里切换账号时，完成日期 / 顺序 / 手动填写不能互相污染。
 * `ac:v1:extra` 内部已经按账号指纹分桶，保持全局；`ac:v1:share` 也不归这里管。
 */
const SCOPED_KEY_PREFIX = `${NS}:v${CACHE_VERSION}:`;
const SCOPED_LEGACY_KEYS = [
    KEY_STATE, KEY_DATES, KEY_SHELVED, KEY_ORDER, KEY_POSITION,
    KEY_YEAR_SELECTIONS, KEY_MANUAL, KEY_MANUAL_TIME, KEY_FAILURES,
];

/**
 * undefined = 还没确认账号（沿用旧的无前缀键，兼容未升级的调用）；
 * null = 确认了「认不出账号」，只用内存缓存，不落盘；
 * 字符串 = 账号作用域。
 */
let accountScope = null;
let scopeReady = false;

function resolveKey(key) {
    if (!scopeReady || !accountScope) return key;
    if (key === KEY_EXTRA) return key;
    if (!key.startsWith(SCOPED_KEY_PREFIX)) return key;
    return `${SCOPED_KEY_PREFIX}${accountScope}:${key.slice(SCOPED_KEY_PREFIX.length)}`;
}

/** 升级前写下的无前缀缓存只认领一次：复制到第一个登录的账号名下，再删掉旧键 */
function migrateLegacyKeys(scope) {
    const target = (key) => `${SCOPED_KEY_PREFIX}${scope}:${key.slice(SCOPED_KEY_PREFIX.length)}`;
    for (const legacy of SCOPED_LEGACY_KEYS) {
        try {
            const raw = getStore().getItem(legacy);
            if (raw == null) continue;
            const next = target(legacy);
            if (getStore().getItem(next) == null) getStore().setItem(next, raw);
            getStore().removeItem(legacy);
        } catch (err) {
            warn('迁移旧缓存失败（按没有缓存处理）', err);
        }
    }
}

/**
 * 由 store 在确认当前账号后调用（同步）。
 * 切换作用域前先把待写队列落盘，避免上一个账号的数据写到下一个账号名下。
 */
export function setAccountScope(scope) {
    const next = scope == null || scope === '' ? null : String(scope);
    if (scopeReady && accountScope === next) return;
    flushWrites();
    memoryStore = null;
    accountScope = next;
    scopeReady = true;
    if (next) migrateLegacyKeys(next);
}

const TTL_STATE_MS = 24 * 60 * 60 * 1000;
const COALESCE_MS = 1000;
const COALESCED_KEYS = new Set([KEY_STATE, KEY_DATES, KEY_FAILURES, KEY_SETS]);
let pendingWrites = new Map();
let writeTimer = null;

function storage() {
    try {
        // Steam 里 localStorage 一定可用；私有模式等异常情况走内存兜底
        if (typeof localStorage !== 'undefined') {
            const probeKey = `${NS}:probe`;
            localStorage.setItem(probeKey, '1');
            localStorage.removeItem(probeKey);
            return localStorage;
        }
    } catch (err) {
        warn('localStorage 不可用，改用内存缓存', err);
    }
    return memoryStorage();
}

function memoryStorage() {
    const map = new Map();
    return {
        // 必须实现 length / key()，否则 clearAll() 会静默失效
        get length() {
            return map.size;
        },
        key: (i) => [...map.keys()][i] ?? null,
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, v),
        removeItem: (k) => map.delete(k),
    };
}

let store = null;
let memoryStore = null;
function getStore() {
    // 认不出当前账号时宁可不落盘：写到内存里，至少本次会话可用，也不会串给下一个账号
    if (scopeReady && !accountScope) {
        if (!memoryStore) memoryStore = memoryStorage();
        return memoryStore;
    }
    if (!store) store = storage();
    return store;
}

function readJson(key) {
    const storageKey = resolveKey(key);
    try {
        let parsed;
        if (pendingWrites.has(key)) {
            parsed = { version: CACHE_VERSION, ...pendingWrites.get(key)() };
        } else {
            const raw = getStore().getItem(storageKey);
            if (!raw) return null;
            parsed = JSON.parse(raw);
        }
        if (!parsed || typeof parsed !== 'object') return null;
        if (parsed.version !== CACHE_VERSION) {
            out.log(`缓存版本不匹配（${parsed.version} → ${CACHE_VERSION}），丢弃`);
            getStore().removeItem(storageKey);
            return null;
        }
        return parsed;
    } catch (err) {
        warn('读取缓存失败，按没有缓存处理', err);
        try {
            getStore().removeItem(storageKey);
        } catch {}
        return null;
    }
}

function writeJsonNow(key, payload) {
    try {
        getStore().setItem(resolveKey(key), JSON.stringify({ version: CACHE_VERSION, ...payload }));
    } catch (err) {
        // 配额满了不能影响功能，静默降级
        warn('写入缓存失败（不影响功能）', err);
    }
}

/** 只保存下一个待查的游戏，重启后继续轮转，不把上次的判断当作永久结论。 */
export function readReviewCursor() {
    const id = readJson(KEY_REVIEW)?.appid;
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function writeReviewCursor(appid) {
    writeJsonNow(KEY_REVIEW, { appid });
}

function scheduleWrite(key, payloadFactory) {
    pendingWrites.set(key, payloadFactory);
    if (writeTimer == null) writeTimer = setTimeout(flushWrites, COALESCE_MS);
}

/** Persist latest coalesced snapshots; safe to call at lifecycle boundaries. */
export function flushWrites() {
    if (writeTimer != null) clearTimeout(writeTimer);
    writeTimer = null;
    const batch = [...pendingWrites];
    pendingWrites.clear();
    for (const [key, factory] of batch) {
        try { writeJsonNow(key, factory()); }
        catch (err) { warn('写入缓存失败（不影响功能）', err); }
    }
}

function writeJson(key, payload) {
    if (COALESCED_KEYS.has(key)) {
        // Keep transformations and JSON serialization off the hot update path.
        const factory = typeof payload === 'function' ? payload : () => payload;
        scheduleWrite(key, factory);
        return;
    }
    writeJsonNow(key, payload);
}

/* ── 卡片快照 ───────────────────────────────────────────────────────────── */

export function readState() {
    const parsed = readJson(KEY_STATE);
    if (!parsed) return null;

    const cards = (Array.isArray(parsed.cards) ? parsed.cards : [])
        .filter((card) => card && card.source !== 'external') // 外部账号的卡只从快照来，不进本地快照
        .map((card) =>
            parsed.rareVersion === RARE_CACHE_VERSION ? card : {
                ...card, rare: null, common: null, unrated: card.total ?? null,
            },
        );

    const age = Date.now() - (parsed.savedAt ?? 0);
    if (age > TTL_STATE_MS) {
        out.log('卡片缓存已过期（仅影响首屏速度）');
        return { cards, savedAt: parsed.savedAt ?? 0, stale: true };
    }

    return { cards, savedAt: parsed.savedAt ?? 0, stale: false };
}

export function writeState(cards) {
    writeJson(KEY_STATE, () => ({
        rareVersion: RARE_CACHE_VERSION,
        savedAt: Date.now(),
        cards: cards.filter((card) => card?.source !== 'external'),
    }));
}

/* ── 完成日期（以及同一次请求里顺带算出的稀有成就数） ──────────────────── */

/**
 * @typedef {{completedAt:number, rare:number|null, common:number|null, unrated:number|null, total:number, fetchedAt:number}} DateEntry
 * @returns {Map<number, DateEntry>}
 */
export function readDates() {
    for (const key of LEGACY_KEYS_DATES) {
        try {
            getStore().removeItem(key);
        } catch {
            // 删不掉也不影响
        }
    }

    const dates = new Map();
    const parsed = readJson(KEY_DATES);
    const rareIsCurrent = parsed?.rareVersion === RARE_CACHE_VERSION;
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [appid, completedAt, rare, total, fetchedAt, common, unrated] = Array.isArray(row) ? row : [];
        if (!Number.isFinite(appid) || (completedAt !== null && !Number.isFinite(completedAt)) || !Number.isFinite(total)) continue;
        dates.set(appid, {
            completedAt,
            rare: rareIsCurrent && Number.isFinite(rare) ? rare : null,
            common: rareIsCurrent && Number.isFinite(common) ? common : null,
            unrated: rareIsCurrent && Number.isFinite(unrated) ? unrated : null,
            total,
            fetchedAt: rareIsCurrent && Number.isFinite(fetchedAt) ? fetchedAt : 0,
        });
    }
    return dates;
}

/** @param {Map<number, DateEntry>} dates */
export function writeDates(dates) {
    writeJson(KEY_DATES, () => ({
        rareVersion: RARE_CACHE_VERSION,
        entries: [...dates].map(([appid, d]) => [appid, d.completedAt, d.rare, d.total, d.fetchedAt, d.common, d.unrated]),
    }));
}

/** 解锁率的失败记录到期后再留这么久：排队时靠它把刚失败过的放到后面（见 store.js 的 rarityQueue） */
const RARITY_MEMORY_MS = 30 * 24 * 60 * 60 * 1000;

/* Separate negative cache: never let a failed request overwrite successful data. */
export function readFailures() {
    const result = new Map();
    const parsed = readJson(KEY_FAILURES);
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [key, failure] = Array.isArray(row) ? row : [];
        if (typeof key !== 'string' || !/^(date|rarity|art):\d+$/.test(key)
            || !Number.isFinite(failure?.total) || !Number.isFinite(failure?.retryAt)
            || failure.retryAt + (key.startsWith('rarity:') ? RARITY_MEMORY_MS : 0) <= Date.now()
            || typeof failure.reason !== 'string') continue;
        result.set(key, failure);
    }
    return result;
}

export function writeFailures(failures) {
    writeJson(KEY_FAILURES, () => ({ entries: [...failures] }));
}

/* ── 已收进册子的游戏 ───────────────────────────────────────────────────── */

/** @returns {Set<number> | null}  null = 从来没记录过（第一次打开卡包） */
export function readShelved() {
    const parsed = readJson(KEY_SHELVED);
    if (!Array.isArray(parsed?.appids)) return null;
    return new Set(parsed.appids.filter(Number.isFinite));
}

export function writeShelved(appids) {
    writeJson(KEY_SHELVED, { appids: [...appids] });
}

/* ── 成就集合的成绩单 ───────────────────────────────────────────────────── */

/**
 * @typedef {{sig:string, checkedAt:number, sets:object}} SetsEntry  sets 是 summarizeSets 的结果去掉 groups 明细
 * @returns {Map<number, SetsEntry>}
 */
export function readSets() {
    const result = new Map();
    const parsed = readJson(KEY_SETS);
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [appid, entry] = Array.isArray(row) ? row : [];
        if (!Number.isFinite(appid) || typeof entry?.sig !== 'string' || !Number.isFinite(entry?.checkedAt)) continue;
        const sets = entry.sets;
        if (!sets || typeof sets.allSets !== 'boolean' || !sets.base || !sets.all) continue;
        result.set(appid, entry);
    }
    return result;
}

/** @param {Map<number, SetsEntry>} sets */
export function writeSets(sets, { immediate = false } = {}) {
    // Cross-window listeners read localStorage directly and cannot see pendingWrites.
    if (immediate) {
        pendingWrites.delete(KEY_SETS);
        writeJsonNow(KEY_SETS, { entries: [...sets] });
        return;
    }
    writeJson(KEY_SETS, () => ({ entries: [...sets] }));
}

/* ── 已经看过的蓝紫徽章 ─────────────────────────────────────────────────── */

/** @returns {Set<number> | null}  null = 从来没记录过（升级到这一版后第一次打开） */
export function readUpgraded() {
    const parsed = readJson(KEY_UPGRADED);
    if (!Array.isArray(parsed?.appids)) return null;
    return new Set(parsed.appids.filter(Number.isFinite));
}

export function writeUpgraded(appids) {
    writeJson(KEY_UPGRADED, { appids: [...appids] });
}

/* ── 用户隐藏的卡片 ─────────────────────────────────────────────────────── */

/** @returns {Set<number>} 被用户从收藏册里隐藏的游戏 appid（按账号隔离） */
export function readHidden() {
    const parsed = readJson(KEY_HIDDEN);
    if (!Array.isArray(parsed?.appids)) return new Set();
    return new Set(
        parsed.appids
            .map(Number)
            .filter((id) => Number.isInteger(id) && id > 0),
    );
}

/** @param {Iterable<number>} appids */
export function writeHidden(appids) {
    const list = [...new Set([...(appids ?? [])].map(Number).filter((id) => Number.isInteger(id) && id > 0))].sort(
        (a, b) => a - b,
    );
    writeJson(KEY_HIDDEN, { appids: list });
}

/* ── 上次翻到的位置 ─────────────────────────────────────────────────────── */

/** @returns {{page:number, appid:number|null} | null} */
export function readPosition() {
    const parsed = readJson(KEY_POSITION);
    if (!parsed) return null;
    return {
        page: Number.isFinite(parsed.page) ? Math.max(0, Math.trunc(parsed.page)) : 0,
        appid: Number.isFinite(parsed.appid) ? parsed.appid : null,
    };
}

/** @param {{page:number, appid:number|null}} position */
export function writePosition(position) {
    if (!Number.isFinite(position?.page)) return;
    writeJson(KEY_POSITION, {
        page: Math.max(0, Math.trunc(position.page)),
        appid: Number.isFinite(position.appid) ? position.appid : null,
    });
}

/* ── 年份特殊页的选择 ───────────────────────────────────────────────────── */

/**
 * 每年三个徽章槽 + 三个横幅槽。
 * 徽章项为 { appid, level }（level 为 1–5、'foil' 或 'cover'），横幅项为 appid；
 * 空槽用 null 占位。读不出来的数据一律丢掉，不让坏缓存弄坏整页。
 *
 * @returns {Record<string, {badges: Array, banners: Array}>}
 */
export function readYearSelections() {
    const parsed = readJson(KEY_YEAR_SELECTIONS);
    const result = {};
    if (!parsed || typeof parsed.years !== 'object' || !parsed.years) return result;
    for (const [year, raw] of Object.entries(parsed.years)) {
        if (!raw || typeof raw !== 'object') continue;
        const badges = (Array.isArray(raw.badges) ? raw.badges : []).slice(0, 3).map((item) => {
            if (item?.appid == null || item.appid === '') return null;
            const appid = Number(item.appid);
            if (!Number.isFinite(appid)) return null;
            const level = item.level === 'foil' || item.level === 'cover' ? item.level : Number(item.level);
            if (level !== 'foil' && level !== 'cover' && !(Number.isFinite(level) && level >= 1 && level <= 5)) return null;
            return { appid, level };
        });
        const banners = (Array.isArray(raw.banners) ? raw.banners : []).slice(0, 3).map((appid) => {
            if (appid == null || appid === '') return null;
            const id = Number(appid);
            return Number.isFinite(id) ? id : null;
        });
        while (badges.length < 3) badges.push(null);
        while (banners.length < 3) banners.push(null);
        result[year] = { badges, banners };
    }
    return result;
}

/** @param {Record<string, {badges: Array, banners: Array}>} selections */
export function writeYearSelections(selections) {
    const years = {};
    for (const [year, raw] of Object.entries(selections ?? {})) {
        if (!raw || typeof raw !== 'object') continue;
        const badges = (Array.isArray(raw.badges) ? raw.badges : []).slice(0, 3);
        const banners = (Array.isArray(raw.banners) ? raw.banners : []).slice(0, 3);
        if (badges.every((item) => !item) && banners.every((item) => !item)) continue;
        years[year] = { badges, banners };
    }
    writeJson(KEY_YEAR_SELECTIONS, { years });
}

/* ── 手动补的完成日期 ───────────────────────────────────────────────────── */

/** @returns {Map<number, number>} appid → 秒级时间戳 */
export function readManualDates() {
    const manual = new Map();
    const parsed = readJson(KEY_MANUAL);
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [appid, completedAt] = Array.isArray(row) ? row : [];
        if (!Number.isFinite(appid) || !Number.isFinite(completedAt) || completedAt <= 0) continue;
        manual.set(appid, completedAt);
    }
    return manual;
}

/** @param {Map<number, number>} manual */
export function writeManualDates(manual) {
    writeJson(KEY_MANUAL, { entries: [...manual].filter(([appid, at]) => Number.isFinite(appid) && Number.isFinite(at)) });
}

/* ── 手动补的游玩时长 ───────────────────────────────────────────────────── */

/** @returns {Map<number, number>} appid → 分钟 */
export function readManualTimes() {
    const manual = new Map();
    const parsed = readJson(KEY_MANUAL_TIME);
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [appid, minutes] = Array.isArray(row) ? row : [];
        if (!Number.isFinite(appid) || !Number.isFinite(minutes) || minutes <= 0) continue;
        manual.set(appid, Math.round(minutes));
    }
    return manual;
}

/** @param {Map<number, number>} manual */
export function writeManualTimes(manual) {
    writeJson(KEY_MANUAL_TIME, {
        entries: [...manual].filter(([appid, minutes]) => Number.isFinite(appid) && Number.isFinite(minutes) && minutes > 0),
    });
}

/* ── 全成就时长 ─────────────────────────────────────────────────────────── */

/**
 * @typedef {{at:number, minutes:number, source:'unlock'|'estimate'}} ClearEntry  at 是对应的完成时间
 * @returns {Map<number, {base?:ClearEntry, all?:ClearEntry}>}
 */
export function readClearTimes() {
    const records = new Map();
    const parsed = readJson(KEY_CLEAR);
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [appid, scope, at, minutes, source] = Array.isArray(row) ? row : [];
        if (!Number.isFinite(appid) || !Number.isFinite(at) || !Number.isFinite(minutes) || minutes <= 0) continue;
        if (scope !== 'base' && scope !== 'all') continue;
        // none：推不出来，这个数是已知的上限
        const entry = source === 'none' ? { at, max: minutes } : { at, minutes, source: ['unlock', 'replay'].includes(source) ? source : 'estimate' };
        records.set(appid, { ...records.get(appid), [scope]: entry });
    }
    return records;
}

export function writeClearTimes(records) {
    const entries = [];
    for (const [appid, record] of records) {
        for (const scope of ['base', 'all']) {
            const entry = record?.[scope];
            if (entry) entries.push([appid, scope, entry.at, entry.minutes ?? entry.max, entry.source ?? 'none']);
        }
    }
    writeJson(KEY_CLEAR, { entries });
}

/** @returns {Map<number, {minutes:number, at:number|null}>} at 是填写时的完成时间 */
export function readManualClears() {
    const manual = new Map();
    const parsed = readJson(KEY_MANUAL_CLEAR);
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [appid, minutes, at] = Array.isArray(row) ? row : [];
        if (!Number.isFinite(appid) || !Number.isFinite(minutes) || minutes <= 0) continue;
        manual.set(appid, { minutes: Math.round(minutes), at: Number.isFinite(at) ? at : null });
    }
    return manual;
}

export function writeManualClears(manual) {
    writeJson(KEY_MANUAL_CLEAR, { entries: [...manual].map(([appid, entry]) => [appid, entry.minutes, entry.at]) });
}

/** @returns {Map<number, {months:Array<{at:number, games:Array<[number, number]>}>|null, triedAt:number}>} 年份 → 数据；months 为 null 是上次没取到 */
export function readReplay() {
    const years = new Map();
    const parsed = readJson(KEY_REPLAY);
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [year, triedAt, months] = Array.isArray(row) ? row : [];
        if (!Number.isInteger(year)) continue;
        const valid = Array.isArray(months) ? months.filter((month) => Array.isArray(month?.[1])).map(([at, games]) => ({ at, games })) : [];
        years.set(year, { triedAt: Number(triedAt) || 0, months: valid.length > 0 ? valid : null });
    }
    return years;
}

export function writeReplay(years) {
    writeJson(KEY_REPLAY, { entries: [...years].map(([year, { triedAt, months }]) => [year, triedAt, months?.map(({ at, games }) => [at, games]) ?? null]) });
}

/** @returns {Set<number>} */
export function readInfoSeen() {
    const parsed = readJson(KEY_INFO_SEEN);
    return new Set((Array.isArray(parsed?.appids) ? parsed.appids : []).filter(Number.isFinite));
}

export function writeInfoSeen(appids) {
    writeJson(KEY_INFO_SEEN, { appids: [...appids] });
}

/** 只留最近解锁过成就的这么多款，每款最近这么多条：下次打开册子就会用掉，不需要长期保存 */
const UNLOCK_APPS = 60;
const UNLOCK_PER_APP = 30;
/** 一口气跳出好几个成就只记一条 */
const UNLOCK_MERGE_S = 30;

/** @returns {Map<number, Array<[number, number]>>} appid → [解锁时间（秒）, 当时的时长（分钟）] */
export function readUnlockSamples() {
    const samples = new Map();
    const parsed = readJson(KEY_UNLOCKS);
    for (const row of Array.isArray(parsed?.entries) ? parsed.entries : []) {
        const [appid, list] = Array.isArray(row) ? row : [];
        if (!Number.isFinite(appid) || !Array.isArray(list)) continue;
        const valid = list.filter((item) => Array.isArray(item) && Number.isFinite(item[0]) && Number.isFinite(item[1]));
        if (valid.length > 0) samples.set(appid, valid);
    }
    return samples;
}

export function addUnlockSample(appid, at, minutes) {
    const samples = readUnlockSamples();
    const list = samples.get(appid) ?? [];
    if (list.length > 0 && Math.abs(at - list.at(-1)[0]) <= UNLOCK_MERGE_S) list.pop();
    list.push([Math.round(at), Math.round(minutes * 10) / 10]);
    // 重新插到末尾：Map 的顺序就是「最近解锁过」的顺序
    samples.delete(appid);
    samples.set(appid, list.slice(-UNLOCK_PER_APP));
    writeJson(KEY_UNLOCKS, { entries: [...samples].slice(-UNLOCK_APPS) });
}

/* ── 手动收录的库外游戏 ─────────────────────────────────────────────────── */

/**
 * 已不在库里的游戏（家庭共享移除等）Steam 不再给进度，靠用户手动收录。
 * 按账号指纹隔离：同一台机器切号时不能把小号的手动收录带到大号。
 *
 * @param {string|null} owner
 * @returns {Map<number, {total:number, unlocked:number, name:string|null, addedAt:number}>}
 */
export function readExtras(owner) {
    const extras = new Map();
    if (!owner) return extras;
    const parsed = readJson(KEY_EXTRA);
    const rows = parsed?.owners?.[owner];
    for (const row of Array.isArray(rows) ? rows : []) {
        const [appid, total, unlocked, name, addedAt] = Array.isArray(row) ? row : [];
        if (!Number.isFinite(appid) || appid <= 0) continue;
        if (!Number.isFinite(total) || total <= 0) continue;
        extras.set(appid, {
            total,
            unlocked: Number.isFinite(unlocked) ? unlocked : total,
            name: typeof name === 'string' && name.trim() ? name.trim() : null,
            addedAt: Number.isFinite(addedAt) ? addedAt : 0,
        });
    }
    return extras;
}

/** @param {Map<number, {total:number, unlocked:number, name:string|null, addedAt:number}>} extras */
export function writeExtras(owner, extras) {
    if (!owner) return;
    const parsed = readJson(KEY_EXTRA);
    const owners = { ...(parsed?.owners && typeof parsed.owners === 'object' ? parsed.owners : {}) };
    owners[owner] = [...extras].map(([appid, extra]) => [
        appid, extra.total, extra.unlocked, extra.name ?? null, extra.addedAt ?? 0,
    ]);
    writeJson(KEY_EXTRA, { owners });
}

/* ── 清理 ───────────────────────────────────────────────────────────────── */

/** 回滚用：删掉本项目写下的全部 localStorage 键，无任何副作用 */
export function clearAll() {
    try {
        if (writeTimer != null) clearTimeout(writeTimer);
        writeTimer = null;
        pendingWrites.clear();
        const s = getStore();
        const doomed = [];
        for (let i = 0; i < s.length; i += 1) {
            const key = s.key(i);
            if (key && key.startsWith(`${NS}:`)) doomed.push(key);
        }
        doomed.forEach((key) => s.removeItem(key));
        out.log(`已清理 ${doomed.length} 个缓存键`);
        return doomed.length;
    } catch (err) {
        warn('清理缓存失败', err);
        return 0;
    }
}

try { globalThis.addEventListener?.('pagehide', flushWrites); } catch { /* Steam WebView lifecycle is optional */ }

/** 测试与排查用：getter 跟随当前账号作用域，直接拿到真正落盘的键名 */
export const CACHE_KEYS = {
    get KEY_STATE() { return resolveKey(KEY_STATE); },
    get KEY_DATES() { return resolveKey(KEY_DATES); },
    get KEY_SHELVED() { return resolveKey(KEY_SHELVED); },
    get KEY_ORDER() { return resolveKey(KEY_ORDER); },
    get KEY_POSITION() { return resolveKey(KEY_POSITION); },
    get KEY_YEAR_SELECTIONS() { return resolveKey(KEY_YEAR_SELECTIONS); },
    get KEY_MANUAL() { return resolveKey(KEY_MANUAL); },
    get KEY_MANUAL_TIME() { return resolveKey(KEY_MANUAL_TIME); },
    get KEY_EXTRA() { return KEY_EXTRA; },
    get KEY_FAILURES() { return resolveKey(KEY_FAILURES); },
    get KEY_SETS() { return resolveKey(KEY_SETS); },
    get KEY_UPGRADED() { return resolveKey(KEY_UPGRADED); },
};
