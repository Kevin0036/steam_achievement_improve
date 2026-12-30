/**
 * 全成就时长（issue #4）回归测试。Node，无需 Steam、无需浏览器，数据全是合成的。
 *
 *   node --test tools/test-clear-time.mjs
 *
 * 分组：
 *   C1  算法：反推、解锁记录、推不出来的判定
 *   C2  状态层：算出来以后不再变、重新打满才重算、手动填写、蓝紫徽章
 *   C3  后台记录：解锁那一刻的时长，之后玩多久都认得回来
 *   C4  显示：换卡、标记、分享快照、设置
 *   C5  年度回顾：收发格式、按月推算、什么时候请求
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';

import * as H from './phase1-harness.mjs';

const { DAY, NOW } = H;
const ac = (file) => import(pathToFileURL(path.join(H.AC_DIR, file)).href);
const { encodeRequest, fetchReplay, latestReplayYear } = await ac('yearreplay.js');
const { boundByReplay, clearFromSamples, changesWithClearTime, estimateClear, needsClearTime, resolveClear, withClearTime } = await ac('cleartime.js');

const MIN = 60;
const HOUR = 3600;

async function withWorld(build, run, fake = new H.FakeSteam()) {
    const A = fake.account ?? fake.addAccount({ accountId: 42, name: 'alpha' });
    build?.(fake, A);
    fake.install();
    const m = await H.loadModules();
    const card = (appid) => H.cardOf(m.store.getState(), appid);
    /** 打开册子，等补日期跑完 */
    const open = async () => {
        await m.store.load();
        await H.waitUntil(() => !m.store.getState().dates.running);
        m.cache.flushWrites();
    };
    try {
        return await run({ fake, A, card, open, ...m });
    } finally {
        m.store.dispose();
        fake.uninstall();
    }
}

/** 改一款游戏的读数：总时长 + 最后游玩时间 */
function play(A, appid, { playtime, lastPlayed }) {
    Object.assign(A.apps.get(appid), { minutes_playtime_forever: playtime, rt_last_time_played: lastPlayed });
}

describe('C1 算法', () => {
    const at = NOW - 30 * DAY;

    it('完成后 20 分钟退出：总时长减 20 分钟', () => {
        assert.deepEqual(estimateClear({ playtime: 3000, lastPlayed: at + 20 * MIN }, at), { minutes: 2980, gap: 20 });
    });

    it('误差上限太大就不采用', () => {
        assert.equal(estimateClear({ playtime: 4800, lastPlayed: at + 90 * DAY }, at), null, '之后又玩了三个月');
        assert.equal(estimateClear({ playtime: 840, lastPlayed: at + 170 * MIN }, at), null, '170 分钟占 14 小时的两成');
        assert.equal(estimateClear({ playtime: 742, lastPlayed: at + 72 * MIN }, at).minutes, 670, '72 分钟不到总时长一成');
        assert.equal(estimateClear({ playtime: 40, lastPlayed: at + 50 * MIN }, at), null, '差值比总时长还长，不可能是同一次');
        assert.equal(estimateClear({ playtime: 0, lastPlayed: at }, at), null);
        assert.equal(estimateClear({ playtime: 100, lastPlayed: null }, at), null);
    });

    it('解锁记录：取最近的一条，按时间差补齐，差太远的不认', () => {
        const samples = [[at - 5 * HOUR, 100], [at - 60, 400], [at + 3 * HOUR, 580]];
        assert.equal(clearFromSamples(samples, at), 401);
        assert.equal(clearFromSamples([[at - HOUR, 340]], at), null);
        assert.equal(clearFromSamples([], at), null);
    });

    it('有解锁记录时，后来玩多久都不影响', () => {
        const live = { playtime: 9000, lastPlayed: NOW };
        assert.deepEqual(resolveClear({ completedAt: at, samples: [[at, 3000]], live }), { minutes: 3000, source: 'unlock' });
    });

    it('解锁记录和总时长矛盾时，夹回可能的范围', () => {
        const live = { playtime: 3000, lastPlayed: at + 10 * MIN };
        assert.equal(resolveClear({ completedAt: at, samples: [[at, 2500]], live }).minutes, 2990, '起步读数没更新，偏小');
        assert.equal(resolveClear({ completedAt: at, samples: [[at, 3200]], live }).minutes, 3000, '不会超过总时长');
    });

    it('上次看册子时的读数更靠近打满那一刻，优先用它', () => {
        const result = resolveClear({
            completedAt: at,
            live: { playtime: 9000, lastPlayed: NOW },
            previous: { playtime: 3000, lastPlayed: at + 5 * MIN },
        });
        assert.deepEqual(result, { minutes: 2995, source: 'estimate' });
    });

    it('读数还停在打满之前：刚打满的先等，过了一天就当作最终值', () => {
        const reading = (completedAt) => resolveClear({ completedAt, live: { playtime: 500, lastPlayed: completedAt - 2 * HOUR }, now: NOW });
        assert.equal(reading(NOW - HOUR).source, 'pending');
        assert.deepEqual(reading(NOW - 3 * DAY), { minutes: 500, source: 'estimate' });
    });

    it('没有完成时间就没有全成就时长', () => {
        assert.deepEqual(resolveClear({ completedAt: null, live: { playtime: 500, lastPlayed: NOW } }), { minutes: null, source: 'none' });
    });
});

describe('C2 状态层', () => {
    const at = NOW - 30 * DAY;

    it('算出来之后再玩也不变；总时长照常涨', async () => {
        await withWorld((_f, A) => A.addGame(1, { completedAt: at, playtime: 3000, lastPlayed: at + 20 * MIN }), async ({ A, card, open }) => {
            await open();
            assert.deepEqual([card(1).clearMin, card(1).clearSource, card(1).playtimeMin], [2980, 'estimate', 3000]);
            play(A, 1, { playtime: 9000, lastPlayed: NOW });
            await open();
            assert.deepEqual([card(1).clearMin, card(1).playtimeMin], [2980, 9000]);
        });
    });

    it('重启 Steam 后仍然记得', async () => {
        const fake = new H.FakeSteam();
        await withWorld((_f, A) => A.addGame(1, { completedAt: at, playtime: 3000, lastPlayed: at + 20 * MIN }), ({ open }) => open(), fake);
        await withWorld((_f, A) => play(A, 1, { playtime: 9000, lastPlayed: NOW }), async ({ card, open }) => {
            await open();
            assert.deepEqual([card(1).clearMin, card(1).playtimeMin], [2980, 9000]);
        }, fake);
    });

    it('从旧版升级：打满之后又玩过，也能用上次看册子时的读数算出来', async () => {
        const fake = new H.FakeSteam();
        await withWorld((_f, A) => A.addGame(1, { completedAt: at, playtime: 3000, lastPlayed: at + 5 * MIN }), async ({ open }) => {
            await open();
            for (const key of fake.keys('clear-time')) fake.storage.delete(key);
        }, fake);
        await withWorld((_f, A) => play(A, 1, { playtime: 9000, lastPlayed: NOW }), async ({ card, open }) => {
            await open();
            assert.equal(card(1).clearMin, 2995);
        }, fake);
    });

    it('加了新成就又重新打满：按新的完成时间重算', async () => {
        await withWorld((_f, A) => A.addGame(1, { total: 10, completedAt: at, playtime: 3000, lastPlayed: at + 20 * MIN }), async ({ A, card, open }) => {
            await open();
            const again = NOW - 2 * DAY;
            A.addGame(1, { total: 12, completedAt: again, playtime: 5000, lastPlayed: again + 10 * MIN });
            await open();
            assert.deepEqual([card(1).completedAt, card(1).clearMin], [again, 4990]);
        });
    });

    it('推不出来的：手动填写、不影响总时长、清除后恢复', async () => {
        await withWorld((_f, A) => A.addGame(1, { completedAt: at, playtime: 9000, lastPlayed: NOW }), async ({ card, open, store }) => {
            await open();
            assert.deepEqual([card(1).clearMin, card(1).clearSource, needsClearTime(card(1))], [null, 'none', true]);
            assert.equal(store.setManualClear(1, 3030), true);
            assert.deepEqual([card(1).clearMin, card(1).clearSource, card(1).playtimeMin], [3030, 'manual', 9000]);
            await open();
            assert.equal(card(1).clearMin, 3030, '重新打开还在');
            assert.equal(store.clearManualEntry(1), true);
            assert.deepEqual([card(1).clearMin, card(1).clearSource], [null, 'none']);
            store.setManualClear(1, 3030);
            assert.equal(store.clearAllManualEntries(), 1);
            await open();
            assert.equal(card(1).clearSource, 'none');
        });
    });

    it('手动填过以后又重新打满，且这次算得出来：用新算的', async () => {
        await withWorld((_f, A) => A.addGame(1, { total: 10, completedAt: at, playtime: 9000, lastPlayed: NOW - 5 * DAY }), async ({ A, card, open, store }) => {
            await open();
            store.setManualClear(1, 3030);
            const again = NOW - 2 * DAY;
            A.addGame(1, { total: 12, completedAt: again, playtime: 9600, lastPlayed: again + 10 * MIN });
            await open();
            assert.deepEqual([card(1).clearMin, card(1).clearSource], [9590, 'estimate']);
        });
    });

    it('手动补的游玩时长不参与反推，手动日期也不拿来算', async () => {
        await withWorld((_f, A) => {
            A.addGame(1, { completedAt: at, playtime: 0, lastPlayed: 0 });
            A.addGame(2, { completedAt: null, playtime: 600, lastPlayed: at });
        }, async ({ card, open, store }) => {
            await open();
            store.setManualTime(1, 1200);
            store.setManualDate(2, at);
            await open();
            assert.deepEqual([card(1).clearMin, needsClearTime(card(1))], [null, false]);
            assert.equal(withClearTime(card(1)).hoursKind, undefined, '用户填的时长不标「≤」');
            assert.deepEqual([card(2).clearMin, card(2).clearSource], [null, 'none']);
        });
    });

    it('蓝紫徽章：时长算到本体和 DLC 都打满，翻新从本体打满时涨起', async () => {
        const dlcAt = NOW - 2 * DAY;
        await withWorld((_f, A) => A.addGame(1, {
            sets: { base: 5, dlc: 2, dlcDone: false }, completedAt: at, playtime: 3000, lastPlayed: at + 10 * MIN,
        }), async ({ A, card, open, store }) => {
            await open();
            assert.deepEqual([card(1).allSets, card(1).clearMin], [false, 2990]);
            A.addGame(1, { sets: { base: 5, dlc: 2, dlcDone: true }, completedAt: dlcAt, playtime: 4000, lastPlayed: dlcAt + 5 * MIN });
            // 本体的解锁时间不变，只有 DLC 是新打的
            const list = A.personalList.bind(A);
            A.personalList = (id) => list(id).map((row, i) => (i < 5 ? { ...row, rtUnlocked: at - (4 - i) * 60 } : row));
            await open();
            assert.deepEqual([card(1).allSets, card(1).clearMin, card(1).clearBaseMin], [true, 3995, 2990]);
            const [change] = store.getState().upgrade.changes;
            assert.equal(change.from.clearMin, 2990);
            assert.equal(changesWithClearTime([change])[0].from.playtimeMin, 2990);
        });
    });
});

describe('C3 后台记录', () => {
    async function loadWatch(dir) {
        const source = fs.readFileSync(path.join(H.ROOT, 'plugin', 'src', 'clearwatch.js'), 'utf8');
        const file = path.join(dir, 'clearwatch.js');
        fs.writeFileSync(file, source.replaceAll('../../src/js/ac/', './'));
        return import(pathToFileURL(file).href);
    }

    it('解锁时记下时长；之后又玩很久再打开册子，也还是当时的数', async () => {
        await withWorld((_f, A) => A.addGame(1, { total: 3, unlocked: 2, completedAt: null, playtime: 600, lastPlayed: NOW - 60 * DAY }), async ({ A, card, open, dir, cache }) => {
            const { installClearWatch } = await loadWatch(dir);
            const handlers = {};
            let stopped = 0;
            const method = (name) => (fn) => { handlers[name.split('.').pop()] = fn; return { unregister: () => { stopped += 1; } }; };
            let clock = NOW - 20 * DAY;
            const stop = installClearWatch({ method, now: () => clock });
            const life = (bRunning) => handlers.RegisterForAppLifetimeNotifications({ unAppID: 1, bRunning });
            const unlock = (extra = {}) => handlers.RegisterForAchievementNotification({ unAppID: 1, nCurrentProgress: 1, nMaxProgress: 1, ...extra });

            life(true);
            clock += 30 * MIN;
            unlock({ nCurrentProgress: 3, nMaxProgress: 10 });
            assert.equal(cache.readUnlockSamples().size, 0, '进度提示不算解锁');
            clock += 60 * MIN;
            const completedAt = clock;
            unlock({ achievement: { bAchieved: true, rtUnlocked: completedAt } });
            assert.deepEqual(cache.readUnlockSamples().get(1), [[completedAt, 690]], '10 小时 + 这次的 90 分钟');
            clock += 5 * HOUR;
            life(false);
            unlock();
            assert.equal(cache.readUnlockSamples().get(1).length, 1, '游戏没在运行，不知道起点就不记');

            A.addGame(1, { total: 3, completedAt, playtime: 5000, lastPlayed: NOW - DAY });
            await open();
            assert.deepEqual([card(1).clearMin, card(1).clearSource], [690, 'unlock']);

            stop();
            assert.equal(stopped, 2);
        });
    });

    it('接口缺失时安静退回，不影响别的功能', async () => {
        await withWorld(null, async ({ dir }) => {
            const { installClearWatch } = await loadWatch(dir);
            assert.doesNotThrow(() => installClearWatch({ method: () => undefined })());
        });
    });

    it('记录有上限：只留最近解锁过的 60 款，每款 30 条', async () => {
        await withWorld(null, async ({ cache, store }) => {
            store.ensureAccountScope();
            for (let i = 0; i < 40; i += 1) cache.addUnlockSample(1, NOW + i * 100, 10 + i);
            assert.equal(cache.readUnlockSamples().get(1).length, 30);
            for (let id = 2; id <= 70; id += 1) cache.addUnlockSample(id, NOW, 10);
            const samples = cache.readUnlockSamples();
            assert.equal(samples.size, 60);
            assert.equal(samples.has(1), false, '最久没解锁过的先丢');
        });
    });

    it('换账号后互不可见', async () => {
        const fake = new H.FakeSteam();
        const A = fake.addAccount({ accountId: 42 });
        const B = fake.addAccount({ accountId: 77 });
        await withWorld(null, async ({ cache, store }) => {
            store.ensureAccountScope();
            cache.addUnlockSample(1, NOW, 10);
            fake.useAccount(B);
            store.ensureAccountScope();
            assert.equal(cache.readUnlockSamples().size, 0);
            fake.useAccount(A);
            store.ensureAccountScope();
            assert.equal(cache.readUnlockSamples().size, 1);
        }, fake);
    });
});

describe('C4 显示', () => {
    const card = (extra) => ({ appid: 1, playtimeMin: 9000, playtimeSource: 'api', source: 'client-cache', ...extra });

    it('算得出的换成全成就时长；推不出的保留总时长并标记；外部账号的卡不动', () => {
        const known = card({ clearMin: 3000, clearSource: 'estimate' });
        assert.deepEqual([withClearTime(known).playtimeMin, withClearTime(known).hoursKind], [3000, 'clear']);
        assert.equal(withClearTime(known), withClearTime(known), '同一张卡给同一个对象，不会触发重装');
        const unknown = withClearTime(card({ clearMin: null, clearSource: 'none' }));
        assert.deepEqual([unknown.playtimeMin, unknown.hoursKind], [9000, 'upper']);
        const pending = card({ clearMin: null, clearSource: 'pending' });
        assert.equal(withClearTime(pending), pending);
        const external = card({ source: 'external' });
        assert.equal(withClearTime(external), external);
    });

    it('设置：默认总时长，中文名和 id 都认，插件设置里的坏值退回默认', async () => {
        const storage = new Map();
        globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) };
        globalThis.window = globalThis;
        try {
            const { readReading, writeReading } = await ac('reading.js');
            assert.equal(readReading().hours, 'total');
            writeReading({ hours: 'clear' });
            assert.equal(readReading().hours, 'clear');
            writeReading({ hours: '总时长' });
            assert.equal(readReading().hours, 'total');

            const settings = await import(pathToFileURL(path.join(H.ROOT, 'plugin', 'src', 'settings.js')).href);
            const key = settings.OPTIONS.hours;
            assert.equal(settings.readOptions()[key], 'total');
            assert.equal(settings.writeOptions({ [key]: 'clear' })[key], 'clear');
            assert.equal(settings.writeOptions({ [key]: '乱写的' }) && settings.readOptions()[key], 'total');
        } finally {
            delete globalThis.window;
            delete globalThis.localStorage;
        }
    });
});

describe('C5 年度回顾', () => {
    const utc = (...date) => Date.UTC(...date) / 1000;
    /** 2025 年各月的时长（小时）：{ 月份: { appid: 小时 } } */
    const yearOf = (year, months) => Object.entries(months).map(([month, games]) => ({
        at: utc(year, month - 1, 1),
        games: Object.entries(games).map(([appid, hours]) => [Number(appid), hours * HOUR]),
    }));
    const at = utc(2025, 2, 20, 12);
    const bound = (input) => boundByReplay({ appid: 1, completedAt: at, ...input });

    /** 只有客户端 BinaryReader 里用到的那几个方法 */
    class Reader {
        constructor(bytes, start = 0, end = bytes.length) { Object.assign(this, { bytes, pos: start, end }); }
        varint() { let n = 0, scale = 1, byte; do { byte = this.bytes[this.pos++]; n += (byte & 127) * scale; scale *= 128; } while (byte > 127); return n; }
        nextField() { if (this.pos >= this.end) return false; const tag = this.varint(); this.field = Math.floor(tag / 8); this.wire = tag % 8; return true; }
        isEndGroup() { return this.wire === 4; }
        getFieldNumber() { return this.field; }
        readUint32() { return this.varint(); }
        readMessage(message, read) { const size = this.varint(), outer = this.end; this.end = this.pos + size; read(message, this); this.pos = this.end; this.end = outer; }
        skipField() { if (this.wire === 2) { const size = this.varint(); this.pos += size; } else this.varint(); }
    }
    const varint = (n) => { const out = []; for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128); return [...out, n]; };
    const field = (id, value) => (Array.isArray(value) ? [...varint(id * 8 + 2), ...varint(value.length), ...value] : [...varint(id * 8), ...varint(value)]);
    const encodeReply = (months) => field(1, [...field(1, 42), ...field(3, [
        ...field(1, field(1, 5)),
        ...months.flatMap(({ at: start, games }) => field(5, [
            ...field(1, start), ...field(2, field(1, 9)),
            ...games.flatMap(([appid, seconds]) => field(4, [...field(1, appid), ...field(2, [...field(1, seconds), ...field(20, 3)]), ...field(5, 7)])),
            ...field(6, field(1, 1)),
        ])),
    ])]);

    /** 给假客户端接上年度回顾：years 是 { 年份: 每月 }，返回请求过的年份 */
    function serveReplay(years) {
        const asked = [];
        class Message {
            constructor(Type) { this.body = new Type(); }
            static Init(Type) { return new Message(Type); }
        }
        const service = globalThis.MILLENNIUM_API.findModuleExport((value) => typeof value?.GetUserAchievements === 'function');
        const original = service.GetUserAchievements;
        service.GetUserAchievements = (transport, body) => (transport.SendMsg ? transport.SendMsg('Player.GetUserAchievements#1', Message.Init(Object), Object, {}) : original(transport, body));
        const SendMsg = async (name, message, Response) => {
            assert.equal(name, 'SaleFeature.GetUserYearInReview#1');
            const bytes = message.body.serializeBinary();
            const year = (bytes[10] & 127) | (bytes[11] << 7);
            asked.push(year);
            if (!years[year]) return { GetEResult: () => 2 };
            const body = new Response();
            Response.deserializeBinaryFromReader(body, new Reader(encodeReply(years[year])));
            return { GetEResult: () => 1, Body: () => body };
        };
        // 其它请求照旧走原来的假连接：只有 fetchReplay 会用到 SendMsg
        const withSend = { SendMsg };
        const getUser = service.GetUserAchievements;
        service.GetUserAchievements = (transport, body) => (transport === withSend ? original({}, body) : getUser(transport, body));
        globalThis.App.cm = { GetServiceTransport: () => withSend };
        return asked;
    }

    it('请求和回应的格式', async () => {
        assert.equal(Buffer.from(encodeRequest('76561197960265770', 2025)).toString('hex'), '092a0000000100100110e90f');
        const months = yearOf(2025, { 1: { 1: 10, 2: 0.5 }, 3: { 1: 100 } });
        class Message { constructor(Type) { this.body = new Type(); } static Init(Type) { return new Message(Type); } }
        const service = { GetUserAchievements: (transport) => transport.SendMsg('x', Message.Init(Object)) };
        const transport = { SendMsg: async (_n, _m, Response) => {
            const body = Response.deserializeBinaryFromReader(new Response(), new Reader(encodeReply(months)));
            return { GetEResult: () => 1, Body: () => body };
        } };
        assert.deepEqual(await fetchReplay({ service, transport, steamid: '76561197960265770', year: 2025 }), months);
        await assert.rejects(fetchReplay({ service: { GetUserAchievements() {} }, transport, steamid: '1', year: 2025 }), /消息格式/);
    });

    it('当年的回顾 12 月 15 日才有', () => {
        assert.deepEqual([Date.UTC(2026, 11, 14), Date.UTC(2026, 11, 15), Date.UTC(2027, 0, 2)].map(latestReplayYear), [2025, 2026, 2026]);
    });

    it('扣掉打满之后各月的时长；当月玩得少就采用，玩得多只给上限', () => {
        const input = { playtime: 100 * 60, lastPlayed: utc(2025, 7, 10) };
        const little = bound({ ...input, replay: new Map([[2025, yearOf(2025, { 2: { 1: 38 }, 3: { 1: 2 }, 5: { 1: 50 }, 8: { 1: 10 } })]]) });
        assert.deepEqual(little, { max: 40 * 60, gap: 120 });
        assert.deepEqual(resolveClear({ completedAt: at, live: input, bound: little }), { minutes: 2400, source: 'replay' });
        const much = bound({ ...input, replay: new Map([[2025, yearOf(2025, { 2: { 1: 10 }, 3: { 1: 30 }, 5: { 1: 60 } })]]) });
        assert.deepEqual(resolveClear({ completedAt: at, live: input, bound: much }), { minutes: null, source: 'none', max: 2400 });
    });

    it('回顾没覆盖到的日子计入误差：12 月下半、2022 年以前、没取到的年份', () => {
        const replay = new Map([[2025, yearOf(2025, { 2: { 1: 40 }, 5: { 1: 50 } })]]);
        // 100 小时里有 10 小时不在回顾里，只要中间隔着空档，就不知道是打满之前还是之后玩的
        assert.equal(bound({ playtime: 6000, lastPlayed: utc(2025, 4, 9), replay }).gap, 0);
        assert.equal(bound({ playtime: 6000, lastPlayed: utc(2025, 11, 20), replay }).gap, 600);
        assert.equal(bound({ playtime: 6000, lastPlayed: utc(2026, 5, 1), replay }).gap, 600);
        assert.equal(bound({ playtime: 6000, lastPlayed: utc(2025, 4, 9), completedAt: utc(2019, 5, 1), replay }).max, 600, '2022 年以前打满的也能收紧上限');
        assert.equal(bound({ playtime: 6000, lastPlayed: utc(2025, 4, 9), replay: new Map() }), null);
        assert.equal(bound({ appid: 9, playtime: 6000, lastPlayed: utc(2025, 4, 9), replay }), null, '回顾里没有这款');
    });

    it('月界附近两边都算进误差，不会把上限算低', () => {
        const replay = new Map([[2025, yearOf(2025, { 3: { 1: 20 }, 4: { 1: 6 }, 5: { 1: 30 } })]]);
        const input = { playtime: 56 * 60, lastPlayed: utc(2025, 4, 9), replay };
        assert.deepEqual(bound({ ...input, completedAt: utc(2025, 2, 31, 20) }), { max: 26 * 60, gap: 26 * 60 });
        assert.deepEqual(bound({ ...input, completedAt: utc(2025, 3, 1, 5) }), { max: 26 * 60, gap: 26 * 60 });
    });

    it('推不出来的卡取回顾重算一次，存下来不再请求；别的卡不动', async () => {
        await withWorld((_f, A) => {
            A.addGame(1, { completedAt: at, playtime: 6000, lastPlayed: utc(2025, 7, 10) });
            A.addGame(2, { completedAt: at, playtime: 6000, lastPlayed: utc(2025, 7, 10) });
            A.addGame(3, { completedAt: at, playtime: 600, lastPlayed: at + 5 * MIN });
        }, async ({ A, card, open, store, cache }) => {
            const asked = serveReplay({ 2025: yearOf(2025, { 2: { 1: 38, 2: 10 }, 3: { 1: 2, 2: 30 }, 5: { 1: 60, 2: 60 } }) });
            await open();
            assert.deepEqual(asked, [], '打开册子本身不请求');
            assert.deepEqual([card(1).clearSource, withClearTime(card(1)).playtimeMin], ['none', 6000]);
            await store.refineClearTimes();
            cache.flushWrites();
            const years = Array.from({ length: latestReplayYear() - 2024 }, (_, i) => 2025 + i);
            assert.deepEqual(asked, years);
            assert.deepEqual([card(1).clearMin, card(1).clearSource], [2400, 'replay']);
            assert.deepEqual([card(2).clearMin, card(2).clearSource, card(2).clearMax], [null, 'none', 2400]);
            const shown = withClearTime(card(2));
            assert.deepEqual([shown.playtimeMin, shown.hoursKind], [2400, 'upper'], '上限也收紧了');
            assert.equal(card(3).clearMin, 595);
            assert.match(store.getDiagnostics(), /回顾 1 .*推不出 1.*年度回顾 2025✓/);

            play(A, 2, { playtime: 9000, lastPlayed: NOW });
            await open();
            await store.refineClearTimes();
            assert.deepEqual(asked, years, '取到的不再请求，没取到的一天后再试');
            assert.deepEqual([card(1).clearMin, card(2).clearMax], [2400, 2400], '之后再玩，上限也不会变大');
        });
    });

    it('没有推不出来的卡、或者请求失败时，什么都不变', async () => {
        await withWorld((_f, A) => A.addGame(1, { completedAt: at, playtime: 600, lastPlayed: at + 5 * MIN }), async ({ open, store }) => {
            const asked = serveReplay({});
            await open();
            await store.refineClearTimes();
            assert.deepEqual(asked, []);
        });
        await withWorld((_f, A) => A.addGame(1, { completedAt: at, playtime: 6000, lastPlayed: utc(2025, 7, 10) }), async ({ card, open, store }) => {
            await open();
            await store.refineClearTimes();
            assert.deepEqual([card(1).clearSource, card(1).clearMax], ['none', 6000], '客户端没有这个连接');
            serveReplay({});
        });
    });
});
