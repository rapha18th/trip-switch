// Trip Switch v3 engine. One street, six houses, one transformer, ten guest groups.
// Pure and deterministic: no Math.random, no Date, no I/O. All randomness comes from seeded
// generators whose state lives inside the street object, so a street is plain JSON.
// Time: t = game minutes after 17:00 (0 to 120). 1 game minute = 1 real second.
// v3 (V3_BRIEF.md): no scheduled cut, no hold verb, no restore surge. A trip drops the blamed
// house's breaker and costs it one plate for the night.

import { SOURCES, CARD, CARDS, PRESETS, need, isKeeps, isPoweredWelcome, cardList } from './cards.mjs';

export { CARDS, CARD, SOURCES, PRESETS, cardList };
export const ENGINE_VERSION = 3;

// ---------------------------------------------------------------------------------------------
// Constants. Tuned by tools/sim.mjs; every change is logged in BALANCE.md.
export const K = {
  cap: 24, // transformer cap, kW
  floor: 4.0, // "rest of the Close" (shops, street lights), kW, live grid only, all night
  base: 0.5, // per house, live grid only (v3: was 0.4; BALANCE step 27)
  amber: 3, // the tight band: the last 3 kW below the cap
  tripMin: 5, // minutes of dark after a trip
  gasBottle: 40, // ring-minutes per house per evening
  tellMin: 3, // a bot's roof flickers this long before it switches on tellKw or more
  tellKw: 2.2,
  rewarmMin: 3,
  riskMin: 10, // Gate E: 5 game min was 5 real seconds, too short for a human (BALANCE step 15)
  topupSpare: 4, // the topup cue keeps a kettle welcome at seated + walking + 4
  topupBefore: 110, // no topup cue from 18:50
  topupGas: 0, // 1: near the line, the topup cue offers the gas ring instead of the kettle (measured in BALANCE step 24, off)
  topupGasKeep: 12, // and only while the bottle keeps two batches (12 ring-minutes) back
  topupRoom: 6, // v3: the topup cue waits until the pot has room for 6 servings (a pot is 12)
  sideLead: 9, // startSide shows from startBy - 9, straight after any risk cue while the street has room (Gate G, BALANCE step 21)
  passedMin: 6, // me.passed shows for 6 game minutes
  tripPen: 0, // v3: a trip costs a plate instead of points. results().houses[].pen stays, always 0.
  blameShow: 10, // view only: houses[].blame marks the blamed house this many minutes. No effect on guests.
  stageFrom: 10, // a human's first dinner: the Millers trip the street between 17:10 and 17:13
  stageTo: 13,
  lateRush: 100, // the Millers warm everything at once near 18:40 (jitter 3); 0 turns it off (BALANCE step 29)
  seats: 8,
  hearts: 3,
  firstRound: 5,
  roundGap: 15,
  retry: 5,
  hungerFrom: 30,
  hungerEvery: 10,
  hungerProgress: 10,
  coldStoveAt: 60,
  coldStoveProgress: 10,
  lateExempt: 30,
  poachMargin: 4,
  turnMargin: 3,
  threshold: 2,
  moveCap: 2,
  waitMin: 5,
  maxWaits: 2,
  walkMin: 3,
  cousinsMult: 1,
  hungry: -2,
  leanZW: 0.6,
  maxKeepsSides: 1, // engine rule added in Gate A: at most one no-power side per menu
  menuSec: 20,
  resultsSec: 20,
  bubbleSec: 3,
  // bots
  pileOn: 13, // the greedy house decides at 17:13 (jitter 3), its roof flickers, it switches 3 min later
  jitter: 3,
  normalSkip: 0.3,
  normalBlind: 0.03,
  botSpare: 2, // bots remake a powered welcome when stock < seated guests + botSpare
  normalTol: 0, // DESIGN start value 0.2; at 0.2 the quantised loads hit the window on most restores
  carefulMargin: 0.5,
  mainFinish: 100, // generic planner: mains done near 18:40
  sideFinish: 111, // generic planner: sides done near 18:51
  end: 120,
};

export const HOUSE_NOS = [1, 3, 5, 7, 9, 11];
export const houseX = (no) => +(no / 12).toFixed(4);
export const clock = (t) => {
  const m = 17 * 60 + Math.max(0, Math.round(t));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

// The five neighbours and the bot that sits at No. 7 when no human does.
// plan: card -> start minute (or 'pile' for the greedy pile-on). src: card -> source override.
// keep: dishes a normal bot keeps on the heat (and on through the dark).
export const NEIGHBOURS = {
  1: { name: 'Gogo Moyo', at: "Gogo Moyo's", style: 'careful', menu: ['tea', 'roadrunner', 'rice', 'coleslaw'],
    src: { tea: 'gas' }, plan: { roadrunner: 0, rice: 91 }, keep: [], line: 'There is always tea at Gogo\'s.' },
  3: { name: 'The Nguyens', at: "the Nguyens'", style: 'normal', menu: ['cocoa', 'turkey', 'mac', 'rice'],
    src: {}, plan: { turkey: 0, mac: 86, rice: 91 }, keep: ['turkey'], line: '' },
  5: { name: 'The Garcias', at: "the Garcias'", style: 'normal', menu: ['crush', 'chicken', 'sadza', 'muriwo'],
    src: {}, plan: { chicken: 4, sadza: 96, muriwo: 101 }, keep: ['chicken'], lazyWelcome: 20, line: '' },
  7: { name: 'The Okafors', at: "the Okafors'", style: 'normal', menu: ['tea', 'chicken', 'rice', 'coleslaw'],
    src: {}, plan: { chicken: 3, rice: 91 }, keep: ['chicken'], line: '' },
  9: { name: 'The Millers', at: "the Millers'", style: 'greedy', menu: ['cocoa', 'ham', 'mash', 'cranberry'],
    src: {}, plan: { ham: 'pile', mash: 'pile' }, welcomeFrom: 'pile', keep: ['ham'], line: 'Sorry, that was us.' },
  11: { name: 'Mai Tendai', at: "Mai Tendai's", style: 'careful', menu: ['tea', 'chicken', 'rice', 'coleslaw'],
    src: {}, plan: { chicken: 3, rice: 91 }, keep: [], poacher: true, line: '' },
};

export const STREET_NAMES = ['Jacaranda Close', 'Holly Lane', 'Cedar Lane', 'Juniper Court'];

// Guests: 24 in 10 groups. t = arrival minute after 17:00.
export const WAVES = [
  { t: 7, size: 2, crav: 'Warm', wave: 'A' }, { t: 10, size: 3, crav: 'Warm', wave: 'A' },
  { t: 13, size: 2, crav: 'Warm', wave: 'A' }, { t: 16, size: 3, crav: 'Warm', wave: 'A' },
  { t: 40, size: 2, crav: 'Sweet', wave: 'B' }, { t: 43, size: 2, crav: 'Sweet', wave: 'B' },
  { t: 46, size: 3, crav: 'Sweet', wave: 'B' },
  { t: 70, size: 3, crav: 'Feast', wave: 'C' }, { t: 74, size: 2, crav: 'Feast', wave: 'C' },
  { t: 78, size: 2, crav: 'Feast', wave: 'C' },
];
// Guest families: one mixed pool. A family's name says nothing about what it likes to eat.
export const GUEST_NAMES = ['Ncube', 'Mlambo', 'Sithole', 'Banda', 'Shumba', 'Walsh', 'Parker', 'Brooks', 'Kim', 'Rossi',
  'Haddad', 'Silva', 'Novak', "O'Brien"];
const ORIGINS = ['London', 'Joburg', 'Dallas', 'Toronto'];
const plural = (n) => `The ${n}${/(s|sh|ch|x)$/.test(n) ? 'es' : 's'}`;

// ---------------------------------------------------------------------------------------------
// Seeded randomness (mulberry32), state kept on the owner object as `rs`.
function nextRand(o) {
  o.rs = (o.rs + 0x6d2b79f5) >>> 0;
  let x = o.rs;
  x = Math.imul(x ^ (x >>> 15), x | 1);
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}
// 32-bit seed from several integers.
function seed32(...xs) {
  let h = 2166136261 >>> 0;
  for (const x of xs) {
    h ^= x >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 16;
  }
  return h >>> 0;
}
// A float in [0, 1) from several integers (the seeded coin).
const hash = (...xs) => nextRand({ rs: seed32(...xs) });
const jit = (o, j) => Math.round((nextRand(o) * 2 - 1) * j);

// ---------------------------------------------------------------------------------------------
// Street lifecycle

export function newStreet({ seed = 1, name = STREET_NAMES[0], code = '', firstDinnerHumans = true, practice = false, k = {} } = {}) {
  const s = {
    v: ENGINE_VERSION, seed: seed >>> 0, name, code, practice, firstDinnerHumans,
    k: { ...K, ...k },
    phase: 'menu', left: 0, t: 0, dinner: 0,
    houses: HOUSE_NOS.map((no) => ({
      no, x: houseX(no), human: false, player: null, pname: null, firstDinner: false, dinners: 0,
      ready: false, lastMenu: null,
    })),
    groups: [], darkUntil: -1, wasDark: false, trips: [],
    bubbleQ: [], bubble: null, evId: 0, ev: [], result: null,
  };
  resetDinner(s);
  return s;
}

function resetDinner(s) {
  const k = s.k;
  s.dinner += 1;
  s.rs = seed32(s.seed, s.dinner, 0x51ed);
  s.phase = 'menu'; s.left = k.menuSec; s.t = 0;
  s.darkUntil = -1; s.wasDark = false; s.trips = []; s.nextHunger = k.hungerFrom;
  s.bubbleQ = []; s.bubble = null; s.result = null;
  for (const h of s.houses) {
    const nb = NEIGHBOURS[h.no];
    h.rs = seed32(s.seed, s.dinner, h.no);
    h.style = nb.style; h.blamed = 0; h.blameUntil = -1; h.tellUntil = -1; h.pending = [];
    h.gas = k.gasBottle; h.coldStove = false; h.coldExemptUntil = -1; h.finished = false;
    h.ready = false; h.saidSorry = false; h.passed = null; h.gasPick = false; h.lost = []; h.boils = 0;
    if (!h.human) { h.name = nb.name; h.at = nb.at; h.menu = [...nb.menu]; }
    else { h.menu = h.lastMenu ? [...h.lastMenu] : [...PRESETS.zw.cards]; }
    h.dishes = {};
  }
  // Guests for this dinner. Names come from one mixed pool; the lean picks the favourite.
  const g = { rs: seed32(s.seed, s.dinner, 0x9e37) };
  const pool = [...GUEST_NAMES];
  const firstEnd = nextRand(g) < 0.5 ? 0 : 1;
  s.groups = WAVES.map((w, i) => {
    const lean = nextRand(g) < k.leanZW ? 'ZW' : 'US';
    const sur = pool.splice(Math.floor(nextRand(g) * pool.length), 1)[0];
    const favs = CARDS.filter((c) => c.cuisine === lean);
    const fav = favs[Math.floor(nextRand(g) * favs.length)].id;
    // Cousins come from out of town.
    const ro = w.wave === 'C' ? nextRand(g) : 0;
    const origin = w.wave === 'C' ? ORIGINS[Math.floor(ro * ORIGINS.length)] : null;
    const end = (firstEnd + i) % 2;
    return {
      id: i + 1, name: plural(sur), size: w.size, crav: w.crav, wave: w.wave, fav, lean, origin,
      at: w.t, end, state: 'due', house: null, target: null, hearts: k.hearts, nextRound: 0,
      x0: end, x1: end, t0: 0, moves: 0, waits: 0, waitUntil: 0, left: [], seatedEver: false,
      lastLoss: null, why: null, goneAt: -1,
    };
  });
}

// Seat a human in a house (menu phase, or a takeover mid-evening). Returns an error string or null.
export function seatHuman(s, no, playerId, opts = {}) {
  const h = house(s, no);
  if (!h) return 'No such house.';
  if (h.human && h.player !== playerId) return 'That house is taken.';
  const wasBot = !h.human;
  h.human = true; h.player = playerId; h.pname = opts.name || 'You';
  h.name = h.pname; h.at = `${h.pname}'s`;
  h.dinners = opts.dinners ?? h.dinners ?? 0;
  h.firstDinner = opts.firstDinner ?? (s.firstDinnerHumans && h.dinners === 0);
  if (opts.lastMenu) h.lastMenu = [...opts.lastMenu];
  if (s.phase === 'menu') {
    h.menu = h.lastMenu ? [...h.lastMenu] : [...PRESETS.zw.cards];
    h.ready = false;
  } else if (s.phase === 'evening' && wasBot) {
    h.pending = []; h.tellUntil = -1;
    h.coldExemptUntil = s.t + s.k.lateExempt;
    say(s, { no, text: 'Over to you.' });
  }
  return null;
}

// A human leaves for good: a bot takes the house with a plan for its current menu.
export function unseatHuman(s, no) {
  const h = house(s, no);
  if (!h || !h.human) return;
  h.human = false; h.player = null; h.ready = false; h.firstDinner = false;
  const nb = NEIGHBOURS[h.no];
  h.name = nb.name; h.at = nb.at; h.style = 'normal';
  if (s.phase === 'evening') h.brain = genericBrain(s, h, 'normal');
}

// Set a human's menu: a preset id ('zw', 'us') or four card ids. Menu phase only.
export function setMenu(s, no, cards) {
  const h = house(s, no);
  if (!h || !h.human) return 'Not your house.';
  if (s.phase !== 'menu') return 'The menu is closed.';
  let list;
  if (typeof cards === 'string') {
    const id = PRESET_ALIAS[cards] ?? cards;
    if (!PRESETS[id]) return 'No such table.';
    list = [...PRESETS[id].cards];
  } else {
    if (h.firstDinner && s.k.firstDinnerPresetsOnly !== false) {
      const p = Object.values(PRESETS).find((p) => same(p.cards, cards));
      if (!p) return 'Mix your own opens after your first dinner.';
    }
    const err = checkMenu(s, cards);
    if (err) return err;
    list = [...cards];
  }
  h.menu = list; h.lastMenu = [...list];
  return null;
}
// v3 preset names by dish: 'chicken' is the roast chicken dinner ('zw'), 'ham' the glazed ham dinner ('us').
const PRESET_ALIAS = { chicken: 'zw', ham: 'us' };
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

export function checkMenu(s, cards) {
  if (!Array.isArray(cards) || cards.length !== 4) return 'Pick four cards.';
  const cs = cards.map((id) => CARD[id]);
  if (cs.some((c) => !c)) return 'No such card.';
  if (new Set(cards).size !== 4) return 'Pick four different cards.';
  const n = (slot) => cs.filter((c) => c.slot === slot).length;
  if (n('welcome') !== 1 || n('main') !== 1 || n('side') !== 2) return 'One welcome, one main, two sides.';
  if (cs.filter(isKeeps).length > s.k.maxKeepsSides) return 'Only one no-power side.';
  return null;
}

// Menu phase: a human is ready. When every human on the street is ready, the evening starts.
export function ready(s, no) {
  const h = house(s, no);
  if (!h || !h.human || s.phase !== 'menu') return 'Not now.';
  h.ready = true;
  if (s.houses.filter((x) => x.human).every((x) => x.ready)) startEvening(s);
  return null;
}

export function startEvening(s) {
  if (s.phase !== 'menu') return;
  s.phase = 'evening'; s.t = 0; s.left = s.k.end;
  for (const h of s.houses) {
    // Order the menu: welcome, main, side, side.
    h.menu = ['welcome', 'main', 'side'].flatMap((slot) => h.menu.filter((id) => CARD[id].slot === slot));
    h.dishes = {};
    for (const id of h.menu) {
      const c = CARD[id];
      h.dishes[id] = c.slot === 'welcome'
        ? { id, src: null, prog: 0, stock: 0, left: c.total, made: 0 }
        : { id, src: null, prog: 0, done: isKeeps(c), onHeat: 0, offHeat: 0, cold: false, warm: 0, spoiled: null, lost: false, lostAt: -1 };
    }
    h.lost = [];
    h.brain = h.human ? null : neighbourBrain(s, h);
  }
  emit(s, { type: 'phase', phase: 'evening' });
}

// ---------------------------------------------------------------------------------------------
// Helpers

export const house = (s, no) => s.houses.find((h) => h.no === no);
const welcomeOf = (h) => h.dishes[h.menu[0]];
const mainOf = (h) => h.dishes[h.menu[1]];
const sidesOf = (h) => [h.dishes[h.menu[2]], h.dishes[h.menu[3]]];
export const isDark = (s, t = s.t) => t < s.darkUntil;
export const isLive = (s) => s.phase === 'evening' && !isDark(s);

function emit(s, e) {
  s.evId += 1;
  const ev = { id: s.evId, t: s.t, ...e };
  s.ev.push(ev);
  return ev;
}
function say(s, b) {
  // One bubble at a time street-wide. Keep the queue short so lines stay timely.
  if (s.bubbleQ.length >= 2) s.bubbleQ.shift();
  s.bubbleQ.push(b);
}

export function seated(s, h) {
  let n = 0;
  for (const g of s.groups) if (g.house === h.no && isSeatedState(g.state)) n += g.size;
  return n;
}
const isSeatedState = (st) => st === 'seated' || st === 'restless' || st === 'leaving';
const groupsAt = (s, h) => s.groups.filter((g) => g.house === h.no && isSeatedState(g.state));

export function houseLoad(s, h) {
  if (isDark(s) || s.phase !== 'evening') return 0;
  return s.k.base + applianceKw(h);
}
// A house's electric appliances that are switched on, kW. No base load, no floor.
function applianceKw(h) {
  let kw = 0;
  for (const d of Object.values(h.dishes)) if (d.src && SOURCES[d.src].electric) kw += SOURCES[d.src].kw;
  return kw;
}
export function streetLoad(s) {
  if (isDark(s) || s.phase !== 'evening') return 0;
  return floorAt(s) + s.houses.reduce((a, h) => a + houseLoad(s, h), 0);
}
export const floorAt = (s) => s.k.floor;
const r1 = (x) => Math.round(x * 10) / 10;

function used(h, src) {
  let n = 0;
  for (const d of Object.values(h.dishes)) if (d.src === src) n += 1;
  return n;
}

function dishState(s, h, d) {
  const c = CARD[d.id];
  if (c.slot === 'welcome') {
    if (d.src) return 'making';
    if (d.stock > 0) return 'stocked';
    if (d.left === 0) return 'out';
    return 'empty';
  }
  if (d.lost) return 'lost';
  if (isKeeps(c)) return 'fresh';
  if (!d.done) return d.prog > 0 || d.src ? 'cooking' : 'raw';
  if (d.spoiled) return d.spoiled; // 'burnt' or 'dried'
  if (d.cold) return 'cold';
  const onHeat = poweredNow(s, h, d);
  const left = onHeat ? c.hold - heatUsed(d) : c.hold - d.offHeat;
  return left <= s.k.riskMin ? 'risk' : 'hot';
}
// Minutes of the hold a finished dish has used on the heat. Rest gives them back.
const heatUsed = (d) => Math.max(0, d.onHeat - d.offHeat);
function poweredNow(s, h, d) {
  if (!d.src) return false;
  if (d.src === 'none') return true;
  if (d.src === 'gas') return h.gas > 0;
  return !isDark(s);
}
// Ready now, for the favourite term: a welcome with stock for the group, or a dish Hot or Fresh.
function readyNow(s, h, id, size) {
  const d = h.dishes[id];
  if (!d) return false;
  const c = CARD[id];
  if (c.slot === 'welcome') return d.stock >= size;
  const st = dishState(s, h, d);
  return st === 'hot' || st === 'risk' || st === 'fresh';
}
function smells(s, h) {
  const d = mainOf(h);
  if (!d || d.lost) return false;
  const c = CARD[d.id];
  if (!d.done) return poweredNow(s, h, d) && d.prog >= need(c) / 2;
  const st = dishState(s, h, d);
  return st === 'hot' || st === 'risk';
}

// pull(h, g) = welcome + smell + favourite (v3: no blame term; a trip costs a plate instead).
// No crowd term (BALANCE step 32): seated guests never pull more guests. `crowd` stays in the result, always 0.
// A lost dish is off the menu for the favourite term. `blame` stays in the result, always 0.
export function pull(s, h, g) {
  let welcome = 0, smell = 0, fav = 0;
  const blame = 0;
  const w = welcomeOf(h);
  if (w && w.stock >= g.size) {
    const c = CARD[w.id];
    welcome = c.base + (c.tag === g.crav ? 1 : 0);
  }
  if (smells(s, h)) smell = CARD[h.menu[1]].smell + (g.crav === 'Feast' ? 1 : 0);
  if (h.menu.includes(g.fav) && !h.dishes[g.fav]?.lost) fav = readyNow(s, h, g.fav, g.size) ? 2 : 1;
  const crowd = 0;
  return { total: welcome + smell + fav + crowd, welcome, smell, fav, crowd, blame };
}

function eligible(s, h, g) {
  if (g.left.includes(h.no)) return false;
  if (h.coldStove && s.t >= h.coldExemptUntil) return false;
  const here = g.house === h.no && isSeatedState(g.state) ? g.size : 0;
  return s.k.seats - seated(s, h) + here >= g.size;
}

// Best eligible house for a group, or null. Ties: a first-dinner human, then fewer seated guests,
// then a seeded coin per group.
function choose(s, g, exclude = null) {
  let best = null;
  for (const h of s.houses) {
    if (h.no === exclude || !eligible(s, h, g)) continue;
    const p = pull(s, h, g);
    const cand = { h, p, fd: h.human && h.firstDinner ? 1 : 0, seat: seated(s, h), coin: hash(s.seed, s.dinner, g.id, h.no) };
    if (!best || better(cand, best)) best = cand;
  }
  return best;
}
function better(a, b) {
  if (a.p.total !== b.p.total) return a.p.total > b.p.total;
  if (a.fd !== b.fd) return a.fd > b.fd;
  if (a.seat !== b.seat) return a.seat < b.seat;
  return a.coin > b.coin;
}
// The term that carried a choice, for the reason line.
function topTerm(p) {
  const terms = [['welcome', p.welcome], ['smell', p.smell], ['fav', p.fav]];
  terms.sort((a, b) => b[1] - a[1]);
  return terms[0][1] > 0 ? terms[0][0] : 'welcome';
}

// ---------------------------------------------------------------------------------------------
// Switching

// Put dish `id` of house h on `src` (or off with src = null). Applies the trip rule.
// Returns null or an error string.
// Why dish d cannot go on src right now, or null. Shared by setSrc and act's guard, so a tap that
// would be refused anyway ('Full.', 'Hotplate busy.') never answers 'risk'.
function refuse(h, d, c, src) {
  if (!c.sources.some((x) => x.src === src)) return `${c.name} cannot go on the ${SOURCES[src].label.toLowerCase()}.`;
  if (src === 'gas' && h.gas <= 0) return 'The gas bottle is empty.';
  if (used(h, src) >= SOURCES[src].slots) return `${SOURCES[src].label} busy.`;
  if (c.slot === 'welcome') {
    if (d.stock >= c.cap) return 'Full.';
    if (d.left === 0) return 'All gone.';
  } else if (d.lost) return 'Lost.';
  else if (d.spoiled) return c.spoil === 'burns' ? 'Burnt.' : 'Dried out.';
  return null;
}
function setSrc(s, h, id, src, who = 'human') {
  const d = h.dishes[id];
  const c = CARD[id];
  if (!d) return 'Not on your menu.';
  if (src === d.src) return null;
  if (src !== null) {
    const no = refuse(h, d, c, src);
    if (no) return no;
  }
  const was = d.src;
  d.src = src;
  if (src && SOURCES[src].electric && !(was && SOURCES[was].electric) && isLive(s) && streetLoad(s) > s.k.cap + 1e-9) {
    trip(s, h, { card: id, src, who });
  }
  return null;
}

// The plate a trip by house h would take right now (brief section 6): the main or a powered side,
// not lost yet, with the most progress. A finished dish counts as full. Ties go to the main, then
// the first side. Welcome cards and no-power sides are never lost. null when nothing is left.
export function stakeOf(h) {
  let best = null, bp = -1;
  for (const id of h.menu.slice(1)) {
    const d = h.dishes[id];
    if (!d || d.lost || isKeeps(CARD[id])) continue;
    const p = d.done ? 1 : Math.min(1, d.prog / need(CARD[id]));
    if (p > bp + 1e-9) { best = id; bp = p; }
  }
  return best;
}

// A switch-on took the live street over the cap. The street goes dark for tripMin minutes. The
// blamed house's breaker drops (its electric switches snap off; other houses keep theirs and
// resume on restore), and it loses one plate for the night. No points, no hearts, no pull.
function trip(s, h, extra = {}) {
  const k = s.k;
  const load = r1(streetLoad(s));
  s.darkUntil = s.t + k.tripMin;
  h.blamed += 1;
  h.blameUntil = s.t + k.blameShow;
  const cards = [];
  for (const d of Object.values(h.dishes)) if (d.src && SOURCES[d.src].electric) { d.src = null; cards.push(d.id); }
  h.pending = [];
  const lostId = stakeOf(h);
  if (lostId) {
    const d = h.dishes[lostId];
    d.lost = true; d.lostAt = s.t; d.src = null;
    h.lost.push(lostId);
  }
  s.trips.push({ t: s.t, no: h.no, why: 'switch', load, lost: lostId });
  const at = clock(s.t);
  emit(s, { type: 'trip', no: h.no, kind: 'switch', why: 'switch', who: h.name, load, cap: k.cap, until: s.darkUntil,
    card: extra.card ?? null, src: extra.src ?? null, at, lost: lostId,
    headline: lostId ? `${s.name} tripped. ${h.name} lost the ${CARD[lostId].want}.` : `${s.name} tripped. ${h.name}.` });
  if (lostId) emit(s, { type: 'lost', no: h.no, card: lostId, name: h.name, at });
  emit(s, { type: 'breaker', no: h.no, cards });
  if (h.style === 'greedy') {
    h.style = 'normal';
    if (h.brain) h.brain.style = 'normal';
    if (!h.saidSorry) { h.saidSorry = true; say(s, { no: h.no, text: 'Sorry, that was us.' }); }
  }
}

// Power is back. Every appliance still switched on draws again at its own rate. No surge rule:
// only a switch-on can trip the street.
function restore(s) {
  emit(s, { type: 'restore', load: r1(streetLoad(s)), after: 'trip' });
}

// ---------------------------------------------------------------------------------------------
// Player verbs

// action: { verb: 'toggle' | 'make' | 'gas', card, guard? }
// guard: true on a plain tap. If the switch would trip the street, nothing happens and the
// reply is { ok: false, reason: 'risk' }. After a 0.7 s hold the client sends the same act with
// guard false, which may trip the street.
export function act(s, no, action = {}) {
  const mark = s.ev.length;
  const h = house(s, no);
  const res = (ok, reason) => ({ ok, reason: reason ?? null, events: s.ev.splice(mark) });
  if (!h || !h.human) return res(false, 'Not your house.');
  if (s.phase !== 'evening') return res(false, 'Not now.');
  const { verb, card, guard } = action;
  if (verb !== 'toggle' && verb !== 'make' && verb !== 'gas') return res(false, 'Unknown verb.');
  const d = h.dishes[card];
  if (!d) return res(false, 'Not on your menu.');
  const c = CARD[card];
  if (isKeeps(c)) return res(false, 'Keeps all night.');
  if (d.lost) return res(false, 'Lost.');
  let src;
  if (verb === 'toggle' || verb === 'make') src = d.src ? null : c.sources[0].src;
  else if (verb === 'gas') {
    if (!c.sources.some((x) => x.src === 'gas')) return res(false, 'No gas for this one.');
    src = d.src === 'gas' ? null : 'gas';
  } else return res(false, 'Unknown verb.');
  if (src && src !== d.src) {
    const no = refuse(h, d, c, src);
    if (no) return res(false, no);
  }
  if (guard && src && SOURCES[src].electric && !(d.src && SOURCES[d.src].electric) && isLive(s)
      && streetLoad(s) + SOURCES[src].kw > s.k.cap + 1e-9) return res(false, 'risk');
  const err = setSrc(s, h, card, src, 'human');
  return res(!err, err);
}

// ---------------------------------------------------------------------------------------------
// Bots

function neighbourBrain(s, h) {
  const nb = NEIGHBOURS[h.no];
  const k = s.k;
  const plan = [];
  const pile = k.pileOn + jit(h, k.jitter);
  for (const id of h.menu.slice(1)) {
    const c = CARD[id];
    if (isKeeps(c)) continue;
    const src = nb.src[id] ?? c.sources[0].src;
    let at = nb.plan[id];
    if (at === 'pile') at = pile;
    else if (at === undefined) at = planStart(s, c, src, c.slot === 'main' ? k.mainFinish : k.sideFinish);
    else at = Math.max(0, at + jit(h, k.jitter));
    plan.push({ id, src, at, pile: nb.plan[id] === 'pile' });
  }
  // The greedy house's staged trip (a human's first dinner): one minute from 17:10 to 17:13, drawn
  // for every greedy house so the seeded sequence never depends on who sits where.
  const stageAt = k.stageFrom + Math.floor(nextRand(h) * (k.stageTo - k.stageFrom + 1));
  // The late rush: the greedy house warms everything at once before seven, whatever its manner by then.
  const lateAt = k.lateRush + jit(h, k.jitter);
  return {
    style: nb.style, plan, keep: [...nb.keep], wsrc: nb.src[h.menu[0]] ?? CARD[h.menu[0]].sources[0].src,
    poacher: !!nb.poacher, lazyAt: nb.lazyWelcome !== undefined ? nb.lazyWelcome + jit(h, k.jitter) : null,
    welcomeFrom: nb.welcomeFrom === 'pile' ? pile : typeof nb.welcomeFrom === 'number' ? Math.max(0, nb.welcomeFrom + jit(h, k.jitter)) : 0, blind: {},
    stage: nb.style === 'greedy' ? { at: stageAt, done: false } : null, staged: false,
    late: nb.style === 'greedy' && k.lateRush > 0 ? { at: lateAt, done: false } : null,
  };
}
function genericBrain(s, h, style) {
  const k = s.k;
  const plan = [];
  for (const id of h.menu.slice(1)) {
    const c = CARD[id];
    if (isKeeps(c) || h.dishes[id]?.lost) continue;
    const src = c.sources[0].src;
    plan.push({ id, src, at: Math.max(s.t, planStart(s, c, src, c.slot === 'main' ? k.mainFinish : k.sideFinish) + jit(h, k.jitter)) });
  }
  return { style, plan, keep: [h.menu[1]], wsrc: CARD[h.menu[0]].sources[0].src, poacher: false, lazyAt: null, welcomeFrom: 0, blind: {}, stage: null, staged: false };
}
// Start minute so a dish on `src` finishes at `finish`.
export function planStart(s, c, src, finish) {
  const mins = need(c) / SOURCES[src].speed;
  return Math.max(0, Math.round(finish - mins));
}
// A human on the street is on its first dinner: the night the Millers trip the street on cue.
const firstDinnerHere = (s) => s.houses.some((x) => x.human && x.firstDinner);

function botTick(s, h) {
  const b = h.brain;
  if (!b) return;
  const k = s.k;
  const t = s.t;
  const live = isLive(s);
  const style = h.style;
  const greedy = style === 'greedy';

  // 0. The staged trip. On a human's first dinner the greedy house decides 3 minutes ahead (its
  //    roof flickers) and switches its whole kitchen on between 17:10 and 17:13.
  if (b.stage && !b.stage.done && t >= b.stage.at - k.tellMin) {
    b.stage.done = true;
    if (greedy && live && firstDinnerHere(s)) {
      b.staged = true;
      b.welcomeFrom = b.stage.at;
      for (const p of b.plan) {
        const d = h.dishes[p.id];
        if (p.pile && d && !d.src && !d.done && !d.lost) queue(s, h, { id: p.id, src: p.src, at: b.stage.at, blind: true, staged: true });
      }
      const w = welcomeOf(h);
      if (w && !w.src && isPoweredWelcome(CARD[w.id]) && w.stock < CARD[w.id].cap) queue(s, h, { id: w.id, src: b.wsrc, at: b.stage.at, blind: true, staged: true });
    }
  }
  // 0b. The late rush. Around 18:40 the greedy house (greedy at heart, whatever a trip taught it)
  //     switches on every dish it still has and the kettle, all at once, roof flickering 3 minutes
  //     ahead. On a full street it trips it and loses another plate.
  if (b.late && !b.late.done && t >= b.late.at - k.tellMin && live) {
    b.late.done = true;
    for (const id of h.menu.slice(1)) {
      const d = h.dishes[id];
      const c = CARD[id];
      if (isKeeps(c) || !d || d.src || d.lost || d.spoiled) continue;
      const src = c.sources[0].src;
      if (used(h, src) >= SOURCES[src].slots || h.pending.some((p) => p.src === src)) continue;
      queue(s, h, { id, src, at: b.late.at, blind: true });
    }
    const w = welcomeOf(h);
    if (w && !w.src && isPoweredWelcome(CARD[w.id]) && w.stock < CARD[w.id].cap) queue(s, h, { id: w.id, src: b.wsrc, at: b.late.at, blind: true });
  }
  // The staged pile waits, roof flickering, for the minute it takes the needle over the line, up to
  // 17:13. Then it goes on whatever the needle says.
  if (b.staged && greedy && t < k.stageTo) {
    const st = h.pending.filter((p) => p.staged && p.at <= t);
    const kw = st.reduce((a, p) => a + SOURCES[p.src].kw, 0);
    if (st.length && (!live || streetLoad(s) + kw <= k.cap + 1e-9)) {
      for (const p of st) p.at = t + 1;
      h.tellUntil = Math.max(h.tellUntil, t + 1);
    }
  }

  // 1. Pending switches whose tell has run out. A house that trips the street stops there: its
  //    breaker is down and the rest of the pile waits for the power.
  const due = h.pending.filter((p) => p.at <= t);
  h.pending = h.pending.filter((p) => p.at > t);
  const blamed0 = h.blamed;
  for (const p of due) {
    if (h.blamed !== blamed0) break;
    const d = h.dishes[p.id];
    if (!d || d.src || d.lost) continue;
    if (!greedy && !live) continue;
    if (!greedy && !p.blind && !headroomOk(s, style, SOURCES[p.src].kw)) continue;
    setSrc(s, h, p.id, p.src, 'bot');
  }

  // 2. The dark: careful houses unplug everything electric; normal houses unplug what they do not keep warm.
  if (!live && !greedy) {
    for (const [id, d] of Object.entries(h.dishes)) {
      if (!d.src || !SOURCES[d.src].electric) continue;
      if (style === 'careful' || !b.keep.includes(id)) setSrc(s, h, id, null, 'bot');
    }
  }

  // 3. Switch off what is done (greedy leaves it all on; normal keeps its kept dishes warm).
  if (!greedy) {
    for (const [id, d] of Object.entries(h.dishes)) {
      const c = CARD[id];
      if (!d.src || c.slot === 'welcome') continue;
      if (d.done && !d.cold && (d.spoiled || style === 'careful' || !b.keep.includes(id))) setSrc(s, h, id, null, 'bot');
    }
  }

  // 4. Candidate switch-ons.
  const cands = [];
  const busy = (id) => h.pending.some((p) => p.id === id);
  for (const p of b.plan) {
    const d = h.dishes[p.id];
    if (t < p.at || d.src || busy(p.id) || d.spoiled || d.lost) continue;
    if (!d.done) cands.push({ id: p.id, src: p.src, pile: p.pile });
    // Careful houses rewarm a finished dish that will be cold by seven.
    else if (style === 'careful' && t >= 100 && t <= 117 && (d.cold || d.offHeat >= CARD[p.id].hold - 4)) cands.push({ id: p.id, src: p.src });
  }
  const w = welcomeOf(h);
  if (w && !w.src && !busy(w.id) && t >= b.welcomeFrom) {
    const c = CARD[w.id];
    const n = seated(s, h);
    let want = false;
    if (isPoweredWelcome(c)) {
      want = w.stock < n + k.botSpare;
      if (b.poacher && !want && w.stock < c.cap - c.batch) {
        want = s.groups.some((g) => g.house !== h.no && (g.state === 'restless' || g.state === 'leaving'));
      }
    } else if (w.left > 0) {
      // Unpowered: a lazy host pours late, then only when the table is short.
      want = b.lazyAt !== null ? (t >= b.lazyAt && (w.made === 0 || w.stock < n)) : w.stock < n + k.botSpare;
    }
    if (want && w.stock < c.cap) cands.push({ id: w.id, src: c.slot === 'welcome' && !isPoweredWelcome(c) ? 'none' : b.wsrc });
  }

  let switches = greedy ? 99 : style === 'careful' ? 1 : 2;
  const pileNow = [];
  for (const cnd of cands) {
    if (switches <= 0) break;
    const kw = SOURCES[cnd.src].kw;
    if (cnd.src === 'gas' && (h.gas <= 0 || used(h, 'gas') >= 1)) continue;
    if (used(h, cnd.src) >= SOURCES[cnd.src].slots) continue;
    if (kw === 0) { if (setSrc(s, h, cnd.id, cnd.src, 'bot') === null) switches -= 1; continue; }
    if (!greedy && !live) continue;
    let blind = false;
    if (style === 'careful' && !headroomOk(s, 'careful', kw)) continue;
    if (style === 'normal') {
      if (nextRand(h) < k.normalSkip) continue;
      // One blind roll per switch, made the first time the switch is wanted.
      if (b.blind[cnd.id] === undefined) b.blind[cnd.id] = nextRand(h) < k.normalBlind;
      blind = b.blind[cnd.id];
      if (!blind && !headroomOk(s, 'normal', kw)) continue;
    }
    delete b.blind[cnd.id];
    if (greedy) { pileNow.push({ ...cnd, kw }); switches -= 1; continue; }
    if (kw >= k.tellKw) queue(s, h, { id: cnd.id, src: cnd.src, at: t + k.tellMin, blind });
    else setSrc(s, h, cnd.id, cnd.src, 'bot');
    switches -= 1;
  }
  if (pileNow.length) {
    // The greedy house switches everything at once. If any of it is big, the roof flickers first.
    if (pileNow.some((p) => p.kw >= k.tellKw)) for (const p of pileNow) queue(s, h, { id: p.id, src: p.src, at: t + k.tellMin, blind: true });
    else for (const p of pileNow) setSrc(s, h, p.id, p.src, 'bot');
  }
}
function queue(s, h, p) {
  h.pending.push(p);
  if (SOURCES[p.src].kw >= s.k.tellKw && h.tellUntil < p.at) {
    h.tellUntil = p.at;
    emit(s, { type: 'tell', no: h.no, until: p.at });
  }
}
function headroomOk(s, style, kw) {
  const head = s.k.cap - streetLoad(s);
  if (style === 'careful') return head >= kw + s.k.carefulMargin;
  if (style === 'normal') return head >= kw - s.k.normalTol;
  return true;
}

// ---------------------------------------------------------------------------------------------
// Cooking

function cook(s, h) {
  const k = s.k;
  for (const d of Object.values(h.dishes)) {
    const c = CARD[d.id];
    if (isKeeps(c) || d.lost) continue;
    const on = poweredNow(s, h, d);
    const speed = d.src ? SOURCES[d.src].speed : 0;
    if (on && d.src === 'gas') {
      h.gas -= 1;
    }
    if (c.slot === 'welcome') {
      if (on) {
        d.prog += speed;
        if (d.prog >= need(c) - 1e-9) {
          const amount = Math.min(c.batch, c.cap - d.stock, d.left ?? Infinity);
          d.stock += amount; d.made += amount;
          if (d.left !== null) d.left -= amount;
          if (isPoweredWelcome(c)) h.boils += 1;
          d.prog = 0; d.src = null;
          emit(s, { type: 'ready', no: h.no, card: d.id, stock: d.stock, batch: true });
        }
      }
    } else if (!d.done) {
      if (on) {
        d.prog += speed;
        if (d.prog >= need(c) - 1e-9) {
          d.done = true; d.onHeat = 0; d.offHeat = 0; h.finished = true;
          emit(s, { type: 'ready', no: h.no, card: d.id });
        }
      }
    } else if (!d.spoiled) {
      if (on) {
        // Time off the heat gives the hold back: a dish rested 20 minutes has 20 more minutes on
        // the heat. A dish that went cold rewarms on a fresh hold (final polish, BALANCE step 31).
        d.onHeat = heatUsed(d) + 1; d.offHeat = 0;
        if (d.cold) {
          d.warm += 1;
          if (d.warm >= k.rewarmMin) { d.cold = false; d.warm = 0; d.riskSaid = false; emit(s, { type: 'ready', no: h.no, card: d.id, rewarmed: true }); }
        }
        if (d.onHeat >= c.hold) {
          d.spoiled = c.spoil === 'burns' ? 'burnt' : 'dried';
          d.src = null; // a spoiled dish switches itself off: it draws no kW and cannot trip anyone
          emit(s, { type: 'burn', no: h.no, card: d.id, to: d.spoiled });
        } else if (!d.cold && c.hold - d.onHeat === k.riskMin) emit(s, { type: 'risk', no: h.no, card: d.id, to: c.spoil === 'burns' ? 'burnt' : 'dried' });
      } else if (!d.cold) {
        d.offHeat += 1; d.warm = 0;
        if (d.offHeat >= c.hold) { d.cold = true; emit(s, { type: 'burn', no: h.no, card: d.id, to: 'cold' }); }
        else if (c.hold - d.offHeat === k.riskMin) emit(s, { type: 'risk', no: h.no, card: d.id, to: 'cold' });
      }
    }
    if (d.src === 'gas' && h.gas <= 0) {
      d.src = null;
      emit(s, { type: 'gasOut', no: h.no, card: d.id });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Guests

function hurt(s, g, why, poach = true) {
  g.hearts -= 1;
  g.lastLoss = why;
  setMood(g);
  if (g.hearts <= 0) leave(s, g, 'hearts');
  else if (poach) poachCheck(s, g);
}
function setMood(g) {
  if (!isSeatedState(g.state)) return;
  g.state = g.hearts >= 3 ? 'seated' : g.hearts === 2 ? 'restless' : 'leaving';
}
function poachCheck(s, g) {
  if (!isSeatedState(g.state) || g.hearts > 2) return;
  const h = house(s, g.house);
  const cur = pull(s, h, g);
  const best = choose(s, g, h.no);
  if (best && best.p.total - cur.total >= s.k.poachMargin) leave(s, g, 'poach', best);
}
function leave(s, g, reason, best = null) {
  const from = house(s, g.house);
  g.left.push(from.no);
  g.moves += 1;
  g.house = null;
  g.x0 = from.x;
  if (g.moves > s.k.moveCap) {
    goHome(s, g, from.no);
    return;
  }
  const pick = best ?? choose(s, g);
  if (pick && pick.p.total >= s.k.threshold) {
    if (from.human) notePassed(s, g, from, pick.h);
    emit(s, { type: 'leave', g: g.id, no: from.no, to: pick.h.no, why: reason });
    g.why = { k: reason === 'poach' ? 'poach' : 'left', h: pick.h.no, from: from.no, term: topTerm(pick.p), loss: g.lastLoss };
    walk(s, g, from.x, pick.h);
  } else {
    emit(s, { type: 'leave', g: g.id, no: from.no, to: null, why: reason });
    g.state = 'waiting'; g.x0 = g.x1 = from.x; g.t0 = s.t;
    g.why = { k: 'wait', from: from.no, loss: g.lastLoss };
    g.waits += 1;
    g.waitUntil = s.t + s.k.waitMin;
  }
}
function goHome(s, g, fromNo = null) {
  const x = g.state === 'walking' ? g.x1 : g.x0;
  g.state = 'home'; g.house = null; g.target = null;
  g.x0 = x; g.x1 = x < 0.5 ? 0 : 1; g.t0 = s.t; g.goneAt = s.t;
  g.why = { k: 'home', fed: false, from: fromNo };
  emit(s, { type: 'home', g: g.id, no: fromNo });
}
function walk(s, g, fromX, h) {
  g.state = 'walking'; g.target = h.no; g.x0 = fromX; g.x1 = h.x; g.t0 = s.t;
}
// Why a group passed a human house: me.passed. Kept on the house for passedMin game minutes.
function passHumans(s, g, winner) {
  for (const h of s.houses) if (h.human && h.no !== winner.no && !g.left.includes(h.no)) notePassed(s, g, h, winner);
}
function notePassed(s, g, h, winner) {
  const w = welcomeOf(h);
  const ready = !!w && w.stock >= g.size;
  const here = g.house === h.no && isSeatedState(g.state) ? g.size : 0;
  const full = s.k.seats - seated(s, h) + here < g.size;
  const wc = CARD[welcomeOf(h)?.id ?? h.menu[0]];
  const went = `${g.name} went to ${winner.at}.`;
  let text;
  if (full) {
    const free = Math.max(0, s.k.seats - seated(s, h) + here);
    text = free ? `${g.name} passed. No room for ${g.size}.` : `${g.name} passed. Your table is full.`;
  }
  else if (h.coldStove && s.t >= h.coldExemptUntil) text = `${g.name} passed. Your stove is cold.`;
  else if (!ready) text = `${g.name} passed. Your ${wc.want} was not ready.`;
  else {
    const a = pull(s, h, g), b = pull(s, winner, g);
    const diffs = [['smell', b.smell - a.smell], ['fav', b.fav - a.fav],
      ['welcome', b.welcome - a.welcome], ['blame', a.blame - b.blame]].sort((x, y) => y[1] - x[1]);
    // A tie on pull goes to the emptier table before the coin (better()).
    const term = diffs[0][1] > 0 ? diffs[0][0] : seated(s, winner) < seated(s, h) - here ? 'room' : 'tie';
    const why = {
      smell: `They smelled the ${CARD[winner.menu[1]].want} there.`,
      fav: `They came for the ${CARD[g.fav].want}.`,
      welcome: `The ${CARD[winner.menu[0]].want} there drew them.`,
      blame: 'Your house tripped the street.',
      room: 'Their table had more room.',
      tie: 'It was a coin toss.',
    }[term];
    text = `${went} ${why}`;
  }
  h.passed = { g: g.id, name: g.name, to: winner.no, ready, text, t: s.t };
}

function decide(s, g) {
  const pick = choose(s, g);
  const x = g.state === 'walking' ? g.x1 : g.x0;
  if (pick && pick.p.total >= s.k.threshold) {
    g.why = { k: topTerm(pick.p), h: pick.h.no };
    passHumans(s, g, pick.h);
    walk(s, g, x, pick.h);
    return;
  }
  if (g.waits >= s.k.maxWaits) { goHome(s, g); return; }
  g.waits += 1;
  g.state = 'waiting'; g.x0 = g.x1 = x; g.t0 = s.t; g.target = null;
  g.waitUntil = s.t + s.k.waitMin;
  g.why = { k: 'wait', loss: g.lastLoss };
}
function atGate(s, g) {
  const h = house(s, g.target);
  if (!eligible(s, h, g)) { g.x0 = h.x; g.state = 'waiting'; decide(s, g); return; }
  const cur = pull(s, h, g);
  const best = choose(s, g, h.no);
  if (best && best.p.total - cur.total >= s.k.turnMargin && g.moves < s.k.moveCap) {
    g.moves += 1;
    passHumans(s, g, best.h);
    emit(s, { type: 'turn', g: g.id, from: h.no, to: best.h.no });
    g.why = { k: 'turn', h: best.h.no, from: h.no, term: topTerm(best.p) };
    walk(s, g, h.x, best.h);
    return;
  }
  g.state = 'seated'; g.house = h.no; g.target = null; g.x0 = g.x1 = h.x; g.t0 = s.t;
  g.hearts = s.k.hearts; g.nextRound = s.t + s.k.firstRound; g.seatedEver = true;
  if (!g.why || g.why.h !== h.no) g.why = { k: topTerm(cur), h: h.no };
  emit(s, { type: 'seat', g: g.id, no: h.no, size: g.size });
}
function round(s, g) {
  const h = house(s, g.house);
  const w = welcomeOf(h);
  if (w && w.stock >= g.size) {
    w.stock -= g.size;
    g.hearts = Math.min(s.k.hearts, g.hearts + 1);
    g.nextRound = s.t + s.k.roundGap;
    setMood(g);
    emit(s, { type: 'round', g: g.id, no: h.no, served: true, stock: w.stock });
    poachCheck(s, g);
  } else {
    g.nextRound = s.t + s.k.retry;
    emit(s, { type: 'round', g: g.id, no: h.no, served: false, stock: w ? w.stock : 0 });
    hurt(s, g, 'round');
  }
}
// The hunger check passes while the main is cooking or done. A lost main passes too: a trip takes
// the plate and nothing else (brief section 6).
function mainOk(s, h) {
  const d = mainOf(h);
  if (!d) return false;
  if (d.lost || d.done || d.prog >= s.k.hungerProgress) return true;
  return poweredNow(s, h, d);
}

function guests(s) {
  const k = s.k;
  const t = s.t;
  for (const g of s.groups) {
    if (g.state === 'due') {
      if (t < g.at) continue;
      g.state = 'waiting'; g.x0 = g.x1 = g.end; g.t0 = t;
      emit(s, { type: 'arrive', g: g.id, name: g.name, size: g.size, end: g.end, wave: g.wave });
      say(s, { g: g.id, text: g.wave === 'C' ? `${g.name}${g.origin ? ` from ${g.origin}` : ''} want a feast.`
        : `${g.name} want something ${g.crav === 'Sweet' ? 'sweet' : 'warm'}.` });
      decide(s, g);
      continue;
    }
    if (g.state === 'walking' && t >= g.t0 + k.walkMin) { atGate(s, g); continue; }
    if (g.state === 'waiting' && t >= g.waitUntil) { decide(s, g); continue; }
    if (isSeatedState(g.state) && t >= g.nextRound) round(s, g);
  }
  // Hunger check: from 17:30, every 10 minutes.
  if (t >= s.nextHunger) {
    s.nextHunger = t + k.hungerEvery;
    for (const h of s.houses) {
      if (mainOk(s, h)) continue;
      const gs = groupsAt(s, h);
      if (gs.length) emit(s, { type: 'hunger', no: h.no });
      for (const g of gs) hurt(s, g, 'hunger');
    }
  }
  // Cold stove at 18:00.
  if (t === k.coldStoveAt) {
    for (const h of s.houses) {
      const d = mainOf(h);
      if (d && !d.done && !d.lost && !d.src && d.prog < k.coldStoveProgress && s.t >= h.coldExemptUntil) {
        h.coldStove = true;
        emit(s, { type: 'coldStove', no: h.no });
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The clock

// Advance one second. In the evening one second is one game minute. Returns every event since
// the last tick (including ones raised by ready() or startEvening()), minus those act() returned.
export function tick(s) {
  const k = s.k;
  if (s.phase === 'menu') {
    s.left -= 1;
    if (s.left <= 0) startEvening(s);
    return s.ev.splice(0);
  }
  if (s.phase === 'results') {
    s.left -= 1;
    if (s.left <= 0) {
      for (const h of s.houses) if (h.human) { h.dinners += 1; h.firstDinner = false; }
      resetDinner(s);
      emit(s, { type: 'phase', phase: 'menu' });
    }
    return s.ev.splice(0);
  }

  const t = s.t;
  if (s.wasDark && !isDark(s)) restore(s);

  for (const h of s.houses) if (!h.human) botTick(s, h);
  for (const h of s.houses) cook(s, h);
  guests(s);

  // Bubbles: one at a time, 3 seconds each.
  if (s.bubble && t >= s.bubble.until) s.bubble = null;
  if (!s.bubble && s.bubbleQ.length) {
    const b = s.bubbleQ.shift();
    s.bubble = { ...b, until: t + k.bubbleSec };
    emit(s, { type: 'bubble', ...b });
  }
  if (t === 110) emit(s, { type: 'bell', at: '18:50' });

  for (const h of s.houses) if (seated(s, h) > k.seats) throw new Error(`House ${h.no} holds ${seated(s, h)} guests`);

  s.wasDark = isDark(s);
  s.t += 1;
  s.left = k.end - s.t;
  if (s.t >= k.end) dinner(s);
  else pickGas(s);
  return s.ev.splice(0);
}

// ---------------------------------------------------------------------------------------------
// Dinner at 19:00

// Hot or Fresh 2, Cold or Dried 1, Raw, Burnt or Lost 0.
export function dishPoints(s, h, d) {
  const st = dishState(s, h, d);
  if (st === 'hot' || st === 'risk' || st === 'fresh') return 2;
  if (st === 'cold' || st === 'dried') return 1;
  return 0;
}

function dinner(s) {
  const k = s.k;
  for (const g of s.groups) {
    if (g.state === 'walking' || g.state === 'waiting' || g.state === 'due') {
      g.state = 'home'; g.x0 = g.x1; g.goneAt = s.t; g.why = { k: 'home', fed: false };
    }
  }
  const rows = s.houses.map((h) => {
    const plate = [mainOf(h), ...sidesOf(h)].map((d) => {
      const p = { card: d.id, state: dishState(s, h, d), pts: dishPoints(s, h, d) };
      if (d.lost) { p.lostAt = clock(d.lostAt); }
      return p;
    });
    const per = plate.reduce((a, p) => a + p.pts, 0);
    let score = 0, guests = 0, fed = 0;
    for (const g of groupsAt(s, h)) {
      const mult = g.wave === 'C' ? k.cousinsMult : 1;
      score += g.size * (per > 0 ? per : k.hungry) * mult;
      guests += g.size;
      if (per > 0) fed += g.size;
    }
    // v3: a trip costs a plate (scored 0 above). tripPen is 0, so pen is 0; kept for old readers.
    const pen = k.tripPen * h.blamed;
    score -= pen;
    return { no: h.no, name: h.name, human: h.human, player: h.player, score, guests, fed, per, plate,
      trips: h.blamed, lost: [...h.lost], pen, boils: h.boils, finished: h.finished };
  });
  // Rank: a house that finished no dish ranks below every house that did, then score,
  // then fewer trips blamed, then more guests. Equal on all four shares the rank.
  const key = (r) => [r.finished ? 1 : 0, r.score, -r.trips, r.guests];
  const beats = (a, b) => { const x = key(a), y = key(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
  for (const r of rows) r.rank = 1 + rows.filter((o) => beats(o, r)).length;
  const order = [...rows].sort((a, b) => (a.rank - b.rank) || (a.no - b.no));
  const fed = rows.reduce((a, r) => a + r.fed, 0);
  const total = s.groups.reduce((a, g) => a + g.size, 0);
  s.result = {
    dinner: s.dinner, street: s.name, fed, total, line: `${fed} of ${total} guests ate on ${s.name}.`,
    houses: order, trips: s.trips.map((x) => ({ ...x, clock: clock(x.t), name: house(s, x.no).name })),
    unseated: s.groups.filter((g) => !g.seatedEver).length,
  };
  for (const g of s.groups) if (isSeatedState(g.state)) g.why = { k: 'dinner', h: g.house };
  s.phase = 'results'; s.left = k.resultsSec;
  emit(s, { type: 'bell', at: '19:00' });
  emit(s, { type: 'dinner', line: s.result.line });
  emit(s, { type: 'phase', phase: 'results' });
}

export function results(s) {
  return s.result;
}

// ---------------------------------------------------------------------------------------------
// The per-player view. Keep it small: it goes out every second.

function reasonText(s, g, you) {
  const w = g.why;
  if (!w) return '';
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  // A name mid-sentence: 'the Chikwanhas', never 'The Chikwanhas'.
  const mid = (n) => (n.startsWith('The ') ? `the ${n.slice(4)}` : n);
  const hn = (no) => (no === you ? 'you' : mid(house(s, no).name));
  const hat = (no) => (no === you ? 'your house' : house(s, no).at);
  const lossLine = (no, loss) => {
    const h = house(s, no);
    if (loss === 'round') return `${no === you ? 'Your' : cap(h.at)} ${CARD[h.menu[0]].want} ran out.`;
    if (loss === 'hunger') return 'Nothing was cooking.';
    if (loss === 'trip') return 'The lights went out on them.';
    return '';
  };
  const lure = (no, term) => {
    const h = house(s, no);
    if (term === 'welcome') return `${no === you ? 'You have' : `${h.name} ${h.name.startsWith('The ') ? 'have' : 'has'}`} ${CARD[h.menu[0]].want} ready.`;
    if (term === 'smell') return `They smelled the ${CARD[h.menu[1]].want} at ${hat(no)}.`;
    if (term === 'fav') return `They came for the ${CARD[g.fav].want}.`;
    return `They walked to ${hat(no)}.`;
  };
  switch (w.k) {
    case 'welcome': case 'smell': case 'fav': {
      if (isSeatedState(g.state) && g.hearts < 3) {
        if (g.lastLoss === 'round') return `${g.name} are thirsty. ${lossLine(g.house, 'round')}`;
        if (g.lastLoss === 'hunger') return `${g.name} see nothing on the stove.`;
        if (g.lastLoss === 'trip') return `${g.name} sat in the dark. ${g.house === you ? 'Your' : cap(house(s, g.house).at)} breaker tripped.`;
      }
      return `${g.name} want ${CARD[g.fav].want}. ${lure(w.h, w.k)}`;
    }
    case 'turn':
      return `${g.name} were coming to ${hn(w.from)}. ${cap(lure(w.h, w.term))}`;
    case 'left': case 'poach': {
      const why = w.k === 'poach' ? lure(w.h, w.term) : lossLine(w.from, w.loss);
      return `${g.name} moved on to ${hat(w.h)}. ${why}`.trim();
    }
    case 'wait':
      return `${g.name} see nothing worth the walk. Waiting.`;
    case 'home':
      return `${g.name} went home.`;
    case 'dinner':
      return `${g.name} ate at ${hat(w.h)}.`;
    default:
      return '';
  }
}

export function view(s, you = null) {
  const k = s.k;
  const t = s.t;
  const load = streetLoad(s);
  const evening = s.phase === 'evening';
  const dark = evening && isDark(s) ? 'trip' : null;
  const band = dark ? 'dark' : load > k.cap + 1e-9 ? 'over' : load >= k.cap - k.amber ? 'tight' : 'calm';
  const v = {
    phase: s.phase, left: s.left, t, clock: clock(t), dinner: s.dinner,
    street: s.name, code: s.code, practice: s.practice, you,
    grid: {
      cap: k.cap, load: r1(load), floor: floorAt(s), band, dark,
      darkLeft: dark ? Math.max(0, s.darkUntil - t) : 0,
      trips: s.trips.map((x) => x.t),
      lit: !evening || !isDark(s),
    },
    // Flags that are usually false are left out when false (tell, cold, ready, human, blame, lost).
    // kw: the house's live electric draw (no base load, no floor), 0 while dark. The dial wedges read it.
    houses: s.houses.map((h) => {
      const o = { no: h.no, name: h.name, guests: seated(s, h), kw: evening && !dark ? r1(applianceKw(h)) : 0 };
      if (h.human) o.human = true;
      if (t < h.tellUntil && evening) o.tell = true;
      if (h.blameUntil > t && evening) o.blame = h.blameUntil - t;
      if (h.coldStove && t >= h.coldExemptUntil) o.cold = true;
      if (s.phase === 'menu' && h.ready) o.ready = true;
      if (s.phase !== 'menu' && h.lost && h.lost.length) o.lost = [...h.lost];
      return o;
    }),
    // The reason line rides only on groups the player can tap: at your table, or out on the street.
    groups: s.groups.filter((g) => g.state !== 'due' && !(g.state === 'home' && t - g.goneAt > k.walkMin + 1)).map((g) => {
      const o = {
        id: g.id, name: g.name, size: g.size, wave: g.wave, fav: g.fav, state: g.state,
        h: g.house ?? g.target, x0: r3(g.x0), x1: r3(g.x1),
        p: g.state === 'walking' || g.state === 'home' ? Math.min(1, r2((t - g.t0) / k.walkMin)) : 1,
      };
      if (!isSeatedState(g.state) || g.house === you) o.why = reasonText(s, g, you);
      return o;
    }),
    bubble: s.bubble ? { no: s.bubble.no ?? null, g: s.bubble.g ?? null, text: s.bubble.text } : null,
    me: null,
  };
  const h = you ? house(s, you) : null;
  if (h) {
    const stake = evening ? stakeOf(h) : null;
    v.me = {
      no: h.no, menu: h.menu, first: h.firstDinner, mix: !h.firstDinner, ready: h.ready,
      gas: h.gas,
      tiles: s.phase === 'menu' ? [] : h.menu.map((id) => tileView(s, h, id, stake)),
      cues: cues(s, h),
      next: nextGroup(s),
      passed: h.passed && evening && t - h.passed.t < k.passedMin ? { ...h.passed } : null,
    };
  }
  return v;
}
// The next group still to arrive tonight, or null.
function nextGroup(s) {
  if (s.phase === 'results') return null;
  let n = null;
  for (const g of s.groups) if (g.state === 'due' && (!n || g.at < n.at)) n = g;
  return n ? { t: n.at, clock: clock(n.at), wave: n.wave, size: n.size } : null;
}
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;

// Next-up cues for one house, most urgent first, at most three. v3 shows no coach: the cues stay
// for the sims (and any client that wants a hint), the same list the tutorial-follower obeys.
// Once a short or topup cue has sent the welcome to the gas, keep it on the gas until that cue is
// gone, so the words never flip between the kettle and the gas as the needle crosses the amber
// line (Gate G, BALANCE step 24). Set at the end of each evening tick, read by cues().
function pickGas(s) {
  for (const h of s.houses) {
    if (!h.human) continue;
    const id = h.menu[0];
    h.gasPick = isLive(s) && cues(s, h, true).some((c) => (c.k === 'short' || c.k === 'topup') && c.card === id && c.act === 'gas');
  }
}

export function cues(s, h, all = false) {
  const out = [];
  if (s.phase !== 'evening') return out;
  const k = s.k;
  const t = s.t;
  const live = isLive(s);
  const load = streetLoad(s);
  const fits = (kw) => load + kw <= k.cap + 1e-9; // the same test as act()'s guard
  const dishes = h.menu.slice(1).map((id) => h.dishes[id]).filter((d) => !isKeeps(CARD[d.id]) && !d.lost);
  const waits = []; // lines with nothing to tap yet: they go last
  // 1. A dish at risk.
  for (const d of dishes) {
    if (dishState(s, h, d) !== 'risk') continue;
    const onHeat = poweredNow(s, h, d);
    // On, but dark: "put it back on" would switch it off. Nothing to do until the power is back.
    if (!onHeat && d.src) continue;
    // Only when it would spoil or go cold by seven. Later than that the plate is still hot.
    if (t + CARD[d.id].hold - (onHeat ? d.onHeat : d.offHeat) > k.end) continue;
    // Going cold and the street has no room: "put it back on" would only be refused. Offer the gas
    // if the dish has it; otherwise say the street is full and wait, behind the cues that can act now.
    if (!onHeat && live) {
      const c0 = SOURCES[CARD[d.id].sources[0].src];
      if (c0.electric && !fits(c0.kw)) {
        const gas = CARD[d.id].sources.some((x) => x.src === 'gas') && used(h, 'gas') < SOURCES.gas.slots && h.gas > 0;
        if (gas) out.push({ k: 'risk', card: d.id, to: 'cold', act: 'gas', src: 'gas', full: true });
        else waits.push({ k: 'risk', card: d.id, to: 'cold', act: null, full: true });
        continue;
      }
    }
    out.push({ k: 'risk', card: d.id, to: onHeat ? (CARD[d.id].spoil === 'burns' ? 'burnt' : 'dried') : 'cold', act: onHeat ? 'off' : 'on' });
  }
  // 1b. The main is done on an electric source and would dry on the heat before seven.
  const main = mainOf(h);
  const mainLive = main && !main.lost;
  if (mainLive && main.done && !main.spoiled && !main.cold && main.src && SOURCES[main.src].electric && live
      && !out.some((c) => c.card === main.id) && t + (CARD[main.id].hold - main.onHeat) <= k.end) {
    out.push({ k: 'done', card: main.id, act: 'off' });
  }
  // 2. A group at your table about to leave.
  const lv = groupsAt(s, h).find((g) => g.state === 'leaving');
  if (lv) out.push({ k: 'leaving', g: lv.id });
  // 3. The welcome is short of the next round.
  const w = welcomeOf(h);
  let short = false;
  // A kettle left on into the dark makes nothing until the power is back. It still counts as off
  // here, so a short welcome is offered the gas (one 'gas' tap moves it across; BALANCE step 22).
  const darkKettle = !!w && w.src === 'kettle' && !live;
  if (w && (!w.src || darkKettle)) {
    const c = CARD[w.id];
    const gs = groupsAt(s, h).sort((a, b) => a.nextRound - b.nextRound);
    const coming = s.groups.filter((g) => g.state === 'walking' && g.target === h.no);
    const needN = gs.length ? gs[0].size : coming.length ? Math.max(...coming.map((g) => g.size)) : (t < 80 ? 1 : 0);
    const canMake = w.stock < c.cap && (w.left === null || w.left > 0);
    if (canMake && needN > 0 && w.stock < needN) {
      const src = c.sources[0].src;
      const gasOk = c.sources.some((x) => x.src === 'gas') && used(h, 'gas') < SOURCES.gas.slots;
      const via = src === 'none' || live ? src : gasOk && h.gas > 0 ? 'gas' : null;
      short = true;
      if (via === 'kettle' && (!fits(SOURCES.kettle.kw) || (h.gasPick && gasOk && h.gas >= 6))) {
        // The street is full: the kettle would trip it. Offer the gas, or wait.
        if (gasOk && h.gas >= 6) out.push({ k: 'short', card: w.id, src: 'gas', act: 'gas', full: true });
        else out.push({ k: 'short', card: w.id, src: 'kettle', act: null, full: true });
      } else if (via === 'gas' && darkKettle) out.push({ k: 'short', card: w.id, src: 'gas', act: 'gas', from: 'kettle' });
      else if (via && !darkKettle) out.push({ k: 'short', card: w.id, src: via, act: via === 'gas' ? 'gas' : 'make' });
    }
  }
  // 4. Cooking: start the main, start a side, warm a dish for seven.
  if (mainLive && !main.done && !main.src && live) out.push({ k: 'startMain', card: main.id, act: 'on' });
  // A side from 9 minutes before its startBy (the last start that is done by 18:51) sits straight
  // after any risk cue while the street and the appliance have room for it (urgent: true). Without
  // room it keeps its old rank, so a refused tap never pins the line.
  const urgent = [];
  for (const d of sidesOf(h)) {
    const c = CARD[d.id];
    if (isKeeps(c) || d.lost || d.done || d.src || !live) continue;
    const by = planStart(s, c, c.sources[0].src, k.sideFinish);
    if (t < by - k.sideLead) continue;
    const src = SOURCES[c.sources[0].src];
    if (fits(src.kw) && used(h, src.id) < src.slots) urgent.push({ k: 'startSide', card: d.id, act: 'on', urgent: true });
    else out.push({ k: 'startSide', card: d.id, act: 'on' });
  }
  for (const d of dishes) {
    if (!d.done || d.spoiled || d.src || !live || t < 104) continue;
    const c = CARD[d.id];
    // Never back on so early that it dries before seven (the 'done' cue would only take it off again).
    if (t + (c.hold - d.onHeat) <= k.end) continue;
    if (d.cold || c.hold - d.offHeat < k.end - t) out.push({ k: 'rewarm', card: d.id, act: 'on' });
  }
  // 5. Top up a kettle welcome for the next round while the street is calm and the pot has room
  //    for a real batch (topupRoom servings). It sits below the cooking cues (BALANCE step 14).
  if (!short && w && !w.src && live && t < k.topupBefore) {
    const c = CARD[w.id];
    const kettle = c.sources.some((x) => x.src === 'kettle');
    const band = load >= k.cap - k.amber ? 'tight' : 'calm';
    const walking = s.groups.filter((g) => g.state === 'walking' && g.target === h.no).reduce((a, g) => a + g.size, 0);
    const low = w.stock < Math.min(c.cap, seated(s, h) + walking + k.topupSpare) && c.cap - w.stock >= k.topupRoom;
    const gasTop = kettle && low && k.topupGas && c.sources.some((x) => x.src === 'gas') && used(h, 'gas') < SOURCES.gas.slots
      && h.gas >= k.topupGasKeep;
    if (kettle && low && band === 'calm' && fits(SOURCES.kettle.kw) && !(h.gasPick && gasTop)) {
      out.push({ k: 'topup', card: w.id, src: 'kettle', act: 'make' });
    } else if (gasTop) {
      // The street is near the line: top up on the gas, which never trips (Gate G, BALANCE step 24; off by default).
      out.push({ k: 'topup', card: w.id, src: 'gas', act: 'gas' });
    }
  }
  // An urgent side goes straight after any risk cue: a dish about to spoil still comes first.
  if (urgent.length) out.splice(out.filter((c) => c.k === 'risk').length, 0, ...urgent);
  out.push(...waits);
  return all ? out : out.slice(0, 3);
}

// The sources a dish can use, in track order (the first is its default). Empty for a no-power side.
const srcsOf = (c) => (isKeeps(c) ? [] : c.sources.map((x) => x.src));

function tileView(s, h, id, stake = null) {
  const c = CARD[id];
  const d = h.dishes[id];
  const k = s.k;
  const def = c.sources[0].src;
  const tile = { card: id, slot: c.slot, src: d ? d.src : null, state: d ? dishState(s, h, d) : 'raw', p: 0, kw: SOURCES[def].kw,
    gas: c.sources.some((x) => x.src === 'gas'), srcs: srcsOf(c) };
  if (!d) return tile;
  if (stake === id) tile.stake = true;
  if (d.lost) { tile.lostAt = clock(d.lostAt); return tile; }
  if (c.slot === 'welcome') {
    tile.p = d.src ? r2(d.prog / need(c)) : 0;
    tile.stock = d.stock; tile.cap = c.cap; tile.left = d.left;
    return tile;
  }
  if (isKeeps(c)) { tile.p = 1; return tile; }
  if (!d.done) {
    tile.p = r2(d.prog / need(c));
    tile.startBy = d.prog > 0 ? null : planStart(s, c, def, k.sideFinish);
  } else if (!d.spoiled && !d.cold) {
    const onHeat = poweredNow(s, h, d);
    tile.p = r2(1 - (onHeat ? heatUsed(d) : d.offHeat) / c.hold);
    // The game minute this dish dries or burns (on the heat) or goes cold (off it), if nothing changes.
    tile.until = s.t + (c.hold - (onHeat ? heatUsed(d) : d.offHeat));
  } else if (d.cold && d.warm) tile.p = r2(d.warm / k.rewarmMin);
  if (d.done && tile.until === undefined) tile.until = null;
  return tile;
}

// Light per-street stats for logs and the ledger.
export function summary(s) {
  return {
    street: s.name, phase: s.phase, t: s.t, dinner: s.dinner,
    humans: s.houses.filter((h) => h.human).length, trips: s.trips.length,
  };
}
