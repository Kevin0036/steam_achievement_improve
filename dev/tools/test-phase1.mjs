/**
 * 第一阶段回归测试（Node，无需 Steam、无需浏览器；数据全是合成的）。
 *
 *   node --test tools/test-phase1.mjs
 *   node --test --test-name-pattern="S3" tools/test-phase1.mjs      # 只跑一组
 *
 * 每个用例都在一份全新的模块图里跑真实的 store / datasource / cache（见 phase1-harness.mjs），
 * 只靠公开 API 观察：store.load / refresh / getState / subscribe、data.*、cache.*、
 * librarystyle.readVerifiedAllSets，以及 localStorage 里落下的键。不读产品内部变量。
 *
 * 分组（用例名前缀）：
 *   S0  公开 API 保持原状（旧版有的导出都还在，返回值的旧字段都还在）
 *   S1  零新增 ID 但状态校正
 *   S2  部分失败后下次只续失败的批
 *   S3  刷新：旧异步回写、同键清理
 *   S4  换账号
 *   S5  普通复核：日期保留同总数的稀有度
 *   S6  无日期、冷却中的新卡不等其他队列
 *   S7  全集合列表：权威降级（readVerifiedAllSets([]) = 当前账号的权威空列表）
 *
 * 产品还在改的时候，这里会有预期内的失败：失败信息写的是「期望什么」，对照修复进度看即可。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import * as H from './phase1-harness.mjs';

const { DAY, NOW } = H;

/* ── 共用：搭一个合成世界，跑完收拾干净 ──────────────────────────────────── */

async function withWorld(build, run) {
    const fake = new H.FakeSteam();
    const A = fake.addAccount({ accountId: 42, name: 'alpha' });
    build?.(fake, A);
    fake.install();
    const m = await H.loadModules();
    const releases = [];
    const ctx = {
        fake, A, m, store: m.store, data: m.data, cache: m.cache,
        /** 登记一个挂起点：收尾时一律放行，免得失败的用例把后台任务卡死 */
        hold() {
            const d = H.deferred();
            releases.push(d.resolve);
            return d;
        },
    };
    try {
        return await run(ctx);
    } finally {
        for (const release of releases) {
            try {
                release();
            } catch {
                /* 忽略 */
            }
        }
        try {
            m.store.dispose();
        } catch {
            /* 忽略 */
        }
        await H.tick(2);
        fake.uninstall();
    }
}

/** 等补日期的后台队列收工（最多 timeout） */
const settleDates = (store, timeout = 8000) => H.waitUntil(() => !store.getState().dates.running, { timeout });

/** 给 promise 加一道保险：超时当作没结算，避免预期内的失败把整个测试卡住 */
const settledWithin = async (promise, ms = 3000) => {
    let timer;
    const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve('timeout'), ms);
    });
    try {
        return await Promise.race([promise.then(() => 'settled', () => 'rejected'), timeout]);
    } finally {
        clearTimeout(timer);
    }
};

const sorted = (list) => [...list].sort((a, b) => a - b);

/** 只要 librarystyle（带一个最小的假 Steam 环境，window 指向 globalThis） */
async function withStyleOnly(run) {
    const fake = new H.FakeSteam();
    fake.addAccount({ accountId: 42, name: 'alpha' });
    fake.install();
    try {
        return await H.withWindow(async () => run(await H.loadLibraryStyle()));
    } finally {
        fake.uninstall();
    }
}
const T = { timeout: 60000 };

/* ═════════════════════════════════════════════════════════════════════════
 * S0  公开 API 保持原状：只许加，不许删
 *   清单取自修复前（v1.2.6）的导出；新增导出不算违规。
 * ═════════════════════════════════════════════════════════════════════════ */

describe('S0 公开 API 保持原状', () => {
    const PUBLIC = {
        store: ['accountsEnabled', 'addAccountSource', 'applyExternalAccounts', 'clearAllManualEntries', 'clearManualDate', 'clearManualEntry',
            'clearManualTime', 'dispose', 'ensureAccountId', 'ensureAccountScope', 'getAccountSources', 'getAllCards', 'getCurrentAccountId',
            'getDiagnostics', 'getHiddenAppids', 'getState', 'getVisibleCards', 'load', 'loadOwner', 'markIntroduced', 'markUpgraded', 'pause',
            'refresh', 'refreshAccountSources', 'removeAccountSource', 'removeExtraGame', 'scanOutsideGames', 'selectVisibleCards',
            'setAccountsEnabled', 'setDatesEnabled', 'setHiddenAppids', 'setManualDate', 'setManualTime', 'subscribe'],
        data: ['describeSource', 'ensureProgressCache', 'ensureServiceProgress', 'getAccountFingerprint', 'getCustomArt', 'getLibraryAssets',
            'getOverview', 'getOwner', 'getProgressEntry', 'getServiceProgressEntry', 'getServiceProgressStats', 'listLibraryApps',
            'probeAchievementsApi', 'readEffectiveProgress', 'readProgress', 'requestAchievementSets', 'requestAchievementSummary',
            'requestAchievements', 'requestCachedAchievements', 'requestGlobalAchievements', 'requestLibraryAssets', 'requestPlayedApps',
            'requestServiceProgress', 'requestServiceProgressBatch', 'requestUserAchievements', 'resetInFlight', 'resetProgressBootstrap',
            'resetServiceProgress', 'resolveAppNames'],
        cache: ['clearAll', 'flushWrites', 'readDates', 'readExtras', 'readFailures', 'readHidden', 'readManualDates', 'readManualTimes',
            'readPosition', 'readSets', 'readShelved', 'readState', 'readUpgraded', 'readYearSelections', 'setAccountScope', 'writeDates',
            'writeExtras', 'writeFailures', 'writeHidden', 'writeManualDates', 'writeManualTimes', 'writePosition', 'writeSets', 'writeShelved',
            'writeState', 'writeUpgraded', 'writeYearSelections'],
        librarystyle: ['ensureLibraryStyles', 'hydrateGameAchHeader', 'hydrateHorizonPill', 'hydrateMiniAchievements', 'installLibraryWindowHook',
            'observeLibraryDocument', 'readVerifiedAllSets', 'refreshLibraryStyles'],
    };

    it('store / datasource / cache / librarystyle 旧版有的导出都还在，而且还是函数', T, async () => {
        await withWorld(null, async ({ m }) => {
            const style = await H.withWindow(() => H.loadLibraryStyle());
            const modules = { store: m.store, data: m.data, cache: m.cache, librarystyle: style };
            const missing = [];
            for (const [name, list] of Object.entries(PUBLIC)) {
                for (const key of list) if (typeof modules[name][key] !== 'function') missing.push(`${name}.${key}`);
            }
            assert.deepEqual(missing, [], `这些公开导出不见了或不再是函数：${missing.join(', ')}`);
        });
    });

    it('readVerifiedAllSets 签名不变：可不传参，返回 Set', T, async () => {
        await withStyleOnly(async (style) => {
            assert.equal(typeof style.readVerifiedAllSets, 'function');
            assert.ok(style.readVerifiedAllSets() instanceof Set);
            assert.ok(style.readVerifiedAllSets([]) instanceof Set);
            assert.ok(style.readVerifiedAllSets(null) instanceof Set);
        });
    });

    it('ensureServiceProgress 的返回值保留旧字段：ok / attempted / added / count', T, async () => {
        const build = (_fake, A) => {
            A.addGame(1, { name: '哨兵', total: 3, unlocked: 1 });
            A.addGame(2, { name: 'G2', total: 4, unlocked: 4, local: false, service: true });
        };
        await withWorld(build, async ({ data }) => {
            const result = await data.ensureServiceProgress();
            assert.equal(typeof result.ok, 'boolean');
            assert.ok(Array.isArray(result.attempted));
            assert.ok(Array.isArray(result.added));
            assert.equal(typeof result.count, 'number');
            assert.equal(result.ok, true);
            assert.deepEqual(result.added, [2], '2 不在本地缓存里，是新增的');
        });
    });

    it('store.getState() 保留旧字段（phase / cards / dates / intro / upgrade / summary）', T, async () => {
        await withWorld((_fake, A) => A.addGame(3, { name: 'G3', total: 2, unlocked: 2 }), async ({ store }) => {
            await store.load();
            const state = store.getState();
            for (const key of ['phase', 'cards', 'dates', 'intro', 'upgrade', 'summary', 'syncing', 'fromCache', 'waitingForSource']) {
                assert.ok(key in state, `getState() 缺少 ${key}`);
            }
            assert.ok(Array.isArray(state.intro.appids) && typeof state.intro.ready === 'boolean');
            assert.ok(state.dates.unavailable instanceof Set);
        });
    });
});

/* ═════════════════════════════════════════════════════════════════════════
 * S1  零新增 ID 但状态校正
 *
 * 服务端返回的 appid 全都已经在本地 mapCache 里（added 为空），但其中几条的结论和本地不一样：
 * 本地缓存是旧的。卡册必须按校正后的进度重新判定，不能因为「没有新 ID」就沿用校正前的判定。
 * ═════════════════════════════════════════════════════════════════════════ */

describe('S1 零新增 ID 但状态校正', () => {
    const build = (_fake, A) => {
        // X：本地说 9/10，服务端说 10/10 → 应该进册
        A.addGame(901, { name: 'X 本地过期（差一个）', total: 10, unlocked: 10, local: { unlocked: 9, percentage: 90, all_unlocked: false }, service: true });
        // Y：本地说 5/5 打满，服务端说游戏加了成就 5/6 → 应该退出
        A.addGame(902, { name: 'Y 新增了成就', total: 6, unlocked: 5, local: { total: 5, unlocked: 5, percentage: 100, all_unlocked: true }, service: true });
        // Z：两边一致，打满
        A.addGame(903, { name: 'Z 没变', total: 4, unlocked: 4, service: true });
        // W：两边一致，没打完
        A.addGame(904, { name: 'W 没打完', total: 9, unlocked: 2, service: true });
    };

    it('前提：服务端返回的 appid 都已在本地缓存里（所以没有新增 ID）', T, async () => {
        await withWorld(build, async ({ A, store, fake }) => {
            for (const id of A.service.keys()) assert.ok(A.local.has(id), `${id} 本地缓存里应该已经有`);
            await store.load();
            assert.ok(fake.calls.service.length >= 1, '应该请求过服务端进度');
        });
    });

    it('本地「差一个」、服务端「已打满」：卡片出现，总数取服务端的', T, async () => {
        await withWorld(build, async ({ store }) => {
            await store.load();
            const card = H.cardOf(store.getState(), 901);
            assert.ok(card, '901 应该已经进册（服务端校正为全成就）');
            assert.equal(card.total, 10);
        });
    });

    it('本地「已打满」、服务端「游戏新增了成就」：卡片退出册子', T, async () => {
        await withWorld(build, async ({ store }) => {
            await store.load();
            assert.equal(H.cardOf(store.getState(), 902), null, '902 已经不是全成就，不该留在册子里');
        });
    });

    it('校正后的册子正好是 {X, Z}，没打完的游戏不进册', T, async () => {
        await withWorld(build, async ({ store }) => {
            await store.load();
            assert.deepEqual(H.cardIds(store.getState()), [901, 903]);
        });
    });

    it('全部请求成功之后再次打开：不重复请求服务端进度', T, async () => {
        await withWorld(build, async ({ store, fake }) => {
            await store.load();
            await settleDates(store);
            const before = fake.calls.service.length;
            await store.load({ silent: true });
            assert.equal(fake.calls.service.length, before, '第二次打开不该再问服务端');
            assert.deepEqual(H.cardIds(store.getState()), [901, 903], '再次打开后册子仍是校正后的结果');
        });
    });
});

/* ═════════════════════════════════════════════════════════════════════════
 * S2  部分失败：下次只续失败的批
 * ═════════════════════════════════════════════════════════════════════════ */

describe('S2 服务端进度部分失败后续传', () => {
    const COUNT = 250; // 加上哨兵共 251 款 → 100 / 100 / 51 三批
    const COMPLETE = [2005, 2105, 2205];
    const build = (_fake, A) => {
        // 哨兵：只在本地缓存里，让 mapCache 非空（数据源就绪）
        A.addGame(1, { name: '哨兵', total: 3, unlocked: 1 });
        for (let i = 0; i < COUNT; i += 1) {
            const id = 2000 + i;
            A.addGame(id, { name: `G${id}`, total: 5, unlocked: COMPLETE.includes(id) ? 5 : 1, local: false, service: true });
        }
    };

    for (const mode of ['fail', 'throw']) {
        it(`第二批${mode === 'fail' ? '返回 EResult 失败' : '抛错'}：再次打开只请求这一批，之后不再请求`, T, async () => {
            await withWorld(build, async ({ fake, data, store }) => {
                fake.onService(({ n }) => (n === 2 ? mode : undefined));
                await store.load();
                await settleDates(store);

                const first = fake.calls.service.slice();
                assert.ok(first.length >= 3, `应该分 3 批请求，实际 ${first.length} 次`);
                const failed = first[1].appids;
                assert.equal(failed.length, 100, '第二批应该有 100 个 appid');
                for (let i = 0; i < COUNT; i += 1) {
                    const id = 2000 + i;
                    const entry = data.getServiceProgressEntry(id);
                    assert.equal(entry != null, !failed.includes(id), `${id}：失败批没有结果，成功批有结果`);
                }

                await store.load({ silent: true });
                await settleDates(store);
                const retried = new Set(fake.serviceAppids(first.length));
                assert.deepEqual(sorted(retried), sorted(failed), '再次打开只该补失败的那一批，成功的批不重新请求');

                for (let i = 0; i < COUNT; i += 1) {
                    assert.ok(data.getServiceProgressEntry(2000 + i), `${2000 + i} 补齐后应该有服务端进度`);
                }
                assert.deepEqual(H.cardIds(store.getState()), COMPLETE, '补齐后三款全成就都在册子里');

                const total = fake.calls.service.length;
                await store.load({ silent: true });
                assert.equal(fake.calls.service.length, total, '全部补齐之后不再请求');
            });
        });
    }

    it('一批都没成功（连续失败）：下次打开重新请求全部，不是跳过', T, async () => {
        await withWorld(build, async ({ fake, store, A }) => {
            let failing = true;
            fake.onService(() => (failing ? 'fail' : undefined));
            await store.load();
            await settleDates(store);
            const before = fake.calls.service.length;
            failing = false;

            await store.load({ silent: true });
            await settleDates(store);
            const asked = new Set(fake.serviceAppids(before));
            for (const id of A.apps.keys()) assert.ok(asked.has(id), `${id} 应该在第二次打开时被请求`);
            assert.deepEqual(H.cardIds(store.getState()), COMPLETE);
        });
    });
});

/* ═════════════════════════════════════════════════════════════════════════
 * S3  刷新：旧异步回写、同键清理
 * ═════════════════════════════════════════════════════════════════════════ */

describe('S3 刷新后的旧异步结果', () => {
    const stale = (appid, total) => ({ appid, total, unlocked: 0, percentage: 0, all_unlocked: false, cache_time: NOW - 100 * DAY });

    const buildService = (_fake, A) => {
        A.addGame(1, { name: '哨兵', total: 3, unlocked: 1 });
        A.addGame(301, { name: 'N1', total: 10, unlocked: 10, local: false, service: true });
        A.addGame(302, { name: 'N2', total: 4, unlocked: 1, local: false, service: true });
    };

    it('刷新前发出的服务端请求迟到：不会写进刷新后的进度快照', T, async () => {
        await withWorld(buildService, async ({ fake, data, hold }) => {
            const old = hold();
            fake.onService(({ n }) => (n === 1 ? old.promise.then(() => ({ rows: [stale(301, 3), stale(399, 2)] })) : undefined));

            const p1 = data.ensureServiceProgress();
            assert.ok(await H.waitUntil(() => fake.calls.service.length === 1), '旧请求应该已经发出');
            data.resetServiceProgress(); // 手动刷新
            const r2 = await data.ensureServiceProgress();
            assert.ok(r2.count >= 2, `刷新后的请求应该拿到数据，实际 ${JSON.stringify(r2)}`);
            assert.equal(data.getServiceProgressEntry(301)?.total, 10, '刷新后的数据在');

            old.resolve(); // 旧回应迟到
            await settledWithin(p1);
            await H.tick(5);
            const entry = data.getServiceProgressEntry(301);
            assert.equal(entry?.total, 10, '迟到的旧回应不能把 301 改回 total=3');
            assert.equal(entry?.unlocked, 10);
            assert.equal(data.getServiceProgressEntry(399), null, '迟到的旧回应里的其他行也不能混进来');
        });
    });

    it('旧请求收尾时不清掉刷新后新请求的「进行中」标记（同键清理）', T, async () => {
        await withWorld(buildService, async ({ fake, data, hold }) => {
            const holds = new Map();
            fake.onService(({ n }) => {
                const d = hold();
                holds.set(n, d);
                return d.promise;
            });

            const p1 = data.ensureServiceProgress(); // 请求 1（旧）
            assert.ok(await H.waitUntil(() => fake.calls.service.length === 1));
            data.resetServiceProgress();
            const p2 = data.ensureServiceProgress(); // 请求 2（新）
            assert.ok(await H.waitUntil(() => fake.calls.service.length === 2));

            holds.get(1).resolve('fail'); // 旧请求先（失败）收尾：收尾逻辑不能顺手清掉新请求的标记
            await settledWithin(p1);
            await H.tick(5);

            const p3 = data.ensureServiceProgress(); // 新请求还在飞：应该并入它，而不是再发一次
            await H.tick(5);
            assert.equal(fake.calls.service.length, 2, '新请求仍在进行中，不该再发第三次请求');

            holds.get(2).resolve();
            await Promise.all([p2, p3]);
            assert.equal(data.getServiceProgressEntry(301)?.total, 10);
        });
    });

    it('刷新后同一个 appid 的个人成就请求：旧任务收尾不会删掉新任务的去重键', T, async () => {
        await withWorld((_fake, A) => A.addGame(7, { name: 'G7', total: 3, unlocked: 3 }), async ({ fake, data, hold }) => {
            const holds = new Map();
            fake.onPersonal(({ n, appid }) => {
                if (appid !== 7) return undefined;
                const d = hold();
                holds.set(n, d);
                return d.promise;
            });

            const r1 = data.requestAchievements(7); // 旧
            assert.ok(await H.waitUntil(() => fake.calls.personal.length === 1));
            data.resetInFlight(); // 手动刷新
            const r2 = data.requestAchievements(7); // 新（排在串行队列里等旧的）
            holds.get(1).resolve();
            await settledWithin(r1);
            assert.ok(await H.waitUntil(() => fake.calls.personal.length === 2), '新请求应该接着发出');

            const r3 = data.requestAchievements(7); // 新请求还在飞：应该共用它
            await H.tick(5);
            holds.get(2).resolve();
            await settledWithin(Promise.all([r2, r3]), 3000);
            await H.tick(5);
            assert.equal(fake.calls.personal.length, 2, '同一个 appid 同时只该有一个在途请求（旧 + 新 = 2 次，不该有第 3 次）');
        });
    });

    it('刷新时旧一轮加载的迟到结果被丢弃，册子以刷新后的数据为准', T, async () => {
        const build = (_fake, A) => {
            A.addGame(1, { name: '哨兵', total: 3, unlocked: 1 });
            A.addGame(801, { name: 'R1', total: 10, unlocked: 10 });
            A.addGame(802, { name: 'R2', total: 5, unlocked: 5 });
        };
        await withWorld(build, async ({ fake, store, cache, hold }) => {
            const gate = hold();
            // 旧一轮复核 801 时拿到的是一份残缺列表（只解锁 3 个）；刷新后的复核拿到完整列表
            const partial = Array.from({ length: 10 }, (_, i) => ({ strID: `A${i}`, bAchieved: i < 3, rtUnlocked: i < 3 ? NOW - 1000 : 0, flAchieved: 0 }));
            fake.onPersonal(({ n, appid }) => (appid === 801 && n === 1 ? gate.promise.then(() => ({ list: partial })) : undefined));

            const first = store.load();
            assert.ok(await H.waitUntil(() => fake.calls.personal.includes(801)), '旧一轮应该已经在复核 801');
            const refreshing = store.refresh();
            gate.resolve();
            await Promise.all([first, refreshing]);
            await settleDates(store);

            assert.deepEqual(H.cardIds(store.getState()), [801, 802], '刷新后 801 应该在册子里');
            cache.flushWrites();
            const saved = cache.readState();
            assert.deepEqual(sorted((saved?.cards ?? []).map((card) => card.appid)), [801, 802], '落盘的快照也应该是刷新后的结果');
        });
    });
});

/* ═════════════════════════════════════════════════════════════════════════
 * S4  换账号
 * ═════════════════════════════════════════════════════════════════════════ */

describe('S4 换账号', () => {
    // 账号专属的 appid 用大数，方便在落盘的 JSON 里直接搜
    const A_ONLY_SERVICE = 70001;
    const A_ONLY_LOCAL = 70002;
    const B_ONLY_SERVICE = 80001;
    const B_ONLY_LOCAL = 80002;

    const build = (fake, A) => {
        A.addGame(A_ONLY_SERVICE, { name: 'A 服务端', total: 6, unlocked: 6, local: false, service: true });
        A.addGame(A_ONLY_LOCAL, { name: 'A 本地', total: 8, unlocked: 8 });
        const B = fake.addAccount({ accountId: 77, name: 'beta' });
        B.addGame(B_ONLY_SERVICE, { name: 'B 服务端', total: 7, unlocked: 7, local: false, service: true });
        B.addGame(B_ONLY_LOCAL, { name: 'B 本地', total: 9, unlocked: 9 });
    };
    const accountsOf = (fake) => {
        const [A, B] = [...fake.accounts.values()];
        return { A, B };
    };

    it('A 打开后切到 B 再打开：册子是 B 的，请求用 B 的 steamid，A 的服务端数据不留在 B 名下', T, async () => {
        await withWorld(build, async ({ fake, store, data }) => {
            const { A, B } = accountsOf(fake);
            fake.useAccount(A);
            await store.load();
            await settleDates(store);
            assert.deepEqual(H.cardIds(store.getState()), [A_ONLY_SERVICE, A_ONLY_LOCAL]);

            fake.useAccount(B);
            await store.load();
            await settleDates(store);
            assert.deepEqual(H.cardIds(store.getState()), [B_ONLY_SERVICE, B_ONLY_LOCAL], '册子应该是 B 的');
            assert.ok(fake.calls.service.some((call) => call.steamid === B.steamid), '应该用 B 的 steamid 请求过服务端进度');
            assert.equal(data.getServiceProgressEntry(A_ONLY_SERVICE), null, 'A 的服务端进度不能留到 B 名下');
        });
    });

    it('切到 B 的加载过程中，任何一次状态都不露出 A 的卡片', T, async () => {
        await withWorld(build, async ({ fake, store }) => {
            const { A, B } = accountsOf(fake);
            fake.useAccount(A);
            await store.load();
            await settleDates(store);

            fake.useAccount(B);
            const rec = H.recordStates(store, (state) => ({ ids: H.cardIds(state), phase: state.phase }));
            await store.load();
            await settleDates(store);
            rec.off();
            const leaked = rec.log.filter((item) => item.state.ids.some((id) => id === A_ONLY_SERVICE || id === A_ONLY_LOCAL));
            assert.equal(leaked.length, 0, `这些状态里还带着 A 的卡片：${JSON.stringify(leaked.map((item) => [item.reason, item.state.ids]))}`);
        });
    });

    it('A 的服务端请求还没回来就切到 B：A 迟到的回应不污染 B', T, async () => {
        await withWorld(build, async ({ fake, store, data, hold }) => {
            const { A, B } = accountsOf(fake);
            const gate = hold();
            fake.onService(({ n }) => (n === 1 ? gate.promise : undefined));

            fake.useAccount(A);
            const loadA = store.load();
            assert.ok(await H.waitUntil(() => fake.calls.service.length === 1), 'A 的请求应该已经发出');

            fake.useAccount(B);
            const loadB = store.load();
            await H.tick(10);
            gate.resolve(); // A 的回应迟到（按 A 的 steamid 返回 A 的行）
            await Promise.all([settledWithin(loadA, 8000), settledWithin(loadB, 8000)]);
            await settleDates(store);

            assert.ok(fake.calls.service.some((call) => call.steamid === B.steamid), 'B 应该发出自己的服务端请求，不能借用 A 在途的那一个');
            assert.equal(data.getServiceProgressEntry(A_ONLY_SERVICE), null, 'A 的行不能写进 B 的快照');
            assert.deepEqual(H.cardIds(store.getState()), [B_ONLY_SERVICE, B_ONLY_LOCAL]);
        });
    });

    it('缓存按账号隔离：A 的数据只落在 A 的键下，切到 B 时 A 待写的内容不会写到 B 名下', T, async () => {
        await withWorld(build, async ({ fake, store, cache }) => {
            const { A, B } = accountsOf(fake);
            fake.useAccount(A);
            await store.load(); // 这时 A 的状态 / 日期 / 失败记录可能还在合并写入队列里
            fake.useAccount(B);
            await store.load();
            await settleDates(store);
            cache.flushWrites();

            const scoped = (account) => fake.keys(`ac:v1:${account.fingerprint}:`).map((key) => [key, fake.storage.get(key)]);
            const mentions = (account, id) => scoped(account).some(([, raw]) => new RegExp(`\\b${id}\\b`).test(raw));
            assert.ok(mentions(A, A_ONLY_LOCAL), 'A 的键下应该有 A 的卡');
            assert.ok(mentions(B, B_ONLY_LOCAL), 'B 的键下应该有 B 的卡');
            assert.ok(!mentions(B, A_ONLY_LOCAL) && !mentions(B, A_ONLY_SERVICE), 'B 的键下不能出现 A 的卡');
            assert.ok(!mentions(A, B_ONLY_LOCAL) && !mentions(A, B_ONLY_SERVICE), 'A 的键下不能出现 B 的卡');
        });
    });

    it('全集合事件带着账号作用域，切到 B 之后不再出现 A 的列表', T, async () => {
        const buildSets = (fake, A) => {
            build(fake, A);
            A.addGame(70100, { name: 'A 蓝紫', sets: { base: 4, dlc: 3, dlcDone: true } });
        };
        await withWorld(buildSets, async ({ fake, store }) => {
            const { A, B } = accountsOf(fake);
            fake.useAccount(A);
            await store.load();
            await settleDates(store);
            const own = fake.events.filter((event) => event.type === 'ac:sets-updated');
            assert.ok(own.length >= 1, 'A 有蓝紫徽章，应该发出过全集合事件');
            assert.ok(own.every((event) => event.detail.scope === A.fingerprint), `事件应该带 A 的作用域 ${A.fingerprint}`);
            assert.deepEqual(own.at(-1).detail.allSets, [70100]);

            const mark = fake.events.length;
            fake.useAccount(B);
            await store.load();
            await settleDates(store);
            const after = fake.events.slice(mark).filter((event) => event.type === 'ac:sets-updated');
            for (const event of after) {
                assert.equal(event.detail.scope, B.fingerprint, '切换之后发出的事件必须是 B 的');
                assert.ok(!event.detail.allSets.includes(70100), 'B 的列表里不能有 A 的蓝紫游戏');
            }
        });
    });
});

/* ═════════════════════════════════════════════════════════════════════════
 * S5  普通复核：日期保留同总数的稀有度
 * ═════════════════════════════════════════════════════════════════════════ */

describe('S5 普通复核写日期缓存', () => {
    const CHECK_AT = NOW - 5 * DAY;
    const OLD_AT = NOW - 200 * DAY;
    const FETCHED = Date.now() - 2 * DAY * 1000; // 稀有度刚取过，不会触发 30 天轮换刷新

    /** 先把日期缓存写好，再打开册子；返回 'client' 那一刻的卡，和之后落盘的日期缓存 */
    async function open(entry, { game = {} } = {}) {
        const build = (_fake, A) => {
            A.addGame(1, { name: '哨兵', total: 3, unlocked: 1 });
            A.addGame(1101, { name: '被复核的卡', total: 10, unlocked: 10, completedAt: CHECK_AT, ...game });
        };
        return withWorld(build, async ({ fake, A, store, cache }) => {
            store.ensureAccountScope();
            if (entry) {
                cache.writeDates(new Map([[1101, entry]]));
                cache.flushWrites();
            }
            const rec = H.recordStates(store, (state) => H.cardOf(state, 1101));
            await store.load();
            const card = rec.last('client');
            rec.off();
            await settleDates(store);
            cache.flushWrites();
            return { card, finalCard: H.cardOf(store.getState(), 1101), dates: cache.readDates().get(1101) ?? null, fake, A };
        });
    }

    it('没有旧缓存：用复核得到的日期，稀有度待取（unrated = 总数）', T, async () => {
        const { card } = await open(null);
        assert.equal(card?.completedAt, CHECK_AT);
        assert.equal(card?.rare, null);
        assert.equal(card?.unrated, 10);
    });

    it('旧缓存同总数、有稀有度、没有日期：补上复核的日期，稀有度和取回时间原样保留', T, async () => {
        const entry = { completedAt: null, rare: 3, common: 7, unrated: 0, total: 10, fetchedAt: FETCHED };
        const { card, dates } = await open(entry);
        assert.equal(card?.completedAt, CHECK_AT, '日期应该用复核的结果');
        assert.deepEqual([card?.rare, card?.common, card?.unrated], [3, 7, 0], '同总数的稀有度要保留');
        assert.equal(card?.rarityFetchedAt, FETCHED);
        assert.equal(dates?.completedAt, CHECK_AT, '日期缓存也该落下日期');
        assert.deepEqual([dates?.rare, dates?.common, dates?.unrated, dates?.fetchedAt], [3, 7, 0, FETCHED], '日期缓存里的稀有度不能被复核清掉');
    });

    it('同总数且复核日期更晚：更新日期，保留已有的稀有度', T, async () => {
        const entry = { completedAt: OLD_AT, rare: 4, common: 6, unrated: 0, total: 10, fetchedAt: FETCHED };
        const { card, dates } = await open(entry);
        assert.equal(card?.completedAt, CHECK_AT);
        assert.deepEqual([card?.rare, card?.common, card?.unrated], [4, 6, 0]);
        assert.deepEqual([dates?.completedAt, dates?.rare, dates?.common, dates?.fetchedAt], [CHECK_AT, 4, 6, FETCHED]);
    });

    it('同总数且复核记录更早：不回退已知日期，不清除稀有度', T, async () => {
        const entry = { completedAt: CHECK_AT, rare: 4, common: 6, unrated: 0, total: 10, fetchedAt: FETCHED };
        const { card, dates } = await open(entry, { game: { completedAt: OLD_AT } });
        assert.equal(card?.completedAt, CHECK_AT);
        assert.deepEqual([dates?.completedAt, dates?.rare, dates?.common, dates?.fetchedAt], [CHECK_AT, 4, 6, FETCHED]);
    });

    it('旧缓存总数不同（游戏加了成就又打满）：旧稀有度作废，日期用复核的结果', T, async () => {
        const entry = { completedAt: OLD_AT, rare: 4, common: 4, unrated: 0, total: 8, fetchedAt: FETCHED };
        const { card, dates } = await open(entry);
        assert.equal(card?.completedAt, CHECK_AT);
        assert.equal(card?.rare, null, '总数变了，旧的稀有度不能沿用');
        assert.equal(card?.unrated, 10);
        assert.equal(dates?.total, 10);
        assert.equal(dates?.completedAt, CHECK_AT);
    });
});

/* ═════════════════════════════════════════════════════════════════════════
 * S6  无日期、冷却中的新卡不等其他队列
 * ═════════════════════════════════════════════════════════════════════════ */

describe('S6 新卡的入册动画不等无关的补日期队列', () => {
    const FRESH = 1201; // 新卡
    const OLD = [1301, 1302, 1303]; // 早就在册子里、日期缺失，会进补日期队列
    const noDate = { completedAt: null };

    const build = (_fake, A) => {
        A.addGame(1, { name: '哨兵', total: 3, unlocked: 1 });
        A.addGame(FRESH, { name: '新卡', total: 5, unlocked: 5, ...noDate });
        for (const id of OLD) A.addGame(id, { name: `旧卡 ${id}`, total: 5, unlocked: 5, ...noDate });
    };

    /** 册子里已有 OLD；FRESH 是这次才出现的 */
    function prepare({ store, cache }, { coolFresh }) {
        store.ensureAccountScope();
        cache.writeShelved(OLD);
        if (coolFresh) {
            cache.writeFailures(new Map([[`date:${FRESH}`, { total: 5, reason: 'no-unlock-time', retryAt: Date.now() + 3600 * 1000 }]]));
        }
        cache.flushWrites();
    }

    it('新卡没有日期、日期查询在冷却中：不等其他卡的补日期队列，入册动画立刻就绪', T, async () => {
        await withWorld(build, async (ctx) => {
            const { fake, store, hold } = ctx;
            prepare(ctx, { coolFresh: true });
            const gate = hold();
            // 复核（第 1 次）正常返回；补日期（第 2 次起）的请求全部挂住，模拟「队列还在慢慢跑」
            fake.onPersonal(({ n }) => (n >= 2 ? gate.promise : undefined));

            await store.load();
            const state = () => store.getState();
            assert.deepEqual(state().intro.appids, [FRESH], '新卡应该在待入册名单里');
            assert.ok(await H.waitUntil(() => state().dates.running), '其他卡的补日期队列应该在跑');
            assert.ok(state().dates.unavailable.has(FRESH), '冷却中的新卡应该给出补日期入口');

            const ready = await H.waitUntil(() => state().intro.ready === true, { timeout: 1500 });
            assert.ok(ready, '新卡自己没有可等的日期，入册动画不该被其他卡的队列拖住');
            assert.equal(state().dates.running, true, '（此时其他卡的补日期队列仍在跑）');
        });
    });

    it('新卡有日期要取：入册动画等它自己的日期，但不等排在后面的其他卡', T, async () => {
        await withWorld(build, async (ctx) => {
            const { fake, store, hold } = ctx;
            prepare(ctx, { coolFresh: false });
            const gates = new Map();
            const gateFor = (appid) => {
                if (!gates.has(appid)) gates.set(appid, hold());
                return gates.get(appid);
            };
            // 补日期阶段（第 2 次起）每一款各挂各的，按需放行
            fake.onPersonal(({ n, appid }) => (n >= 2 ? gateFor(appid).promise : undefined));

            await store.load();
            const state = () => store.getState();
            assert.deepEqual(state().intro.appids, [FRESH]);
            assert.ok(await H.waitUntil(() => gates.has(FRESH)), '新卡应该排在补日期队列最前面');
            await H.sleep(300);
            assert.equal(state().intro.ready, false, '新卡自己的日期还没回来，入册动画要等');

            gateFor(FRESH).resolve(); // 新卡的请求结束（拿不到解锁时间，也算有结果）
            const ready = await H.waitUntil(() => state().intro.ready === true, { timeout: 3000 });
            assert.ok(ready, '新卡有结果之后就该就绪');
            assert.equal(state().dates.running, true, '（此时排在后面的旧卡队列仍在跑，没有被等）');
        });
    });
});

/* ═════════════════════════════════════════════════════════════════════════
 * S7  全集合列表：权威降级
 * ═════════════════════════════════════════════════════════════════════════ */

describe('S7 全集合列表的权威语义（librarystyle.readVerifiedAllSets）', () => {
    /** 搭好两个账号和各自的缓存，返回读取函数；每个用例拿到一份全新的 librarystyle 模块 */
    async function withStyle(seed, run) {
        const fake = new H.FakeSteam();
        const A = fake.addAccount({ accountId: 42, name: 'alpha' });
        const B = fake.addAccount({ accountId: 77, name: 'beta' });
        fake.install();
        const put = (key, payload) => fake.storage.set(key, JSON.stringify({ version: 1, ...payload }));
        const sets = (ids, allSets = true) => ({ entries: ids.map((id) => [id, { sig: 's', checkedAt: Date.now(), sets: { allSets } }]) });
        const state = (cards) => ({ cards });
        seed?.({ fake, A, B, put, sets, state });
        try {
            return await H.withWindow(async () => {
                const style = await H.loadLibraryStyle();
                return run({ fake, A, B, put, sets, state, read: (arg) => [...style.readVerifiedAllSets(arg)].sort((a, b) => a - b), style });
            });
        } finally {
            fake.uninstall();
        }
    }

    // 当前账号的缓存：集合成绩单里 11、12 是全集合，快照里 12 还留着旧的蓝紫标记（快照落盘比成绩单慢）
    const seedA = ({ A, put, sets, state }) => {
        put(`ac:v1:${A.fingerprint}:sets`, sets([11, 12]));
        put(`ac:v1:${A.fingerprint}:state`, state([{ appid: 12, allSets: true, source: 'client-cache' }]));
    };

    it('不传参数：读当前账号的集合成绩单，只算 allSets 为真的（无前缀的旧键不读）', T, async () => {
        await withStyle(({ A, put, sets, state }) => {
            put(`ac:v1:${A.fingerprint}:sets`, { entries: [...sets([11]).entries, ...sets([12], false).entries] });
            put('ac:v1:sets', sets([99])); // 无前缀的旧键：命中了账号作用域的键之后不再读
            put('ac:v1:state', state([{ appid: 98, allSets: true }]));
        }, async ({ read }) => {
            assert.deepEqual(read(), [11]);
        });
    });

    it('没有集合成绩单时：退回读卡片快照里的蓝紫卡（外部账号的卡、没完成全集合的不算）', T, async () => {
        await withStyle(({ A, put, state }) => {
            put(`ac:v1:${A.fingerprint}:state`, state([
                { appid: 13, allSets: true, source: 'client-cache' },
                { appid: 14, allSets: true, source: 'external' },
                { appid: 15, allSets: false },
            ]));
            put('ac:v1:state', state([{ appid: 98, allSets: true }]));
        }, async ({ read }) => {
            assert.deepEqual(read(), [13]);
        });
    });

    it('集合成绩单已经说某款不是全集合时：快照里残留的旧蓝紫标记不能把它读回来', T, async () => {
        await withStyle(({ A, put, sets, state }) => {
            put(`ac:v1:${A.fingerprint}:sets`, { entries: [...sets([11]).entries, ...sets([12], false).entries] });
            put(`ac:v1:${A.fingerprint}:state`, state([{ appid: 12, allSets: true, source: 'client-cache' }]));
        }, async ({ read }) => {
            assert.deepEqual(read(), [11], '12 已被成绩单降级，快照还没来得及更新，不该算数');
        });
    });

    it('传入 [] 表示当前账号的权威空列表：缓存里残留的全集合结论全部作废', T, async () => {
        await withStyle(seedA, async ({ read }) => {
            assert.deepEqual(read([]), [], '权威空列表应该读出空集合');
        });
    });

    it('权威空列表生效之后，不带参数的读取仍然是空（不被缓存里的旧结论翻回来）', T, async () => {
        await withStyle(seedA, async ({ read }) => {
            read([]);
            assert.deepEqual(read(), [], '心跳 / 水合时的无参读取不能把已降级的游戏又读回来');
        });
    });

    it('权威列表逐次降级：[11,12,13] → [11]，后来的列表完全取代之前的，缓存里的旧结论回不来', T, async () => {
        await withStyle(seedA, async ({ read }) => {
            assert.deepEqual(read([11, 12, 13]), [11, 12, 13]);
            assert.deepEqual(read([11]), [11], '12、13 被降级了，不能因为旧缓存里还写着 allSets 就留着');
            assert.deepEqual(read(), [11]);
        });
    });

    it('权威列表里的非法 appid 被丢弃（字符串数字按数字算）', T, async () => {
        await withStyle(null, async ({ read }) => {
            assert.deepEqual(read(['12', 12.5, -1, 0, Number.NaN, 'x', null, 13, 4294967296]), [12, 13]);
        });
    });

    it('传 null / undefined 不算权威列表：不清掉已有的权威结果', T, async () => {
        await withStyle(null, async ({ read }) => {
            read([11]);
            assert.deepEqual(read(null), [11]);
            assert.deepEqual(read(undefined), [11]);
        });
    });

    it('换账号：A 的权威列表不带到 B', T, async () => {
        await withStyle(({ B, put, sets }) => put(`ac:v1:${B.fingerprint}:sets`, sets([21])), async ({ fake, A, B, read }) => {
            fake.useAccount(A);
            assert.deepEqual(read([11]), [11]);
            fake.useAccount(B);
            assert.deepEqual(read(), [21], 'B 只该看到自己缓存里的全集合，不能带上 A 的 11');
            assert.deepEqual(read([]), [], 'B 的权威空列表也不能被 A 的结果影响');
        });
    });

    it('换账号再换回来：B 的权威空列表不影响 A 缓存里的结论', T, async () => {
        await withStyle(seedA, async ({ fake, A, B, read }) => {
            fake.useAccount(B);
            assert.deepEqual(read([]), []);
            fake.useAccount(A);
            assert.deepEqual(read(), [11, 12], 'A 没有收到过权威列表，仍按自己的缓存读');
        });
    });

    it('端到端：蓝紫徽章降级后，store 发出的空列表盖过快照里还没来得及更新的旧蓝紫卡', T, async () => {
        const build = (_fake, A) => {
            A.addGame(5001, { name: '全集合游戏', sets: { base: 4, dlc: 3, dlcDone: true } });
        };
        await withWorld(build, async ({ fake, A, store, cache }) => {
            const stateKey = `ac:v1:${A.fingerprint}:state`;
            await store.load();
            await settleDates(store);
            cache.flushWrites();
            const events = () => fake.events.filter((event) => event.type === 'ac:sets-updated');
            assert.deepEqual(events().at(-1)?.detail.allSets, [5001], '第一次打开：5001 是蓝紫徽章');
            const staleState = fake.storage.get(stateKey);
            assert.ok(/"allSets":true/.test(staleState ?? ''), '快照里记着 5001 是蓝紫');

            // 游戏又出了新的 DLC 集合、玩家没买：进度指纹不变，要靠成绩单过期重查才会退回蓝徽章
            const game = A.games.get(5001);
            game.sets.dlcDone = false;
            game.unlocked = game.sets.base;
            const sets = cache.readSets();
            for (const [id, entry] of sets) sets.set(id, { ...entry, checkedAt: Date.now() - 4 * DAY * 1000 });
            cache.writeSets(sets);
            cache.flushWrites();
            const mark = fake.events.length;
            await store.load();
            await settleDates(store);

            const later = fake.events.slice(mark).filter((event) => event.type === 'ac:sets-updated');
            assert.ok(later.length >= 1, '降级之后应该发出新的全集合列表');
            assert.deepEqual(later.at(-1).detail.allSets, [], '降级后的权威列表是空的');
            assert.equal(later.at(-1).detail.scope, A.fingerprint);

            // 快照落盘有延迟：库内样式读到的还是降级前的旧快照，权威列表必须压过它
            fake.storage.set(stateKey, staleState);
            await H.withWindow(async () => {
                const style = await H.loadLibraryStyle();
                assert.deepEqual([...style.readVerifiedAllSets(later.at(-1).detail.allSets)], [], '蓝紫徽章已降级，库内样式不该再认它');
                assert.deepEqual([...style.readVerifiedAllSets()], [], '之后的无参读取也一样');
            });
        });
    });
});
