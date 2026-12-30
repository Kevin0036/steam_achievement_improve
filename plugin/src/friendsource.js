/**
 * 好友功能要用的客户端数据，都从这里读。
 *
 * 只读、只问 Valve：在线状态来自客户端内存里的好友列表，动态和成就进度经客户端已有的连接查询。
 * 好友的任何数据都只留在本机，不上传。
 */

import { getApp, getFriendStore, getMillenniumApi, getSteamClientMethod } from '../../src/js/ac/env.js';
import { getLibraryAssets, getOverview, requestAchievementSets, requestGlobalAchievements } from '../../src/js/ac/datasource.js';
import { buildArt, classify, computeRarityCounts, summarizeSets } from '../../src/js/ac/model.js';
import { encodeFields, nested, readFields, sendRaw } from '../../src/js/ac/rawservice.js';

const TIMEOUT_MS = 12000;
const STEAM_ID_BASE = 76561197960265728n;
const CDN = 'https://shared.steamstatic.com/store_item_assets/';
/** CUserNews_Event.eventtype 与请求里的 filterflags：成就解锁都是 2 */
const NEWS_ACHIEVEMENT = 2;
const NEWS_FLAG_ACHIEVEMENT = 2;

export const steamIdOf = (accountId) => String(STEAM_ID_BASE + BigInt(accountId));
export const accountOf = (steamId) => String(BigInt.asUintN(32, BigInt(steamId)));

const limit = (promise, label, ms = TIMEOUT_MS) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout-${label}`)), ms);
    Promise.resolve(promise).then(resolve, reject).finally(() => clearTimeout(timer));
});

function findService(method) {
    try {
        const api = getMillenniumApi();
        const match = (value) => value && typeof value[method] === 'function';
        return api?.findModuleExport?.(match)
            ?? Object.values(api?.findModuleByExport?.(match) ?? {}).find(match) ?? null;
    } catch {
        return null;
    }
}

const transportOf = () => getApp()?.cm?.GetServiceTransport?.() ?? null;
export const selfId = () => getApp()?.GetCurrentUser?.()?.strSteamID ?? null;

/* ── 好友列表 ───────────────────────────────────────────────────────────── */

function readFriend(friend, favorites) {
    const persona = friend?.persona;
    if (!persona || friend.is_friend === false || !(Number(friend.accountid) > 0)) return null;
    const id = String(friend.accountid);
    const online = Boolean(persona.is_online);
    const playing = online && Boolean(persona.is_ingame);
    const appid = playing ? Number(persona.m_unGamePlayedAppID) || 0 : 0;
    return {
        id,
        name: (friend.has_nickname && friend.nickname) || persona.m_strPlayerName || '',
        avatar: persona.avatar_url_medium || persona.avatar_url || '',
        online,
        appid,
        // 非 Steam 游戏没有 appid，用它自己的编号区分
        gameKey: playing ? String(appid || persona.m_gameid || '') : '',
        game: playing ? persona.GetCurrentGameName?.() || persona.m_strGameExtraInfo || '' : '',
        favorite: favorites.has(friend.accountid),
    };
}

/** 现在的好友一览；好友列表还没就绪时返回 null */
export function readFriends() {
    const store = getFriendStore();
    let list;
    try {
        list = store?.allFriends;
    } catch {
        return null;
    }
    if (!list?.length) return null;
    let favorites = new Set();
    try {
        favorites = new Set([...(store.favoriteFriends ?? [])].map((friend) => friend?.accountid));
    } catch { /* 没有收藏好友 */ }
    const out = [];
    for (const friend of list) {
        try {
            const row = readFriend(friend, favorites);
            if (row?.name) out.push(row);
        } catch { /* 这一位的资料还没载入 */ }
    }
    return out;
}

/** 打开和 TA 的聊天窗口 */
export function openChat(accountId) {
    const steamid = steamIdOf(accountId);
    const show = getSteamClientMethod('WebChat.ShowFriendChatDialog');
    if (show) return show(steamid);
    return getSteamClientMethod('URL.ExecuteSteamURL')?.(`steam://friends/message/${steamid}`);
}

/* ── 游戏名和封面 ───────────────────────────────────────────────────────── */

const artCache = new Map();

/** 好友玩的游戏我不一定有：库里没有的去商店接口取封面地址 */
async function storeArt(appid) {
    const service = findService('GetContentHubConfig');
    const transport = transportOf();
    if (!service?.GetItems || !transport) return null;
    const result = await limit(service.GetItems(transport, {
        ids: [{ appid }],
        context: { language: 'schinese', country_code: 'US' },
        data_request: { include_assets: true },
    }), 'items');
    if (result?.GetEResult?.() !== 1) return null;
    const item = result.Body().toObject().store_items?.[0];
    if (!item) return null;
    const assets = item.assets ?? {};
    const format = typeof assets.asset_url_format === 'string' ? assets.asset_url_format : '';
    const url = (file) => (file && format.includes('${FILENAME}') ? [CDN + format.replace('${FILENAME}', file)] : []);
    return {
        name: item.name || '',
        capsule: url(assets.library_capsule),
        hero: url(assets.library_hero),
        header: url(assets.header),
    };
}

/** @returns {Promise<{name: string, art: {capsule: string[], hero: string[], header: string[], logo: string[]}}>} */
export function gameArt(appid) {
    const id = Number(appid);
    if (artCache.has(id)) return artCache.get(id);
    const task = (async () => {
        const overview = getOverview(id);
        const art = buildArt(id, overview, overview ? getLibraryAssets(id) : null, null);
        if (overview) return { name: overview.display_name || '', art };
        const store = await storeArt(id).catch(() => null);
        // 没取到先用老地址顶着，下次再问
        if (!store) artCache.delete(id);
        // 库里没有的游戏，本机不会有它的封面，不去白试
        const online = (slot) => [...(store?.[slot] ?? []), ...art[slot].filter((url) => !url.startsWith('/assets/'))];
        return {
            name: store?.name ?? '',
            art: { capsule: online('capsule'), hero: online('hero'), header: online('header'), logo: online('logo') },
        };
    })();
    artCache.set(id, task);
    return task;
}

/**
 * 这位好友的成绩单：打满了多少个、几金几银、最后一个是什么时候解锁的。和自己的卡同一套口径。
 * @returns {Promise<{total: number, rare: number, common: number, unrated: number, at: number}|null>} 看不到或没打满是 null
 */
export async function requestFriendRecord(accountId, appid) {
    const sets = summarizeSets(await requestAchievementSets(appid, { steamid: steamIdOf(accountId) }));
    if (!sets?.base.complete || !sets.base.achieved) return null;
    const { achieved, rare, common, unrated } = sets.allSets ? sets.all : sets.base;
    return { total: achieved, rare, common, unrated, at: sets.base.completedAt ?? 0 };
}

/** 看不到成绩单时的退路：只按总数分几金几银 */
export async function gameTrophies(appid, total, accountId) {
    const data = await requestGlobalAchievements(appid, total > 0 ? { expectedTotal: total, steamid: steamIdOf(accountId) } : {});
    const count = total > 0 ? total : data?.rgAchievements?.length ?? 0;
    const trophies = computeRarityCounts(data, count) ?? { rare: 0, common: 0, unrated: count };
    return { total: count, ...trophies };
}

/* ── 好友动态与成就 ─────────────────────────────────────────────────────── */

/** CUserNews_GetUserNews_Response.news：谁、什么时候、在哪款游戏里解锁了成就 */
export function readNews(reader) {
    const events = [];
    const event = (r) => {
        const row = { type: 0, at: 0, actor: '', gameid: '', names: 0 };
        nested({
            1: (inner) => { row.type = inner.readUint32(); },
            2: (inner) => { row.at = inner.readUint32(); },
            3: (inner) => { row.actor = inner.readFixed64String(); },
            5: (inner) => { row.gameid = inner.readFixed64String(); },
            8: (inner) => { inner.readString(); row.names += 1; },
        })(r);
        events.push(row);
    };
    readFields(reader, { 1: event });
    return events;
}

export const encodeNewsRequest = ({ count, start, end }) => encodeFields([
    [1, count], [2, start], [3, end], [4, 'schinese'], [5, NEWS_FLAG_ACHIEVEMENT],
]);

/**
 * 一段时间里好友的成就动态，新的在前。
 * @returns {Promise<Array<{id: string, appid: number, at: number}>>}
 */
export async function requestUnlockNews({ start, end = 0, count = 100 }) {
    const service = findService('GetUserAchievements');
    const transport = transportOf();
    if (!service) throw new Error('no-service');
    if (typeof transport?.SendMsg !== 'function') throw new Error('offline');
    const events = await limit(sendRaw({
        service, transport, method: 'UserNews.GetUserNews#1',
        bytes: encodeNewsRequest({ count, start, end }), read: readNews, options: { ePrivilege: 1 },
    }), 'news');
    return (events ?? [])
        .filter((row) => row.type === NEWS_ACHIEVEMENT && row.actor && row.gameid)
        .map((row) => ({ id: accountOf(row.actor), appid: Number(BigInt(row.gameid) & 0xffffffn), at: row.at }));
}

/**
 * 一位好友在这几款游戏里打满了没有。
 * @returns {Promise<Map<number, {done: boolean, total: number}>>} 查不到的不在里面
 */
export async function requestFriendProgress(accountId, appids) {
    const service = findService('GetAchievementsProgress');
    const transport = transportOf();
    if (!service || !transport) throw new Error('offline');
    const result = await limit(service.GetAchievementsProgress(transport, {
        steamid: steamIdOf(accountId), appids, include_unvetted_apps: true,
    }), 'progress');
    const code = result?.GetEResult?.();
    if (code !== 1) throw new Error(`eresult-${code ?? 'none'}`);
    const out = new Map();
    for (const row of result.Body().toObject().achievement_progress ?? []) {
        const state = classify(row);
        if (state !== 'unknown') out.set(Number(row.appid), { done: state === 'complete', total: Number(row.total) });
    }
    return out;
}

/**
 * 逐款查的备用办法：和 Steam 游戏页上「和好友比成就」用的是同一个接口。
 * @returns {Promise<{done: boolean, total: number, at: number}|null>}
 */
export async function requestFriendAchievements(accountId, appid) {
    const ask = getSteamClientMethod('Apps.GetFriendAchievementsForApp');
    if (!ask) return null;
    const result = await limit(ask(String(appid), steamIdOf(accountId)), 'friend');
    const list = result?.result === 1 ? result.data?.rgAchievements : null;
    if (!Array.isArray(list) || !list.length) return null;
    return {
        done: list.every((row) => row?.bAchieved === true),
        total: list.length,
        at: Math.max(0, ...list.map((row) => Number(row?.rtUnlocked) || 0)),
    };
}
