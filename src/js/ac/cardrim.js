/**
 * 卡片的厚度：一圈真正的 3D 侧边。
 *
 * 四条直边各一片，四个圆角各拆成几片小面，拼成一圈连续的圆角柱面。只给正在检视或正在入册的
 * 那一张卡做，静止在册子里的卡不受影响，所以不增加翻页的负担。
 * 明暗按每一片的法线和固定光源算，卡一转，侧边的受光跟着变；一片只有十来像素宽，重绘很便宜。
 *
 * 材质是鎏金：整圈烫金的硬卡，横向细拉丝，受光的一面几乎发白。
 */

const DEPTH = 0.038; // 相对卡宽
const RADIUS = 0.056;
const SEGMENTS = 6; // 每个圆角拆几片

// 固定灯在左上前方（和 tokens.css 的 --ac-light-az 同一盏）。屏幕坐标：x 向右、y 向下、z 朝读者
const LIGHT = [-0.42, -0.6, 0.68];

/**
 * 往 preserve-3d 的 host 里加一圈侧边。host 和卡片同样大小。
 * offset 是侧边中线的 z：检视卡以厚度中线为轴（0），入册替身让正面贴着原平面（-depth / 2）。
 * @returns {{ depth: number, light(pitch: number, yaw: number): void }}
 */
export function addRim(host, { width, height, offset = null }) {
    const doc = host.ownerDocument;
    const depth = DEPTH * width;
    const z = offset === 'behind' ? -depth / 2 : 0;
    const r = RADIUS * width;
    const [hx, hy] = [width / 2 - r, height / 2 - r];
    const root = doc.createElement('div');
    root.className = 'ac-rim';
    root.setAttribute('aria-hidden', 'true');
    const pieces = [];

    /** 从 a 到 b 的一片；phi 是朝外的法线方向（弧度，屏幕坐标） */
    const piece = (ax, ay, bx, by, phi, corner) => {
        const node = doc.createElement('i');
        const length = Math.hypot(bx - ax, by - ay) + (corner ? 0.7 : 0.4); // 相邻两片微微搭接，不露缝
        const tall = depth + 0.4;
        node.style.cssText =
            `width:${length.toFixed(2)}px;height:${tall.toFixed(2)}px;margin:${(-tall / 2).toFixed(2)}px 0 0 ${(-length / 2).toFixed(2)}px;` +
            `transform:translate3d(${((ax + bx) / 2).toFixed(2)}px,${((ay + by) / 2).toFixed(2)}px,${z.toFixed(2)}px) rotateZ(${((phi * 180) / Math.PI + 90).toFixed(3)}deg) rotateX(90deg)`;
        root.append(node);
        pieces.push({ node, nx: Math.cos(phi), ny: Math.sin(phi), dark: -1, glow: -1 });
    };

    const quarter = Math.PI / 2;
    const sides = [
        [-hx, -height / 2, hx, -height / 2, -quarter],
        [width / 2, -hy, width / 2, hy, 0],
        [hx, height / 2, -hx, height / 2, quarter],
        [-width / 2, hy, -width / 2, -hy, Math.PI],
    ];
    for (const side of sides) piece(...side, false);
    for (const [cx, cy, from] of [[hx, -hy, -quarter], [hx, hy, 0], [-hx, hy, quarter], [-hx, -hy, Math.PI]]) {
        for (let i = 0; i < SEGMENTS; i += 1) {
            const a = from + (quarter * i) / SEGMENTS;
            const b = from + (quarter * (i + 1)) / SEGMENTS;
            piece(cx + r * Math.cos(a), cy + r * Math.sin(a), cx + r * Math.cos(b), cy + r * Math.sin(b), (a + b) / 2, true);
        }
    }

    host.append(root);

    return {
        depth,
        /** 卡转到 pitch / yaw（度）时，每一片的受光。变化不到一档就不写，静止时零开销 */
        light(pitch, yaw) {
            const [a, b] = [(pitch * Math.PI) / 180, (yaw * Math.PI) / 180];
            const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
            for (const item of pieces) {
                // transform 是 rotateX(pitch) rotateY(yaw)：法线先绕 y 再绕 x
                const x = item.nx * cb;
                const z1 = -item.nx * sb;
                const y = item.ny * ca - z1 * sa;
                const z2 = item.ny * sa + z1 * ca;
                if (z2 < -0.02) continue; // 背对读者的那半圈看不见
                const facing = Math.max(0, x * LIGHT[0] + y * LIGHT[1] + z2 * LIGHT[2]);
                const dark = Math.round((1 - Math.min(1, 0.42 + facing * 0.9)) * 25) / 25;
                const glow = Math.round(facing ** 7 * 20) / 20;
                if (dark !== item.dark) item.node.style.setProperty('--dark', String((item.dark = dark)));
                if (glow !== item.glow) item.node.style.setProperty('--glow', String((item.glow = glow)));
            }
        },
    };
}
