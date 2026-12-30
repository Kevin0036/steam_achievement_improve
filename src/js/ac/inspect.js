/** 单卡检视。只在打开时量一次书与窗口，抽出和插回共用同一条时间轴。 */
import STR from './strings.js';
import { createCardFront, createCardBack } from './cardview.js';
import { addRim } from './cardrim.js';

const SLIDE = 320;
const DURATION = 700;
const SETTLE = 260; // 放回之前先转正；ready 才有的装饰（插画放大、镭射、影子）同时退掉，见 book.css
const LEAVE = 520; // 重新入册：从端详位离场
const clamp = (x, limit) => Math.max(-limit, Math.min(limit, x));
// 松手后不回到正对读者，留一点侧身：厚边和纵深一直看得见
const REST = { pitch: 8, yaw: 24 };
const pose = (x, y, scale) => `translate(${x}px, ${y}px) scale(${scale})`;

// 临界阻尼 x'' + 2ωx' + ω²(x − goal) = 0 的解析解。时间单位为秒。
export function spring(value) {
    return {
        value, goal: value, speed: 0,
        advance(dt, omega) {
            const d = this.value - this.goal;
            const b = this.speed + omega * d;
            const decay = Math.exp(-omega * dt);
            this.value = this.goal + (d + b * dt) * decay;
            this.speed = (this.speed - omega * b * dt) * decay;
            if (Math.abs(this.value - this.goal) < 0.04 && Math.abs(this.speed) < 0.5) {
                this.value = this.goal;
                this.speed = 0;
                return false;
            }
            return true;
        },
    };
}

/** 按下不拦截 click。只有跨过阈值才接管，避免延迟翻页或吞掉轻微手抖。 */
export function watchPull(event, open) {
    const win = event.view ?? event.target.ownerDocument.defaultView;
    const controller = new win.AbortController();
    const stop = () => controller.abort();
    const options = { capture: true, signal: controller.signal };
    win.addEventListener('pointermove', e => {
        if (e.pointerId !== event.pointerId) return;
        if (!(e.buttons & 1)) return stop();
        if (Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < 10) return;
        stop();
        open();
    }, options);
    for (const name of ['pointerup', 'pointercancel']) {
        win.addEventListener(name, e => { if (e.pointerId === event.pointerId) stop(); }, options);
    }
    // 只响应窗口失焦，捕获阶段还会收到上一个焦点卡的 blur。
    win.addEventListener('blur', stop, { signal: controller.signal });
    return stop;
}

/**
 * @param {{exit:'up'|'down'|'center', prepare:() => void, start:() => void}|null} [options.replay] 给了才有「重新入册」：
 *   exit 是卡片离场的方向；prepare 在卡片停稳后（或指针移到按钮上时）调用，可能不止一次；start 在卡片离场、检视收起之后调用
 */
export function inspectCard({ book, source, card, owner, applyTone, reduceMotion, onExit, replay = null }) {
    const doc = book.ownerDocument;
    const win = doc.defaultView;
    const slot = source.closest('.ac-slot');
    const tilt = source.querySelector('.ac-card__tilt');
    const box = book.getBoundingClientRect();
    const rect = slot.getBoundingClientRect();
    if (!rect.width || !box.height) return null;
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const dx = cx - rect.left - rect.width / 2;
    const dy = cy - rect.top - rect.height / 2;
    const scale = 0.78 * box.height / rect.height;
    const width = scale * rect.width;
    const height = scale * rect.height;
    const exitX = dx < 0 ? -rect.width : rect.width;
    const original = source.querySelector('.ac-cf') ? 0 : 180;
    const controller = new win.AbortController();
    const listen = (target, name, handler, capture = false) =>
        target.addEventListener(name, handler, { signal: controller.signal, capture });
    const make = (name, tag = 'div') => {
        const node = doc.createElement(tag);
        node.className = name;
        return node;
    };
    const root = make('ac-inspect');
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', STR.inspect.label(card.name));
    const veil = make('ac-inspect__veil');
    const stage = make('ac-inspect__stage');
    stage.style.cssText = `left:${rect.left - box.left}px;top:${rect.top - box.top}px;width:${rect.width}px;height:${rect.height}px`;
    const mover = make('ac-inspect__card');
    // 按最终像素尺寸排版，四卡也能以原生分辨率读字，仅在出入袋时缩小。
    mover.style.cssText = `left:${(rect.width - width) / 2}px;top:${(rect.height - height) / 2}px;width:${width}px;height:${height}px`;
    const rotor = make('ac-inspect__rotor');
    const cards = [];
    const glare = [];
    for (const side of ['front', 'back']) {
        const face = make('ac-inspect__face ac-inspect__face--' + side);
        const node = make('ac-card');
        node.dataset.appid = String(card.appid);
        const inner = make('ac-card__tilt');
        inner.append(side === 'front' ? createCardFront(doc, card, { owner }) : createCardBack(doc, card));
        node.append(inner);
        cards.push(node);
        glare.push(node.querySelector('.ac-card__glare'));
        face.append(node);
        rotor.append(face);
    }
    const rim = addRim(rotor, { width, height });
    mover.style.setProperty('--card-edge', rim.depth.toFixed(2) + 'px');
    // 卡面里的层次：背景往后退、徽章浮起来，转动时错开；上面再压一层跟着角度走的镭射
    const front = cards[0];
    const layers = [];
    for (const [selector, travel] of [['.ac-cf__artframe', -1.5], ['.ac-cf__rays', 0.5], ['.ac-cf__badge', 2.1], ['.ac-cf__body', 0.8]]) {
        const node = front.querySelector(selector);
        if (node) layers.push([node, travel * width / 100]);
    }
    const holo = make('ac-inspect__holo');
    holo.append(make('', 'i'));
    front.querySelector('.ac-cf').append(holo);
    const cast = make('ac-inspect__cast');
    mover.append(cast);
    mover.append(rotor);
    stage.append(mover);
    const controls = make('ac-inspect__controls');
    const close = make('ac-inspect__close', 'button');
    close.type = 'button';
    close.textContent = STR.inspect.close;
    close.title = STR.inspect.close + ' · Escape';
    close.setAttribute('aria-keyshortcuts', 'Escape');
    const again = replay && !reduceMotion?.matches ? make('ac-inspect__replay', 'button') : null;
    if (again) {
        again.type = 'button';
        again.textContent = STR.inspect.replay;
        again.title = STR.inspect.replay + ' · R';
        again.setAttribute('aria-keyshortcuts', 'R');
        controls.append(again);
    }
    controls.append(close);
    root.append(veil, stage, controls);
    root.dataset.phase = 'opening';
    book.dataset.inspecting = '';
    slot.dataset.inspecting = '';
    book.append(root);
    applyTone(root, card);

    let frame = 0;
    let last = 0;
    let drag = null;
    let animations = [];
    let disposed = false;
    let idle = 0;
    let resize;
    const turn = spring(original);
    const pitch = spring(0);
    const yaw = spring(0);
    const render = () => {
        const y = turn.value + yaw.value;
        // 整块往后退半个厚度：摆正时正面正好落在书页平面上，和袋里露出来的那半张一样大
        rotor.style.transform = `perspective(2300px) translateZ(${-rim.depth / 2}px) rotateX(${pitch.value}deg) rotateY(${y}deg)`;
        const back = Math.cos(y * Math.PI / 180) < 0;
        if (rotor.dataset.side !== (back ? 'back' : 'front')) {
            rotor.dataset.side = back ? 'back' : 'front';
            cards[0].setAttribute('aria-hidden', String(back));
            cards[1].setAttribute('aria-hidden', String(!back));
        }
        rim.light(pitch.value, y);
        // 视差只看偏离正面多少；翻到背面时归零，转回来不会跳
        const side = Math.sin(y * Math.PI / 180);
        const lean = back ? 0 : side;
        const nod = Math.sin(pitch.value * Math.PI / 180);
        for (const [node, travel] of layers) node.style.translate = `${(lean * travel * 2.2).toFixed(2)}px ${(-nod * travel * 2.2).toFixed(2)}px`;
        holo.firstChild.style.transform = `translate(${(lean * 34).toFixed(2)}%, ${(-nod * 40).toFixed(2)}%)`;
        // 影子落在书页上，不跟着卡片竖起来：只随侧身变窄、往背光一侧挪
        const turned = Math.abs(Math.cos(y * Math.PI / 180));
        cast.style.transform = `translate(${(3.4 + side * 3).toFixed(2)}cqw, 5cqw) scaleX(${(0.16 + 0.84 * turned).toFixed(3)})`;
        // 仅驱动反射的 transform，不让彩虹边框跟随弹簧逐帧重绘背景。
        for (const node of glare) {
            node.style.setProperty('--rx', pitch.value + 'deg');
            node.style.setProperty('--ry', yaw.value + 'deg');
        }
    };
    function tick(time) {
        const dt = Math.min(0.05, Math.max(0, time - last) / 1000);
        last = time;
        const spin = !drag && turn.advance(dt, 13);
        const x = pitch.advance(dt, 9);
        const y = yaw.advance(dt, 9);
        render();
        frame = spin || x || y ? win.requestAnimationFrame(tick) : 0;
    }
    function wake() {
        if (reduceMotion?.matches) {
            turn.value = turn.goal;
            render();
        } else if (!frame) {
            last = win.performance.now();
            frame = win.requestAnimationFrame(tick);
        }
    }
    function hover(active) {
        for (const node of cards) node.toggleAttribute('data-hover', active);
        if (!active) {
            pitch.goal = !reduceMotion?.matches ? REST.pitch : 0;
            yaw.goal = !reduceMotion?.matches ? REST.yaw : 0;
            wake();
        }
    }
    function flipOver() {
        if (root.dataset.phase !== 'ready' || drag) return;
        turn.goal += 180;
        wake();
    }
    function move(e) {
        if (root.dataset.phase !== 'ready') return;
        if (drag) {
            if (drag.id !== e.pointerId) return;
            const angle = drag.angle + (e.clientX - drag.x) * 180 / width;
            const dt = Math.max(1, e.timeStamp - drag.time);
            drag.speed = clamp((angle - turn.value) * 1000 / dt, 720);
            drag.time = e.timeStamp;
            turn.value = angle;
            render();
        } else if (!reduceMotion?.matches && e.pointerType !== 'touch') {
            hover(true);
            pitch.goal = clamp((cy - e.clientY) * 30 / height, 15);
            yaw.goal = clamp((e.clientX - cx) * 52 / width, 26);
            wake();
        }
    }
    function release(e) {
        if (!drag || (e.pointerId != null && drag.id !== e.pointerId)) return;
        turn.speed = e.type === 'pointerup' && e.timeStamp - drag.time < 90 ? drag.speed : 0;
        turn.goal = Math.round((turn.value + turn.speed * 0.09) / 180) * 180;
        delete root.dataset.dragging;
        drag = null;
        wake();
    }
    listen(mover, 'pointerdown', e => {
        if (e.button !== 0 || drag || root.dataset.phase !== 'ready') return;
        e.preventDefault();
        // 从现在的姿态接着转：手按着的时候不往静置角度回弹，不然甩出去的角度会差一截
        for (const node of cards) node.removeAttribute('data-hover');
        for (const axis of [pitch, yaw]) {
            axis.goal = axis.value;
            axis.speed = 0;
        }
        root.dataset.dragging = '';
        drag = { id: e.pointerId, x: e.clientX, angle: turn.value, speed: 0, time: e.timeStamp };
        if (e.isTrusted) mover.setPointerCapture(e.pointerId);
    });
    listen(mover, 'pointermove', move);
    listen(mover, 'pointerleave', () => { if (!drag && root.dataset.phase === 'ready') hover(false); });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(mover, name, release);
    listen(win, 'blur', release);

    function cancelAnimations() {
        for (const a of animations) a.cancel();
        animations = [];
    }
    function finish(restoreFocus = false) {
        if (disposed) return;
        disposed = true;
        controller.abort();
        resize?.disconnect();
        win.cancelAnimationFrame(frame);
        win.clearTimeout(idle);
        cancelAnimations();
        source.style.removeProperty('visibility');
        delete slot.dataset.inspecting;
        delete book.dataset.inspecting;
        root.remove();
        onExit();
        if (restoreFocus && source.isConnected) source.focus({ preventScroll: true });
    }
    function animate(el, frames, duration) {
        const a = el.animate(frames, { duration, fill: 'both' });
        animations.push(a);
        return a;
    }
    function ready() {
        source.style.visibility = 'hidden';
        mover.style.transform = pose(dx, dy, 1);
        cancelAnimations();
        root.dataset.phase = 'ready';
        hover(false);
        // 等回正的弹簧停下来再备，不和它抢这几帧
        if (again) idle = win.setTimeout(() => replay.prepare(), 700);
    }

    // 袋口前，两张卡严格共用一条位移曲线。出袋后才解除静态半平面，抬升到中央。
    // 第一段末速为 0.55W / SLIDE，第二段 Hermite 从相同速度开始，落到端详位时速度归零。
    function travel(returning) {
        source.style.removeProperty('visibility');
        const cut = SLIDE / DURATION;
        const ease = 'cubic-bezier(.333333,0,.666667,.816667)';
        const edge = exitX < 0 ? 'inset(-200% 100% -200% -200%)' : 'inset(-200% -200% -200% 100%)';
        const path = [
            { transform: pose(0, 0, 1 / scale), offset: 0, easing: ease },
            { transform: pose(exitX, 0, 1 / scale), offset: cut },
        ];
        const tangent = 0.55 * exitX * (DURATION - SLIDE) / SLIDE;
        for (let i = 1; i <= 24; i++) {
            const t = i / 24;
            const s = t * t * (3 - 2 * t);
            const x = exitX + (dx - exitX) * s + tangent * t * (1 - t) ** 2;
            path.push({ transform: pose(x, dy * s, (1 + (scale - 1) * s) / scale), offset: cut + (1 - cut) * t });
        }
        const main = animate(mover, path, DURATION);
        animate(tilt, [
            { translate: '0px', offset: 0, easing: ease },
            { translate: exitX + 'px', offset: cut },
            { translate: exitX + 'px', offset: 1 },
        ], DURATION);
        animate(stage, [
            { clipPath: edge, offset: 0, easing: 'steps(1, end)' },
            { clipPath: 'none', offset: cut },
            { clipPath: 'none', offset: 1 },
        ], DURATION);
        animate(veil, [
            { opacity: 0 }, { opacity: 0, offset: cut }, { opacity: 1 },
        ], DURATION);
        if (returning) {
            for (const a of animations) {
                a.currentTime = DURATION;
                a.playbackRate = -1;
            }
        }
        main.onfinish = () => {
            if (disposed) return;
            if (root.dataset.phase === 'closing') finish(true);
            else ready();
        };
    }
    /**
     * 重新入册：卡从端详位离场，去的正是它那一档开场时出来的地方，接下来的入册像是同一个动作的后半程。
     * 标准档背面朝上缩回书中央，厚重档背面朝上沉到书下沿外（等卡套托上来），闪电和火焰抛到书上方再落下来。
     */
    function leave() {
        if (!again || disposed || drag || root.dataset.phase !== 'ready' || reduceMotion?.matches) return;
        root.dataset.phase = 'leaving';
        replay.prepare();
        win.cancelAnimationFrame(frame);
        for (const node of cards) node.removeAttribute('data-hover');
        const base = replay.exit === 'up' ? 0 : 180;
        const from = [turn.value, pitch.value, yaw.value];
        const to = base + Math.round((turn.value + yaw.value - base) / 360) * 360;
        const startedAt = win.performance.now();
        const settle = (now) => {
            const t = Math.min(1, Math.max(0, (now - startedAt) / (LEAVE * 0.8)));
            const left = 1 - t * t * (3 - 2 * t);
            turn.value = to + (from[0] - to) * left;
            pitch.value = from[1] * left;
            yaw.value = from[2] * left;
            render();
            frame = t < 1 ? win.requestAnimationFrame(settle) : 0;
        };
        frame = win.requestAnimationFrame(settle);
        const away = box.height / 2 + height * 0.62;
        const frames = replay.exit === 'center'
            ? [
                  { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(1)`, opacity: 1, easing: 'cubic-bezier(.6,0,.8,.4)' },
                  { opacity: 1, offset: 0.62 },
                  // 和标准档开场的第一帧同一个姿态，见 book.js startOrigin
                  { transform: `translate(${dx}px, ${dy + rect.height * 0.16}px) rotate(-7deg) scale(${0.66 / scale})`, opacity: 0 },
              ]
            : [
                  { transform: pose(dx, dy, 1), opacity: 1, easing: 'cubic-bezier(.3,0,.5,1)' },
                  // 先往反方向让一小步，再甩出去
                  { transform: pose(dx, dy + (replay.exit === 'up' ? 0.03 : -0.03) * height, 0.985), offset: 0.3, easing: 'cubic-bezier(.6,0,.85,.45)' },
                  { opacity: 1, offset: 0.8 },
                  { transform: pose(dx, dy + (replay.exit === 'up' ? -away : away), 0.9), opacity: 0 },
              ];
        animate(veil, [{ opacity: 1 }, { opacity: 0 }], LEAVE);
        animate(mover, frames, LEAVE).onfinish = () => {
            if (disposed) return;
            finish();
            replay.start();
        };
    }
    function putBack() {
        if (disposed || ['closing', 'leaving'].includes(root.dataset.phase)) return;
        const opening = root.dataset.phase === 'opening';
        root.dataset.phase = 'closing';
        win.cancelAnimationFrame(frame);
        delete root.dataset.dragging;
        drag = null;
        if (reduceMotion?.matches) return finish(true);
        if (opening) {
            for (const a of animations) a.reverse();
            return;
        }
        for (const node of cards) node.removeAttribute('data-hover');
        // 转正：每帧照常 render，明暗、影子和视差一起回到原位，再沿原路进袋
        const from = [turn.value, pitch.value, yaw.value];
        const to = original + Math.round((turn.value + yaw.value - original) / 360) * 360;
        const span = Math.abs(from[0] - to) > 90 ? SETTLE * 1.6 : SETTLE; // 背面朝上时要多转半圈，慢一点
        const startedAt = win.performance.now();
        const settle = (now) => {
            const t = Math.min(1, Math.max(0, (now - startedAt) / span));
            const left = 1 - t * t * (3 - 2 * t);
            turn.value = to + (from[0] - to) * left;
            pitch.value = from[1] * left;
            yaw.value = from[2] * left;
            render();
            if (t < 1) {
                frame = win.requestAnimationFrame(settle);
                return;
            }
            frame = 0;
            travel(true);
        };
        frame = win.requestAnimationFrame(settle);
    }
    // 书外的桌面同样可点，压暗范围仍只限于书本。
    listen(book.parentElement, 'click', e => {
        if (e.target === book.parentElement) putBack();
    });
    listen(close, 'click', putBack);
    if (again) {
        listen(again, 'click', leave);
        listen(again, 'pointerenter', () => replay.prepare());
    }
    listen(root, 'click', e => {
        e.stopPropagation();
        if (e.target === root || e.target === veil || e.target === stage) putBack();
    });
    // 借阅室在 document 捕获 Esc。这里先消费，保证只退出最上层的卡片。
    listen(win, 'keydown', e => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
        const key = e.key.toLowerCase();
        if (!['escape', 'f', 'tab'].includes(key) && !(key === 'r' && again)) return;
        e.preventDefault();
        e.stopPropagation();
        if (key === 'tab') (doc.activeElement === close && again ? again : close).focus({ preventScroll: true });
        else if (key === 'escape') putBack();
        else if (key === 'r') !e.repeat && leave();
        else if (!e.repeat) flipOver();
    }, true);
    listen(root, 'dragstart', e => e.preventDefault());
    listen(root, 'contextmenu', e => e.preventDefault());
    if (reduceMotion?.addEventListener) listen(reduceMotion, 'change', () => {
        if (!reduceMotion.matches) return;
        win.cancelAnimationFrame(frame);
        frame = 0;
        if (['closing', 'leaving'].includes(root.dataset.phase)) return finish(true);
        again?.remove(); // 减少动态效果时没有入册动画可看
        if (root.dataset.phase === 'opening') ready();
        pitch.value = yaw.value = pitch.speed = yaw.speed = turn.speed = 0;
        hover(false);
    });
    if (win.ResizeObserver) {
        resize = new win.ResizeObserver(entries => {
            const r = entries[0].contentRect;
            if (Math.abs(r.width - box.width) > 1 || Math.abs(r.height - box.height) > 1) finish();
        });
        resize.observe(book);
    }
    render();
    if (reduceMotion?.matches) ready();
    else travel(false);
    close.focus({ preventScroll: true });
    return finish;
}
