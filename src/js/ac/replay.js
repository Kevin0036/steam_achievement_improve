// Steam Replay 的完成记录按集合排列，同一款游戏的本体和 DLC 各占一行。
const AWARD = '[style*="--award-base"][style*="--award-height"]';
const COPY = '一键截图并复制';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function findGrid() {
    // CSS Modules 的名称可能变化。奖章尺寸变量只在年度完成列表使用。
    return document.querySelector(AWARD)?.parentElement?.parentElement?.parentElement;
}

function readRow(row) {
    const [cover, award, info] = row.children;
    const img = cover?.querySelector('img');
    const name = info?.firstElementChild?.textContent.trim() || img?.alt || cover?.textContent.trim();
    const date = info?.children[1]?.textContent.trim();
    if (!name || !date || !award?.querySelector(AWARD) || (!img?.src && !cover?.textContent.trim())) return null;
    return {
        // 与 showcase.css 同步。直接读原生紫色奖章，后台标签页无需等待动画帧。
        name, date, dlc: !!award.querySelector('stop[stop-color="#B658C4" i], .TXcYUD1Db2M-'),
        src: img?.currentSrc || img?.src || '',
    };
}

async function collect(grid) {
    const title = grid.parentElement.firstElementChild?.textContent.trim() || '已完成的成就集合';
    const count = Number(title.match(/[\d,，\s]+/g)?.map(s => s.replace(/\D/g, '')).find(Boolean));
    const more = grid.nextElementSibling?.querySelector('button, [role="button"]');
    more?.click();
    // React 先扩展列表，随后异步补全游戏、DLC 信息及封面。
    let previous = '';
    let stable = 0;
    for (let i = 0; i < 100; ++i) {
        await delay(150);
        if (!grid.isConnected) throw new Error('页面已切换');
        const rows = Array.from(grid.children, readRow);
        if (!rows.length || rows.some(r => !r) || (count && rows.length < count) || more?.isConnected) continue;
        const state = JSON.stringify(rows);
        stable = previous === state ? stable + 1 : 0;
        previous = state;
        if (stable >= 3) return { title, rows };
    }
    throw new Error('列表尚未加载完整，请重试');
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const timer = setTimeout(() => { img.src = ''; reject(new Error('图片加载超时')); }, 8000);
        img.crossOrigin = 'anonymous';
        img.onload = () => { clearTimeout(timer); resolve(img); };
        img.onerror = () => { clearTimeout(timer); reject(new Error('图片加载失败')); };
        img.src = src;
    });
}

async function loadCover(src) {
    if (!src) return null; // 与 Steam 无图时显示游戏名的行为一致
    try { return await loadImage(src); } catch (error) {
        const url = new URL(src, location.href);
        if (!url.hostname.endsWith('.steamstatic.com') || !url.pathname.startsWith('/store_item_assets/')) throw error;
        return loadImage('https://shared.steamstatic.com' + url.pathname);
    }
}

function badge(dlc) {
    const value = getComputedStyle(document.documentElement).getPropertyValue(dlc ? '--ac-badge-img-dlc' : '--ac-badge-img');
    // SVG 内的渐变引用 url(#…) 也含右括号，必须匹配最外层的闭合引号。
    const src = value.trim().match(/^url\((["']?)(data:image\/svg\+xml,.+)\1\)$/)?.[2];
    if (!src) throw new Error('徽章尚未加载，请重试');
    return loadImage(src);
}

// 浏览器屏幕截图只能截到可见区域。按回顾页顺序在离屏画布上重绘全部行，按钮不入画。
export async function replayPng(grid) {
    const { title, rows } = await collect(grid);
    const cols = rows.length === 1 ? 1 : 2;
    const width = cols * 880 + 48;
    const height = 150 + Math.ceil(rows.length / cols) * 140;
    const scale = Math.min(1, 16000 / height, Math.sqrt(26000000 / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#203e5b');
    bg.addColorStop(.55, '#191f35');
    bg.addColorStop(1, '#40355b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 44px "Microsoft YaHei", sans-serif';
    ctx.fillText(title, width / 2, 80, width - 80);
    ctx.textAlign = 'left';
    const [base, dlc] = await Promise.all([badge(false), rows.some(r => r.dlc) ? badge(true) : null]);
    // 限制并发和峰值解码内存，尤其是有几百个集合的回顾。
    for (let start = 0; start < rows.length; start += 6) {
        await Promise.all(rows.slice(start, start + 6).map(async (row, offset) => {
            const i = start + offset;
            const cover = await loadCover(row.src);
            const x = 34 + (i % cols) * 880;
            const y = 124 + Math.floor(i / cols) * 140;
            ctx.fillStyle = '#080f1b80';
            ctx.fillRect(x, y, 860, 120);
            if (cover) ctx.drawImage(cover, x, y, 257, 120);
            else {
                ctx.fillStyle = '#122639';
                ctx.fillRect(x, y, 257, 120);
                ctx.fillStyle = '#c6d2df';
                ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
                ctx.fillText(row.name, x + 14, y + 66, 229);
            }
            ctx.drawImage(row.dlc ? dlc : base, x + 277, y + 22, 64, 76);
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 26px "Microsoft YaHei", sans-serif';
            if (ctx.measureText(row.name).width <= 480) {
                ctx.fillText(row.name, x + 360, y + 53);
            } else {
                ctx.font = 'bold 22px "Microsoft YaHei", sans-serif';
                const chars = Array.from(row.name);
                let end = chars.length;
                while (end > 1 && ctx.measureText(chars.slice(0, end).join('')).width > 480) end--;
                const space = chars.lastIndexOf(' ', end);
                if (space > end / 2) end = space;
                ctx.fillText(chars.slice(0, end).join(''), x + 360, y + 33, 480);
                ctx.fillText(chars.slice(end).join('').trim(), x + 360, y + 60, 480);
            }
            ctx.fillStyle = '#c6d2df';
            ctx.font = '22px "Microsoft YaHei", sans-serif';
            ctx.fillText(row.date, x + 360, y + 92, 480);
        }));
    }
    return new Promise((resolve, reject) => canvas.toBlob(blob => {
        canvas.width = 0;
        if (blob) resolve(blob);
        else reject(new Error('无法生成长图'));
    }, 'image/png'));
}

async function copyReplay(grid, button) {
    button.disabled = true;
    button.textContent = '正在生成全部集合长图…';
    try {
        const png = replayPng(grid);
        let writing;
        try {
            // 在点击手势仍有效时提交，图片可稍后生成。部分 CEF 会立即拒绝写入或一直不返回。
            writing = navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => true, () => false);
        } catch { writing = false; }
        const blob = await png;
        if (await Promise.race([writing, delay(3500).then(() => false)])) {
            button.textContent = '已复制全部集合长图';
        } else {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = 'Steam年度回顾-成就集合.png';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 60000);
            button.textContent = '剪贴板不可用，已请求下载 PNG';
        }
    } catch (err) {
        button.textContent = err.message;
    } finally {
        setTimeout(() => { button.textContent = COPY; button.disabled = false; }, 2800);
    }
}

export function mountReplay() {
    if (window.__acReplayMounted) return;
    window.__acReplayMounted = true;
    let current;
    function sync() {
        if (current?.isConnected) return;
        const grid = findGrid();
        if (!grid) return;
        current = grid;
        grid.dataset.acReplayGrid = '';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ac-replay-copy';
        button.textContent = COPY;
        button.addEventListener('click', () => copyReplay(grid, button));
        grid.before(button);
        console.info('[AC Replay] 已挂载成就集合', grid.children.length);
    }
    const observe = () => {
        new MutationObserver(sync).observe(document, { childList: true, subtree: true });
        sync();
    };
    // 服务端渲染的列表须等 React 接管之后再插入按钮。
    if (document.readyState === 'complete') setTimeout(observe, 1000);
    else window.addEventListener('load', () => setTimeout(observe, 1000), { once: true });
}
