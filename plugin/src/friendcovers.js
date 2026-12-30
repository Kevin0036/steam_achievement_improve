/**
 * 快报卡面用的封面：整张下到内存里，确认打得开才算数；看完就删。
 * 不经过浏览器的磁盘缓存，删了就是真没了。一封信（或面板里看一次）各用各的一份。
 */

import { frontArtUrls } from '../../src/js/ac/cardview.js';
import { peekTone, sampleTone } from '../../src/js/ac/tone.js';

/** 一次在后台下几张 */
const LINES = 3;
/** 高清图一张 1～2 MB，一周的卡特别多时，排在后面的用普通大小 */
const HD_MAX = 24;
const TIMEOUT_MS = 60000;

const heroUrls = (art, hd) => (hd ? frontArtUrls(art, { hiRes: true }) : frontArtUrls(art).filter((url) => !/_2x\.\w+(\?|$)/.test(url)));
const smallUrls = (art) => [...(art?.header ?? []), ...(art?.capsule ?? [])];
/** 没有主视觉的用横幅、竖封面顶上 */
export const coverUrls = (art, hd = false) => [...heroUrls(art, hd), ...smallUrls(art)];

/** 横幅只有几十 KB，虚化成一小张底图：只留颜色和明暗，看不出字和轮廓 */
function blurOf(img) {
    const canvas = document.createElement('canvas');
    canvas.width = 80;
    canvas.height = 68;
    const { naturalWidth: w, naturalHeight: h } = img;
    const scale = Math.max(canvas.width / w, canvas.height / h) * 1.5; // 画大一圈，虚化后四边不发白
    const context = canvas.getContext('2d');
    context.filter = 'blur(9px) saturate(1.15)';
    context.drawImage(img, (canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale);
    return canvas;
}

/** @param {{hd?: boolean}} [options]  hd：用 2 倍高清图（没有的退回普通大小） */
export function createCovers({ hd = false } = {}) {
    /** appid → { src, tone, done, task }。tone 是卡面底色，只留在这里，不进收藏册的缓存；done = 下好了，或者确定没有；task 失败后清空，下次再下 */
    const jobs = new Map();
    const stop = new AbortController();

    /** 按顺序试，返回第一张打得开的。一张都没有是 null；是网络不通就抛出，留着再试 */
    const download = async (urls) => {
        let broken = false;
        for (const url of urls) {
            let src = '';
            try {
                const response = await fetch(url, {
                    cache: 'no-store', credentials: 'omit', signal: AbortSignal.any([stop.signal, AbortSignal.timeout(TIMEOUT_MS)]),
                });
                if (!response.ok) {
                    broken ||= response.status >= 500 || response.status === 429;
                    continue;
                }
                src = URL.createObjectURL(await response.blob());
                const img = new Image();
                img.src = src;
                await img.decode();
                if (stop.signal.aborted) throw new Error('stopped');
                return { url, src, img };
            } catch {
                if (src) URL.revokeObjectURL(src);
                if (stop.signal.aborted) throw new Error('stopped');
                // 本机没有这张时也会报错，不算网络问题
                broken ||= !src && !url.startsWith('/');
            }
        }
        if (broken) throw new Error('offline');
        return null;
    };

    /** 要这款的封面：没下过就开始下 */
    const want = ({ appid, art }, big = hd) => {
        let job = jobs.get(appid);
        if (!job) jobs.set(appid, job = { src: '', tone: peekTone(appid), done: false, task: null });
        if (job.done || job.task) return job;
        job.task = download(coverUrls(art, big)).then(async (found) => {
            if (found) {
                job.src = found.src;
                if (heroUrls(art, big).includes(found.url)) job.tone ??= await sampleTone(document, found.src, 1.25);
            }
            job.done = true;
        }).catch(() => { job.task = null; });
        return job;
    };

    return {
        want,

        /** 垫在下面的虚化底图；没有就是 null */
        async blur({ art }) {
            try {
                const found = await download(smallUrls(art));
                if (!found) return null;
                URL.revokeObjectURL(found.src);
                return blurOf(found.img);
            } catch {
                return null;
            }
        },

        /**
         * 把这些卡的封面都下好。
         * @param {number} [limit]  最多等多久（毫秒），到点先返回，剩下的继续下
         * @returns {Promise<boolean>} 是不是全下好了
         */
        async load(entries, limit = 0) {
            const queue = entries.map((entry, i) => [entry.card, hd && i < HD_MAX]);
            const all = Promise.all(Array.from({ length: LINES }, async () => {
                while (queue.length && !stop.signal.aborted) await want(...queue.shift()).task;
            }));
            let timer = null;
            await (limit ? Promise.race([all, new Promise((resolve) => { timer = setTimeout(resolve, limit); })]) : all);
            clearTimeout(timer);
            return !stop.signal.aborted && entries.every((entry) => jobs.get(entry.card.appid)?.done);
        },

        /** 看完了：没下完的停下，下好的从内存里删掉 */
        dispose() {
            stop.abort();
            for (const job of jobs.values()) if (job.src) URL.revokeObjectURL(job.src);
            jobs.clear();
        },
    };
}
