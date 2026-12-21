// 把检视台的动作目录、当前插件源码和试玩用背景合成可离线打开的单文件。
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const plugin = (process.env.AC_THEME_ROOT || '../millennium/themes/AchievementCollection') + '/plugin/';
const { version } = JSON.parse(read(plugin + 'plugin.json'));
const gallery = read('preview/pixel-pets.html');
const catalog = gallery.slice(gallery.indexOf('const ITEMS ='), gallery.indexOf('// 底部 1:1'));
if (!catalog.includes('const CAT_LABELS')) throw new Error('找不到动作目录');
const dir = new URL('docs/reviews/v' + version + '-shots/', root);
mkdirSync(dir, { recursive: true });
const html = `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>成就收藏册 · 像素桌宠 v${version}</title>
<style>
${read(plugin + 'src/bottombarpets.css')}
*{box-sizing:border-box}
body{margin:0;color:#f1f6ff;background:radial-gradient(ellipse at 50% 36%,#202c4b,#0a1120 74%);font:15px/1.6 "Microsoft YaHei UI",sans-serif;min-height:100vh;display:grid;place-items:center}
main{width:min(890px,94vw);padding:16px 0 24px}
header,.status{display:flex;align-items:center;justify-content:space-between;gap:8px}
h1{margin:0;font-size:clamp(19px,3vw,26px);letter-spacing:1px}
header span{font:600 14px Consolas,monospace;color:#a4c1f2}
section{margin:12px 0;width:100%;position:relative;aspect-ratio:320/152;border-radius:16px;outline:1px solid #44577d;box-shadow:0 16px 44px #0004}
#sky{width:100%;display:block;image-rendering:pixelated;border-radius:16px}
#play{position:absolute;left:0;bottom:10.5263158%;width:320px;transform-origin:left bottom;transform:scale(var(--zoom,1))}
.status{font-size:14px;min-height:42px;color:#c5d6f1}
.status button{flex:none;color:#a6deff;background:transparent}
nav{margin:8px 0 16px;display:grid;gap:9px}
.group{display:flex;gap:8px;align-items:baseline}
.group>strong{font-size:14px;flex:0 0 42px;color:#a9bfe3}
.group>div{flex:1;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}
button{cursor:pointer;color:#d5e5ff;background:#192842;border:1px solid #354768;border-radius:8px;font:500 14px "Microsoft YaHei UI",sans-serif;min-height:35px;padding:6px}
button:hover{background:#2e4365}
button[aria-pressed=true]{background:#afeddb;border-color:#b4f4e4;color:#0b2a30;font-weight:700}
p{font-size:14px;color:#b5c5df;margin:4px 0}b{color:#acebd4}
@media(max-width:780px){.group>div{grid-template-columns:repeat(4,minmax(0,1fr))}.group>strong{flex-basis:32px}button{font-size:13px;padding:4px}header span{font-size:12px}}
@media(max-width:420px){.group>div{grid-template-columns:repeat(3,minmax(0,1fr))}}
</style></head>
<body><main>
<header><h1>桌宠御三家</h1><span>成就收藏册　v${version}</span></header>
<section><canvas id="sky" width="320" height="152"></canvas><div class="ac-bb-pets" id="play"></div></section>
<div class="status"><span id="caption" aria-live="polite"></span><button id="reset">归位</button></div>
<nav aria-label="动作选择"></nav>
<p><b>叠叠乐</b>　把一只拖到伙伴头顶，停一下再松手。三只可以任意排序，也能抽走中间那只。</p>
<p><b>互动</b>　左键连戳五次，长按摸摸。右键喂专属食物，再喂一次换甜甜圈。</p>
</main>
<script type="module">
${read(plugin + 'src/pixelpets.js')}
${catalog}
function landscape(canvas){
const c=canvas.getContext('2d');let seed=7;const rand=()=> (seed=seed*16807%2147483647)/2147483647;
const rect=(x,y,w,h,col)=>{c.fillStyle=col;c.fillRect(Math.floor(x),Math.floor(y),w,h)};
const sky=c.createLinearGradient(0,0,0,132);['#101c3b','#27366a','#63519a','#e6909f'].forEach((v,i)=>sky.addColorStop([0,.56,.85,1][i],v));rect(0,0,320,152,sky);
for(let i=0;i<115;i++)rect(rand()*320,rand()*104,1,1,rand()<.5?'#d5d9ff88':'#c1d5ff44');
for(const [x,y] of [[21,72],[70,31],[135,54],[181,19],[224,40],[262,74],[308,38],[97,79],[192,84]]){
rect(x,y,2,2,'#ffe7b4');rect(x,y,1,1,'#ffffff')}
const moon=['......xxxx','....xxxx','...xxxx','..xxxx','..xxx','.xxxx','.xxxx','.xxxx','.xxxx','..xxxx','..xxxxx','...xxxxxx......x','....xxxxxxxxxxx','.....xxxxxxxxx','.......xxxxx'];moon.forEach((r,y)=>[...r].forEach((v,x)=>{if(v==='x')rect(x+275,y+16,1,1,y<11?'#fff0c8':'#ffdd9c')}));
for(let i=0;i<33;i++){let x=rand()*320,y=rand()*50+57;rect(x,y,Math.ceil(2+rand()*17),1,'#baa4f229');rect(x-5,y+1,Math.ceil(8+rand()*23),1,'#c4b3ff1a')}
for(let i=0;i<3;i++){let y=0;for(let x=0;x<320;x++){
 y=y*.86+rand()*2-1;const h=101+i*11+Math.sin(x*.053+i*2)*6+Math.sin(x*.14+i)*4+y;const col=['#484680','#303763','#192849'][i];
 rect(x,h,1,52,col);if(i===2&&rand()<.24){const ht=Math.floor(rand()*9)+3;for(let k=0;k<ht;k++){const w=Math.floor(k/3);rect(x-w,h-ht+k,1+w*2,3,col)}}}}
rect(0,133,320,19,'#101b33');rect(0,133,320,2,'#75babc');rect(0,135,320,2,'#365e73');
for(let x=0;x<320;x++){if(rand()<.22)rect(x,137,1,Math.ceil(rand()*3),'#294762');if(rand()<.16)rect(x,133,2,1,'#a8e6d3');if(rand()<.085)rect(x,131+rand()*2,1,2,'#75babc');if(rand()<.09)rect(x,142+rand()*6,2,1,'#1d2f4e')}
}
const sky=document.getElementById('sky'),stage=document.getElementById('play');landscape(sky);
const size=()=>stage.style.setProperty('--zoom',sky.getBoundingClientRect().width/320);size();new ResizeObserver(size).observe(sky);
const rig=mountDualMascotStage(stage,{align:'center',autoTheater:false,alwaysAnimate:true});
const caption = document.getElementById('caption');
const nav = document.querySelector('nav');
const short = {idle:'待机',walk:'散步',snack:'开饭啦',donut:'甜甜圈',letter:'拆信',laser:'追激光',trophy:'擦奖杯',gaming:'打游戏',bubbles:'吹泡泡',groom:'理毛',cheerSticks:'荧光棒',micSing:'唱歌',campfire:'烤火',greet:'打招呼',nuzzle:'贴贴',leapfrog:'跳马',twinCheer:'三宠庆典',poke:'戳一戳',pet:'摸摸',stack:'叠叠乐',spinHop:'转圈跳',dangle:'拎起来',doze:'打盹'};
function select(key) {
    const item = ITEMS.find(it => it.key === key);
    caption.textContent = item ? item.desc : '自由互动中，点下方按钮可以重播动作。';
    for (const button of nav.querySelectorAll('button')) button.setAttribute('aria-pressed',button.dataset.k === key);
    if (item) rig.triggerDemo(key,{loop:true});
}
for (const [cat,[name]] of Object.entries(CAT_LABELS)) {
    const group = document.createElement('div');
    group.className = 'group';
    const title = document.createElement('strong');
    title.textContent = name;
    const row = document.createElement('div');
    group.append(title,row);
    nav.append(group);
    for (const item of ITEMS.filter(it => it.cat === cat)) {
        const button = document.createElement('button');
        button.dataset.k = item.key;
        button.textContent = short[item.key] || item.title;
        button.title = item.desc;
        button.onclick = () => select(item.key);
        row.append(button);
    }
}
document.getElementById('reset').onclick = () => select('idle');
stage.addEventListener('pointerdown',()=>select(null),true);
select('poke');
</script></body></html>`;
writeFileSync(new URL('play.html',dir),html);
console.log(fileURLToPath(dir));
