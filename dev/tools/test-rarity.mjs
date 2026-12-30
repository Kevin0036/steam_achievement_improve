/** 全球解锁率取不到时的补救：LOK Digital（2207440）的真实成就表，假时钟推进，不真等。 */
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const theme = process.env.AC_THEME_ROOT || path.join(root, 'millennium/themes/AchievementCollection');
const moduleUrl = (file) => pathToFileURL(path.resolve(theme, 'src/js/ac', file)).href;

const MINUTE = 60000, HOUR = 60 * MINUTE;
const LOK = 2207440;
/** 2026-12-29 从 Steam 取的：内部编号从 256 起，最低 17.2%，所以应该是 20 个银杯 */
const LOK_ROWS = [
    ['LOK', '98.9'], ['TLAK', '92.0'], ['TA', '82.8'], ['BE', '60.2'], ['LOLO', '40.5'], ['ABA', '24.3'], ['GRIVA', '30.4'],
    ['X', '71.9'], ['ONION', '27.4'], ['?', '35.3'], ['MONUMENTS', '24.7'], ['OLKO', '30.7'], ['W', '18.4'], ['ARROWS', '21.3'],
    ['100%', '17.2'], ['DAILY', '26.5'], ['LOOP', '37.2'], ['OVERLOAD', '22.6'], ['EARLY_TA', '29.6'], ['EARLY_LOLO', '21.4'],
].map(([internal_name, player_percent_unlocked], i) => ({ internal_name, internal_key: 256 + i, player_percent_unlocked }));

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 29, 4) });
const disk = new Map();
globalThis.localStorage = {
    get length() { return disk.size; }, key: (i) => [...disk.keys()][i] ?? null,
    getItem: (key) => disk.get(key) ?? null, setItem: (key, value) => disk.set(key, String(value)), removeItem: (key) => disk.delete(key),
};
globalThis.SteamClient = { Apps: {} };
globalThis.opener = {};
let apps = [];
globalThis.appStore = { get allApps() { return apps; }, GetAppOverviewByAppID: (id) => apps.find((app) => app.appid === id) };
const progress = new Map();
globalThis.appAchievementProgressCache = { m_achievementProgress: { mapCache: progress } };
const store = await import(moduleUrl('store.js'));
const cache = await import(moduleUrl('cache.js'));

let asked = [], schema, rates, connected, unlocks, askedWho;
const reply = (achievements, code = 1) => ({ GetEResult: () => code, Body: () => ({ toObject: () => ({ achievements }) }) });
const withoutRates = () => LOK_ROWS.map(({ player_percent_unlocked, ...row }) => row);
const rateRows = () => LOK_ROWS.map((row) => ({ internal_key: row.internal_key, player_percent_unlocked: Number(row.player_percent_unlocked) }));
const ownRows = (rows) => rows.map((row) => ({ internal_key: row.internal_key, unlocked: true, unlock_time: 1 }));
const silent = () => new Promise(() => {});

function setup(ids = [LOK], { progressOf = () => ({}) } = {}) {
    store.dispose(); cache.clearAll(); disk.clear(); asked = []; connected = true;
    schema = async () => reply(LOK_ROWS); rates = null; unlocks = async () => reply(ownRows(LOK_ROWS)); askedWho = [];
    apps = ids.map((appid) => ({ appid, display_name: `Game ${appid}` }));
    progress.clear();
    for (const id of ids) progress.set(id, { total: 20, unlocked: 20, all_unlocked: true, ...progressOf(id) });
    const seconds = Math.floor(Date.now() / 1000);
    opener.SteamClient = { Apps: { GetMyAchievementsForApp: async () => ({ result: 1, data: {
        rgAchievements: LOK_ROWS.map((row, i) => ({ strID: row.internal_name, flAchieved: 0, bAchieved: true, rtUnlocked: seconds - 9000 + i })),
    } }) } };
    const transport = {};
    opener.App = { cm: { GetServiceTransport: () => (connected ? transport : null) }, GetCurrentUser: () => ({ strSteamID: '76561198000000000' }) };
    const service = {
        GetGameAchievements: async (_t, { appid }) => { asked.push(appid); return schema(appid); },
        GetUserAchievements: async (_t, { steamid }) => { askedWho.push(steamid); return unlocks(steamid); },
        GetGlobalAchievementPercentages: async (_t, { appid }) => (rates ? rates(appid) : reply([], 2)),
    };
    opener.MILLENNIUM_API = { findModuleByExport: (match) => (match(service) ? { service } : undefined) };
}
/** 把假时钟往前推，每一小步都让出去，等请求链走完 */
async function pass(ms, step = 200) {
    for (let left = ms; left > 0; left -= step) {
        mock.timers.tick(Math.min(step, left));
        for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
    }
}
async function open(ms = 3000) { store.load(); await pass(ms); }
async function close(ms) { store.pause(); await pass(400); mock.timers.tick(ms); }
const card = (id = LOK) => store.getState().cards.find((item) => item.appid === id);
const cups = (id) => { const { rare, common, unrated } = card(id); return [rare ?? null, common ?? null, unrated]; };
const failure = () => cache.readFailures().get(`rarity:${LOK}`);

test('LOK Digital 的真实成就表：20 个银杯，没有问号', async () => {
    setup(); await open();
    assert.deepEqual(cups(), [0, 20, 0]);
});

test('成就表没带解锁率：当场改问 Steam 成就页用的接口', async () => {
    setup(); schema = async () => reply(withoutRates()); rates = () => reply(rateRows());
    await open();
    assert.deepEqual(cups(), [0, 20, 0]);
    assert.equal(failure(), undefined);
});

test('只缺一部分时只补缺的；备用接口里没带数字的按 0.1% 算（和 Steam 一致）', async () => {
    setup();
    schema = async () => reply(LOK_ROWS.map((row, i) => (i < 2 ? { ...row, player_percent_unlocked: '' } : row)));
    rates = () => reply(rateRows().map((row, i) => (i === 0 ? { internal_key: row.internal_key } : { ...row, player_percent_unlocked: i === 1 ? 92 : 1 })));
    await open();
    assert.deepEqual(cups(), [1, 19, 0]);
});

test('成就表超时或报错，解锁率接口数目对得上：照样分得出金银', async () => {
    for (const broken of [silent, async () => reply([], 2)]) {
        setup(); schema = broken; rates = () => reply(rateRows());
        await open(12000);
        assert.deepEqual(cups(), [0, 20, 0]);
    }
});

test('只有解锁率、数目又对不上：不猜，保持问号', async () => {
    setup(); schema = async () => reply([], 2); rates = () => reply(rateRows().slice(1));
    await open();
    assert.deepEqual(cups(), [null, null, 20]);
});

test('整张表都没有数字：不当成 0.1%，隔几小时再问，不再等 7 天', async () => {
    setup(); schema = async () => reply(withoutRates());
    rates = () => reply(rateRows().map(({ internal_key }) => ({ internal_key })));
    await open();
    assert.deepEqual(cups(), [null, null, 20]);
    assert.equal(failure().reason, 'no-rates');
    assert.ok(failure().retryAt - Date.now() <= 6 * HOUR);
    schema = async () => reply(LOK_ROWS); asked = [];
    await close(HOUR); await open();
    assert.equal(asked.length, 0, '冷却期内重开不重复问');
    await close(6 * HOUR); await open();
    assert.deepEqual(cups(), [0, 20, 0]);
});

test('旧版留下的 7 天冷却，升级后第一次打开就作废', async () => {
    for (const reason of ['no-global-percentages', 'partial-global-percentages-v2']) {
        setup();
        cache.writeFailures(new Map([[`rarity:${LOK}`, { total: 20, reason, retryAt: Date.now() + 6 * 24 * HOUR }]]));
        await open();
        assert.deepEqual(cups(), [0, 20, 0], reason);
    }
});

test('打开时还没连上 Steam：不用关掉重开，连上后自己补齐', async () => {
    setup(); connected = false;
    await open(20000);
    assert.deepEqual(cups(), [null, null, 20]);
    assert.equal(failure(), undefined, '断网不记到游戏头上');
    connected = true;
    await pass(65000);
    assert.deepEqual(cups(), [0, 20, 0]);
});

test('断网时本地只有不带数字的旧表，也算断网，不等几小时', async () => {
    setup(); connected = false;
    opener.SteamClient.Apps.GetCachedAppDetails = async () => JSON.stringify([['achievementmap', {
        version: 5, data: JSON.stringify([[LOK, LOK_ROWS.map((row) => [row.internal_name, {}])]]),
    }]]);
    await open(); assert.equal(failure(), undefined);
    connected = true; await pass(65000);
    assert.deepEqual(cups(), [0, 20, 0]);
});

test('请求失败：开着册子 5 分钟后自动重试，间隔越来越长', async () => {
    setup(); schema = async () => reply([], 2);
    await open();
    assert.equal(asked.length, 1);
    await pass(5 * MINUTE + 10000, 5000);
    assert.equal(asked.length, 2);
    assert.equal(failure().tries, 2);
    assert.ok(failure().retryAt - Date.now() > 10 * MINUTE);
    schema = async () => reply(LOK_ROWS);
    await pass(15 * MINUTE + 10000, 5000);
    assert.deepEqual(cups(), [0, 20, 0]);
});

test('几款一直超时的游戏不再把后面的挡住', async () => {
    const stuck = [101, 102, 103, 104];
    setup([...stuck, LOK]);
    schema = async (id) => (id === LOK ? reply(LOK_ROWS) : silent());
    await open(33000); // 四款各等 8 秒，第一批的 30 秒用完，还没轮到最后一款
    assert.ok(!asked.includes(LOK));
    await close(10 * MINUTE); asked = [];
    await open();
    assert.equal(asked[0], LOK, '重开后没查过的排最前');
    assert.deepEqual(cups(), [0, 20, 0]);

    setup([...stuck, LOK]);
    schema = async (id) => (id === LOK ? reply(LOK_ROWS) : silent());
    await open(45000);
    assert.deepEqual(cups(), [0, 20, 0], '不关册子，歇几秒也会接着轮到');
});

test('卡很多：一次打开就能查完，不用反复开关', async () => {
    const many = Array.from({ length: 150 }, (_, i) => 1000 + i);
    setup([...many, LOK]);
    schema = async () => { await new Promise((resolve) => setTimeout(resolve, 600)); return reply(LOK_ROWS); };
    await open(200000);
    assert.equal(store.getState().cards.filter((item) => item.unrated > 0).length, 0);
    assert.equal(asked.length, 151, '每款只问一次');
});

test('关上册子就停：不再请求，重试定时器也撤掉', async () => {
    setup(); schema = async () => reply([], 2);
    await open(); await close(0);
    const before = asked.length;
    await pass(30 * MINUTE, 10000);
    assert.equal(asked.length, before);
});

test('用了成就集合的卡缺解锁率：几小时后重查成绩单，不等 30 天', async () => {
    const sets = { groups_total_base: 1, groups_completed_base: 1, groups_total_dlc: 1, groups_completed_dlc: 0, base_game_total: 20 };
    setup([LOK], { progressOf: () => sets }); schema = async () => reply(withoutRates());
    await open();
    assert.ok(card().sets); assert.equal(card().unrated, 20);
    schema = async () => reply(LOK_ROWS);
    await close(7 * HOUR); await open();
    assert.deepEqual(cups(), [0, 20, 0]);
});

test('诊断数据写明有几张没取到、为什么', async () => {
    setup([LOK, 7]); schema = async (id) => (id === LOK ? reply(withoutRates()) : reply([], 2));
    await open();
    assert.match(store.getDiagnostics(), /缺解锁率 no-rates 1 eresult-2 1|缺解锁率 eresult-2 1 no-rates 1/);
    setup(); await open();
    assert.doesNotMatch(store.getDiagnostics(), /缺解锁率/);
});

test('卡面底色只长期留自己的卡；借阅室里看过的别人的，下次打开自己的册子时清掉', async () => {
    disk.set('ac:v1:tone', JSON.stringify({ 10: [1, 0.1, 0.2], '10|/customimages/a.png': [2, 0.1, 0.2], 20: [3, 0.1, 0.2], 30: [4, 0.1, 0.2] }));
    const tone = await import(`${moduleUrl('tone.js')}?prune`);
    assert.equal(tone.pruneTones([]), 0, '自己的卡还没读到时不动');
    assert.equal(tone.pruneTones([10, 40]), 2);
    assert.deepEqual(Object.keys(JSON.parse(disk.get('ac:v1:tone'))), ['10', '10|/customimages/a.png']);
    assert.equal(tone.peekTone(20), null);
});

/* 成就表和打满时的总数对不上。两款都是真机上出过问号的，数目照 Steam 的成就表 */
const ME = '76561198000000000', FRIEND = '76561198000000007';
const rowsOf = (n, extra = {}, from = 0) => Array.from({ length: n }, (_, i) => ({
    internal_name: `A${from + i}`, internal_key: from + i, groupid: 0, archived: false, player_percent_unlocked: i === 0 ? '4.2' : '50', ...extra,
}));
/** 4160210：本体 57 个，后来出的 DLC 又带 29 个 */
const WITH_DLC = [...rowsOf(57), ...rowsOf(29, { groupid: 1, player_percent_unlocked: '1.5' }, 57)];
/** 2950410：39 个里有 1 个归档了，早就拿到它的人总数仍是 39 */
const WITH_ARCHIVED = [...rowsOf(38), ...rowsOf(1, { archived: true, player_percent_unlocked: '50' }, 38)];
const trophies = async (total, steamid) => {
    const { requestGlobalAchievements } = await import(moduleUrl('datasource.js'));
    const { computeRarityCounts } = await import(moduleUrl('model.js'));
    const pending = requestGlobalAchievements(4160210, { expectedTotal: total, steamid });
    await pass(9000);
    const { rare, common, unrated } = computeRarityCounts(await pending, total) ?? {};
    return [rare, common, unrated];
};

test('好友打满本体、成就表里还有 DLC：查的是好友的记录，57 个都分得出金银', async () => {
    setup(); schema = async () => reply(WITH_DLC);
    unlocks = async (who) => reply(who === FRIEND ? ownRows(WITH_DLC.slice(0, 57)) : []);
    assert.deepEqual(await trophies(57, FRIEND), [1, 56, 0]);
    assert.deepEqual(askedWho, [FRIEND]);
});

test('好友的记录看不到、超时、或 DLC 也打了几个：只按本体集合算', async () => {
    for (const answer of [async () => reply([], 15), silent, async () => reply(ownRows(WITH_DLC.slice(0, 60)))]) {
        setup(); schema = async () => reply(WITH_DLC); unlocks = answer;
        assert.deepEqual(await trophies(57, FRIEND), [1, 56, 0]);
    }
});

test('打满的成就里有后来归档的：不少算那一个', async () => {
    for (const answer of [async () => reply(ownRows(WITH_ARCHIVED)), async () => reply([], 15)]) {
        setup(); schema = async () => reply(WITH_ARCHIVED); unlocks = answer;
        assert.deepEqual(await trophies(39, FRIEND), [1, 38, 0]);
    }
    setup(); schema = async () => reply(WITH_ARCHIVED);
    assert.deepEqual(await trophies(38, FRIEND), [1, 37, 0]);
    assert.deepEqual(askedWho, [], '数目本来就对得上，不多问一次');
});

test('怎么数都对不上：不猜，保持问号；不给编号时查自己的', async () => {
    setup(); schema = async () => reply(rowsOf(86)); unlocks = async () => reply(ownRows(rowsOf(50)));
    assert.deepEqual(await trophies(57), [0, 0, 57]);
    assert.deepEqual(askedWho, [ME]);
});

test.after(() => { store.dispose(); mock.timers.reset(); });
