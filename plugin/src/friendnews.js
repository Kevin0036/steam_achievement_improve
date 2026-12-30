/**
 * 好友新卡快报：这一周里，哪些好友把哪款游戏打满了。
 *
 * 做法：取近 7 天好友解锁成就的动态，得到「谁在哪款游戏里解锁过」；再查这些人在这些游戏里
 * 是不是已经全部解锁。最后一个成就是这周解锁的、又已经全部解锁，就是这周打满的。
 * 动态里的时间会比真正解锁早（见过早两天的），只用来找人；打满的日期看 TA 本人的成就记录。
 * 查过没打满的，TA 在那款游戏里又有新解锁、或者过了一天，再查一次。
 *
 * 信每周最多一封，一次把最近 7 天的说完；平时想看，面板里随时能翻。
 */

const DAY = 86400;
export const NEWS_DAYS = 7;
/** 动态多往前翻几天：时间标得早的，不至于漏掉 */
const FEED_DAYS = NEWS_DAYS + 3;
const PAGE = 100;
const MAX_PAGES = 8;
/** 一轮最多查这么多组「好友 × 游戏」（同一位好友的合成一次请求）。还有剩的，过半小时接着查 */
const MAX_PAIRS = 240;
const REFRESH_MS = 6 * 3600000;
const RETRY_MS = 30 * 60000;
/** 没打满的隔这么久再看一眼（秒）：后来打满了，动态不一定会更新 */
const RECHECK = 20 * 3600;
const PAUSE_MS = 250;
const KEY = 'ac:plugin:friend-news:v1:';

/** 本地时区的第几天：按日子算一周，不会因为上次拆得晚就一周比一周晚 */
const dayOf = (ms) => {
    const date = new Date(ms);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / (DAY * 1000);
};

const pairKey = (id, appid) => `${id}:${appid}`;

/** 「2 位好友打满了 3 款游戏」 */
export function newsTitle(cards) {
    const people = new Set(cards.map((card) => card.friend.id)).size;
    return cards.length > people
        ? `这周有 ${people} 位好友打满了 ${cards.length} 款游戏`
        : `这周有 ${people} 位好友打满了新游戏`;
}

/**
 * @param {object} deps
 * @param {object} deps.source   friendsource.js 里的那几个请求
 * @param {Storage} deps.storage
 */
export function createFriendNews({ source, storage, now = Date.now, pause = PAUSE_MS, log = () => {} }) {
    let running = null;
    let state = null;
    let owner = null;
    /** 这次运行里信送到的时间。没理它自己收回去的，重开 Steam 会再送 */
    let shownAt = 0;

    const load = () => {
        const self = source.selfId();
        if (!self) return null;
        if (owner === self && state) return state;
        owner = self;
        try {
            state = JSON.parse(storage.getItem(KEY + self) || 'null');
        } catch {
            state = null;
        }
        // letterAt：上一封拆开或收起的时间；seen：上几封里说过的
        // checked：查过没打满的 → [动态里的时间, 查的时间]；unsure：资料私密等原因没查到的
        // done：打满的；feed 是动态里的时间，exact 表示 at 已经是准确的打满日期
        state = { checkedAt: 0, letterAt: 0, failedAt: 0, error: '', scanned: 0, checked: {}, unsure: {}, done: {}, seen: [], left: 0, ...state };
        return state;
    };

    const save = () => {
        const floor = now() / 1000 - FEED_DAYS * DAY;
        for (const [key, row] of Object.entries(state.checked)) if (!(row[0] >= floor)) delete state.checked[key];
        for (const [key, at] of Object.entries(state.unsure)) if (at < floor) delete state.unsure[key];
        // 动态里还看得到的先留着，免得早就打满的每次都重查
        for (const [key, row] of Object.entries(state.done)) if (Math.max(row.at, row.feed ?? 0) < floor) delete state.done[key];
        state.seen = state.seen.filter((key) => state.done[key]);
        try {
            storage.setItem(KEY + owner, JSON.stringify(state));
        } catch { /* 存不下时只在这次运行里有效 */ }
    };

    const sleep = () => new Promise((resolve) => setTimeout(resolve, pause));

    /** 近几天的动态 → 每组「好友 × 游戏」最后一次解锁的时间 */
    const collect = async (start) => {
        const pairs = new Map();
        let end = 0;
        for (let page = 0; page < MAX_PAGES; page += 1) {
            const events = await source.requestUnlockNews({ start, end, count: PAGE });
            let oldest = Infinity;
            for (const { id, appid, at } of events) {
                oldest = Math.min(oldest, at);
                if (at < start || !(appid > 0)) continue;
                const key = pairKey(id, appid);
                if (!(pairs.get(key)?.at >= at)) pairs.set(key, { id, appid, at });
            }
            if (!events.length || oldest <= start || (end && oldest >= end)) break;
            end = oldest - 1;
            await sleep();
        }
        return pairs;
    };

    const scan = async () => {
        const today = Math.floor(now() / 1000);
        const start = today - FEED_DAYS * DAY;
        const pairs = await collect(start);
        const mine = source.accountOf(owner);
        const friends = new Set((source.readFriends() ?? []).map((friend) => friend.id));
        // 没查过的先查；上次没查到的排后面，接着查剩下的那几轮不带它们
        const fresh = ({ id, appid, at }) => !(state.unsure[pairKey(id, appid)] >= at);
        const catchUp = state.left > 0;
        const settled = ({ id, appid, at }) => {
            const [feed, on] = [].concat(state.checked[pairKey(id, appid)] ?? []); // 旧版只存了一个数
            return feed >= at && today - on < RECHECK;
        };
        const queue = [...pairs.values()]
            .filter(({ id, appid, at }) => id !== mine && friends.has(id)
                && !state.done[pairKey(id, appid)] && !settled({ id, appid, at }))
            .filter((pair) => !catchUp || fresh(pair))
            .sort((a, b) => fresh(b) - fresh(a) || b.at - a.at);
        const todo = queue.slice(0, MAX_PAIRS);
        const byFriend = new Map();
        for (const pair of todo) byFriend.set(pair.id, [...(byFriend.get(pair.id) ?? []), pair]);

        for (const [id, list] of byFriend) {
            let progress = null;
            try {
                progress = await source.requestFriendProgress(id, list.map((pair) => pair.appid));
            } catch (err) {
                log(`好友成就进度没取到：${err?.message ?? err}`);
            }
            for (const pair of list) {
                let result = progress?.get(pair.appid) ?? null;
                if (!result) {
                    result = await source.requestFriendAchievements(id, pair.appid).catch(() => null);
                    await sleep();
                }
                const key = pairKey(id, pair.appid);
                if (!result) { state.unsure[key] = pair.at; continue; }
                delete state.unsure[key];
                if (result.done) {
                    state.done[key] = { id, appid: pair.appid, at: result.at || pair.at, feed: pair.at, total: result.total };
                    delete state.checked[key];
                } else state.checked[key] = [pair.at, today];
            }
            save();
            await sleep();
        }
        state.scanned = pairs.size;
        state.left = queue.slice(MAX_PAIRS).filter(fresh).length;
    };

    /** 从 TA 本人的记录补上打满日期和几金几银；没查到的先用动态里的时间，下次再补 */
    const settle = async (row) => {
        if (row.exact && !(row.unrated > 0)) return;
        const record = await source.requestFriendRecord(row.id, row.appid).catch(() => null);
        if (record) Object.assign(row, record, { at: record.at || row.at, exact: true });
        if (row.rare != null && !(row.unrated > 0)) return;
        const trophies = await source.gameTrophies(row.appid, row.total, row.id).catch(() => null);
        if (trophies && !(trophies.unrated >= row.unrated)) Object.assign(row, trophies);
    };

    const thisWeek = (row) => row.at >= now() / 1000 - NEWS_DAYS * DAY;

    /** 最近 7 天的新卡，新的在前 */
    const cards = async () => {
        const current = load();
        if (!current) return [];
        const people = new Map((source.readFriends() ?? []).map((friend) => [friend.id, friend]));
        const known = Object.entries(current.done).filter(([, row]) => people.has(row.id));
        await Promise.all(known.map(([, row]) => settle(row)));
        const rows = known.filter(([, row]) => thisWeek(row)).sort(([, a], [, b]) => b.at - a.at);
        return Promise.all(rows.map(async ([key, row]) => {
            const friend = people.get(row.id);
            const game = await source.gameArt(row.appid);
            if (game.name) row.name = game.name;
            save();
            return {
                key, friend: { id: friend.id, name: friend.name, avatar: friend.avatar },
                card: {
                    appid: row.appid, name: row.name || `App ${row.appid}`, total: row.total,
                    rare: row.rare ?? 0, common: row.common ?? 0, unrated: row.unrated ?? 0,
                    completedAt: row.at, art: game.art, owner: { persona: friend.name, avatar: friend.avatar },
                },
            };
        }));
    };

    return {
        /** 该查的时候查一次；没到时间直接返回。同时只跑一份 */
        refresh({ force = false } = {}) {
            if (running) return running;
            const current = load();
            if (!current) return Promise.resolve(false);
            const at = now();
            const waiting = current.failedAt > current.checkedAt ? at - current.failedAt < RETRY_MS : at - current.checkedAt < (current.left > 0 ? RETRY_MS : REFRESH_MS);
            if (waiting && !force) return Promise.resolve(false);
            running = scan().then(() => {
                state.checkedAt = now();
                state.error = '';
                save();
                return true;
            }, (err) => {
                state.failedAt = now();
                state.error = String(err?.message ?? err);
                save();
                log(`好友动态没取到：${state.error}`);
                return false;
            }).finally(() => { running = null; });
            return running;
        },

        cards,

        /**
         * 该送信了就给出信里的卡，不该送是空的。
         * 离上一封满一周、动态刚查过而且全部查完了才送：漏了的要等下周，不能拿旧数据凑。
         */
        async letter() {
            const current = load();
            if (!current || running || current.left > 0 || now() - current.checkedAt >= REFRESH_MS) return [];
            const last = Math.max(current.letterAt, shownAt);
            if (last && dayOf(now()) - dayOf(last) < NEWS_DAYS) return [];
            return (await cards()).filter(({ key }) => !current.seen.includes(key));
        },

        /** 信送到了 */
        markShown() {
            shownAt = now();
        },

        /** 信拆开了，或者收起了 */
        markRead(keys) {
            if (!load()) return;
            state.letterAt = now();
            state.seen = [...new Set([...state.seen, ...keys])];
            save();
        },

        /** 最近一次没查成的原因；查成了是空的 */
        failure: () => (load() && state.failedAt > state.checkedAt ? state.error : ''),

        /** 诊断数据：只有数字和原因，不含好友是谁 */
        summary() {
            const current = load();
            if (!current) return '未登录';
            const done = Object.values(current.done).filter(thisWeek).length;
            const base = `动态 ${current.scanned} 组 · 打满 ${done} · 查不到 ${Object.keys(current.unsure).length}${current.left ? ` · 待查 ${current.left}` : ''}`;
            return current.failedAt > current.checkedAt ? `${base} · 失败 ${current.error}` : current.checkedAt ? base : '还没查过';
        },
    };
}
