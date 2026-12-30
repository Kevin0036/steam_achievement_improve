/**
 * 发送客户端脚本里没有导出封装的服务请求。
 *
 * 请求自己编、回应自己解，经客户端已有的 CM 连接发出，和其它 Player.* 请求走同一条路：
 * 只问 Valve，不需要密钥。用到的两处：年度回顾（yearreplay.js）和好友动态（friendnews.js）。
 */

/** 按字段编号读一层，没列出来的跳过。reader 是客户端自带的 protobuf BinaryReader */
export function readFields(reader, handlers) {
    while (reader.nextField()) {
        if (reader.isEndGroup()) break;
        const handle = handlers[reader.getFieldNumber()];
        if (handle) handle(reader);
        else reader.skipField();
    }
}

export const nested = (handlers) => (reader) => reader.readMessage(null, (_, inner) => readFields(inner ?? reader, handlers));

const varint = (value) => {
    const out = [];
    let rest = Number(value);
    while (rest > 127) {
        out.push((rest % 128) | 128);
        rest = Math.floor(rest / 128);
    }
    out.push(rest);
    return out;
};

/** 编一条只有整数和文字的消息：[[字段编号, 数字或文字], …]，空值跳过 */
export function encodeFields(fields) {
    const out = [];
    for (const [number, value] of fields) {
        if (value == null) continue;
        if (typeof value === 'string') {
            const text = new TextEncoder().encode(value);
            out.push(...varint(number * 8 + 2), ...varint(text.length), ...text);
        } else {
            out.push(...varint(number * 8), ...varint(value));
        }
    }
    return new Uint8Array(out);
}

/**
 * @param {object} deps
 * @param {object} deps.service    客户端的 Player 服务，只借它拿到消息外壳的类
 * @param {object} deps.transport  客户端的 CM 连接
 * @param {string} deps.method     例如 `UserNews.GetUserNews#1`
 * @param {Uint8Array} deps.bytes  编好的请求
 * @param {(reader: object) => any} deps.read  解回应
 * @returns {Promise<any>} read 的返回值；失败时抛错
 */
export async function sendRaw({ service, transport, method, bytes, read, options }) {
    let shell = null;
    service.GetUserAchievements({ SendMsg: (_name, message) => { shell = message; return Promise.resolve(null); } }, { appid: 0, steamid: '0' });
    const Message = shell?.constructor;
    if (typeof Message?.Init !== 'function') throw new Error('客户端的消息格式变了');

    class Request {
        serializeBinary() { return bytes; }
    }
    class Response {
        value = null;
        static deserializeBinaryFromReader(target, reader) {
            target.value = read(reader);
            return target;
        }
    }
    const result = await transport.SendMsg(method, Message.Init(Request), Response, options);
    const code = result?.GetEResult?.();
    if (code !== 1) throw new Error(`eresult-${code ?? 'none'}`);
    return result.Body()?.value ?? null;
}
