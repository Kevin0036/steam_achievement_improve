/**
 * 全成就时长：打满最后一个成就那一刻，这款游戏一共玩了多久。
 *
 * Steam 只给现在的总时长、最后一次游玩的时间和每个成就的解锁时间，没有「某一天时总时长是多少」。
 * 所以按可信程度依次取：
 *   1. unlock   —— 后台在解锁那一刻记下的时长（plugin/src/clearwatch.js），没有误差；
 *   2. estimate —— 总时长 −（最后游玩 − 完成时间）。前提是打满之后没再开过这款游戏，
 *                  而「最后游玩 − 完成时间」同时就是误差的上限，超过容许范围就不采用；
 *   3. replay   —— 全成就后又玩过的，用 Steam 年度回顾里每个月的时长（yearreplay.js）扣掉后来那几个月；
 *   4. 都不行就是推不出来，只知道不会超过多少（max），卡面写成「≤」。
 *
 * 这里全是纯函数，不碰存储和界面。时间戳一律是秒，时长一律是分钟。
 */

/** 解锁记录和完成时间对得上的最大差距：两边的时钟可能差几秒到几分钟 */
const SAMPLE_WINDOW_S = 10 * 60;
/** 打满后这么快就退出的，看作同一次游玩 */
const TINY_GAP_MIN = 10;
const SHORT_GAP_MIN = 60;
/** 游玩读数还停在打满之前：过了这么久仍没更新，说明那就是最终值（例如离线补传的成就） */
const SETTLED_AFTER_S = 24 * 60 * 60;

const positive = (value) => Number.isFinite(value) && value > 0;

/** 误差上限 gap 相对总时长 total 是否小到可以采用 */
function closeEnough(gap, total) {
    if (gap >= total) return false;
    return gap <= TINY_GAP_MIN || gap <= Math.min(SHORT_GAP_MIN, total * 0.25) || gap <= total * 0.1;
}

/**
 * 用一次读数（总时长 + 最后游玩时间）反推。
 * @returns {{minutes:number, gap:number}|null} gap 是误差上限（分钟）
 */
export function estimateClear({ playtime, lastPlayed } = {}, completedAt) {
    if (!positive(playtime) || !positive(lastPlayed) || !positive(completedAt)) return null;
    const gap = (lastPlayed - completedAt) / 60;
    if (gap < 0 || !closeEnough(gap, playtime)) return null;
    return { minutes: Math.max(1, Math.round(playtime - gap)), gap: Math.round(gap) };
}

/** 每年回顾只统计到 12 月 14 日（GMT） */
const replayEnd = (year) => Date.UTC(year, 11, 15) / 1000;
/** 月初按哪个时区算没有说明，离月界这么近的时间两边都算 */
const MONTH_EDGE_S = 14 * 60 * 60;

/**
 * 用年度回顾里每个月的时长，框出全成就时长的上限和误差：
 *   上限 = 总时长 − 打满那个月之后各月的时长；
 *   误差 = 打满当月里可能是之后才玩的 + 回顾没覆盖到的（12 月下半、离线、2022 年以前）。
 *
 * @param {object} input
 * @param {number} input.appid
 * @param {Map<number, Array<{at:number, games:Array<[number, number]>}>>} input.replay 年份 → 每月
 * @returns {{max:number, gap:number}|null} 都是分钟；没有可用数据时是 null
 */
export function boundByReplay({ appid, playtime, lastPlayed, completedAt, replay }) {
    if (!positive(playtime) || !positive(lastPlayed) || !positive(completedAt) || !(replay?.size > 0)) return null;
    let covered = 0;
    let later = 0;
    let around = 0;
    for (const months of replay.values()) {
        for (const { at, games } of months) {
            const minutes = (games.find(([id]) => id === appid)?.[1] ?? 0) / 60;
            if (minutes === 0) continue;
            covered += minutes;
            // 往后挪半天再取年月：月初无论按哪个时区都落在同一个月
            const date = new Date((at + MONTH_EDGE_S) * 1000);
            const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
            const end = date.getUTCMonth() === 11 ? replayEnd(date.getUTCFullYear()) : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000;
            if (start > completedAt + MONTH_EDGE_S) later += minutes;
            else if (end > completedAt - MONTH_EDGE_S) around += minutes;
        }
    }
    if (covered === 0 || later >= playtime) return null;

    // 打满到最后一次游玩之间，有没有回顾没覆盖到的日子
    let blind = false;
    const from = new Date(completedAt * 1000).getUTCFullYear();
    const to = new Date(lastPlayed * 1000).getUTCFullYear();
    for (let year = from; year <= to && !blind; year += 1) {
        const yearStart = Date.UTC(year, 0, 1) / 1000;
        blind = !replay.has(year) && lastPlayed > yearStart
            || lastPlayed > replayEnd(year) && completedAt < Date.UTC(year + 1, 0, 1) / 1000;
    }
    const sameMonth = Math.min(around, Math.max(0, lastPlayed - completedAt) / 60);
    return { max: playtime - later, gap: sameMonth + (blind ? Math.max(0, playtime - covered) : 0) };
}

/** 解锁那一刻记下的时长里，和完成时间对得上的那一条 */
export function clearFromSamples(samples, completedAt) {
    if (!positive(completedAt)) return null;
    let best = null;
    for (const [at, minutes] of samples ?? []) {
        const off = Math.abs(at - completedAt);
        if (!positive(minutes) || off > SAMPLE_WINDOW_S || (best && off >= best.off)) continue;
        best = { off, minutes: minutes + (completedAt - at) / 60 };
    }
    return best && best.minutes > 0 ? best.minutes : null;
}

/**
 * @param {object} input
 * @param {number|null} input.completedAt  完成时间（只认接口给的；手动日期只精确到天，不能拿来算）
 * @param {Array<[number, number]>} [input.samples]  [解锁时间, 当时的时长]
 * @param {{playtime:number|null, lastPlayed:number|null}|null} input.live      现在的读数
 * @param {{playtime:number|null, lastPlayed:number|null}|null} [input.previous] 上次看册子时的读数
 * @param {{max:number, gap:number}|null} [input.bound] 年度回顾框出的范围（boundByReplay）
 * @param {number} [input.now]
 * @returns {{minutes:number, source:'unlock'|'estimate'|'replay'} | {minutes:null, source:'none'|'pending', max?:number}}
 *          max 是推不出来时的上限
 */
export function resolveClear({ completedAt, samples = [], live, previous = null, bound = null, now = Date.now() / 1000 }) {
    if (!positive(completedAt)) return { minutes: null, source: 'none' };

    const played = positive(live?.playtime) && positive(live?.lastPlayed);
    const caughtUp = played && live.lastPlayed >= completedAt;

    const sampled = clearFromSamples(samples, completedAt);
    if (sampled != null) {
        // 真值一定落在「总时长 − 差值」和「总时长」之间，借它修掉起步读数没来得及更新的情况
        const low = caughtUp ? live.playtime - (live.lastPlayed - completedAt) / 60 : 0;
        const high = caughtUp ? live.playtime : Infinity;
        return { minutes: Math.max(1, Math.round(Math.min(high, Math.max(low, sampled)))), source: 'unlock' };
    }

    // 上次的读数离打满更近，后来又玩过也不影响它
    const estimates = [previous, live].map((reading) => estimateClear(reading ?? undefined, completedAt)).filter(Boolean);
    if (estimates.length > 0) {
        const best = estimates.reduce((a, b) => (b.gap < a.gap ? b : a));
        return { minutes: best.minutes, source: 'estimate' };
    }

    if (played && !caughtUp) {
        return now - completedAt > SETTLED_AFTER_S
            ? { minutes: Math.round(live.playtime), source: 'estimate' }
            : { minutes: null, source: 'pending' };
    }
    if (!played) return { minutes: null, source: 'none' };
    // 上次看册子时的总时长如果已经是打满之后的，也是一个上限
    const before = previous?.lastPlayed >= completedAt && positive(previous.playtime) ? previous.playtime : Infinity;
    const max = Math.max(1, Math.round(Math.min(bound?.max ?? Infinity, live.playtime, before)));
    return bound && closeEnough(bound.gap, bound.max) ? { minutes: max, source: 'replay' } : { minutes: null, source: 'none', max };
}

/** 两个完成时间是不是同一次打满 */
export const sameCompletion = (a, b) => positive(a) && positive(b) && Math.abs(a - b) <= 1;

/* ── 卡面显示 ───────────────────────────────────────────────────────────── */

const shownCache = new WeakMap();

/**
 * 「卡面时长」选了全成就时长时，把卡片换成要显示的样子：playtimeMin 换成全成就时长。
 * 推不出来的换成已知的上限（没有更准的就是总时长）并标成 upper（卡面上写作「≤」）。下游只认 playtimeMin，不用各自判断。
 */
export function withClearTime(card) {
    if (!card || card.source === 'external') return card;
    const cached = shownCache.get(card);
    if (cached) return cached;
    let next = card;
    if (positive(card.clearMin)) next = { ...card, playtimeMin: card.clearMin, hoursKind: 'clear' };
    // Steam 没给时长、用户自己填的，本来就是完成时长
    else if (card.clearSource === 'none' && positive(card.playtimeMin) && card.playtimeSource !== 'manual') {
        next = { ...card, playtimeMin: Math.min(card.clearMax ?? Infinity, card.playtimeMin), hoursKind: 'upper' };
    }
    shownCache.set(card, next);
    return next;
}

/** 这张卡的全成就时长要不要请用户补 */
export function needsClearTime(card) {
    return card?.source !== 'external' && card?.clearSource === 'none' && positive(card.playtimeMin) && card.playtimeSource !== 'manual';
}

/** 徽章翻新：翻新前那张卡上的时长也换成「本体打满时」的时长；不知道就和翻新后一样，不涨 */
export function changesWithClearTime(changes) {
    return changes.map((change) => ({ ...change, from: { ...change.from, playtimeMin: change.from?.clearMin ?? undefined } }));
}
