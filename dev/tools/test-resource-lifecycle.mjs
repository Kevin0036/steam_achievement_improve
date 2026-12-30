/** Offline resource regressions. No Steam, filesystem writes or real IPC. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { artImage } from '../../millennium/themes/AchievementCollection/src/js/ac/cardview.js';
import { loadBadge, __clearBadgeCache } from '../../millennium/themes/AchievementCollection/src/js/ac/badges.js';

test('借阅超时只撤销自己的等待，最后一个读者取消时立即停止轮询', async t => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    let calls = 0;
    globalThis.badgeStore = { GetCommunityItemDefinitions() { calls++; return []; } };
    t.after(() => { __clearBadgeCache(); delete globalThis.badgeStore; });
    const a = new AbortController(), b = new AbortController();
    const first = loadBadge(777, a);
    const second = loadBadge(777, b);
    assert.equal(calls, 1);
    a.abort();
    assert.equal(await first, null);
    t.mock.timers.tick(200);
    assert.equal(calls, 2);
    b.abort();
    assert.equal(await second, null);
    t.mock.timers.tick(5000);
    assert.equal(calls, 2);
    const reader = loadBadge(777);
    assert.equal(calls, 3);
    t.mock.timers.tick(3000);
    assert.equal((await reader).status, 'ready');
});

test('封面候选去重、失败冷却、跨文档隔离和超时恢复', t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 });
    const doc = { createElement: () => Object.assign(new EventTarget(), { setAttribute() {}, dataset: {} }) };
    const image = context => artImage(context, ['first', 'first', 'fallback'], 'cover');
    const first = image(doc);
    first.dispatchEvent(new Event('error'));
    assert.equal(first.src, 'fallback');
    assert.equal(image(doc).src, 'fallback');
    assert.equal(image({ ...doc }).src, 'first');
    t.mock.timers.tick(30001);
    assert.equal(image(doc).src, 'first');
});

test('同文档重入不叠加定时器，样式刷新独立于钩子修复，销毁后移除监听', async () => {
    const src = readFileSync(new URL('../../millennium/themes/AchievementCollection/plugin/src/index.js', import.meta.url), 'utf8');
    const window = new EventTarget();
    let time = 0, ipc = 0, styles = 0, hooks = 0, watching = 0, friends = 0, synced = 0;
    const timers = new Set();
    window.setInterval = fn => { timers.add(fn); return fn; };
    window.clearInterval = fn => timers.delete(fn);
    window.MILLENNIUM_BACKEND_IPC = { postMessage: () => ipc++ };
    const noop = () => {};
    const env = {
        window, AbortController, Date: { now: () => time }, PLUGIN_VERSION: 'test', PLUGIN_NAME: 'test',
        waitForGlobal: async () => ({}), buildPanel: noop, syncShowcaseCovers: noop,
        refreshLibraryStyles: () => styles++, installLibraryWindowHook: () => hooks++,
        disposeBottomBarPets: noop, disposeLibraryStyles: noop,
        installClearWatch: () => { watching++; return () => watching--; },
        startFriends: () => { friends++; return () => friends--; }, syncFriends: () => synced++,
    };
    const evaluate = () => runInNewContext(src.replace(/^import .*$/gm, ''), { ...env });
    evaluate(); evaluate();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([timers.size, ipc, styles, hooks], [1, 1, 1, 1]);
    assert.equal(watching, 1, '重入只挂一份成就监听');
    assert.equal(friends, 1, '重入只盯一份好友');
    for (const elapsed of [60000, 120000, 180000]) {
        time = elapsed;
        for (const tick of timers) tick();
    }
    assert.deepEqual([ipc, styles], [2, 4]);
    window.dispatchEvent(new Event('unload'));
    time += 180000;
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('ac:settings-changed'));
    assert.deepEqual([timers.size, ipc, styles], [0, 2, 4]);
    assert.equal(watching, 0, '销毁后不再监听成就');
    assert.deepEqual([friends, synced], [0, 0], '销毁后不再盯好友，也不再响应设置');
});
