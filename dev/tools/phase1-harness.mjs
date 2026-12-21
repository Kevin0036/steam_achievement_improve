/**
 * 第一阶段回归 / 基线共用的测试底座（Node，不碰 Steam，不改产品文件）。
 *
 * 做了三件事：
 *   1. loadModules()   —— 每次把 src/js/ac 复制到一个临时目录再 import，得到**一份全新的模块图**
 *                         （store / datasource / cache / model 的模块级状态互不污染，也不用起子进程）。
 *                         复制发生在调用时，所以读到的永远是产品当下的源码。
 *   2. FakeSteam       —— 合成的 Steam 客户端：多账号、本地 mapCache、服务端进度、个人成就列表、
 *                         全球完成率、成就集合；每个接口都有调用记录和可挂起 / 可失败的钩子。
 *   3. loadLibraryStyle() —— 用 esbuild 把 plugin/src/librarystyle.js（带 .css import）打成临时 ESM，
 *                         便于在 Node 里直接调 readVerifiedAllSets。
 *
 * 全部数据都是合成的：不读 Steam 目录、不读真实 localStorage、不发网络请求。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
/**
 * 产品源码根目录（含 src/js/ac 和 plugin/src）。默认是本机的主题目录；
 * 设 AC_PHASE1_ROOT 可以改成别的副本（例如 .tmp/repo-sync 里的旧版），用来确认用例真能抓到旧版的问题。
 */
export const ROOT = process.env.AC_PHASE1_ROOT
    ? path.resolve(process.env.AC_PHASE1_ROOT)
    : path.join(HERE, '..', '..', 'millennium', 'themes', 'AchievementCollection');
export const AC_DIR = path.join(ROOT, 'src', 'js', 'ac');
export const LIBRARY_STYLE = path.join(ROOT, 'plugin', 'src', 'librarystyle.js');

export const NOW = Math.floor(Date.now() / 1000);
export const DAY = 86400;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** 让出若干轮事件循环（微任务 + 宏任务），用来「等一等看有没有后续动作」 */
export const tick = async (rounds = 5) => {
    for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

/** 轮询等条件成立；超时返回 false（绝不无限等待） */
export async function waitUntil(predicate, { timeout = 8000, interval = 10 } = {}) {
    const deadline = Date.now() + timeout;
    for (;;) {
        try {
            if (predicate()) return true;
        } catch {
            /* 条件函数自己抛错当作还没成立 */
        }
        if (Date.now() >= deadline) return false;
        await sleep(interval);
    }
}

/** 可手动放行的挂起点：用来把某个接口调用「卡住」，再按需要的顺序放行 */
export function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

/* ── 临时目录 ───────────────────────────────────────────────────────────── */

const tempDirs = new Set();
process.on('exit', () => {
    for (const dir of tempDirs) {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
        } catch {
            /* 清不掉也不影响结果 */
        }
    }
});

export function makeTempDir(prefix = 'ac-phase1-') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.add(dir);
    return dir;
}

/* ── 全新的模块图 ───────────────────────────────────────────────────────── */

/**
 * @param {{ direct?: boolean }} [options]  direct = true 时不复制，直接 import 源码目录（基线子进程用，进程本身就是全新的）
 */
export async function loadModules({ direct = false } = {}) {
    let dir = AC_DIR;
    if (!direct) {
        dir = makeTempDir();
        fs.cpSync(AC_DIR, dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}\n');
    }
    const imp = (file) => import(pathToFileURL(path.join(dir, file)).href);
    const [store, data, cache, model] = await Promise.all([imp('store.js'), imp('datasource.js'), imp('cache.js'), imp('model.js')]);
    return { dir, store, data, cache, model };
}

let libraryStyleBundle = null;
let libraryStyleImports = 0;

/**
 * 把 librarystyle.js 打成一份独立的 ESM（.css 当文本）并 import；window 要先指向 globalThis（见 withWindow）。
 * 打包只做一次；每次调用用不同的查询串 import，拿到模块级状态（liveAllSetsIds 等）全新的一份。
 */
export async function loadLibraryStyle() {
    if (!libraryStyleBundle) {
        const esbuild = await import('esbuild');
        const out = makeTempDir('ac-phase1-ls-');
        const file = path.join(out, 'librarystyle.bundle.mjs');
        await esbuild.build({
            entryPoints: [LIBRARY_STYLE],
            outfile: file,
            bundle: true,
            format: 'esm',
            platform: 'browser',
            loader: { '.css': 'text' },
            logLevel: 'silent',
        });
        libraryStyleBundle = pathToFileURL(file).href;
    }
    libraryStyleImports += 1;
    return import(`${libraryStyleBundle}?v=${libraryStyleImports}`);
}

/* ── 账号指纹（和 datasource.getAccountFingerprint / librarystyle 同一个 FNV-1a） ── */

export function fingerprintOf(steamid) {
    let hash = 2166136261;
    const text = String(steamid);
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
}

const STEAMID64_BASE = 76561197960265728n;
export const steamidOf = (accountId) => String(STEAMID64_BASE + BigInt(accountId));

/* ── 合成账号 ───────────────────────────────────────────────────────────── */

const defaultPct = (i) => (i % 2 === 0 ? 3.5 : 55);

export class Account {
    constructor(fake, { accountId, name }) {
        this.fake = fake;
        this.accountId = accountId;
        this.name = name ?? `acct${accountId}`;
        this.steamid = steamidOf(accountId);
        this.fingerprint = fingerprintOf(this.steamid);
        /** appid → overview（库内游戏） */
        this.apps = new Map();
        /** appid → 本地 mapCache 条目（Steam 自己写的 achievement_progress.json） */
        this.local = new Map();
        /** appid → GetAchievementsProgress 会返回的行（服务端缓存） */
        this.service = new Map();
        /** appid → 真相（服务端实际的成就表 + 个人解锁） */
        this.games = new Map();
    }

    /**
     * 登记一款游戏。
     *   total / unlocked   真相：成就总数 / 已解锁数（个人成就列表按它生成）
     *   completedAt        最后一个解锁的时间（秒）；null = 个人列表里没有解锁时间
     *   local              false = mapCache 里没有；对象 = 覆盖默认条目（造「过期缓存」用）
     *   service            true = 服务端也返回一行；对象 = 覆盖默认行
     *   inLibrary          false = 不在库里（appStore 查不到）
     *   sets               { base, dlc, dlcDone }：用了成就集合的游戏（total = base + dlc）
     */
    addGame(appid, options = {}) {
        const sets = options.sets ?? null;
        const total = options.total ?? (sets ? sets.base + sets.dlc : 10);
        const unlocked = options.unlocked ?? (sets ? sets.base + (sets.dlcDone ? sets.dlc : 0) : total);
        const game = {
            appid,
            name: options.name ?? `Game ${appid}`,
            total,
            unlocked,
            completedAt: options.completedAt === undefined ? NOW - 30 * DAY : options.completedAt,
            playtime: options.playtime ?? 60,
            lastPlayed: options.lastPlayed ?? NOW - 1000,
            pct: options.pct ?? defaultPct,
            sets,
        };
        this.games.set(appid, game);
        if (options.inLibrary !== false) {
            this.apps.set(appid, {
                appid,
                display_name: game.name,
                rt_last_time_played: game.lastPlayed,
                minutes_playtime_forever: game.playtime,
            });
        }
        if (options.local !== false) this.local.set(appid, { ...this.progressRow(game), vetted: true, ...(options.local ?? {}) });
        if (options.service) this.service.set(appid, { ...this.progressRow(game), ...(options.service === true ? {} : options.service) });
        return game;
    }

    /** 真相 → 进度行（和 GetAchievementsProgress / mapCache 同样的字段名） */
    progressRow(game) {
        const row = {
            appid: game.appid,
            unlocked: game.unlocked,
            total: game.total,
            percentage: game.total > 0 ? (game.unlocked / game.total) * 100 : 0,
            all_unlocked: game.unlocked >= game.total,
            cache_time: NOW - DAY,
        };
        if (game.sets) {
            Object.assign(row, {
                all_unlocked: game.unlocked >= game.total,
                groups_completed_base: 1,
                groups_total_base: 1,
                groups_completed_dlc: game.sets.dlcDone ? 1 : 0,
                groups_total_dlc: 1,
                base_game_total: game.sets.base,
            });
        }
        return row;
    }

    /** GetMyAchievementsForApp 的 rgAchievements：按真相生成，最后一个解锁的时间 = completedAt */
    personalList(appid) {
        const game = this.games.get(appid);
        if (!game) return [];
        return Array.from({ length: game.total }, (_, i) => {
            const achieved = i < game.unlocked;
            const at = achieved && game.completedAt != null ? game.completedAt - (game.unlocked - 1 - i) * 60 : 0;
            return { strID: `A${i}`, bAchieved: achieved, rtUnlocked: at, flAchieved: 0 };
        });
    }

    /** GetGameAchievements 的成就表（带全球解锁率；用了集合的游戏带 groupid / groups） */
    schema(appid) {
        const game = this.games.get(appid);
        if (!game) return null;
        const achievements = Array.from({ length: game.total }, (_, i) => ({
            internal_name: `A${i}`,
            internal_key: i + 1,
            player_percent_unlocked: String(game.pct(i)),
            ...(game.sets && i >= game.sets.base ? { groupid: 4 } : {}),
        }));
        const groups = game.sets ? [{ groupid: 4, dlcappid: 900000 + appid, localized_name: 'DLC' }] : [];
        return { achievements, groups };
    }

    /** GetUserAchievements：个人解锁 + 集合完成标记 */
    userSchema(appid) {
        const game = this.games.get(appid);
        if (!game) return null;
        const list = this.personalList(appid);
        const achievements = list.map((row, i) => ({ internal_key: i + 1, unlocked: row.bAchieved, unlock_time: row.rtUnlocked }));
        const groups = game.sets
            ? [{ groupid: 0, is_completed: true }, { groupid: 4, is_completed: game.sets.dlcDone }]
            : [];
        return { achievements, groups };
    }
}

/* ── FakeSteam ──────────────────────────────────────────────────────────── */

export class FakeSteam {
    constructor() {
        /** localStorage 的底层存储（跨「会话」共享时直接传同一个 Map） */
        this.storage = new Map();
        this.accounts = new Map();
        this.account = null;
        this.calls = { service: [], personal: [], global: [], userSets: [], progressRequests: [] };
        this.events = [];
        /** 钩子：见 onService / onPersonal */
        this.hooks = { service: null, personal: null };
        this.latencyMs = 0;
        /**
         * Steam 自己的进度缓存：被问到缺失的游戏时会过一会儿把条目写进 mapCache
         * （产品在服务端进度没拿全时用 GetAchievementProgress 触发它）。null = 不模拟，永远写不进来。
         */
        this.localFillMs = 5;
    }

    addAccount({ accountId = 42, name } = {}) {
        const account = new Account(this, { accountId, name });
        this.accounts.set(account.steamid, account);
        if (!this.account) this.account = account;
        return account;
    }

    useAccount(account) {
        this.account = account;
        return account;
    }

    /**
     * 服务端进度请求钩子：({ n, steamid, appids }) => undefined | 'fail' | 'throw' | { rows } | Promise<同上>
     *   undefined  正常返回该账号的服务端行
     *   'fail'     EResult 2
     *   'throw'    抛错
     *   { rows }   用给定的行回应（用来造「迟到的旧回应」）
     * 返回 Promise 就是把这次调用挂起，直到放行。
     */
    onService(fn) {
        this.hooks.service = fn;
        return this;
    }

    /** 个人成就列表钩子：({ n, appid }) => undefined | { list } | Promise<同上>（n 从 1 起，按 appid 分别计数） */
    onPersonal(fn) {
        this.hooks.personal = fn;
        return this;
    }

    servicePlan(call) {
        return this.hooks.service?.(call);
    }

    /** 某账号所有 GetAchievementsProgress 请求里出现过的 appid（按调用顺序展平） */
    serviceAppids(from = 0) {
        return this.calls.service.slice(from).flatMap((call) => call.appids);
    }

    /** 把最近一次 localStorage 内容拷出来（基线里暖启动用） */
    dumpStorage() {
        return Object.fromEntries(this.storage);
    }

    loadStorage(snapshot) {
        this.storage = new Map(Object.entries(snapshot ?? {}));
    }

    /** 当前 localStorage 里键名包含 needle 的所有键 */
    keys(needle = '') {
        return [...this.storage.keys()].filter((key) => key.includes(needle));
    }

    json(key) {
        const raw = this.storage.get(key);
        if (raw == null) return null;
        try {
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }

    /** 装到 globalThis 上（env.js 在没有 window 时会退回 globalThis） */
    install() {
        const fake = this;
        const lag = () => (fake.latencyMs > 0 ? sleep(fake.latencyMs) : undefined);

        globalThis.localStorage = {
            get length() {
                return fake.storage.size;
            },
            key: (index) => [...fake.storage.keys()][index] ?? null,
            getItem: (key) => (fake.storage.has(key) ? fake.storage.get(key) : null),
            setItem: (key, value) => void fake.storage.set(key, String(value)),
            removeItem: (key) => void fake.storage.delete(key),
        };

        const personalCounts = new Map();
        globalThis.SteamClient = { Window: {}, Apps: {} };
        globalThis.opener = {
            SteamClient: {
                Apps: {
                    GetMyAchievementsForApp: async (appid) => {
                        const id = Number(appid);
                        const n = (personalCounts.get(id) ?? 0) + 1;
                        personalCounts.set(id, n);
                        fake.calls.personal.push(id);
                        const planned = await fake.hooks.personal?.({ n, appid: id });
                        await lag();
                        const list = planned?.list ?? fake.account?.personalList(id) ?? [];
                        return { result: 1, data: { rgAchievements: list } };
                    },
                },
            },
        };

        globalThis.App = {
            GetCurrentUser: () => (fake.account ? { strSteamID: fake.account.steamid, strAccountName: fake.account.name } : null),
            cm: { GetServiceTransport: () => ({}) },
        };

        const reply = (body, eresult = 1) => ({ GetEResult: () => eresult, Body: () => ({ toObject: () => body }) });
        const playerService = {
            GetAchievementsProgress: async (_transport, { steamid, appids }) => {
                const ids = (Array.isArray(appids) ? appids : []).map(Number);
                const call = { n: fake.calls.service.length + 1, steamid: String(steamid), appids: ids };
                fake.calls.service.push(call);
                const plan = await fake.servicePlan(call);
                await lag();
                if (plan === 'throw') throw new Error('合成的网络错误');
                if (plan === 'fail') return reply({}, 2);
                if (plan?.rows) return reply({ achievement_progress: plan.rows });
                const owner = fake.accounts.get(String(steamid)) ?? fake.account;
                const rows = ids.map((id) => owner?.service.get(id)).filter(Boolean);
                return reply({ achievement_progress: rows });
            },
            GetGameAchievements: async (_transport, { appid }) => {
                fake.calls.global.push(Number(appid));
                await lag();
                const schema = fake.account?.schema(Number(appid));
                return schema ? reply(schema) : reply({}, 2);
            },
            GetUserAchievements: async (_transport, { appid }) => {
                fake.calls.userSets.push(Number(appid));
                await lag();
                const own = fake.account?.userSchema(Number(appid));
                return own ? reply(own) : reply({}, 2);
            },
        };
        globalThis.MILLENNIUM_API = { findModuleExport: (match) => (match(playerService) ? playerService : undefined) };

        globalThis.friendStore = {
            get currentUserSteamID() {
                return { GetAccountID: () => fake.account?.accountId ?? 0 };
            },
            GetFriendState: () => null,
        };
        globalThis.appInfoStore = { EnsureAppInfoForAppIDs: async () => {}, GetAppInfo: () => ({ is_valid: false }) };
        globalThis.appStore = {
            get allApps() {
                return [...(fake.account?.apps.values() ?? [])];
            },
            GetAppOverviewByAppID: (appid) => fake.account?.apps.get(Number(appid)) ?? null,
        };
        globalThis.appDetailsStore = { GetAppDetails: () => null };
        globalThis.appAchievementProgressCache = {
            get m_achievementProgress() {
                return { nVersion: 3, mapCache: new Map(fake.account?.local ?? []) };
            },
            CMInterface: {},
            GetAchievementProgress: (appid) => {
                const id = Number(appid);
                fake.calls.progressRequests.push(id);
                const owner = fake.account;
                const game = owner?.games.get(id);
                if (fake.localFillMs != null && game && !owner.local.has(id)) {
                    setTimeout(() => {
                        if (!owner.local.has(id)) owner.local.set(id, { ...owner.progressRow(game), vetted: true });
                    }, fake.localFillMs);
                }
                return 0;
            },
        };

        // store.js 用 globalThis.dispatchEvent?.(new CustomEvent('ac:sets-updated', …)) 通知库内样式
        globalThis.dispatchEvent = (event) => {
            fake.events.push({ type: event.type, detail: event.detail });
            return true;
        };
        return this;
    }

    uninstall() {
        for (const key of [
            'localStorage', 'SteamClient', 'opener', 'App', 'MILLENNIUM_API', 'friendStore', 'appInfoStore',
            'appStore', 'appDetailsStore', 'appAchievementProgressCache', 'dispatchEvent',
        ]) {
            try {
                delete globalThis[key];
            } catch {
                /* 忽略 */
            }
        }
    }
}

/* ── 常用观察手段 ───────────────────────────────────────────────────────── */

/**
 * 订阅 store，记录每次 emit 时的快照。
 * 用来拿到「某一刻」的状态（例如 load() 刚把校正后的卡片放出来、补日期还没动之前）。
 */
export function recordStates(store, pick = (state) => state) {
    const log = [];
    const off = store.subscribe(({ reason }) => log.push({ reason, state: pick(store.getState()) }));
    return {
        log,
        off,
        first: (reason) => log.find((item) => item.reason === reason)?.state ?? null,
        last: (reason) => [...log].reverse().find((item) => item.reason === reason)?.state ?? null,
    };
}

export const cardIds = (state) => state.cards.map((card) => card.appid).sort((a, b) => a - b);
export const cardOf = (state, appid) => state.cards.find((card) => card.appid === appid) ?? null;

/** 在 window = globalThis 的环境里跑一段（librarystyle.js 读 window.App / window.localStorage） */
export async function withWindow(fn) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
    const previous = globalThis.window;
    globalThis.window = globalThis;
    try {
        return await fn();
    } finally {
        if (had) globalThis.window = previous;
        else delete globalThis.window;
    }
}
