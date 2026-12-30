/**
 * Steam 年度回顾（Steam Replay）：每款游戏每个月玩了多久。
 *
 * 全成就后又玩过的老卡，靠它知道后来玩了多少（见 cleartime.js 的 boundByReplay）。
 * 客户端自带的脚本里没有这个接口的封装，这里自己编请求、解回应，经客户端已有的 CM 连接发出，
 * 和 datasource.js 里其它 Player.* 请求走同一条路：只问 Valve、只问自己的账号，不需要密钥，也不要求回顾设为公开。
 *
 * 口径（Valve 的说明）：从 2022 年开始；每年只算 1 月 1 日到 12 月 14 日（GMT）；离线游玩不计。
 * 字段编号取自 SteamDatabase/Protobufs 的 webui/service_salefeature.proto。
 */

import { nested, readFields, sendRaw } from './rawservice.js';

export const REPLAY_FIRST_YEAR = 2022;
const METHOD = 'SaleFeature.GetUserYearInReview#1';

/** 现在能查到的最近一年：当年的回顾在 12 月 15 日之后才有 */
export function latestReplayYear(now = Date.now()) {
    const date = new Date(now);
    const released = date.getUTCMonth() === 11 && date.getUTCDate() >= 15;
    return date.getUTCFullYear() - (released ? 0 : 1);
}

/** CSaleFeature_GetUserYearInReview_Request { fixed64 steamid = 1; uint32 year = 2; } */
export function encodeRequest(steamid, year) {
    const bytes = new Uint8Array(12);
    const view = new DataView(bytes.buffer);
    view.setUint8(0, 0x09);
    view.setBigUint64(1, BigInt(steamid), true);
    view.setUint8(9, 0x10);
    view.setUint8(10, (year & 0x7f) | 0x80);
    view.setUint8(11, year >> 7);
    return bytes;
}

/** @returns {Array<{at:number, games:Array<[number, number]>}>} 每月：月初时间、[appid, 秒] */
export function readReplay(reader) {
    const months = [];
    let month = null;
    let game = null;
    const stats = nested({ 1: (r) => { game[1] = r.readUint32(); } });
    const monthGame = (r) => {
        game = [0, 0];
        nested({ 1: (inner) => { game[0] = inner.readUint32(); }, 2: stats })(r);
        if (game[0] > 0 && game[1] > 0) month.games.push(game);
    };
    const monthly = (r) => {
        month = { at: 0, games: [] };
        nested({ 1: (inner) => { month.at = inner.readUint32(); }, 4: monthGame })(r);
        if (month.at > 0) months.push(month);
    };
    // 回应.1 stats → .3 playtime_stats → .5 months
    readFields(reader, { 1: nested({ 3: nested({ 5: monthly }) }) });
    return months;
}

/**
 * 发一次请求。
 * @param {object} deps
 * @param {object} deps.service   客户端的 Player 服务，只借它拿到消息外壳的类
 * @param {object} deps.transport 客户端的 CM 连接
 * @returns {Promise<Array<{at:number, games:Array<[number, number]>}>>} 没有数据时是空数组；失败时抛错
 */
export async function fetchReplay({ service, transport, steamid, year }) {
    return (await sendRaw({
        service, transport, method: METHOD, bytes: encodeRequest(steamid, year), read: readReplay,
        options: { bConstMethod: true, ePrivilege: 1 },
    })) ?? [];
}
