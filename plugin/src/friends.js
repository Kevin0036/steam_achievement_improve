/**
 * 好友功能的总管：好友宠物串门 + 好友新卡快报。
 *
 * 监听和查询整个插件只有一份；舞台（桌宠所在的窗口）有几个就接几个。
 * 两个功能各有开关，都要借底栏桌宠的舞台，桌宠关了就只剩面板里「看看这周的」。
 */

import visitorCss from './visitorpets.css';
import newsCss from './friendnews.css';
import { MAX_GUESTS, mountVisitors } from './visitorpets.js';
import { mountMail } from './friendmail.js';
import { createCovers } from './friendcovers.js';
import { firstLook, openFriendNews } from './friendnewsview.js';
import { createFriendNews, newsTitle } from './friendnews.js';
import { createFriendWatch } from './friendwatch.js';
import * as source from './friendsource.js';
import { OPTIONS, readOptions } from './settings.js';

const STYLE_ID = 'ac-friends-style';
/** 等客户端把好友列表和连接都准备好再查 */
const FIRST_CHECK_MS = 20000;
const CHECK_MS = 30 * 60000;
/** 封面没下全先不送信，隔一会儿接着下；试过这么多轮还不行就不等了 */
const COVER_RETRY_MS = 2 * 60000;
const COVER_ROUNDS = 5;
/** 从面板点开的，人在等着，最多等这么久 */
const PANEL_COVER_MS = 5000;

const scenes = new Set();
let log = () => {};
let watch = null;
let news = null;
let checkTimer = null;
let guests = [];
let guestsTurn = 0;
let delivering = false;
/** 正在给下一封信准备的封面 */
let parcel = null;
let parcelRounds = 0;
let parcelTimer = null;
let peeking = false;

const enabled = (option) => {
    try {
        return readOptions()[option] !== '关闭';
    } catch {
        return true;
    }
};

function ensureStyle(doc) {
    let node = doc.getElementById(STYLE_ID);
    if (!node) {
        node = doc.createElement('style');
        node.id = STYLE_ID;
        doc.head.append(node);
    }
    const css = visitorCss + newsCss;
    if (node.textContent !== css) node.textContent = css;
}

/* ── 串门 ───────────────────────────────────────────────────────────────── */

const showGuests = () => {
    const list = enabled(OPTIONS.friendPets) ? guests : [];
    for (const scene of scenes) scene.visitors.update(list);
};

/** 名单变了：把前几位的封面找齐再请出来，晚到的旧名单作废 */
async function onGuests(list) {
    const turn = (guestsTurn += 1);
    const next = await Promise.all(list.slice(0, MAX_GUESTS + 2).map(async (guest) => {
        if (!guest.appid) return guest;
        const game = await source.gameArt(guest.appid).catch(() => null);
        return { ...guest, game: guest.game || game?.name || '', art: game?.art.capsule ?? [] };
    }));
    if (turn !== guestsTurn) return;
    guests = next;
    showGuests();
}

/* ── 快报 ───────────────────────────────────────────────────────────────── */

const spread = (doc, entries, scene, from, covers) => openFriendNews(doc, entries, {
    from,
    covers,
    onChat: (friend) => source.openChat(friend.id),
    onSpread: () => scene?.mail.setEmpty(true),
    onReturned: () => {
        scene?.mail.setEmpty(false);
        setTimeout(() => scene?.mail.withdraw(), 320);
    },
});

const dropParcel = () => {
    clearTimeout(parcelTimer);
    parcel?.dispose();
    parcel = null;
    parcelRounds = 0;
};

async function deliver() {
    if (delivering || !news || !enabled(OPTIONS.friendNews)) return;
    delivering = true;
    try {
        const scene = [...scenes].find((item) => !item.parked && item.visitors.spot() != null);
        if (!scene) return;
        const entries = await news.letter();
        if (!entries.length) return;
        // 高清封面全下好、确认打得开，才送信
        parcel ??= createCovers({ hd: true });
        const covers = parcel;
        const whole = await covers.load(entries);
        if (!news || parcel !== covers) return; // 这期间关掉了
        parcelRounds += 1;
        if (!whole && parcelRounds < COVER_ROUNDS) {
            clearTimeout(parcelTimer);
            parcelTimer = setTimeout(deliver, COVER_RETRY_MS);
            return;
        }
        // 舞台不在就先留着，回来直接送
        if (!scenes.has(scene) || scene.parked || scene.visitors.spot() == null) return;
        clearTimeout(parcelTimer);
        parcel = null;
        parcelRounds = 0;
        let opened = false;
        const keys = entries.map((entry) => entry.key);
        news.markShown();
        scene.mail.deliver({
            title: newsTitle(entries),
            avatars: [...new Map(entries.map((entry) => [entry.friend.id, entry.friend.avatar])).values()].filter(Boolean),
            count: entries.length,
            onOpen: (from) => {
                opened = true;
                news?.markRead(keys);
                spread(scene.doc, entries, scene, from, covers);
            },
            onDismiss: () => news?.markRead(keys),
            // 没拆就收走了；拆开的等看完再删
            onGone: () => { if (!opened) covers.dispose(); },
        });
    } catch (err) {
        log('好友快报没送成', err);
    } finally {
        delivering = false;
    }
}

const check = async () => {
    if (!enabled(OPTIONS.friendNews)) return;
    await news.refresh();
    await deliver();
};

/* ── 对外 ───────────────────────────────────────────────────────────────── */

/** 桌宠舞台搭好后接进来 */
export function attachFriends(doc, stage, rig) {
    ensureStyle(doc);
    const visitors = mountVisitors(stage, {
        rig,
        onOpen: (info) => source.openChat(info.id),
        onDismiss: (info) => watch?.dismiss(info),
        onGone: (info) => watch?.gone(info),
    });
    const scene = { doc, visitors, mail: mountMail(stage, { rig, visitors }), parked: false };
    scenes.add(scene);
    if (enabled(OPTIONS.friendPets)) visitors.update(guests);
    deliver();
    return {
        cheer: visitors.cheer,
        relayout() {
            scene.mail.relayout();
            visitors.relayout();
        },
        park() {
            scene.parked = true;
            visitors.park();
        },
        resume() {
            scene.parked = false;
            visitors.resume();
            deliver();
        },
        dispose() {
            scenes.delete(scene);
            scene.mail.dispose();
            visitors.dispose();
        },
    };
}

/** 插件启动时开始盯好友；返回停下来的函数 */
export function startFriends(options = {}) {
    log = options.log ?? log;
    news = createFriendNews({ source, storage: window.localStorage, log });
    watch = createFriendWatch({
        read: source.readFriends,
        onChange: (list) => { onGuests(list).catch((err) => log('串门名单出错', err)); },
    });
    syncFriends();
    const first = setTimeout(check, FIRST_CHECK_MS);
    checkTimer = setInterval(check, CHECK_MS);
    return () => {
        clearTimeout(first);
        clearInterval(checkTimer);
        dropParcel();
        watch.stop();
        watch = null;
        news = null;
        guests = [];
    };
}

/** 设置改了：关掉的立刻请回去，打开的马上开始 */
export function syncFriends() {
    if (!watch) return;
    if (enabled(OPTIONS.friendPets)) watch.start();
    else watch.stop();
    showGuests();
    if (enabled(OPTIONS.friendNews)) return;
    dropParcel();
    for (const scene of scenes) scene.mail.withdraw();
}

/**
 * 面板里的「看看这周的」：把最近 7 天的都摊开，不影响每周那封信。
 * @param {(text: string) => void} [onStep]  正在做什么
 * @returns {Promise<string>} 没有可看的时候说明原因；摊开了返回空字符串
 */
export async function showFriendNews(fallbackDoc, onStep) {
    if (!news) return 'Steam 还没准备好，稍等一下再试。';
    let entries = await news.cards();
    if (!entries.length) {
        await news.refresh({ force: true });
        entries = await news.cards();
    }
    if (!entries.length) {
        const error = news.failure();
        return error ? `没取到好友动态（${error}），过一会儿再试。` : '这一周还没有好友打满新游戏。';
    }
    const doc = [...scenes].find((scene) => !scene.parked)?.doc ?? fallbackDoc;
    if (peeking) return ''; // 连点了两下
    peeking = true;
    try {
        ensureStyle(doc);
        onStep?.('正在下载封面…');
        const covers = createCovers();
        await covers.load(firstLook(entries), PANEL_COVER_MS);
        spread(doc, entries, null, null, covers);
    } finally {
        peeking = false;
    }
    return '';
}

/** 诊断数据里的一行：只有数字和原因 */
export function describeFriends() {
    const friends = source.readFriends();
    const count = (test) => friends.filter(test).length;
    const list = friends ? `${friends.length} 位 · 在线 ${count((f) => f.online)} · 在玩 ${count((f) => f.gameKey)}` : '没读到列表';
    return `好友 ${list} · 快报 ${news?.summary() ?? '未启动'}`;
}
