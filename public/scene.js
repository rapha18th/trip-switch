// Trip Switch: the street scene and the title snow globe.
// One inline SVG, built once. update() only touches attributes, classes and CSS custom
// properties, so running CSS animations never restart. The scene reads the view (V3_CONTRACT)
// and plays event visuals. It computes no game rules.
//
// export function createScene(rootEl) -> {
//   update(view, events, nowMs), showTitle(), hideTitle() -> Promise, peek(data), flickerCity(),
//   destroy(), shake(), preview(kw | null), resize(), resetEvents(), setCards(cards), setStats(stats)
// }
// export const HOUSE_TONES: { [no]: '#rrggbb' }, the muted roof tone of each house (dial wedges).
// rootEl gets data-band and data-dark attributes so the page can desaturate itself on a trip.
// A tap on the transformer dispatches 'ts-server' on rootEl (bubbles).
//
// Light is load: each house's windows and its wire to the transformer glow with houses[i].kw.
// A trip runs dark out from the blamed house, 120 ms a house, and power returns house by house.

const NS = 'http://www.w3.org/2000/svg';
const HOUSE_NOS = [1, 3, 5, 7, 9, 11];
const HX = (no) => no / 12; // engine houseX
const ROAD = 272; // pavement edge, guests stand here
const NARROW_DROP = 10; // extra road under the houses on a phone, for the labels
const STEP_MS = 120; // the dark runs one house each 120 ms
const KW_FULL = 5; // a house drawing this much glows at full

// Palette (brief section 9). Gold is electric on and your house. Blue is gas. Teal is Hot.
// Red is the line and a loss. Neighbours wear muted roof tones.
const GOLD = '#FFB84D';
const GAS = '#5AB8FF';
const RED = '#FF4D6A';
const AMBER = '#FF9A3C';
const NIGHT = '#0A0915';
const NEIGHBOUR_GLOW = '#f6e3bd';

// Sky stops by game minute (t after 17:00): late afternoon, gold break, sunset, dusk rose, night.
const SKY = [
  [0, '#4b4a6e', '#9c8e9a'],
  [25, '#4b4a6e', '#a2939c'],
  [45, '#433e6a', '#b98d80'],
  [60, '#3d3566', '#f0a35e'],
  [87, '#2e2659', '#e0705a'],
  [105, '#1d1840', '#8a4f7d'],
  [120, '#0f0c22', '#2a2150'],
];

// The muted roof tone of each house. The dial's neighbour wedges use the same tones.
export const HOUSE_TONES = { 1: '#a65a44', 3: '#6f7fa0', 5: '#b47a4c', 7: '#5f8b6b', 9: '#8b709f', 11: '#8f9a5c' };

// Six bungalows. Walls and one object each, one Christmas touch each.
const HOUSE_STYLE = [
  { wall: '#e9dcc0', kind: 'iron', obj: 'tank', xmas: 'chains' },
  { wall: '#b9cbd6', kind: 'fibre', obj: 'dish', xmas: 'stencil' },
  { wall: '#9b5a3c', kind: 'tile', obj: 'solar', xmas: 'wreath' },
  { wall: '#f2efe8', kind: 'iron', obj: 'car', xmas: 'fir' },
  { wall: '#e9dcc0', kind: 'fibre', obj: 'line', xmas: 'balloons' },
  { wall: '#efe0a6', kind: 'iron', obj: 'aloe', xmas: 'star' },
];
const ROOF = {
  iron: { pts: '-52,220 52,220 20,187 -20,187', top: 187, half: 20 },
  fibre: { pts: '-56,220 56,220 38,199 -38,199', top: 199, half: 38 },
  tile: { pts: '-54,220 54,220 32,194 -32,194', top: 194, half: 32 },
};
const BULB = ['#fff3df', '#ff6f61', '#5fd39a', '#79b8ff', '#ff9f6b', '#c79bff'];
const BEST = ['#f4efe6', '#3d5bd9', '#b49cf5', '#e07a5f', '#c2405e']; // church best
const SKIN = ['#6b4430', '#7a4e36', '#5a3a28'];

const CSS = `
.ts-scene{position:relative;width:100%;height:100%;min-height:64px;overflow:hidden;background:${NIGHT};
  --night:${NIGHT};--ink:#fff3df;--gold:${GOLD};--candle:#ff9f40;--ready:#5fd3c0;--cold:#9aa9ff;
  --danger:${RED};--gas:${GAS};--amber:${AMBER};--hz:#9c8e9a;--lw:1;
  -webkit-tap-highlight-color:transparent;user-select:none}
.ts-scene .ts-svg{position:absolute;inset:0;width:100%;height:100%;display:block}
.ts-scene stop{transition:stop-color 4s linear}
.ts-scene .veil{transition:opacity 4s linear}
.ts-scene .dveil{opacity:0;transition:opacity .5s ease-out}
.ts-scene.dark .dveil{opacity:.75;transition:opacity .6s ease-in .15s}
.ts-scene .clouds{transition:opacity 4s linear}
.ts-scene .sun{transition:transform 1s linear,opacity 2s linear}
.ts-scene .bulb-in{transform:translateY(calc(var(--sag, 0) * var(--w, 0) * 1px));transition:transform .35s ease-out}
.ts-scene .bulb-core{opacity:calc(1 - var(--sag, 0) * .55);transition:opacity .25s linear var(--dd, 0s)}
.ts-scene .halo{opacity:calc(.22 - var(--sag, 0) * .1);transition:opacity .25s linear var(--dd, 0s)}
.ts-scene.dark .drop .bulb-core,.ts-scene.dark .eave{opacity:.08;transition:opacity .08s linear var(--dd, 0s)}
.ts-scene.dark .drop .halo{opacity:0;transition:opacity .08s linear var(--dd, 0s)}
.ts-scene .cable{fill:none;stroke:#2b2440;stroke-width:calc(var(--lw) * 1.1px)}
.ts-scene .live{fill:none;stroke-linecap:round;transition:opacity .4s ease-out var(--dd, 0s)}
.ts-scene.band-over .live{stroke:var(--danger)}
.ts-scene.dark .live{opacity:0;transition:opacity .08s linear var(--dd, 0s)}
.ts-scene .kw-g{transition:opacity .4s ease-out var(--dd, 0s)}
.ts-scene .kglow{opacity:.6}
.ts-scene .xglow{transition:opacity .2s linear var(--dd, 0s)}
.ts-scene.dark .kw-g,.ts-scene.dark .xglow{opacity:0;transition:opacity .08s linear var(--dd, 0s)}
.ts-scene .h.cold .kw-g{opacity:.25}
.ts-scene .door-glow{opacity:0;transition:opacity .6s ease-out}
.ts-scene.doors .door-glow{opacity:.9}
.ts-scene.dark.doors .door-glow{opacity:0}
.ts-scene .candle{opacity:0;transition:opacity .5s ease-out}
.ts-scene.dark .candle{opacity:1;transition:opacity .25s ease-out calc(var(--dd, 0s) + .2s)}
.ts-scene .gas{opacity:0;transition:opacity .3s}
.ts-scene .h.gason .gas{opacity:1}
.ts-scene .curl{opacity:0;fill:none;stroke:#fff3df;stroke-width:1.3;stroke-linecap:round}
.ts-scene .h.hsteam .curl{opacity:.5}
.ts-scene .h.hsteam .curl.c3{opacity:0}
.ts-scene .roofline{fill:none;stroke:var(--gold);stroke-width:1.8;stroke-linejoin:round;opacity:0}
.ts-scene .h.me .roofline{opacity:1}
.ts-scene .marker{opacity:0}
.ts-scene .h.me .marker{opacity:1}
.ts-scene .h.ready .marker path{fill:var(--ready)}
.ts-scene .badge{display:none}
.ts-scene .h.human:not(.me) .badge{display:inline}
.ts-scene .bolt{opacity:0}
.ts-scene .h.tell .bolt{opacity:1}
.ts-scene .lp{display:none}
.ts-scene .lp.on{display:inline}
.ts-scene .dot{fill:#fff3df;opacity:.16}
.ts-scene .dot.on{opacity:1}
.ts-scene .dot.rest{fill:var(--amber)}
.ts-scene .dot.leave{fill:var(--danger)}
.ts-scene .h.me .dot{stroke:#2a1606;stroke-width:.6}
.ts-scene .city-l{transition:opacity .25s linear var(--cd, 0s)}
.ts-scene .star{opacity:0;transition:opacity 4s linear var(--sd, 0s)}
.ts-scene.stars .star{opacity:var(--sa, .8)}
.ts-scene .lamp{fill:#fff1c9}
.ts-scene.lamp-red .lamp{fill:var(--danger)}
.ts-scene.dark .lamp{fill:#3a3150}
.ts-scene .lamp-halo{fill:#fff1c9;opacity:.35}
.ts-scene.lamp-red .lamp-halo{fill:var(--danger)}
.ts-scene.dark .lamp-halo{opacity:0}
.ts-scene .srv{cursor:pointer}
.ts-scene .srv-box{fill:#161a2c;stroke:#3d4770;stroke-width:calc(var(--lw) * 1.1px);transition:stroke .3s}
.ts-scene.dark .srv-box{stroke:var(--danger)}
.ts-scene.band-over:not(.dark) .srv-box{stroke:var(--danger)}
.ts-scene .srv-t{font:700 14px "Atkinson Hyperlegible Next",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;fill:#eef2ff}
.ts-scene .spark{stroke:#fff1c9;stroke-width:calc(var(--lw) * 1.7px);stroke-linecap:round;opacity:0}
.ts-scene .grp{opacity:0;transition:transform var(--gt, 1s) linear,opacity .3s}
.ts-scene .grp.vis{opacity:1}
.ts-scene .grp.left .face{transform:scaleX(-1)}
.ts-scene .head{transition:transform .12s ease-out}
.ts-scene .look .head{transform:translateY(-1.4px)}
.ts-scene.ts-narrow .fig-s{transform:scale(1.5)}
.ts-scene.ts-narrow .dots-s{transform:scale(1.35)}
.ts-scene:not(.ts-narrow) .dots-s{transform:scale(1.4)}
.ts-scene.ts-nohno .hno{display:none}
.ts-scene.ts-narrow .mk-s{transform:scale(1.6)}
.ts-scene.ts-narrow .bolt-s{transform:scale(1.6)}
.ts-scene.ts-narrow .lp-s{transform:scale(1.5)}
.ts-scene .lbl{font:600 10px "Atkinson Hyperlegible Next",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:calc(var(--lk, 10) * 1px);fill:#c9bedf;
  paint-order:stroke;stroke:${NIGHT};stroke-width:calc(var(--lk, 10) * .3px);stroke-linejoin:round}
.ts-scene .h.me .lbl{fill:var(--gold)}
.ts-scene .badge-t{font:700 10px "Atkinson Hyperlegible Next",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:calc(var(--lk, 10) * .95px);fill:#1a1530}
.ts-scene .hno{font:700 7px "Atkinson Hyperlegible Next",system-ui,sans-serif;fill:#2a2249}
.ts-scene.paused .ts-svg *,.ts-scene.hidden-tab *{animation-play-state:paused!important}
.ts-cap{position:absolute;left:50%;top:6px;transform:translate(-50%,-6px);opacity:0;pointer-events:none;
  transition:opacity .3s ease-in,transform .3s ease-in;background:rgba(10,9,21,.9);color:#fff3df;padding:4px 14px 5px;
  border-radius:10px;text-align:center;max-width:92%;z-index:2}
.ts-cap.show{opacity:1;transform:translate(-50%,0);transition-duration:.15s}
.ts-cap b{display:block;font-family:Fraunces,Georgia,"Times New Roman",serif;font-weight:700;letter-spacing:-.01em;
  font-variation-settings:"SOFT" 100,"WONK" 1;font-size:clamp(16px,2.4vw,28px);line-height:1.15}
.ts-cap span{display:block;font:400 13px/1.4 "Atkinson Hyperlegible Next",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#c9bedf}
.ts-scene.ts-narrow .ts-cap{padding:3px 10px 4px;top:4px}
.ts-scene.ts-narrow .ts-cap b{font-size:15px}
.ts-scene.ts-narrow .ts-cap span{font-size:12px;line-height:1.3}
.ts-short .ts-cap{top:3px;padding:2px 10px}
.ts-short .ts-cap b{display:inline;font-size:13px;letter-spacing:0}
.ts-short .ts-cap span{display:inline;margin-left:.35em;font-size:12px}
.ts-short .ts-cap{max-width:96%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ts-bubble{position:absolute;left:0;top:0;opacity:0;pointer-events:none;z-index:1;background:#fff3df;color:#2a1606;
  font:600 13px/1.3 "Atkinson Hyperlegible Next",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  padding:3px 9px 4px;border-radius:9px;max-width:min(45%,280px);width:max-content;transition:opacity .2s;box-shadow:0 1px 0 rgba(0,0,0,.25)}
.ts-bubble.show{opacity:1}
.ts-cap.show ~ .ts-bubble{opacity:0 !important;transition:none}
.ts-title{position:absolute;inset:0;z-index:3;display:none;transform-origin:50% 50%}
.ts-title.on{display:block}
.ts-title svg{position:absolute;inset:0;width:100%;height:100%;display:block}
.ts-title .globe-g{cursor:pointer}
.ts-title .plaque{display:none}
.ts-title .plaque.on{display:inline}
.ts-title .plaque-t{font:700 9px "Atkinson Hyperlegible Mono",ui-monospace,"Cascadia Mono",Menlo,monospace;fill:#2a1606}
@media (prefers-reduced-motion: no-preference){
  .ts-scene .h.gason .gflame{
    transform-box:fill-box;transform-origin:50% 100%;animation:ts-flick 1.3s ease-in-out infinite}
  .ts-scene .h.tell .bolt{animation:ts-bolt .5s ease-in-out infinite alternate}
  .ts-scene .h.hsteam .curl{animation:ts-steam 1.8s linear infinite}
  .ts-scene .h.hsteam .curl.c2{animation-delay:.6s}
  .ts-scene .h.hsteam .curl.c3{animation-delay:1.2s}
  .ts-scene .grp.walk .bob{animation:ts-bob .45s steps(2) infinite}
}
@media (prefers-reduced-motion: reduce){ .ts-scene .grp{transition:opacity .3s} .ts-scene .sun{transition:opacity 2s linear} }
@keyframes ts-flick{0%{transform:scaleY(.92);opacity:.9}38%{transform:scaleY(1.04);opacity:1}71%{transform:scaleY(.96);opacity:.85}100%{transform:scaleY(.92);opacity:.9}}
@keyframes ts-bolt{from{opacity:1}to{opacity:.3}}
@keyframes ts-steam{0%{transform:translateY(0);opacity:0}25%{opacity:.6}100%{transform:translateY(-10px);opacity:0}}
@keyframes ts-bob{0%{transform:translateY(0)}50%{transform:translateY(-.9px)}}
`;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const clockOf = (t) => {
  const m = 17 * 60 + Math.max(0, Math.round(t));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
function hex(c) { return [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); }
function mix(a, b, f) {
  const A = hex(a), B = hex(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * f).toString(16).padStart(2, '0')).join('');
}
function skyAt(t) {
  for (let i = 1; i < SKY.length; i++) {
    if (t <= SKY[i][0]) {
      const [t0, a0, b0] = SKY[i - 1], [t1, a1, b1] = SKY[i];
      const f = (t - t0) / (t1 - t0);
      return [mix(a0, a1, f), mix(b0, b1, f)];
    }
  }
  return [SKY[SKY.length - 1][1], SKY[SKY.length - 1][2]];
}
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function mk(tag, attrs, parent) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}
function setA(el, k, v) {
  const key = '_a_' + k;
  if (el[key] === v) return;
  el[key] = v;
  el.setAttribute(k, v);
}
function setC(el, name, on) {
  on = !!on;
  const key = '_c_' + name;
  if (el[key] === on) return;
  el[key] = on;
  el.classList.toggle(name, on);
}
function setS(el, prop, v) {
  const key = '_s_' + prop;
  if (el[key] === v) return;
  el[key] = v;
  if (prop.startsWith('--')) el.style.setProperty(prop, v); else el.style[prop] = v;
}
function anim(el, frames, opts) {
  if (!el || typeof el.animate !== 'function') return null;
  try { return el.animate(frames, opts); } catch { return null; }
}
const bez = (p0, p1, p2, u) => { const v = 1 - u; return v * v * p0 + 2 * v * u * p1 + u * u * p2; };
const lowerFirst = (n) => (/^Christmas/.test(n) ? n : n.charAt(0).toLowerCase() + n.slice(1));

let uid = 0;

export function createScene(rootEl) {
  if (!document.getElementById('ts-scene-css')) {
    const st = document.createElement('style');
    st.id = 'ts-scene-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const id = `ts${++uid}`;
  const R = rng(7);

  const scene = document.createElement('div');
  scene.className = 'ts-scene';
  rootEl.appendChild(scene);

  const svg = mk('svg', { class: 'ts-svg', viewBox: '0 0 960 300', preserveAspectRatio: 'xMidYMax meet', role: 'img',
    'aria-label': 'The street: six houses on one transformer, the Netlify Server.' });
  scene.appendChild(svg);

  // ---------- defs ----------
  const defs = mk('defs', null, svg);
  const skyGrad = mk('linearGradient', { id: `${id}-sky`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  const stopTop = mk('stop', { offset: '0', 'stop-color': SKY[0][1] }, skyGrad);
  const stopLow = mk('stop', { offset: '1', 'stop-color': SKY[0][2] }, skyGrad);
  const veilGrad = mk('linearGradient', { id: `${id}-veil`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
  mk('stop', { offset: '0', 'stop-color': NIGHT, 'stop-opacity': 0 }, veilGrad);
  mk('stop', { offset: '.4', 'stop-color': NIGHT, 'stop-opacity': 1 }, veilGrad);
  const radial = (name, col, a = '.9') => {
    const g = mk('radialGradient', { id: `${id}-${name}` }, defs);
    mk('stop', { offset: '0', 'stop-color': col, 'stop-opacity': a }, g);
    mk('stop', { offset: '1', 'stop-color': col, 'stop-opacity': '0' }, g);
  };
  radial('halo', '#ff9f40');
  radial('sun', '#ffcf6b');
  radial('gas', GAS);
  radial('kgold', GOLD, '.8');
  radial('kcream', NEIGHBOUR_GLOW, '.7');
  radial('flash', '#e6f0ff', '1');
  radial('amber', AMBER, '.7');

  // ---------- 1. sky ----------
  const skyG = mk('g', { class: 'sky' }, svg);
  const skyRect = mk('rect', { x: -10, y: -3000, width: 980, height: 3310, fill: `url(#${id}-sky)` }, skyG);
  const stars = [];
  const starsG = mk('g', null, skyG);
  for (let i = 0; i < 18; i++) {
    const s = mk('circle', { class: 'star', r: (0.7 + R() * 0.7).toFixed(2), fill: '#fff3df' }, starsG);
    s.style.setProperty('--sd', `${(i * 0.23).toFixed(2)}s`);
    s.style.setProperty('--sa', (0.5 + R() * 0.5).toFixed(2));
    stars.push({ el: s, fx: R(), y: 8 + R() * 150 });
  }
  const sun = mk('g', { class: 'sun', opacity: 0 }, skyG);
  mk('circle', { r: 34, fill: `url(#${id}-sun)`, opacity: 0.55 }, sun);
  mk('circle', { r: 11, fill: '#ffcf6b' }, sun);
  const cloudsG = mk('g', { class: 'clouds' }, skyG);
  const clouds = [];
  for (let i = 0; i < 7; i++) {
    const c = mk('ellipse', { rx: 90 + R() * 80, ry: 14 + R() * 10, fill: i % 2 ? '#5d5679' : '#4f4970', opacity: 0.8 }, cloudsG);
    clouds.push({ el: c, fx: (i + R() * 0.6) / 7, y: 40 + R() * 90 });
  }

  // ---------- 2. world (the globe shows this group) ----------
  const world = mk('g', { id: `${id}-world` }, svg);
  const ridge = mk('path', { fill: '#5f5679' }, world);
  const ridgeVeil = mk('path', { fill: NIGHT, opacity: 0, class: 'veil' }, world);
  const cityG = mk('g', null, world);
  const cityLights = [];
  for (let i = 0; i < 40; i++) {
    const c = mk('circle', { class: 'city-l', r: 1, fill: '#fff1d6', opacity: 0.55 }, cityG);
    cityLights.push({ el: c, fx: (i + R()) / 40, dy: R() * 6 });
  }
  const treesG = mk('g', null, world);
  const road = mk('rect', { y: ROAD, height: 40, fill: '#211c36' }, world);
  const pave = mk('rect', { y: ROAD - 4, height: 5, fill: '#6d6480' }, world);
  const kerb = mk('rect', { y: ROAD + 1, height: 1.2, fill: '#8a8199' }, world);
  const housesG = mk('g', null, world);
  const pole = mk('rect', { width: 3.6, fill: '#4a3a32' }, world);

  // Trees: two jacarandas in late green with a few purple dots, one flamboyant in scarlet flower.
  function jacaranda(parent) {
    const g = mk('g', null, parent);
    mk('path', { d: 'M-2 270 L-1.5 214 L-9 196 M-1.5 214 L7 198', stroke: '#4a3a32', 'stroke-width': 3, fill: 'none' }, g);
    const blobs = [[-14, 196, 15], [0, 186, 18], [14, 196, 15], [-6, 204, 13], [8, 206, 12], [-20, 206, 10], [20, 206, 10]];
    blobs.forEach(([x, y, r], i) => mk('circle', { cx: x, cy: y, r, fill: i % 3 === 1 ? '#3a6b50' : '#2f5a43' }, g));
    [[-12, 190], [4, 180], [13, 193], [-3, 200], [-17, 203], [9, 205]].forEach(([x, y]) =>
      mk('circle', { cx: x, cy: y, r: 1.9, fill: '#b49cf5' }, g));
    return g;
  }
  function flamboyant(parent) {
    const g = mk('g', null, parent);
    mk('path', { d: 'M0 270 L0 206 L-22 186 M0 206 L20 186 M0 210 L-6 190', stroke: '#4a3a32', 'stroke-width': 3.2, fill: 'none' }, g);
    mk('ellipse', { cx: 0, cy: 182, rx: 46, ry: 13, fill: '#2f5a43' }, g);
    mk('ellipse', { cx: -8, cy: 177, rx: 30, ry: 9, fill: '#3a6b50' }, g);
    [[-36, 180], [-24, 175], [-12, 172], [0, 174], [12, 171], [25, 175], [37, 181], [-28, 186], [-6, 184], [18, 186], [32, 188], [5, 179]]
      .forEach(([x, y], i) => mk('circle', { cx: x, cy: y, r: 3.6 + (i % 3) * 0.6, fill: i % 4 ? '#ff5a3c' : '#e8452c' }, g));
    return g;
  }
  const trees = [
    { el: jacaranda(treesG), fx: 0.167 },
    { el: jacaranda(treesG), fx: 0.667 },
    { el: flamboyant(treesG), fx: 0.833 },
    { el: jacaranda(treesG), fx: -0.09, extra: true },
    { el: jacaranda(treesG), fx: 1.09, extra: true },
  ];

  // ---------- 3. the veil (night) ----------
  const veil = mk('rect', { class: 'veil', x: -10, y: 140, width: 980, height: 170, fill: `url(#${id}-veil)`, opacity: 0 }, svg);
  const dveil = mk('rect', { class: 'dveil', x: -10, y: 140, width: 980, height: 170, fill: `url(#${id}-veil)` }, svg);

  // ---------- 4. lights: wires to the transformer, houses, the server box ----------
  const lightsG = mk('g', { id: `${id}-lights` }, svg);
  const dropsG = mk('g', null, lightsG);
  const houseLights = mk('g', null, lightsG);
  const srvG = mk('g', { class: 'srv', role: 'button', 'aria-label': 'Netlify Server. The transformer for this street.' }, lightsG);
  const flash = mk('circle', { r: 46, fill: `url(#${id}-flash)`, opacity: 0 }, srvG);
  const srvBox = mk('rect', { class: 'srv-box', rx: 5, fill: '#161a2c', stroke: '#3d4770' }, srvG);
  const srvFin = mk('path', { stroke: '#2a3150', fill: 'none' }, srvG);
  const ledH = mk('circle', { class: 'led-h', fill: '#4be3a0', opacity: 0 }, srvG);
  const led = mk('circle', { class: 'led', fill: '#4be3a0', opacity: 0.45 }, srvG);
  const srvT = mk('text', { class: 'srv-t', lengthAdjust: 'spacingAndGlyphs', fill: '#eef2ff', 'font-weight': 700, 'font-family': 'system-ui, sans-serif' }, srvG);
  srvT.textContent = 'Netlify Server';
  const lampHalo = mk('circle', { class: 'lamp-halo', r: 6.5, fill: '#fff1c9', opacity: 0.35 }, srvG);
  const lamp = mk('circle', { class: 'lamp', r: 2.4, fill: '#fff1c9' }, srvG);
  const sparks = [];
  for (let i = 0; i < 12; i++) {
    const a = Math.PI * (0.1 + 0.8 * (i / 11)) + (R() - 0.5) * 0.25; // a fan, mostly downward
    const len = 0.6 + R() * 0.7;
    sparks.push({ el: mk('line', { class: 'spark', stroke: '#fff1c9', opacity: 0 }, srvG), dx: Math.cos(a), dy: Math.sin(a) * 0.8 + 0.2, len });
  }

  // ---------- houses (world body + light layer + wire) ----------
  const H = HOUSE_NOS.map((no, i) => {
    const st = HOUSE_STYLE[i];
    const rf = ROOF[st.kind];
    const tone = HOUSE_TONES[no];
    const body = mk('g', null, housesG);
    mk('rect', { x: -44, y: 218, width: 88, height: 46, fill: st.wall }, body);
    if (st.wall === '#9b5a3c') for (let y = 224; y < 262; y += 6) mk('rect', { x: -44, y, width: 88, height: 0.6, fill: '#7d4730' }, body);
    mk('polygon', { points: rf.pts, fill: tone }, body);
    const shade = mix(tone, '#000000', 0.25);
    if (st.kind === 'fibre') for (let x = -50; x <= 50; x += 7) mk('line', { x1: x, y1: 220, x2: x * 0.68, y2: rf.top + 1, stroke: shade, 'stroke-width': 0.7 }, body);
    if (st.kind === 'tile') for (let y = 199; y < 220; y += 5) { const hw = 32 + (y - 194) / 26 * 22; mk('line', { x1: -hw, y1: y, x2: hw, y2: y, stroke: shade, 'stroke-width': 0.7 }, body); }
    const ridgeLine = mk('line', { x1: -rf.half, y1: rf.top, x2: rf.half, y2: rf.top, 'stroke-width': 1.2, opacity: 0.9 }, body);
    ridgeLine.style.stroke = 'var(--hz)';
    mk('rect', { x: -52, y: 220, width: 104, height: 2.6, fill: '#00000033' }, body);
    // veranda
    mk('rect', { x: -47, y: 226, width: 47, height: 3.2, fill: tone }, body);
    mk('rect', { x: -44, y: 229, width: 2.4, height: 33, fill: '#efe7d6' }, body);
    mk('rect', { x: -4, y: 229, width: 2.4, height: 33, fill: '#efe7d6' }, body);
    mk('rect', { x: -47, y: 259, width: 47, height: 3, fill: '#bdb3a2' }, body);
    // windows and door (glass dark; the glow lives in the light layer)
    mk('rect', { x: -36, y: 232, width: 16, height: 14, fill: '#221d38', stroke: '#efe7d6', 'stroke-width': 1 }, body);
    mk('rect', { x: 18, y: 232, width: 18, height: 14, fill: '#221d38', stroke: '#efe7d6', 'stroke-width': 1 }, body);
    mk('rect', { x: 2, y: 238, width: 11, height: 24, fill: '#5b3b2a' }, body);
    // object
    if (st.obj === 'tank') {
      mk('path', { d: 'M48 264 L48 212 M60 264 L60 212 M48 238 L60 226', stroke: '#5a5a5a', 'stroke-width': 1.4, fill: 'none' }, body);
      mk('rect', { x: 45, y: 198, width: 18, height: 15, rx: 3, fill: '#3f7a4a' }, body);
    } else if (st.obj === 'dish') {
      mk('line', { x1: 30, y1: 206, x2: 34, y2: 200, stroke: '#9a9a9a', 'stroke-width': 1 }, body);
      mk('ellipse', { cx: 35, cy: 199, rx: 6, ry: 3.4, fill: '#e2dfd8', transform: 'rotate(-30 35 199)' }, body);
    } else if (st.obj === 'solar') {
      mk('polygon', { points: '-42,217 -22,217 -17,203 -32,203', fill: '#2c3d6b', stroke: '#8aa0d0', 'stroke-width': 0.6 }, body);
    } else if (st.obj === 'car') {
      mk('path', { d: 'M44 227 L70 227 M68 227 L68 266', stroke: '#6d6480', 'stroke-width': 1.6, fill: 'none' }, body);
      mk('path', { d: 'M46 256 L47 248 L52 243 L61 243 L65 249 L66 256 Z', fill: '#5a7bd6' }, body);
      mk('rect', { x: 53, y: 245, width: 7, height: 4, fill: '#b9cbd6' }, body);
    } else if (st.obj === 'line') {
      mk('path', { d: 'M48 264 L48 230 M68 264 L68 230 M48 232 L68 232', stroke: '#6d6480', 'stroke-width': 1, fill: 'none' }, body);
      [[51, '#3d5bd9'], [57, '#e07a5f'], [63, '#f4efe6']].forEach(([x, c]) => mk('rect', { x, y: 232, width: 4, height: 6, fill: c }, body));
    } else if (st.obj === 'aloe') {
      mk('path', { d: 'M16 244 L24 244 L23 250 L17 250 Z', fill: '#b5643f' }, body);
      mk('path', { d: 'M20 244 L15 235 M20 244 L19 233 M20 244 L22 234 M20 244 L26 237', stroke: '#4f8a5f', 'stroke-width': 1.5, fill: 'none', 'stroke-linecap': 'round' }, body);
    }
    // precast wall and gate
    mk('rect', { x: -62, y: 251, width: 56, height: 17, fill: '#cfc6b4' }, body);
    mk('rect', { x: 15, y: 251, width: 47, height: 17, fill: '#cfc6b4' }, body);
    for (const x of [-50, -38, -26, -14, 27, 39, 51]) mk('rect', { x, y: 251, width: 0.8, height: 17, fill: '#a99f8c' }, body);
    mk('rect', { x: -62, y: 250, width: 124, height: 1.6, fill: '#ddd5c4' }, body);
    mk('rect', { x: -8, y: 248, width: 3, height: 20, fill: '#b8ae9a' }, body);
    mk('rect', { x: 13, y: 248, width: 3, height: 20, fill: '#b8ae9a' }, body);
    mk('path', { d: 'M-4 253 L12 253 M-2 253 L-2 268 M2 253 L2 268 M6 253 L6 268 M10 253 L10 268', stroke: '#3a3446', 'stroke-width': 0.9, fill: 'none' }, body);
    const hno = mk('text', { class: 'hno', fill: '#2a2249', 'font-size': 7, x: -9.5, y: 257, 'text-anchor': 'end' }, body);
    hno.textContent = String(no);

    // the wire from this house to the transformer: a dark cable, a live line that glows with kW,
    // and five Christmas bulbs that sag with the street load
    const D = mk('g', { class: 'drop' }, dropsG);
    const cable = mk('path', { class: 'cable', fill: 'none', stroke: '#2b2440' }, D);
    const live = mk('path', { class: 'live', stroke: tone, fill: 'none' }, D);
    const bulbs = [];
    for (let j = 0; j < 5; j++) {
      const u = 0.16 + j * 0.17;
      const outer = mk('g', null, D);
      const inner = mk('g', { class: 'bulb-in' }, outer);
      inner.style.setProperty('--w', (6 * 4 * u * (1 - u)).toFixed(2));
      const col = BULB[(i + j * 2) % 6];
      const halo = mk('circle', { class: 'halo', r: 5.5, fill: col, opacity: 0.22 }, inner);
      const core = mk('circle', { class: 'bulb-core', r: 2.1, fill: col }, inner);
      bulbs.push({ outer, u, halo, core });
    }

    // light layer for this house
    const L = mk('g', { class: 'h' }, houseLights);
    const kwG = mk('g', { class: 'kw-g', opacity: 0.1 }, L);
    const kglow = mk('ellipse', { class: 'kglow', opacity: 0.6, cx: 0, cy: 240, rx: 58, ry: 22, fill: `url(#${id}-kcream)` }, kwG);
    const glows = [];
    for (const [x, y, w, h] of [[-36, 232, 16, 14], [18, 232, 18, 14]]) {
      glows.push(mk('rect', { class: 'win-glow', x, y, width: w, height: h, fill: NEIGHBOUR_GLOW }, kwG));
      mk('path', { class: 'win-glow', d: `M${x + w / 2} ${y} V${y + h} M${x} ${y + h / 2} H${x + w}`, stroke: '#6b5a3a', 'stroke-width': 0.8 }, kwG);
    }
    const doorGlow = mk('rect', { class: 'door-glow', opacity: 0, x: 2, y: 238, width: 11, height: 24, fill: NEIGHBOUR_GLOW }, L);
    // Christmas touch
    if (st.xmas === 'chains') {
      mk('polyline', { class: 'xglow', points: '-35,235 -32,238 -29,235 -26,238 -23,235 -21,237', fill: 'none', stroke: '#ff6259', 'stroke-width': 0.9 }, L);
      mk('polyline', { class: 'xglow', points: '-35,239 -32,241 -29,239 -26,241 -23,239 -21,241', fill: 'none', stroke: '#3f9a72', 'stroke-width': 0.9 }, L);
    } else if (st.xmas === 'stencil') {
      mk('path', { d: 'M18 232 h5 q-4 1 -5 5 Z M36 232 h-5 q4 1 5 5 Z M18 246 h5 q-4 -1 -5 -5 Z M36 246 h-5 q4 -1 5 -5 Z', fill: '#ffffff', opacity: 0.85 }, L);
    } else if (st.xmas === 'wreath') {
      mk('circle', { cx: 7.5, cy: 245, r: 3.2, fill: 'none', stroke: '#3f9a72', 'stroke-width': 1.7 }, L);
      mk('circle', { cx: 7.5, cy: 248, r: 0.9, fill: '#ff6259' }, L);
    } else if (st.xmas === 'fir') {
      mk('path', { class: 'xglow', d: 'M27 234 L22 245 L32 245 Z', fill: '#3f9a72' }, L);
      [[26, 240, '#ff6f61'], [28.5, 242.5, '#79b8ff'], [27, 237, '#fff3df']].forEach(([x, y, c]) =>
        mk('circle', { class: 'xglow', cx: x, cy: y, r: 0.8, fill: c }, L));
    } else if (st.xmas === 'balloons') {
      mk('path', { d: 'M14.5 248 L12 236 M14.5 248 L15.5 233 M14.5 248 L19 237', stroke: '#c9bedf', 'stroke-width': 0.5, fill: 'none' }, L);
      [[12, 234, '#e07a5f'], [15.5, 231, '#b49cf5'], [19.5, 235, '#79b8ff']].forEach(([x, y, c]) => mk('ellipse', { cx: x, cy: y, rx: 2.4, ry: 2.9, fill: c }, L));
    } else if (st.xmas === 'star') {
      mk('path', { d: `M0 ${rf.top - 9} l1.6 3.3 3.6 .5 -2.6 2.5 .6 3.6 -3.2 -1.7 -3.2 1.7 .6 -3.6 -2.6 -2.5 3.6 -.5 Z`, fill: '#fff3df' }, L);
    }
    // eave strand: 8 bulbs
    const eave = mk('g', { class: 'eave' }, L);
    const eaveBulbs = [];
    for (let j = 0; j < 8; j++) eaveBulbs.push(mk('circle', { class: 'bulb-core', cx: -49 + j * 14, cy: 223.5, r: 1.5, fill: BULB[(i + j) % 6] }, eave));
    const top = rf.top - (st.xmas === 'star' ? 9 : 0);
    // your roof outline and marker
    mk('polygon', { class: 'roofline', points: rf.pts, fill: 'none', stroke: GOLD, opacity: 0 }, L);
    const marker = mk('g', { class: 'marker', opacity: 0, transform: `translate(0 ${top - 5})` }, L);
    mk('path', { d: 'M-6 -9 L6 -9 L0 -1 Z', fill: GOLD, stroke: '#2a1606', 'stroke-width': 0.6 }, mk('g', { class: 'mk-s' }, marker));
    // another human's roof: a badge with the cook's name (sized in layout)
    const badge = mk('g', { class: 'badge', display: 'none' }, L);
    const badgeR = mk('rect', { fill: '#fff3df', stroke: '#1a1530', 'stroke-width': 0.8 }, badge);
    const badgeT = mk('text', { class: 'badge-t', 'text-anchor': 'middle', fill: '#1a1530' }, badge);
    // a bot about to switch on something big: an amber bolt over the roof
    const boltT = mk('g', { transform: `translate(0 ${top - 6})` }, L);
    const bolt = mk('g', { class: 'bolt', opacity: 0 }, boltT);
    const boltS = mk('g', { class: 'bolt-s' }, bolt);
    mk('circle', { cx: 0, cy: -7.5, r: 12, fill: `url(#${id}-amber)` }, boltS);
    mk('path', { d: 'M1.5 -17 L-5 -6 L-0.5 -6 L-2.5 2 L5 -9.5 L0.5 -9.5 L3 -17 Z', fill: AMBER, stroke: '#2a1606', 'stroke-width': 0.7, 'stroke-linejoin': 'round' }, boltS);
    // lost plates on the wall top by the gate: cream, cracked, crossed in red
    const plates = [];
    for (let k = 0; k < 3; k++) {
      const pg = mk('g', { class: 'lp', display: 'none', transform: `translate(${24 + k * 14} 243)` }, L);
      const ps = mk('g', { class: 'lp-s' }, pg);
      const pin = mk('g', null, ps);
      mk('circle', { r: 6.4, fill: '#f4ead5', stroke: '#8c7a5e', 'stroke-width': 0.6 }, pin);
      mk('circle', { r: 4.2, fill: 'none', stroke: '#d8c9a8', 'stroke-width': 0.7 }, pin);
      mk('path', { d: 'M-1 -6.3 L0.6 -2 L-1.2 0.6 L1 3.4 L0 6.3', fill: 'none', stroke: '#6b5a44', 'stroke-width': 0.7 }, pin);
      mk('path', { d: 'M-3.6 -3.6 L3.6 3.6 M3.6 -3.6 L-3.6 3.6', stroke: RED, 'stroke-width': 1.8, 'stroke-linecap': 'round' }, pin);
      plates.push({ g: pg, pin });
    }
    // candle in the left window, gas flame in the right one
    const candle = mk('g', { class: 'candle', opacity: 0 }, L);
    mk('circle', { cx: -28, cy: 239.5, r: 8, fill: `url(#${id}-halo)` }, candle);
    mk('rect', { x: -28.9, y: 241, width: 1.8, height: 4.6, fill: '#fff3df' }, candle);
    const fl = mk('g', { class: 'flame' }, candle);
    mk('path', { d: 'M-28 236.4 C-26.6 238.4 -26.8 240.6 -28 241 C-29.2 240.6 -29.4 238.4 -28 236.4 Z', fill: '#ff9f40' }, fl);
    mk('ellipse', { cx: -28, cy: 239.9, rx: 0.7, ry: 1.1, fill: '#fff1c9' }, fl);
    const gas = mk('g', { class: 'gas', opacity: 0 }, L);
    mk('circle', { cx: 27, cy: 242, r: 8, fill: `url(#${id}-gas)` }, gas);
    const gf = mk('g', { class: 'gflame' }, gas);
    mk('path', { d: 'M23 245 C23.5 242 24.5 241.5 25 239.5 C25.5 241.5 26.5 242 27 240 C27.5 242 28.5 241.5 29 239.5 C29.5 241.5 30.5 242 31 245 Z', fill: GAS }, gf);
    // steam over the roof (your house only, from your tiles)
    const steam = mk('g', null, L);
    ['c1', 'c2', 'c3'].forEach((c, k) => mk('path', { class: `curl ${c}`, opacity: 0, fill: 'none', d: `M${-9 + k * 9} ${rf.top - 2} q-3 -4 0 -8 q3 -4 0 -8` }, steam));
    // guest dots at the door: 8 seats
    const dotsT = mk('g', { transform: `translate(0 ${ROAD + 7})` }, L);
    const dotsS = mk('g', { class: 'dots-s' }, dotsT);
    const dots = [];
    for (let j = 0; j < 8; j++) dots.push(mk('circle', { class: 'dot', fill: '#fff3df', opacity: 0.16, cx: -21 + j * 6, cy: 0, r: 2.1 }, dotsS));
    const lbl = mk('text', { class: 'lbl', x: 0, y: 297, 'text-anchor': 'middle', fill: '#c9bedf', 'font-size': 10 }, L);
    lbl.textContent = '';
    return { no, i, rf, body, L, D, cable, live, bulbs, kwG, kglow, glows, doorGlow, dots, lbl, ridgeLine, eaveBulbs, badge, badgeR, badgeT,
      plates, x: 0, name: '', top, tone, mine: null, cook: '', nLost: 0 };
  });

  // ---------- 5. people ----------
  const peopleG = mk('g', null, svg);
  const POOL = 12;
  const slots = [];
  for (let i = 0; i < POOL; i++) {
    const g = mk('g', { class: 'grp' }, peopleG);
    const bobG = mk('g', { class: 'bob' }, g);
    const face = mk('g', { class: 'face' }, bobG);
    const figs = [];
    for (let k = 0; k < 3; k++) {
      const fx = (k - 1) * 5.2;
      const f = mk('g', { transform: `translate(${fx} 0)` }, face);
      const s = mk('g', { class: 'fig-s' }, f);
      const body = mk('path', { d: 'M-2.6 0 L-1.6 -8.5 L1.6 -8.5 L2.6 0 Z' }, s);
      const head = mk('g', { class: 'head' }, s);
      mk('circle', { cx: 0, cy: -10.6, r: 2.1, fill: SKIN[k % 3] }, head);
      const wrap = mk('ellipse', { cx: 0, cy: -12.4, rx: 2.4, ry: 1.1 }, head);
      figs.push({ f, s, body, wrap });
    }
    slots.push({ g, figs, gid: null, x: 0, dir: 1, seen: false });
  }

  // ---------- HTML overlays ----------
  const cap = document.createElement('div');
  cap.className = 'ts-cap';
  cap.setAttribute('role', 'status');
  cap.setAttribute('aria-live', 'polite');
  const capB = document.createElement('b'), capS = document.createElement('span');
  cap.append(capB, capS);
  scene.appendChild(cap);
  const bub = document.createElement('div');
  bub.className = 'ts-bubble';
  scene.appendChild(bub);

  // ---------- title: the snow globe on the windowsill ----------
  const title = document.createElement('div');
  title.className = 'ts-title';
  scene.appendChild(title);
  const tsvg = mk('svg', { viewBox: '0 0 400 300', preserveAspectRatio: 'xMidYMid meet', role: 'img',
    'aria-label': 'A snow globe of the street on a kitchen windowsill. The street inside is live.' });
  title.appendChild(tsvg);
  const tdefs = mk('defs', null, tsvg);
  const dusk = mk('linearGradient', { id: `${id}-dusk`, x1: 0, y1: 0, x2: 0, y2: 1 }, tdefs);
  mk('stop', { offset: '0', 'stop-color': '#1d1840' }, dusk);
  mk('stop', { offset: '.75', 'stop-color': '#6e4170' }, dusk);
  mk('stop', { offset: '1', 'stop-color': '#c9654f' }, dusk);
  const gsky = mk('linearGradient', { id: `${id}-gsky`, x1: 0, y1: 0, x2: 0, y2: 1 }, tdefs);
  const gTop = mk('stop', { offset: '0', 'stop-color': '#3d3566' }, gsky);
  const gLow = mk('stop', { offset: '1', 'stop-color': '#f0a35e' }, gsky);
  const gclip = mk('clipPath', { id: `${id}-gclip` }, tdefs);
  mk('circle', { cx: 200, cy: 150, r: 90 }, gclip);
  const tWall = mk('rect', { fill: '#17132e' }, tsvg);
  const pane = mk('rect', { fill: `url(#${id}-dusk)` }, tsvg);
  const mullV = mk('rect', { fill: '#2c2550' }, tsvg);
  const mullH = mk('rect', { fill: '#2c2550' }, tsvg);
  const frame = mk('rect', { fill: 'none', stroke: '#3a3166', 'stroke-width': 10 }, tsvg);
  const stencils = mk('g', { fill: '#ffffff', opacity: 0.8 }, tsvg);
  const stencilEls = [0, 1, 2, 3].map(() => {
    const g = mk('g', null, stencils);
    mk('path', { d: 'M0 0 h46 q-30 6 -40 40 h-6 Z', opacity: 0.55 }, g);
    mk('path', { d: 'M18 8 v14 M11 15 h14 M13 10 l10 10 M23 10 l-10 10', stroke: '#ffffff', 'stroke-width': 1.6, fill: 'none', 'stroke-linecap': 'round' }, g);
    return g;
  });
  const sill = mk('rect', { fill: '#5a3d2e' }, tsvg);
  const sillTop = mk('rect', { fill: '#7a5440' }, tsvg);
  mk('ellipse', { cx: 200, cy: 263, rx: 78, ry: 5, fill: '#000', opacity: 0.3 }, tsvg);
  const globeG = mk('g', { class: 'globe-g' }, tsvg);
  globeG.style.transformBox = 'view-box';
  globeG.style.transformOrigin = '200px 262px';
  const inGlobe = mk('g', { 'clip-path': `url(#${id}-gclip)` }, globeG);
  mk('rect', { x: 100, y: 50, width: 200, height: 200, fill: `url(#${id}-gsky)` }, inGlobe);
  // The globe shows the live street through <use>. The href is set only while the title shows,
  // so the clones cost nothing during the evening.
  const miniUse = mk('use', null, inGlobe);
  const miniLights = mk('use', null, inGlobe);
  const miniGround = mk('rect', { x: 100, y: 199.5, width: 200, height: 60, fill: '#211c36' }, inGlobe);
  mk('ellipse', { cx: 200, cy: 222, rx: 70, ry: 9, fill: '#3a6b50', opacity: 0.55 }, inGlobe);
  const petals = [];
  const petalG = mk('g', null, inGlobe);
  for (let i = 0; i < 26; i++) {
    const y = 226 + R() * 10;
    const half = Math.sqrt(Math.max(0, 86 * 86 - (y - 150) * (y - 150))) - 6;
    const x = 200 + (R() * 2 - 1) * half;
    const p = mk('ellipse', { cx: x.toFixed(1), cy: y.toFixed(1), rx: 2.9, ry: 1.6, fill: i % 3 ? '#b49cf5' : '#d7c6ff',
      transform: `rotate(${Math.round(R() * 180)} ${x.toFixed(1)} ${y.toFixed(1)})` }, petalG);
    petals.push({ el: p, x, y });
  }
  mk('circle', { cx: 200, cy: 150, r: 90, fill: 'none', stroke: '#e8e2ff', 'stroke-opacity': 0.4, 'stroke-width': 2 }, globeG);
  mk('path', { d: 'M138 104 A72 72 0 0 1 196 76', stroke: '#ffffff', 'stroke-opacity': 0.35, 'stroke-width': 5, fill: 'none', 'stroke-linecap': 'round' }, globeG);
  mk('path', { d: 'M150 236 L250 236 L262 262 L138 262 Z', fill: '#7a4b2a' }, globeG);
  mk('rect', { x: 146, y: 240, width: 108, height: 4, fill: '#c9a25a' }, globeG);
  mk('rect', { x: 146, y: 246, width: 108, height: 5, fill: '#c2224b' }, globeG);
  const holly = mk('g', { transform: 'translate(200 240)' }, globeG);
  mk('path', { d: 'M0 0 C-4 -5 -11 -6 -15 -2 C-11 -1 -9 3 -4 3 C-3 1 -1 1 0 0 Z', fill: '#3f9a72', stroke: '#24563f', 'stroke-width': 0.6 }, holly);
  mk('path', { d: 'M0 0 C4 -5 11 -6 15 -2 C11 -1 9 3 4 3 C3 1 1 1 0 0 Z', fill: '#3f9a72', stroke: '#24563f', 'stroke-width': 0.6 }, holly);
  for (const [x, y] of [[-2.6, -1.4], [2.6, -1.4], [0, 2]]) mk('circle', { cx: x, cy: y, r: 2.4, fill: RED, stroke: '#9a1f3c', 'stroke-width': 0.4 }, holly);
  // the live clock on a cream plaque on the base
  const plaque = mk('g', { class: 'plaque' }, globeG);
  mk('rect', { x: 179, y: 250, width: 42, height: 11, rx: 2, fill: '#f4ead5', stroke: '#5a3d2e', 'stroke-width': 0.6 }, plaque);
  const tClock = mk('text', { class: 'plaque-t', x: 200, y: 258.6, 'text-anchor': 'middle' }, plaque);
  globeG.addEventListener('click', () => shake());

  // ---------- state ----------
  const st = {
    w: 960, h: 300, W: 960, Hh: 300, y0: 0, sx0: 0, Ls: 960, cx: 480,
    view: null, t: -1, ledT: null, skyKey: '', sag: 0, lastNow: 0, code: null, dinner: null,
    seen: new Set(), seenQ: [], capTimer: 0, bubbleKey: '', bubbleUntil: 0, localBubble: null,
    titleOn: false, destroyed: false, ghost: null, timers: new Set(), waves: new Set(), bubbleSeen: '', bubbleOk: false,
    dark: false, blamed: null, ddTimer: 0, server: null, srv: { x: 480, top: 112, bottom: 150, w: 200, h: 38 },
  };
  const cards = new Map();
  function setCards(list) { for (const c of list || []) if (c?.id) cards.set(c.id, c); }
  const later = (fn, ms) => { const h = setTimeout(() => { st.timers.delete(h); if (!st.destroyed) fn(); }, ms); st.timers.add(h); return h; };

  // ---------- layout ----------
  function attach(h) {
    // where a house's wire meets its roof: the ridge end nearest the transformer
    const side = h.x < st.cx ? 1 : -1;
    return [h.x + side * Math.max(8, h.rf.half * 0.7), h.rf.top + 1.5];
  }
  function dropGeom(h) {
    const s = st.srv;
    const side = h.x < st.cx ? -1 : 1;
    const sx = s.x + side * s.w * (0.18 + 0.05 * Math.abs(h.i - 2.5));
    const sy = s.bottom;
    const [ex, ey] = attach(h);
    const mx = (sx + ex) / 2;
    const my = Math.max(sy, ey) + 6 + Math.abs(ex - sx) * 0.02;
    return { sx, sy, mx, my, ex, ey, d: `M${sx.toFixed(1)} ${sy.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}` };
  }
  function ridgeY(x) {
    return 197 - 7 * Math.sin(x / 95) - 5 * Math.sin(x / 37 + 1.3) - 9 * Math.max(0, Math.sin(x / 210 + 0.6)) ** 3;
  }
  function layout() {
    const r = scene.getBoundingClientRect();
    const w = Math.max(1, r.width || rootEl.clientWidth || 960), h = Math.max(1, r.height || rootEl.clientHeight || 96);
    st.w = w; st.h = h;
    const a = w / h;
    let W = 960, Hh = 960 / a;
    const narrow = w < 600;
    if (narrow) {
      // A phone: less sky, a tighter street, centred on your house.
      Hh = Math.min(960 / a, 200);
      W = Math.max(Hh * a, 760);
    } else if (Hh < 160) { Hh = 160; W = 160 * a; }
    const y0 = (narrow ? 300 + NARROW_DROP : 300) - Hh;
    st.W = W; st.Hh = Hh; st.y0 = y0;
    if (narrow) {
      st.Ls = clamp(W, 760, 1320);
      const you = st.view?.you;
      st.sx0 = you != null ? clamp(W / 2 - HX(you) * st.Ls, W - st.Ls, 0) : (W - st.Ls) / 2;
    } else {
      st.Ls = clamp(W, 960, 1320);
      st.sx0 = (W - st.Ls) / 2;
    }
    st.layoutYou = st.view?.you ?? null;
    // Labels: at least 11 CSS px on a phone, 12 up to 1000 px wide.
    const px = Math.min(w / W, h / Hh);
    const minPx = narrow ? 11 : w < 1000 ? 12 : 10;
    st.lk = Math.max(10, minPx / Math.max(0.05, px));
    setS(scene, '--lk', st.lk.toFixed(2));
    const lw = clamp(st.lk / 10, 1, 2.2);
    st.lwN = lw;
    setS(scene, '--lw', lw.toFixed(2));
    st.narrow = narrow;
    st.cx = st.sx0 + 0.5 * st.Ls;
    svg.setAttribute('viewBox', `0 ${y0.toFixed(2)} ${W.toFixed(2)} ${Hh.toFixed(2)}`);
    setC(scene, 'ts-narrow', narrow);
    setC(scene, 'ts-nohno', w < 900);
    for (const hh of H) { hh.name = null; hh.cook = null; hh.kf = -1; setA(hh.lbl, 'y', narrow ? 297 + NARROW_DROP - 2 : 297); }
    setC(scene, 'ts-short', h < 90);
    skyGrad.setAttribute('gradientUnits', 'userSpaceOnUse');
    skyGrad.setAttribute('y1', String(y0)); skyGrad.setAttribute('y2', '205');
    skyRect.setAttribute('width', String(W + 20));
    veil.setAttribute('width', String(W + 20)); dveil.setAttribute('width', String(W + 20));
    road.setAttribute('width', String(W)); pave.setAttribute('width', String(W)); kerb.setAttribute('width', String(W));
    let d = 'M-10 300 L-10 200';
    for (let x = -10; x <= W + 20; x += 20) d += ` L${x} ${ridgeY(x).toFixed(1)}`;
    d += ` L${W + 20} 300 Z`;
    ridge.setAttribute('d', d); ridgeVeil.setAttribute('d', d);
    cityLights.forEach((c) => {
      const x = c.fx * W;
      c.el.setAttribute('cx', x.toFixed(1)); c.el.setAttribute('cy', (ridgeY(x) + 3 + c.dy).toFixed(1));
      c.el.style.setProperty('--cd', `${(c.fx * 1.2).toFixed(2)}s`);
    });
    const skyH = Math.max(30, 185 - y0);
    stars.forEach((s) => { s.el.setAttribute('cx', (s.fx * W).toFixed(1)); s.el.setAttribute('cy', (y0 + 4 + (s.y / 160) * skyH * 0.8).toFixed(1)); });
    clouds.forEach((c) => { c.el.setAttribute('cx', (c.fx * W).toFixed(1)); c.el.setAttribute('cy', (y0 + 6 + ((c.y - 40) / 90) * skyH * 0.45).toFixed(1)); });
    st.sunX = W * 0.87;
    trees.forEach((tr) => {
      const x = st.sx0 + tr.fx * st.Ls;
      tr.el.setAttribute('transform', `translate(${x.toFixed(1)} 0)`);
      tr.el.style.display = tr.extra && (x < 30 || x > W - 30) ? 'none' : '';
    });
    // The transformer: a box in the sky over the pole, sized so its label reads on a phone.
    const fs = clamp(st.lk * 1.05, 13, 26);
    const tw = fs * 0.514 * (st.srvLabel || 'Netlify Server').length;
    const bw = tw + fs * 2.1, bh = fs * 1.75;
    const bottom = Math.max(150, y0 + 3 + bh);
    const top = bottom - bh;
    const left = st.cx - bw / 2;
    st.srv = { x: st.cx, top, bottom, w: bw, h: bh, fs };
    setA(srvBox, 'x', left.toFixed(1)); setA(srvBox, 'y', top.toFixed(1));
    setA(srvBox, 'width', bw.toFixed(1)); setA(srvBox, 'height', bh.toFixed(1));
    setA(srvBox, 'rx', (fs * 0.3).toFixed(1));
    const fy = (k) => (top + bh * k).toFixed(1);
    setA(srvFin, 'd', `M${(left + fs * 0.35).toFixed(1)} ${fy(0.25)} V${fy(0.75)} M${(left + bw - fs * 0.35).toFixed(1)} ${fy(0.25)} V${fy(0.75)}`);
    setA(srvFin, 'stroke-width', (fs * 0.12).toFixed(2));
    const ledX = left + fs * 0.95, ledY = top + bh / 2;
    setA(led, 'cx', ledX.toFixed(1)); setA(led, 'cy', ledY.toFixed(1)); setA(led, 'r', (fs * 0.24).toFixed(1));
    setA(ledH, 'cx', ledX.toFixed(1)); setA(ledH, 'cy', ledY.toFixed(1)); setA(ledH, 'r', (fs * 0.6).toFixed(1));
    setA(srvT, 'x', (left + fs * 1.5).toFixed(1)); setA(srvT, 'y', (top + bh * 0.5 + fs * 0.35).toFixed(1));
    setS(srvT, 'fontSize', `${fs.toFixed(1)}px`);
    setA(srvT, 'textLength', tw.toFixed(1));
    // The trip caption sits at the top of the street. Where the server sign is up there too, the
    // caption drops below the sign, over the houses the trip has darkened.
    // Measured, once a layout: the SVG letterboxes on a phone, so the sign's place is read back.
    const sr = scene.getBoundingClientRect(), br2 = srvBox.getBoundingClientRect();
    const capH = narrow ? 64 : h < 90 ? 24 : 76;
    const srvTopPx = br2.top - sr.top, srvBotPx = br2.bottom - sr.top;
    cap.style.top = br2.height && srvTopPx < capH + 10 ? `${Math.round(Math.min(srvBotPx + 6, Math.max(srvBotPx + 2, h - capH)))}px` : '';
    // The toast keeps the sign in view too: on a phone it drops below the sign.
    const toastEl = document.getElementById('toast');
    if (toastEl) toastEl.style.top = narrow && br2.height && srvTopPx < 80 ? `${Math.round(br2.bottom - (toastEl.offsetParent || scene).getBoundingClientRect().top + 6)}px` : '';
    setA(flash, 'cx', st.cx.toFixed(1)); setA(flash, 'cy', bottom.toFixed(1)); setA(flash, 'r', (bw * 0.45).toFixed(1));
    setA(lamp, 'cx', (st.cx + 6).toFixed(1)); setA(lamp, 'cy', (bottom + 22).toFixed(1));
    setA(lampHalo, 'cx', (st.cx + 6).toFixed(1)); setA(lampHalo, 'cy', (bottom + 22).toFixed(1));
    setA(pole, 'x', (st.cx - 1.8).toFixed(1)); setA(pole, 'y', bottom.toFixed(1)); setA(pole, 'height', (ROAD - bottom).toFixed(1));
    const sl = fs * 1.6;
    sparks.forEach((s) => {
      setA(s.el, 'x1', st.cx.toFixed(1)); setA(s.el, 'y1', bottom.toFixed(1));
      setA(s.el, 'x2', (st.cx + s.dx * sl * 0.6).toFixed(1)); setA(s.el, 'y2', (bottom + s.dy * sl * 0.6).toFixed(1));
      s.dist = sl * s.len * 2.2;
    });
    // houses, wires, bulbs
    const br = clamp(lw, 1, 1.7);
    H.forEach((hh) => {
      hh.x = st.sx0 + HX(hh.no) * st.Ls;
      const tr = `translate(${hh.x.toFixed(1)} 0)`;
      hh.body.setAttribute('transform', tr); hh.L.setAttribute('transform', tr);
      const g = dropGeom(hh);
      hh.cable.setAttribute('d', g.d); hh.live.setAttribute('d', g.d);
      hh.bulbs.forEach((b) => {
        const x = bez(g.sx, g.mx, g.ex, b.u), y = bez(g.sy, g.my, g.ey, b.u) + 2.4 * br;
        b.outer.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
        b.core.setAttribute('r', (2.1 * br).toFixed(2)); b.halo.setAttribute('r', (5.5 * br).toFixed(2));
      });
    });
    // the globe shows the street segment
    const s = 230 / st.Ls;
    const miniT = `translate(${(200 - st.cx * s).toFixed(2)} ${(185 - ROAD * s).toFixed(2)}) scale(${s.toFixed(4)})`;
    miniUse.setAttribute('transform', miniT);
    miniLights.setAttribute('transform', miniT);
    miniGround.setAttribute('y', (185 + 30 * s).toFixed(1));
    layoutTitle();
    st.skyKey = '';
    if (st.view) placeGroups(st.view, true);
  }
  function layoutTitle() {
    const a = st.w / st.h;
    let W = 300, Hh = 290;
    if (a >= W / Hh) W = Hh * a; else Hh = W / a;
    const x0 = 200 - W / 2, y0 = Math.min(160 - Hh / 2, 262 - 0.8 * Hh);
    tsvg.setAttribute('viewBox', `${x0.toFixed(1)} ${y0.toFixed(1)} ${W.toFixed(1)} ${Hh.toFixed(1)}`);
    st.tvb = { x0, y0, W, Hh };
    tWall.setAttribute('x', x0 - 5); tWall.setAttribute('y', y0 - 5); tWall.setAttribute('width', W + 10); tWall.setAttribute('height', Hh + 10);
    const m = Math.min(28, W * 0.06);
    const px = x0 + m, py = y0 + m, pw = W - 2 * m, ph = 258 - py;
    pane.setAttribute('x', px); pane.setAttribute('y', py); pane.setAttribute('width', pw); pane.setAttribute('height', Math.max(10, ph));
    frame.setAttribute('x', px - 5); frame.setAttribute('y', py - 5); frame.setAttribute('width', pw + 10); frame.setAttribute('height', Math.max(10, ph) + 10);
    mullV.setAttribute('x', px + pw / 2 - 3); mullV.setAttribute('y', py); mullV.setAttribute('width', 6); mullV.setAttribute('height', Math.max(10, ph));
    mullH.setAttribute('x', px); mullH.setAttribute('y', py + ph * 0.3); mullH.setAttribute('width', pw); mullH.setAttribute('height', 5);
    const corners = [[px, py, 1, 1], [px + pw, py, -1, 1], [px, py + ph, 1, -1], [px + pw, py + ph, -1, -1]];
    stencilEls.forEach((g, i) => { const [x, y, sx, sy] = corners[i]; g.setAttribute('transform', `translate(${x} ${y}) scale(${sx} ${sy})`); });
    sill.setAttribute('x', x0 - 5); sill.setAttribute('y', 258); sill.setAttribute('width', W + 10); sill.setAttribute('height', Math.max(60, y0 + Hh - 258 + 5));
    sillTop.setAttribute('x', x0 - 5); sillTop.setAttribute('y', 258); sillTop.setAttribute('width', W + 10); sillTop.setAttribute('height', 5);
  }

  // ---------- groups ----------
  const slotOf = new Map();
  function resetGroups() {
    slotOf.clear();
    for (const s of slots) { s.gid = null; s.seen = false; setC(s.g, 'vis', false); }
  }
  function slotFor(g) {
    let s = slotOf.get(g.id);
    if (s) return s;
    s = slots.find((x) => x.gid === null) || slots.find((x) => !x._c_vis);
    if (!s) return null;
    for (const [k, v] of slotOf) if (v === s) slotOf.delete(k);
    s.gid = g.id; s.seen = false;
    slotOf.set(g.id, s);
    s.figs.forEach((f, k) => {
      f.f.style.display = k < g.size ? '' : 'none';
      setA(f.body, 'fill', BEST[(g.id * 3 + k * 2) % BEST.length]);
      const wrap = (g.id + k) % 3 === 0;
      setA(f.wrap, 'fill', wrap ? BEST[(g.id + k + 2) % BEST.length] : 'none');
      setA(f.f, 'transform', `translate(${((k - 1) * 5.2).toFixed(1)} 0)${k === 2 && g.id % 3 === 0 ? ' scale(.78)' : ''}`);
    });
    s.off = ((g.id % 3) - 1) * 9;
    return s;
  }
  function groupX(g) {
    const p = clamp(g.p ?? 1, 0, 1);
    return g.x0 + (g.x1 - g.x0) * p;
  }
  function placeGroups(v, instant) {
    const live = new Set();
    const gt = instant ? 0 : st.gt || 1000;
    for (const g of v.groups || []) {
      const s = slotFor(g);
      if (!s) continue;
      live.add(s);
      const fx = groupX(g);
      const X = clamp(st.sx0 + fx * st.Ls + s.off, 10, st.W - 10);
      const moving = (g.state === 'walking' || g.state === 'home') && (g.p ?? 1) < 1;
      const inside = g.state === 'seated' || g.state === 'restless' || g.state === 'leaving';
      const gone = g.state === 'home' && (g.p ?? 1) >= 1;
      const vis = !inside && !gone;
      const dx = g.x1 - g.x0;
      if (moving && Math.abs(dx) > 1e-3) s.dir = dx > 0 ? 1 : -1;
      const first = !s.seen;
      s.seen = true;
      // a first sighting jumps into place: a zero duration, no forced layout
      setS(s.g, '--gt', first || instant ? '0ms' : `${gt}ms`);
      setS(s.g, 'transform', `translate(${X.toFixed(1)}px, ${ROAD - 0.5}px)`);
      setC(s.g, 'vis', vis);
      setC(s.g, 'walk', moving);
      setC(s.g, 'left', s.dir < 0);
      s.x = X;
    }
    for (const s of slots) if (!live.has(s)) setC(s.g, 'vis', false);
  }

  // ---------- captions and bubbles ----------
  const ROOF_TOP = Math.min(...Object.values(ROOF).map((r) => r.top));
  function roofTopAt(X) {
    let best = null;
    for (const h of H) if (!best || Math.abs(h.x - X) < Math.abs(best.x - X)) best = h;
    return best && Math.abs(best.x - X) < 60 ? best.top : ROOF_TOP;
  }
  function caption(a, b, ms = 2600) {
    capB.textContent = a;
    capS.textContent = b || '';
    cap.classList.add('show');
    clearTimeout(st.capTimer);
    st.capTimer = later(() => cap.classList.remove('show'), ms);
  }
  function showBubble(text, X, Y, until) {
    bub.textContent = text;
    bub.classList.add('show');
    // Estimated, not measured: reading offsetWidth here forced a layout on the trip tick.
    const need = 20 + String(text).length * 7;
    const bw = Math.min(280, st.w * 0.45, need), bh = 7 + 17 * Math.max(1, Math.ceil(need / Math.max(1, bw)));
    const sx = st.w / st.W;
    let left = X * sx - bw / 2;
    left = clamp(left, 4, Math.max(4, st.w - bw - 4));
    let top = (Y - st.y0) * (st.h / st.Hh) - bh - 4;
    top = Math.max(2, top);
    bub.style.transform = `translate(${left.toFixed(0)}px, ${top.toFixed(0)}px)`;
    st.bubbleUntil = until;
  }
  function hideBubble() { bub.classList.remove('show'); st.bubbleKey = ''; }

  // ---------- the trip, staged ----------
  // Sparks at the transformer. The dark runs out from the blamed house, 120 ms a house, with
  // candles a beat behind. Power returns house by house from the transformer.
  function setDelays(order) {
    // order: house index -> delay in ms
    H.forEach((h, i) => {
      const d = `${Math.round(order(i))}ms`;
      setS(h.L, '--dd', d);
      setS(h.D, '--dd', d);
    });
    clearTimeout(st.ddTimer);
  }
  function clearDelaysSoon(ms) {
    clearTimeout(st.ddTimer);
    st.ddTimer = later(() => H.forEach((h) => { setS(h.L, '--dd', '0ms'); setS(h.D, '--dd', '0ms'); }), ms);
  }
  function stageDark(no) {
    const bi = HOUSE_NOS.indexOf(no);
    const from = bi < 0 ? 2.5 : bi;
    const lead = bi < 0 ? 0 : 140; // the sparks own the first beat
    setDelays((i) => lead + Math.abs(i - from) * STEP_MS);
  }
  function stageRestore() {
    // nearest the transformer first: 5, 7, 3, 9, 1, 11
    const rank = [4, 2, 0, 1, 3, 5];
    setDelays((i) => rank[i] * STEP_MS);
    clearDelaysSoon(rank.length * STEP_MS + 600);
  }
  function sparkFx() {
    if (reduced()) { anim(flash, [{ opacity: 0 }, { opacity: 0.6 }, { opacity: 0 }], { duration: 200 }); return; }
    anim(flash, [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 0.35, offset: 0.4 }, { opacity: 0 }], { duration: 320, easing: 'linear' });
    for (const s of sparks) {
      const dur = 260 + s.len * 220;
      anim(s.el, [
        { opacity: 1, transform: 'translate(0px,0px)' },
        { opacity: 0, transform: `translate(${(s.dx * s.dist).toFixed(1)}px,${(s.dy * s.dist + s.dist * 0.4).toFixed(1)}px)` },
      ], { duration: dur, easing: 'cubic-bezier(.2,.6,.4,1)' });
    }
    anim(srvG, [{ transform: 'translateX(0px)' }, { transform: 'translateX(2px)' }, { transform: 'translateX(-2px)' }, { transform: 'translateX(0px)' }],
      { duration: 180 });
  }
  function plateFx(h, k) {
    const p = h.plates[k];
    if (!p) return;
    if (reduced()) { anim(p.pin, [{ opacity: 0 }, { opacity: 1 }], { duration: 250 }); return; }
    const delay = 140 + 180; // after the sparks, as the dark leaves the house
    anim(p.pin, [
      { transform: 'scale(1.9) rotate(0deg)', opacity: 0 },
      { transform: 'scale(1.9) rotate(0deg)', opacity: 1, offset: 0.2 },
      { transform: 'scale(1.6) rotate(-14deg)', offset: 0.35 },
      { transform: 'scale(1.6) rotate(12deg)', offset: 0.5 },
      { transform: 'scale(1) rotate(0deg)', opacity: 1 },
    ], { duration: 900, delay, easing: 'ease-out', fill: 'backwards' });
  }
  function houseName(v, no) {
    return (v?.houses || []).find((x) => x.no === no)?.name || `No. ${no}`;
  }
  function dishName(id) {
    const c = id && cards.get(id);
    return c ? lowerFirst(c.name || id) : null;
  }
  function tripFx(ev, v) {
    sparkFx();
    if (!reduced()) later(() => { peopleG.classList.add('look'); later(() => peopleG.classList.remove('look'), 600); }, 300);
    const mine = v && v.you != null && ev.no === v.you;
    const who = houseName(v, ev.no);
    const dish = dishName(ev.lost);
    const line = mine ? 'You tripped the street.' : `${who} tripped the street.`;
    let sub = '';
    if (dish) sub = mine ? `You lost the ${dish}.` : /^The /.test(who) ? `They lost the ${dish}.` : `${who} lost the ${dish}.`;
    // the caption waits for the sparks and the dark run, so the transformer is seen first
    later(() => caption(line, sub, 3400), reduced() ? 0 : 300);
  }
  function lostFx(ev, v) {
    const h = H.find((x) => x.no === ev.no);
    if (!h) return;
    const hv = (v?.houses || []).find((x) => x.no === ev.no);
    const n = hv?.lost?.length || h.nLost || 1;
    plateFx(h, clamp(n - 1, 0, h.plates.length - 1));
  }
  function onEvent(ev, v) {
    switch (ev.type) {
      case 'trip': st.blamed = ev.no; tripFx(ev, v); break;
      case 'lost': lostFx(ev, v); break;
      case 'dinner': caption('Seven o\'clock.', ev.line || 'Dinner is served.', 3200); break;
      case 'seat': {
        if (v && ev.no === v.you) {
          const h = H.find((x) => x.no === ev.no);
          if (h && !reduced()) anim(h.doorGlow, [{ opacity: 0 }, { opacity: 0.9 }, { opacity: 0 }], { duration: 700 });
        }
        break;
      }
      case 'phase': if (ev.phase === 'menu') resetGroups(); break;
      default: break;
    }
  }

  // ---------- the LED: one blink per new tick ----------
  // A discrete on and off, two repaints a tick, so the blink costs nothing between ticks.
  function blink() {
    setS(led, 'opacity', '1');
    setS(ledH, 'opacity', '0.5');
    clearTimeout(st.ledTimer);
    st.ledTimer = later(() => { setS(led, 'opacity', '0.45'); setS(ledH, 'opacity', '0'); }, 180);
  }

  // ---------- update ----------
  // The bulbs dim and sag with the street load. Set on the two light groups only, in 0.05 steps,
  // so a tick restyles the bulbs and not the whole street.
  function setSag(x) {
    const q = (Math.round(x * 20) / 20).toFixed(2);
    setS(dropsG, '--sag', q);
    setS(houseLights, '--sag', q);
  }
  const BAND_LINGER = 2;
  function shownBand(b, t, evening) {
    if (!evening) { st.tightUntil = -1; return b; }
    if (b === 'tight' || b === 'over') st.tightUntil = t + BAND_LINGER;
    return b === 'calm' && t < (st.tightUntil ?? -1) ? 'tight' : b;
  }
  const ELECTRIC = new Set(['oven', 'hotplate', 'plate', 'kettle']);
  function myKw(tiles) {
    let s = 0;
    for (const x of tiles) if (x.src && ELECTRIC.has(x.src)) s += x.kw || 0;
    return s;
  }
  function update(view, events = [], nowMs) {
    if (st.destroyed || !view) return;
    const now = typeof nowMs === 'number' ? nowMs : performance.now();
    const dt = st.lastNow ? now - st.lastNow : 1000;
    st.lastNow = now;
    st.gt = Math.round(clamp(dt, 150, 1100));
    if (view.code !== st.code || view.dinner !== st.dinner) {
      if (view.code !== st.code) { st.seen.clear(); st.seenQ = []; }
      st.code = view.code; st.dinner = view.dinner;
      st.waves.clear(); st.bubbleSeen = ''; st.bubbleOk = false;
      resetGroups();
      hideBubble();
    }
    st.view = view;
    // The transformer is the server: with more than one cook on the street it counts the kitchens.
    const cooks = (view.houses || []).filter((x) => x.human).length;
    const srvLabel = cooks > 1 ? `Netlify Server · ${cooks} kitchens` : 'Netlify Server';
    if (srvLabel !== st.srvLabel) {
      st.srvLabel = srvLabel;
      srvT.textContent = srvLabel;
      srvG.setAttribute('aria-label', `${srvLabel}. The transformer for this street.`);
      layout();
    } else if (st.narrow && (view.you ?? null) !== st.layoutYou) layout();
    const g = view.grid || {};
    const phase = view.phase;
    const evening = phase === 'evening';
    const tt = phase === 'results' ? 120 : phase === 'menu' ? 0 : clamp(view.t || 0, 0, 120);
    st.t = tt;

    // the server ticks: one blink per new t
    if (view.t != null && view.t !== st.ledT) { if (st.ledT != null) blink(); st.ledT = view.t; }

    // sky, every five game minutes, with a 4 s transition
    const key = String(Math.floor(tt / 5));
    if (key !== st.skyKey) {
      st.skyKey = key;
      const [top, low] = skyAt(Math.floor(tt / 5) * 5);
      setS(stopTop, 'stopColor', top);
      setS(stopLow, 'stopColor', low);
      setS(gTop, 'stopColor', top);
      setS(gLow, 'stopColor', low);
      setS(scene, '--hz', low);
      st.veilBase = tt < 60 ? 0 : (tt - 60) / 60 * 0.72;
      const cl = tt < 50 ? 0.8 : tt < 65 ? 0.8 - (tt - 50) / 15 * 0.5 : tt < 90 ? 0.3 : 0.18;
      setA(cloudsG, 'opacity', cl.toFixed(2));
      const sunOn = tt >= 50 && tt <= 90;
      const sy = 150 + clamp((tt - 55) / 33, 0, 1) * 58;
      setA(sun, 'opacity', sunOn ? '0.95' : '0');
      setS(sun, 'transform', `translate(${(st.sunX || 830).toFixed(0)}px, ${sy.toFixed(0)}px)`);
      setC(scene, 'stars', tt >= 110);
    }
    const veilV = clamp(st.veilBase || 0, 0, 0.85);
    setA(veil, 'opacity', veilV.toFixed(2));
    setA(ridgeVeil, 'opacity', (veilV * 0.8).toFixed(2));

    // events first, so a trip in this batch stages the dark that follows
    const evs = [];
    for (const ev of events || []) {
      if (ev == null || ev.id == null) continue;
      if (st.seen.has(ev.id)) continue;
      st.seen.add(ev.id); st.seenQ.push(ev.id);
      if (st.seenQ.length > 400) st.seen.delete(st.seenQ.shift());
      evs.push(ev);
    }
    const tripEv = evs.find((e) => e.type === 'trip');

    // power
    const dark = evening ? !!g.dark : false;
    if (dark !== st.dark) {
      if (dark) stageDark(tripEv ? tripEv.no : null);
      else stageRestore();
      st.dark = dark;
    }
    setC(scene, 'dark', dark);
    setC(scene, 'dark-trip', dark);
    setC(scene, 'doors', phase === 'results');
    const capKw = g.cap || 24;
    const f = dark ? 0 : (g.load || 0) / capKw;
    st.f = f;
    const sag = clamp((f - 0.6) / 0.4, 0, 1);
    st.sag = sag;
    if (st.ghost == null) setSag(sag);
    const band = shownBand(g.band || 'calm', tt, evening);
    setC(scene, 'band-over', band === 'over');
    setC(scene, 'lamp-red', !dark && band === 'over');
    rootEl.dataset.band = g.band || 'calm';
    rootEl.dataset.dark = dark ? 'trip' : '';

    // houses
    const me = view.me;
    const tiles = (me && me.tiles) || [];
    const steamy = tiles.some((x) => x.state === 'hot' || (x.state === 'cooking' && !!x.src && (!dark || x.src === 'gas')));
    const gasOn = tiles.some((x) => x.src === 'gas');
    const byNo = new Map((view.houses || []).map((x) => [x.no, x]));
    const seatedBy = new Map();
    for (const gr of view.groups || []) {
      if (gr.state === 'seated' || gr.state === 'restless' || gr.state === 'leaving') {
        if (!seatedBy.has(gr.h)) seatedBy.set(gr.h, []);
        seatedBy.get(gr.h).push(gr);
      }
    }
    for (const h of H) {
      const hv = byNo.get(h.no) || {};
      const mine = view.you != null && h.no === view.you;
      setC(h.L, 'me', mine);
      setC(h.L, 'human', !!hv.human);
      setC(h.L, 'tell', !dark && evening && !!hv.tell);
      setC(h.L, 'cold', !!hv.cold);
      setC(h.L, 'ready', !!hv.ready);
      setC(h.L, 'hsteam', mine && steamy);
      setC(h.L, 'gason', mine && gasOn);
      if (h.mine !== mine) {
        h.mine = mine;
        const glow = mine ? GOLD : NEIGHBOUR_GLOW;
        for (const el of h.glows) setA(el, 'fill', glow);
        setA(h.doorGlow, 'fill', glow);
        setA(h.kglow, 'fill', `url(#${id}-${mine ? 'kgold' : 'kcream'})`);
        setA(h.live, 'stroke', mine ? GOLD : h.tone);
        h.eaveBulbs.forEach((b, j) => setA(b, 'fill', mine ? GOLD : BULB[(h.i + j) % 6]));
      }
      // light is load: windows and the wire glow with this house's kW
      let kw = hv.kw;
      if (kw == null) kw = mine ? myKw(tiles) : 0;
      const kf = Math.round(clamp(kw / KW_FULL, 0, 1) * 20) / 20;
      if (kf !== h.kf) {
        h.kf = kf;
        setA(h.kwG, 'opacity', (0.1 + kf * 0.9).toFixed(2));
        setA(h.live, 'opacity', (0.12 + kf * 0.88).toFixed(2));
        setA(h.live, 'stroke-width', (st.lwN * (0.8 + kf * 1.8)).toFixed(2));
      }
      // the cook's name on another human's roof
      const cook = hv.human && !mine ? String(hv.name || '') : '';
      if (cook !== h.cook) {
        h.cook = cook;
        h.badgeT.textContent = cook;
        const fs = st.lk * 0.95;
        const bw = Math.max(fs * 2, cook.length * fs * 0.56 + fs * 0.9), bh = fs * 1.35;
        const by = h.top - 6 - bh;
        setA(h.badgeR, 'x', (-bw / 2).toFixed(1)); setA(h.badgeR, 'y', by.toFixed(1));
        setA(h.badgeR, 'width', bw.toFixed(1)); setA(h.badgeR, 'height', bh.toFixed(1)); setA(h.badgeR, 'rx', (bh / 2).toFixed(1));
        setA(h.badgeT, 'x', '0'); setA(h.badgeT, 'y', (by + bh * 0.5 + fs * 0.35).toFixed(1));
      }
      // crossed plates for plates this house lost
      const nLost = Array.isArray(hv.lost) ? hv.lost.length : 0;
      if (nLost !== h.nLost) { h.nLost = nLost; h.plates.forEach((p, k) => setC(p.g, 'on', k < nLost)); }
      const full = hv.name || '';
      const name = mine ? 'You' : st.narrow ? (full.split(' ').pop() || '') : full;
      if (name !== h.name) { h.name = name; h.lbl.textContent = name; }
      // dots: one per seated guest, coloured by its group's mood (amber restless, red leaving)
      const n = clamp(hv.guests || 0, 0, 8);
      const moods = [];
      for (const gr of (seatedBy.get(h.no) || []).sort((a, b) => a.id - b.id)) for (let k = 0; k < gr.size; k++) moods.push(gr.state);
      h.dots.forEach((d, j) => {
        setC(d, 'on', j < n);
        setC(d, 'rest', j < n && moods[j] === 'restless');
        setC(d, 'leave', j < n && moods[j] === 'leaving');
      });
    }

    // guests on the street
    placeGroups(view, false);

    for (const ev of evs) onEvent(ev, view);

    // the one bubble
    const b = view.bubble;
    const bk = b && b.text ? `${b.no}|${b.g}|${b.text}` : '';
    if (bk && bk !== st.bubbleSeen) { st.bubbleSeen = bk; st.bubbleOk = bubbleWanted(b, view); }
    if (b && b.text && st.bubbleOk) {
      const k = bk;
      let X = st.cx, Y = ROOF_TOP - 8;
      if (b.g != null && slotOf.has(b.g)) { X = slotOf.get(b.g).x; Y = roofTopAt(X) - 8; }
      else if (b.no != null) { const h = H.find((x) => x.no === b.no); if (h) { X = h.x; Y = h.top - 8; } }
      if (k !== st.bubbleKey || b.g != null) { st.bubbleKey = k; showBubble(b.text, X, Y, 0); }
    } else if (st.bubbleKey && !st.localBubble) hideBubble();
  }

  // Arrival bubbles name the wave's craving. Say it once a wave, and again only for a group at
  // or walking to your house. Neighbours' own lines always show.
  function bubbleWanted(b, view) {
    if (b.g == null) return true;
    const g = (view.groups || []).find((x) => x.id === b.g);
    if (!g) return true;
    if (view.you != null && g.h === view.you) return true;
    if (!st.waves.has(g.wave)) { st.waves.add(g.wave); return true; }
    return false;
  }

  // ---------- taps ----------
  function serverLine() {
    const s = st.server;
    if (!s) return 'One Netlify Server runs this street.';
    const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
    const parts = ['One instance.'];
    if (s.streets != null) parts.push(`${n(s.streets, 'street', 'streets')}.`);
    if (s.kitchens != null) parts.push(`${n(s.kitchens, 'kitchen', 'kitchens')}.`);
    const sec = Number(s.awake ?? s.awakeSec);
    if (sec > 0) parts.push(sec >= 3600 ? `Awake ${Math.floor(sec / 3600)} h.` : `Awake ${Math.max(1, Math.floor(sec / 60))} min.`);
    return parts.join(' ');
  }
  function onServerTap(e) {
    e.stopPropagation();
    if (st.titleOn) return;
    rootEl.dispatchEvent(new CustomEvent('ts-server', { detail: { ...(st.server || {}) }, bubbles: true }));
    st.localBubble = true;
    st.bubbleKey = 'local|srv';
    showBubble(serverLine(), st.srv.x, st.srv.top - 2, 0);
    later(() => { st.localBubble = null; hideBubble(); }, 3000);
  }
  srvG.addEventListener('click', onServerTap);
  // Tap near a group on the street: show its reason line for 3 s.
  function onTap(e) {
    const v = st.view;
    if (!v || st.titleOn) return;
    const r = svg.getBoundingClientRect();
    const X = (e.clientX - r.left) * (st.W / r.width);
    let best = null, bd = 40 * (st.W / Math.max(1, r.width)) + 12;
    for (const g of v.groups || []) {
      const s = slotOf.get(g.id);
      if (!s || !s._c_vis || !g.why) continue;
      const d = Math.abs(s.x - X);
      if (d < bd) { bd = d; best = { g, s }; }
    }
    if (!best) return;
    rootEl.dispatchEvent(new CustomEvent('ts-group', { detail: { id: best.g.id }, bubbles: true }));
    st.localBubble = true;
    st.bubbleKey = `local|${best.g.id}`;
    showBubble(best.g.why, best.s.x, roofTopAt(best.s.x) - 8, 0);
    later(() => { st.localBubble = null; hideBubble(); }, 3000);
  }
  svg.addEventListener('click', onTap);

  // ---------- title ----------
  function swirl() {
    if (reduced()) return;
    for (const p of petals) {
      const pts = [];
      for (let k = 0; k < 4; k++) {
        const ang = R() * Math.PI * 2, rad = 20 + R() * 58;
        pts.push([200 + Math.cos(ang) * rad - p.x, 140 + Math.sin(ang) * rad * 0.9 - p.y]);
      }
      const rot = () => `${Math.round(R() * 720 - 360)}deg`;
      p.el.style.transformBox = 'fill-box';
      p.el.style.transformOrigin = 'center';
      anim(p.el, [
        { transform: 'translate(0px,0px) rotate(0deg)', offset: 0 },
        { transform: `translate(${pts[0][0].toFixed(0)}px,${pts[0][1].toFixed(0)}px) rotate(${rot()})`, offset: 0.08 },
        { transform: `translate(${pts[1][0].toFixed(0)}px,${pts[1][1].toFixed(0)}px) rotate(${rot()})`, offset: 0.2 },
        { transform: `translate(${pts[2][0].toFixed(0)}px,${pts[2][1].toFixed(0)}px) rotate(${rot()})`, offset: 0.33 },
        { transform: `translate(${(pts[3][0] * 0.5).toFixed(0)}px,${(pts[3][1] * 0.4 + 10).toFixed(0)}px) rotate(${rot()})`, offset: 0.62 },
        { transform: 'translate(0px,0px) rotate(0deg)', offset: 1 },
      ], { duration: 9000, easing: 'ease-in-out' });
    }
  }
  function shake() {
    if (!st.titleOn) return;
    if (!reduced()) {
      anim(globeG, [{ transform: 'rotate(0deg)' }, { transform: 'rotate(-6deg)' }, { transform: 'rotate(5deg)' },
        { transform: 'rotate(-4deg)' }, { transform: 'rotate(2deg)' }, { transform: 'rotate(0deg)' }], { duration: 600, easing: 'ease-in-out' });
    }
    swirl();
  }
  function globeOn(on) {
    if (on) {
      miniUse.setAttribute('href', `#${id}-world`);
      miniLights.setAttribute('href', `#${id}-lights`);
    } else {
      miniUse.removeAttribute('href');
      miniLights.removeAttribute('href');
    }
  }
  function showTitle() {
    st.titleOn = true;
    st.hiding = null;
    title.getAnimations?.().forEach((a) => a.cancel());
    title.style.opacity = '';
    title.style.transform = '';
    title.classList.add('on');
    globeOn(true);
    setC(scene, 'paused', true);
    layoutTitle();
  }
  function hideTitle() {
    if (st.hiding) return st.hiding;
    if (!st.titleOn) return Promise.resolve();
    st.hiding = new Promise((resolve) => {
      let finished = false;
      // A hidden or throttled tab may never finish the animation, so a timer backs it up.
      later(() => done(), reduced() ? 600 : 770);
      const done = () => {
        if (finished) return;
        finished = true;
        st.titleOn = false;
        st.hiding = null;
        title.classList.remove('on');
        globeOn(false);
        setC(scene, 'paused', false);
        resolve();
      };
      if (reduced()) {
        setC(scene, 'paused', false);
        const a = anim(title, [{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: 'forwards' });
        if (a) a.onfinish = done; else done();
        return;
      }
      shake();
      const vb = st.tvb || { x0: 0, y0: 0, W: 400, Hh: 300 };
      title.style.transformOrigin = `${((200 - vb.x0) / vb.W * 100).toFixed(1)}% ${((150 - vb.y0) / vb.Hh * 100).toFixed(1)}%`;
      later(() => {
        setC(scene, 'paused', false);
        anim(svg, [{ transform: 'scale(1.12)', opacity: 0.4 }, { transform: 'scale(1)', opacity: 1 }], { duration: 500, easing: 'cubic-bezier(.2,.7,.2,1)' });
        const a = anim(title, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.6)', opacity: 0.9, offset: 0.3 }, { transform: 'scale(4)', opacity: 0 }],
          { duration: 500, easing: 'cubic-bezier(.5,0,.8,.6)', fill: 'forwards' });
        if (a) a.onfinish = done; else done();
      }, 250);
    });
    return st.hiding;
  }

  // The live title: GET /api/peek data drawn into the street the globe shows, before any click.
  // { street, code, clock, t, phase, dark, load, cap, houses: [{ no, name, kw, human }], kitchens, streets, awake }
  function peek(data) {
    if (st.destroyed || !data) return;
    setStats(data);
    const t = Number(data.t) || 0;
    const cap = data.cap || 24;
    const load = Number(data.load) || 0;
    const dark = data.dark ? 'trip' : null;
    const band = dark ? 'dark' : load > cap ? 'over' : load >= cap - 3 ? 'tight' : 'calm';
    const phase = data.phase === 'menu' || data.phase === 'results' ? data.phase : 'evening';
    update({
      phase, t, clock: data.clock, dinner: `peek:${data.code || ''}`, code: `peek:${data.code || ''}`, you: null,
      grid: { cap, load, band, dark },
      houses: (data.houses || []).map((h) => ({ no: h.no, name: h.name, kw: h.kw, human: !!h.human, guests: h.guests || 0 })),
      groups: [], bubble: null, me: null,
    }, [], performance.now());
    const clk = data.clock || clockOf(t);
    if (tClock.textContent !== clk) tClock.textContent = clk;
    setC(plaque, 'on', !!clk);
  }
  function setStats(s) {
    if (!s) return;
    const o = st.server || {};
    for (const k of ['kitchens', 'streets', 'awake', 'awakeSec']) if (s[k] != null) o[k] = s[k];
    st.server = o;
  }

  function flickerCity() {
    if (reduced()) { anim(cityG, [{ opacity: 1 }, { opacity: 0.5 }, { opacity: 1 }], { duration: 400 }); return; }
    anim(cityG, [{ opacity: 1 }, { opacity: 0.2, offset: 0.2 }, { opacity: 0.9, offset: 0.45 }, { opacity: 0.35, offset: 0.6 }, { opacity: 1 }], { duration: 450 });
  }

  // Hover or focus on a tile: show the bulbs at the brightness they would fall to.
  function preview(kw) {
    if (kw == null || !st.view) { st.ghost = null; setSag(st.sag || 0); return; }
    const g = st.view.grid || {};
    const f = ((g.load || 0) + kw) / (g.cap || 24);
    st.ghost = kw;
    setSag(clamp((f - 0.6) / 0.4, 0, 1));
  }

  // pause loops when the tab is hidden
  const onVis = () => setC(scene, 'hidden-tab', document.hidden);
  document.addEventListener('visibilitychange', onVis);
  let ro = null;
  if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => layout()); ro.observe(scene); }
  else window.addEventListener('resize', layout);
  layout();
  document.fonts?.ready?.then(() => { if (!st.destroyed) layout(); }).catch(() => {});

  function destroy() {
    st.destroyed = true;
    for (const h of st.timers) clearTimeout(h);
    st.timers.clear();
    document.removeEventListener('visibilitychange', onVis);
    if (ro) ro.disconnect(); else window.removeEventListener('resize', layout);
    scene.remove();
  }

  // A fresh hello can mean a fresh street under the same code (the server restarted), and its
  // event ids start again at 1. Forget the old ids so the new events still play.
  function resetEvents() { st.seen.clear(); st.seenQ = []; }

  return { update, showTitle, hideTitle, peek, flickerCity, destroy, shake, preview, resize: layout, resetEvents, setCards, setStats };
}
