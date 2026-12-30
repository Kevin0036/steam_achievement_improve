/**
 * 后台记下「解锁成就那一刻，这款游戏玩了多久」。
 *
 * Steam 只有总时长，全成就之后继续玩就再也推不回去了。插件跟着 Steam 一直在后台，
 * 所以在解锁的当时算一次：开游戏时的总时长 + 这次已经玩了多久。
 * 只管记，哪一条对应全成就由 store.js 按完成时间去认（见 src/js/ac/cleartime.js）。
 *
 * 插件在游戏运行途中才加载的，不知道这次从什么时候开始玩：不记，退回到用最后游玩时间反推。
 */

import { getOverview } from '../../src/js/ac/datasource.js';
import { addUnlockSample } from '../../src/js/ac/cache.js';
import { getSteamClientMethod } from '../../src/js/ac/env.js';
import { ensureAccountScope } from '../../src/js/ac/store.js';

/** 通知里带的解锁时间和本机时钟差太多就不用它 */
const CLOCK_SLACK_S = 10 * 60;

export function installClearWatch({ log = () => {}, method = getSteamClientMethod, now = () => Date.now() / 1000 } = {}) {
    const watchLifetime = method('GameSessions.RegisterForAppLifetimeNotifications');
    const watchAchievement = method('GameSessions.RegisterForAchievementNotification');
    if (typeof watchLifetime !== 'function' || typeof watchAchievement !== 'function') {
        log('客户端没有游戏运行 / 成就通知，全成就时长改用最后游玩时间反推');
        return () => {};
    }

    /** appid → { startedAt, playtime }：正在运行的游戏，开始时的读数 */
    const running = new Map();

    const onLifetime = (event) => {
        const appid = Number(event?.unAppID);
        if (!(appid > 0)) return;
        if (!event.bRunning) {
            running.delete(appid);
            return;
        }
        if (running.has(appid)) return;
        const overview = getOverview(appid);
        if (!overview) return;
        const minutes = overview.minutes_playtime_forever;
        running.set(appid, { startedAt: now(), playtime: Number.isFinite(minutes) ? minutes : 0 });
    };

    const onAchievement = (event) => {
        const session = running.get(Number(event?.unAppID));
        if (!session) return;
        // 「进度 3 / 10」也走这个通知，不是解锁
        if (event.achievement?.bAchieved === false || Number(event.nCurrentProgress) < Number(event.nMaxProgress)) return;
        const current = now();
        const stamped = Number(event.achievement?.rtUnlocked);
        const at = Number.isFinite(stamped) && Math.abs(stamped - current) <= CLOCK_SLACK_S ? stamped : current;
        // 认不出账号时不写：别把这个号的时长记到下一个号名下
        if (!ensureAccountScope()) return;
        addUnlockSample(Number(event.unAppID), at, session.playtime + Math.max(0, current - session.startedAt) / 60);
    };

    const guard = (handler) => (event) => {
        try {
            handler(event);
        } catch (err) {
            log('记录全成就时长失败', err);
        }
    };
    const handles = [
        watchLifetime(guard(onLifetime)),
        watchAchievement(guard(onAchievement)),
    ];
    return () => {
        running.clear();
        for (const handle of handles) {
            try {
                handle?.unregister?.();
            } catch {
                /* 忽略 */
            }
        }
    };
}
