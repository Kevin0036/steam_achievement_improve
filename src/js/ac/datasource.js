/**
 * 成就收藏册 · 数据层
 *
 * 这是整个项目**唯一**接触 Steam 数据的地方。展示层不认识任何 Steam API。
 *
 * ── 主数据源（第一层）：客户端内存里的成就进度缓存，只读 ─────────────────
 *   window.appAchievementProgressCache.m_achievementProgress.mapCache
 *
 *   注意是**两层**：管理器 → m_achievementProgress → mapCache。
 *   写成 appAchievementProgressCache.mapCache 会静默拿到 undefined，
 *   结果全部游戏都会变成「数据未知」。
 *
 *   ⚠️ 正常读取只碰 mapCache，不调用 GetAchievementProgress() / SaveCacheFile()。
 *      唯一例外：Steam 的缓存可能完全不存在，也可能只覆盖一部分库内游戏
 *      （它只在成就通知等时机刷新进度）。此时 ensureProgressCache() 会对
 *      mapCache 里缺失的库内游戏调用 GetAchievementProgress()，让 Steam 自己
 *      合并成一次批量请求并写回缓存；同一个 appid 在一次 Steam 会话里只排一次队。
 *
 * ── 全球完成率：Steam Player.GetGameAchievements 服务 ──────────────────
 *   通过客户端已有 CM 连接获取 player_percent_unlocked（0–100）。
 *   这张表没取到、或者没带解锁率时，改问 Player.GetGlobalAchievementPercentages
 *   （Steam 自己的成就页读解锁率用的就是它）。
 *   离线时只读已有 achievementmap（版本 5）作为兜底，不依赖预览服务。
 *
 * ── 完成日期（第三层）：按需、串行、限流 ─────────────────────────────────
 *   SteamClient.Apps.GetMyAchievementsForApp(appid) → data.rgAchievements
 *   使用 bAchieved 与 rtUnlocked（Unix 秒）取最后一个成就的解锁时间。
 *   此接口的 flAchieved 在真实客户端可能整批为 0，绝不用于全球完成率分类。
 *   注意这个接口只在主上下文的 SteamClient 上有，子窗口里的是删减版（见 env.getSteamClientMethod）。
 *
 *   约束：串行一次一个、按 appid 去重、8 秒超时。
 *         失败了本次运行里最多再试一次（store.js 隔 1.5 秒排到队尾），仍失败就留空，
 *         等下次启动 Steam 再说；取到的完成日期永久缓存，不会反复请求。
 */

import { DATA } from './selectors.js';
import { BASE_GROUP_ID, mergeProgress } from './model.js';
import { fetchReplay } from './yearreplay.js';
import {
    getAchievementCache,
    getApp,
    getMillenniumApi,
    getAppDetailsCache,
    getAppDetailsStore,
    getAppInfoStore,
    getAppStore,
    getFriendStore,
    getLoginStore,
    getSteamClientMethod,
} from './env.js';
import { log, waitFor, warn, tagged } from './utils.js';

const out = tagged('data');

/* ── 第一层：只读客户端缓存 ─────────────────────────────────────────────── */

/**
 * @returns {{status:'ready'|'not-ready', entries:Map<number, object>}}
 */
export function readProgress() {
    const manager = getAchievementCache();
    const progress = manager?.[DATA.progressField];

    // 铁律 2 的具体场景：异步 Init 未完成 / 版本号不匹配 / 读取失败，
    // 都会让 m_achievementProgress 是 undefined。这**不是**「没有全成就游戏」。
    if (!progress) return { status: 'not-ready', entries: new Map() };

    const raw = progress[DATA.progressMap];
    if (!raw) return { status: 'not-ready', entries: new Map() };

    let entries;
    try {
        // 运行时是真 Map（new Map(x.data.mapCache)）；文件镜像里是 [k, v] 数组。
        // 两种都接受，避免客户端实现细节变化时静默拿空数据。
        entries = raw instanceof Map ? new Map(raw) : new Map(raw);
    } catch (err) {
        warn('mapCache 结构异常，按数据未就绪处理', err);
        return { status: 'not-ready', entries: new Map() };
    }

    if (entries.size === 0) return { status: 'not-ready', entries };

    return { status: 'ready', entries };
}

export function getProgressEntry(appid) {
    // Avoid cloning the entire collection for a single lookup (notably for removed games).
    const raw = getAchievementCache()?.[DATA.progressField]?.[DATA.progressMap];
    const entries = typeof raw?.get === 'function' ? raw : readProgress().entries;
    return entries.get(appid) ?? entries.get(String(appid)) ?? null;
}

/* ── 服务端进度快照：一次性批量校准 ──────────────────────────────────────── */

/**
 * 本地 mapCache 只覆盖 Steam 最近刷新过的游戏，大量库内游戏没有条目。
 * Player.GetAchievementsProgress 就是 Steam 自己算「完美游戏」用的服务，
 * 一次可带多个 appid，返回 total / unlocked / all_unlocked / cache_time。
 * 拿到的结果只存在内存里与本地条合并（readEffectiveProgress），不改 Steam 缓存文件。
 */
const SERVICE_BATCH_SIZE = 100;
const SERVICE_TIMEOUT_MS = 8000;
const SERVICE_TOTAL_BUDGET_MS = 20000;

const serviceProgress = new Map();
const syncedIds = new Set();
let sessionScope;
let serviceEpoch = 0;
let bootstrapEpoch = 0;
let requestEpoch = 0;

// The shared JS context can outlive a Steam login. Check scope on reads too.
function ensureSession() {
    const scope = getAccountFingerprint();
    if (scope !== sessionScope) {
        sessionScope = scope;
        resetServiceProgress();
        resetProgressBootstrap();
        resetInFlight();
    }
    return scope;
}

function serviceGuard() {
    const scope = ensureSession();
    const epoch = serviceEpoch;
    return () => epoch === serviceEpoch && scope === getAccountFingerprint();
}
let serviceProgressSync = null;
let serviceProgressDone = false;
let serviceProgressUnavailable = false;
let serviceStats = { requested: 0, failed: 0, skipped: 0 };

/** 合并后的进度视图：本地缺条 / 过期时由服务端条目补上。 */
export function readEffectiveProgress() {
    ensureSession();
    const local = readProgress();
    if (serviceProgress.size === 0) return local;
    const entries = new Map(local.entries);
    for (const [appid, remote] of serviceProgress) {
        entries.set(appid, mergeProgress(entries.get(appid) ?? null, remote));
    }
    return {
        status: entries.size > 0 ? 'ready' : local.status,
        entries,
        localCount: local.entries.size,
        serviceCount: serviceProgress.size,
    };
}

/** 服务端原始条目（未经本地合并），用于诊断冲突 */
export function getServiceProgressEntry(appid) {
    ensureSession();
    return serviceProgress.get(Number(appid)) ?? null;
}

export function getServiceProgressStats() {
    ensureSession();
    return {
        count: serviceProgress.size,
        done: serviceProgressDone,
        unavailable: serviceProgressUnavailable,
        ...serviceStats,
    };
}

function progressCandidateAppids(retainedAppids) {
    const out = new Set();
    for (const app of listLibraryApps()) {
        if (Number.isFinite(app?.appid)) out.add(app.appid);
    }
    for (const appid of readProgress().entries.keys()) if (Number.isFinite(appid)) out.add(appid);
    for (const appid of retainedAppids) if (Number.isFinite(appid)) out.add(appid);
    return [...out];
}

function findProgressService() {
    try {
        const api = getMillenniumApi();
        const match = (value) => value && typeof value.GetAchievementsProgress === 'function';
        return api?.findModuleExport?.(match)
            ?? Object.values(api?.findModuleByExport?.(match) ?? {}).find(match)
            ?? null;
    } catch {
        return null;
    }
}

/** 把 GetAchievementsProgress 的一行写进内存快照；坏行返回 null。 */
function rememberServiceProgressRow(row) {
    const appid = Number(row?.appid);
    const total = Number(row?.total);
    if (!Number.isFinite(appid) || appid <= 0 || !Number.isFinite(total) || total <= 0) return null;
    const unlocked = Number(row.unlocked);
    const cacheTime = Number(row.cache_time);
    const percentage = Number(row.percentage);
    const entry = {
        appid,
        total,
        unlocked: Number.isFinite(unlocked) ? unlocked : null,
        all_unlocked: row.all_unlocked === true,
        cache_time: Number.isFinite(cacheTime) ? cacheTime : null,
        percentage: Number.isFinite(percentage) ? percentage : null,
        source: 'player-service',
    };
    // 成就集合（2026-10 起才有）：判全成就要看本体集合，这几项不能在白名单里丢掉
    for (const key of SET_PROGRESS_FIELDS) {
        const value = Number(row[key]);
        if (row[key] != null && Number.isFinite(value)) entry[key] = value;
    }
    serviceProgress.set(appid, entry);
    return entry;
}

/** GetAchievementsProgress 每行里和成就集合有关的字段（本地 mapCache 里是同样的名字） */
const SET_PROGRESS_FIELDS = ['groups_completed_base', 'groups_total_base', 'groups_completed_dlc', 'groups_total_dlc', 'base_game_total'];

/** 每批成功后记录覆盖范围，超时、失败和未开始的批次留给下轮。 */
export function ensureServiceProgress({ retainedAppids = [] } = {}) {
    const current = serviceGuard();
    if (serviceProgressSync) return serviceProgressSync;
    const appids = progressCandidateAppids(retainedAppids).filter(id => !syncedIds.has(id));
    if (!appids.length) {
        serviceProgressDone = true;
        return Promise.resolve({ ok: true, attempted: [], added: [], changed: [], pending: [], count: serviceProgress.size });
    }
    serviceProgressDone = false;
    const local = readProgress().entries;
    const stale = { ok: false, stale: true, added: [], count: 0 };
    let service, transport, steamid;
    try {
        service = findProgressService();
        transport = getApp()?.cm?.GetServiceTransport?.();
        steamid = getApp()?.GetCurrentUser?.()?.strSteamID;
    } catch { /* Steam 初始化期间可以暂时缺失 */ }
    serviceProgressUnavailable = !service || !transport || !steamid;
    if (serviceProgressUnavailable) {
        return Promise.resolve({ ok: false, attempted: [], added: [], pending: appids, count: serviceProgress.size, unavailable: true });
    }

    const task = (async () => {
        const deadline = Date.now() + SERVICE_TOTAL_BUDGET_MS;
        const added = [], changed = [], attempted = [];
        let failed = 0, succeeded = 0;
        for (let i = 0; i < appids.length; i += SERVICE_BATCH_SIZE) {
            if (!current()) return stale;
            const remaining = deadline - Date.now();
            if (remaining <= 0 || (!succeeded && failed >= 2)) break;
            const appidsBatch = appids.slice(i, i + SERVICE_BATCH_SIZE);
            attempted.push(...appidsBatch);
            try {
                const result = await withTimeout(
                    service.GetAchievementsProgress(transport, { steamid, appids: appidsBatch, include_unvetted_apps: true }),
                    Math.min(SERVICE_TIMEOUT_MS, remaining), 'GetAchievementsProgress',
                );
                if (!current()) return stale;
                const rows = result?.GetEResult?.() === 1 && result.Body().toObject().achievement_progress;
                if (!Array.isArray(rows)) { failed++; continue; }
                const batch = new Set(appidsBatch);
                for (const row of rows) {
                    const id = Number(row?.appid);
                    if (!batch.has(id)) continue;
                    const previous = mergeProgress(local.get(id), serviceProgress.get(id));
                    const entry = rememberServiceProgressRow(row);
                    if (!entry || mergeProgress(local.get(id), entry) === previous) continue;
                    changed.push(id);
                    if (!local.has(id)) added.push(id);
                }
                for (const id of appidsBatch) syncedIds.add(id);
                succeeded++;
            } catch (err) {
                if (++failed === 1) out.log('服务端成就进度请求失败', err);
            }
        }
        if (!current()) return stale;
        const pending = appids.filter(id => !syncedIds.has(id));
        const skipped = Math.ceil((appids.length - attempted.length) / SERVICE_BATCH_SIZE);
        serviceProgressDone = !pending.length;
        serviceStats = { requested: attempted.length, failed, skipped };
        return { ok: serviceProgressDone, attempted, added, changed, pending, count: serviceProgress.size, failed, skipped };
    })().finally(() => {
        if (serviceProgressSync === task) serviceProgressSync = null;
    });
    serviceProgressSync = task;
    return task;
}

export async function requestServiceProgress(appid) {
    const current = serviceGuard();
    const id = Number(appid);
    if (!Number.isFinite(id) || id <= 0) return null;
    if (serviceProgress.has(id)) return serviceProgress.get(id);
    try {
        const service = findProgressService();
        const transport = getApp()?.cm?.GetServiceTransport?.();
        const steamid = getApp()?.GetCurrentUser?.()?.strSteamID;
        if (!service || !transport || !steamid) return null;
        const result = await withTimeout(
            service.GetAchievementsProgress(transport, {
                steamid,
                appids: [id],
                include_unvetted_apps: true,
            }),
            SERVICE_TIMEOUT_MS,
            `GetAchievementsProgress(${id})`,
        );
        if (result?.GetEResult?.() !== 1) return null;
        const rows = result.Body().toObject().achievement_progress;
        const row = Array.isArray(rows) ? rows.find((item) => Number(item?.appid) === id) : null;
        if (!current()) return null;
        const entry = rememberServiceProgressRow(row);
        return entry && entry.appid === id ? entry : null;
    } catch (err) {
        out.log(`读取 ${id} 的服务端进度失败：${err?.message ?? err}`);
        return null;
    }
}

/**
 * 批量查询服务端进度（扫描库外游戏用）。已缓存的 appid 不再请求。
 * @returns {Promise<Map<number, object>>} 只包含拿得到进度的 appid
 */
export async function requestServiceProgressBatch(appids) {
    const current = serviceGuard();
    const ids = [...new Set((Array.isArray(appids) ? appids : [])
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0))];
    const missing = ids.filter((id) => !serviceProgress.has(id));

    if (missing.length > 0) {
        const service = findProgressService();
        const transport = getApp()?.cm?.GetServiceTransport?.();
        const steamid = getApp()?.GetCurrentUser?.()?.strSteamID;
        if (service && transport && steamid) {
            const startedAt = Date.now();
            for (let i = 0; i < missing.length; i += SERVICE_BATCH_SIZE) {
                if (!current()) return new Map();
                if (Date.now() - startedAt > SERVICE_TOTAL_BUDGET_MS) break;
                const chunk = missing.slice(i, i + SERVICE_BATCH_SIZE);
                try {
                    const result = await withTimeout(
                        service.GetAchievementsProgress(transport, {
                            steamid,
                            appids: chunk,
                            include_unvetted_apps: true,
                        }),
                        SERVICE_TIMEOUT_MS,
                        `GetAchievementsProgress(${chunk.length})`,
                    );
                    if (!current()) return new Map();
                    if (result?.GetEResult?.() !== 1) continue;
                    const rows = result.Body().toObject().achievement_progress;
                    if (Array.isArray(rows)) for (const row of rows) rememberServiceProgressRow(row);
                } catch (err) {
                    out.log(`批量读取服务端进度失败：${err?.message ?? err}`);
                }
            }
        }
    }

    if (!current()) return new Map();
    return new Map(
        ids.filter((id) => serviceProgress.has(id)).map((id) => [id, serviceProgress.get(id)]),
    );
}

export function resetServiceProgress() {
    serviceEpoch++;
    syncedIds.clear();
    serviceProgress.clear();
    serviceProgressSync = null;
    serviceProgressDone = false;
    serviceProgressUnavailable = false;
    serviceStats = { requested: 0, failed: 0, skipped: 0 };
}

/** 首次运行等待 Steam 建立缓存的最长时间 */
const CACHE_BOOTSTRAP_TIMEOUT_MS = 20000;
/** 已有部分缓存时，补齐缺失条目等待的最长时间（Steam 一次批量请求通常很快） */
const CACHE_TOPUP_TIMEOUT_MS = 8000;

let progressBootstrap = null;
/** 本次 Steam 会话里已经排过队的 appid：避免每次进入卡包都重复请求 */
const progressRequested = new Set();

/**
 * 补齐库内游戏的成就进度缓存。
 *
 * Steam 只在成就通知等时机刷新进度，所以 achievement_progress.json 只覆盖
 * 一部分库内游戏是常态。以前这里只要缓存里**有任何一条**就返回，缺失的
 * 游戏永远不会被请求，卡册因此少卡；现在按库内列表找出 mapCache 里没有的
 * appid，交给 Steam 自己的 GetAchievementProgress() 排队。
 *
 * 同一个 appid 在一次 Steam 会话里最多排一次队；手动刷新会清空这个记录。
 *
 * @returns {Promise<{attempted:number[], added:number[], toppedUp:number[], ready:boolean}>}
 *          attempted = 本次实际排队的 appid，added = 排队后出现在 mapCache 里的 appid，
 *          toppedUp = 本次 Steam 会话里所有补过缓存的 appid（条目可能晚到）
 */
export function ensureProgressCache({ retainedAppids = [], pending = null } = {}) {
    const scope = ensureSession();
    const epoch = bootstrapEpoch;
    const current = () => epoch === bootstrapEpoch && scope === getAccountFingerprint();
    const wantedIds = pending && new Set(pending);
    const before = readProgress();
    const retained = new Set([...retainedAppids].filter(Number.isFinite));
    const libraryAppids = [
        ...new Set([
            ...listLibraryApps().filter((app) => {
                if (retained.has(app?.appid)) return true;
                // 跳过明确的工具、DLC、原声等；保留未知类型、游戏和试玩版。
                const type = app?.app_type;
                if (Number.isInteger(type) && type > 0 && !(type & (1 | 8))) return false;
                const minutes = app?.minutes_playtime_forever;
                const lastPlayed = app?.rt_last_time_played;
                // Only exclude confirmed unplayed apps. Missing Steam fields are not zero.
                return !(Number.isFinite(minutes) && minutes <= 0 && Number.isFinite(lastPlayed) && lastPlayed <= 0);
            }).map((app) => app?.appid).filter(Number.isFinite),
            // Removed family-shared games may no longer have an overview at all.
            ...retained,
        ]),
    ];
    const missing = libraryAppids.filter(
        (appid) => (!wantedIds || wantedIds.has(appid)) && !before.entries.has(appid) && !progressRequested.has(appid),
    ).slice(0, SERVICE_BATCH_SIZE);
    const toppedUp = () => [...progressRequested];

    if (missing.length === 0) {
        return Promise.resolve({ attempted: [], added: [], toppedUp: toppedUp(), ready: before.status === 'ready' });
    }
    if (progressBootstrap) return progressBootstrap;

    const task = (async () => {
        let manager = getAchievementCache();
        if (!manager) {
            manager = await waitFor(() => !current() || getAchievementCache(), { timeout: 10000, interval: 150 });
        }
        if (!current() || !manager || typeof manager.GetAchievementProgress !== 'function') {
            return { attempted: [], added: [], toppedUp: toppedUp(), ready: false };
        }

        // Init() 完成前 m_CMInterface 是空的，此时排队会在 100ms 后抛错。
        if (!manager.CMInterface) {
            await waitFor(() => !current() || manager.CMInterface, { timeout: 10000, interval: 150 });
        }
        if (!current() || !manager.CMInterface) return { attempted: [], added: [], toppedUp: toppedUp(), ready: false };

        const attempted = [];
        for (const appid of missing) {
            try {
                manager.GetAchievementProgress(appid);
                attempted.push(appid);
                progressRequested.add(appid);
            } catch {
                // 单款失败不影响其余
            }
        }
        if (attempted.length === 0) {
            return { attempted, added: [], toppedUp: toppedUp(), ready: readProgress().status === 'ready' };
        }

        const wasReady = before.status === 'ready';
        out.log(
            wasReady
                ? `成就进度缓存缺少 ${attempted.length} 款库内游戏，向 Steam 请求补齐…`
                : `成就进度缓存未就绪，向 Steam 请求 ${attempted.length} 款游戏的进度…`,
        );

        const wanted = new Set(attempted);
        await waitFor(
            () => {
                if (!current()) return true;
                const raw = manager?.[DATA.progressField]?.[DATA.progressMap];
                const entries = typeof raw?.has === 'function' ? raw : readProgress().entries;
                for (const appid of wanted) if (!entries.has(appid)) return false;
                return true;
            },
            {
                timeout: wantedIds && wasReady ? 1500 : wasReady ? CACHE_TOPUP_TIMEOUT_MS : CACHE_BOOTSTRAP_TIMEOUT_MS,
                interval: 250,
            },
        );

        if (!current()) return { attempted, added: [], toppedUp: [], ready: false };
        const after = readProgress();
        const added = attempted.filter((appid) => after.entries.has(appid));
        out.log(
            added.length === attempted.length
                ? `成就进度缓存已补齐 ${added.length} 款游戏`
                : `补齐成就进度：${added.length}/${attempted.length} 款（其余可能没有成就数据）`,
        );
        return { attempted, added, toppedUp: toppedUp(), ready: after.status === 'ready' };
    })()
        .catch((err) => {
            warn('初始化 Steam 成就进度缓存失败', err);
            return { attempted: [], added: [], toppedUp: toppedUp(), ready: false };
        })
        .finally(() => {
            if (progressBootstrap === task) progressBootstrap = null;
        });

    progressBootstrap = task;
    return task;
}

/** 手动刷新时允许再试一次 */
export function resetProgressBootstrap() {
    bootstrapEpoch++;
    progressBootstrap = null;
    progressRequested.clear();
}

/* ── 游戏列表与美术资源 ─────────────────────────────────────────────────── */

export function listLibraryApps() {
    const store = getAppStore();
    const apps = store?.allApps;
    return Array.isArray(apps) ? apps : [];
}

export function getOverview(appid) {
    const store = getAppStore();
    try {
        return store?.GetAppOverviewByAppID?.(appid) ?? null;
    } catch {
        return null;
    }
}

// 当前 Steam 的详情接口把主视觉放在 strHeroURL，旧版使用相对路径 strHeroImage。
// 只提取本游戏的官方文件名和目录，让本机缓存和 CDN 使用同一份资源。
function normalizeLibraryAssets(appid, assets) {
    const url = assets?.strHeroURL;
    if (typeof url !== 'string') return assets ?? null;
    const path = url.split(/[?#]/, 1)[0];
    const prefix = '/clientassets/libraryhero/' + Number(appid) + '/';
    const base = path.startsWith(prefix) ? prefix : 'https://steamloopback.host' + prefix;
    if (!path.startsWith(base)) return assets;
    const file = path.slice(base.length);
    if (!/^(?:[a-f0-9]{40}\/)?library_hero(?:_(?!blur)[a-z0-9-]+)*\.(?:jpe?g|png|webp|avif)$/i.test(file)) return assets;
    return { ...assets, strHeroImage: file };
}

/** Steam's cached library artwork paths, such as `hash/library_hero.jpg`. */
export function getLibraryAssets(appid) {
    const store = getAppDetailsStore();
    try {
        return normalizeLibraryAssets(appid, store?.GetAppDetails?.(appid)?.libraryAssets);
    } catch {
        return null;
    }
}

function normalizeCustomUrl(url) {
    if (typeof url !== 'string') return null;
    if (url.startsWith('/customimages/')) return url;
    const match = /^https?:\/\/steamloopback\.host(\/customimages\/.+)$/i.exec(url);
    return match ? match[1] : null;
}

function cleanCustomUrls(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const raw of list) {
        const url = normalizeCustomUrl(raw);
        if (url && !out.includes(url)) out.push(url);
    }
    return out;
}

function safeCallCustom(fn, store, overview) {
    if (typeof fn !== 'function') return [];
    try {
        return cleanCustomUrls(fn.call(store, overview));
    } catch {
        return [];
    }
}

/**
 * 读取用户在 Steam 库里为某款游戏设置的本地自定义图片（`/customimages/...`）。
 * 复用客户端 appStore 自身的 bitmask 判定（BHasCustomImages / custom_images_found），
 * 只返回确实存在的自定义槽位，不会对未自定义的游戏产生任何 404 请求。
 * 注意：`/customimages/...` 仅限本机同源使用，share.js 的 isSteamArtUrl 会自动剔除，绝不会上传借阅室。
 */
export function getCustomArt(overview) {
    if (!overview) return null;
    const store = getAppStore();
    if (!store) return null;
    try {
        const hasFlag =
            typeof overview.BHasCustomImages === 'function'
                ? overview.BHasCustomImages()
                : Number(overview.rt_custom_image_mtime) > 0;
        if (!hasFlag) return null;
        const capsule = safeCallCustom(store.GetCustomVerticalCapsuleURLs, store, overview);
        const hero = safeCallCustom(store.GetCustomHeroImageURLs, store, overview);
        const header = safeCallCustom(
            store.GetCustomLandcapeImageURLs ?? store.GetCustomLandscapeImageURLs,
            store,
            overview,
        );
        const logo = safeCallCustom(store.GetCustomLogoImageURLs, store, overview);
        if (!capsule.length && !hero.length && !header.length && !logo.length) return null;
        return { capsule, hero, header, logo };
    } catch {
        return null;
    }
}

/** Read native details directly: the Steam store callback can overwrite unloaded disk caches. */
export async function requestLibraryAssets(appid, { signal } = {}) {
    const existing = getLibraryAssets(appid);
    if (existing?.strHeroImage || signal?.aborted) return existing;
    const register = getSteamClientMethod('Apps.RegisterForAppDetails');
    if (!register) return null;

    let subscription;
    try {
        return await withTimeout(new Promise((resolve) => {
            subscription = register(Number(appid), (details) => {
                if (details?.libraryAssets) resolve(normalizeLibraryAssets(appid, details.libraryAssets));
            });
        }), TIMEOUT_MS, `LibraryAssets(${appid})`, signal);
    } catch (err) {
        if (!signal?.aborted) out.log(`读取 ${appid} 的封面详情失败：${err?.message ?? err}`);
        return null;
    } finally {
        subscription?.unregister?.();
    }
}

/* ── 第三层：完成日期 ───────────────────────────────────────────────────── */

const TIMEOUT_MS = 8000;
/** 没人看过的年份服务器要现算，给它久一点 */
const REPLAY_TIMEOUT_MS = 25000;

/** 串行队列：绝不并发，一次一个 */
class SerialQueue {
    #tail = Promise.resolve();

    enqueue(task) {
        const run = this.#tail.then(task, task);
        // 队列本身不能因为某个任务失败而断掉
        this.#tail = run.catch(() => {});
        return run;
    }
}

let queue = new SerialQueue();
/** 一个生命周期内一个 appid 只调一次 */
const inFlight = new Map();

function withTimeout(promise, ms, label, signal) {
    return new Promise((resolve, reject) => {
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
        };
        const abort = () => {
            cleanup();
            reject(new Error(`${label} 已取消`));
        };
        const timer = setTimeout(() => {
            cleanup();
            reject(new Error(`${label} 超时（${ms}ms）`));
        }, ms);
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        promise.then(
            (value) => {
                cleanup();
                resolve(value);
            },
            (err) => {
                cleanup();
                reject(err);
            },
        );
    });
}

const ACHIEVEMENTS_API = 'Apps.GetMyAchievementsForApp';

/**
 * Same global percentages used by Steam activity and the local preview.
 * GetCachedDataForApp only reads Steam's existing cache; no CM request or cache write.
 */
export async function requestCachedAchievements(appid, { signal } = {}) {
    if (signal?.aborted) return null;
    let raw;
    const detailsCache = getAppDetailsCache();
    try {
        if (typeof detailsCache?.GetCachedDataForApp === 'function') {
            raw = await withTimeout(
                Promise.resolve(detailsCache.GetCachedDataForApp(Number(appid), 'achievementmap', 5)),
                TIMEOUT_MS, `AchievementMap(${appid})`, signal,
            );
        }
        if (raw == null && !signal?.aborted) {
            const fetchCachedDetails = getSteamClientMethod('Apps.GetCachedAppDetails');
            if (!fetchCachedDetails) return null;
            const text = await withTimeout(
                Promise.resolve(fetchCachedDetails(Number(appid))), TIMEOUT_MS, `GetCachedAppDetails(${appid})`, signal,
            );
            const pairs = JSON.parse(text);
            const entry = Array.isArray(pairs) ? new Map(pairs).get('achievementmap') : null;
            if (entry?.version !== 5) return null;
            raw = entry.data;
        }

        const groups = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const rows = Array.isArray(groups) ? groups.find((row) => Array.isArray(row) && Number(row[0]) === Number(appid))?.[1] : null;
        if (!Array.isArray(rows)) return null;
        const achievements = new Map();
        for (const row of rows) {
            if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[1] || typeof row[1] !== 'object') continue;
            achievements.set(row[0], { strID: row[0], flAchieved: row[1].flAchieved });
        }
        return achievements.size ? { rgAchievements: [...achievements.values()] } : null;
    } catch (err) {
        if (!signal?.aborted) out.log(`读取 ${appid} 的全球完成率缓存失败：${err?.message ?? err}`);
        return null;
    }
}

/**
 * 本地 achievements 汇总缓存（nTotal / nAchieved），只读，不发网络请求。
 * 用于接口不可用时复核「服务端说已全成就」的条目。
 * @returns {Promise<{total:number, achieved:number}|null>}
 */
export async function requestAchievementSummary(appid, { signal } = {}) {
    if (signal?.aborted) return null;
    try {
        let data = null;
        const detailsCache = getAppDetailsCache();
        if (typeof detailsCache?.GetCachedDataForApp === 'function') {
            const raw = await withTimeout(
                Promise.resolve(detailsCache.GetCachedDataForApp(Number(appid), 'achievements', 2)),
                TIMEOUT_MS, `AchievementSummary(${appid})`, signal,
            );
            data = raw?.nTotal != null ? raw : raw?.data ?? null;
        }
        if (data == null && !signal?.aborted) {
            const fetchCachedDetails = getSteamClientMethod('Apps.GetCachedAppDetails');
            if (!fetchCachedDetails) return null;
            const text = await withTimeout(
                Promise.resolve(fetchCachedDetails(Number(appid))), TIMEOUT_MS, `GetCachedAppDetails(${appid})`, signal,
            );
            const pairs = JSON.parse(text);
            const entry = Array.isArray(pairs) ? new Map(pairs).get('achievements') : null;
            data = entry?.data ?? null;
        }
        if (!data || !Number.isFinite(data.nTotal) || data.nTotal <= 0) return null;
        return {
            total: data.nTotal,
            achieved: Number.isFinite(data.nAchieved) ? data.nAchieved : null,
        };
    } catch (err) {
        if (!signal?.aborted) out.log(`读取 ${appid} 的本地成就汇总失败：${err?.message ?? err}`);
        return null;
    }
}

/** 备用的解锁率接口只有编号和数字，回得快，不必等满 8 秒 */
const RATES_TIMEOUT_MS = 4000;

/** 接口给的解锁率可能是数字也可能是字符串；空的、不在 0–100 里的都算没有 */
function toPercent(raw) {
    const pct = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '') ? Number(raw) : NaN;
    return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct : null;
}

/** 和 Steam 自己的判断一致：没连上服务器，不是这款游戏的问题 */
function isUnreachable(result) {
    const transportError = result?.Hdr?.()?.transport_error?.();
    return transportError === 2 || transportError === 3 || result?.GetEResult?.() === 3;
}

/** @returns {Promise<Map<number, number>|null>} 成就编号 → 全球解锁率 */
async function requestRates(service, transport, appid, signal) {
    if (typeof service?.GetGlobalAchievementPercentages !== 'function' || signal?.aborted) return null;
    try {
        const result = await withTimeout(
            service.GetGlobalAchievementPercentages(transport, { appid: Number(appid) }),
            RATES_TIMEOUT_MS, `GlobalPercentages(${appid})`, signal,
        );
        if (result?.GetEResult() !== 1) return null;
        const rates = new Map();
        for (const row of result.Body().toObject().achievements ?? []) {
            if (Number.isInteger(row?.internal_key)) rates.set(row.internal_key, toPercent(row.player_percent_unlocked));
        }
        // 个别成就没带数字时 Steam 按 0.1% 显示，照它来；整张表都没有数字就当没取到
        if (![...rates.values()].some((pct) => pct != null)) return null;
        for (const [key, pct] of rates) if (pct == null) rates.set(key, 0.1);
        return rates;
    } catch (err) {
        if (!signal?.aborted) out.log(`读取 ${appid} 的解锁率（备用接口）失败：${err?.message ?? err}`);
        return null;
    }
}

/** 成就表里缺解锁率的，按编号从备用接口补上 */
async function fillRates(rows, service, transport, appid, signal) {
    const lacking = (row) => toPercent(row.player_percent_unlocked) == null;
    if (!rows.some(lacking)) return rows;
    const rates = await requestRates(service, transport, appid, signal);
    if (!rates) return rows;
    return rows.map((row) => (lacking(row) && rates.has(row.internal_key)
        ? { ...row, player_percent_unlocked: rates.get(row.internal_key) } : row));
}

/** 这个人解锁了哪些成就（编号）；没给 steamid 就是自己。没有记录返回 null，超时照抛 */
async function requestUnlockedKeys(service, transport, appid, steamid, signal) {
    const who = steamid ?? getApp()?.GetCurrentUser?.()?.strSteamID;
    if (!who || typeof service.GetUserAchievements !== 'function') return null;
    const user = await withTimeout(
        service.GetUserAchievements(transport, { appid: Number(appid), steamid: who }),
        TIMEOUT_MS, `UserAchievements(${appid})`, signal,
    );
    if (user?.GetEResult() !== 1) return null;
    const own = user.Body().toObject().achievements;
    return new Set((Array.isArray(own) ? own : [])
        .filter((row) => row.unlocked === true && Number.isInteger(row.internal_key))
        .map((row) => row.internal_key));
}

/**
 * 成就表和打满时的总数对不上（后来加了成就、带 DLC 集合、有归档的成就）：找出打满的是哪些。
 * 先按解锁记录认，认不出再看本体集合、连归档一起算；数目恰好相等才用，都不等返回 null，绝不随便截一段。
 */
async function pickCompleted(table, total, unlocked) {
    const exact = (rows) => (rows.length === total
        && new Set(rows.map((row) => row.internal_key ?? row.internal_name)).size === total ? rows : null);
    const base = table.filter((row) => (row.groupid ?? BASE_GROUP_ID) === BASE_GROUP_ID);
    let keys = null;
    let failed = null;
    try { keys = await unlocked(); } catch (err) { failed = err; }
    const rows = (keys?.size === total ? exact(table.filter((row) => keys.has(row.internal_key))) : null)
        ?? exact(base.filter((row) => !row.archived))
        ?? exact(base)
        ?? exact(table);
    if (!rows && failed) throw failed; // 只是这次没问到：照原来的，过几分钟再试
    return rows;
}

/**
 * Official schema + global percentages, independent of personal unlock dates.
 * 接口没取到时退回本地缓存，连缓存也没有就是 { rgAchievements: null }；两种都带 reason，供重试间隔和诊断数据使用：
 * offline（没连上 Steam）/ timeout / no-service / eresult-N / error / empty。取消时返回 null。
 * expectedTotal = 打满时一共几个成就；steamid = 谁打满的，不给就是自己。
 */
export async function requestGlobalAchievements(appid, { signal, expectedTotal, steamid } = {}) {
    if (signal?.aborted) return null;
    let reason = 'empty';
    try {
        const api = getMillenniumApi();
        const match = (value) => value && typeof value.GetGameAchievements === 'function';
        const service = api?.findModuleExport?.(match)
            ?? Object.values(api?.findModuleByExport?.(match) ?? {}).find(match);
        const transport = getApp()?.cm?.GetServiceTransport?.();
        if (!service) reason = 'no-service';
        else if (!transport) reason = 'offline';
        else {
            let schema = null;
            try {
                const result = await withTimeout(
                    // Language is required by Player.GetGameAchievements, even when only rates are used.
                    service.GetGameAchievements(transport, { appid: Number(appid), language: 'schinese' }),
                    TIMEOUT_MS, `GlobalAchievements(${appid})`, signal,
                );
                if (result?.GetEResult() === 1) schema = result.Body().toObject().achievements;
                else {
                    reason = isUnreachable(result) ? 'offline' : `eresult-${result?.GetEResult?.() ?? 'none'}`;
                    if (reason !== 'offline') out.log(`读取 ${appid} 的全球完成率失败：${reason}`);
                }
            } catch (err) {
                if (signal?.aborted) return null;
                reason = /超时/.test(err?.message ?? '') ? 'timeout' : 'error';
                out.log(`读取 ${appid} 的全球完成率失败：${err?.message ?? err}`);
            }
            // 成就表没拿到，但知道一共几个成就：只凭编号和解锁率也能分金银，数目对得上才用
            let ratesOnly = false;
            if (!schema?.length && reason !== 'offline' && Number.isInteger(expectedTotal)) {
                const rates = await requestRates(service, transport, appid, signal);
                if (rates) {
                    ratesOnly = true;
                    schema = [...rates].map(([key, pct]) => ({ internal_key: key, player_percent_unlocked: pct }));
                }
            }
            let rows = schema;
            if (Array.isArray(rows) && rows.length) {
                // 名称可能重复或为空，有唯一内部编号时以编号识别成就。
                const table = rows.filter(row => row.internal_name || Number.isInteger(row.internal_key));
                rows = table.filter(row => !row.archived);
                if (Number.isInteger(expectedTotal) && rows.length !== expectedTotal) {
                    rows = await pickCompleted(table, expectedTotal,
                        () => requestUnlockedKeys(service, transport, appid, steamid, signal)) ?? rows;
                    if (signal?.aborted) return null;
                }
                if (!ratesOnly) rows = await fillRates(rows, service, transport, appid, signal);
                if (signal?.aborted) return null;
                const unique = new Map();
                for (const row of rows) {
                    const id = Number.isInteger(row.internal_key) ? row.internal_key : row.internal_name;
                    unique.set(id, {
                        strID: row.internal_name || String(id),
                        flAchieved: toPercent(row.player_percent_unlocked) ?? undefined,
                    });
                }
                if (unique.size && (!ratesOnly || unique.size === expectedTotal)) {
                    const live = [...unique.values()];
                    // 仅在同一应用的本地表与已确认总数、在线 ID 都一致时补缺，不把新增或 DLC 条目混入。
                    if (Number.isInteger(expectedTotal) && live.length <= expectedTotal
                        && (live.length < expectedTotal || live.some(item => item.flAchieved == null))) {
                        const cached = await requestCachedAchievements(appid, { signal });
                        const byName = new Map(live.map(item => [item.strID, item]));
                        const local = cached?.rgAchievements;
                        if (local?.length === expectedTotal && byName.size === live.length
                            && local.filter(item => byName.has(item.strID)).length === live.length) {
                            return {
                                rgAchievements: local.map(item => {
                                    const fresh = byName.get(item.strID);
                                    return fresh?.flAchieved != null ? fresh : item;
                                }),
                                source: 'player-service+achievementmap',
                            };
                        }
                    }
                    return { rgAchievements: live, source: ratesOnly ? 'player-percentages' : 'player-service' };
                }
            }
        }
    } catch (err) {
        if (!signal?.aborted) out.log(`读取 ${appid} 的全球完成率失败：${err?.message ?? err}`);
        reason = /超时/.test(err?.message ?? '') ? 'timeout' : 'error';
    }
    if (signal?.aborted) return null;
    const cached = await requestCachedAchievements(appid, { signal });
    if (signal?.aborted) return null;
    return cached ? { ...cached, source: 'achievementmap', reason } : { rgAchievements: null, reason };
}

/**
 * 成就集合：一款游戏的成就表（每个成就属于哪个集合、集合是不是 DLC / 归档）和本人的解锁记录
 * （含每个集合是否完成）。两个请求都走客户端已有的 CM 连接，和 Steam 自己的成就页是同一对接口。
 * 原样返回，由 model.js 的 summarizeSets 汇总；任何一个失败都返回 null（不猜）。
 * 给了 steamid 就是那位好友的解锁记录，不给就是本人的。
 *
 * @returns {Promise<{groups:object[], achievements:object[], user:{achievements:object[], groups:object[]}}|null>}
 */
export async function requestAchievementSets(appid, { signal, steamid = getApp()?.GetCurrentUser?.()?.strSteamID } = {}) {
    const id = Number(appid);
    if (!Number.isFinite(id) || id <= 0 || signal?.aborted) return null;
    try {
        const api = getMillenniumApi();
        const match = (value) => value && typeof value.GetGameAchievements === 'function' && typeof value.GetUserAchievements === 'function';
        const service = api?.findModuleExport?.(match)
            ?? Object.values(api?.findModuleByExport?.(match) ?? {}).find(match);
        const transport = getApp()?.cm?.GetServiceTransport?.();
        if (!service || !transport || !steamid) return null;
        const [game, user] = await Promise.all([
            withTimeout(service.GetGameAchievements(transport, { appid: id, language: 'schinese' }), TIMEOUT_MS, `SetSchema(${id})`, signal),
            withTimeout(service.GetUserAchievements(transport, { appid: id, steamid }), TIMEOUT_MS, `SetProgress(${id})`, signal),
        ]);
        if (game?.GetEResult?.() !== 1 || user?.GetEResult?.() !== 1) {
            out.log(`读取 ${id} 的成就集合失败：eresult-${game?.GetEResult?.() ?? 'none'}/${user?.GetEResult?.() ?? 'none'}`);
            return null;
        }
        const schema = game.Body().toObject();
        const own = user.Body().toObject();
        if (!Array.isArray(schema?.achievements) || schema.achievements.length === 0) return null;
        return {
            groups: Array.isArray(schema.groups) ? schema.groups : [],
            achievements: await fillRates(schema.achievements, service, transport, id, signal),
            user: {
                achievements: Array.isArray(own?.achievements) ? own.achievements : [],
                groups: Array.isArray(own?.groups) ? own.groups : [],
            },
        };
    } catch (err) {
        if (!signal?.aborted) out.log(`读取 ${id} 的成就集合失败：${err?.message ?? err}`);
        return null;
    }
}

/** 该 API 在当前上下文里是否可用（供 selftest 报告） */
export function probeAchievementsApi() {
    return typeof getSteamClientMethod(ACHIEVEMENTS_API) === 'function';
}

/**
 * 账号维度的个人成就列表（Player.GetUserAchievements）。
 *
 * 它按 steamid + appid 查询服务器上的解锁记录，不要求游戏现在还在库里，
 * 所以能复核「已移出家庭库」的游戏。unlock_time 是秒级时间戳；
 * 服务器没保留时间时会返回 0，此时只能确认完成、不能确认日期。
 *
 * @returns {Promise<{total:number, achieved:number, completedAt:number|null}|null>}
 */
export async function requestUserAchievements(appid) {
    const id = Number(appid);
    if (!Number.isFinite(id) || id <= 0) return null;
    try {
        const api = getMillenniumApi();
        const match = (value) => value && typeof value.GetUserAchievements === 'function';
        const service = api?.findModuleExport?.(match)
            ?? Object.values(api?.findModuleByExport?.(match) ?? {}).find(match);
        const transport = getApp()?.cm?.GetServiceTransport?.();
        const steamid = getApp()?.GetCurrentUser?.()?.strSteamID;
        if (!service || !transport || !steamid) return null;
        const result = await withTimeout(
            service.GetUserAchievements(transport, { appid: id, steamid }),
            TIMEOUT_MS, `UserAchievements(${id})`,
        );
        if (result?.GetEResult?.() !== 1) return null;
        const rows = result.Body().toObject().achievements;
        if (!Array.isArray(rows) || rows.length === 0) return null;

        let achieved = 0;
        let latest = 0;
        for (const row of rows) {
            if (row?.unlocked !== true) continue;
            achieved += 1;
            const ts = Number(row.unlock_time);
            if (Number.isFinite(ts) && ts > latest) latest = ts;
        }
        return {
            total: rows.length,
            achieved,
            completedAt: latest > 0 && latest <= Date.now() / 1000 + 86400 ? latest : null,
        };
    } catch (err) {
        out.log(`读取 ${id} 的个人成就失败：${err?.message ?? err}`);
        return null;
    }
}

/**
 * 本账号玩过的游戏（Player.GetLastPlayedTimes）。
 *
 * 客户端会把玩过的游戏记在本地，即使之后移出家庭库也还留着游玩时长。
 * 用来发现「玩过、但已经不在库里」的游戏；是否全成就仍需逐个核对。
 *
 * @returns {Promise<Array<{appid:number, lastPlayed:number, playtime:number}>|null>}
 */
export async function requestPlayedApps() {
    try {
        const api = getMillenniumApi();
        const match = (value) => value && typeof value.ClientGetLastPlayedTimes === 'function';
        const service = api?.findModuleExport?.(match)
            ?? Object.values(api?.findModuleByExport?.(match) ?? {}).find(match);
        const transport = getApp()?.cm?.GetServiceTransport?.();
        if (!service || !transport) return null;
        const result = await withTimeout(
            service.ClientGetLastPlayedTimes(transport, {}),
            TIMEOUT_MS, 'GetLastPlayedTimes',
        );
        if (result?.GetEResult?.() !== 1) return null;
        const rows = result.Body().toObject().games;
        if (!Array.isArray(rows)) return null;
        return rows
            .map((row) => ({
                appid: Number(row?.appid),
                lastPlayed: Number(row?.last_playtime) || 0,
                playtime: Number(row?.playtime_forever) || 0,
            }))
            .filter((row) => Number.isInteger(row.appid) && row.appid > 0);
    } catch (err) {
        out.log(`读取玩过的游戏失败：${err?.message ?? err}`);
        return null;
    }
}

/**
 * 本账号某一年的 Steam 年度回顾：每款游戏每个月玩了多久（见 yearreplay.js）。
 * @returns {Promise<Array<{at:number, games:Array<[number, number]>}>|null>} 没有数据或请求失败时是 null
 */
export async function requestReplay(year) {
    try {
        const api = getMillenniumApi();
        const match = (value) => value && typeof value.GetUserAchievements === 'function';
        const service = api?.findModuleExport?.(match)
            ?? Object.values(api?.findModuleByExport?.(match) ?? {}).find(match);
        const transport = getApp()?.cm?.GetServiceTransport?.();
        const steamid = getApp()?.GetCurrentUser?.()?.strSteamID;
        if (!service || typeof transport?.SendMsg !== 'function' || !steamid) return null;
        const months = await withTimeout(fetchReplay({ service, transport, steamid, year }), REPLAY_TIMEOUT_MS, `Replay(${year})`);
        out.log(`年度回顾 ${year}：${months.length} 个月有数据`);
        return months.length > 0 ? months : null;
    } catch (err) {
        out.log(`读取 ${year} 年度回顾失败：${err?.message ?? err}`);
        return null;
    }
}

/**
 * 取一个游戏的全部成就数据。
 *
 * @returns {Promise<{ok:true, data:object} | {ok:false, reason:string}>}
 */
export function requestAchievements(appid) {
    const scope = ensureSession();
    const epoch = requestEpoch;
    const fetchAchievements = getSteamClientMethod(ACHIEVEMENTS_API);
    if (!fetchAchievements) {
        return Promise.resolve({ ok: false, reason: 'api-unavailable' });
    }

    const key = String(appid);
    const existing = inFlight.get(key);
    if (existing) return existing;

    const task = queue.enqueue(async () => {
        try {
            if (epoch !== requestEpoch || scope !== getAccountFingerprint()) return { ok: false, reason: 'cancelled' };
            const result = await withTimeout(
                Promise.resolve(fetchAchievements(key)),
                TIMEOUT_MS,
                `GetMyAchievementsForApp(${key})`,
            );

            if (epoch !== requestEpoch || scope !== getAccountFingerprint()) return { ok: false, reason: 'cancelled' };
            // EResult.OK === 1
            if (!result || result.result !== 1) {
                return { ok: false, reason: `eresult-${result?.result ?? 'none'}` };
            }
            if (!Array.isArray(result.data?.rgAchievements)) {
                return { ok: false, reason: 'no-achievements-array' };
            }

            return { ok: true, data: result.data };
        } catch (err) {
            out.log(`读取 ${key} 的成就失败：${err?.message ?? err}`);
            return { ok: false, reason: 'error' };
        } finally {
            if (inFlight.get(key) === task) inFlight.delete(key);
        }
    });

    inFlight.set(key, task);
    return task;
}

/** 供路由离开时清空去重表（未完成的 Promise 由 generation 令牌负责丢弃结果） */
export function resetInFlight() {
    // Retain committed batches, invalidate any callbacks still awaiting Steam.
    serviceEpoch++;
    serviceProgressSync = null;
    bootstrapEpoch++;
    progressBootstrap = null;
    requestEpoch++;
    queue = new SerialQueue();
    inFlight.clear();
}

/* ── 册子的主人（昵称 / 头像） ──────────────────────────────────────────── */

/**
 * 当前账号的不可逆指纹（FNV-1a 32 位），只用于隔离会话内的账号相关缓存，
 * 绝不展示、也不写入分享数据。
 */
export function getAccountFingerprint() {
    try {
        const steamid = getApp()?.GetCurrentUser?.()?.strSteamID;
        if (!steamid) return null;
        let hash = 2166136261;
        const text = String(steamid);
        for (let i = 0; i < text.length; i++) {
            hash ^= text.charCodeAt(i);
            hash = Math.imul(hash, 16777619);
        }
        return (hash >>> 0).toString(16);
    } catch {
        return null;
    }
}

const STEAMID64_BASE = 76561197960265728n;

/** 64 位 steamID → 32 位 accountID */
function toAccountId(steamid) {
    try {
        return Number(BigInt(steamid) - STEAMID64_BASE);
    } catch {
        return null;
    }
}

function firstString(source, keys) {
    if (!source) return null;
    for (const key of keys) {
        let value;
        try {
            value = source[key];
        } catch {
            value = undefined;
        }
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
}

/** 只认能直接当 <img src> 用的地址 */
function usableImageUrl(value) {
    return typeof value === 'string' && /^(https?:|data:image\/)/i.test(value) ? value : null;
}

/**
 * 当前账号的昵称与头像。
 *
 * 主来源是 `window.friendStore`：Steam 顶栏右上角的昵称和头像就是
 *   friendStore.GetFriendState(friendStore.currentUserSteamID)
 * 上的 `persona.m_strPlayerName` 与 `persona.avatar_url_*`（sp.js 里的 useCurrentUserPersona 一系列 hook）。
 * 兜底是登录用户表 `loginStore.currentUser`（登录界面用的那一份，带 personaName / avatarUrl）。
 *
 * ⚠️ `window.App.GetCurrentUser()` 上只有**账号名**（strAccountName），
 *    它长得像昵称但其实是登录名，绝不能拿来当昵称显示。
 *
 * 拿不到就返回 null，卡面那一行只显示完成日期 —— 绝不编造。
 */
export async function getOwner() {
    try {
        const app = getApp();
        const current = app?.GetCurrentUser?.() ?? null;
        const steamid = firstString(current, ['strSteamID']);
        const accountId = steamid ? toAccountId(steamid) : null;

        let persona = null;
        let avatar = null;

        const friends = getFriendStore();
        const who = friends?.currentUserSteamID ?? accountId;
        if (who != null && typeof friends?.GetFriendState === 'function') {
            const self = friends.GetFriendState(who);
            const card = self?.persona ?? null;
            persona = firstString(card, ['m_strPlayerName']) ?? firstString(self, ['display_name']);
            avatar =
                usableImageUrl(card?.avatar_url_full) ??
                usableImageUrl(card?.avatar_url_medium) ??
                usableImageUrl(card?.avatar_url);
        }

        if (!persona || !avatar) {
            const user = getLoginStore()?.currentUser ?? null;
            persona = persona ?? firstString(user, ['personaName']);
            avatar = avatar ?? usableImageUrl(user?.avatarUrl);
        }

        return { steamid: steamid ?? null, accountId, persona, avatar };
    } catch (err) {
        warn('读取当前账号信息失败（不影响卡片本身）', err);
        return null;
    }
}

/* ── 不在库里的游戏的名字 ───────────────────────────────────────────────── */

/**
 * 用 Steam 自己的 appInfoStore 查游戏名。
 *
 * 成就进度缓存里可能有**已经不在库里**的游戏（家庭共享借玩过、已移除等），
 * appStore 查不到它们的概览，名字就只剩 appid。appInfoStore 是客户端给好友动态、
 * 聊天等处显示「任意游戏名」用的：先读它自己的本地缓存，缺的才合并成一次批量请求。
 *
 * @param {number[]} appids
 * @returns {Promise<Map<number, string>>}
 */
export async function resolveAppNames(appids) {
    const names = new Map();
    const store = getAppInfoStore();
    if (!store || typeof store.GetAppInfo !== 'function' || appids.length === 0) return names;

    try {
        if (typeof store.EnsureAppInfoForAppIDs === 'function') {
            await withTimeout(Promise.resolve(store.EnsureAppInfoForAppIDs(appids)), TIMEOUT_MS, 'EnsureAppInfoForAppIDs');
        }
    } catch (err) {
        out.log(`查询游戏名没有完成：${err?.message ?? err}`);
    }

    for (const appid of appids) {
        try {
            const info = store.GetAppInfo(appid);
            const name = info?.is_valid ? firstString(info, ['name']) : null;
            if (name) names.set(appid, name);
        } catch {
            // 单个查不到不影响别的
        }
    }
    return names;
}

/* ── 诊断 ───────────────────────────────────────────────────────────────── */

export function describeSource() {
    const manager = getAchievementCache();
    const hasManager = Boolean(manager);
    const hasProgress = Boolean(manager?.[DATA.progressField]);
    const { status, entries } = readProgress();

    let complete = 0;
    let zeroTotal = 0;
    if (status === 'ready') {
        for (const entry of entries.values()) {
            if (entry?.total === 0) zeroTotal += 1;
            if (entry?.all_unlocked === true) complete += 1;
        }
    }

    return {
        hasManager,
        hasProgress,
        status,
        entryCount: entries.size,
        completeCount: complete,
        zeroTotalCount: zeroTotal,
        achievementsApi: probeAchievementsApi(),
        libraryAppCount: listLibraryApps().length,
    };
}

export const __debug = { log, warn };

