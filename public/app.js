// Trip Switch v3: the client.
// Four plates with switches, one dial for the whole street, one table line. The title holds the two
// dinners; one click and it is five o'clock. The client computes no game rules: it reads band, state,
// stake, srcs, kw and the events, and draws the hatch on a stop from grid.load, grid.cap and the kW.

import * as Net from './net.js';

const { createNet, store } = Net;

// ---------------------------------------------------------------------------------------------
// Optional modules from the scene builder and the server builder. The page must load without them.
const NOOP_SCENE = { update() {}, showTitle() {}, hideTitle() {}, flickerCity() {}, destroy() {}, preview() {}, peek() {} };
let sceneReal = false; // the scene draws its own trip flash, shake and captions
const NOOP_AUDIO = { unlock() {}, play() {}, setLoad() {}, setMuted() {}, muted: false };
let scene = NOOP_SCENE;
let audio = NOOP_AUDIO;
let qrSvg = null; // public/vendor/qr.js qrSvg(text, px), when it exists

const callScene = (fn, ...args) => { try { scene[fn]?.(...args); } catch (e) { console.error('scene', fn, e); } };
const callAudio = (fn, ...args) => { try { return audio[fn]?.(...args); } catch (e) { console.error('audio', fn, e); } return undefined; };

const $ = (id) => document.getElementById(id);
const app = $('app');
const reducedMq = matchMedia('(prefers-reduced-motion: reduce)');
let reduced = reducedMq.matches;
reducedMq.addEventListener?.('change', (e) => { reduced = e.matches; });

// ---------------------------------------------------------------------------------------------
// Small DOM helpers that touch the DOM only when a value changes.
function setText(el, s) { s = s ?? ''; if (el && el.textContent !== s) el.textContent = s; }
function setClass(el, cls, on) { if (el && el.classList.contains(cls) !== !!on) el.classList.toggle(cls, !!on); }
function setData(el, key, val) { val = val == null ? '' : String(val); if (el && el.dataset[key] !== val) el.dataset[key] = val; }
function setVar(el, name, val) {
  if (!el) return;
  const s = String(val);
  el._v ??= {};
  if (el._v[name] !== s) { el._v[name] = s; el.style.setProperty(name, s); }
}
function setAttr(el, name, val) {
  if (!el) return;
  if (val == null || val === false) { if (el.hasAttribute(name)) el.removeAttribute(name); return; }
  const s = val === true ? '' : String(val);
  if (el.getAttribute(name) !== s) el.setAttribute(name, s);
}
function setHidden(el, hidden) { if (el && el.hidden !== !!hidden) el.hidden = !!hidden; }
function setUse(svg, id) {
  const use = svg?.querySelector('use');
  if (use && use.getAttribute('href') !== `#${id}`) use.setAttribute('href', `#${id}`);
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const clockOf = (t) => {
  const m = 17 * 60 + Math.max(0, Math.round(t));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const ICON_IDS = new Set(['tea', 'crush', 'cake', 'cocoa', 'eggnog', 'chicken', 'roadrunner', 'ham', 'turkey', 'rice', 'sadza', 'muriwo', 'coleslaw', 'mash', 'mac', 'gbc', 'cranberry']);
const iconId = (id) => `i-${ICON_IDS.has(id) ? id : 'tea'}`;

// ---------------------------------------------------------------------------------------------
// State
function newLog() { return { trips: [], lost: [], line: '', seatedEver: false }; }
const S = {
  hello: null,
  cards: {},
  presets: {},
  view: null,
  lastEvening: null,
  joined: false,
  joining: false,
  wantTable: null,      // the dinner the title button asked for
  menuDone: '',         // dinner key the menu was answered for
  again: false,         // Cook again pressed on the results
  seen: new Set(),
  streetCode: null,
  dinnerKey: null,
  epoch: 0, // fresh dinners seen on this street with the same dinner number
  stats: null,
  statsAt: 0,
  peek: null,
  results: null,
  log: newLog(),
  lastTickAt: 0,
  tickGap: 1000,
  muted: !!store.get('muted', false),
  opt: [null, null, null, null], // optimistic switch per tile: { src, until }
  notes: [0, 0, 0, 0],
  pending: new Map(),   // act id -> { i, verb, card, guard, back }
  actId: 0,
  actLog: [],           // the last acts sent (tests read it through the inject hook)
  lastSrc: {},          // card -> the last source the player chose
  breaker: null,        // { cards: Set } while your breaker is down
  mix: { open: false, welcome: null, main: null, sides: [], pending: null },
  menuSent: null,
  coach: { key: '', shown: new Set(), cur: null, since: 0, darkAt: -1 },
  humans: null,         // no -> name of the other cooks on this street
  passedKey: '',
  menuMax: 20,
  eta: {},
  myName: null,
  helloCount: 0,
  swap: null,
  carolKey: null,
  mood: {},             // group id -> the last loss seen at your table: { k: 'round' or 'hunger', t }
  sticky: [null, null, null, null], // a tile note that stays until the plate changes: { card, state }
  joinT: -1,            // the game minute you took this house; passes before it are not yours
  away: null,           // while the tab is hidden: { trips, seated, left, passed }, groups as id sets
};

// ---------------------------------------------------------------------------------------------
// DOM references
const el = {
  street: $('street'), scene: $('scene'), streetName: $('street-name'),
  clock: $('clock'), mute: $('mute'), practice: $('practice'), kitchen: $('kitchen'),
  caption: $('caption'), captionMain: $('caption-main'), captionSub: $('caption-sub'),
  coach: $('coach'), toast: $('toast'), flash: $('flash'), srLive: $('sr-live'),
  titlePremise: $('title-premise'), titleStatus: $('title-status'), dinners: [...document.querySelectorAll('.dinner')],
  qrTitle: $('qr-title'), qrResults: $('qr-results'),
  band: $('band'), dial: $('dial'), dialLoad: $('dial-load'), dialCap: $('dial-cap'), dialSeats: $('dial-seats'), gasLeft: $('gas-left'), gasLeftT: $('gas-left-t'),
  wBase: $('w-base'), wedges: [...document.querySelectorAll('.dial .w[data-k]')], wGhost: $('w-ghost'), dRed: $('d-red'), dCap: $('d-cap'), needle: $('d-needle'),
  seats: $('seats'), tableText: $('table-text'), watching: $('watching'),
  resNext: $('res-next'), resHead: $('res-head'), resPlate: $('res-plate'), resHouses: $('res-houses'), resServer: $('res-server'),
  again: $('again'), kitchenResults: $('kitchen-results'), mixOpen: $('mix-open'),
  mix: $('mix'), mixBack: $('mix-back'), mixGo: $('mix-go'), mixLine: $('mix-line'),
  chips: { welcome: $('chips-welcome'), main: $('chips-main'), side: $('chips-side') },
};

// The four plate tiles, built once. Tiles 0 and 1 sit left of the dial, 2 and 3 right of it.
const CRACK = '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M50 4 L46 30 L58 44 L40 62 L52 78 L47 97"/><path d="M58 44 L80 40 L94 52"/><path d="M40 62 L20 66 L8 58"/></svg>';
function buildTile(i) {
  const root = document.createElement('div');
  root.className = 'tile';
  root.dataset.i = String(i);
  root.hidden = true;
  root.innerHTML = `
    <button type="button" class="tile-body" aria-keyshortcuts="${i + 1}">
      <span class="plate" aria-hidden="true">
        <span class="coil"></span>
        <svg class="flame"><use href="#i-flame"/></svg>
        <span class="rim"></span>
        <span class="dish"><svg class="ico dish-ico"><use href="#i-tea"/></svg></span>
        <span class="vapor"><i></i><i></i><i></i></span>
        <span class="glass"></span>
        <span class="crack">${CRACK}</span>
      </span>
      <span class="tile-text">
        <span class="tile-name"></span>
        <span class="tile-line"></span>
        <span class="tile-dots" aria-hidden="true"></span>
      </span>
    </button>
    <span class="lamp" aria-hidden="true"></span>
    <span class="tag" aria-hidden="true">At risk</span>
    <kbd class="tile-key" aria-hidden="true">${i + 1}</kbd>
    <div class="track" role="group"><span class="thumb" aria-hidden="true"></span></div>
    <p class="tile-note" aria-hidden="true"></p>`;
  root.style.gridArea = `t${i}`;
  return root;
}
const tileParts = [0, 1, 2, 3].map((i) => {
  const root = buildTile(i);
  if (i < 2) el.band.insertBefore(root, el.dial); else el.band.append(root);
  return {
    root, i, body: root.querySelector('.tile-body'), ico: root.querySelector('.dish-ico'), name: root.querySelector('.tile-name'),
    line: root.querySelector('.tile-line'), dots: root.querySelector('.tile-dots'), track: root.querySelector('.track'),
    note: root.querySelector('.tile-note'), stops: [], stopSig: '', card: null, cap: -1, look: null,
  };
});

// ---------------------------------------------------------------------------------------------
// Load scene.js, audio.js and the QR encoder if they exist.
async function loadModules() {
  try {
    const m = await import('./scene.js');
    const sc = m.createScene?.(el.scene);
    if (sc) { scene = { ...NOOP_SCENE, ...bindAll(sc) }; sceneReal = true; }
    if (m.HOUSE_TONES && typeof m.HOUSE_TONES === 'object') Object.assign(ROOF_TONE, m.HOUSE_TONES);
    if (S.stats) callScene('setStats', S.stats);
    if (S.hello?.cards) callScene('setCards', S.hello.cards);
  } catch (e) { console.info('scene.js not loaded', e?.message || e); }
  try {
    const m = await import('./audio.js');
    const au = m.createAudio?.();
    if (au) audio = au;
    callAudio('setMuted', S.muted);
  } catch (e) { console.info('audio.js not loaded', e?.message || e); }
  if (app.dataset.phase === 'title') { callScene('showTitle'); if (S.peek) callScene('peek', S.peek); } else callScene('hideTitle');
  if (S.view) callScene('update', S.view, [], performance.now());
}
function bindAll(o) {
  const out = {};
  for (const k of ['update', 'showTitle', 'hideTitle', 'flickerCity', 'destroy', 'preview', 'shake', 'resize', 'resetEvents', 'setCards', 'peek', 'setStats']) if (typeof o[k] === 'function') out[k] = o[k].bind(o);
  return out;
}
async function loadQr() {
  // The server builder vendors it. Until it exists the page shows no code and keeps working.
  try {
    const res = await fetch('./vendor/qr.js', { method: 'HEAD' });
    if (!res.ok) return;
    const m = await import('./vendor/qr.js');
    if (typeof m.qrSvg === 'function') { qrSvg = m.qrSvg; renderQrs(); }
  } catch { /* no encoder yet */ }
}

// ---------------------------------------------------------------------------------------------
// Sound. Names from the contract; an unknown name is a silent no-op in audio.js.
const SFX_PRI = new Set(['trip', 'lost', 'restore', 'refuse', 'riskFill']);
let sfxActive = [];
function sfx(name, opts) {
  if (S.muted) return;
  const now = performance.now();
  sfxActive = sfxActive.filter((t) => t > now);
  if (sfxActive.length >= 3 && !SFX_PRI.has(name)) return;
  sfxActive.push(now + 600);
  callAudio('play', name, opts);
}
let unlocked = false;
function unlockAudio() {
  if (unlocked) return;
  unlocked = true;
  callAudio('unlock');
  callAudio('setMuted', S.muted);
}
window.addEventListener('pointerdown', unlockAudio, { capture: true });
window.addEventListener('keydown', unlockAudio, { capture: true });

function setMuted(m) {
  S.muted = m;
  store.set('muted', m);
  callAudio('setMuted', m);
  setAttr(el.mute, 'aria-pressed', m ? 'true' : 'false');
  setAttr(el.mute, 'aria-label', m ? 'Sound off. Press M to turn it on.' : 'Sound on. Press M to mute.');
  setClass(el.mute, 'is-muted', m);
}
setMuted(S.muted);
el.mute.addEventListener('click', () => setMuted(!S.muted));

// ---------------------------------------------------------------------------------------------
// Copy helpers
function card(id) { return S.cards[id] || { id, name: id, slot: 'side', sources: [{ src: 'none', kw: 0, min: 0 }] }; }
function dishWord(id) {
  const n = card(id).name || id;
  return /^Christmas/.test(n) ? n : n.charAt(0).toLowerCase() + n.slice(1);
}
function houseName(no, v = S.view) {
  if (no == null) return '';
  if (v?.you === no) return 'you';
  return v?.houses?.find((h) => h.no === no)?.name || `No. ${no}`;
}
function andList(xs) {
  if (xs.length <= 1) return xs[0] || '';
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}
function inviteUrl(code) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('street', code);
  return u.toString();
}
const VERDICT = { hot: 'Hot', risk: 'Hot', fresh: 'Fresh', cold: 'Cold', dried: 'Dried out', burnt: 'Burnt', raw: 'Raw', cooking: 'Not done', lost: 'Lost' };
// Muted roof tones for the neighbours' wedges. Gold is yours alone.
const ROOF_TONE = { 1: '#a0685c', 3: '#7f8597', 5: '#b08262', 7: '#5f8a6a', 9: '#8a7f9e', 11: '#9c6f6a' };
const APPLIANCE = { oven: 'oven', plate: 'hotplate', hotplate: 'hotplate', kettle: 'kettle', gas: 'gas' };

// ---------------------------------------------------------------------------------------------
// The plate switch: what one tile shows. Pure: tests lift it out of this file.
// Sources: the engine names the hotplate 'plate'; the contract allows 'hotplate'. Both read the same.
const normSrc = (s) => (s === 'hotplate' ? 'plate' : s ?? null);
const ELECTRIC = new Set(['oven', 'plate', 'kettle']);
function kwOf(c, src, fallback = 0) {
  const s = (c.sources || []).find((x) => normSrc(x.src) === src);
  return s ? Number(s.kw) || 0 : fallback;
}
function minOf(c, src) {
  const s = (c.sources || []).find((x) => normSrc(x.src) === src);
  return s ? Number(s.min) || 0 : 0;
}
function gasLeft(m) { m = Math.max(0, Math.round(m || 0)); return m > 10 ? Math.floor(m / 5) * 5 : m; }
// The minute a cooking dish turns Hot. Held steady unless it moves by 2 minutes or more.
function etaOf(t, src, v, cache) {
  const c = card(t.card);
  const min = minOf(c, src);
  if (!min) return null;
  let at = v.t + Math.max(1, Math.ceil((1 - clamp(t.p || 0, 0, 1)) * min));
  const k = `${t.card}:${src}`;
  const old = cache?.[k];
  if (old != null && Math.abs(old - at) < 2 && old >= v.t) at = old;
  if (cache) cache[k] = at;
  return at;
}
// Would any of your own switches trip the street if you switched it on now? The At risk tag
// shows only then: it names the plate a trip would take.
function wouldTripAny(v) {
  const g = v.grid || {};
  if (g.dark || g.lit === false) return false;
  const load = Number(g.load) || 0;
  const cap = Number(g.cap) || 24;
  return (v.me?.tiles || []).some((x) => {
    const on = normSrc(x.src);
    if (on && ELECTRIC.has(on)) return false;
    if (['lost', 'burnt', 'dried', 'out', 'fresh'].includes(x.state)) return false;
    if (x.slot === 'welcome' && (x.stock || 0) >= (x.cap || 99)) return false;
    const kw = Number(x.kw) || 0;
    return kw > 0 && load + kw > cap + 1e-9;
  });
}
function tileLook(t, v, ctx = {}) {
  const c = card(t.card);
  const g = v.grid || {};
  const lit = g.lit !== false && !g.dark;
  const welcome = t.slot === 'welcome';
  const noneWelcome = welcome && normSrc(c.sources?.[0]?.src) === 'none';
  const keeps = !welcome && (c.spoil === 'keeps' || t.state === 'fresh' || (Array.isArray(t.srcs) && !t.srcs.length));
  const out = { look: 'off', line: '', pos: 0, stops: [], lamp: 'off', track: true, tag: false, ring: 'none', p: 0, thumb: 'off' };
  out.anyHatch = wouldTripAny(v);
  out.tag = !!t.stake && (g.band === 'tight' || g.band === 'over') && out.anyHatch;
  if (t.state === 'lost') {
    Object.assign(out, { look: 'lost', track: false, tag: false, line: `Lost at ${t.lostAt || v.clock || clockOf(v.t)}` });
    return out;
  }
  if (keeps) {
    Object.assign(out, { look: 'fresh', track: false, line: 'Fresh', ring: 'none', p: 1 });
    return out;
  }
  const srcs = noneWelcome ? ['none'] : (Array.isArray(t.srcs) ? t.srcs : (c.sources || []).map((s) => s.src)).map(normSrc).filter((s) => s && s !== 'none');
  const src = normSrc(ctx.opt !== undefined ? ctx.opt : t.src);
  const elec = !!src && ELECTRIC.has(src);
  const load = Number(g.load) || 0;
  const cap = Number(g.cap) || 24;
  const spent = ['burnt', 'dried', 'out'].includes(t.state);
  const full = welcome && !src && (t.stock || 0) >= (t.cap || 99);
  const gas = ctx.gas ?? 0;
  out.stops = [{ src: null, label: 'OFF' }];
  for (const s of srcs) {
    if (s === 'gas') {
      // The stop reads this plate's time on the gas. The bottle's reserve sits by the dial.
      const empty = gas <= 0 && src !== 'gas';
      const gmin = minOf(c, 'gas');
      const left = t.state === 'cooking' && (t.p || 0) > 0 ? Math.max(1, Math.ceil((1 - clamp(t.p, 0, 1)) * gmin)) : gmin;
      out.stops.push({ src: 'gas', label: 'GAS', sub: empty ? 'Empty' : `${left}m`, empty, short: !empty && src !== 'gas' && gas < left });
    } else if (s === 'none') {
      out.stops.push({ src: 'none', label: (c.verb || 'Make').split(' ')[0].toUpperCase(), sub: '' });
    } else {
      const kw = kwOf(c, s, t.kw || 0);
      out.stops.push({ src: s, label: 'ON', sub: kw.toFixed(1), kw, hatch: lit && !elec && !spent && !full && load + kw > cap + 1e-9 });
    }
  }
  out.pos = src == null ? 0 : Math.max(0, out.stops.findIndex((x) => x.src === src));
  out.thumb = src == null ? 'off' : src === 'gas' ? 'gas' : src === 'none' ? 'make' : 'on';
  out.lamp = elec ? (lit ? 'on' : 'dead') : 'off';
  out.p = clamp(t.p || 0, 0, 1);
  const back = clockOf(Math.min(v.t + (g.darkLeft || 0), 120));
  const hot = t.state === 'hot' || t.state === 'risk';
  if (spent) {
    out.look = 'spoiled';
    out.line = t.state === 'burnt' ? 'Burnt' : t.state === 'dried' ? 'Dried out' : 'All gone';
    out.disabled = true;
  } else if (ctx.breaker && !src) {
    out.look = 'breaker';
    out.line = 'Your breaker tripped';
  } else if (elec && !lit) {
    out.look = 'nopower';
    out.thumb = 'nopower';
    out.line = `No power. Back at ${back}`;
  } else if (hot && !welcome) {
    out.ring = 'teal';
    if (src) {
      out.look = 'hoton';
      out.line = t.until != null ? `Hot. ${c.spoil === 'dries' ? 'Dries out' : 'Burns'} at ${clockOf(t.until)}` : 'Hot';
    } else {
      out.look = 'hotoff';
      out.line = t.until != null ? `Hot. Cold at ${clockOf(t.until)}` : 'Hot';
    }
  } else if (welcome) {
    out.ring = src === 'gas' ? 'blue' : 'gold';
    if (src === 'gas') {
      const at = etaOf(t, 'gas', v, ctx.eta);
      out.look = 'gas';
      out.line = at != null ? `On the gas. ${Math.max(1, at - v.t)} min left` : 'On the gas';
    } else if (src === 'none') {
      out.look = 'make';
      out.line = 'Making';
    } else if (src) {
      const at = etaOf(t, src, v, ctx.eta);
      out.look = 'on';
      out.line = at != null ? `Boiling. Ready at ${clockOf(at)}` : 'Boiling';
    } else {
      out.look = 'off';
      out.ring = 'none';
      out.line = (t.stock || 0) > 0 ? (full ? `Full. ${t.stock} ready` : `${t.stock} ready`) : 'Empty';
    }
  } else if (t.state === 'cold') {
    out.ring = 'gold';
    if (src) { out.look = src === 'gas' ? 'gas' : 'on'; out.line = 'Warming'; } else { out.look = 'cold'; out.line = 'Cold'; out.ring = 'none'; }
  } else if (src === 'gas') {
    const at = etaOf(t, 'gas', v, ctx.eta);
    out.look = 'gas';
    out.ring = 'blue';
    out.line = at != null ? `On the gas. ${Math.max(1, at - v.t)} min left` : 'On the gas';
  } else if (src) {
    const at = etaOf(t, src, v, ctx.eta);
    out.look = 'on';
    out.ring = 'gold';
    out.line = at != null ? `Cooking. Hot at ${clockOf(at)}` : 'Cooking';
  } else {
    out.look = 'off';
    const min = minOf(c, srcs.find((s) => s !== 'gas') || srcs[0]);
    if ((t.p || 0) > 0 && min) {
      out.ring = 'dim';
      out.line = `Off. ${Math.round(clamp(t.p, 0, 1) * min)} of ${min} min`;
    } else if (t.slot === 'side' && t.startBy != null && v.t >= 30) {
      // A raw side says when to start it, so the quiet middle of the evening has a plan in it.
      out.line = t.startBy > v.t ? `Raw. Start by ${clockOf(t.startBy)}` : 'Raw. Start now';
    } else out.line = 'Raw';
  }
  if (out.disabled) out.stops.forEach((s) => { if (s.src) s.disabled = true; });
  return out;
}
// The stop the tile body (or its key) switches to: off when on, else the last source used.
function toggleTarget(look, lastSrc) {
  if (!look.track) return undefined;
  const cur = look.stops[look.pos]?.src ?? null;
  if (cur) return null;
  const on = look.stops.filter((s) => s.src);
  return (on.find((s) => s.src === lastSrc) || on[0])?.src;
}
// The verbs that move a dish from one source to another. The engine's toggle and make switch to the
// default source or off; gas moves to the gas ring or off. Gas to ON is two verbs, in order.
function actsFor(t, from, to) {
  const sw = t.slot === 'welcome' ? 'make' : 'toggle';
  if (to === from) return [];
  if (to == null) return [{ verb: from === 'gas' ? 'gas' : sw }];
  if (to === 'gas') return [{ verb: 'gas' }];
  if (from === 'gas') return [{ verb: 'gas', pre: true }, { verb: sw }];
  if (from == null) return [{ verb: sw }];
  return [];
}

// A restless group at your table: its reason and the act that wins it back. The engine's own why
// leads ("The Kims are thirsty."); the client's event log fills in when the why names something else.
function restlessLine(v) {
  const mine = (v.groups || []).filter((g) => g.h === v.you && (g.state === 'restless' || g.state === 'leaving'));
  if (!mine.length) return '';
  const g = mine.find((x) => x.state === 'leaving') || mine[0];
  const kind = /thirsty/.test(g.why || '') ? 'round' : /see nothing on the stove/.test(g.why || '') ? 'hunger' : /sat in the dark/.test(g.why || '') ? 'trip' : S.mood?.[g.id]?.k || '';
  if (!kind) return '';
  const lead = kind === 'round' ? `${g.name} are thirsty.` : kind === 'hunger' ? `${g.name} see nothing on the stove.` : `${g.name} sat in the dark.`;
  const tiles = v.me?.tiles || [];
  const m = tiles.find((t) => t.slot === 'main');
  if (kind === 'hunger' && m) {
    const dish = dishWord(m.card);
    if (['hot', 'risk'].includes(m.state)) return `${lead} The ${dish} is ready.`;
    if (m.src) return `${lead} The ${dish} is on.`;
    if (!['lost', 'burnt', 'dried'].includes(m.state)) return `${lead} Switch on the ${dish}.`;
  }
  // Only a served round wins a group back: name the drinks.
  const w = tiles.find((t) => t.slot === 'welcome');
  if (!w) return lead;
  const word = dishWord(w.card);
  if ((w.stock || 0) >= g.size) return `${lead} Their ${word} is coming.`;
  return `${lead} ${drinksAct(v, w)}`;
}
// What to do when the drinks run short: wait for the batch, boil, or use the gas when the kettle
// would trip the street.
function drinksAct(v, w) {
  const word = dishWord(w.card);
  if (w.src || w.state === 'making') return `More ${word} is coming.`;
  if (w.state === 'out') return `The ${word} is gone.`;
  const grid = v.grid || {};
  const full = (Number(grid.load) || 0) + (Number(w.kw) || 0) > (Number(grid.cap) || 24) + 1e-9;
  if ((grid.dark || full) && (w.srcs || []).includes('gas') && (Number(v.me.gas) || 0) > 0) return `Put the ${word} on the gas.`;
  return `${card(w.card).verb || 'Make the drinks'}.`;
}
// Seated guests and too few drinks for the next round: say so before they go thirsty.
function dryLine(v, head) {
  const w = v.me?.tiles?.find((t) => t.slot === 'welcome');
  if (!w || w.src || w.state === 'making' || w.state === 'out') return '';
  const sizes = (v.groups || []).filter((g) => g.h === v.you && g.state === 'seated').map((g) => g.size);
  if (!sizes.length || (w.stock || 0) >= Math.min(...sizes)) return '';
  const word = dishWord(w.card);
  return `${head} ${(w.stock || 0) > 0 ? `The ${word} is low.` : `The ${word} is gone.`} ${drinksAct(v, w)}`;
}

// The table line under the band.
function tableLine(v) {
  if (!v.me) return 'Watching the street.';
  const you = v.you;
  const guests = v.houses.find((h) => h.no === you)?.guests ?? 0;
  const head = `${guests} of 8 seated.`;
  const others = v.houses.filter((h) => h.no !== you).sort((a, b) => b.guests - a.guests);
  const rival = others[0];
  if (guests) {
    const r = restlessLine(v) || dryLine(v, head);
    if (r) return r;
  }
  const coming = (v.groups || []).find((g) => g.state === 'walking' && g.h === you);
  if (coming) return `${head} ${coming.name} ${coming.name.startsWith('The ') ? 'are on their way' : 'is on the way'}.`;
  if (!guests) {
    const w = v.me.tiles?.find((t) => t.slot === 'welcome');
    if (v.me.next?.clock && w && (w.stock || 0) > 0) return `${head} Next guests at ${v.me.next.clock}.`;
    return `${head} Drinks bring guests.`;
  }
  const mid = (n) => (n.startsWith('The ') ? `the ${n.slice(4)}` : n);
  if (rival && rival.guests > guests) return `${head} ${rival.name} ${rival.name.startsWith('The ') ? 'have' : 'has'} ${rival.guests}.`;
  if (rival && rival.guests === guests) return `${head} Level with ${mid(rival.name)}.`;
  return `${head} Busiest on the street.`;
}

// The three coach lines of a cook's first dinner. Then silence.
function coachLine(v, C) {
  const me = v.me;
  if (!me?.first || v.phase !== 'evening') return null;
  const tiles = me.tiles || [];
  const w = tiles.find((t) => t.slot === 'welcome');
  const m = tiles.find((t) => t.slot === 'main');
  const g = v.grid || {};
  if (g.dark && !C.shown.has('gas')) return { key: 'gas', text: 'Gas still cooks in the dark.', ms: 6000 };
  if (C.cur === 'gas' && C.until > (C.now ?? 0)) return { key: 'gas', text: 'Gas still cooks in the dark.', ms: 6000 };
  if (g.dark) return null; // in the dark only gas works: never point at a switch that cannot go on
  const wOn = !!w && (!!w.src || (w.stock || 0) > 0 || w.state === 'making');
  if (wOn) C.wOn = true;
  // The kettle line holds until the welcome is first on, however late that is.
  if (!wOn && !C.wOn) {
    const kettle = normSrc(card(w?.card).sources?.[0]?.src) === 'kettle';
    return { key: 'kettle', text: kettle ? 'Switch on the kettle. Warm drinks bring guests.' : `${card(w?.card).verb || 'Make the drinks'}. Drinks bring guests.` };
  }
  const mOn = !!m && (!!m.src || (m.p || 0) > 0 || m.state === 'lost');
  const mHatch = !!m && !m.src && (Number(g.load) || 0) + (Number(m.kw) || 0) > (Number(g.cap) || 24) + 1e-9;
  if (!mOn && !mHatch && v.t < 40 && (C.shown.has('kettle') || wOn)) {
    return { key: 'main', text: `Switch on the ${dishWord(m.card)}.` };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Static setup from hello: presets, mix chips, invite links.
let builtCards = '';
function setupFromHello(h) {
  S.hello = h;
  for (const c of h.cards || []) S.cards[c.id] = c;
  if (h.cards) callScene('setCards', h.cards);
  S.presets = h.presets || S.presets;
  const sig = (h.cards || []).map((c) => c.id).join(',');
  if (sig && sig !== builtCards) { builtCards = sig; buildChips(); buildDinners(); }
  const st = h.street || {};
  if (st.code) {
    if (S.streetCode && S.streetCode !== st.code) { S.seen.clear(); S.results = null; S.humans = null; }
    S.streetCode = st.code;
    const url = inviteUrl(st.code);
    el.kitchen.href = url;
    el.kitchenResults.href = url;
    if (S.windowForSecond) {
      try { S.windowForSecond.location.href = url; } catch { /* closed */ }
      S.windowForSecond = null;
    }
  }
  if (st.speed) markSpeed(st.speed);
  setClass(app, 'is-practice', !!st.practice);
  if (h.server) onStats({ ...h.server });
  renderQrs();
}
function iconSvg(id, cls = 'ico') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${iconId(id)}`);
  svg.append(use);
  return svg;
}
function buildDinners() {
  for (const b of el.dinners) {
    const p = S.presets?.[b.dataset.table];
    const box = b.querySelector('.dinner-icons');
    const ids = p?.cards || (box.dataset.cards || '').split(',').filter(Boolean);
    box.replaceChildren(...ids.map((id) => iconSvg(id)));
    // The names stay as the page writes them; hello only brings the card lists.
    setAttr(b, 'aria-label', `${b.querySelector('.dinner-name').textContent}: ${ids.map((id) => card(id).name).join(', ')}.`);
  }
}
buildDinners();
function buildChips() {
  for (const slot of ['welcome', 'main', 'side']) {
    const box = el.chips[slot];
    box.replaceChildren(...Object.values(S.cards).filter((c) => c.slot === slot).map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.id = c.id;
      b.setAttribute('aria-pressed', 'false');
      const name = document.createElement('span');
      name.className = 'chip-name';
      name.textContent = c.name;
      b.append(iconSvg(c.id), name);
      b.addEventListener('click', () => pickChip(c.id));
      return b;
    }));
  }
}

// ---------------------------------------------------------------------------------------------
// Network
const net = createNet({ onMessage, onStatus, canSleep: () => ['title', 'results'].includes(app.dataset.phase) });
S.myName = net.me.name;

function onStatus(status, info) {
  if (status === 'closed') {
    if (info?.code === 1012 && S.view) S.swap = { dinner: S.view.dinner, t: S.view.phase === 'results' ? 121 : S.view.t };
    if (S.joined) setClass(app, 'is-offline', true);
  }
  if (status === 'open') setClass(app, 'is-offline', false);
}

function onMessage(msg) {
  switch (msg?.type) {
    case 'hello': onHello(msg); break;
    case 'tick': onFrame(msg.view, msg.events || [], msg); break;
    case 'ack': onAck(msg); break;
    case 'stats': onStats(msg); break;
    case 'joined': if (msg.no !== S.view?.you) joinToast(msg.no, msg.name, msg.text); break;
    case 'results': if (msg.results) { S.results = msg.results; if (S.view) render(S.view); } break;
    case 'error': console.warn('server:', msg.reason); if (!S.joined) setText(el.titleStatus, msg.reason || ''); break;
    default: break;
  }
}

function onHello(h) {
  // A street reopened under the same code after a restart counts its event ids from 1 again.
  S.seen.clear();
  callScene('resetEvents');
  S.helloCount += 1;
  if (typeof h.name === 'string' && h.name.trim()) S.myName = h.name;
  if (S.swap && h.view) {
    const nv = h.view;
    const nt = nv.phase === 'results' ? 121 : nv.t;
    const fresh = nv.dinner < S.swap.dinner || (nv.dinner === S.swap.dinner && nt < S.swap.t);
    toast(fresh ? 'The server restarted. A fresh dinner starts.' : 'The server restarted. Your kitchen is back.');
  }
  S.swap = null;
  setupFromHello(h);
  if (h.results) S.results = h.results;
  if (h.view) onFrame(h.view, [], h);
  if (h.resumed && S.helloCount > 1) keptOnToast(h.view);
}

function onAck(a) {
  const p = a.id != null ? S.pending.get(a.id) : null;
  if (a.id != null) S.pending.delete(a.id);
  if (S.menuSent && a.id === S.menuSent.id) { onMenuAck(a); return; }
  if (a.speed) markSpeed(a.speed);
  if (!p) return;
  if (a.ok) return;
  if (p.i >= 0) { S.opt[p.i] = null; if (S.view) renderTile(p.i); }
  if (a.reason === 'risk' && p.i >= 0) {
    refuse(p.i);
    // Gas to ON was refused after the gas step went out: put the dish back on the gas.
    if (p.back === 'gas') sendAct({ verb: 'gas', card: p.card, guard: true }, p.i);
    return;
  }
  if (p.pre) return; // the first of two steps; the second carries the answer
  if (p.i >= 0 && a.reason) tileNote(p.i, busyNote(a.reason, p));
  else if (a.reason) toast(a.reason);
}
// "Hotplate busy." becomes "Rice has it." when another plate holds that source.
function busyNote(reason, p) {
  if (/empty/i.test(reason)) return 'Empty.';
  const m = /^(Oven|Hotplate|Kettle|Gas ring) busy\.?$/i.exec(reason);
  if (!m) return reason;
  const want = { oven: 'oven', hotplate: 'plate', kettle: 'kettle', 'gas ring': 'gas' }[m[1].toLowerCase()];
  const other = S.view?.me?.tiles?.find((t) => t.card !== p.card && normSrc(t.src) === want);
  return other ? `${card(other.card).name} has it.` : reason;
}

function onStats(st) {
  S.stats = { ...S.stats, ...st };
  S.statsAt = performance.now();
  callScene('setStats', S.stats);
  if (app.dataset.phase === 'results') renderServerLine();
}
fetch('/api/stats', { headers: { accept: 'application/json' } })
  .then((r) => (r.ok && /json/.test(r.headers.get('content-type') || '') ? r.json() : null))
  .then((j) => { if (j && typeof j === 'object') onStats(j); })
  .catch(() => {});

// The live title: the busiest public street, polled every 2 s while the title shows.
let peekMiss = 0;
let peekTimer = 0;
async function pollPeek() {
  clearTimeout(peekTimer);
  if (S.joined || document.hidden) { peekTimer = setTimeout(pollPeek, 2000); return; }
  try {
    let j = null;
    if (typeof Net.peek === 'function') j = await Net.peek();
    else {
      const r = await fetch('/api/peek', { headers: { accept: 'application/json' }, cache: 'no-store' });
      j = r.ok && /json/.test(r.headers.get('content-type') || '') ? await r.json() : null;
    }
    if (j && typeof j === 'object') {
      peekMiss = 0;
      S.peek = j;
      if (!S.joined) { callScene('peek', j); renderTitle(); }
    } else peekMiss++;
  } catch { peekMiss++; }
  peekTimer = setTimeout(pollPeek, peekMiss > 3 ? 10000 : 2000);
}

// ---------------------------------------------------------------------------------------------
// One frame from the server: a view plus new events.
const dinnerId = (v) => `${v.code}:${v.dinner}:${S.epoch}`;
function onFrame(v, events, msg) {
  if (!v) return;
  const prev = S.view;
  const now = performance.now();
  // A fresh dinner on the same street (Cook again alone, a public restart) keeps its dinner
  // number, so the client counts its own dinners: results, coach and log never carry over.
  if (prev && prev.code === v.code && v.phase === 'evening' && (prev.phase === 'results' || (prev.phase === 'evening' && v.t < prev.t))) {
    S.epoch += 1;
    S.results = null;
  }
  if (msg?.results) S.results = msg.results;
  if (v.results) S.results = v.results;

  const key = dinnerId(v);
  if (key !== S.dinnerKey) {
    S.dinnerKey = key;
    S.log = newLog();
    S.breaker = null;
    S.eta = {};
    S.passedKey = '';
    S.coach = { key, shown: new Set(), cur: null, since: 0, until: 0 };
    S.opt = [null, null, null, null];
    S.mood = {};
    S.joinT = v.phase === 'evening' ? v.t : -1;
    for (let i = 0; i < 4; i++) clearNote(i);
    if (v.phase !== 'menu') S.again = false;
  }
  if (v.phase === 'evening' && (!prev || prev.t !== v.t || prev.phase !== 'evening')) {
    if (prev && prev.phase === 'evening' && v.t > prev.t) S.tickGap = clamp(now - S.lastTickAt, 150, 1600);
    S.lastTickAt = now;
  }
  S.view = v;
  if (v.phase === 'evening') { S.lastEvening = v; S.again = false; S.mix.pending = null; S.wantTable = null; }
  if (!S.joined) {
    S.joined = true;
    S.joining = false;
    setClass(app, 'is-joining', false);
    callScene('hideTitle');
  }
  const fresh = [];
  for (const e of events) {
    if (e == null) continue;
    if (e.id == null) { fresh.push(e); continue; }
    if (S.seen.has(e.id)) continue;
    S.seen.add(e.id);
    fresh.push(e);
  }
  if (S.seen.size > 3000) S.seen = new Set([...S.seen].slice(-1500));

  // "Over to you." speaks only to the cook who took a house. Every other kitchen has the join toast
  // and the name over the roof already.
  const bub = v.bubble;
  if (bub?.text === 'Over to you.' && bub.no != null && bub.no !== v.you) v.bubble = null;
  answerMenu(v);
  watchHumans(v);
  render(v);
  for (const e of fresh) onEvent(e, v, prev);
  callScene('update', v, fresh, now);
  lateTicks(v, prev);
  bookkeeping(v, prev);
}

// The title picked the dinner, or Cook again was pressed: answer the menu at once.
function answerMenu(v) {
  if (v.phase !== 'menu' || !v.me) return;
  const key = `${v.code}:${v.dinner}`;
  if (S.menuDone === key) return;
  const fromTitle = !!S.wantTable && v.dinner === 1;
  if (!fromTitle && !S.again && !S.mix.pending && !S.wantTable) return;
  S.menuDone = key;
  if (S.mix.pending && v.me.mix) {
    const cards = S.mix.pending;
    const id = ++S.actId;
    S.menuSent = { id, cards };
    net.send({ type: 'menu', id, cards });
    setTimeout(() => { if (S.menuSent?.id === id && S.view?.me && sameSet(S.view.me.menu || [], cards)) onMenuAck({ ok: true }); }, 1500);
    return;
  }
  if (S.wantTable && (fromTitle || !sameSet(v.me.menu || [], S.presets?.[S.wantTable]?.cards || []))) net.send({ type: 'preset', table: S.wantTable });
  net.send({ type: 'ready' });
  S.wantTable = null;
}
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// Another human cook arrives on the street: one toast, from the server's joined message or,
// failing that, from a house turning human in the view.
const joinToasted = new Map(); // `${no}:${name}` -> ms
function joinToast(no, name, text) {
  const key = `${no}:${name}`;
  const now = performance.now();
  if (now - (joinToasted.get(key) || -1e9) < 60000) return;
  joinToasted.set(key, now);
  // The server holds every kitchen on the street: say how many there are now.
  const v = S.view;
  const nos = new Set((v?.houses || []).filter((h) => h.human).map((h) => h.no));
  if (v?.me) nos.add(v.you);
  nos.add(no);
  toast(name ? `${name} joined. ${plural(nos.size, 'kitchen', 'kitchens')} on this street.` : (text || `A cook joined No. ${no}.`));
}
function watchHumans(v) {
  const now = new Map(v.houses.filter((h) => h.human && h.no !== v.you).map((h) => [h.no, h.name]));
  if (S.humans) for (const [no, name] of now) if (!S.humans.has(no)) joinToast(no, name);
  S.humans = now;
}

function bookkeeping(v, prev) {
  if (!v.me) return;
  if (v.phase === 'evening' && Array.isArray(v.me.menu) && v.me.menu.length === 4 && (!prev || prev.phase !== 'evening')) store.set('lastMenu', v.me.menu);
  if (v.phase === 'results' && !v.practice) {
    const key = dinnerId(v);
    if (store.get('counted') !== key) {
      store.set('counted', key);
      store.set('dinners', (Number(store.get('dinners', 0)) || 0) + 1);
    }
  }
}
function lateTicks(v, prev) {
  if (v.phase !== 'evening' || !prev || prev.t === v.t) return;
  if (v.t >= 117 && v.t < 120) sfx('tick');
}

// ---------------------------------------------------------------------------------------------
// Events
function onEvent(e, v) {
  const you = v.you;
  switch (e.type) {
    case 'trip': {
      S.log.trips.push(e);
      if (S.away) S.away.trips += 1;
      const mine = e.no === you;
      const who = mine ? 'you' : (e.who || houseName(e.no, v));
      const main = mine ? 'Your breaker tripped.' : `${who} tripped the street.`;
      const sub = e.lost ? lostLine(mine, e.lost) : `Dark until ${clockOf(Math.min(e.until ?? (v.t + (v.grid?.darkLeft || 5)), 120))}.`;
      caption(main, sub, 'trip', sceneReal);
      if (!sceneReal) tripFlash();
      sfx('trip');
      const kitchens = v.houses.filter((h) => h.human).length;
      if (kitchens > 1) toastAfterCaption(`Seen live in ${kitchens} kitchens.`);
      break;
    }
    case 'lost': {
      const mine = e.no === you;
      S.log.lost.push(e);
      captionSub(lostLine(mine, e.card));
      sfx('lost');
      if (mine) {
        const i = v.me?.tiles?.findIndex((t) => t.card === e.card) ?? -1;
        if (i >= 0) pulseTile(i, 'crack', 900);
      }
      break;
    }
    case 'breaker':
      if (e.no === you) {
        const cards = Array.isArray(e.cards) ? e.cards : (S.lastEvening?.me?.tiles || []).filter((t) => ELECTRIC.has(normSrc(t.src))).map((t) => t.card);
        S.breaker = { cards: new Set(cards) };
        if (v.me) v.me.tiles.forEach((_, i) => renderTile(i));
      }
      break;
    case 'restore':
      sfx('restore');
      if (S.breaker) { S.breaker = null; if (v.me) v.me.tiles.forEach((_, i) => renderTile(i)); }
      break;
    case 'seat':
      if (e.no === you) {
        S.log.seatedEver = true;
        if (S.away) S.away.seated.add(e.g);
        sfx('arrive', { g: e.g });
        const g = v.groups?.find((x) => x.id === e.g);
        if (g?.why && /moved on to your house/.test(g.why)) showWhy(g.why);
      }
      break;
    case 'leave':
      if (e.no === you) {
        sfx('leave');
        if (S.away) S.away.left.add(e.g);
        // The engine's own why names the reason: "The Kims moved on to the Bandas'. Your tea ran out."
        // A group lured away the minute it went thirsty or hungry here: name your own loss, which
        // is the part you can fix, in place of the rival's lure.
        const g = v.groups?.find((x) => x.id === e.g);
        const mood = g ? S.mood[g.id] : null;
        const went = g?.why?.match(/^.+? moved on to [^.]+\./)?.[0];
        if (e.why === 'poach' && went && mood && mood.t === v.t && lossText(mood.k, v)) showWhy(`${went} ${lossText(mood.k, v)}`);
        else if (e.to != null && g?.why) showWhy(g.why);
        else showWhy(leftLine(g, e.to != null ? `${g?.name || 'A group'} moved on to ${houseName(e.to, v)}.` : `${g?.name || 'A group'} left your table.`, v));
      }
      break;
    case 'home':
      if (e.no === you) {
        if (S.away) S.away.left.add(e.g);
        const g = v.groups?.find((x) => x.id === e.g);
        showWhy(leftLine(g, `${g?.name || 'A group'} went home.`, v));
      }
      break;
    case 'round':
      if (e.no === you && !e.served) S.mood[e.g] = { k: 'round', t: v.t };
      break;
    case 'hunger':
      if (e.no === you) for (const g of v.groups || []) if (g.h === you && ['seated', 'restless', 'leaving'].includes(g.state)) S.mood[g.id] = { k: 'hunger', t: v.t };
      break;
    case 'ready':
      if (e.no === you) {
        const i = v.me?.tiles?.findIndex((t) => t.card === e.card) ?? -1;
        if (e.batch !== undefined && card(e.card).sources?.[0]?.src === 'kettle') sfx('kettleDone');
        if (i >= 0) pulseTile(i, 'done', 900);
        // A dish done early on the heat dries before seven. Say once, on the plate, that off keeps it.
        const t = i >= 0 ? v.me.tiles[i] : null;
        const hold = Number(card(e.card).hold) || 0;
        if (t && t.slot !== 'welcome' && !e.rewarmed && ELECTRIC.has(normSrc(t.src)) && hold && v.t + hold < 116) tileNote(i, `Off keeps it hot for ${hold} min.`, Infinity);
      }
      break;
    case 'gasOut':
      if (e.no === you) {
        const i = v.me?.tiles?.findIndex((t) => t.card === e.card) ?? -1;
        if (i >= 0) tileNote(i, 'The gas ran out.');
      }
      break;
    case 'bell': sfx('bell', { soft: e.at !== '19:00' }); break;
    case 'coldStove': if (e.no === you) {
      const tiles = v.me?.tiles || [];
      const lit = S.log.lit || tiles.some((t) => t.src || (t.p || 0) > 0 || (t.stock || 0) > 0);
      const main = tiles.find((t) => t.slot === 'main');
      const guests = v.houses.find((h) => h.no === you)?.guests ?? 0;
      caption(lit && main ? `The ${dishWord(main.card)} is not on.` : 'Nothing on the stove.', guests ? 'No new guests will come.' : 'No guest will choose your house tonight.', 'cold');
    } break;
    case 'dinner': S.log.line = e.line || ''; break;
    default: break;
  }
}
// A group that left your table with no why of its own: say what it last lacked.
function leftLine(g, head, v) {
  const loss = lossText(g ? S.mood[g.id]?.k : '', v);
  return loss ? `${head} ${loss}` : head;
}
function lossText(k, v) {
  const w = v.me?.tiles?.find((t) => t.slot === 'welcome');
  if (k === 'round' && w) return `Your ${dishWord(w.card)} ran out.`;
  if (k === 'hunger') return 'Nothing was cooking.';
  return '';
}
function lostLine(mine, cardId) {
  if (!cardId) return '';
  return mine ? `You lost the ${dishWord(cardId)}.` : `They lost the ${dishWord(cardId)}.`;
}

let captionTimer = 0;
function caption(main, sub, kind, quiet = false, ms = 2800) {
  setClass(el.caption, 'quiet', quiet); // the scene draws this one; keep it for screen readers
  setText(el.captionMain, main);
  setText(el.captionSub, sub || '');
  setData(el.caption, 'kind', kind);
  setClass(el.caption, 'on', true);
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => setClass(el.caption, 'on', false), ms);
}
function captionSub(sub) { if (sub) setText(el.captionSub, sub); }

// A toast never covers the trip caption: it waits until the caption has gone.
let toastLater = 0;
function toastAfterCaption(text, ms = 4000) {
  clearTimeout(toastLater);
  toastLater = setTimeout(() => toast(text, ms), sceneReal ? 4300 : 3000);
}
let toastTimer = 0;
function toast(text, ms = 4000) {
  setText(el.toast, text);
  setClass(el.toast, 'on', true);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setClass(el.toast, 'on', false), ms);
}

// Back from another tab mid-evening: the socket stayed open and the street kept cooking.
// While the tab is hidden the events still arrive: count what happened, and say it once on return.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = performance.now(); S.away = { trips: 0, seated: new Set(), left: new Set(), passed: new Set() }; return; }
  const v = S.view;
  const away = hiddenAt ? performance.now() - hiddenAt : 0;
  const seen = S.away;
  hiddenAt = 0;
  S.away = null;
  if (away < 3000) return;
  keptOnToast(v, seen);
});
function keptOnToast(v, seen = null) {
  if (!v || v.phase !== 'evening' || !v.me) return;
  const on = v.me.tiles.find((t) => t.src && t.src !== 'none');
  const kept = on ? `The server kept your ${APPLIANCE[normSrc(on.src)] || 'oven'} on.` : 'The server kept the street cooking.';
  // One group counts once a kind: a group that left your table also wrote a pass, which is not news.
  const seated = seen?.seated?.size || 0, left = seen?.left?.size || 0;
  const passed = seen?.passed ? [...seen.passed].filter((g) => !seen.left.has(g)).length : 0;
  const parts = [];
  if (seen?.trips) parts.push(`${plural(seen.trips, 'trip', 'trips')}.`);
  // One sentence for the guests: "2 groups came by, 1 left, 1 passed."
  const gs = [['came by', seated], ['left', left], ['passed', passed]].filter(([, n]) => n);
  if (gs.length) parts.push(`${gs.map(([verb, n], k) => (k ? `${n} ${verb}` : `${plural(n, 'group', 'groups')} ${verb}`)).join(', ')}.`);
  clearTimeout(toastLater); // a "Seen live" line queued before or during the hidden minutes waits no longer
  if (!parts.length) { toast(kept, 4500); return; }
  toast(`While you were out: ${parts.join(' ')} ${kept}`, 6000);
}
function tripFlash() {
  if (reduced) return;
  el.flash.classList.remove('on');
  el.street.classList.remove('shake');
  void el.flash.offsetWidth;
  el.flash.classList.add('on');
  el.street.classList.add('shake');
  setTimeout(() => { el.flash.classList.remove('on'); el.street.classList.remove('shake'); }, 420);
}
function pulseTile(i, kind, ms = 900) {
  const t = tileParts[i].root;
  t.classList.remove(`pulse-${kind}`);
  void t.offsetWidth;
  t.classList.add(`pulse-${kind}`);
  setTimeout(() => t.classList.remove(`pulse-${kind}`), ms);
}

// ---------------------------------------------------------------------------------------------
// Render
function screenOf(v) {
  if (!S.joined || !v) return 'title';
  if (v.phase === 'evening') return 'evening';
  if (v.phase === 'results') return 'results';
  // The menu: keep the last results up while the next dinner is set, else the title.
  return S.results && S.results.dinner === v.dinner - 1 ? 'results' : 'title';
}
function render(v) {
  const screen = screenOf(v);
  setData(app, 'phase', screen);
  setData(app, 'band', v.phase === 'evening' ? (v.grid?.band || 'calm') : 'calm');
  setData(app, 'dark', v.phase === 'evening' ? (v.grid?.dark || '') : '');
  setClass(app, 'is-practice', !!v.practice);
  setClass(app, 'is-spectator', !v.me);
  setText(el.streetName, v.street);
  setHidden(el.practice, !v.practice);
  setText(el.clock, v.phase === 'evening' ? v.clock : v.phase === 'results' ? '19:00' : '17:00');
  setAttr(el.clock, 'aria-label', `Game clock ${v.phase === 'evening' ? v.clock : ''}. Dinner at 19:00.`);
  setClass(el.clock, 'late', v.phase === 'evening' && v.t >= 110);
  if (v.phase !== 'evening') { setClass(el.coach, 'on', false); setClass(app, 'coaching', false); }
  if (screen === 'title') renderTitle();
  if (v.phase === 'evening') renderHouse(v);
  if (screen === 'results') renderResults(v);
}

// Title ------------------------------------------------------------------------------------------
function renderTitle() {
  const v = S.view;
  let status = '';
  if (S.joined && v?.phase === 'menu') {
    const humans = v.houses.filter((h) => h.human && h.no !== v.you);
    if (!v.me) status = 'This street is full. You are watching.';
    else if (v.me.ready && humans.length) status = `Waiting for ${andList(humans.map((h) => h.name))}. ${v.left} s.`;
    else if (v.me.ready || S.menuDone === `${v.code}:${v.dinner}`) status = 'Setting the table.';
    else status = `Pick a dinner. ${v.left} s.`;
  } else if (S.joining) status = net.status === 'open' ? 'Setting the table.' : 'Waking the server.';
  else {
    // The day's ledger, kept in Netlify Blobs: proof the server remembers between visits.
    const day = S.stats?.day;
    const parts = [];
    if (S.peek?.kitchens > 0) parts.push(`${plural(S.peek.kitchens, 'kitchen', 'kitchens')} cooking now.`);
    if (day?.dinners > 0) parts.push(`Today: ${plural(day.dinners, 'dinner', 'dinners')}, ${plural(day.trips || 0, 'trip', 'trips')}.`);
    status = parts.join(' ');
  }
  setText(el.titleStatus, status);
  renderTake();
  renderQrs();
}
// An invite to a street with a cook mid-dinner: the newcomer takes a bot house as it stands, menu
// and all. The title shows that house and its four dishes, and one button.
function inviteTake() {
  const p = S.peek;
  if (S.joined || !net.params.street || net.params.practice || !p?.take) return null;
  return p.code === net.params.street ? p.take : null;
}
let takeSig = '';
function renderTake() {
  const take = inviteTake();
  const sig = take ? `${take.no}:${(take.cards || []).join(',')}` : '';
  if (sig === takeSig) return;
  takeSig = sig;
  const [first, ...rest] = el.dinners;
  const nameEl = first.querySelector('.dinner-name');
  first.dataset.name ??= nameEl.textContent;
  rest.forEach((b) => setHidden(b, !!take));
  if (take) {
    setText(nameEl, `Take No. ${take.no}`);
    first.querySelector('.dinner-icons').replaceChildren(...(take.cards || []).map((id) => iconSvg(id)));
    setAttr(first, 'aria-label', `Take No. ${take.no}: ${(take.cards || []).map((id) => card(id).name).join(', ')}.`);
    setText(el.titlePremise, `A neighbour asked you over. Take No. ${take.no}.`);
  } else {
    setText(nameEl, first.dataset.name);
    buildDinners();
    setText(el.titlePremise, net.params.street && !net.params.practice ? 'A neighbour asked you over. Pick a dinner and take the next house.' : 'Six houses. One transformer. Dinner at seven.');
  }
}
function renderQrs() {
  const title = app.dataset.phase === 'title';
  const code = S.peek?.code || (S.view && !S.view.practice ? S.view.code : null);
  qrInto(el.qrTitle, title && !net.params.practice && code ? inviteUrl(code) : null);
  const resCode = S.view && !S.view.practice ? S.view.code : null;
  qrInto(el.qrResults, app.dataset.phase === 'results' && resCode ? inviteUrl(resCode) : null);
}
function qrInto(fig, url) {
  if (!fig) return;
  if (!url || !qrSvg) { setHidden(fig, true); return; }
  if (fig._url !== url) {
    try {
      fig.querySelector('.qr-code').innerHTML = qrSvg(url, 112);
      fig._url = url;
    } catch (e) { console.warn('qr', e); setHidden(fig, true); return; }
  }
  setHidden(fig, false);
}

function start(table) {
  if (S.joined || S.joining) return;
  S.joining = true;
  S.wantTable = table || 'zw';
  unlockAudio();
  setClass(app, 'is-joining', true);
  const take = inviteTake();
  renderTitle();
  net.join(take ? { table: S.wantTable, lastNo: take.no } : { table: S.wantTable });
}
for (const b of el.dinners) {
  b.addEventListener('click', () => {
    const table = b.dataset.table;
    const v = S.view;
    if (S.joined && v?.phase === 'menu' && v.me) {
      // Joined in a menu (an invite, or a new street): the button picks the table.
      S.wantTable = table;
      S.menuDone = '';
      answerMenu(v);
      renderTitle();
      return;
    }
    start(table);
  });
}
el.kitchen.addEventListener('click', (e) => {
  if (S.streetCode) return; // the link already points at this street
  e.preventDefault();
});
if (net.params.street && !net.params.practice) setText(el.titlePremise, 'A neighbour asked you over. Pick a dinner and take the next house.');

// Practice controls
function markSpeed(speed) { for (const x of el.practice.querySelectorAll('.pr-btn')) setClass(x, 'on', x.dataset.cmd === speed); }
el.practice.addEventListener('click', (e) => {
  const b = e.target.closest('.pr-btn');
  if (!b) return;
  const cmd = b.dataset.cmd;
  net.send({ type: 'practice', cmd });
  if (cmd !== 'step') for (const x of el.practice.querySelectorAll('.pr-btn')) setClass(x, 'on', x === b);
});

// Your kitchen ---------------------------------------------------------------------------------
function renderHouse(v) {
  const me = v.me;
  setHidden(el.watching, !!me);
  renderDial(v);
  renderTableLine(v);
  for (let i = 0; i < 4; i++) {
    if (me && me.tiles[i]) renderTile(i);
    else setHidden(tileParts[i].root, true);
  }
  renderCoach(v);
}

// The dial: stacked wedges, the needle, the kW on the face.
let dialMax = 30;
let needleTarget = 0;
let ghostKw = null;
const dUnits = (kw) => clamp(kw / dialMax, 0, 1) * 1000;
function segment(path, a, b, gap = 0) {
  const len = Math.max(0, dUnits(b) - dUnits(a) - gap);
  path.style.strokeDasharray = `${len.toFixed(1)} 2000`;
  path.style.strokeDashoffset = `${(-dUnits(a)).toFixed(1)}`;
}
function renderDial(v) {
  const g = v.grid || {};
  const cap = Number(g.cap) || 24;
  if (cap * 1.25 !== dialMax || !el.dial._cap) {
    dialMax = cap * 1.25;
    el.dial._cap = cap;
    segment(el.dRed, cap, dialMax);
    el.dCap.setAttribute('transform', `rotate(${((cap / dialMax) * 180 - 90).toFixed(2)} 150 160)`);
    setAttr(el.dial, 'aria-valuemax', cap);
  }
  const lit = g.lit !== false && !g.dark;
  const load = lit ? Number(g.load) || 0 : 0;
  needleTarget = clamp(load / dialMax, 0, 1);
  const hasKw = (v.houses || []).some((h) => typeof h.kw === 'number');
  const order = [...v.houses.filter((h) => h.no !== v.you), ...v.houses.filter((h) => h.no === v.you)];
  const sum = hasKw && lit ? order.reduce((a, h) => a + (Number(h.kw) || 0), 0) : 0;
  const base = Math.max(0, load - sum);
  segment(el.wBase, 0, base, base > 0.2 ? 4 : 0);
  let a = base;
  order.forEach((h, k) => {
    const w = el.wedges[k];
    const kw = hasKw && lit ? Math.max(0, Number(h.kw) || 0) : 0;
    segment(w, a, a + kw, kw > 0.2 ? 4 : 0);
    setClass(w, 'me', h.no === v.you);
    setData(w, 'no', h.no);
    if (h.no !== v.you) setVar(w, '--tone', ROOF_TONE[h.no] || '#8a8399');
    a += kw;
  });
  setText(el.dialLoad, load.toFixed(1));
  setText(el.dialCap, String(cap));
  const guests = v.houses.find((h) => h.no === v.you)?.guests ?? 0;
  setText(el.dialSeats, v.me ? `${guests} of 8` : '');
  // The gas bottle: one reserve for every gas ring in the kitchen, in warning colour when low.
  const gasMenu = !!v.me?.tiles?.some((t) => (t.srcs || []).includes('gas'));
  setHidden(el.gasLeft, !gasMenu);
  if (gasMenu) {
    const m = Number(v.me.gas) || 0;
    setText(el.gasLeftT, m <= 0 ? 'Gas empty' : `Gas left ${gasLeft(m)} min`);
    setClass(el.gasLeft, 'low', m <= 10);
  }
  setAttr(el.dial, 'aria-valuenow', load.toFixed(1));
  const gasTxt = gasMenu ? ` ${(Number(v.me.gas) || 0) <= 0 ? 'Gas empty' : `Gas left ${gasLeft(v.me.gas)} min`}.` : '';
  setAttr(el.dial, 'aria-valuetext', `${g.dark ? `Dark until ${clockOf(Math.min(v.t + (g.darkLeft || 0), 120))}.` : `${load.toFixed(1)} of ${cap} kW.`}${gasTxt}`);
  renderGhost(v);
}
function renderGhost(v = S.view) {
  if (!v || v.phase !== 'evening') return;
  const g = v.grid || {};
  const show = ghostKw != null && g.lit !== false && !g.dark;
  setClass(el.dial, 'ghosting', show);
  if (show) {
    const load = Number(g.load) || 0;
    segment(el.wGhost, load, load + ghostKw);
    setClass(el.dial, 'ghost-over', load + ghostKw > (g.cap || 24) + 1e-9);
  }
}
function setGhost(kw) {
  if (ghostKw === kw) return;
  ghostKw = kw;
  renderGhost();
  callScene('preview', kw);
}

// The table line: 8 seats and one sentence. A reason a group moved takes it for 4 s.
let whyUntil = 0;
let whyTimer = 0;
function renderTableLine(v) {
  const guests = v.houses.find((h) => h.no === v.you)?.guests ?? 0;
  if (el.seats.childElementCount !== 8) el.seats.replaceChildren(...Array.from({ length: 8 }, () => document.createElement('i')));
  // One dot a guest, amber while its group is restless, red while it is leaving.
  const moods = [];
  for (const g of (v.groups || []).filter((x) => x.h === v.you && ['seated', 'restless', 'leaving'].includes(x.state)).sort((a, b) => a.id - b.id)) for (let k = 0; k < g.size; k++) moods.push(g.state);
  [...el.seats.children].forEach((d, k) => {
    setClass(d, 'on', k < guests);
    setClass(d, 'rest', k < guests && moods[k] === 'restless');
    setClass(d, 'leave', k < guests && moods[k] === 'leaving');
  });
  const p = v.me?.passed;
  // A pass from before you took this house was the last cook's.
  if (p?.text && p.t > S.joinT) {
    const key = `${p.g}:${p.t}`;
    if (key !== S.passedKey) { S.passedKey = key; if (S.away) S.away.passed.add(p.g); showWhy(p.text); return; }
  }
  if (performance.now() < whyUntil) return;
  setText(el.tableText, tableLine(v));
  setClass(el.tableText, 'why', false);
}
function showWhy(text, ms = 4000) {
  if (!text) return;
  setText(el.tableText, text);
  setClass(el.tableText, 'why', true);
  whyUntil = performance.now() + ms;
  clearTimeout(whyTimer);
  whyTimer = setTimeout(() => { whyUntil = 0; if (S.view?.phase === 'evening') renderTableLine(S.view); }, ms);
}

// The coach: three lines in a cook's first dinner, then silence.
function renderCoach(v) {
  const C = S.coach;
  C.now = performance.now();
  const line = coachLine(v, C);
  if (line && !C.shown.has(line.key) && C.shown.size >= 3) { hideCoach(); return; }
  if (!line) { hideCoach(); return; }
  if (C.cur !== line.key) {
    C.cur = line.key;
    C.shown.add(line.key);
    C.until = line.ms ? C.now + line.ms : 0;
    setText(el.coach, line.text);
  }
  setClass(el.coach, 'on', true);
  setClass(app, 'coaching', true); // the coach pill takes the table line's place
  cueTiles(v, line.key);
}
function hideCoach() {
  const C = S.coach;
  if (C.cur === 'gas' && C.until > performance.now()) return;
  C.cur = null;
  setClass(el.coach, 'on', false);
  setClass(app, 'coaching', false);
  cueTiles(S.view, null);
}
// The coach points with the switches: the kettle or main track pulses, or every GAS stop glows.
function cueTiles(v, key) {
  const slot = key === 'kettle' ? 'welcome' : key === 'main' ? 'main' : null;
  tileParts.forEach((tp, i) => setClass(tp.root, 'cue', !!slot && v?.me?.tiles?.[i]?.slot === slot));
  setClass(app, 'cue-gas', key === 'gas');
}
setInterval(() => { if (S.view?.phase === 'evening') renderCoach(S.view); }, 500);

// Tiles ----------------------------------------------------------------------------------------
function lookFor(i) {
  const v = S.view;
  const t = v?.me?.tiles?.[i];
  if (!t) return null;
  const now = performance.now();
  const o = S.opt[i];
  if (o && now > o.until) S.opt[i] = null;
  const opt = S.opt[i] ? S.opt[i].src : undefined;
  const breaker = !!S.breaker?.cards?.has(t.card) && !!v.grid?.dark;
  return steady(i, t, v, tileLook(t, v, { opt, gas: v.me.gas, breaker, eta: S.eta }), now);
}
// The load wobbles by a kW as neighbours switch. A stop that would trip stays hatched for 2 s
// unless the line has half a kW of room, so the target never flips under a finger. The At risk
// tag keeps the same 2 s.
const HATCH_HOLD_MS = 2000;
const hatchSeen = [{}, {}, {}, {}];
let anyHatchAt = -1e9;
function steady(i, t, v, L, now) {
  const g = v.grid || {};
  if (L.anyHatch) anyHatchAt = now;
  const seen = hatchSeen[i];
  const lit = !g.dark && g.lit !== false;
  const load = Number(g.load) || 0;
  const cap = Number(g.cap) || 24;
  L.stops.forEach((s, k) => {
    if (!s.kw) return;
    if (s.hatch) { seen[s.src] = now; return; }
    if (lit && k !== L.pos && L.lamp === 'off' && !s.disabled && now - (seen[s.src] ?? -1e9) < HATCH_HOLD_MS && load + s.kw > cap - 0.5) s.hatch = true;
  });
  if (!L.tag && t.stake && lit && (g.band === 'tight' || g.band === 'over') && now - anyHatchAt < HATCH_HOLD_MS && L.look !== 'lost') L.tag = true;
  return L;
}
function renderTile(i) {
  const v = S.view;
  const t = v?.me?.tiles?.[i];
  const tp = tileParts[i];
  if (!t) { setHidden(tp.root, true); return; }
  const c = card(t.card);
  setHidden(tp.root, false);
  if (tp.card !== t.card) {
    tp.card = t.card;
    setUse(tp.ico, iconId(t.card));
    setText(tp.name, c.name);
    tp.cap = -1;
  }
  const L = lookFor(i);
  tp.look = L;
  setData(tp.root, 'look', L.look);
  setData(tp.root, 'lamp', L.lamp);
  setData(tp.root, 'ring', L.ring);
  setData(tp.root, 'slot', t.slot);
  setData(tp.root, 'thumb', L.thumb);
  setClass(tp.root, 'stake', L.tag);
  setClass(tp.root, 'notrack', !L.track);
  setVar(tp.root, '--p', L.p.toFixed(2));
  if (tp.line.textContent !== (L.line ?? '')) {
    setText(tp.line, L.line);
    if (tp.root.classList.contains('noted')) placeNote(tp); // a held note moves when the line grows
  }
  // Stops: rebuilt only when their set changes.
  const sig = L.stops.map((s) => s.src ?? 'off').join('|');
  if (tp.stopSig !== sig) {
    tp.stopSig = sig;
    tp.track.querySelectorAll('.stop').forEach((s) => s.remove());
    tp.stops = L.stops.map((s, k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'stop';
      b.dataset.k = String(k);
      b.innerHTML = '<span class="fill" aria-hidden="true"></span><span class="stop-label"></span><span class="stop-sub"></span>';
      bindStop(b, i, k);
      tp.track.append(b);
      return b;
    });
  }
  setVar(tp.track, '--n', L.stops.length);
  setVar(tp.track, '--pos', L.pos);
  setData(tp.track, 'thumb', L.thumb);
  setHidden(tp.track, !L.track);
  L.stops.forEach((s, k) => {
    const b = tp.stops[k];
    if (!b) return;
    setText(b.children[1], s.label);
    setText(b.children[2], s.sub || '');
    setClass(b, 'at', k === L.pos);
    setData(b, 'src', s.src ?? 'off');
    setClass(b, 'hatch', !!s.hatch);
    setClass(b, 'empty', !!s.empty);
    setClass(b, 'short', !!s.short);
    setAttr(b, 'aria-pressed', k === L.pos ? 'true' : 'false');
    setAttr(b, 'aria-disabled', s.disabled || s.empty ? 'true' : null);
    const name = s.src == null ? 'Off' : s.src === 'gas' ? `Gas ring ${s.sub === 'Empty' ? 'empty' : `${parseInt(s.sub, 10)} min`}. ${v.me.gas > 0 ? `${gasLeft(v.me.gas)} min of gas left` : 'No gas left'}` : s.src === 'none' ? (c.verb || 'Make') : `${APPLIANCE[s.src] ? APPLIANCE[s.src].charAt(0).toUpperCase() + APPLIANCE[s.src].slice(1) : 'On'} ${s.sub} kW`;
    setAttr(b, 'aria-label', `${c.name}: ${name}${s.hatch ? '. Would trip the street. Hold to risk it.' : ''}`);
  });
  // Stock dots on the welcome tile.
  if (t.slot === 'welcome') {
    const cap = t.cap || c.cap || 0;
    if (tp.cap !== cap) { tp.cap = cap; tp.dots.replaceChildren(...Array.from({ length: cap }, () => document.createElement('i'))); }
    [...tp.dots.children].forEach((d, k) => setClass(d, 'on', k < (t.stock || 0)));
    setHidden(tp.dots, false);
  } else setHidden(tp.dots, true);
  const tag = L.tag ? ' At risk.' : '';
  setAttr(tp.body, 'aria-label', `${c.name}. ${L.line}.${tag}${L.track ? ` Press ${i + 1} to switch.` : ''}`);
  const sk = S.sticky[i];
  if (sk && (sk.card !== t.card || hotState(sk.state) !== hotState(t.state))) clearNote(i);
  if (performance.now() >= S.notes[i] && !tp.root.classList.contains('noted')) setText(tp.note, '');
}

function sendAct(action, i, extra = {}) {
  const id = ++S.actId;
  S.pending.set(id, { ...action, ...extra, i });
  if (S.pending.size > 40) S.pending.delete(S.pending.keys().next().value);
  S.actLog.push({ id, ...action, at: Math.round(performance.now()) });
  if (S.actLog.length > 60) S.actLog.shift();
  if (!net.send({ type: 'act', id, ...action })) {
    S.pending.delete(id);
    if (i >= 0) tileNote(i, 'Reconnecting.');
  }
  return id;
}

// Move tile i's switch to `to` (null is OFF). mode 'risk' is the 0.7 s hold: no guard.
function choose(i, to, mode = 'tap') {
  const v = S.view;
  const t = v?.me?.tiles?.[i];
  if (!t || v.phase !== 'evening') return;
  const L = lookFor(i);
  if (!L?.track) { tileNote(i, L?.look === 'lost' ? 'This plate is gone.' : 'Keeps all night.'); return; }
  const stop = L.stops.find((s) => s.src === to);
  if (!stop) return;
  if (stop.empty) { tileNote(i, 'Empty.'); sfx('refuse'); return; }
  if (stop.disabled) { tileNote(i, L.line); return; }
  if (stop.hatch && mode !== 'risk') { refuse(i, to); return; }
  const from = L.stops[L.pos]?.src ?? null;
  const acts = actsFor(t, from, to);
  if (!acts.length) return;
  acts.forEach((a, k) => sendAct({ verb: a.verb, card: t.card, guard: mode !== 'risk' }, i, { pre: !!a.pre, back: k === 1 && from === 'gas' ? 'gas' : undefined }));
  if (to) { S.lastSrc[t.card] = to; S.log.lit = true; }
  S.opt[i] = { src: to, until: performance.now() + 1500 };
  sfx(to == null ? 'off' : to === 'gas' ? 'gasIgnite' : 'on');
  clearNote(i);
  renderTile(i);
  // The needle moves in the same frame: nudge the dial by the switch's kW until the server answers.
  if (S.view?.grid && !S.view.grid.dark) {
    const dkw = (to && to !== 'gas' && to !== 'none' ? (stop.kw || 0) : 0) - (from && ELECTRIC.has(from) ? kwOf(card(t.card), from, t.kw) : 0);
    needleTarget = clamp(((Number(S.view.grid.load) || 0) + dkw) / dialMax, 0, 1);
  }
}

// A tap on a hatched stop: the thumb springs back, and the note gives the numbers.
function refuse(i, to) {
  const tp = tileParts[i];
  sfx('refuse');
  tp.root.classList.remove('refuse');
  void tp.root.offsetWidth;
  tp.root.classList.add('refuse');
  setTimeout(() => tp.root.classList.remove('refuse'), 420);
  const text = refuseNote(tp.look, S.view?.grid, to);
  tileNote(i, text, 2600, 'risk');
  announce(`That would trip the street. ${text} Hold to risk it.`);
}
// "Needs 3.0 kW. 2.0 free." and, when this plate has a gas stop with gas enough to finish, "Gas is safe."
function refuseNote(L, g = {}, to) {
  const stops = L?.stops || [];
  const s = stops.find((x) => x.src === to && x.kw) || stops.find((x) => x.hatch) || stops.find((x) => x.kw);
  const free = Math.max(0, (Number(g?.cap) || 24) - (Number(g?.load) || 0));
  const gas = stops.some((x) => x.src === 'gas' && !x.empty && !x.short);
  const need = s?.kw || 0;
  // The hatch holds for 2 s while the line wobbles: then the room is there, but only just.
  const close = free >= need ? ' Too close to the line.' : '';
  return `Needs ${need.toFixed(1)} kW. ${free.toFixed(1)} free.${close}${gas ? ' Gas is safe.' : ''}`;
}

// Hold to risk: 0.7 s on a hatched stop, the tile body or its key, and the switch goes on.
const HOLD_MS = 700;
let hold = null;
let quietClickUntil = 0; // the click that follows a hold's pointerup is not a second tap
function holdStart(i, to, via, key = null) {
  if (hold) holdStop(false);
  const tp = tileParts[i];
  const L = tp.look;
  const k = L?.stops.findIndex((s) => s.src === to) ?? -1;
  const stopEl = tp.stops[k];
  hold = { i, to, via, key, stopEl, timer: setTimeout(holdCommit, HOLD_MS) };
  setClass(tp.root, 'holding', true);
  if (stopEl) setClass(stopEl, 'holding', true);
  sfx('riskFill');
}
function holdStop(refused = true) {
  if (!hold) return;
  const h = hold;
  hold = null;
  clearTimeout(h.timer);
  callAudio('stop', 'riskFill');
  setClass(tileParts[h.i].root, 'holding', false);
  if (h.stopEl) setClass(h.stopEl, 'holding', false);
  if (h.via === 'pointer') quietClickUntil = performance.now() + 500;
  if (refused) refuse(h.i, h.to);
}
function holdCommit() {
  const h = hold;
  if (!h) return;
  hold = null;
  setClass(tileParts[h.i].root, 'holding', false);
  if (h.stopEl) setClass(h.stopEl, 'holding', false);
  if (h.via === 'pointer') quietClickUntil = performance.now() + 2000;
  choose(h.i, h.to, 'risk');
}

// One press handler for stops and the tile body. A hatched target holds; anything else is a tap.
function bindPress(node, i, targetOf) {
  node.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const L = tileParts[i].look;
    const to = targetOf();
    const s = L?.stops.find((x) => x.src === to);
    if (to === undefined || !s?.hatch) return;
    e.preventDefault();
    try { node.setPointerCapture(e.pointerId); } catch { /* not supported */ }
    holdStart(i, to, 'pointer');
  });
  const end = () => {
    if (hold?.via === 'pointer' && hold.i === i) holdStop(true);
    else if (quietClickUntil > performance.now()) quietClickUntil = performance.now() + 400; // a committed hold: swallow its click
  };
  node.addEventListener('pointerup', end);
  node.addEventListener('pointercancel', end);
  node.addEventListener('lostpointercapture', end);
  node.addEventListener('click', (e) => {
    if (e.detail !== 0 && performance.now() < quietClickUntil) { quietClickUntil = 0; return; }
    const L = tileParts[i].look;
    const to = targetOf();
    if (to === undefined) { choose(i, null); return; }
    const s = L?.stops.find((x) => x.src === to);
    if (s?.hatch) { if (e.detail === 0) refuse(i, to); return; } // the pointer path already answered
    choose(i, to);
  });
  node.addEventListener('contextmenu', (e) => e.preventDefault());
}
function bindStop(b, i, k) {
  bindPress(b, i, () => {
    const L = tileParts[i].look;
    const s = L?.stops[k];
    return s ? s.src : undefined;
  });
  b.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    const s = tileParts[i].look?.stops[k];
    if (s?.kw && k !== tileParts[i].look.pos) setGhost(s.kw);
  });
  b.addEventListener('pointerleave', () => setGhost(null));
}
tileParts.forEach((tp, i) => {
  bindPress(tp.body, i, () => toggleTarget(tp.look || { track: false }, S.lastSrc[tp.card]));
});

const noteTimers = [0, 0, 0, 0];
const hotState = (st) => (st === 'risk' ? 'hot' : st);
// ms Infinity: the note stays until the player acts on the plate or the dish changes state.
function tileNote(i, text, ms = 1800, kind = '') {
  const tp = tileParts[i];
  setText(tp.note, text);
  setData(tp.note, 'kind', kind);
  setClass(tp.root, 'noted', true);
  placeNote(tp);
  S.notes[i] = performance.now() + ms;
  clearTimeout(noteTimers[i]);
  const t = S.view?.me?.tiles?.[i];
  S.sticky[i] = ms === Infinity && t ? { card: t.card, state: t.state } : null;
  if (ms !== Infinity) noteTimers[i] = setTimeout(() => clearNote(i), ms);
}
// The note sits just above the switch. Where the plate's own line reaches down that far, it moves
// above the line instead, so the line always reads.
function placeNote(tp) {
  tp.note.style.top = '';
  tp.note.style.bottom = '';
  const r = tp.root.getBoundingClientRect();
  const line = tp.line.getBoundingClientRect();
  const nh = tp.note.offsetHeight;
  if (!r.height || !line.height) return;
  const floor = tp.track.hidden ? r.bottom - 10 : tp.track.getBoundingClientRect().top - 2;
  if (floor - line.bottom >= nh + 6) return; // the CSS place, just above the switch, is clear
  const top = floor - line.bottom >= nh + 2 ? floor - nh - r.top : Math.max(4, line.top - r.top - nh - 4);
  tp.note.style.top = `${top.toFixed(0)}px`;
  tp.note.style.bottom = 'auto';
}
function clearNote(i) {
  const tp = tileParts[i];
  clearTimeout(noteTimers[i]);
  S.notes[i] = 0;
  if (S.sticky) S.sticky[i] = null;
  setClass(tp.root, 'noted', false);
  setText(tp.note, '');
}

// ---------------------------------------------------------------------------------------------
// Results: headline, your plate, six ranks, one server line.
function resultsFor(v) {
  const r = S.results;
  if (!r) return null;
  if (v.phase === 'results' && (r.dinner == null || r.dinner === v.dinner)) return r;
  if (v.phase === 'menu' && r.dinner === v.dinner - 1) return r;
  return null;
}
let resultsKey = '';
function renderResults(v) {
  const r = resultsFor(v);
  const menu = v.phase === 'menu';
  const left = Math.max(0, v.left || 0);
  let next = menu ? `Next dinner in ${left} s.` : `Next dinner in ${left + S.menuMax} s.`;
  if (menu && v.me?.ready) {
    const waiting = v.houses.filter((h) => h.human && h.no !== v.you && !h.ready);
    next = waiting.length ? `Waiting for ${andList(waiting.map((h) => h.name))}. ${left} s.` : 'Setting the table.';
  }
  setText(el.resNext, next);
  setText(el.again, S.again ? 'Setting the table.' : 'Cook again');
  el.again.disabled = !!S.again || !v.me;
  setHidden(el.kitchenResults, !!v.practice);
  const showMix = !!v.me && (Number(store.get('dinners', 0)) >= 1 || (r?.dinner || 0) >= 1);
  setHidden(el.mixOpen, !showMix || S.mix.open);
  setHidden(el.mix, !S.mix.open);
  setClass(app, 'mixing', S.mix.open);
  if (S.mix.open) renderMix();
  renderServerLine();
  renderQrs();
  const key = `${v.code}:${r?.dinner ?? 'x'}:${S.epoch}:${r ? 'full' : 'none'}`;
  if (resultsKey === key) return;
  if (!r && S.lastEvening?.dinner !== v.dinner) return;
  resultsKey = key;
  buildResults(v, r);
}

function buildResults(v, r) {
  const you = v.you;
  const ev = S.lastEvening;
  const mine = r?.houses?.find((h) => h.no === you) || null;
  let plate = mine?.plate;
  if (!plate && ev?.me?.tiles) plate = ev.me.tiles.filter((t) => t.slot !== 'welcome').map((t) => ({ card: t.card, state: t.state, lostAt: t.lostAt }));
  plate = plate || [];
  const lostMine = S.log.lost.filter((e) => e.no === you);
  setText(el.resHead, headline(v, r, mine, plate, lostMine));
  el.resPlate.replaceChildren(...plate.map((p) => {
    const li = document.createElement('li');
    const lost = p.state === 'lost' || lostMine.some((e) => e.card === p.card);
    li.dataset.state = lost ? 'lost' : p.state;
    const name = document.createElement('span');
    name.className = 'rp-name';
    name.textContent = card(p.card).name;
    const verdict = document.createElement('span');
    verdict.className = 'rp-verdict';
    const tileAt = (vv) => vv?.me?.tiles?.find((t) => t.card === p.card && t.state === 'lost')?.lostAt;
    const at = p.lostAt || tileAt(v) || lostMine.find((e) => e.card === p.card)?.at || tileAt(ev);
    verdict.textContent = lost ? `Lost${at ? ` at ${at}` : ''}` : (VERDICT[p.state] || p.state);
    li.append(iconSvg(p.card), name, verdict);
    return li;
  }));
  const rows = r?.houses || (ev?.houses || []).map((h) => ({ no: h.no, name: h.name, guests: h.guests, score: null, rank: null }));
  const lostBy = {};
  for (const h of ev?.houses || []) if (h.lost?.length) lostBy[h.no] = h.lost.length;
  for (const e of S.log.lost) lostBy[e.no] = Math.max(lostBy[e.no] || 0, S.log.lost.filter((x) => x.no === e.no).length);
  el.resHouses.replaceChildren(...rows.slice(0, 6).map((h) => {
    const li = document.createElement('li');
    if (h.no === you) li.className = 'me';
    const rank = document.createElement('span');
    rank.className = 'rh-rank';
    rank.textContent = h.rank ? ordinal(h.rank) : '';
    const nm = document.createElement('span');
    nm.className = 'rh-name';
    nm.textContent = h.no === you ? `${h.name} (you)` : h.human ? `${h.name} (cook)` : h.name;
    const gs = document.createElement('span');
    gs.className = 'rh-guests';
    // The score in plain sight: guests times the plate's points (2 hot or fresh, 1 cold).
    gs.textContent = h.guests > 0 && h.per > 0 ? `${plural(h.guests, 'guest', 'guests')} x ${h.per}` : plural(h.guests ?? 0, 'guest', 'guests');
    const sc = document.createElement('span');
    sc.className = 'rh-score';
    sc.textContent = h.score == null ? '' : `${h.score}`;
    li.append(rank, nm, gs, sc);
    if (lostBy[h.no]) {
      const tag = document.createElement('span');
      tag.className = 'rh-lost';
      tag.textContent = lostBy[h.no] > 1 ? `${lostBy[h.no]} plates lost` : 'Plate lost';
      nm.append(tag);
    }
    return li;
  }));
  const carol = `${v.code}:${r?.dinner ?? v.dinner}:${S.epoch}`;
  if (S.carolKey !== carol && v.phase === 'results') { S.carolKey = carol; sfx('carol'); }
}
function headline(v, r, mine, plate, lostMine) {
  if (!v.me || !mine) return r?.line || S.log.line || 'Dinner is served.';
  const tie = r.houses.filter((h) => h.rank === mine.rank).length > 1;
  if (mine.rank === 1) return tie ? `You shared first on ${v.street}.` : `Your table won ${v.street}.`;
  if (lostMine.length) return `${ordinal(mine.rank)} of 6. You lost the ${dishWord(lostMine[0].card)} at ${lostMine[0].at || ''}.`.replace(/ at \.$/, '.');
  if (!mine.guests) return `${ordinal(mine.rank)} of 6. No guests stayed for dinner.`;
  const bad = plate.find((p) => ['burnt', 'dried', 'raw', 'cold', 'cooking'].includes(p.state));
  if (bad) return `${ordinal(mine.rank)} of 6. The ${dishWord(bad.card)} was ${VERDICT[bad.state].toLowerCase()}.`;
  return `${ordinal(mine.rank)} of 6. ${r.houses[0].name} scored more.`;
}
function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h) return `${h} h`;
  if (m) return `${m} min`;
  return `${sec} s`;
}
function serverLine(st, now = performance.now(), at = 0) {
  if (!st) return 'One Netlify Server held this street.';
  const parts = ['One Netlify Server.'];
  if (st.streets) parts.push(`${plural(st.streets, 'street', 'streets')}.`);
  if (st.kitchens) parts.push(`${plural(st.kitchens, 'kitchen', 'kitchens')}.`);
  if (st.awakeSec != null) parts.push(`Awake ${fmtDur(st.awakeSec + (now - at) / 1000)}.`);
  const best = st.day?.best;
  if (best?.name && Number.isFinite(best.score)) parts.push(`Best host today: ${best.name}, ${best.score}.`);
  const blamed = st.day?.blame?.[0];
  if (blamed?.name && blamed.trips > 0) parts.push(`Most blamed: ${blamed.name}.`);
  return parts.join(' ');
}
function renderServerLine() { setText(el.resServer, serverLine(S.stats, performance.now(), S.statsAt)); }

// Cook again: the same table, at once. The server restarts a street with no other cook on it.
function lastTable() {
  const m = S.view?.me?.menu || store.get('lastMenu');
  if (!Array.isArray(m) || m.length !== 4) return 'zw';
  return Object.keys(S.presets || {}).find((k) => sameSet(S.presets[k].cards || [], m)) || [...m];
}
function cookAgain(table) {
  S.again = true;
  S.menuDone = '';
  net.join({ table });
  if (S.view) { answerMenu(S.view); render(S.view); }
}
el.again.addEventListener('click', () => cookAgain(lastTable()));
el.kitchenResults.addEventListener('click', (e) => { if (!S.streetCode) e.preventDefault(); });

// Mix your own, after dinner one.
el.mixOpen.addEventListener('click', () => {
  const m = S.view?.me?.menu || store.get('lastMenu') || [];
  const slot = (id) => card(id).slot;
  S.mix.open = true;
  S.mix.welcome = m.find((id) => slot(id) === 'welcome') || null;
  S.mix.main = m.find((id) => slot(id) === 'main') || null;
  S.mix.sides = m.filter((id) => slot(id) === 'side').slice(0, 2);
  setText(el.mixLine, 'One welcome, one main, two sides.');
  if (S.view) render(S.view);
  el.mix.querySelector('.chip')?.focus();
});
el.mixBack.addEventListener('click', () => { S.mix.open = false; if (S.view) render(S.view); el.mixOpen.focus(); });
el.mixGo.addEventListener('click', () => {
  const cards = [S.mix.welcome, S.mix.main, ...S.mix.sides];
  if (cards.some((x) => !x) || cards.length !== 4) return;
  S.mix.pending = cards;
  S.mix.open = false;
  cookAgain(cards);
});
function onMenuAck(a) {
  S.menuSent = null;
  if (a.ok) { S.mix.pending = null; net.send({ type: 'ready' }); return; }
  S.mix.pending = null;
  S.again = false;
  S.mix.open = true;
  setText(el.mixLine, a.reason || 'That table does not work.');
  if (S.view) render(S.view);
}
function pickChip(id) {
  const c = card(id);
  if (c.slot === 'welcome') S.mix.welcome = id;
  else if (c.slot === 'main') S.mix.main = id;
  else if (S.mix.sides.includes(id)) S.mix.sides = S.mix.sides.filter((x) => x !== id);
  else S.mix.sides = [...S.mix.sides, id].slice(-2);
  const src = (c.sources || []).map((s) => (s.src === 'none' ? 'no power' : `${s.src === 'plate' ? 'hotplate' : s.src} ${s.min} min`)).join(', ');
  setText(el.mixLine, `${c.name}${c.sub ? ` (${c.sub})` : ''}. ${src ? `${src.charAt(0).toUpperCase()}${src.slice(1)}.` : ''}`.replace(/\s+/g, ' ').trim());
  renderMix();
}
function renderMix() {
  const picked = new Set([S.mix.welcome, S.mix.main, ...S.mix.sides].filter(Boolean));
  for (const box of Object.values(el.chips)) {
    for (const b of box.children) {
      const on = picked.has(b.dataset.id);
      setClass(b, 'on', on);
      setAttr(b, 'aria-pressed', on ? 'true' : 'false');
    }
  }
  el.mixGo.disabled = !(S.mix.welcome && S.mix.main && S.mix.sides.length === 2);
}

// ---------------------------------------------------------------------------------------------
// Keyboard: 1 to 4 switch a plate (hold to risk), M mutes.
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
  const k = e.key;
  if (k === 'm' || k === 'M') { setMuted(!S.muted); e.preventDefault(); return; }
  if (app.dataset.phase !== 'evening') return;
  if (k >= '1' && k <= '4') {
    e.preventDefault();
    if (e.repeat) return;
    const i = Number(k) - 1;
    const tp = tileParts[i];
    if (!S.view?.me?.tiles?.[i]) return;
    const L = lookFor(i);
    tp.look = L;
    const to = toggleTarget(L, S.lastSrc[tp.card]);
    if (to === undefined) { choose(i, null); return; }
    const s = L.stops.find((x) => x.src === to);
    if (s?.hatch) { holdStart(i, to, 'key', k); return; }
    choose(i, to);
  }
});
document.addEventListener('keyup', (e) => { if (hold?.via === 'key' && e.key === hold.key) holdStop(true); });
window.addEventListener('blur', () => { if (hold) holdStop(false); });

function announce(text) {
  setText(el.srLive, '');
  setTimeout(() => setText(el.srLive, text), 30);
}

// ---------------------------------------------------------------------------------------------
// Animation: the needle springs and trembles in amber; the hum follows it.
let needle = 0;
let needleV = 0;
let lastFrame = performance.now();
let lastLoadSent = -1;
function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (reduced) { needle = needleTarget; needleV = 0; } else {
    const w = 8;
    const acc = w * w * (needleTarget - needle) - 2 * 0.55 * w * needleV; // a little under-damped: it springs
    needleV += acc * dt;
    needle += needleV * dt;
  }
  const band = app.dataset.band;
  const tremble = !reduced && (band === 'tight' || band === 'over') ? Math.sin(now / 37) * 0.6 + Math.sin(now / 91) * 0.4 : 0;
  el.needle.style.transform = `rotate(${(clamp(needle, -0.02, 1.02) * 180 - 90 + tremble).toFixed(2)}deg)`;
  const v = S.view;
  const f = v?.phase === 'evening' && !v.grid?.dark && v.grid?.lit !== false ? clamp((needle * dialMax) / (Number(v.grid?.cap) || 24), 0, 1.25) : 0;
  if (Math.abs(f - lastLoadSent) > 0.004) { lastLoadSent = f; callAudio('setLoad', f); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------------------------------------------------------------------------------------------
// Boot
callScene('showTitle');
loadModules().then(() => pollPeek());
loadQr();
// For tests and the console: inject a server message, read the state and the acts sent.
window.__tripSwitch = { S, net, inject: onMessage, tileLook, coachLine, tableLine };
