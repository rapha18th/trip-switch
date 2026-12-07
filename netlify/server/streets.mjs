// The street manager. Transport-agnostic: a socket is any object with send(string) and
// close(code, reason). Netlify Server (index.mjs) and the local dev server (dev/serve.mjs)
// both wire their sockets here. It never imports @netlify/server.
//
// It holds every street on this instance, seats cooks, runs the one tick loop, sends each socket
// its own view, feeds the title peek, and writes the day's ledger once per dinner with a human.
//
// Joining (v3). A click on a dinner button sends `join` with `table`, and the cook is at 17:00
// within a second:
//   - A street with no other cook on it (public, practice, or an invite whose cook has gone)
//     starts a fresh dinner at 17:00 with the chosen menu.
//   - An invite street with another cook mid-dinner seats the newcomer in a bot house, live,
//     with that house's menu kept. The other kitchens get a `joined` message.
//   - A cook back inside the grace finds the same house and the same dinner.

import { randomInt } from 'node:crypto';
import * as E from './engine.mjs';

const SEAT_ORDER = [7, 5, 3, 11, 1, 9]; // the centre first; the Millers last
const GRACE_MS = 120_000; // a dropped cook keeps the house this long in the menu and the evening
const GRACE_SHORT_MS = 20_000; // on the results card, or after a deliberate leave
const MAX_STREETS = 24; // public streets
const MAX_PRACTICE = 8; // private practice streets
const IDLE_DROP_MS = 30_000; // a public street with nobody on it, and nobody peeking, closes after this
const LATE_JOIN_LEFT = 20; // an invite mid-evening takes a house until 18:40
const STATS_EVERY_MS = 30_000;
const PEEK_CACHE_MS = 200;
const LOOP_MS = 100; // the one interval; streets tick on their own schedule inside it
const MAX_CATCHUP = 3; // ticks run at once after a stall, at most
const MSG_MAX = 4096;
const MSG_PER_SEC = 25;
const CODE_ABC = 'abcdefghjkmnpqrstuvwxyz23456789';
const PRACTICE_NAME = 'Practice Lane';
// One list, the engine's: the street names stay in step.
export const STREET_NAMES = E.STREET_NAMES ?? ['Jacaranda Close', 'Holly Lane', 'Cedar Lane', 'Juniper Court'];
// A second seat for one player (two tabs, one browser) gets its own name from this list.
export const COOK_NAMES = ['Rudo', 'Farai', 'Kuda', 'Sam', 'Jo', 'Alex', 'Robin', 'Casey', 'Priya', 'Mateo', 'Lin'];
const VERBS = new Set(['toggle', 'make', 'gas']);
const SPEEDS = { pause: 0, play: 1, fast: 4 };
const HELLO_K = ['cap', 'amber', 'tripMin', 'floor', 'seats', 'end'];

const cleanName = (x) => {
  const n = String(x ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return n || 'Neighbour';
};
const cleanCode = (x) => (typeof x === 'string' ? x.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) : '') || null;
const randomSeed = () => randomInt(1, 2 ** 31);
// FNV-1a. A street code picks its name, so a street reopened from an old link keeps its name.
const codeHash = (code) => {
  let h = 2166136261;
  for (let i = 0; i < code.length; i++) { h ^= code.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
const nameForCode = (code) => STREET_NAMES[codeHash(code) % STREET_NAMES.length];
const r1 = (x) => Math.round(x * 10) / 10;
const presets = () => E.PRESETS || {};
const firstPreset = () => Object.keys(presets())[0] ?? null;
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// ---------------------------------------------------------------------------------------------
// The engine adapter. Every call that rebuilds a dinner goes through here, so the integrator has
// one place to wire an engine hook if the engine grows one. Today it uses only public calls.
export const engineAdapter = {
  // A fresh dinner on this street at 17:00: new seed, the same name and code, these cooks seated
  // with their menus, the evening started. Humans are seated before startEvening, so anything the
  // engine plans for a human's first dinner (the staged Millers trip) must be decided there or later.
  freshDinner(old, { practice, cooks }) {
    const s = E.newStreet({ seed: randomSeed(), name: old.name, code: old.code, practice });
    // Event ids keep counting, so a client that missed the hello still plays the new dinner's events.
    if (Number.isInteger(old.evId) && Number.isInteger(s.evId)) s.evId = Math.max(s.evId, old.evId);    for (const { no, key, name, dinners, menu } of cooks) {
      const err = E.seatHuman(s, no, key, { name, dinners });
      if (err) continue;
      if (menu && E.setMenu(s, no, menu) && firstPreset()) E.setMenu(s, no, firstPreset());
    }
    E.startEvening(s);
    return s;
  },
  // A street with no cook skips its menu, so the title always shows a clock that moves.
  skipMenu(s) {
    if (s.phase === 'menu') E.startEvening(s);
  },
  // A fresh bot street for the title, warmed to somewhere between 17:08 and 17:40.
  warm(s, minutes) {
    this.skipMenu(s);
    for (let i = 0; i < minutes && s.phase === 'evening'; i++) E.tick(s);
    if (Array.isArray(s.ev)) s.ev.length = 0;
  },
  // A house's live electric draw, base load and floor left out. The engine's view carries it as
  // houses[i].kw; this is the fallback for an engine that does not.
  houseKw(s, vh) {
    if (typeof vh.kw === 'number') return vh.kw;
    try {
      const h = E.house(s, vh.no);
      const kw = (E.houseLoad?.(s, h) ?? 0) - (s.k?.base ?? 0);
      return kw > 0 ? r1(kw) : 0;
    } catch { return 0; }
  },
};

// `table` on join: a preset id, or four card ids (a mixed menu, after a first dinner).
// Anything else truthy still means "start cooking", with the cook's last menu.
function parseTable(x, dinners, lastMenu, k) {
  if (!x) return null;
  if (typeof x === 'string' && presets()[x]) return x;
  if (Array.isArray(x) && x.length === 4 && x.every((c) => typeof c === 'string') && !E.checkMenu({ k }, x)) {
    const p = Object.keys(presets()).find((id) => sameSet(presets()[id].cards, x));
    if (p) return p;
    if (dinners > 0) return [...x];
  }
  if (lastMenu) return lastMenu;
  return firstPreset();
}

export function createStreets({
  ledger = null,
  region = null,
  bootAt = Date.now(),
  devSpeed = false, // dev only: practice speed commands work on every street
  now = Date.now,
  log = (...a) => console.log('[streets]', ...a),
  logError = (...a) => console.error('[streets]', ...a),
} = {}) {
  const streets = new Map(); // code -> street record
  const conns = new Set();
  let timer = null;
  let coldStartMs = null;
  let ctxRegion = region;
  let waitUntil = null;
  let ledgerLoad = null;
  let peekCache = null;

  // ------------------------------------------------------------------------------------------
  // Sending

  function send(c, msg) {
    if (c.closed) return;
    const sock = c.socket;
    if (sock.readyState !== undefined && sock.readyState !== 1) return;
    try { sock.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch { /* a dying socket */ }
  }

  // One tick frame per distinct seat; spectators share one.
  function broadcast(st, events) {
    const cache = new Map();
    for (const c of st.conns) {
      const key = c.you ?? 0;
      let f = cache.get(key);
      if (!f) {
        f = JSON.stringify({ type: 'tick', view: E.view(st.s, c.you), events });
        cache.set(key, f);
      }
      send(c, f);
    }
  }

  const awakeSec = () => Math.round((now() - bootAt) / 1000);
  const publicCount = () => [...streets.values()].filter((st) => !st.practice).length;
  function serverInfo() {
    return { region: ctxRegion, awakeSec: awakeSec(), kitchens: kitchens(), coldStartMs, wokeAt: new Date(bootAt).toISOString() };
  }
  function kitchens() {
    let n = 0;
    for (const st of streets.values()) for (const seat of st.seats) if (seat.conn) n += 1;
    return n;
  }
  function stats() {
    let day = null;
    try { day = ledger ? ledger.day() : null; } catch (e) { logError('ledger.day', e); }
    return {
      type: 'stats', ...serverInfo(),
      streets: publicCount(),
      store: ledger ? ledger.mode : 'none',
      day: day ?? { dinners: 0, trips: 0, best: null, blame: [], firstWake: null },
    };
  }
  function sendStats(c) {
    c.lastStats = now();
    send(c, stats());
  }

  function hello(c, extra = {}) {
    const st = c.st;
    const k = st.s.k || {};
    send(c, {
      type: 'hello', player: c.player, you: c.you, name: c.seat ? c.seat.name : c.name,
      street: { name: st.s.name, code: st.code, practice: st.practice, speed: st.speed },
      cards: E.cardList(), presets: presets(),
      houses: E.HOUSE_NOS.map((no) => ({ no, x: E.houseX(no) })),
      k: Object.fromEntries(HELLO_K.filter((x) => k[x] !== undefined).map((x) => [x, k[x]])),
      view: E.view(st.s, c.you),
      server: serverInfo(),
      ...extra,
    });
    sendStats(c);
    if (st.s.phase === 'results' && E.results(st.s)) send(c, { type: 'results', results: E.results(st.s) });
  }

  // "Alex joined No. 5." to every other kitchen on the street.
  function announce(st, c) {
    if (!c.seat) return;
    const msg = JSON.stringify({ type: 'joined', no: c.seat.no, name: c.seat.name, text: `${c.seat.name} joined No. ${c.seat.no}.` });
    for (const o of st.conns) if (o !== c) send(o, msg);
  }

  // ------------------------------------------------------------------------------------------
  // Streets

  // A fresh code. With wantName, a code whose hash names that street, so the name survives a
  // swap to a new instance: the old link reopens the street under the same name.
  function newCode(wantName = null) {
    for (let i = 0; i < 400; i++) {
      let code = '';
      for (let j = 0; j < 4; j++) code += CODE_ABC[randomInt(CODE_ABC.length)];
      if (streets.has(code)) continue;
      if (wantName && i < 300 && nameForCode(code) !== wantName) continue;
      return code;
    }
    return `s${now().toString(36)}`;
  }
  const usedNames = () => new Set([...streets.values()].map((st) => st.s.name));
  function freeName() {
    const used = usedNames();
    for (let n = 1; n < 100; n++) {
      for (const base of STREET_NAMES) {
        const name = n === 1 ? base : `${base} ${n}`;
        if (!used.has(name)) return name;
      }
    }
    return `Street ${streets.size + 1}`;
  }
  function openStreet({ practice = false, code = null } = {}) {
    const count = [...streets.values()].filter((st) => st.practice === practice).length;
    if (count >= (practice ? MAX_PRACTICE : MAX_STREETS)) {
      // Make room by closing a street with nobody on it.
      const idle = [...streets.values()].find((st) => st.practice === practice && !st.conns.size && !st.seats.length);
      if (!idle) return null;
      streets.delete(idle.code);
    }
    let name;
    if (practice) {
      code = code && !streets.has(code) ? code : newCode();
      name = PRACTICE_NAME;
    } else if (code && !streets.has(code)) {
      // An old link: the name its code picks, if no street here has it.
      const n = nameForCode(code);
      name = usedNames().has(n) ? freeName() : n;
    } else {
      name = freeName();
      code = newCode(STREET_NAMES.includes(name) ? name : null);
    }
    const st = {
      code, practice, speed: 'play', next: now() + 1000,
      s: E.newStreet({ seed: randomSeed(), name, code, practice }),
      seats: [], conns: new Set(), emptySince: null, peekAt: 0, created: now(),
    };
    streets.set(code, st);
    log(`open ${practice ? 'practice' : 'street'} ${name} (${code}), ${streets.size} on this instance`);
    return st;
  }
  const humans = (st) => st.s.houses.filter((h) => h.human).length;
  const freeHouse = (st) => SEAT_ORDER.find((no) => !E.house(st.s, no).human) ?? null;
  // Mid-evening takeover: the bot house with the fewest guests. The Millers go last.
  function takeoverHouse(st) {
    let best = null;
    const guests = Object.fromEntries(E.view(st.s, null).houses.map((x) => [x.no, x.guests]));
    for (const no of SEAT_ORDER) {
      if (E.house(st.s, no).human) continue;
      const g = (guests[no] ?? 0) + (no === 9 ? 100 : 0);
      if (!best || g < best.g) best = { no, g };
    }
    return best ? best.no : null;
  }
  // A public click: a street with no cook on it, the one the title showed last first.
  function emptyPublicStreet() {
    return [...streets.values()]
      .filter((st) => !st.practice && !st.seats.length)
      .sort((a, b) => (b.peekAt - a.peekAt) || (b.created - a.created))[0] ?? null;
  }
  // The server is full of cooks: the first evening a takeover fits.
  function fallbackStreet() {
    return [...streets.values()].find((st) => !st.practice && seatable(st) && freeHouse(st)) ?? null;
  }
  // The title's street: the busiest public street, or a fresh one.
  function busiestStreet() {
    const live = (st) => st.seats.filter((x) => x.conn).length;
    return [...streets.values()]
      .filter((st) => !st.practice)
      .sort((a, b) => (live(b) - live(a)) || (b.seats.length - a.seats.length) || (b.created - a.created))[0] ?? null;
  }

  // Rebuild a street whose engine threw. Its cooks keep their houses on a fresh dinner at 17:00.
  function rebuild(st, err) {
    logError(`engine error on ${st.s.name}, rebuilding the street`, err);
    try {
      restart(st, st.seats.map((seat) => ({ seat, menu: seat.menu ?? null })));
    } catch (e) {
      // The engine will not even start a dinner: close the street, and its sockets reconnect.
      logError(`rebuild failed on ${st.s.name}, closing it`, e);
      streets.delete(st.code);
      for (const c of [...st.conns]) {
        detach(c);
        try { c.socket.close(1011, 'Street closed'); } catch { /* already gone */ }
      }
    }
  }

  // ------------------------------------------------------------------------------------------
  // Seats

  // A seat record for this connection on this street. Not yet in the engine.
  function makeSeat(c, st, no) {
    let key = c.player;
    let n = 2;
    while (st.seats.some((x) => x.key === key)) key = `${c.player}~${n++}`;
    // A second seat for the same player gets a name of its own, so two tabs never share one.
    let name = c.name;
    if (key !== c.player) {
      const used = new Set([...st.s.houses.map((h) => h.name), ...st.seats.map((x) => x.name)]);
      name = COOK_NAMES.find((x) => !used.has(x)) ?? `${c.name} ${n - 1}`;
    }
    return { base: c.player, key, no, conn: c, graceUntil: 0, name, dinners: c.dinners, menu: null };
  }
  function bind(c, seat) {
    c.seat = seat;
    c.you = seat.no;
    c.wantSeat = false;
  }

  // Seat a cook on a street as it stands (menu, mid-evening takeover, or results).
  function seatIn(c, st, no) {
    const seat = makeSeat(c, st, no);
    // Validate the remembered menu before the engine trusts it. A first dinner takes presets only.
    let lastMenu = null;
    if (Array.isArray(c.lastMenu) && !E.checkMenu({ k: st.s.k }, c.lastMenu)) {
      const preset = Object.values(presets()).some((p) => p.cards.length === 4 && p.cards.every((x) => c.lastMenu.includes(x)));
      if (c.dinners > 0 || preset) lastMenu = c.lastMenu;
    }
    const err = E.seatHuman(st.s, no, seat.key, { name: seat.name, dinners: c.dinners, lastMenu });
    if (err) return false;
    st.seats.push(seat);
    bind(c, seat);
    return true;
  }

  // A fresh dinner at 17:00 for these cooks, and a hello to everyone on the street.
  function restart(st, cooks) {
    const old = st.s;
    st.s = engineAdapter.freshDinner(old, {
      practice: st.practice,
      cooks: cooks.map(({ seat, menu }) => {
        const h = E.house(old, seat.no);
        // A dinner served before this click counts, so a second dinner is never a first one.
        const served = h?.human && h.player === seat.key && old.phase === 'results' ? 1 : 0;
        const dinners = Math.max(seat.dinners ?? 0, (h?.human ? h.dinners ?? 0 : 0) + served);
        seat.dinners = dinners;
        if (menu) seat.menu = menu;
        return { no: seat.no, key: seat.key, name: seat.name, dinners, menu: seat.menu };
      }),
    });
    st.seats = cooks.map((x) => x.seat);
    for (const seat of st.seats) seat.autoMenu = null;
    st.speed = 'play';
    st.next = now() + 1000;
    for (const o of st.conns) hello(o);
    log(`${cooks.map((x) => x.seat.name).join(', ') || 'nobody'} at 17:00 on ${st.s.name}`);
  }

  // The grace ran out: a bot takes the house back.
  function dropSeat(st, seat) {
    st.seats = st.seats.filter((x) => x !== seat);
    try {
      E.unseatHuman(st.s, seat.no);
      // In the menu the neighbour brings back its own table and its own manner.
      const h = E.house(st.s, seat.no);
      const nb = E.NEIGHBOURS?.[seat.no];
      if (st.s.phase === 'menu' && h && !h.human && nb) {
        h.menu = [...nb.menu];
        h.style = nb.style;
      }
    } catch (e) { logError('unseat', e); }
    log(`${seat.name} left No. ${seat.no} on ${st.s.name}`);
  }

  function attach(c, st) {
    c.st = st;
    st.conns.add(c);
    st.emptySince = null;
  }
  // A dropped seat keeps its house for one evening in the menu and the evening (a hidden tab, a
  // phone that slept, a swapped instance), 20 s on the results card or after a leave.
  function detach(c, { leave = false } = {}) {
    const st = c.st;
    if (!st) return;
    if (c.seat) {
      c.seat.conn = null;
      c.seat.graceUntil = now() + (leave || st.s.phase === 'results' ? GRACE_SHORT_MS : GRACE_MS);
    }
    st.conns.delete(c);
    c.st = null; c.seat = null; c.you = null; c.wantSeat = false;
  }

  // A reconnect inside the grace finds its house again. With two dropped seats for one player,
  // the one at lastNo wins.
  function findGraceSeat(base, code, practice, lastNo = null) {
    const pool = code ? [streets.get(code)].filter(Boolean) : [...streets.values()].filter((st) => st.practice === practice);
    for (const st of pool) {
      const mine = st.seats.filter((x) => x.base === base && !x.conn);
      const seat = mine.find((x) => x.no === lastNo) ?? mine[0];
      if (seat) return { st, seat };
    }
    // The client saw its socket close before the server did. A rejoin by code that names its own
    // house takes the seat over from the stale socket. lastNo lives in that tab's memory only.
    const st = code ? streets.get(code) : null;
    const stale = st && lastNo ? st.seats.find((x) => x.base === base && x.no === lastNo && x.conn) : null;
    if (stale) {
      const old = stale.conn;
      detach(old);
      try { old.socket.close(4000, 'Replaced'); } catch { /* already gone */ }
      return { st, seat: stale };
    }
    return null;
  }
  // A house can be taken in the menu, or mid-evening until 18:40.
  const seatable = (st) => st.s.phase === 'menu' || (st.s.phase === 'evening' && st.s.left >= LATE_JOIN_LEFT);

  // A cook who picked a menu while the street could not start one: the menu, then ready.
  function pickNow(st, seat, menu) {
    if (!menu) return;
    if (st.s.phase === 'menu') {
      E.setMenu(st.s, seat.no, menu);
      E.ready(st.s, seat.no);
      seat.autoMenu = null;
    } else {
      seat.autoMenu = menu; // the next menu opens and this cook is ready at once
    }
  }

  // ------------------------------------------------------------------------------------------
  // The clock

  function afterEvents(st, events) {
    let dinner = false;
    let phase = null;
    for (const e of events) {
      if (e.type === 'dinner') dinner = true;
      if (e.type === 'phase') phase = e.phase;
    }
    if (dinner) {
      const r = E.results(st.s);
      for (const c of st.conns) send(c, { type: 'results', results: r });
      if (!st.practice && ledger && r && r.houses.some((h) => h.human)) keepAlive(ledger.recordDinner(r));
    }
    if (phase) {
      if (phase === 'results') {
        // The evening is over: a seat still away gets the short grace from here.
        const cut = now() + GRACE_SHORT_MS;
        for (const seat of st.seats) if (!seat.conn) seat.graceUntil = Math.min(seat.graceUntil, cut);
      }
      if (phase === 'menu') {
        let moved = false;
        // Watchers waiting for the next menu take the free houses.
        for (const c of [...st.conns]) {
          if (!c.wantSeat || c.seat) continue;
          const no = freeHouse(st);
          if (no && seatIn(c, st, no)) {
            if (c.table) c.seat.autoMenu = c.table;
            hello(c);
            announce(st, c);
          }
        }
        // Cooks who pressed "Cook again" during the results are ready with their menus.
        for (const seat of st.seats) {
          if (!seat.autoMenu || st.s.phase !== 'menu') continue;
          pickNow(st, seat, seat.autoMenu);
          moved = true;
        }
        // A street with no cook goes straight to its evening.
        if (!st.seats.length) { engineAdapter.skipMenu(st.s); moved = true; }
        if (moved) broadcast(st, []);
      }
      for (const c of st.conns) sendStats(c);
    }
  }

  function keepAlive(p) {
    const safe = Promise.resolve(p).catch((e) => logError('ledger', e));
    try { if (waitUntil) waitUntil(safe); } catch { /* no context */ }
  }

  function runTicks(st, n) {
    const all = [];
    for (let i = 0; i < n; i++) {
      let ev;
      try { ev = E.tick(st.s); } catch (e) { rebuild(st, e); return; }
      all.push(...ev);
    }
    broadcast(st, all);
    afterEvents(st, all);
  }

  function loop() {
    const t = now();
    for (const st of [...streets.values()]) {
      try { loopStreet(st, t); } catch (e) { logError(`loop on ${st.s?.name}`, e); }
    }
    for (const c of conns) {
      if (c.st && c.st.s.phase !== 'evening' && t - c.lastStats >= STATS_EVERY_MS) sendStats(c);
    }
  }

  function loopStreet(st, t) {
    for (const seat of [...st.seats]) if (!seat.conn && seat.graceUntil <= t) dropSeat(st, seat);
    if (!st.seats.length && !st.practice && st.s.phase === 'menu') engineAdapter.skipMenu(st.s);
    const rate = SPEEDS[st.speed] ?? 1;
    if (rate) {
      const step = 1000 / rate;
      let n = 0;
      while (st.next <= t && n < MAX_CATCHUP) { n += 1; st.next += step; }
      if (st.next <= t) st.next = t + step; // a long stall: skip ahead, never burst
      if (n) runTicks(st, n);
    } else {
      st.next = t + 1000;
    }
    if (!st.conns.size && !st.seats.length) {
      if (st.emptySince === null) st.emptySince = t;
      if (st.practice || t - Math.max(st.emptySince, st.peekAt) >= IDLE_DROP_MS) {
        streets.delete(st.code);
        log(`close ${st.s.name} (${st.code}), ${streets.size} on this instance`);
      }
    }
  }

  // ------------------------------------------------------------------------------------------
  // The title peek: GET /api/peek. No socket, no seat. The busiest public street, or the one an
  // invite names, or a fresh bot street that keeps cooking while titles look at it.

  function peek(want = null) {
    start();
    const t = now();
    const code = cleanCode(want);
    if (peekCache && peekCache.at + PEEK_CACHE_MS > t && peekCache.want === code) {
      const st = streets.get(peekCache.code);
      if (st) { st.peekAt = t; return peekCache.body; }
    }
    let st = code ? streets.get(code) : null;
    if (st?.practice) st = null;
    st ??= busiestStreet();
    if (!st) {
      st = openStreet();
      if (st) {
        try { engineAdapter.warm(st.s, 8 + randomInt(33)); } catch (e) { logError('warm', e); }
        st.next = t + 1000;
      }
    }
    if (!st) return null;
    st.peekAt = t;
    const v = E.view(st.s, null);
    const body = {
      street: st.s.name, code: st.code, clock: v.clock, t: v.t, phase: v.phase,
      dark: v.grid?.dark ?? null, load: v.grid?.load ?? 0, cap: v.grid?.cap ?? st.s.k?.cap ?? 24,
      houses: v.houses.map((h) => ({ no: h.no, name: h.name, kw: engineAdapter.houseKw(st.s, h), human: !!h.human })),
      kitchens: kitchens(), streets: publicCount(), awake: awakeSec(),
      presets: Object.values(presets()).map((p) => ({ id: p.id, name: p.name, cards: p.cards })),
    };
    // An invite to a street with a cook mid-dinner: the house a newcomer would take, and its menu.
    // The title shows it, and the join asks for it by lastNo, so the pick and the seat agree.
    if (code && st.code === code && humans(st) > 0 && seatable(st) && st.s.phase === 'evening') {
      const no = takeoverHouse(st);
      if (no) body.take = { no, name: E.house(st.s, no).name, cards: [...E.house(st.s, no).menu] };
    }
    peekCache = { at: t, want: code, code: st.code, body };
    return body;
  }

  // ------------------------------------------------------------------------------------------
  // Messages

  function onJoin(c, m) {
    detach(c);
    const player = typeof m.player === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(m.player) ? m.player : null;
    if (!player) return send(c, { type: 'error', reason: 'Bad player id.' });
    c.player = player;
    c.name = cleanName(m.name);
    c.dinners = Number.isInteger(m.dinners) && m.dinners >= 0 ? Math.min(m.dinners, 1e6) : 0;
    c.lastMenu = Array.isArray(m.lastMenu) && m.lastMenu.length === 4 && m.lastMenu.every((x) => typeof x === 'string') ? m.lastMenu.slice(0, 4) : null;
    const code = cleanCode(m.street);
    const practice = m.practice === true;
    const lastNo = Number.isInteger(m.lastNo) && E.HOUSE_NOS.includes(m.lastNo) ? m.lastNo : null;
    const table = parseTable(m.table, c.dinners, c.lastMenu, E.K);
    c.table = table;

    // 1. Back inside the grace: the same house. A dinner still cooking carries on. A click on
    //    the results card ("Cook again") starts the next one.
    const back = findGraceSeat(player, code, practice, lastNo);
    if (back) {
      const { st, seat } = back;
      seat.conn = c; seat.graceUntil = 0;
      if (seat.key === seat.base) seat.name = c.name; // a second seat keeps its own name
      bind(c, seat);
      attach(c, st);
      const h = E.house(st.s, seat.no);
      if (!h.human || h.player !== seat.key) E.seatHuman(st.s, seat.no, seat.key, { name: seat.name, dinners: c.dinners });
      if (table && st.s.phase !== 'evening') {
        if (st.seats.every((x) => x === seat)) return restart(st, [{ seat, menu: table }]);
        pickNow(st, seat, table);
      }
      hello(c, { resumed: st.s.phase === 'evening' });
      broadcast(st, []);
      return;
    }

    // 2. Route. An invite or an old link finds its street, or opens it again under its code.
    //    A public click takes a street with no cook on it. Practice is always its own street.
    let st = null;
    if (code) {
      const found = streets.get(code);
      if (!found) st = openStreet({ code, practice });
      else if (found.practice === practice) st = found; // a practice street never takes a public cook
    }
    if (!st && practice) st = openStreet({ practice: true });
    else if (!st) st = emptyPublicStreet() ?? openStreet() ?? fallbackStreet();
    if (!st) return send(c, { type: 'error', reason: 'Every street is full. Try again in a minute.' });
    attach(c, st);

    // 3. No other cook here: a fresh dinner at 17:00, in the house the link names if it names one.
    if (!st.seats.length) {
      const seat = makeSeat(c, st, code && lastNo ? lastNo : SEAT_ORDER[0]);
      bind(c, seat);
      const menu = table ?? (Array.isArray(c.lastMenu) && !E.checkMenu({ k: st.s.k }, c.lastMenu) ? c.lastMenu : null) ?? firstPreset();
      return restart(st, [{ seat, menu }]);
    }

    // 4. Another cook is here. Take a house as the street stands: lastNo if a bot holds it, else
    //    a bot house live mid-evening, else a free house in the menu or on the results card.
    let no = null;
    const lastFree = lastNo && !E.house(st.s, lastNo).human ? lastNo : null;
    if (st.s.phase === 'evening') no = seatable(st) ? (code && lastFree ? lastFree : takeoverHouse(st)) : null;
    else no = (code && lastFree) || freeHouse(st);
    if (no && seatIn(c, st, no)) {
      if (st.s.phase !== 'evening') pickNow(st, c.seat, table);
      hello(c);
      announce(st, c);
    } else {
      c.wantSeat = true; // watch until the next menu
      hello(c);
    }
    broadcast(st, []);
  }

  function onMessage(c, raw) {
    if (c.closed) return;
    const t = now();
    if (t - c.rateAt >= 1000) { c.rateAt = t; c.rateN = 0; }
    if (++c.rateN > MSG_PER_SEC) return;
    if (typeof raw !== 'string' || raw.length > MSG_MAX) return send(c, { type: 'error', reason: 'Bad message.' });
    let m;
    try { m = JSON.parse(raw); } catch { return send(c, { type: 'error', reason: 'Bad message.' }); }
    if (!m || typeof m !== 'object') return send(c, { type: 'error', reason: 'Bad message.' });
    try {
      handle(c, m);
    } catch (e) {
      logError(`message ${m.type}`, e);
      send(c, { type: 'error', reason: 'Server error.' });
    }
  }

  function handle(c, m) {
    if (m.type === 'join') return onJoin(c, m);
    if (m.type === 'ping') return send(c, { type: 'pong' });
    const st = c.st;
    if (!st) return send(c, { type: 'error', reason: 'Join first.' });
    const s = st.s;
    const no = c.you;
    const ack = (err, extra = {}) => send(c, { type: 'ack', ...(m.id !== undefined ? { id: m.id } : {}), ok: !err, reason: err || null, ...extra });

    switch (m.type) {
      case 'preset': {
        if (!no) return ack('You are watching.');
        const err = E.setMenu(s, no, String(m.table));
        ack(err);
        if (!err) broadcast(st, []);
        return;
      }
      case 'menu': {
        if (!no) return ack('You are watching.');
        const cards = Array.isArray(m.cards) ? m.cards.slice(0, 5).map(String) : null;
        const err = E.setMenu(s, no, cards);
        ack(err);
        if (!err) broadcast(st, []);
        return;
      }
      case 'ready': {
        if (!no) return ack('You are watching.');
        const err = E.ready(s, no);
        ack(err);
        if (!err) broadcast(st, []);
        return;
      }
      case 'act': {
        if (!no) return ack('You are watching.');
        if (!VERBS.has(m.verb)) return ack('Unknown verb.');
        const r = E.act(s, no, {
          verb: m.verb,
          card: typeof m.card === 'string' ? m.card.slice(0, 24) : undefined,
          guard: m.guard === true,
        });
        send(c, { type: 'ack', ...(m.id !== undefined ? { id: m.id } : {}), ok: !!r.ok, reason: r.reason ?? null });
        // The tap lands for everyone at once: the load moves, and a trip goes dark now.
        if (r.ok || r.events?.length) {
          broadcast(st, r.events || []);
          afterEvents(st, r.events || []);
        }
        return;
      }
      case 'practice': {
        if (!st.practice && !devSpeed) return ack('Practice streets only.');
        if (!no) return ack('You are watching.');
        const cmd = m.cmd;
        if (cmd === 'step') {
          runTicks(st, 5);
          st.next = now() + 1000 / (SPEEDS[st.speed] || 1);
        } else if (cmd in SPEEDS) {
          if (st.speed !== cmd) st.next = now() + 1000 / (SPEEDS[cmd] || 1);
          st.speed = cmd;
        } else return ack('Unknown command.');
        return ack(null, { speed: st.speed });
      }
      case 'leave':
        detach(c, { leave: true });
        return;
      default:
        return send(c, { type: 'error', reason: 'Unknown message.' });
    }
  }

  // ------------------------------------------------------------------------------------------
  // The public face

  function start() {
    if (timer) return;
    timer = setInterval(loop, LOOP_MS);
    if (timer.unref) timer.unref(); // open sockets keep the process alive, the clock does not
  }

  function loadLedger() {
    if (!ledgerLoad && ledger) ledgerLoad = Promise.resolve().then(() => ledger.load()).catch((e) => logError('ledger load', e));
    return ledgerLoad ?? Promise.resolve();
  }

  return {
    start,
    loadLedger,

    // Set once the instance is up (onStart finished).
    markReady(ms) {
      if (coldStartMs === null) coldStartMs = Math.max(0, Math.round(ms ?? now() - bootAt));
    },

    // Per request: the region the runtime reports and a waitUntil for ledger writes.
    useContext(ctx) {
      try {
        const r = ctx?.server?.region;
        if (r) ctxRegion = r;
        if (typeof ctx?.waitUntil === 'function') waitUntil = ctx.waitUntil.bind(ctx);
      } catch { /* a context without these fields */ }
    },

    // A new socket. Returns the handle the transport calls on message and close.
    connect(socket) {
      start();
      loadLedger();
      const c = {
        socket, st: null, seat: null, you: null, player: null, name: 'Neighbour', dinners: 0, lastMenu: null,
        table: null, wantSeat: false, lastStats: 0, rateAt: 0, rateN: 0, closed: false,
      };
      conns.add(c);
      return {
        message: (data) => onMessage(c, typeof data === 'string' ? data : String(data ?? '')),
        close: () => {
          if (c.closed) return;
          detach(c);
          c.closed = true;
          conns.delete(c);
        },
      };
    },

    stats,
    peek,

    // Stop the clock and close every socket (1012: the client reconnects at once).
    shutdown(code = 1012, reason = 'Server restarting') {
      if (timer) clearInterval(timer);
      timer = null;
      for (const c of [...conns]) {
        try { c.socket.close(code, reason); } catch { /* already gone */ }
      }
    },

    // For tests and logs.
    debug() {
      return [...streets.values()].map((st) => ({
        code: st.code, name: st.s.name, practice: st.practice, phase: st.s.phase, t: st.s.t, dinner: st.s.dinner,
        speed: st.speed, conns: st.conns.size, seats: st.seats.map((x) => ({ no: x.no, live: !!x.conn })),
      }));
    },
  };
}
