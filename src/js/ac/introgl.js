/**
 * 入册的火和电：一块 WebGL 画布，只盖住目标卡片四周。
 *
 * 火（赛璐璐）—— 一道火线从卡槽底往上推，卡片从火里长出来，刚出来是白热的，往上慢慢冷却成原色；
 *              火舌沿着已经烧出来的那块卡形往外舔，最后收成几点余烬。
 * 电（镭射电弧）—— 卡槽边框先蓄电，一道电光从书上方劈进来，卡片在光里现身；
 *              之后电流沿卡片边框游走，颜色就取边框那条彩虹，走到哪一段就是哪一段的颜色。
 *
 * 动画期间每帧只改几个数，全部图案在显卡上算；画布按像素预算降采样，核显也不吃力。
 * 着色器在演出开始前就编译好（warm），拿不到 WebGL 时 fly() 会退回旧的 canvas 版本。
 */

const PIXEL_BUDGET = 520000;

const VERTEX = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

// p：以卡片中心为原点、卡宽为 1、y 向上
const COMMON = `
precision highp float;
uniform vec2 uRes, uCenter, uHalf;
uniform float uCard, uT, uSeed;
uniform vec4 uK;
float hash(float n){ return fract(sin(n)*43758.5453); }
float hash2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x),f.y); }
float box(vec2 p, vec2 b, float r){ vec2 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
// 光晕到画布边缘前收干净，不留切口
float border(){ vec2 e=min(gl_FragCoord.xy,uRes-gl_FragCoord.xy)/uCard; return smoothstep(0.,.13,min(e.x,e.y)); }
vec2 place(){ return (gl_FragCoord.xy-uCenter)/uCard; }
`;

const FIRE = `${COMMON}
// uK: x 锋线高度（-1 在底、1 在顶）  y 火势 0..1  z 锋线强度  w 边缘余热
float fbm(vec2 p){ return noise(p)*.55+noise(p*2.03+7.1)*.29+noise(p*4.1+3.7)*.16; }
// 已经烧出来的那块卡：底边固定，顶边是锋线，四角一直是圆的。露出卡片的裁切（playForgeIntro）是同一个形状，
// 所有火都从这条轮廓往外长，所以不会有露在火外面的直边，也不会在拐角断开
float card(vec2 p, float top){ float h=(top+uHalf.y)*.5; return box(p-vec2(0.,top-h),vec2(uHalf.x,h),min(.056,h)); }
void main(){
  vec2 p=place();
  float t=uT;
  float top=max(uK.x*uHalf.y,-uHalf.y+.004);
  // 往上流的扰动：离轮廓越高飘得越厉害
  float n1=fbm(vec2(p.x*5.2+uSeed, p.y*1.9-t*2.5));
  float up=max(p.y-top,0.);
  float sway=(n1-.5)*up*1.15;
  vec2 q=vec2(p.x+sway,p.y);
  float n2=fbm(vec2(q.x*11.+uSeed*1.7, p.y*3.6-t*4.4));
  float n3=noise(vec2(q.x*26.-uSeed, p.y*9.-t*7.5));
  float d=card(q,top);
  // 轮廓朝哪边：朝上是大火舌，朝两侧是贴边的小火苗，朝下只留一线
  float ny=(card(q+vec2(0.,.004),top)-card(q-vec2(0.,.004),top))/.008;
  float tongue=pow(clamp(n1*.75+n2*.62,0.,1.2),2.4);
  float high=mix(.03,.075,uK.y)+mix(.11,.40,uK.z)*tongue*max(uK.y,uK.z);
  float m1=fbm(vec2(p.x*3.-uSeed+sign(p.x)*9., p.y*3.1-t*3.3));
  float side=.016+.085*pow(clamp(m1*1.25,0.,1.),2.4);
  float reach=mix(mix(.012,side,smoothstep(-.9,-.15,ny)),high,smoothstep(.1,.95,ny));
  float alive=max(uK.y,uK.z);
  reach*=mix(.25,1.,alive);
  // 火舌：轮廓上最旺，往外变弱。细碎的侵蚀离开轮廓才开始，小火苗也少做，免得断成一截一截
  float rough=smoothstep(.02,.11,reach);
  float body=1.-max(d,0.)/reach;
  body=clamp(body*1.14-((1.-n2)*.40+(1.-n3)*.12)*mix(.35,1.,rough)*smoothstep(0.,.4,1.-body),0.,1.);
  body*=smoothstep(0.,.35,alive)*mix(.72,1.,alive);
  float w=fwidth(body)*1.2+.004;
  float a1=smoothstep(.10-w,.10+w,body), a2=smoothstep(.34-w,.34+w,body), a3=smoothstep(.62-w,.62+w,body), a4=smoothstep(.86-w,.86+w,body);
  vec3 c=mix(vec3(.80,.16,.09),vec3(1.,.42,.12),a2); c=mix(c,vec3(1.,.76,.28),a3); c=mix(c,vec3(1.,.96,.78),a4);
  // 轮廓里侧：不描边，火色往卡面里化开。锋线底下化得宽，和刚露出来的白热卡面连成一片；其余三边只盖住边框
  // 上边和其余三边分开算再叠起来：按离最近一条边的距离算，两个上角会出现一道斜折线
  float inside=max(-d,0.), below=max(top-p.y,0.)/(.055*uK.z+.013)/(.75+n1*.5);
  float melt=1.-(1.-exp(-inside*inside/(.013*.013)))*(1.-exp(-below*below));
  if(d>0.) melt=1.;
  float a=a1*melt;
  c=mix(c,vec3(1.,.95,.74),smoothstep(0.,.012,inside));
  c*=a;
  // 边框烫着的余热，和外圈的暖光
  float rim=exp(-abs(d)*120.)*uK.w;
  float halo=exp(-max(d,0.)*9.)*step(0.,d)*(.10*uK.w+.18*uK.y)*border();
  c+=(vec3(1.,.72,.28)*rim*.5+vec3(1.,.42,.12)*halo)*(1.-a*.8); a=max(a,rim*.4+halo*.45);
  // 余烬
  for(int i=0;i<26;i++){
    float k=float(i), life=.75+hash(k*3.1+uSeed)*.9, at=hash(k*7.7+uSeed)*1.7+.12;
    float g=(t-at)/life; if(g<0.||g>1.) continue;
    float x0=(hash(k*1.9+uSeed)-.5)*2.*uHalf.x;
    vec2 e=vec2(x0*1.04+sin(g*7.+k)*.035, mix(-uHalf.y,uHalf.y,hash(k*5.3+uSeed))+g*(.32+hash(k)*.38));
    if(e.y-g*.3>top+.1) continue;
    float r=(.0034+hash(k*2.3)*.0042)*(1.-g*.7);
    float m=length((p-e)*vec2(1.,.72));
    float glow=(smoothstep(r,r*.35,m)+.28*exp(-m*m/(r*r*12.)))*(1.-g*g);
    c+=mix(vec3(1.,.45,.1),vec3(1.,.9,.55),1.-g)*glow; a=max(a,glow*.7);
  }
  gl_FragColor=vec4(c,clamp(a,0.,1.));
}`;

const BOLT = `${COMMON}
uniform vec4 uSeg[7];   // 每段 xy → zw（卡宽为 1）
uniform vec4 uPow[7];   // x 亮度  y 抖动幅度  z 种子  w 粗细
// uK: x 边框电流  y 冲击圈进度(0..1，<0 不画)  z 蓄电  w 卡沿辉光
float tri(float x){ float i=floor(x), f=fract(x); return mix(hash(i),hash(i+1.),f)*2.-1.; }
// 分形折线：几层越来越密的折线叠起来，就是闪电那种大折带小折
float jag(float x,float s){ return tri(x*5.+s)*.55+tri(x*11.+s*1.7)*.27+tri(x*25.+s*2.3)*.13+tri(x*57.+s*3.1)*.06; }
vec3 rainbow(vec2 p){
  float k=clamp(dot(vec2(p.x,-p.y),vec2(.927,.375))/(uHalf.x*.927*2.+uHalf.y*.375*2.)+.5,0.,1.);
  vec3 c=mix(vec3(1.,.80,.22),vec3(.82,.95,.30),smoothstep(0.,.3,k));
  c=mix(c,vec3(.36,.92,.68),smoothstep(.3,.58,k)); c=mix(c,vec3(.30,.76,1.),smoothstep(.58,.78,k));
  return mix(c,vec3(.42,.58,1.),smoothstep(.78,1.,k));
}
void main(){
  vec2 p=place();
  float t=uT;
  vec3 c=vec3(0.);
  float d=box(p,uHalf,.056);
  vec3 hue=rainbow(p);
  for(int i=0;i<7;i++){
    vec4 g=uSeg[i], w=uPow[i];
    if(w.x<=.003) continue;
    vec2 v=g.zw-g.xy; float len=length(v); v/=len;
    vec2 q=p-g.xy; float x=dot(q,v), y=dot(q,vec2(-v.y,v.x));
    float k=clamp(x/len,0.,1.);
    float off=jag(x,w.z)*w.y*sin(3.14159*min(k*1.25+.06,1.));
    float r=length(vec2(y-off,x-clamp(x,0.,len)));
    float thin=w.w*(1.-.62*k*step(.5,float(i)));
    float core=smoothstep(thin,thin*.25,r);
    float glow=thin/(r+thin*.8);
    vec3 tint=mix(vec3(.52,.66,1.),hue,float(i)<.5?.25:.6);
    c+=(vec3(1.)*core*1.25+tint*(glow*glow*.85+glow*.10*exp(-r*7.)))*w.x;
  }
  // 沿边框游走的电流：到边框的距离加上细碎的抖动，三个电头，正反两个方向
  float angle=atan(p.y/uHalf.y,p.x/uHalf.x)/6.28318;
  float s=angle*7.;
  float step1=floor(t*24.);
  float wob=(jag(s*.9+step1*3.7,1.3)*.020+jag(s*2.6-step1*1.9,5.1)*.009);
  float r1=abs(d-.004+wob), r2=abs(d-.004-wob*1.4+jag(s*1.7+step1*2.3,9.)*.010);
  float h1=fract(angle-t*.62), h2=fract(-angle-t*.47+.37), h3=fract(angle-t*.62+.5);
  float gate1=smoothstep(.40,.02,h1)*smoothstep(0.,.03,h1)+smoothstep(.30,.02,h3)*smoothstep(0.,.03,h3);
  float gate2=smoothstep(.34,.02,h2)*smoothstep(0.,.03,h2);
  float flick=.72+.28*hash(step1+uSeed);
  float live=uK.x*flick;
  float g1=.0040/(r1+.0026), g2=.0030/(r2+.0024);
  c+=(hue*(g1*g1*.55+g1*.32)+vec3(1.)*smoothstep(.0052,.0012,r1))*gate1*live;
  c+=(hue*(g2*g2*.45+g2*.26)+vec3(1.)*.8*smoothstep(.0042,.0010,r2))*gate2*live;
  // 蓄电：整圈边框细碎地亮
  float spark=step(.62,hash2(vec2(floor(s*6.),step1)));
  c+=(hue*.9*g1*g1+vec3(.8,.9,1.)*smoothstep(.004,.001,r1))*spark*uK.z;
  // 卡沿的一圈辉光
  c+=hue*(exp(-abs(d)*46.)*.55+exp(-max(d,0.)*11.)*step(0.,d)*.20*border())*uK.w;
  // 冲击：顺着卡片外形往外推一圈
  if(uK.y>=0.){ float e=d-uK.y*.17; c+=mix(hue,vec3(1.),.4)*smoothstep(.022*(1.-uK.y)+.003,0.,abs(e))*(1.-uK.y)*(1.-uK.y)*1.1; }
  // 溅出来的火花
  for(int i=0;i<22;i++){
    float k=float(i), at=.02+hash(k*4.3+uSeed)*hash(k*2.9)*.75, life=.22+hash(k*1.7)*.34;
    float g=(t-uSeed*0.-at)/life; if(g<0.||g>1.) continue;
    float a=hash(k*9.1+uSeed)*6.28318; vec2 dir=vec2(cos(a),sin(a));
    vec2 o=clamp(dir*2.,-uHalf,uHalf);
    vec2 vel=dir*(.18+hash(k*6.1)*.24)+vec2(0.,-.24*g);
    vec2 e=o+vel*g; vec2 u=normalize(vel); vec2 q=p-e;
    float along=clamp(dot(q,u),-.026*(1.-g),0.);
    float m=length(q-u*along);
    c+=(mix(hue,vec3(1.),.6))*smoothstep(.0036,.0006,m)*(1.-g)*1.3;
  }
  c=1.-exp(-c*1.25);
  float a=max(c.r,max(c.g,c.b));
  gl_FragColor=vec4(c,a*.55); // 比不透明度更亮的预乘颜色：叠在暗页上是发光，压在亮卡面上也不发灰
}`;

/** 一本册子一个：第一次用到时建上下文，之后几张卡接着用 */
export function createIntroGl(doc) {
    const canvas = doc.createElement('canvas');
    canvas.className = 'ac-intro-fx ac-intro-gl';
    canvas.setAttribute('aria-hidden', 'true');
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) return null;
    gl.getExtension('OES_standard_derivatives');
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    const programs = {};
    let dead = false;
    // 不等它恢复：画布立刻撤掉（空画布会留一块白），下次入册换一块新的
    canvas.addEventListener('webglcontextlost', () => { dead = true; canvas.remove(); });

    const compile = (name) => {
        if (programs[name]) return programs[name];
        const program = gl.createProgram();
        const source = name === 'fire' ? `#extension GL_OES_standard_derivatives : enable\n${FIRE}` : BOLT;
        for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source]]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, text);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
        }
        gl.bindAttribLocation(program, 0, 'a');
        gl.linkProgram(program);
        return (programs[name] = { program, uniforms: null });
    };
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

    return {
        get lost() {
            return dead;
        },
        /** 先把着色器编译好：在卡片还没动的时候做，演出开始后不会卡第一帧。用不了时返回 false */
        async warm(name) {
            if (dead || gl.isContextLost()) return false;
            const entry = compile(name);
            const win = doc.defaultView;
            const until = win.performance.now() + 1500;
            while (parallel && !dead && !gl.getProgramParameter(entry.program, parallel.COMPLETION_STATUS_KHR) && win.performance.now() < until) {
                await new Promise((resolve) => win.setTimeout(resolve, 12));
            }
            if (dead) return false;
            if (!gl.getProgramParameter(entry.program, gl.LINK_STATUS)) {
                const logs = gl.getAttachedShaders(entry.program).map((shader) => gl.getShaderInfoLog(shader)).join('\n');
                doc.defaultView.console?.warn?.('[ac] intro shader', logs);
                return false;
            }
            entry.uniforms ??= new Proxy({}, { get: (cache, key) => (key in cache ? cache[key] : (cache[key] = gl.getUniformLocation(entry.program, key))) });
            return true;
        },
        /**
         * area：画布在书内坐标里的范围；card：卡片中心和宽高（书内坐标）。
         * frame(t, set) 每帧调用，set(name, ...values) 写参数。跑满 duration 后画布自己清空。
         */
        run(name, { book, addExtra, area, card, duration, seed, frame }) {
            const win = doc.defaultView;
            const entry = programs[name];
            const ratio = Math.min(win.devicePixelRatio || 1, 1.25, Math.sqrt(PIXEL_BUDGET / (area.width * area.height)));
            canvas.width = Math.round(area.width * ratio);
            canvas.height = Math.round(area.height * ratio);
            canvas.style.cssText = `left:${area.x}px;top:${area.y}px;width:${area.width}px;height:${area.height}px`;
            book.append(canvas);
            addExtra(canvas);
            const { uniforms } = entry;
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.useProgram(entry.program);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.disable(gl.BLEND);
            gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
            gl.uniform2f(uniforms.uCenter, (card.x - area.x) * ratio, (area.height - (card.y - area.y)) * ratio);
            gl.uniform2f(uniforms.uHalf, 0.5, card.height / card.width / 2);
            gl.uniform1f(uniforms.uCard, card.width * ratio);
            gl.uniform1f(uniforms.uSeed, seed);
            const set = (key, ...values) => {
                if (values[0]?.length) gl.uniform4fv(uniforms[key], values[0]);
                else gl[`uniform${values.length}f`](uniforms[key], ...values);
            };
            const startedAt = win.performance.now();
            const loop = (now) => {
                if (!canvas.isConnected || dead) return;
                const t = Math.max(0, now - startedAt);
                if (t >= duration) {
                    gl.clearColor(0, 0, 0, 0);
                    gl.clear(gl.COLOR_BUFFER_BIT);
                    return;
                }
                frame(t, set);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                win.requestAnimationFrame(loop);
            };
            win.requestAnimationFrame(loop);
        },
        destroy() {
            dead = true;
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        },
    };
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => { const k = clamp01((v - a) / (b - a)); return k * k * (3 - 2 * k); };

export const FORGE = Object.freeze({ start: 90, land: 780, burn: 1750, end: 2500 });
export const ARC = Object.freeze({ charge: 60, strike: 330, land: 360, end: 1800 });

/** 锋线高度：-1 在卡底、1 在卡顶。着色器和露出卡片的裁切用同一条曲线，两者永远对得上 */
const forgeFront = (t) => {
    const k = clamp01((t - FORGE.start) / (FORGE.land - FORGE.start));
    return -1 + 2 * (k * k * (3 - 2 * k) * 0.55 + k * 0.45);
};

function jolt({ book, play, u }, land, strength) {
    const move = (x, y) => `translate(${x * strength * u}px, ${y * strength * u}px)`;
    play(book, [{ transform: move(0, 0) }, { transform: move(0.1, 0.55) }, { transform: move(-0.08, -0.26) }, { transform: move(0.04, 0.12) }, { transform: move(0, 0) }], { delay: land, duration: 260, easing: 'linear', fill: 'none' });
}

/** 卡片刚出来时盖在上面的一层热 / 光。圆角和卡片一致，落在替身卡里，跟着一起动 */
function overlay({ doc, stage, slot }, className) {
    const clip = doc.createElement('i');
    clip.className = 'ac-intro-overlay';
    clip.style.borderRadius = `${slot.width * 0.056}px`;
    const node = doc.createElement('i');
    node.className = className;
    clip.append(node);
    stage.querySelector('.ac-intro__card').append(clip);
    return node;
}

export function playForgeIntro(env, gl) {
    const { play, stage, mover, veil, target, slot, pose } = env;
    const { start, land, burn, end } = FORGE;
    const at = (ms) => ms / end;
    gl.run('fire', {
        ...env,
        area: { x: target.x - slot.width * 0.84, y: target.y - slot.height * 0.86, width: slot.width * 1.68, height: slot.height * 1.48 },
        card: { x: target.x, y: target.y, width: slot.width, height: slot.height },
        duration: end,
        seed: Math.random() * 40,
        frame(t, set) {
            set('uT', t / 1000);
            const alive = smooth(start - 60, start + 160, t) * (1 - smooth(burn - 650, burn + 380, t));
            set('uK', forgeFront(t), alive, smooth(start - 80, start + 60, t) * (1 - smooth(land - 20, land + 170, t)), smooth(start, land, t) * (1 - smooth(land + 350, end - 120, t)));
        },
    });
    // 卡片从锋线下面露出来：同一条曲线采样成裁切，顶上两角和着色器里一样是圆的。
    // 卡片全程保持原大小，火是按这个大小画的，放大一点就会从火外面露出一圈边
    const round = `${(slot.width * 0.056).toFixed(2)}px`;
    const reveal = [];
    for (let i = 0; i <= 24; i += 1) {
        const hide = clamp01(0.5 - forgeFront(start + ((land - start) * i) / 24) / 2) * 100;
        reveal.push({ clipPath: `inset(${hide.toFixed(2)}% 0% 0% 0% round ${round})`, offset: i / 24 });
    }
    // 整张露完就撤掉裁切，卡片自己的投影也放出来
    reveal.push({ clipPath: 'inset(-12% -30% -12% -30% round 0px)', offset: 1 });
    play(stage, reveal, { delay: start, duration: land - start, easing: 'linear' });
    const heat = overlay(env, 'ac-intro-heat');
    // 白热的那段紧跟在锋线后面，整体再慢慢冷下来
    play(heat, [{ transform: 'translateY(100%)' }, { transform: 'translateY(-34%)' }], { delay: start, duration: land - start + 120, easing: 'cubic-bezier(.35,.2,.6,.8)' });
    play(heat, [{ opacity: 1 }, { opacity: 1, offset: 0.42 }, { opacity: 0 }], { delay: start, duration: 1250, easing: 'ease-out' });
    play(veil, [{ opacity: 0 }, { opacity: 0.85, offset: at(220) }, { opacity: 0.6, offset: at(burn) }, { opacity: 0 }], { duration: end, easing: 'linear' });
    jolt(env, land - 20, 0.9);
    return play(mover, [
        { transform: pose(0, 0, 1, 0), opacity: 1 },
        { transform: pose(0, 0, 1, 0), opacity: 1 },
    ], { duration: end });
}

export function playArcIntro(env, gl) {
    const { play, mover, veil, target, slot, pose, u, lane } = env;
    const { charge, strike, land, end } = ARC;
    const at = (ms) => ms / end;
    const half = slot.height / slot.width / 2;
    // 电光从多高的地方下来。头顶还有一排卡时改从旁边的空白斜着劈到卡角，不从那张卡上划过去
    const above = lane ? slot.height * 0.5 + slot.width * 1.15 : Math.min(target.y + env.size.height * 0.12, slot.height * 0.5 + slot.width * 1.5);
    const topY = above / slot.width;
    const seg = new Float32Array(28);
    const pow = new Float32Array(28);
    const put = (i, ax, ay, bx, by) => seg.set([ax, ay, bx, by], i * 4);
    const rnd = (a, b) => a + Math.random() * (b - a);
    let bolt = -1;
    let hop = 0;
    const hops = [3, 4, 5, 6].map(() => ({ born: -1e9, life: 1 }));
    const inner = half * 0.98;

    gl.run('bolt', {
        ...env,
        area: { x: target.x - slot.width * 0.84, y: target.y - above - 2, width: slot.width * 1.68, height: above + slot.height * 0.5 + slot.width * 0.3 },
        card: { x: target.x, y: target.y, width: slot.width, height: slot.height },
        duration: end,
        seed: Math.random() * 40,
        frame(t, set) {
            const after = t - land;
            // 主电光：只劈到卡沿上端，不从卡面和文字上划过去。约 45 毫秒换一次走向，中间暗一下再补一记
            const beat = Math.floor((t - strike + 45) / 45);
            const flash = t < strike - 45 ? 0 : [0.35, 1, 0.85, 0.12, 0.9, 0.5, 0.22, 0.08][beat] ?? 0;
            if (beat !== bolt) {
                bolt = beat;
                const lean = lane ? lane * rnd(0.68, 0.76) : rnd(-0.16, 0.16);
                const tip = lane * 0.49;
                put(0, lean, topY - (lane ? 0.1 : 0), tip, half - (lane ? 0.02 : 0));
                pow.set([flash, lane ? 0.07 : 0.17, rnd(0, 90), 0.0085], 0);
                for (const i of [1, 2]) {
                    const side = i === 1 ? -1 : 1;
                    const y = rnd(half + (topY - half) * 0.3, half + (topY - half) * 0.75);
                    const root = tip + (lean - tip) * ((y - half) / (topY - half));
                    // 走侧边时分叉只往下、贴着空白带，不横着伸到卡上
                    if (lane) put(i, root, y, lane * rnd(0.6, 0.8), y - rnd(0.18, 0.34));
                    else put(i, root, y, side * rnd(0.26, 0.52), y - rnd(0.2, 0.5));
                    pow.set([flash * 0.6, lane ? 0.035 : 0.1, rnd(0, 90), 0.0042], i * 4);
                }
            } else pow[0] = flash;
            // 落槽以后不时有一小道电弧从边框跳出去，两头都搭在卡沿附近
            if (after > 40 && after < 1050 && t > hop) {
                hop = t + rnd(60, 150) + after * 0.09;
                const free = hops.findIndex((item) => t > item.born + item.life);
                if (free >= 0) {
                    hops[free] = { born: t, life: rnd(80, 170) };
                    const a = Math.random() * Math.PI * 2;
                    const x = Math.max(-0.5, Math.min(0.5, Math.cos(a) * 0.9));
                    const y = Math.max(-inner, Math.min(inner, Math.sin(a) * 1.2));
                    const out = rnd(0.08, 0.2);
                    put(free + 3, x, y, x + Math.cos(a) * out + rnd(-0.1, 0.1), y + Math.sin(a) * out + rnd(-0.12, 0.12));
                    pow.set([1, 0.055, rnd(0, 90), 0.0036], (free + 3) * 4);
                }
            }
            hops.forEach((item, i) => { pow[(i + 3) * 4] = Math.max(0, 1 - (t - item.born) / item.life) * (t >= item.born ? 1 : 0); });
            set('uT', Math.max(0, after) / 1000);
            set('uSeg', seg);
            set('uPow', pow);
            const fade = 1 - smooth(500, end - land - 150, after);
            set('uK', after < 0 ? 0 : fade, after < 0 || after > 420 ? -1 : 1 - (1 - after / 420) ** 2, smooth(charge, strike - 30, t) * (after < 0 ? 1 : 0), after < 0 ? smooth(charge, strike, t) * 0.35 : fade * 1.1);
        },
    });
    // 卡片在电光里现身：先是一片亮的卡形，闪两下，退成真正的卡面。亮的只有卡片自己，不闪屏
    const plate = overlay(env, 'ac-intro-plate');
    play(plate, [{ opacity: 1 }, { opacity: 0.35, offset: 0.14 }, { opacity: 0.86, offset: 0.24 }, { opacity: 0.22, offset: 0.46 }, { opacity: 0 }], { delay: strike, duration: 520, easing: 'linear' });
    play(veil, [{ opacity: 0 }, { opacity: 0.9, offset: at(strike - 40) }, { opacity: 0.62, offset: at(land + 600) }, { opacity: 0 }], { duration: end, easing: 'linear' });
    jolt(env, land - 10, 1.1);
    return play(mover, [
        { transform: pose(0, -1.4 * u, 1.07, 0), opacity: 0 },
        { transform: pose(0, -1.4 * u, 1.07, 0), opacity: 0, offset: at(strike - 1) },
        { transform: pose(0, -1.2 * u, 1.065, 0), opacity: 1, offset: at(strike), easing: 'cubic-bezier(.6,0,.9,.5)' },
        { transform: pose(0, 0.4 * u, 0.984, 0), opacity: 1, offset: at(land + 55), easing: 'ease-out' },
        { transform: pose(0, 0, 1.005, 0), opacity: 1, offset: at(land + 170), easing: 'ease-in-out' },
        { transform: pose(0, 0, 1, 0), opacity: 1, offset: at(land + 290) },
        { transform: pose(0, 0, 1, 0), opacity: 1 },
    ], { duration: end });
}
