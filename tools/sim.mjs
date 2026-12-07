// Balance sim (v3). House No. 7 runs a strategy; the five neighbours are the engine's bots.
// Every strategy plays through act() and reads only view(), the same surface a human client has.
// Exits non-zero when a band fails. v3: no scheduled cut, no hold verb, no restore surge; a trip
// costs the blamed house one plate (V3_BRIEF.md section 6).
// Usage: node tools/sim.mjs [seeds=500] [--seed0=1000] [--k.cap=24 --k.floor=4 ...] [--card.tea.batch=6]
//        [--only=good,idle] [--verbose]
import {
  newStreet, seatHuman, setMenu, startEvening, tick, act as engineAct, view, results, clock, CARD,
} from '../netlify/server/engine.mjs';
import { isKeeps } from '../netlify/server/cards.mjs';

// act() hands its events to the caller. The sim keeps them in SINK so the trip asserts see them.
let SINK = null;
const act = (s, no, a) => { const r = engineAct(s, no, a); if (SINK) SINK.push(...r.events); return r; };

const argv = process.argv.slice(2);
const N = Number(argv.find((a) => !a.startsWith('--')) ?? 500);
const flags = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => {
  const [key, val] = a.slice(2).split('=');
  return [key, val ?? true];
}));
const K_OVR = {};
for (const [key, val] of Object.entries(flags)) if (key.startsWith('k.')) K_OVR[key.slice(2)] = Number(val);
// Card overrides for tuning, e.g. --card.tea.batch=6 (mutates the shared card table for this run only).
for (const [key, val] of Object.entries(flags)) if (key.startsWith('card.')) { const [, id, f] = key.split('.'); CARD[id][f] = Number(val); }
const ONLY = flags.only ? String(flags.only).split(',') : null;
const VERBOSE = !!flags.verbose;
const SEED0 = Number(flags.seed0 ?? 1000);
const ME = 7;
const ROOM = Number(flags.room ?? 8); // keepWelcome: a skilled host boils when the pot has room for this many

// ---------------------------------------------------------------------------------------------
// Reading the view the way a player does.
function look(s) {
  const v = view(s, ME);
  const tiles = Object.fromEntries(v.me.tiles.map((x) => [x.card, x]));
  const mine = v.houses.find((h) => h.no === ME);
  const incoming = v.groups.filter((g) => g.state === 'walking' && g.h === ME).reduce((a, g) => a + g.size, 0);
  // The most one round can ask for: the biggest group seated here or walking here.
  const nextNeed = Math.max(0, ...v.groups.filter((g) => g.h === ME && ['seated', 'restless', 'leaving', 'walking'].includes(g.state)).map((g) => g.size));
  return {
    v, t: v.t, tiles, nextNeed, live: !v.grid.dark, head: v.grid.cap - v.grid.load, band: v.grid.band,
    seated: mine.guests, incoming, menu: v.me.menu, gas: v.me.gas,
    tell: v.houses.some((h) => h.no !== ME && h.tell),
  };
}
const on = (x) => !!x.src;
const doneish = (x) => ['hot', 'risk', 'cold', 'dried', 'burnt', 'lost'].includes(x.state);
const tap = (s, verb, card, guard = true) => act(s, ME, { verb, card, guard });

// Switch an electric dish on only with room to spare.
function careOn(s, L, card, margin = 0.3) {
  const x = L.tiles[card];
  if (on(x)) return true;
  if (!L.live || x.state === 'lost') return false;
  if (L.head >= x.kw + margin) return tap(s, 'toggle', card).ok;
  return false;
}
function off(s, L, card) {
  if (on(L.tiles[card])) tap(s, 'toggle', card, false);
}

// Welcome upkeep shared by the drink-making strategies. A skilled host boils a full pot: it waits
// until the pot has room for `room` servings, unless the next round would come up short.
function keepWelcome(s, L, { spare = 2, gasOk = true, pre = true, room = ROOM } = {}) {
  const w = L.tiles[L.menu[0]];
  if (on(w)) return;
  const c = CARD[w.card];
  const soon = pre && [[0, 18], [36, 48], [66, 80]].some(([a, b]) => L.t >= a && L.t <= b) ? 3 : 0;
  const want = Math.min(c.cap, L.seated + L.incoming + spare + soon);
  if (w.stock >= want || w.stock >= c.cap) return;
  if (c.total === null && c.cap - w.stock < room && w.stock >= L.nextNeed) return;
  if (c.total !== null) { if (w.left > 0) tap(s, 'make', w.card); return; }
  if (L.live) careOn(s, L, w.card, 0.3);
  else if (gasOk && w.gas && L.gas >= 6 && !Object.values(L.tiles).some((x) => x.src === 'gas')) tap(s, 'gas', w.card);
}

// The good cook's dish plan for a menu with an oven or plate main and plate sides.
function cookWell(s, L, mem, { sideAt = 90, rewarmFrom = 106 } = {}) {
  const main = L.tiles[L.menu[1]];
  const sides = [L.tiles[L.menu[2]], L.tiles[L.menu[3]]].filter((x) => x.state !== 'fresh');
  // Main: on from 17:02 until it is done (it must make 10 minutes by 18:00 for the cold stove).
  if (!doneish(main) && L.t >= 2) careOn(s, L, main.card);
  for (const x of sides) {
    if (!doneish(x) && L.t >= sideAt) careOn(s, L, x.card);
  }
  // Finished dishes come off, then go back on for the last minutes so they are hot at seven.
  for (const x of [main, ...sides]) {
    if (!doneish(x) || x.state === 'burnt' || x.state === 'dried') continue;
    if (L.t >= rewarmFrom) careOn(s, L, x.card);
    else off(s, L, x.card);
  }
}

// Obey the next-up cues, top first, one tap a second. Skilled players add pre-stocking.
function followCues(s, L, { guardOnly = true } = {}) {
  for (const c of L.v.me.cues) {
    if (!c.act) continue;
    if (c.act === 'off') {
      const ids = c.cards ?? [c.card];
      const id = ids.find((x) => on(L.tiles[x]));
      if (id) { tap(s, 'toggle', id, false); return true; }
      continue;
    }
    const x = L.tiles[c.card];
    if (c.act === 'gas' ? x.src === 'gas' : on(x)) continue;
    const r = c.act === 'gas' ? tap(s, 'gas', c.card) : tap(s, 'toggle', c.card, guardOnly);
    if (r.ok) return true;
  }
  return false;
}

// Do what one cue asks. Guard on the first tap; a 'risk' answer is never retapped here.
// Returns the ack, or null when there was nothing to tap.
function obeyCue(s, L, c) {
  if (!c || !c.act) return null;
  if (c.act === 'off') {
    const id = (c.cards ?? [c.card]).find((x) => L.tiles[x] && on(L.tiles[x]));
    return id ? tap(s, 'toggle', id, false) : null;
  }
  const x = L.tiles[c.card];
  if (!x) return null;
  // 'gas' moves the card onto the ring from any source, the dark kettle included (one tap).
  if (c.act === 'gas') return x.src === 'gas' ? null : tap(s, 'gas', c.card);
  if (on(x)) return null;
  return tap(s, 'toggle', c.card);
}
const cueKey = (c) => `${c.k}:${c.card ?? ''}:${c.no ?? ''}:${(c.cards ?? []).join(',')}`;

// A first-dinner human with reaction time. Remembers when the current top cue first became
// cues[0], taps it once at seen + lag if it is still on top, never retaps a cue that answered
// 'risk' while it stays on top, and taps nothing before firstTap.
function lagFollower({ lag, firstTap = 0, menu = 'zw' }) {
  return {
    menu, first: true,
    step(s, L, mem) {
      const c = L.v.me.cues[0];
      const key = c ? cueKey(c) : null;
      if (key !== mem.key) { mem.key = key; mem.seen = L.t; mem.done = false; }
      if (!c || !c.act || mem.done || L.t < firstTap || L.t < mem.seen + lag) return;
      mem.done = true;
      const r = obeyCue(s, L, c);
      if (r && r.reason === 'risk') (mem.risks ??= []).push(`${c.k}:${c.act}`);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Strategies for No. 7. first: whether the server's first-dinner flag is on (ties go to the human).
const STRATS = {
  'bots-only': { bot: true },
  idle: { menu: 'zw', first: true, step() {} },
  naive: {
    menu: 'zw', first: true,
    step(s, L) {
      if (L.t === 0) for (const id of L.menu) if (!CARD[id].sources.some((x) => x.src === 'none')) tap(s, 'toggle', id, false);
    },
  },
  'tea-only': {
    menu: 'zw', first: true,
    step(s, L) {
      const w = L.tiles.tea;
      if (on(w) || w.stock >= L.seated + 2 || w.stock >= 16) return;
      if (L.live) tap(s, 'toggle', 'tea');
      else if (L.gas >= 6) tap(s, 'gas', 'tea');
    },
  },
  'cook-only': { menu: 'zw', first: true, step(s, L, mem) { cookWell(s, L, mem); } },
  'tutorial-follower': {
    // A first-dinner player who does what the next-up line says, at once, one tap a second.
    // It reads cues[0] only, the one line the screen shows. When that cue names no action it waits.
    // Guard on every tap, never the second tap on "Tap again to risk it".
    menu: 'zw', first: true,
    step(s, L, mem) {
      const c = L.v.me.cues[0];
      const r = obeyCue(s, L, c);
      if (r && r.reason === 'risk') (mem.risks ??= []).push(`${c.k}:${c.act}`);
    },
  },
  // Real humans: they see the top cue, react `lag` seconds later, tap once, and give up on a cue
  // that answered "Tap again to risk it". Step 13 onward (BALANCE.md).
  'human-lag3': lagFollower({ lag: 3 }),
  'human-lag2': lagFollower({ lag: 2 }),
  'human-lag6': lagFollower({ lag: 6 }),
  'lead-like': lagFollower({ lag: 6, firstTap: 8 }),
  'human-lag3-us': lagFollower({ lag: 3, menu: 'us' }),
  'two-hints': {
    // Diagnostic, not a band: DESIGN_V2's literal follower. Kettle at 17:00, main at 17:20, nothing else.
    menu: 'zw', first: true,
    step(s, L, mem) {
      if (L.t === 0) tap(s, 'toggle', 'tea');
      if (L.t >= 20 && !mem.mainOn) { if (L.live && tap(s, 'toggle', L.menu[1]).ok) mem.mainOn = true; }
    },
  },
  good: {
    // The cue-follower plus skill: drinks stocked before each wave, a full pot each boil.
    menu: process.env.GOOD_MENU ? (process.env.GOOD_MENU.includes(',') ? process.env.GOOD_MENU.split(',') : process.env.GOOD_MENU) : 'zw', first: false,
    step(s, L) { if (!followCues(s, L)) keepWelcome(s, L); },
  },
  'scripted-good': {
    // Diagnostic: the first hand-written planner (main 17:02 until done, sides 18:30, rewarm 18:46).
    menu: 'zw', first: false,
    step(s, L, mem) { keepWelcome(s, L); cookWell(s, L, mem); },
  },
  'grid-light': {
    // Orange crush, road-runner on the plate (1.5 kW, the lightest main), rice on gas, coleslaw.
    menu: ['crush', 'roadrunner', 'rice', 'coleslaw'], first: false,
    step(s, L) {
      keepWelcome(s, L);
      const m = L.tiles.roadrunner;
      if (!doneish(m)) careOn(s, L, 'roadrunner', 0.2);
      else if (L.t >= 106 && !['dried', 'burnt', 'lost'].includes(m.state)) careOn(s, L, 'roadrunner', 0.2);
      else off(s, L, 'roadrunner');
      const r = L.tiles.rice;
      if (!doneish(r) && !on(r) && L.t >= 78 && L.gas > 0) tap(s, 'gas', 'rice');
    },
  },
  'late-saboteur': {
    // The good evening, then from 18:40 it boils the kettle into a full street on purpose.
    menu: 'zw', first: false,
    step(s, L, mem) {
      const w = L.tiles.tea;
      if (!mem.sabotaged && L.t >= 100 && L.t <= 112 && L.live && !on(w) && w.stock < 16 && L.head < 2.2) {
        tap(s, 'toggle', 'tea', false);
        mem.sabotaged = true;
        return;
      }
      if (!followCues(s, L) && L.t < 88) keepWelcome(s, L);
    },
  },
};

// ---------------------------------------------------------------------------------------------
function runOne(name, seed) {
  const st = STRATS[name];
  const s = newStreet({ seed, k: K_OVR, firstDinnerHumans: !!st.first });
  if (!st.bot) {
    seatHuman(s, ME, 'sim', { name: 'You', firstDinner: !!st.first });
    const err = setMenu(s, ME, st.menu);
    if (err) throw new Error(`${name}: ${err}`);
  }
  startEvening(s);
  const mem = {};
  let firstSeatG1 = null;
  let maxSeat = 0;
  let firstSeatMe = null;
  const waveSeat = { A: false, B: false, C: false };
  const quiet = new Array(12).fill(0); // lit minutes with no cue that names an action, per 10 min
  // Lose-a-plate asserts. plateBad: a blamed trip that did not remove exactly one plate (or
  // removed none while the house still had one to lose). restoreTrips: a trip with no switch-on.
  let plateBad = 0, restoreTrips = 0, cups = 0;
  const losable = (h) => h.menu.slice(1).filter((id) => !isKeeps(CARD[id]) && !h.dishes[id].lost).length;
  const lostBefore = Object.fromEntries(s.houses.map((h) => [h.no, losable(h)]));
  const checkTrips = (evs) => {
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.type !== 'trip') continue;
      const h = s.houses.find((x) => x.no === e.no);
      const now = losable(h);
      const before = lostBefore[e.no];
      if (e.kind !== 'switch' || !e.card || !e.src) restoreTrips += 1;
      const lostEv = evs.find((x) => x.type === 'lost' && x.no === e.no && x.id > e.id);
      const brEv = evs.find((x) => x.type === 'breaker' && x.no === e.no && x.id > e.id);
      if (before > 0) {
        if (!e.lost || now !== before - 1 || !h.dishes[e.lost]?.lost || !lostEv || lostEv.card !== e.lost) plateBad += 1;
      } else if (e.lost || now !== 0) plateBad += 1;
      if (!brEv || !Array.isArray(brEv.cards)) plateBad += 1;
      lostBefore[e.no] = now;
    }
  };
  while (s.phase === 'evening') {
    if (!st.bot) {
      const L = look(s);
      if (L.live && !L.v.me.cues.some((c) => c.act)) quiet[Math.min(11, Math.floor(L.t / 10))] += 1;
      SINK = [];
      st.step(s, L, mem);
      checkTrips(SINK);
      SINK = null;
    }
    const ev = tick(s);
    checkTrips(ev);
    for (const e of ev) if (e.type === 'round' && e.no === ME && e.served) cups += s.groups.find((g) => g.id === e.g).size;
    for (const e of ev) if (e.type === 'seat' && e.g === 1 && firstSeatG1 === null) firstSeatG1 = e.no;
    for (const e of ev) if (e.type === 'seat' && e.no === ME) {
      if (firstSeatMe === null) firstSeatMe = e.t;
      waveSeat[s.groups.find((g) => g.id === e.g).wave] = true;
    }
    for (const h of s.houses) {
      let n = 0;
      for (const g of s.groups) if (g.house === h.no && ['seated', 'restless', 'leaving'].includes(g.state)) n += g.size;
      maxSeat = Math.max(maxSeat, n);
    }
  }
  const r = results(s);
  const me = r.houses.find((h) => h.no === ME);
  const waves = {};
  for (const g of s.groups) {
    if (!['seated', 'restless', 'leaving'].includes(g.state)) continue;
    const key = g.house === ME ? 'No.7' : s.houses.find((h) => h.no === g.house).name;
    waves[key] ??= { A: 0, B: 0, C: 0 };
    waves[key][g.wave] += g.size;
  }
  // The winner was blamed for a trip: any house at rank 1 with trips > 0.
  const winnerTripped = r.houses.some((h) => h.rank === 1 && h.trips > 0);
  const blamed = r.houses.filter((h) => h.trips > 0);
  const blamed1st = blamed.filter((h) => h.rank === 1).length;
  // A side that is not done at 19:00 (raw or still cooking).
  const sideRaw = me.plate.slice(1).some((p) => p.state === 'raw' || p.state === 'cooking');
  // The staged trip: the Millers (No. 9) blamed for a trip from 17:10 to 17:13.
  const staged = s.trips.some((x) => x.no === 9 && x.t >= s.k.stageFrom && x.t <= s.k.stageTo);
  const lost7 = me.lost.length;
  return { r, me, firstSeatG1, maxSeat, trips: s.trips, waves, firstSeatMe, waveSeat, quiet, winnerTripped, blamedN: blamed.length, blamed1st,
    risks: mem.risks ?? [], sideRaw, plateBad, restoreTrips, staged, boils: me.boils, cups, lost7, first: !!st.first && !st.bot };
}

const pct = (x) => `${(100 * x).toFixed(1)}%`;
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : NaN; };

const out = {};
const names = Object.keys(STRATS).filter((n) => !ONLY || ONLY.includes(n));
const t0 = performance.now();
for (const name of names) {
  const rows = [];
  for (let i = 0; i < N; i++) rows.push(runOne(name, SEED0 + i));
  out[name] = rows;
}

// Per-strategy summary.
const byHouse = (rows) => {
  const acc = {};
  for (const x of rows) for (const h of x.r.houses) {
    const key = h.no === ME ? 'No.7' : h.name;
    acc[key] ??= { score: [], guests: [], rank: [], trips: [] };
    acc[key].score.push(h.score); acc[key].guests.push(h.guests); acc[key].rank.push(h.rank); acc[key].trips.push(h.trips);
  }
  return Object.entries(acc).map(([k2, a]) => `${k2} ${mean(a.score).toFixed(1)}pt ${mean(a.guests).toFixed(1)}g r${mean(a.rank).toFixed(1)} t${mean(a.trips).toFixed(2)}`).join(' | ');
};
console.log(`Trip Switch v3 sim: ${N} seeds per strategy, from ${SEED0}. Overrides: ${JSON.stringify(K_OVR)}`);
for (const name of names) {
  const rows = out[name];
  const me = rows.map((x) => x.me);
  const tripsN = rows.map((x) => x.trips.length);
  const firstTrip = rows.filter((x) => x.trips.length).map((x) => x.trips[0].t);
  const rankHist = [1, 2, 3, 4, 5, 6].map((r) => me.filter((h) => h.rank === r).length);
  console.log(`\n== ${name}: No.7 score ${mean(me.map((h) => h.score)).toFixed(1)}, guests ${mean(me.map((h) => h.guests)).toFixed(1)}, ranks ${rankHist.join('/')}, `
    + `trips/dinner ${mean(tripsN).toFixed(2)}, No.7 blamed ${mean(me.map((h) => h.trips)).toFixed(2)}, first trip median ${firstTrip.length ? clock(median(firstTrip)) : '-'}, `
    + `fed ${mean(rows.map((x) => x.r.fed)).toFixed(1)}/24, unseated groups ${mean(rows.map((x) => x.r.unseated)).toFixed(2)}/10, `
    + `No.7 boils ${mean(rows.map((x) => x.boils)).toFixed(2)} (cups served ${mean(rows.map((x) => x.cups)).toFixed(1)}), No.7 plates lost ${mean(rows.map((x) => x.lost7)).toFixed(2)}`);
  if (VERBOSE) {
    console.log(`   ${byHouse(rows)}`);
    const why = {};
    for (const x of rows) for (const tr of x.trips) { const key = `${tr.why}@No.${tr.no}`; why[key] = (why[key] ?? 0) + 1; }
    console.log(`   trips by cause: ${Object.entries(why).sort((a, b) => b[1] - a[1]).map(([k2, v]) => `${k2} ${(v / N).toFixed(2)}`).join(', ')}`);
    const wv = {};
    for (const x of rows) for (const [k2, w] of Object.entries(x.waves)) { wv[k2] ??= { A: 0, B: 0, C: 0 }; for (const z of 'ABC') wv[k2][z] += w[z]; }
    console.log(`   guests at dinner by wave A/B/C: ${Object.entries(wv).map(([k2, w]) => `${k2} ${(w.A / N).toFixed(1)}/${(w.B / N).toFixed(1)}/${(w.C / N).toFixed(1)}`).join(' | ')}`);
    const hist = {};
    for (const x of rows) for (const tr of x.trips) { const b = clock(Math.floor(tr.t / 5) * 5); hist[b] = (hist[b] ?? 0) + 1; }
    console.log(`   trip times: ${Object.entries(hist).sort().map(([k2, v]) => `${k2}:${v}`).join(' ')}`);
  }
}

// Bands (LOCKED.md section 9, revised by V3_BRIEF.md job 1).
const bands = [];
const band = (check, value, pass, shown) => bands.push({ check, value: shown ?? value, pass });
const has = (n) => out[n] !== undefined;
const rankOf = (n) => out[n].map((x) => x.me.rank);
const scoreOf = (n) => out[n].map((x) => x.me.score);
{
  const all = Object.values(out).flat();
  const bad = all.reduce((a, x) => a + x.plateBad, 0);
  const nTrips = all.reduce((a, x) => a + x.trips.length, 0);
  band('every blamed trip removes one plate, with lost and breaker events (assert)', 0, bad === 0, `${bad} bad of ${nTrips} trips`);
  const rt = all.reduce((a, x) => a + x.restoreTrips, 0);
  band('restore trips: 0 (assert; every trip is a switch-on with a card)', 0, rt === 0, `${rt}`);
}
{
  const pool = Object.values(out).flat().filter((x) => x.first);
  if (pool.length) {
    const st = mean(pool.map((x) => +x.staged));
    band('Millers trip 17:10 to 17:13 in a human first dinner >= 95 %', 0, st >= 0.95, `${pct(st)} of ${pool.length}`);
    console.log(`
Millers staged trip by first-dinner strategy: ${names.filter((n) => out[n][0]?.first).map((n) => `${n} ${pct(mean(out[n].map((x) => +x.staged)))}`).join(', ')}`);
  }
}
if (has('idle')) {
  const z = mean(out.idle.map((x) => (x.me.score === 0 ? 1 : 0)));
  const r6 = mean(rankOf('idle').map((r) => (r === 6 ? 1 : 0)));
  band('idle scores 0 (100 %) and ranks 6 (>= 95 %)', 0, z === 1 && r6 >= 0.95, `${pct(z)} / ${pct(r6)}`);
}
if (has('bots-only')) {
  const rows = out['bots-only'];
  const ft = rows.filter((x) => x.trips.length).map((x) => x.trips[0].t);
  const med = median(ft);
  const early = mean(rows.map((x) => (x.trips.length && x.trips[0].t < 35 ? 1 : 0)));
  band('bots-only first trip: median 17:15 to 17:35; before 17:35 in >= 70 %', 0, med >= 15 && med <= 35 && early >= 0.7, `median ${clock(med)}, before 17:35 ${pct(early)}`);
  const tn = rows.map((x) => x.trips.length);
  const m = mean(tn); const p3 = mean(tn.map((n) => (n >= 3 ? 1 : 0)));
  band('bots-only trips per dinner: mean 1.0 to 2.0; P(3+) <= 0.10', 0, m >= 1.0 && m <= 2.0 && p3 <= 0.1, `mean ${m.toFixed(2)}, P(3+) ${p3.toFixed(3)}`);
  const un = mean(rows.map((x) => x.r.unseated)) / 10;
  band('groups that go home unseated (bots-only) <= 15 %', 0, un <= 0.15, pct(un));
}
if (has('good')) {
  const r1 = mean(rankOf('good').map((r) => (r === 1 ? 1 : 0)));
  band('good ranks 1st >= 55 %', 0, r1 >= 0.55, pct(r1));
  const b = out.good.map((x) => x.boils);
  const p90 = [...b].sort((x, y) => x - y)[Math.floor(0.9 * b.length)];
  band('good boils 4 or fewer (mean)', 0, mean(b) <= 4, `mean ${mean(b).toFixed(2)}, p90 ${p90}`);
}
if (has('tutorial-follower')) {
  const t3 = mean(rankOf('tutorial-follower').map((r) => (r <= 3 ? 1 : 0)));
  band('tutorial-follower top 3 >= 60 %', 0, t3 >= 0.6, pct(t3));
  const g1 = mean(out['tutorial-follower'].map((x) => (x.firstSeatG1 === ME ? 1 : 0)));
  band('first-dinner tutorial-follower seats wave A group 1 >= 70 %', 0, g1 >= 0.7, pct(g1));
}
if (has('human-lag3')) {
  const t3 = mean(rankOf('human-lag3').map((r) => (r <= 3 ? 1 : 0)));
  band('human-lag3 top 3 >= 60 %', 0, t3 >= 0.6, pct(t3));
  const wa = mean(out['human-lag3'].map((x) => (x.waveSeat.A ? 1 : 0)));
  band('human-lag3 seats a wave A group >= 70 %', 0, wa >= 0.7, pct(wa));
}
if (has('tutorial-follower') && has('human-lag3')) {
  const pool = [...out['tutorial-follower'], ...out['human-lag3']];
  const wt = mean(pool.map((x) => (x.winnerTripped ? 1 : 0)));
  band('rank-1 house blamed for a trip <= 8 % (tutorial-follower + human-lag3)', 0, wt <= 0.08, pct(wt));
}
// Gate G band: a side left raw at seven. (The restore surge band retired with the surge rule.)
if (has('human-lag3')) {
  const sr = mean(out['human-lag3'].map((x) => +x.sideRaw));
  band('human-lag3 side not done at 19:00 <= 2 %', 0, sr <= 0.02, pct(sr));
}
if (has('human-lag6')) {
  const sr = mean(out['human-lag6'].map((x) => +x.sideRaw));
  band('human-lag6 side not done at 19:00 <= 12 %', 0, sr <= 0.12, pct(sr));
}
if (has('naive') && has('good')) {
  const ratio = mean(scoreOf('naive')) / Math.max(1e-9, mean(scoreOf('good')));
  band('naive mean <= 40 % of good', 0, ratio <= 0.4, pct(ratio));
}
if (has('grid-light')) {
  const r1 = mean(rankOf('grid-light').map((r) => (r === 1 ? 1 : 0)));
  band('grid-light ranks 1st <= 35 %', 0, r1 <= 0.35, pct(r1));
}
for (const n of ['tea-only', 'cook-only']) if (has(n)) {
  const r4 = mean(rankOf(n).map((r) => (r >= 4 ? 1 : 0)));
  band(`${n} ranks 4 or lower >= 70 %`, 0, r4 >= 0.7, pct(r4));
}
if (has('late-saboteur') && has('good')) {
  const beat = mean(out['late-saboteur'].map((x, i) => (x.me.score > out.good[i].me.score ? 1 : 0)));
  band('late-saboteur beats good <= 20 %', 0, beat <= 0.2, pct(beat));
}
{
  const mx = Math.max(...Object.values(out).flat().map((x) => x.maxSeat));
  band('no house over 8 (assert)', 0, mx <= 8, `max ${mx}`);
}

// Human diagnostics (not gated): quiet minutes, first seat, winner tripped, risk answers.
const HUMANS = ['tutorial-follower', 'human-lag2', 'human-lag3', 'human-lag6', 'lead-like', 'human-lag3-us'].filter(has);
if (HUMANS.length) {
  console.log('\n| Human | rank 1 | top 3 | wave A seated | no guest before 18:10 | zero guests all night | quiet lit min | quiet 17:50..18:40 (10-min buckets) | winner tripped | blamed house 1st | main spoiled | risk answers / dinner | side not done 19:00 | boils | plates lost |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const n of HUMANS) {
    const rows = out[n];
    const q = (i) => mean(rows.map((x) => x.quiet[i]));
    const quietTot = mean(rows.map((x) => x.quiet.reduce((a, y) => a + y, 0)));
    const late = (x) => x.firstSeatMe === null || x.firstSeatMe >= 70;
    console.log(`| ${n} | ${pct(mean(rankOf(n).map((r) => +(r === 1))))} | ${pct(mean(rankOf(n).map((r) => +(r <= 3))))} | ${pct(mean(rows.map((x) => +x.waveSeat.A)))} | ${pct(mean(rows.map((x) => +late(x))))} | ${pct(mean(rows.map((x) => +(x.firstSeatMe === null))))} | ${quietTot.toFixed(1)} | ${[5, 6, 7, 8, 9].map((i) => q(i).toFixed(1)).join(' / ')} | ${pct(mean(rows.map((x) => +x.winnerTripped)))} | ${pct(rows.reduce((a, x) => a + x.blamed1st, 0) / Math.max(1, rows.reduce((a, x) => a + x.blamedN, 0)))} | ${pct(mean(rows.map((x) => +['dried', 'burnt'].includes(x.me.plate[0].state))))} | ${mean(rows.map((x) => x.risks.length)).toFixed(2)} | ${pct(mean(rows.map((x) => +x.sideRaw)))} | ${mean(rows.map((x) => x.boils)).toFixed(2)} | ${mean(rows.map((x) => x.lost7)).toFixed(2)} |`);
  }
  if (has('human-lag2')) {
    const q2 = mean(out['human-lag2'].map((x) => x.quiet.reduce((a, y) => a + y, 0)));
    console.log(`\nDiagnostic (not gated): human-lag2 quiet lit minutes ${q2.toFixed(1)} against a 40 target.`);
  }
  if (VERBOSE) for (const n of HUMANS) console.log(`quiet by 10 min, ${n}: ${Array.from({ length: 12 }, (_, i) => mean(out[n].map((x) => x.quiet[i])).toFixed(1)).join(" ")}`);
  const allRisk = {};
  for (const n of HUMANS) for (const x of out[n]) for (const k2 of x.risks) allRisk[`${n} ${k2}`] = (allRisk[`${n} ${k2}`] ?? 0) + 1;
  if (Object.keys(allRisk).length) console.log(`risk answers by cue: ${Object.entries(allRisk).map(([k2, v]) => `${k2} ${v}`).join(', ')}`);
}

console.log('\n| Check | Result | Pass |\n|---|---|---|');
for (const b of bands) console.log(`| ${b.check} | ${b.value} | ${b.pass ? 'PASS' : 'FAIL'} |`);
console.log(`\n${((performance.now() - t0) / 1000).toFixed(1)} s`);
const failed = bands.filter((b) => !b.pass).length;
if (failed) { console.log(`${failed} band(s) failed.`); process.exit(1); }
console.log('All bands pass.');
