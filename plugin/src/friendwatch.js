/**
 * 谁该来串门：盯着好友列表，好友开始玩游戏或刚上线时排进名单，不玩了就划掉。
 *
 * 只比较客户端内存里已有的状态，每 5 秒看一眼，不发任何请求。
 */

const POLL_MS = 5000;
/** 刚连上时好友状态是陆续到的：这段时间里冒出来的不算「刚上线」 */
const SETTLE_MS = 25000;
/** 一眼看到这么多人同时上线，是自己重连了，不是大家约好的 */
const RECONNECT_CROWD = 4;
/** 停下多久才算不玩了：换图、崩溃重开时别来回跑 */
const QUIT_GRACE_MS = 20000;
/** 离线满这么久再上线才值得打招呼 */
const AWAY_MS = 5 * 60000;
/** 上线这么久以后就不必再补打招呼了 */
const HELLO_MS = 10 * 60000;

export function createFriendWatch({ read, onChange, now = Date.now }) {
    /** id → { gameKey, since, quitAt, info, online, offlineAt, helloAt } */
    const seen = new Map();
    const dismissed = new Set();
    let settledAt = 0;
    let started = false;
    let timer = null;
    let last = '';

    /** 按先来后到排好的名单：最近开始玩的在前，刚上线的在最后 */
    const guests = () => {
        const at = now();
        const rows = [];
        for (const row of seen.values()) {
            if (row.gameKey) {
                if (!dismissed.has(`${row.info.id}:${row.gameKey}`)) rows.push({ ...row, rank: 1 });
            } else if (row.helloAt && at - row.helloAt < HELLO_MS) rows.push({ ...row, rank: 0 });
        }
        rows.sort((a, b) => b.rank - a.rank || (b.since || b.helloAt || 0) - (a.since || a.helloAt || 0)
            || Number(b.info.favorite) - Number(a.info.favorite) || (Number(a.info.id) - Number(b.info.id)));
        return rows.map(({ info, gameKey, since, rank }) => ({
            id: info.id, name: info.name, avatar: info.avatar, mode: rank ? 'game' : 'online',
            key: gameKey, appid: rank ? info.appid : 0, game: rank ? info.game : '', since: rank ? since : 0,
        }));
    };

    const publish = () => {
        const list = guests();
        const key = list.map((g) => `${g.id}:${g.key}:${g.name}:${g.game}`).join('|');
        if (key === last) return;
        last = key;
        onChange(list);
    };

    const poll = () => {
        const friends = read();
        if (!friends) return;
        const at = now();
        if (!started) {
            started = true;
            settledAt = at + SETTLE_MS;
        }
        const crowd = friends.filter((f) => f.online && seen.get(f.id)?.online === false).length;
        if (crowd >= RECONNECT_CROWD) settledAt = at + SETTLE_MS;
        const settled = at >= settledAt;

        for (const info of friends) {
            const row = seen.get(info.id) ?? { gameKey: '', since: 0, quitAt: 0, online: null, offlineAt: 0, helloAt: 0 };
            const before = row.online;
            row.online = info.online;
            if (!info.online) {
                if (before !== false) row.offlineAt = at;
                row.helloAt = 0;
            } else if (before === false && settled && at - row.offlineAt >= AWAY_MS) row.helloAt = at;

            if (info.gameKey) {
                if (info.gameKey !== row.gameKey) {
                    dismissed.delete(`${info.id}:${row.gameKey}`);
                    row.gameKey = info.gameKey;
                    // 一打开就在玩的不知道什么时候开始的，不瞎说「玩了多久」
                    row.since = settled ? at : 0;
                }
                row.quitAt = 0;
                row.helloAt = 0;
                row.info = info;
            } else if (row.gameKey) {
                row.quitAt ||= at;
                if (at - row.quitAt >= QUIT_GRACE_MS) {
                    dismissed.delete(`${info.id}:${row.gameKey}`);
                    row.gameKey = '';
                    row.since = 0;
                    row.quitAt = 0;
                    row.info = info;
                }
            } else row.info = info;
            seen.set(info.id, row);
        }
        const ids = new Set(friends.map((f) => f.id));
        for (const id of seen.keys()) if (!ids.has(id)) seen.delete(id);
        publish();
    };

    return {
        poll,
        guests,
        start() {
            if (timer) return;
            poll();
            timer = setInterval(poll, POLL_MS);
        },
        stop() {
            clearInterval(timer);
            timer = null;
        },
        /** 右键送客：这位好友玩这一款期间不再来 */
        dismiss(info) {
            if (info.key) dismissed.add(`${info.id}:${info.key}`);
            const row = seen.get(info.id);
            if (row) row.helloAt = 0;
            publish();
        },
        /** 打过招呼走了 */
        gone(info) {
            const row = seen.get(info.id);
            if (row) row.helloAt = 0;
            publish();
        },
    };
}
