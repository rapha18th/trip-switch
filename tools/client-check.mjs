// Client check (v3). Exits 1 on any failure. Kills the server on the way out.
// 1. Starts dev/serve.mjs on 5212 (or CHECK_PORT) and checks every static asset the page loads,
//    /api/stats and /api/peek.
// 2. node --check on every public/*.js and public/vendor/*.js file.
// 3. Every event app.js handles is one the engine emits; every sound it plays is a contract name.
// 4. Copy: no em-dash or en-dash, no city or country label, no old shed or coach words anywhere
//    in public/, nor in any string the server sends (BAD_WORDS below).
// 5. The plate switch, lifted out of app.js: the ten states from brief section 5, hatch, the
//    toggle target, the verbs for each move, the table line and the three coach lines.
// 6. One practice dinner over the socket: one click (join with a table) to 17:00, the v3 view
//    (houses[].kw, tiles[].srcs, stake, lost), a hold that trips the street and loses a plate,
//    no hold verb, results, then dinner 2 on a mixed table through Cook again.
// 7. A browser (Playwright, one at a time): switch states through the inject hook, hold to risk
//    (pointer and key), 50 taps on a hatched stop send nothing, lost tiles, stops 48 px or wider,
//    the dial label, no scroll at 1440x900 and 390x700, six ranks inside 390x700, 0 console errors.

import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUB = path.join(ROOT, 'public');
const PORT = Number(process.env.CHECK_PORT) || 5212;
const BASE = `http://127.0.0.1:${PORT}`;
const PW = process.env.PLAYWRIGHT_MJS || 'playwright';
const t0 = Date.now();

let pass = 0;
let fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`PASS ${name}${detail ? `  (${detail})` : ''}`); } else { fail++; failures.push(name); console.log(`FAIL ${name}${detail ? `  (${detail})` : ''}`); }
}
function info(name, detail) { console.log(`INFO ${name}${detail ? `  (${detail})` : ''}`); }
const problems = new Map();
function problem(name, sample) {
  if (!problems.has(name)) problems.set(name, []);
  const list = problems.get(name);
  if (list.length < 4) list.push(sample);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------------------------
// The server
const child = spawn(process.execPath, [path.join(ROOT, 'dev', 'serve.mjs')], {
  cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', TRIP_SWITCH_DEV_SPEED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let stderr = '';
child.stderr.on('data', (d) => { stderr += d; });
child.stdout.on('data', () => {});
const kill = () => { try { child.kill(); } catch { /* gone */ } };
process.on('exit', kill);
async function waitUp() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${BASE}/api/stats`); if (r.ok) return true; } catch { /* not yet */ }
    await sleep(100);
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Copy rules
// The banned words are spelled with joins so a grep of tools/ stays clean.
const BAD_WORDS = [['Har', 'are'], ['Zimbab', 'wean'], ['Ameri', 'can'], ['load sh', 'edding'], ['Hold', ' on'], ['Next', ' up'], ['ZE', 'SA'], ['Maz', 'oe']].map((x) => x.join(''));
const BAD = new RegExp(['\u2014', '\u2013', ...BAD_WORDS].join('|'), 'i');
function scanStrings(where, x) {
  if (typeof x === 'string') { if (BAD.test(x)) problem('server strings keep the copy rules', `${where}: ${x}`); return; }
  if (Array.isArray(x)) { x.forEach((y, i) => scanStrings(`${where}[${i}]`, y)); return; }
  if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) scanStrings(`${where}.${k}`, v);
}

// ---------------------------------------------------------------------------------------------
// Lift the client's pure functions out of app.js and run them here.
const APP = readFileSync(path.join(PUB, 'app.js'), 'utf8');
function grab(name) {
  const re = new RegExp(`^(?:async )?function ${name}\\(|^const ${name} = `, 'm');
  const m = re.exec(APP);
  if (!m) throw new Error(`app.js has no ${name}`);
  const i = m.index;
  const lineEnd = APP.indexOf('\n', i);
  const line = APP.slice(i, lineEnd);
  const bal = (s) => [...s].reduce((n, ch) => n + (ch === '{' ? 1 : ch === '}' ? -1 : 0), 0);
  if (line.startsWith('const') && line.trimEnd().endsWith(';') && bal(line) === 0) return line;
  let depth = 0;
  // A function body starts after its parameter list, which may hold a default `{}`.
  let j = line.startsWith('function') || line.startsWith('async') ? APP.indexOf(') {', i) + 2 : APP.indexOf('{', i);
  for (; j < APP.length; j++) {
    if (APP[j] === '{') depth++;
    else if (APP[j] === '}') { depth--; if (depth === 0) break; }
  }
  let end = j + 1;
  if (APP[end] === ';') end++;
  return APP.slice(i, end);
}
const LIFT = ['clamp', 'clockOf', 'plural', 'ordinal', 'card', 'dishWord', 'VERDICT', 'APPLIANCE', 'normSrc', 'ELECTRIC', 'kwOf', 'minOf', 'gasLeft',
  'etaOf', 'wouldTripAny', 'tileLook', 'toggleTarget', 'actsFor', 'restlessLine', 'drinksAct', 'dryLine', 'tableLine', 'coachLine', 'refuseNote', 'fmtDur', 'serverLine', 'andList'];
const S = { cards: {} };
const client = new Function('S', `${LIFT.map(grab).join('\n')}\nreturn { ${LIFT.join(', ')} };`)(S);

// ---------------------------------------------------------------------------------------------
// Static checks: event names and sounds
const ENGINE = readFileSync(path.join(ROOT, 'netlify', 'server', 'engine.mjs'), 'utf8');
const emitted = new Set([...ENGINE.matchAll(/type: '([a-zA-Z]+)'/g)].map((m) => m[1]));
function casesIn(src, fnName) {
  const start = src.indexOf(`function ${fnName}(`);
  if (start < 0) return [];
  let depth = 0;
  let j = src.indexOf('{', start);
  const from = j;
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) break; }
  }
  return [...src.slice(from, j).matchAll(/case '([a-zA-Z]+)'/g)].map((m) => m[1]);
}
const SCENE = readFileSync(path.join(PUB, 'scene.js'), 'utf8');
const AUDIO = readFileSync(path.join(PUB, 'audio.js'), 'utf8');
const SOUNDS = ['on', 'off', 'refuse', 'riskFill', 'trip', 'lost', 'restore', 'arrive', 'leave', 'gasIgnite', 'kettleDone', 'bell', 'tick', 'carol'];

// ---------------------------------------------------------------------------------------------
// The view, v3 (V3_CONTRACT.md) on top of PROTOCOL section 5.
const PHASES = new Set(['menu', 'evening', 'results']);
const BANDS = new Set(['calm', 'tight', 'over', 'dark']);
const GSTATES = new Set(['waiting', 'walking', 'seated', 'restless', 'leaving', 'home']);
const WSTATES = new Set(['empty', 'making', 'stocked', 'out']);
const DSTATES = new Set(['raw', 'cooking', 'hot', 'risk', 'cold', 'burnt', 'dried', 'fresh', 'lost']);
const SRCS = new Set(['kettle', 'oven', 'plate', 'hotplate', 'gas', 'none']);
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const int = (x) => Number.isInteger(x);
const in01 = (x) => num(x) && x >= 0 && x <= 1;
const seenLooks = new Set();
const lineTexts = new Set();

function checkView(v, where) {
  const bad = (what) => problem('view matches the v3 contract', `${where}: ${what}`);
  if (!PHASES.has(v.phase)) bad(`phase ${v.phase}`);
  if (!int(v.left) || v.left < 0) bad(`left ${v.left}`);
  if (!int(v.t)) bad(`t ${v.t}`);
  if (!/^\d\d:\d\d$/.test(v.clock)) bad(`clock ${v.clock}`);
  if (typeof v.street !== 'string' || typeof v.code !== 'string') bad('street or code');
  const g = v.grid;
  if (!g) bad('grid missing');
  else {
    for (const k of ['cap', 'load', 'floor', 'darkLeft']) if (!num(g[k])) bad(`grid.${k} ${g[k]}`);
    if (!BANDS.has(g.band)) bad(`grid.band ${g.band}`);
    if (!(g.dark === null || g.dark === 'trip')) bad(`grid.dark ${g.dark}`);
    for (const gone of ['shed', 'hold', 'inrush']) if (gone in g) problem('the view carries no shed, hold or inrush', `grid.${gone}`);
    if (v.phase === 'evening' && (g.band === 'dark') !== !!g.dark) bad(`band ${g.band} with dark ${g.dark}`);
  }
  if (!Array.isArray(v.houses) || v.houses.length !== 6) bad('houses');
  else for (const h of v.houses) {
    if (!int(h.no) || typeof h.name !== 'string' || !int(h.guests) || h.guests < 0 || h.guests > 8) bad(`house ${JSON.stringify(h)}`);
    if (!num(h.kw) || h.kw < 0) problem('houses[].kw is a live kW number', `${where}: ${h.no} ${h.kw}`);
    if (v.phase === 'evening' && g?.dark && h.kw > 0) problem('houses[].kw is 0 while dark', `${where}: ${h.no} ${h.kw}`);
    if ('lost' in h && (!Array.isArray(h.lost) || !h.lost.length || h.lost.some((c) => !S.cards[c]))) problem('houses[].lost lists card ids', JSON.stringify(h.lost));
  }
  if (!Array.isArray(v.groups)) bad('groups');
  else for (const x of v.groups) {
    if (!int(x.id) || typeof x.name !== 'string' || !int(x.size)) bad(`group ${x.id}`);
    if (!GSTATES.has(x.state)) bad(`group state ${x.state}`);
    if (!in01(x.x0) || !in01(x.x1) || !in01(x.p)) bad(`group pos ${x.x0} ${x.x1} ${x.p}`);
  }
  const me = v.me;
  if (me === null) return;
  if (!me) { bad('me missing'); return; }
  if ('hold' in me) problem('the view carries no shed, hold or inrush', 'me.hold');
  if (!num(me.gas)) bad('me.gas');
  if (!Array.isArray(me.tiles)) { bad('me.tiles'); return; }
  if (v.phase === 'evening' && me.tiles.length !== 4) bad(`tiles ${me.tiles.length}`);
  for (const t of me.tiles) {
    const c = S.cards[t.card];
    if (!c) { bad(`tile card ${t.card}`); continue; }
    if (!(t.src === null || SRCS.has(t.src))) bad(`tile src ${t.src}`);
    const states = t.slot === 'welcome' ? WSTATES : DSTATES;
    if (!states.has(t.state)) bad(`tile ${t.card} state ${t.state}`);
    if (!in01(t.p)) bad(`tile ${t.card} p ${t.p}`);
    if (!Array.isArray(t.srcs) || t.srcs.some((s) => !SRCS.has(s))) problem('tiles[].srcs lists sources in track order', `${t.card}: ${JSON.stringify(t.srcs)}`);
    if ('stake' in t && t.stake !== true) problem('tiles[].stake is true or absent', `${t.card}: ${t.stake}`);
    if (t.state === 'lost' && !/^\d\d:\d\d$/.test(t.lostAt || '')) problem('a lost tile carries lostAt', JSON.stringify(t));
    // The client's own words for this tile.
    const L = client.tileLook(t, v, { gas: me.gas, eta: {} });
    seenLooks.add(L.look);
    if (!L.line || /undefined|NaN|null/.test(L.line)) problem('every tile renders a clean line', `${t.card} ${t.state} -> ${L.line}`);
    else lineTexts.add(L.line.replace(/\d\d:\d\d/g, 'hh:mm').replace(/\d+/g, 'n'));
    if (L.track && L.stops.some((s, k) => k > 0 && !s.label)) problem('every stop has a label', JSON.stringify(L.stops));
  }
  if (v.phase === 'evening') {
    const tl = client.tableLine(v);
    if (!tl || /undefined|NaN/.test(tl)) problem('the table line renders', tl);
  }
}

const EVENT_FIELDS = {
  phase: ['phase'], tell: ['no'], trip: ['no', 'card', 'src', 'lost'], lost: ['no', 'card', 'name', 'at'], breaker: ['no', 'cards'],
  restore: [], ready: ['no', 'card'], risk: ['no', 'card', 'to'], burn: ['no', 'card', 'to'], gasOut: ['no', 'card'],
  arrive: ['g', 'name', 'size'], seat: ['g', 'no', 'size'], turn: ['g', 'from', 'to'],
  leave: ['g', 'no', 'to'], home: ['g', 'no'], round: ['g', 'no', 'served'], hunger: ['no'],
  coldStove: ['no'], bubble: ['text'], bell: ['at'], dinner: ['line'],
};
const GONE_EVENTS = new Set(['hold', 'shedSoon', 'shed', 'shedEnd', 'restoreSoon', 'surge']);
const seenIds = new Set();
const typesSeen = new Map();
function checkEvent(e, where) {
  if (!e || !int(e.id)) { problem('events carry ids', `${where}: ${JSON.stringify(e)}`); return; }
  if (seenIds.has(e.id)) problem('no event id arrives twice', `${where}: ${e.id} ${e.type}`);
  seenIds.add(e.id);
  typesSeen.set(e.type, (typesSeen.get(e.type) || 0) + 1);
  if (GONE_EVENTS.has(e.type)) problem('no hold, shed or surge events', e.type);
  const need = EVENT_FIELDS[e.type];
  if (!need) { if (!GONE_EVENTS.has(e.type)) info('event type outside the list', e.type); return; }
  for (const f of need) if (!(f in e)) problem('events carry their contract fields', `${e.type} lacks ${f}`);
}

// ---------------------------------------------------------------------------------------------
// The socket player: one click to 17:00, a hold that trips, results, Cook again on a mixed table.
function play() {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const st = {
      hello: null, frames: 0, results: [], sent: new Map(), acks: new Map(), risk: 0, holdAck: null,
      phases: [], firstEvening: null, joinAt: 0, me: null, myTrip: null, myLost: null, lostTile: null,
      dinner2: null, done: false, riskSent: false, lastT: -1, joinedAgain: false,
    };
    let id = 0;
    const send = (m) => ws.send(JSON.stringify(m));
    const act = (verb, cardId, guard = true) => { const aid = ++id; st.sent.set(aid, { verb, card: cardId, guard }); send({ type: 'act', id: aid, verb, card: cardId, guard }); return aid; };
    const timer = setTimeout(() => finish('timed out'), 150_000);
    function finish(why) {
      if (st.done) return;
      st.done = true;
      clearTimeout(timer);
      try { send({ type: 'leave' }); ws.close(); } catch { /* closed */ }
      resolve({ ...st, why });
    }
    ws.on('open', () => {
      st.joinAt = Date.now();
      send({ type: 'join', player: `p_check${Date.now() % 100000}`, name: 'Checker', practice: true, dinners: 0, table: 'zw' });
    });
    ws.on('error', (e) => finish(`socket error ${e.message}`));
    ws.on('message', (data) => {
      let m;
      try { m = JSON.parse(String(data)); } catch { problem('frames are JSON', String(data).slice(0, 80)); return; }
      scanStrings(m.type, m);
      if (m.type === 'hello') {
        if (!st.hello) {
          st.hello = m;
          for (const c of m.cards || []) S.cards[c.id] = c;
          send({ type: 'practice', cmd: 'fast' });
        }
        st.me = m.you;
        checkView(m.view, 'hello');
        if (m.view.phase === 'evening' && !st.firstEvening) st.firstEvening = { t: m.view.t, ms: Date.now() - st.joinAt };
        return;
      }
      if (m.type === 'results') { st.results.push(m.results); return; }
      if (m.type === 'ack') {
        const s = st.sent.get(m.id);
        if (!s) return;
        st.acks.set(m.id, m);
        if (s.verb === 'hold') st.holdAck = m;
        if (!m.ok && m.reason === 'risk') {
          st.risk++;
          // Hold to risk, once: the same act with guard false.
          if (!st.riskSent && s.guard && st.lastView?.dinner === 1) { st.riskSent = true; act(s.verb, s.card, false); }
        }
        return;
      }
      if (m.type !== 'tick') return;
      st.frames++;
      const v = m.view;
      st.lastView = v;
      checkView(v, `tick ${v.phase} ${v.clock}`);
      if (v.phase === 'evening' && !st.firstEvening) st.firstEvening = { t: v.t, ms: Date.now() - st.joinAt };
      for (const e of m.events || []) {
        checkEvent(e, `${v.phase} ${v.clock}`);
        if (e.type === 'trip' && e.no === v.you && !st.myTrip) st.myTrip = e;
        if (e.type === 'lost' && e.no === v.you && !st.myLost) st.myLost = e;
      }
      const key = `${v.dinner}:${v.phase}`;
      if (st.phases[st.phases.length - 1] !== key) st.phases.push(key);
      if (st.myLost && !st.lostTile && v.me) {
        const t = v.me.tiles.find((x) => x.card === st.myLost.card);
        if (t?.state === 'lost') st.lostTile = t;
      }
      // Dinner 1: a plain cook, once a game minute, guard on every tap.
      if (v.phase === 'evening' && v.me && v.t !== st.lastT && v.dinner === (st.firstEvening ? v.dinner : 1)) {
        st.lastT = v.t;
        if (v.t === 3) act('hold', undefined);
        const tiles = v.me.tiles;
        // Look for a switch-on that would cross the line, and ask: the answer is risk, then hold.
        if (!st.riskSent && !v.grid.dark) {
          const near = tiles.find((t) => !t.src && t.slot !== 'welcome' && t.state !== 'lost' && t.kw > 0 && v.grid.load + t.kw > v.grid.cap);
          if (near) act('toggle', near.card);
        }
        const w = tiles.find((t) => t.slot === 'welcome');
        if (w && !w.src && (w.stock || 0) < 6 && w.state !== 'out') act('make', w.card);
        for (const t of tiles.filter((x) => x.slot !== 'welcome' && !['fresh', 'lost', 'burnt', 'dried'].includes(x.state))) {
          const want = t.slot === 'main' ? (t.state !== 'hot' && t.state !== 'risk' && (st.riskSent || v.t >= 20)) :(t.startBy != null ? v.t >= t.startBy - 1 : t.state === 'cooking');
          if (want && !t.src) act('toggle', t.card);
        }
      }
      // Results of dinner 1: Cook again on a mixed table.
      if (v.phase === 'results' && !st.joinedAgain && st.results.length) {
        st.joinedAgain = true;
        setTimeout(() => send({ type: 'join', player: st.hello.player, name: 'Checker', practice: true, dinners: 1, street: v.code, lastNo: v.you, table: ['cocoa', 'turkey', 'mac', 'cranberry'] }), 300);
      }
      if (st.joinedAgain && v.phase === 'evening' && v.t >= 2 && st.results.length) {
        st.dinner2 = { menu: v.me?.menu, t: v.t };
        finish('done');
      }
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Fixtures: a v3 evening view in any shape the tests need. Cards come from the engine.
let CARDS = [];
let PRESETS = {};
function fixture({ t = 30, load = 14, cap = 24, band = 'calm', dark = null, darkLeft = 0, tiles = {}, gas = 30, first = false, guests = 3, practice = true, lostHouses = {}, phase = 'evening', left = 60 } = {}) {
  const menu = ['tea', 'chicken', 'rice', 'coleslaw'];
  const base = {
    tea: { card: 'tea', slot: 'welcome', src: null, srcs: ['kettle', 'gas'], state: 'stocked', p: 0, kw: 2.2, gas: true, stock: 7, cap: 12, left: null },
    chicken: { card: 'chicken', slot: 'main', src: null, srcs: ['oven'], state: 'raw', p: 0, kw: 3, gas: false },
    rice: { card: 'rice', slot: 'side', src: null, srcs: ['plate', 'gas'], state: 'raw', p: 0, kw: 1.5, gas: true },
    coleslaw: { card: 'coleslaw', slot: 'side', src: null, srcs: [], state: 'fresh', p: 1, kw: 0, gas: false },
  };
  const names = { 1: 'Gogo Moyo', 3: 'The Nguyens', 5: 'The Garcias', 7: 'Rudo', 9: 'The Millers', 11: 'Mai Tendai' };
  const kws = dark ? [0, 0, 0, 0, 0, 0] : [3, 2.2, 1.5, 3, 0, 1.5];
  return {
    phase, left, t, clock: (() => { const m = 1020 + t; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; })(),
    dinner: 1, street: 'Jacaranda Close', code: 'fix1', practice, you: 7,
    grid: { cap, load: dark ? 0 : load, floor: 4, band: dark ? 'dark' : band, dark, darkLeft, trips: [], lit: !dark },
    houses: [1, 3, 5, 7, 9, 11].map((no, i) => ({ no, name: names[no], guests: no === 7 ? guests : 2, kw: kws[i], ...(no === 7 ? { human: true } : {}), ...(lostHouses[no] ? { lost: lostHouses[no] } : {}) })),
    groups: [], bubble: null,
    me: { no: 7, menu, first, mix: !first, ready: true, gas, tiles: menu.map((id) => ({ ...base[id], ...(tiles[id] || {}) })), cues: [], next: null, passed: null },
  };
}

function libraryChecks() {
  const look = (v, id, ctx = {}) => client.tileLook(v.me.tiles.find((t) => t.card === id), v, { gas: v.me.gas, eta: {}, ...ctx });
  const rows = [];
  const want = (label, L, exp) => {
    const bad = Object.entries(exp).filter(([k, x]) => (x instanceof RegExp ? !x.test(String(L[k])) : L[k] !== x));
    rows.push([label, !bad.length, bad.map(([k, x]) => `${k}=${L[k]} want ${x}`).join(', ')]);
  };
  // The ten states of brief section 5.
  want('Off raw', look(fixture(), 'chicken'), { look: 'off', pos: 0, lamp: 'off', track: true, line: 'Raw' });
  want('Off part cooked', look(fixture({ tiles: { chicken: { state: 'cooking', p: 0.44 } } }), 'chicken'), { look: 'off', pos: 0, line: 'Off. 20 of 45 min' });
  want('On', look(fixture({ t: 20, tiles: { chicken: { src: 'oven', state: 'cooking', p: 0.2 } } }), 'chicken'), { look: 'on', pos: 1, lamp: 'on', thumb: 'on', line: /^Cooking\. Hot at \d\d:\d\d$/ });
  want('Gas', look(fixture({ tiles: { rice: { src: 'gas', state: 'cooking', p: 0.125 } } }), 'rice'), { look: 'gas', pos: 2, lamp: 'off', thumb: 'gas', line: 'On the gas. 35 min left' });
  want('No power', look(fixture({ t: 11, dark: 'trip', darkLeft: 5, tiles: { chicken: { src: 'oven', state: 'cooking', p: 0.3 } } }), 'chicken'), { look: 'nopower', pos: 1, lamp: 'dead', thumb: 'nopower', line: 'No power. Back at 17:16' });
  want('Breaker dropped', look(fixture({ t: 11, dark: 'trip', darkLeft: 5, tiles: { chicken: { src: null, state: 'cooking', p: 0.3 } } }), 'chicken', { breaker: true }), { look: 'breaker', pos: 0, lamp: 'off', line: 'Your breaker tripped' });
  const hotOn = look(fixture({ t: 99, tiles: { chicken: { src: 'oven', state: 'hot', p: 0.7, until: 119 } } }), 'chicken');
  const hotOff = look(fixture({ t: 99, tiles: { chicken: { src: null, state: 'hot', p: 0.7, until: 112 } } }), 'chicken');
  want('Hot, on', hotOn, { look: 'hoton', pos: 1, lamp: 'on', ring: 'teal', line: 'Hot. Dries out at 18:59' });
  want('Hot rice on the heat burns', look(fixture({ t: 99, tiles: { rice: { src: 'plate', state: 'hot', p: 0.7, until: 110 } } }), 'rice'), { line: 'Hot. Burns at 18:50' });
  want('Hot, off', hotOff, { look: 'hotoff', pos: 0, lamp: 'off', ring: 'teal', line: 'Hot. Cold at 18:52' });
  rows.push(['Hot on and Hot off differ in fill, thumb and line', hotOn.look !== hotOff.look && hotOn.pos !== hotOff.pos && hotOn.line !== hotOff.line, '']);
  want('At risk while tight', look(fixture({ band: 'tight', load: 22, tiles: { chicken: { stake: true } } }), 'chicken'), { tag: true });
  want('At risk hides while calm', look(fixture({ band: 'calm', tiles: { chicken: { stake: true } } }), 'chicken'), { tag: false });
  want('Lost', look(fixture({ tiles: { chicken: { state: 'lost', lostAt: '18:46' } } }), 'chicken'), { look: 'lost', track: false, lamp: 'off', line: 'Lost at 18:46' });
  want('No-power dish', look(fixture(), 'coleslaw'), { look: 'fresh', track: false, line: 'Fresh' });
  // Hatch: the ON stop wears it only when ON would cross the cap on a live street.
  const hatchOn = look(fixture({ band: 'tight', load: 22.5 }), 'chicken');
  rows.push(['ON wears hatch when it would cross 24 kW', hatchOn.stops[1].hatch === true, JSON.stringify(hatchOn.stops[1])]);
  rows.push(['ON has no hatch with room', look(fixture({ load: 20 }), 'chicken').stops[1].hatch === false, '']);
  rows.push(['no hatch in the dark', !look(fixture({ dark: 'trip', darkLeft: 4 }), 'chicken').stops[1].hatch, '']);
  rows.push(['GAS never wears hatch', !look(fixture({ band: 'over', load: 26 }), 'rice').stops.find((s) => s.src === 'gas').hatch, '']);
  rows.push(['stops read OFF | ON 1.5 | GAS 40m, the plate gas time', look(fixture(), 'rice').stops.map((s) => `${s.label}${s.sub ? ` ${s.sub}` : ''}`).join(' | ') === 'OFF | ON 1.5 | GAS 40m', look(fixture(), 'rice').stops.map((s) => `${s.label} ${s.sub || ''}`).join('|')]);
  rows.push(['tea on the gas reads GAS 6m', look(fixture(), 'tea').stops.find((s) => s.src === 'gas').sub === '6m', '']);
  rows.push(['a bottle shorter than the plate marks the stop short', look(fixture({ gas: 30 }), 'rice').stops[2].short === true && !look(fixture({ gas: 30 }), 'tea').stops[2].short, '']);
  rows.push(['a refusal gives the numbers and the gas', client.refuseNote(look(fixture({ band: 'tight', load: 22.5, gas: 45 }), 'rice'), { cap: 24, load: 23 }, 'plate') === 'Needs 1.5 kW. 1.0 free. Gas is safe.'
    && client.refuseNote(look(fixture({ band: 'tight', load: 22.5 }), 'chicken'), { cap: 24, load: 22.5 }, 'oven') === 'Needs 3.0 kW. 1.5 free.', client.refuseNote(look(fixture({ band: 'tight', load: 22.5, gas: 45 }), 'rice'), { cap: 24, load: 23 }, 'plate')]);
  rows.push(['a refusal never says gas is safe when the bottle cannot finish the plate', client.refuseNote(look(fixture({ band: 'tight', load: 22.5, gas: 8 }), 'rice'), { cap: 24, load: 23 }, 'plate') === 'Needs 1.5 kW. 1.0 free.',
    client.refuseNote(look(fixture({ band: 'tight', load: 22.5, gas: 8 }), 'rice'), { cap: 24, load: 23 }, 'plate')]);
  rows.push(['an empty bottle reads Empty', look(fixture({ gas: 0 }), 'rice').stops[2].sub === 'Empty', '']);
  rows.push(['the hotplate reads the same under either name', look(fixture({ tiles: { rice: { src: 'hotplate', srcs: ['hotplate', 'gas'], state: 'cooking', p: 0.3 } } }), 'rice').pos === 1, '']);
  // Toggle target and verbs.
  const off = look(fixture(), 'rice');
  rows.push(['the body toggles to the last source', client.toggleTarget(off, 'gas') === 'gas' && client.toggleTarget(off, null) === 'plate', '']);
  rows.push(['the body toggles an on plate off', client.toggleTarget(look(fixture({ tiles: { rice: { src: 'gas', state: 'cooking' } } }), 'rice'), 'gas') === null, '']);
  const verbs = (from, to, slot = 'side') => client.actsFor({ slot }, from, to).map((a) => a.verb).join(',');
  rows.push(['verbs: off to ON, ON to off, off to GAS, ON to GAS, GAS to ON, GAS to off, kettle on',
    verbs(null, 'plate') === 'toggle' && verbs('plate', null) === 'toggle' && verbs(null, 'gas') === 'gas' && verbs('plate', 'gas') === 'gas'
    && verbs('gas', 'plate') === 'gas,toggle' && verbs('gas', null) === 'gas' && verbs(null, 'kettle', 'welcome') === 'make', '']);
  // Table line.
  const tl = (g, others) => { const v = fixture({ guests: g }); v.houses.forEach((h) => { if (h.no !== 7) h.guests = others; }); return client.tableLine(v); };
  rows.push(['table: busiest', tl(7, 3) === '7 of 8 seated. Busiest on the street.', tl(7, 3)]);
  rows.push(['table: a rival', tl(4, 6) === '4 of 8 seated. Gogo Moyo has 6.', tl(4, 6)]);
  rows.push(['table: level', tl(4, 4) === '4 of 8 seated. Level with Gogo Moyo.', tl(4, 4)]);
  const vr = fixture({ guests: 4, tiles: { tea: { stock: 0, state: 'empty' } } });
  vr.groups = [{ id: 3, name: 'The Kims', size: 4, state: 'restless', h: 7, why: 'The Kims are thirsty. Your tea ran out.' }];
  rows.push(['table: a thirsty table names the act', client.tableLine(vr) === 'The Kims are thirsty. Boil the kettle.', client.tableLine(vr)]);
  const vf = fixture({ guests: 4, band: 'tight', load: 23, tiles: { tea: { stock: 0, state: 'empty' } } });
  vf.groups = vr.groups;
  rows.push(['table: with no room for the kettle it points at the gas', client.tableLine(vf) === 'The Kims are thirsty. Put the tea on the gas.', client.tableLine(vf)]);
  const vh = fixture({ guests: 4 });
  vh.groups = [{ id: 3, name: 'The Kims', size: 4, state: 'restless', h: 7, why: 'The Kims see nothing on the stove.' }];
  rows.push(['table: a hungry table names the main', client.tableLine(vh) === 'The Kims see nothing on the stove. Switch on the roast chicken.', client.tableLine(vh)]);
  const vw = fixture({ guests: 0 });
  vw.me.next = { clock: '17:40' };
  vw.groups = [{ id: 4, name: 'The Silvas', size: 3, state: 'walking', h: 7, why: '' }];
  rows.push(['table: a group on its way comes before the next wave', client.tableLine(vw) === '0 of 8 seated. The Silvas are on their way.', client.tableLine(vw)]);
  const vd = fixture({ guests: 4, tiles: { tea: { stock: 0, state: 'empty' } } });
  vd.groups = [{ id: 5, name: 'The Kims', size: 4, state: 'seated', h: 7, why: '' }];
  rows.push(['table: seated guests and no drinks left warns before they go thirsty', client.tableLine(vd) === '4 of 8 seated. The tea is gone. Boil the kettle.', client.tableLine(vd)]);
  const vs = fixture({ guests: 4, tiles: { tea: { stock: 7, state: 'stocked' } } });
  vs.groups = vr.groups;
  rows.push(['table: a thirsty table with drinks ready says they are coming', client.tableLine(vs) === 'The Kims are thirsty. Their tea is coming.', client.tableLine(vs)]);
  const vo = fixture({ guests: 4, tiles: { chicken: { src: 'oven', state: 'cooking', p: 0.2 } } });
  vo.groups = vh.groups;
  rows.push(['table: a hungry table with the main on says so', client.tableLine(vo) === 'The Kims see nothing on the stove. The roast chicken is on.', client.tableLine(vo)]);
  // Three coach lines in a first dinner, then silence; none in dinner two.
  const C = { shown: new Set(), cur: null };
  const run = (v) => { const l = client.coachLine(v, C); if (l) { C.shown.add(l.key); C.cur = l.key; C.until = l.ms ? 1e12 : 0; C.now = 0; } return l; };
  run(fixture({ t: 0, first: true, tiles: { tea: { state: 'empty', stock: 0 } } }));
  run(fixture({ t: 2, first: true, tiles: { tea: { src: 'kettle', state: 'making', stock: 0 } } }));
  run(fixture({ t: 11, first: true, dark: 'trip', darkLeft: 5, tiles: { chicken: { src: 'oven', state: 'cooking', p: 0.2 } } }));
  C.until = 0;
  const after = run(fixture({ t: 30, first: true, tiles: { chicken: { src: 'oven', state: 'cooking', p: 0.5 } } }));
  rows.push(['three coach lines in a first dinner, then silence', C.shown.size === 3 && !after, [...C.shown].join(',')]);
  const C3 = { shown: new Set(['kettle']), cur: null };
  const late = client.coachLine(fixture({ t: 25, first: true, tiles: { tea: { state: 'empty', stock: 0 } } }), C3);
  rows.push(['the kettle line holds past 17:20 until the kettle is on', late?.key === 'kettle', JSON.stringify(late)]);
  const C4 = { shown: new Set(['kettle']), cur: null };
  const main = client.coachLine(fixture({ t: 5, first: true, tiles: { tea: { src: 'kettle', state: 'making', stock: 0 } } }), C4);
  rows.push(['the main line names the dish', main?.text === 'Switch on the roast chicken.', JSON.stringify(main)]);
  const C2 = { shown: new Set(), cur: null };
  const none = client.coachLine(fixture({ t: 0, first: false, tiles: { tea: { state: 'empty', stock: 0 } } }), C2);
  rows.push(['no coach line in dinner two', !none, JSON.stringify(none)]);
  rows.push(['the server line', client.serverLine({ streets: 3, kitchens: 4, awakeSec: 7300 }, 0, 0) === 'One Netlify Server. 3 streets. 4 kitchens. Awake 2 h.', client.serverLine({ streets: 3, kitchens: 4, awakeSec: 7300 }, 0, 0)]);
  for (const [label, ok, detail] of rows) check(`switch: ${label}`, ok, ok ? '' : detail);
}

// ---------------------------------------------------------------------------------------------
// The browser
async function browserChecks() {
  let chromium;
  try { ({ chromium } = await import(/^[a-z@]/i.test(PW) && !/^[a-z]:/i.test(PW) ? PW : pathToFileURL(PW).href)); } catch (e) { check('playwright loads', false, `${PW}: ${e.message}`); return; }
  const browser = await chromium.launch();
  const errors = [];
  try {
    const hello = { type: 'hello', player: 'p_fix', you: 7, name: 'Rudo', street: { name: 'Jacaranda Close', code: 'fix1', practice: true, speed: 'pause' }, cards: CARDS, presets: PRESETS, houses: [1, 3, 5, 7, 9, 11].map((no) => ({ no, x: no / 12 })), k: { cap: 24, amber: 3, tripMin: 5 } };
    const open = async (w, h) => {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`${w}x${h}: ${m.text()}`); });
      page.on('pageerror', (e) => errors.push(`${w}x${h} pageerror: ${e.message}`));
      // A street code nobody else holds: the page never joins, so only injected frames reach it.
      await page.goto(`${BASE}/?practice`);
      await page.waitForFunction(() => !!window.__tripSwitch);
      return { ctx, page };
    };
    const inject = (page, view, events = []) => page.evaluate(([h, v, ev]) => {
      const T = window.__tripSwitch;
      if (!T.S.hello) T.inject(h);
      T.S.opt = [null, null, null, null];
      T.inject({ type: 'tick', view: v, events: ev });
    }, [hello, view, events]);
    const tileState = (page) => page.evaluate(() => [...document.querySelectorAll('.tile')].map((t) => ({
      look: t.dataset.look, lamp: t.dataset.lamp, thumb: t.querySelector('.track')?.dataset.thumb, pos: t.querySelector('.track')?.style.getPropertyValue('--pos'),
      track: !t.querySelector('.track').hidden, line: t.querySelector('.tile-line').textContent, tag: getComputedStyle(t.querySelector('.tag')).display !== 'none',
      bg: getComputedStyle(t).backgroundImage + getComputedStyle(t).backgroundColor, hatch: [...t.querySelectorAll('.stop')].map((s) => s.classList.contains('hatch')),
      stops: [...t.querySelectorAll('.stop')].map((s) => Math.round(s.getBoundingClientRect().width)),
    })));
    const fits = (page) => page.evaluate(() => {
      const se = document.scrollingElement;
      const out = [];
      const box = (q) => [...document.querySelectorAll(q)].filter((e) => !e.hidden && e.getClientRects().length).map((e) => e.getBoundingClientRect());
      for (const r of [...box('.tile'), ...box('#dial'), ...box('#table-line'), ...box('.bar')]) if (r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5 || r.top < -0.5) out.push(`${Math.round(r.top)}..${Math.round(r.bottom)}`);
      for (const p of document.querySelectorAll('.panel')) if (p.scrollHeight > p.clientHeight + 1 && getComputedStyle(p).visibility === 'visible') out.push(`${p.id} scrolls ${p.scrollHeight}>${p.clientHeight}`);
      return { scroll: se.scrollHeight > innerHeight || se.scrollWidth > innerWidth, out };
    });

    for (const [w, h, tag] of [[1440, 900, 'desktop'], [390, 700, 'phone']]) {
      const { ctx, page } = await open(w, h);
      // States on four tiles at once: gas, on, lost, fresh.
      await inject(page, fixture({ t: 40, load: 15, tiles: { tea: { src: 'gas', state: 'making', p: 0.5, stock: 2 }, chicken: { src: 'oven', state: 'cooking', p: 0.4 }, rice: { state: 'lost', lostAt: '17:11' } } }));
      await sleep(300);
      let ts = await tileState(page);
      check(`${tag}: thumb, lamp and fill agree on gas, on, lost and fresh`, ts[0].look === 'gas' && ts[0].thumb === 'gas' && ts[0].lamp === 'off' && ts[1].look === 'on' && ts[1].thumb === 'on' && ts[1].lamp === 'on'
        && ts[2].look === 'lost' && !ts[2].track && ts[2].line === 'Lost at 17:11' && ts[3].look === 'fresh' && !ts[3].track, JSON.stringify(ts.map((x) => [x.look, x.thumb, x.lamp, x.line])));
      check(`${tag}: every stop is 48 px or wider`, ts.every((x) => x.stops.every((s) => s === 0 || s >= 48)), ts.map((x) => x.stops.join('/')).join(' '));
      // Hot on against Hot off.
      await inject(page, fixture({ t: 99, tiles: { chicken: { src: 'oven', state: 'hot', p: 0.7, until: 119 }, rice: { state: 'hot', p: 0.6, until: 112 } } }));
      await sleep(300);
      ts = await tileState(page);
      check(`${tag}: Hot on and Hot off differ in fill, thumb and line`, ts[1].look === 'hoton' && ts[2].look === 'hotoff' && ts[1].bg !== ts[2].bg && ts[1].thumb !== ts[2].thumb
        && ts[1].line === 'Hot. Dries out at 18:59' && ts[2].line === 'Hot. Cold at 18:52', JSON.stringify([ts[1].line, ts[2].line, ts[1].thumb, ts[2].thumb]));
      // No power and the breaker.
      await inject(page, fixture({ t: 11, dark: 'trip', darkLeft: 5, tiles: { chicken: { src: 'oven', state: 'cooking', p: 0.3 }, tea: { src: null, state: 'making', p: 0.5, stock: 0 } } }), [{ id: 900001, t: 11, type: 'breaker', no: 7, cards: ['tea'] }]);
      await sleep(300);
      ts = await tileState(page);
      check(`${tag}: No power and Your breaker tripped`, ts[1].look === 'nopower' && ts[1].lamp === 'dead' && ts[1].line === 'No power. Back at 17:16' && ts[0].look === 'breaker' && ts[0].line === 'Your breaker tripped', JSON.stringify([ts[0].line, ts[1].line, ts[1].lamp]));
      // The dial label.
      await inject(page, fixture({ t: 30, load: 19.4 }));
      await sleep(200);
      const label = await page.evaluate(() => document.getElementById('dial-kw').textContent.replace(/\s+/g, ' ').trim());
      check(`${tag}: the dial prints 19.4 / 24 kW`, label.startsWith('19.4 / 24 kW'), label);
      // Hatch, the refused tap and At risk.
      const tight = fixture({ t: 30, band: 'tight', load: 22.5, tiles: { chicken: { stake: true } } });
      await inject(page, tight);
      await sleep(250);
      ts = await tileState(page);
      check(`${tag}: ON wears hatch and At risk shows while tight`, ts[1].hatch[1] === true && ts[1].tag === true, JSON.stringify([ts[1].hatch, ts[1].tag]));
      const sentBefore = await page.evaluate(() => window.__tripSwitch.S.actLog.length);
      const onStop = page.locator('.tile[data-i="1"] .stop[data-k="1"]');
      await onStop.click();
      await sleep(80);
      const note = await page.evaluate(() => document.querySelector('.tile[data-i="1"] .tile-note').textContent);
      check(`${tag}: a refused tap gives the numbers`, note === 'Needs 3.0 kW. 1.5 free.', note);
      const cover = await page.evaluate(() => {
        const t = document.querySelector('.tile[data-i="1"]');
        const n = t.querySelector('.tile-note').getBoundingClientRect();
        const l = t.querySelector('.tile-line').getBoundingClientRect();
        return n.bottom <= l.top + 0.5 || n.top >= l.bottom - 0.5 ? '' : `note ${Math.round(n.top)}..${Math.round(n.bottom)} line ${Math.round(l.top)}..${Math.round(l.bottom)}`;
      });
      check(`${tag}: the refusal note never covers the plate's line`, !cover, cover);
      const aria = await page.evaluate(() => document.querySelector('.tile[data-i="1"] .stop[data-k="1"]').getAttribute('aria-label'));
      check(`${tag}: the hatched stop still says hold to risk it`, /Hold to risk it\./.test(aria || ''), aria);
      for (let k = 0; k < 49; k++) await onStop.click({ delay: 10 });
      const tapActs = await page.evaluate((n) => window.__tripSwitch.S.actLog.slice(n), sentBefore);
      check(`${tag}: 50 taps on a hatched stop send nothing`, tapActs.length === 0, JSON.stringify(tapActs.slice(0, 3)));
      // Hold to risk, pointer: 5 of 5 with a 0.9 s hold.
      let holds = 0;
      for (let k = 0; k < 5; k++) {
        await inject(page, tight);
        await sleep(120);
        const before = await page.evaluate(() => window.__tripSwitch.S.actLog.length);
        const b = await onStop.boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await sleep(900);
        await page.mouse.up();
        await sleep(120);
        const a = await page.evaluate((n) => window.__tripSwitch.S.actLog.slice(n), before);
        if (a.length === 1 && a[0].verb === 'toggle' && a[0].card === 'chicken' && a[0].guard === false) holds++;
      }
      check(`${tag}: a 0.9 s hold lands 5 of 5 with guard false`, holds === 5, `${holds} of 5`);
      // A short press is a tap: refused, nothing sent.
      await inject(page, tight);
      await sleep(120);
      let before = await page.evaluate(() => window.__tripSwitch.S.actLog.length);
      const b = await onStop.boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down(); await sleep(250); await page.mouse.up(); await sleep(150);
      let a = await page.evaluate((n) => window.__tripSwitch.S.actLog.slice(n), before);
      check(`${tag}: a 0.25 s press sends nothing`, a.length === 0, JSON.stringify(a));
      if (tag === 'desktop') {
        // Key 2, held.
        await inject(page, tight);
        await sleep(120);
        before = await page.evaluate(() => window.__tripSwitch.S.actLog.length);
        await page.keyboard.down('2'); await sleep(850); await page.keyboard.up('2'); await sleep(100);
        a = await page.evaluate((n) => window.__tripSwitch.S.actLog.slice(n), before);
        check('desktop: holding key 2 for 0.85 s risks it', a.length === 1 && a[0].guard === false && a[0].card === 'chicken', JSON.stringify(a));
        await inject(page, tight);
        await sleep(120);
        before = await page.evaluate(() => window.__tripSwitch.S.actLog.length);
        await page.keyboard.down('2'); await sleep(120); await page.keyboard.up('2'); await sleep(100);
        a = await page.evaluate((n) => window.__tripSwitch.S.actLog.slice(n), before);
        check('desktop: a quick key 2 on a hatched switch sends nothing', a.length === 0, JSON.stringify(a));
        // A plain tap with room sends guard true, and GAS to ON is gas then toggle.
        await inject(page, fixture({ t: 30, load: 12, tiles: { rice: { src: 'gas', state: 'cooking', p: 0.2 } } }));
        await sleep(120);
        before = await page.evaluate(() => window.__tripSwitch.S.actLog.length);
        await page.click('.tile[data-i="1"] .stop[data-k="1"]');
        await page.click('.tile[data-i="2"] .stop[data-k="1"]');
        await sleep(100);
        a = await page.evaluate((n) => window.__tripSwitch.S.actLog.slice(n), before);
        check('desktop: taps send guard true; GAS to ON sends gas then toggle', a.map((x) => `${x.card}:${x.verb}:${x.guard}`).join(' ') === 'chicken:toggle:true rice:gas:true rice:toggle:true', a.map((x) => `${x.card}:${x.verb}:${x.guard}`).join(' '));
      }
      // No scroll during a dinner, at the busiest state the screen has.
      await inject(page, fixture({ t: 80, band: 'over', load: 25, guests: 8, tiles: { tea: { src: 'kettle', state: 'making', stock: 3 }, chicken: { src: 'oven', state: 'hot', until: 110, stake: true }, rice: { src: 'gas', state: 'cooking', p: 0.5 } } }));
      await sleep(300);
      const f = await fits(page);
      check(`${tag}: no scroll at ${w}x${h} during a dinner`, !f.scroll && !f.out.length, JSON.stringify(f));
      if (tag === 'phone') {
        // A long reason line wraps to two lines on a phone and keeps its last word.
        for (const [pw, ph] of [[390, 844], [360, 740], [390, 700], [375, 667]]) {
          await page.setViewportSize({ width: pw, height: ph });
          await sleep(250);
          const wrap = await page.evaluate((txt) => {
            const tt = document.getElementById('table-text');
            tt.textContent = txt;
            const tl = document.getElementById('table-line').getBoundingClientRect();
            const band = document.getElementById('band').getBoundingClientRect();
            return { clip: tt.scrollHeight > tt.clientHeight + 1, inside: tl.bottom <= innerHeight + 0.5, below: tl.top >= band.bottom - 0.5, h: Math.round(tt.clientHeight), sh: tt.scrollHeight };
          }, "The Chikwanhas moved on to the Nguyens'. The Nguyens have hot cocoa ready.");
          check(`phone: a long reason line wraps whole at ${pw}x${ph}`, !wrap.clip && wrap.inside && wrap.below, JSON.stringify(wrap));
        }
        await page.setViewportSize({ width: w, height: h });
      }
      // Results inside the screen: six ranks.
      const rv = fixture({ phase: 'results', t: 120, left: 18 });
      rv.me.tiles = rv.me.tiles.map((t) => (t.card === 'rice' ? { ...t, state: 'lost', lostAt: '18:46' } : t));
      const results = { dinner: 1, street: 'Jacaranda Close', fed: 24, total: 24, line: 'Jacaranda Close fed 24 of 24.', trips: [],
        houses: rv.houses.map((h, i) => ({ no: h.no, name: h.name, human: !!h.human, guests: 4, fed: 4, per: 5, score: 40 - i * 4, rank: i + 1,
          plate: [{ card: 'chicken', state: 'hot', pts: 2 }, { card: 'rice', state: h.no === 7 ? 'lost' : 'hot', pts: 0 }, { card: 'coleslaw', state: 'fresh', pts: 2 }] })) };
      await page.evaluate(([v, r]) => { window.__tripSwitch.inject({ type: 'results', results: r }); window.__tripSwitch.inject({ type: 'tick', view: v, events: [] }); }, [rv, results]);
      await sleep(400);
      const res = await page.evaluate(() => {
        const rows = [...document.querySelectorAll('#res-houses li')].map((li) => li.getBoundingClientRect());
        const again = document.getElementById('again').getBoundingClientRect();
        const se = document.scrollingElement;
        return { n: rows.length, inside: rows.every((r) => r.bottom <= innerHeight && r.top >= 0), again: again.bottom <= innerHeight, scroll: se.scrollHeight > innerHeight,
          plate: [...document.querySelectorAll('#res-plate li')].map((li) => li.textContent).join(' | ') };
      });
      check(`${tag}: six ranks and Cook again inside ${w}x${h}`, res.n === 6 && res.inside && res.again && !res.scroll, JSON.stringify(res));
      check(`${tag}: the lost plate reads Lost at 18:46 on the results`, /Rice\s*Lost at 18:46/.test(res.plate), res.plate);
      await ctx.close();
    }
    check('browser: 0 console errors', !errors.length, errors.slice(0, 4).join(' || '));
  } finally {
    await browser.close();
  }
}

// ---------------------------------------------------------------------------------------------
try {
  check('dev server comes up on ' + PORT, await waitUp());
  const root = await fetch(`${BASE}/`);
  const html = await root.text();
  check('/ is 200 text/html', root.status === 200 && /text\/html/.test(root.headers.get('content-type')), `${root.status} ${root.headers.get('content-type')}`);
  const local = [...html.matchAll(/(?:src|href)="([^"#?][^"]*)"/g)].map((m) => m[1]).filter((u) => !/^https?:/.test(u));
  const dyn = [...APP.matchAll(/import\(['"]\.\/([^'"]+)['"]\)|from ['"]\.\/([^'"]+)['"]/g)].map((m) => m[1] || m[2]);
  const TYPES = { '.js': /text\/javascript/, '.css': /text\/css/, '.svg': /image\/svg\+xml/, '.html': /text\/html/ };
  for (const a of [...new Set([...local, ...dyn])]) {
    const r = await fetch(`${BASE}/${a}`);
    const ct = r.headers.get('content-type') || '';
    const want = TYPES[path.extname(a)];
    const body = await r.arrayBuffer();
    check(`asset ${a}`, r.status === 200 && (!want || want.test(ct)) && body.byteLength > 0, `${r.status} ${ct} ${body.byteLength} B`);
  }
  const sj = await (await fetch(`${BASE}/api/stats`)).json();
  check('/api/stats is JSON', 'kitchens' in sj && 'awakeSec' in sj, Object.keys(sj).join(','));
  const pk = await fetch(`${BASE}/api/peek`);
  const pj = pk.ok ? await pk.json() : null;
  check('/api/peek feeds the live title', !!pj && typeof pj.code === 'string' && /^\d\d:\d\d$/.test(pj.clock) && Array.isArray(pj.houses) && pj.houses.length === 6, pj ? Object.keys(pj).join(',') : pk.status);

  for (const f of [...readdirSync(PUB).filter((x) => x.endsWith('.js')), ...(existsSync(path.join(PUB, 'vendor')) ? readdirSync(path.join(PUB, 'vendor')).filter((x) => x.endsWith('.js')).map((x) => `vendor/${x}`) : [])]) {
    let ok = true;
    let msg = '';
    try { execFileSync(process.execPath, ['--check', path.join(PUB, f)], { stdio: 'pipe' }); } catch (e) { ok = false; msg = String(e.stderr).split('\n')[0]; }
    check(`node --check public/${f}`, ok, msg);
  }

  const appEvents = casesIn(APP, 'onEvent');
  const sceneEvents = casesIn(SCENE, 'onEvent');
  const appUnknown = appEvents.filter((x) => !emitted.has(x));
  check('every event app.js handles is emitted by the engine', !appUnknown.length, appUnknown.join(', ') || appEvents.join(' '));
  const sceneUnknown = sceneEvents.filter((x) => !emitted.has(x));
  check('every event scene.js handles is emitted by the engine', !sceneUnknown.length, sceneUnknown.join(', ') || sceneEvents.join(' '));
  check('app.js handles the lost and breaker events', appEvents.includes('lost') && appEvents.includes('breaker'));
  // Every quoted word inside an sfx(...) call, except the ones a ternary compares against.
  const sfxNames = [...new Set([...APP.matchAll(/\bsfx\(([^;]*?)\);/g)].flatMap((m) => [...m[1].matchAll(/(===?\s*)?'([a-zA-Z]+)'/g)].filter((x) => !x[1]).map((x) => x[2])))];
  const offContract = sfxNames.filter((x) => !SOUNDS.includes(x));
  check('every sound app.js plays is a contract name', !offContract.length && sfxNames.length > 0, offContract.join(', ') || sfxNames.join(' '));
  for (const want of ['on', 'off', 'refuse', 'riskFill', 'trip', 'lost', 'restore', 'kettleDone', 'bell', 'tick']) check(`app.js plays the ${want} sound`, sfxNames.includes(want));
  const audioHas = (n) => new RegExp(`\\b${n}\\s*\\(d, t|['"]${n}['"]|\\b${n}:`).test(AUDIO);
  const notYet = SOUNDS.filter((n) => !audioHas(n));
  if (notYet.length) info('sounds audio.js does not define yet (silent no-ops)', notYet.join(', '));
  check('app.js calls audio.setLoad', /callAudio\('setLoad'/.test(APP));

  // Copy in every public file.
  const files = [...readdirSync(PUB).filter((x) => /\.(js|html|css)$/.test(x)), ...(existsSync(path.join(PUB, 'vendor')) ? readdirSync(path.join(PUB, 'vendor')).map((x) => `vendor/${x}`) : [])];
  const hits = [];
  for (const f of files) {
    const lines = readFileSync(path.join(PUB, f), 'utf8').split('\n');
    lines.forEach((l, i) => { if (BAD.test(l)) hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 70)}`); });
  }
  check('public/ has no dash and none of the banned words', !hits.length, hits.slice(0, 4).join(' || '));
  const CSS = readFileSync(path.join(PUB, 'style.css'), 'utf8');
  const bareSteam = [...CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(^|[{},]\s*)(\.steam\b[^{,]*)/g)].map((m) => m[2].trim());
  check('style.css has no selector that starts with a bare .steam', !bareSteam.length, bareSteam.join(' | '));
  const HTML = readFileSync(path.join(PUB, 'index.html'), 'utf8');
  check('the cut UI is gone from index.html', !/id="(hold|nextup|menu-panel|live-pill|ticker|truth-title|share|gauge-words)"/.test(HTML) && /id="dinner-zw"/.test(HTML) && /id="dinner-us"/.test(HTML));

  // The pure switch functions.
  const E = await import(pathToFileURL(path.join(ROOT, 'netlify', 'server', 'engine.mjs')).href);
  CARDS = E.cardList();
  PRESETS = E.PRESETS || {};
  for (const c of CARDS) S.cards[c.id] = c;
  libraryChecks();

  // One practice dinner over the socket.
  const r = await play();
  check('the practice dinner ran to Cook again', r.why === 'done', `${r.why}, ${r.frames} frames, phases ${r.phases.join(' ')}`);
  check('one click to 17:00 within 1 s', !!r.firstEvening && r.firstEvening.t <= 1 && r.firstEvening.ms < 1000, JSON.stringify(r.firstEvening));
  check('the hold verb is gone', r.holdAck && r.holdAck.ok === false && /Unknown verb/.test(r.holdAck.reason || ''), JSON.stringify(r.holdAck));
  const acted = [...r.sent.keys()];
  check('every act got an ack', acted.length > 0 && acted.every((k) => r.acks.has(k)), `${acted.length} acts, ${r.acks.size} acks, ${r.risk} risk answers`);
  check('a hold to risk trips the street and loses a plate', !!r.myTrip && !!r.myLost && r.myTrip.lost === r.myLost.card, JSON.stringify({ trip: r.myTrip && { card: r.myTrip.card, lost: r.myTrip.lost }, lost: r.myLost }));
  check('the lost plate shows on its tile with lostAt', !!r.lostTile && r.lostTile.state === 'lost' && /^\d\d:\d\d$/.test(r.lostTile.lostAt || ''), JSON.stringify(r.lostTile));
  check('results arrived for dinner 1', r.results.length >= 1 && r.results[0].houses?.length === 6, r.results.map((x) => x.line).join(' | '));
  check('Cook again on a mixed table cooks it', r.dinner2?.menu?.join() === 'cocoa,turkey,mac,cranberry', JSON.stringify(r.dinner2));
  console.log(`     tile looks seen: ${[...seenLooks].join(' ')}`);
  console.log(`     tile lines seen: ${[...lineTexts].slice(0, 30).join(' | ')}`);
  for (const name of ['view matches the v3 contract', 'the view carries no shed, hold or inrush', 'houses[].kw is a live kW number', 'houses[].kw is 0 while dark', 'houses[].lost lists card ids',
    'tiles[].srcs lists sources in track order', 'tiles[].stake is true or absent', 'a lost tile carries lostAt', 'every tile renders a clean line', 'every stop has a label', 'the table line renders',
    'events carry ids', 'no event id arrives twice', 'no hold, shed or surge events', 'events carry their contract fields', 'frames are JSON', 'server strings keep the copy rules']) {
    const p = problems.get(name);
    check(name, !p, p ? p.join(' || ') : '');
  }

  await browserChecks();
  check('the dev server wrote nothing to stderr', !stderr.trim(), stderr.trim().split('\n')[0]);
} catch (e) {
  check('the check ran', false, e.stack);
} finally {
  kill();
}
console.log(`\n${pass} passed, ${fail} failed, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (fail) console.log(`Failed: ${failures.join('; ')}`);
process.exit(fail ? 1 : 0);
