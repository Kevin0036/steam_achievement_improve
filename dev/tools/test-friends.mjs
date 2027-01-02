/** 好友宠物串门、好友新卡快报：名单和查询的规则。不连 Steam，好友都是编的。 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const root = '../../millennium/themes/AchievementCollection/';
const plugin = (file) => import(`${root}plugin/src/${file}`);
const { createFriendWatch } = await plugin('friendwatch.js');
const { createFriendNews, newsTitle, NEWS_DAYS } = await plugin('friendnews.js');
const { playedText } = await plugin('visitorpets.js');
const { dominantHue, paletteOf, speciesOf, visitorLayers, SPECIES_IDS } = await plugin('visitorsprites.js');
const { accountOf, encodeNewsRequest, gameArt, readFriends, readNews, requestFriendAchievements, requestFriendProgress, requestFriendRecord, requestUnlockNews, steamIdOf } = await plugin('friendsource.js');
const { fanPose } = await plugin('friendnewsview.js');
const { PLAYS, PLAY_IDS } = await plugin('visitorplay.js');

const MIN = 60000;

describe('谁来串门', () => {
    const friend = (id, over = {}) => ({ id: String(id), name: `好友${id}`, avatar: '', online: true, appid: 0, gameKey: '', game: '', favorite: false, ...over });
    const play = (id, appid, over = {}) => friend(id, { appid, gameKey: String(appid), game: `游戏${appid}`, ...over });
    const setup = (first) => {
        const world = { friends: first, at: 1e12, lists: [] };
        const watch = createFriendWatch({ read: () => world.friends, onChange: (list) => world.lists.push(list), now: () => world.at });
        watch.poll();
        return {
            watch, world,
            step(friends, ms = 5000) { world.at += ms; if (friends) world.friends = friends; watch.poll(); return watch.guests(); },
        };
    };
    const ids = (list) => list.map((g) => g.id);

    it('打开 Steam 时已经在玩的会来，但不说玩了多久；只是在线的不来', () => {
        const { watch } = setup([play(1, 10), friend(2)]);
        const [guest, ...rest] = watch.guests();
        assert.deepEqual([guest.id, guest.mode, guest.game, guest.since, rest.length], ['1', 'game', '游戏10', 0, 0]);
    });

    it('后来开始玩的排最前，并且知道是什么时候开始的', () => {
        const { step, world } = setup([play(1, 10), friend(2)]);
        step(null, 30000);
        const list = step([play(1, 10), play(2, 20)]);
        assert.deepEqual(ids(list), ['2', '1']);
        assert.equal(list[0].since, world.at);
    });

    it('停下不到 20 秒又回来不算走；停够了才走', () => {
        const { step } = setup([play(1, 10)]);
        assert.deepEqual(ids(step([friend(1)])), ['1']);
        assert.deepEqual(ids(step([play(1, 10)], 10000)), ['1']);
        step([friend(1)]);
        assert.deepEqual(ids(step(null, 21000)), []);
    });

    it('离线满 5 分钟再上线才来打招呼，打过就不再来', () => {
        const { step, watch } = setup([friend(1, { online: false }), friend(2, { online: false })]);
        step(null, 60000);
        assert.deepEqual(ids(step([friend(1), friend(2, { online: false })])), [], '才离线一分钟');
        const list = step([friend(1), friend(2)], 6 * MIN);
        assert.deepEqual(list.map((g) => [g.id, g.mode]), [['2', 'online']]);
        watch.gone(list[0]);
        assert.deepEqual(ids(step()), []);
    });

    it('自己掉线重连、一群人同时冒出来时不当成大家刚上线', () => {
        const crowd = (online) => [1, 2, 3, 4, 5].map((id) => friend(id, { online }));
        const { step } = setup(crowd(true));
        step(null, 60000);
        step(crowd(false));
        assert.deepEqual(ids(step(crowd(true), 10 * MIN)), []);
    });

    it('送客后这一款不再来，换一款再来', () => {
        const { step, watch } = setup([play(1, 10)]);
        watch.dismiss(watch.guests()[0]);
        assert.deepEqual(ids(step()), []);
        assert.deepEqual(ids(step([play(1, 11)])), ['1']);
    });

    it('送客后换游戏再切回原游戏，好友会再次来访', () => {
        const { step, watch } = setup([play(1, 10)]);
        watch.dismiss(watch.guests()[0]);
        assert.equal(step([play(1, 11)])[0]?.appid, 11);
        assert.equal(step([play(1, 10)])[0]?.appid, 10);
    });

    it('送客后短暂退出重开仍不来访，确认退出满 20 秒后重开才来', () => {
        const { step, watch } = setup([play(1, 10)]);
        watch.dismiss(watch.guests()[0]);
        step([friend(1)]);
        assert.deepEqual(step([play(1, 10)], 15000), []);
        step([friend(1)]);
        step(null, 20000);
        assert.deepEqual(ids(step([play(1, 10)])), ['1']);
    });

    it('名单没变就不通知', () => {
        const { step, world } = setup([play(1, 10)]);
        step(); step();
        assert.equal(world.lists.length, 1);
    });

    it('时长的说法', () => {
        const now = 1e12;
        assert.deepEqual([0, now - 20000, now - 42 * MIN, now - 120 * MIN, now - 135 * MIN].map((since) => playedText(since, now)),
            ['', '刚开始玩', '玩了 42 分钟', '玩了 2 小时', '玩了 2 小时 15 分']);
    });
});

describe('这周谁打满了', () => {
    const DAY = 86400;
    const NOW = 1.8e12;
    const at = (days) => NOW / 1000 - days * DAY;
    const memory = () => { const map = new Map(); return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) }; };
    const me = steamIdOf(99);
    const setup = ({ events, progress = {}, own = {}, records = {}, pages = null, friends = [1, 2, 3], saved = null }) => {
        const calls = { news: 0, progress: [], single: [], records: [], trophies: [] };
        const clock = { at: NOW };
        const source = {
            selfId: () => me, accountOf,
            readFriends: () => friends.map((id) => ({ id: String(id), name: `好友${id}`, avatar: '' })),
            async requestUnlockNews(query) { calls.news += 1; if (typeof events === 'function') return events(query); return pages ? pages(query) : query.end ? [] : events; },
            async requestFriendProgress(id, appids) {
                calls.progress.push([id, ...appids]);
                if (progress === 'denied') throw new Error('eresult-15');
                return new Map(appids.filter((a) => progress[`${id}:${a}`]).map((a) => [a, progress[`${id}:${a}`]]));
            },
            async requestFriendAchievements(id, appid) { calls.single.push(`${id}:${appid}`); return own[`${id}:${appid}`] ?? null; },
            gameArt: async (appid) => ({ name: `游戏${appid}`, art: { capsule: [], hero: [], header: [], logo: [] } }),
            async requestFriendRecord(id, appid) {
                calls.records.push(`${id}:${appid}`);
                const row = records[`${id}:${appid}`];
                if (row === 'denied') throw new Error('timeout');
                return row ?? null;
            },
            gameTrophies: async (appid, total, id) => {
                calls.trophies.push(`${id}:${appid}`);
                return { total, rare: 1, common: total - 1, unrated: 0 };
            },
        };
        const storage = memory();
        if (saved) storage.setItem(`ac:plugin:friend-news:v1:${me}`, JSON.stringify(saved));
        const make = () => createFriendNews({ source, storage, now: () => clock.at, pause: 0 });
        return { news: make(), again: make, calls, clock };
    };
    const ev = (id, appid, days) => ({ id: String(id), appid, at: at(days) });
    const keys = (rows) => rows.map((row) => row.key);

    it('只留打满的；日期是最后一次解锁；自己和已不是好友的不算', async () => {
        const { news, calls } = setup({
            events: [ev(1, 10, 1), ev(2, 20, 2), ev(1, 10, 3), ev(99, 10, 1), ev(7, 10, 1)],
            progress: { '1:10': { done: true, total: 30 }, '2:20': { done: false, total: 50 } },
        });
        assert.equal(await news.refresh(), true);
        const cards = await news.cards();
        assert.deepEqual(keys(cards), ['1:10']);
        const { card } = cards[0];
        assert.deepEqual([card.name, card.total, card.rare, card.common, card.completedAt, card.owner.persona], ['游戏10', 30, 1, 29, at(1), '好友1']);
        assert.deepEqual(calls.progress, [['1', 10], ['2', 20]]);
        assert.deepEqual(calls.trophies, ['1:10'], '几金几银按打满的那位好友查，不是按自己');
    });

    it('打满日期看好友本人的记录，不用动态里的时间；早就打满、这周只是又解锁了几个 DLC 成就的不算', async () => {
        const { news, calls } = setup({
            events: [ev(1, 10, 6), ev(2, 20, 1), ev(3, 30, 9)],
            progress: { '1:10': { done: true, total: 51 }, '2:20': { done: true, total: 86 }, '3:30': { done: true, total: 5 } },
            records: {
                '1:10': { total: 51, rare: 2, common: 49, unrated: 0, at: at(4) },
                '2:20': { total: 57, rare: 5, common: 52, unrated: 0, at: at(40) },
                '3:30': { total: 5, rare: 0, common: 5, unrated: 0, at: at(2) },
            },
        });
        await news.refresh();
        const cards = await news.cards();
        assert.deepEqual(cards.map(({ key, card }) => [key, card.completedAt, card.total, card.rare, card.common]), [
            ['3:30', at(2), 5, 0, 5], ['1:10', at(4), 51, 2, 49],
        ], '动态停在 9 天前、其实前天才打满的也在');
        assert.match(news.summary(), /打满 2/);
        await news.cards(); await news.refresh({ force: true }); await news.cards();
        assert.equal(calls.records.length, 3, '查到了就记住，不再问');
        assert.equal(calls.progress.length, 3);
        assert.deepEqual(calls.trophies, []);
    });

    it('记录暂时没查到：先用动态里的时间，下次补准；旧版存下的日期也一起改过来', async () => {
        const records = { '1:10': 'denied' };
        const { news } = setup({
            events: [], records,
            saved: { checkedAt: NOW, checked: { '2:20': at(1) }, done: { '1:10': { id: '1', appid: 10, at: at(6), total: 51, rare: 2, common: 49, unrated: 0 } } },
        });
        assert.equal((await news.cards())[0].card.completedAt, at(6));
        records['1:10'] = { total: 51, rare: 2, common: 49, unrated: 0, at: at(4) };
        assert.equal((await news.cards())[0].card.completedAt, at(4));
    });

    it('没打满的隔一天再看一眼：后来打满了，动态没更新也不漏', async () => {
        const progress = { '1:10': { done: false, total: 51 } };
        const events = [ev(1, 10, 1)];
        const { news, calls, clock } = setup({ events: ({ end }) => (end ? [] : events), progress, saved: { checked: { '1:10': at(1) } } });
        await news.refresh();
        assert.equal(calls.progress.length, 1, '旧版存的格式照样能读，升级后重查一次');
        progress['1:10'] = { done: true, total: 51 };
        clock.at += 7 * 3600000; await news.refresh();
        assert.equal(calls.progress.length, 1);
        clock.at += 14 * 3600000; await news.refresh();
        assert.equal(calls.progress.length, 2);
        assert.deepEqual(keys(await news.cards()), ['1:10']);
    });

    it('没打满的等有新解锁才再查，打满的不再查', async () => {
        let events = [ev(1, 10, 1), ev(2, 20, 2)];
        const progress = { '1:10': { done: true, total: 5 }, '2:20': { done: false, total: 5 } };
        const { news, calls, clock } = setup({ events: ({ end }) => (end ? [] : events), progress });
        await news.refresh();
        clock.at += 7 * 3600000;
        await news.refresh();
        assert.equal(calls.progress.length, 2);
        events = [ev(2, 20, 0.1), ...events];
        progress['2:20'] = { done: true, total: 5 };
        clock.at += 7 * 3600000;
        await news.refresh();
        assert.deepEqual(calls.progress.at(-1), ['2', 20]);
        assert.deepEqual(keys(await news.cards()), ['2:20', '1:10']);
    });

    it('看不到进度时改用逐款查；两边都看不到就不猜', async () => {
        const { news, calls } = setup({
            events: [ev(1, 10, 1), ev(2, 20, 2)], progress: 'denied',
            own: { '1:10': { done: true, total: 12, at: at(1.5) } },
        });
        await news.refresh();
        assert.deepEqual(calls.single, ['1:10', '2:20']);
        const cards = await news.cards();
        assert.deepEqual([keys(cards), cards[0].card.completedAt], [['1:10'], at(1.5)]);
        assert.match(news.summary(), /打满 1 · 查不到 1/);
    });

    it('一页装不下时接着往前翻，翻到 10 天前为止', async () => {
        const all = Array.from({ length: 350 }, (_, i) => ev(1 + (i % 3), 100 + (i % 5), i * 0.06));
        const { news, calls } = setup({
            events: null,
            pages: ({ end, count }) => all.filter((row) => !end || row.at <= end).slice(0, count),
        });
        await news.refresh();
        assert.equal(calls.news, 2, `第二页已经翻到 ${NEWS_DAYS + 3} 天前`);
        assert.equal(calls.progress.flat().length, 3 + 15);
    });

    it('6 小时内不重复查；失败 30 分钟后再试，并留下原因', async () => {
        let broken = true;
        const { news, calls, clock } = setup({ events: () => { if (broken) throw new Error('eresult-2'); return []; } });
        assert.equal(await news.refresh(), false);
        assert.equal(news.failure(), 'eresult-2');
        clock.at += 10 * MIN;
        await news.refresh();
        assert.equal(calls.news, 1);
        broken = false;
        clock.at += 25 * MIN;
        assert.equal(await news.refresh(), true);
        assert.equal(news.failure(), '');
        clock.at += 5 * 3600000;
        await news.refresh();
        assert.equal(calls.news, 2);
    });

    it('好友多、一轮查不完：先查最近的，半小时后接着查剩下的，不用等 6 小时', async () => {
        const many = Array.from({ length: 300 }, (_, i) => ev(1 + (i % 3), 100 + i, i * 0.02));
        const { news, calls, clock } = setup({ events: null, pages: ({ end, count }) => many.filter((row) => !end || row.at <= end).slice(0, count) });
        await news.refresh();
        assert.match(news.summary(), /待查 60/);
        const first = calls.progress.length;
        clock.at += 10 * MIN;
        await news.refresh();
        assert.equal(calls.progress.length, first);
        clock.at += 25 * MIN;
        await news.refresh();
        assert.ok(calls.progress.length > first);
        assert.doesNotMatch(news.summary(), /待查/);
        clock.at += 60 * MIN;
        const done = calls.news;
        await news.refresh();
        assert.equal(calls.news, done, '查完了就回到 6 小时一次');
        const asked = calls.progress.slice(first).flat().length;
        assert.equal(asked, 3 + 60, '接着查时不重复问上一轮没查到的');
    });

    it('信每周最多一封：拆过以后新打满的攒到下周；面板里随时能看，不影响送信', async () => {
        const events = [ev(1, 10, 1)];
        const progress = { '1:10': { done: true, total: 5 }, '2:20': { done: true, total: 5 } };
        const { news, again, clock } = setup({ events: ({ end }) => (end ? [] : events), progress });
        await news.refresh();
        assert.deepEqual(keys(await news.cards()), ['1:10']);
        assert.deepEqual(keys(await news.letter()), ['1:10']);
        news.markRead(['1:10']);
        const later = again();
        clock.at += 2 * DAY * 1000;
        events.unshift({ id: '2', appid: 20, at: clock.at / 1000 - 3600 });
        await later.refresh();
        assert.deepEqual(keys(await later.cards()), ['2:20', '1:10']);
        assert.deepEqual(await later.letter(), []);
        clock.at += 5 * DAY * 1000 - 3600000;
        await later.refresh();
        assert.deepEqual(keys(await later.letter()), ['2:20'], '满一周按日子算，早一小时打开也送');
        clock.at += 7 * DAY * 1000;
        await later.refresh();
        assert.deepEqual(await later.cards(), [], '过了一周自己消失');
    });

    it('送到了没理它：这次不再送，重开 Steam 再送', async () => {
        const { news, again } = setup({ events: [ev(1, 10, 1)], progress: { '1:10': { done: true, total: 5 } } });
        await news.refresh();
        news.markShown();
        assert.deepEqual(await news.letter(), []);
        assert.equal((await again().letter()).length, 1);
    });

    it('没查完、或者数据是旧的，先不送', async () => {
        const many = Array.from({ length: 300 }, (_, i) => ev(1 + (i % 3), 100 + i, i * 0.02));
        const progress = Object.fromEntries(many.map((row) => [`${row.id}:${row.appid}`, { done: true, total: 5 }]));
        const { news, clock } = setup({ events: null, progress, pages: ({ end, count }) => many.filter((row) => !end || row.at <= end).slice(0, count) });
        await news.refresh();
        assert.equal((await news.cards()).length, 240);
        assert.deepEqual(await news.letter(), []);
        clock.at += 31 * MIN;
        await news.refresh();
        assert.equal((await news.letter()).length, 300);
        clock.at += 7 * 3600000;
        assert.deepEqual(await news.letter(), []);
    });

    it('标题', () => {
        const entry = (id) => ({ friend: { id } });
        assert.equal(newsTitle([entry('1'), entry('2')]), '这周有 2 位好友打满了新游戏');
        assert.equal(newsTitle([entry('1'), entry('1'), entry('2')]), '这周有 2 位好友打满了 3 款游戏');
    });
});

describe('和客户端打交道', () => {
    const varint = (n) => { const out = []; let v = BigInt(n); for (; v > 127n; v >>= 7n) out.push(Number(v & 127n) | 128); return [...out, Number(v)]; };
    const num = (id, n) => [...varint(id * 8), ...varint(n)];
    const bytes = (id, list) => [...varint(id * 8 + 2), ...varint(list.length), ...list];
    const fixed = (id, value) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(value)); return [...varint(id * 8 + 1), ...b]; };
    class Reader {
        constructor(data, start = 0, end = data.length) { Object.assign(this, { data, pos: start, end }); }
        varint() { let n = 0, scale = 1, byte; do { byte = this.data[this.pos++]; n += (byte & 127) * scale; scale *= 128; } while (byte > 127); return n; }
        nextField() { if (this.pos >= this.end) return false; const tag = this.varint(); this.field = Math.floor(tag / 8); this.wire = tag % 8; return true; }
        isEndGroup() { return this.wire === 4; }
        getFieldNumber() { return this.field; }
        readUint32() { return this.varint(); }
        readFixed64String() { const v = Buffer.from(this.data.slice(this.pos, this.pos + 8)).readBigUInt64LE(); this.pos += 8; return String(v); }
        readString() { const size = this.varint(); this.pos += size; return ''; }
        readMessage(message, read) { const size = this.varint(), outer = this.end; this.end = this.pos + size; read(message, this); this.pos = this.end; this.end = outer; }
        skipField() { if (this.wire === 2) { const size = this.varint(); this.pos += size; } else if (this.wire === 1) this.pos += 8; else this.varint(); }
    }
    const event = (type, time, account, appid) => bytes(1, [
        ...num(1, type), ...num(2, time), ...fixed(3, steamIdOf(account)), ...fixed(5, appid), ...bytes(8, [65]), ...bytes(8, [66]), ...bytes(13, [1, 2]), ...num(14, 5),
    ]);
    const reply = [...event(2, 1000, 7, 367520), ...event(3, 900, 8, 10), ...bytes(2, [...num(1, 367520)])];

    it('动态请求和回应的格式', () => {
        assert.equal(Buffer.from(encodeNewsRequest({ count: 100, start: 300, end: 0 })).toString('hex'), '086410ac02180022087363' + '68696e6573652802');
        const rows = readNews(new Reader(reply));
        assert.deepEqual(rows.map((r) => [r.type, r.at, accountOf(r.actor), r.gameid, r.names]), [[2, 1000, '7', '367520', 2], [3, 900, '8', '10', 2]]);
    });

    it('经客户端的连接发出去，只收成就解锁', async (t) => {
        class Message { constructor(Type) { this.body = new Type(); } static Init(Type) { return new Message(Type); } }
        const sent = [];
        const transport = { SendMsg: async (name, message, Response, options) => {
            sent.push([name, message.body.serializeBinary().length, options.ePrivilege]);
            const body = Response.deserializeBinaryFromReader(new Response(), new Reader(reply));
            return { GetEResult: () => 1, Body: () => body };
        } };
        const service = {
            GetUserAchievements: (channel) => channel.SendMsg('x', Message.Init(Object)),
            GetAchievementsProgress: async (_t, request) => ({
                GetEResult: () => 1,
                Body: () => ({ toObject: () => ({ achievement_progress: [
                    { appid: 1, total: 10, unlocked: 10, all_unlocked: true },
                    { appid: 2, total: 10, unlocked: 9 },
                    { appid: 3, total: 0 },
                    { appid: 4, total: 12, unlocked: 10, groups_completed_base: 1, groups_total_base: 1, groups_completed_dlc: 0, groups_total_dlc: 1 },
                ].filter((row) => request.appids.includes(row.appid)) }) }),
            }),
        };
        globalThis.MILLENNIUM_API = { findModuleExport: (match) => (match(service) ? service : undefined) };
        globalThis.App = { cm: { GetServiceTransport: () => transport }, GetCurrentUser: () => ({ strSteamID: steamIdOf(99) }) };
        t.after(() => { delete globalThis.MILLENNIUM_API; delete globalThis.App; });
        assert.deepEqual(await requestUnlockNews({ start: 300 }), [{ id: '7', appid: 367520, at: 1000 }]);
        assert.deepEqual(sent, [['UserNews.GetUserNews#1', 19, 1]]);
        const progress = await requestFriendProgress('7', [1, 2, 3, 4]);
        assert.deepEqual([...progress].map(([appid, row]) => [appid, row.done]), [[1, true], [2, false], [4, true]], '没有总数的不猜；DLC 没打完不影响本体');
    });
});

describe('封面地址', () => {
    it('库里没有的游戏直接用商店给的地址，不去本机白试；商店没回话时用老地址，下次再问', async (t) => {
        let answer = null;
        const service = { GetContentHubConfig() {}, GetItems: async () => ({ GetEResult: () => (answer ? 1 : 2), Body: () => ({ toObject: () => ({ store_items: [answer] }) }) }) };
        globalThis.MILLENNIUM_API = { findModuleExport: (match) => (match(service) ? service : undefined) };
        globalThis.App = { cm: { GetServiceTransport: () => ({}) } };
        t.after(() => { delete globalThis.MILLENNIUM_API; delete globalThis.App; });
        const base = 'https://shared.steamstatic.com/store_item_assets/steam/apps/4160210/';
        const before = await gameArt(4160210);
        assert.ok(before.art.hero[0].startsWith(`${base}library_hero.jpg`));
        answer = { name: '玻璃匠', assets: { asset_url_format: 'steam/apps/4160210/${FILENAME}?t=9', library_hero: 'ab/library_hero.jpg', library_capsule: 'cd/library_capsule.jpg', header: 'ef/header.jpg' } };
        const { name, art } = await gameArt(4160210);
        assert.deepEqual([name, art.hero[0], art.header[0], art.capsule[0]], ['玻璃匠', `${base}ab/library_hero.jpg?t=9`, `${base}ef/header.jpg?t=9`, `${base}cd/library_capsule.jpg?t=9`]);
        assert.ok(Object.values(art).flat().every((url) => url.startsWith('https://')));
    });
});

describe('好友的成绩单', () => {
    const rows = (n, groupid = 0, from = 0, extra = {}) => Array.from({ length: n }, (_, i) => ({ internal_key: from + i, groupid, archived: false, player_percent_unlocked: i ? '50' : '5', ...extra }));
    const own = (list, last) => list.map((row, i) => ({ internal_key: row.internal_key, unlocked: true, unlock_time: last - (list.length - 1 - i) * 100 }));
    const record = async (t, achievements, user, code = 1) => {
        const asked = [];
        const reply = (body, eresult = 1) => ({ GetEResult: () => eresult, Body: () => ({ toObject: () => body }) });
        const service = {
            GetGameAchievements: async () => reply({ achievements, groups: [{ groupid: 0 }, { groupid: 1, dlcappid: 5605960 }] }),
            GetUserAchievements: async (_t, { steamid }) => { asked.push(steamid); return reply(user, code); },
        };
        globalThis.MILLENNIUM_API = { findModuleExport: (match) => (match(service) ? service : undefined) };
        globalThis.App = { cm: { GetServiceTransport: () => ({}) }, GetCurrentUser: () => ({ strSteamID: steamIdOf(99) }) };
        t.after(() => { delete globalThis.MILLENNIUM_API; delete globalThis.App; });
        const result = await requestFriendRecord('7', 1340990);
        assert.deepEqual(asked, [steamIdOf(7)], '查的是好友，不是自己');
        return result;
    };
    const LAST = 1766700000;

    it('日期是最后一个成就解锁的时间', async (t) => {
        const table = rows(51);
        assert.deepEqual(await record(t, table, { achievements: own(table, LAST) }), { total: 51, rare: 1, common: 50, unrated: 0, at: LAST });
    });

    it('只打满本体：DLC 的成就和它的解锁时间都不算', async (t) => {
        const base = rows(57), dlc = rows(29, 1, 57);
        const user = { achievements: [...own(base, LAST), ...own(dlc.slice(0, 3), LAST + 86400)] };
        assert.deepEqual(await record(t, [...base, ...dlc], user), { total: 57, rare: 1, common: 56, unrated: 0, at: LAST });
    });

    it('已归档、但 TA 早就拿到的那个也算', async (t) => {
        const table = [...rows(38), ...rows(1, 0, 38, { archived: true, player_percent_unlocked: '50' })];
        assert.equal((await record(t, table, { achievements: own(table, LAST) })).total, 39);
    });

    it('资料看不到、或者其实没打满：不猜', async (t) => {
        const table = rows(10);
        assert.equal(await record(t, table, {}, 15), null);
        assert.equal(await record(t, table, { achievements: own(table.slice(0, 9), LAST) }), null);
    });
});

describe('长什么样', () => {
    it('同一位好友每次都是同一种；六种都有人是', () => {
        assert.equal(speciesOf('123456'), speciesOf('123456'));
        const kinds = new Set(Array.from({ length: 200 }, (_, i) => speciesOf(String(1000 + i * 7))));
        assert.deepEqual([...kinds].sort(), [...SPECIES_IDS].sort());
    });

    it('头像取色：挑最鲜明的颜色，黑白头像用奶灰', () => {
        const pixels = (...rows) => new Uint8ClampedArray(rows.flatMap(([rgb, n]) => Array.from({ length: n }, () => [...rgb, 255]).flat()));
        const red = dominantHue(pixels([[220, 30, 30], 30], [[240, 240, 240], 70]));
        assert.ok(!red.gray && (red.hue < 20 || red.hue > 345), `红色的头像得到 ${red.hue}`);
        assert.equal(dominantHue(pixels([[30, 30, 30], 50], [[230, 230, 230], 50])).gray, true);
    });

    it('每种造型的每个姿势都画在画布里，用到的颜色都有', () => {
        for (const species of SPECIES_IDS) {
            const palette = paletteOf({ hue: 200 }, species);
            for (const pose of ['idle', 'walk', 'wave', 'happy', 'squash', 'air', 'sleep']) for (let tick = 0; tick < 4; tick += 1) {
                for (const layer of visitorLayers(species, pose, tick, { carrying: true, eyes: 'happy' }).layers) layer.rows.forEach((row, y) => {
                    assert.ok(layer.ox + 8 >= 0 && layer.ox + 8 + row.length <= 32 && layer.oy + 17 + y >= 0 && layer.oy + 17 + y < 28, `${species} ${pose} 超出画布`);
                    for (const ch of row) assert.ok(ch === '.' || palette[ch], `${species} ${pose} 缺颜色 ${ch}`);
                });
            }
        }
    });

    it('扇子左右对称，越往外越远，第四张起收起来', () => {
        const [a, b, c, d] = [0, 1, 2, 3].map((n) => fanPose(n, 300));
        assert.deepEqual([a.x, a.rotate, a.scale], [0, 0, 1]);
        assert.ok(b.x < c.x && c.x < d.x);
        assert.equal(fanPose(-2, 300).x, -c.x);
        assert.equal(fanPose(4, 300).show, false);
    });
});

describe('和御三家一起玩', () => {
    /** 不看画面，只记谁走到了哪、扔了几次 */
    const act = async (id, { x = 600, card = true, others = [], edge = 6 } = {}) => {
        const g = { id: 'g', x, hasCard: card, face: 1 };
        const cast = others.map((at, i) => ({ id: `o${i}`, x: at, hasCard: true, face: 1 }));
        const seen = { closest: Infinity, tosses: [] };
        const pet = {
            id: 'crab', x: x + 74, pose() {}, squash() {}, hop() {},
            async walk(to) { pet.x = to; if (id !== 'chase') seen.closest = Math.min(seen.closest, pet.x - g.x); },
        };
        const nothing = () => {};
        const result = await PLAYS[id]({
            g, pet, others: cast, edge, wait: async () => {}, pose: nothing, flip: nothing, puff: nothing, fx: nothing, burst: nothing, crowd: nothing,
            jump: async () => {}, bite: async () => {},
            async run(to, who = g) { who.x = to; },
            async toss(name, from, to) { seen.tosses.push([name, from, to]); },
        });
        return { result, g, pet, cast, ...seen };
    };

    it('每一出都演得完，客人回到原来的位置，御三家站在旁边不压到身上', async () => {
        for (const id of PLAY_IDS) {
            const { result, g, pet, cast, closest } = await act(id, { others: [538] });
            assert.notEqual(result, false, id);
            assert.deepEqual([g.x, cast[0].x], [600, 538], id);
            assert.ok(pet.x - g.x >= 50, `${id} 站得太近`);
            if (id !== 'chase') assert.ok(closest >= 50, `${id} 压到客人身上了`);
        }
    });

    it('没地方跑、被信封挡着时不演追逐；没在玩游戏的不演「看 TA 在玩什么」', async () => {
        assert.equal((await act('chase', { x: 80 })).result, false);
        assert.equal((await act('chase', { x: 600, others: [538], edge: 500 })).result, false);
        assert.equal((await act('cheer', { card: false })).result, false);
    });

    it('传球：一个接一个，球从上一个人那里飞到下一个人那里', async () => {
        const { tosses } = await act('ball', { others: [538] });
        const passes = tosses.slice(0, -1);
        assert.ok(passes.length >= 5);
        passes.forEach(([, from], i) => { if (i) assert.deepEqual(from, passes[i - 1][2]); });
        assert.deepEqual([...new Set(passes.map(([, , to]) => to.x))].sort(), [538 + 48, 600 + 48, 600 + 74 + 48].sort());
    });
});
