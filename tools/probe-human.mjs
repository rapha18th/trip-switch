// Probe: how the game treats real humans (v3: the coach line it models is cut from the client; the
// engine cues remain, so this stays a diagnostic of a player who reads them). Real people react late, miss peripheral events and
// follow the one next-up line the client shows. Every strategy plays No. 7 through act() and reads
// only view(), like tools/sim.mjs. Diagnostic only: no bands, exit 0.
// Usage: node tools/probe-human.mjs [seeds=400] [--seed0=7000] [--k.cap=24 ...] [--only=a,b] [--menu=zw|us]
import { newStreet, seatHuman, setMenu, startEvening, tick, act, view, results, CARD, pull, house } from '../netlify/server/engine.mjs';

const argv = process.argv.slice(2);
const N = Number(argv.find((a) => !a.startsWith('--')) ?? 400);
const flags = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [x, y] = a.slice(2).split('='); return [x, y ?? true]; }));
const K_OVR = {};
for (const [x, y] of Object.entries(flags)) if (x.startsWith('k.')) K_OVR[x.slice(2)] = Number(y);
for (const [x, y] of Object.entries(flags)) if (x.startsWith('card.')) { const [, id, f] = x.split('.'); CARD[id][f] = Number(y); }
const SEED0 = Number(flags.seed0 ?? 7000);
const ONLY = flags.only ? String(flags.only).split(',') : null;
const MENU = flags.menu ?? 'zw';
// Post-hoc test of a score penalty per trip a house caused (bots do not read scores, so the
// evening itself is unchanged). Ranks are recomputed with the engine's key.
const TRIP_PEN = Number(flags.tripPen ?? 0);
// Spare servings the proposed topup cue keeps above seated + walking guests.
const TOPUP = Number(flags.topup ?? 4);
const ME = 7;

// ---------------------------------------------------------------------------------------------
// The client's next-up line, ported from public/app.js updateNextUp() at one step per game minute
// (the client checks every 500 ms; a game minute is 1 s, so HOLD 4 s = 4 steps, the 1.2 s strike
// window rounds up to 2 steps).
const CUE_RANK = { risk: 1, done: 1, leaving: 2, hold: 2, restoreSoon: 3, short: 4, topup: 4, shedSoon: 5, startMain: 6, startSide: 6, rewarm: 6 };
const cueKey = (c) => `${c.k}:${c.card || c.g || ''}`;
function hintFor(v, L) {
  if (!v.me?.first) return null;
  const list = [
    { key: 'hint:tea', ok: true },
    { key: 'hint:needle', ok: v.t >= 8 || v.grid.band === 'tight' },
    { key: 'hint:gas', ok: !!v.grid.dark || v.t >= 20 },
    { key: 'hint:seven', ok: v.t >= 85 },
  ];
  const h = list.find((x) => x.ok && !L.hints.has(x.key));
  return h ? { key: h.key, rank: 7 } : null;
}
function idleLine(v) {
  if (v.grid.dark === 'trip') return { key: 'idle:trip', rank: 8 };
  if (v.t >= 110) return { key: 'idle:late', rank: 8 };
  return { key: 'idle', rank: 8 };
}
function lineStep(L, v) {
  const t = v.t;
  const cues = v.me.cues.map((c) => ({ key: cueKey(c), rank: CUE_RANK[c.k] ?? 6, cue: c }));
  const want = cues[0] || hintFor(v, L) || idleLine(v);
  let cur = L.cur;
  L.struck = false;
  if (cur && cur.key.startsWith('hint:') && t - cur.since >= 4) L.hints.add(cur.key);
  if (!cur) cur = { ...want, since: t };
  else if (want.key === cur.key) cur = { ...want, since: cur.since };
  else if (want.rank < cur.rank) cur = { ...want, since: t };
  else {
    const age = t - cur.since;
    const valid = cur.key.startsWith('hint:') || cur.key.startsWith('idle') ? true : cues.some((c) => c.key === cur.key);
    if (age >= 4 || (!valid && age >= 2)) cur = { ...want, since: t };
    else if (!valid) L.struck = true;
  }
  L.cur = cur;
  return cur;
}

// ---------------------------------------------------------------------------------------------
const on = (x) => !!x.src;
const tilesOf = (v) => Object.fromEntries(v.me.tiles.map((x) => [x.card, x]));
// Do what one cue asks, judged against the tiles as they are now (a human looks before tapping).
function obey(s, v, c) {
  if (!c || !c.act) return false;
  const T = tilesOf(v);
  if (c.act === 'off') {
    const id = (c.cards ?? [c.card]).find((x) => T[x] && on(T[x]));
    if (!id) return false;
    act(s, ME, { verb: 'toggle', card: id, guard: false });
    return true;
  }
  const x = T[c.card];
  if (!x || (c.act === 'gas' ? x.src === 'gas' : on(x))) return false;
  const r = c.act === 'gas' ? act(s, ME, { verb: 'gas', card: c.card, guard: true }) : act(s, ME, { verb: 'toggle', card: c.card, guard: true });
  return r.ok;
}

// Proposed extra cues (not in the engine), tried here on the same players.
//  done:  the main is done and still on the heat: "The chicken is done. Take it off." Off keeps it Hot
//         just as long as on, saves 3 kW and cannot dry it. Rank 1.
//  topup: a powered welcome is below seated + walking + TOPUP (default 4) on a calm live grid: "Top up the tea." Rank 4.
function augment(v, which) {
  const extra = [];
  const T = tilesOf(v);
  const main = T[v.me.menu[1]];
  if (which.includes('done') && ['hot', 'risk'].includes(main.state) && main.src && main.src !== 'gas') extra.push({ k: 'done', card: main.card, act: 'off', r: 1 });
  const w = T[v.me.menu[0]];
  if (which.includes('topup') && w.cap && w.left === null && !w.src && !v.grid.dark && v.grid.band === 'calm') {
    const seated = v.houses.find((h) => h.no === ME).guests;
    const walking = v.groups.filter((g) => g.state === 'walking' && g.h === ME).reduce((a, g) => a + g.size, 0);
    if (w.stock < Math.min(w.cap, seated + walking + TOPUP)) extra.push({ k: 'topup', card: w.card, act: 'make', r: 4 });
  }
  if (!extra.length) return v;
  const all = [...v.me.cues.map((c) => ({ ...c, r: CUE_RANK[c.k] ?? 6 })), ...extra]
    .filter((c, i, a) => a.findIndex((d) => d.k === c.k && d.card === c.card) === i)
    .sort((a, b) => a.r - b.r);
  return { ...v, me: { ...v.me, cues: all.slice(0, 3) } };
}
const withAug = (which, inner) => (s, v, mem) => inner(s, augment(v, which), mem);
const from = (t0, inner) => (s, v, mem) => { if (v.t >= t0) inner(s, v, mem); };

// A strategy is step(s, v, mem), called once a game minute before tick().
// Latency model: the player perceives at t, the tap lands at t + lat (checked against the tiles at
// that moment), then the player looks again. lat 0 is the sim's tutorial-follower.
function cueFollower(lat) {
  return (s, v, mem) => {
    if (mem.plan && v.t >= mem.plan.at) {
      obey(s, v, mem.plan.cue);
      mem.plan = null;
      return;
    }
    if (mem.plan) return;
    const T = tilesOf(v);
    const c = v.me.cues.find((x) => {
      if (!x.act) return false;
      if (x.act === 'off') return (x.cards ?? [x.card]).some((id) => T[id] && on(T[id]));
      return T[x.card] && !on(T[x.card]);
    });
    if (!c) return;
    if (lat === 0) obey(s, v, c);
    else mem.plan = { at: v.t + lat, cue: c };
  };
}
// Taps only when the one line on screen names an action. Reacts lat minutes later.
function lineOnly(lat) {
  return (s, v, mem) => {
    if (mem.plan && v.t >= mem.plan.at) { obey(s, v, mem.plan.cue); mem.plan = null; return; }
    const cur = mem.line.cur;
    if (mem.plan || !cur?.cue?.act) return;
    if (lat === 0) obey(s, v, cur.cue);
    else mem.plan = { at: v.t + lat, cue: cur.cue };
  };
}
// The cold judge: boils the kettle, starts the main, then waits to see what happens.
function judge(teaAt, mainAt) {
  return (s, v) => {
    if (v.t === teaAt) act(s, ME, { verb: 'toggle', card: v.me.menu[0], guard: false });
    if (v.t === mainAt) act(s, ME, { verb: 'toggle', card: v.me.menu[1], guard: false });
  };
}

const ALL = ['done', 'topup'];
const STRATS = {
  'idle': { step() {} },
  'cue L0': { step: cueFollower(0) },
  'cue L2': { step: cueFollower(2) },
  'cue L4': { step: cueFollower(4) },
  'cue L6': { step: cueFollower(6) },
  'line L0': { step: lineOnly(0) },
  'line L2': { step: lineOnly(2) },
  'line L4': { step: lineOnly(4) },
  'cue L2 @8': { step: from(8, cueFollower(2)) },
  'cue L2 @12': { step: from(12, cueFollower(2)) },
  'cue L6 @8': { step: from(8, cueFollower(6)) },
  'line L6': { step: lineOnly(6) },
  'judge 3/6': { step: judge(3, 6) },
  'judge 8/12': { step: judge(8, 12) },
  'cue L2 +done': { step: withAug(['done'], cueFollower(2)), aug: ['done'] },
  'cue L2 +topup': { step: withAug(['topup'], cueFollower(2)), aug: ['topup'] },
  'cue L0 +all': { step: withAug(ALL, cueFollower(0)), aug: ALL },
  'cue L2 +all': { step: withAug(ALL, cueFollower(2)), aug: ALL },
  'cue L4 +all': { step: withAug(ALL, cueFollower(4)), aug: ALL },
  'cue L6 +all': { step: withAug(ALL, cueFollower(6)), aug: ALL },
  'line L2 +all': { step: withAug(ALL, lineOnly(2)), aug: ALL },
};

// ---------------------------------------------------------------------------------------------
const SEATED = new Set(['seated', 'restless', 'leaving']);
function runOne(name, seed, first = true) {
  const s = newStreet({ seed, k: K_OVR, firstDinnerHumans: first });
  seatHuman(s, ME, 'probe', { name: 'You', firstDinner: first });
  setMenu(s, ME, MENU === 'zw' || MENU === 'us' ? MENU : MENU.split(','));
  startEvening(s);
  const mem = { line: { cur: null, hints: new Set(), struck: false } };
  const st = STRATS[name];
  const ever = new Set();
  const dead = new Array(12).fill(0); // the line shows "All quiet" or a hint on a live street
  const quietButUseful = new Array(12).fill(0); // ...while a top-up of a powered welcome was possible
  let struck = 0, teaReadyAt = null, firstSeatAt = null, emptyWhileStocked = 0, flicker = 0, prevTop = null, topSince = 0;
  const passWhy = {};
  while (s.phase === 'evening') {
    const v0 = view(s, ME);
    const v = st.aug ? augment(v0, st.aug) : v0;
    const cur = lineStep(mem.line, v);
    if (mem.line.struck) struck += 1;
    const b = Math.min(11, Math.floor(v.t / 10));
    const live = !v.grid.dark;
    const w = v.me.tiles[0];
    if (cur.key.startsWith('idle') || cur.key.startsWith('hint:')) {
      if (live) dead[b] += 1;
      const c = CARD[w.card];
      if (live && c.total === null && !w.src && w.stock < c.cap) quietButUseful[b] += 1;
    }
    if (teaReadyAt === null && w.stock > 0) teaReadyAt = v.t;
    const mine = v.houses.find((h) => h.no === ME).guests;
    if (mine === 0 && w.stock > 0 && !v.groups.some((g) => g.h === ME && g.state === 'walking')) emptyWhileStocked += 1;
    const top = v0.me.cues[0] ? cueKey(v0.me.cues[0]) : null;
    if (top !== prevTop) { if (prevTop && v.t - topSince === 1) flicker += 1; prevTop = top; topSince = v.t; }

    st.step(s, v0, mem);
    const before = new Map(s.groups.map((g) => [g.id, `${g.state}:${g.target}`]));
    const ev = tick(s);
    for (const e of ev) if (e.type === 'seat' && e.no === ME && firstSeatAt === null) firstSeatAt = e.t;
    for (const g of s.groups) if (g.house === ME && SEATED.has(g.state)) ever.add(g.id);
    // Why a wave A or B group walks to another house while No. 7 has the welcome stocked for it.
    const meH = house(s, ME);
    const w7 = meH.dishes[meH.menu[0]];
    for (const g of s.groups) {
      if (g.state !== 'walking' || g.target === ME || before.get(g.id) === `${g.state}:${g.target}` || g.wave === 'C') continue;
      if (w7.stock < g.size || g.left.includes(ME) || meH.coldStove) continue;
      const a = pull(s, meH, g), o = pull(s, house(s, g.target), g);
      const diffs = ['welcome', 'smell', 'fav', 'crowd'].map((k) => [k, o[k] - a[k]]).concat([['blame', a.blame - o.blame]]);
      diffs.sort((x, y) => y[1] - x[1]);
      const key = diffs[0][1] > 0 ? diffs[0][0] : 'tie';
      passWhy[key] = (passWhy[key] ?? 0) + 1;
    }
  }
  const r = results(s);
  if (TRIP_PEN) {
    for (const h of r.houses) h.score -= TRIP_PEN * h.trips;
    const key = (x) => [x.finished ? 1 : 0, x.score, -x.trips, x.guests];
    const beats = (a, b) => { const x = key(a), y = key(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
    for (const h of r.houses) h.rank = 1 + r.houses.filter((o) => beats(o, h)).length;
  }
  const me = r.houses.find((h) => h.no === ME);
  return {
    rank: me.rank, score: me.score, guests: me.guests, groups: ever.size, groupIds: [...ever],
    mainEnd: me.plate[0].state, dead, quietButUseful, struck, teaReadyAt, firstSeatAt, emptyWhileStocked,
    trips: r.trips, houses: r.houses, passWhy, flicker,
  };
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const pct = (x) => `${(100 * x).toFixed(1)}%`;
const hhmm = (t) => `${17 + Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
const med = (a) => { const b = a.filter((x) => x !== null).sort((x, y) => x - y); return b.length ? hhmm(b[Math.floor(b.length / 2)]) : '-'; };
const names = Object.keys(STRATS).filter((n) => !ONLY || ONLY.includes(n));
const out = {};
console.log(`probe-human: ${N} seeds from ${SEED0}, menu ${MENU}, first dinner on. Overrides ${JSON.stringify(K_OVR)}`);
console.log('\n| Player | rank 1 | top 3 | rank 6 | mean rank | points | guests at 7 | groups ever | main dried/burnt | main cold | main unfinished | first seat (median, ever) |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const name of names) {
  const rows = [];
  for (let i = 0; i < N; i++) rows.push(runOne(name, SEED0 + i));
  out[name] = rows;
  const fs = rows.map((x) => x.firstSeatAt);
  console.log(`| ${name} | ${pct(mean(rows.map((x) => +(x.rank === 1))))} | ${pct(mean(rows.map((x) => +(x.rank <= 3))))} | ${pct(mean(rows.map((x) => +(x.rank === 6))))} | ${mean(rows.map((x) => x.rank)).toFixed(2)} | ${mean(rows.map((x) => x.score)).toFixed(1)} | ${mean(rows.map((x) => x.guests)).toFixed(1)} | ${mean(rows.map((x) => x.groups)).toFixed(2)} | ${pct(mean(rows.map((x) => +['dried', 'burnt'].includes(x.mainEnd))))} | ${pct(mean(rows.map((x) => +(x.mainEnd === 'cold'))))} | ${pct(mean(rows.map((x) => +['raw', 'cooking'].includes(x.mainEnd))))} | ${med(fs)}, ${pct(fs.filter((x) => x !== null).length / N)} |`);
}

console.log('\nDead time: minutes per 10-min bucket where the line shows "All quiet" or a hint on a live street.');
console.log(`| Player | ${Array.from({ length: 12 }, (_, i) => hhmm(i * 10)).join(' | ')} | total | of which a top-up was possible | strike-through minutes |`);
console.log(`|---|${'---|'.repeat(15)}`);
for (const name of names) {
  const rows = out[name];
  const d = Array.from({ length: 12 }, (_, i) => mean(rows.map((x) => x.dead[i])));
  const q = mean(rows.map((x) => x.quietButUseful.reduce((a, y) => a + y, 0)));
  console.log(`| ${name} | ${d.map((x) => x.toFixed(1)).join(' | ')} | ${d.reduce((a, y) => a + y, 0).toFixed(1)} | ${q.toFixed(1)} | ${mean(rows.map((x) => x.struck)).toFixed(1)} |`);
}

console.log('\nTrip blame and 1st place, over every house in every run of each player:');
for (const name of names) {
  const rows = out[name];
  let blamedHouses = 0, blamed1st = 0, millersTrip = 0, millers1st = 0, millersPts = 0, withTrip = 0;
  const firstPlace = {};
  for (const x of rows) {
    const blamedNos = new Set(x.trips.map((tr) => tr.no));
    if (blamedNos.size) withTrip += 1;
    for (const h of x.houses) {
      const nm = h.no === ME ? 'You' : h.name;
      if (h.rank === 1) firstPlace[nm] = (firstPlace[nm] ?? 0) + 1;
      if (!blamedNos.has(h.no)) continue;
      blamedHouses += 1; if (h.rank === 1) blamed1st += 1;
      if (h.no === 9) { millersTrip += 1; millersPts += h.score; if (h.rank === 1) millers1st += 1; }
    }
  }
  let big = 0; for (const x of rows) { const m = x.houses.find((h) => h.no === 9); if (m.rank === 1 && m.trips > 0 && m.score >= 35) big += 1; }
  console.log(`  ${name}: Millers blamed, 1st and 35+ pts in ${pct(big / N)} of dinners; dinners with a trip ${pct(withTrip / N)}; a blamed house ranks 1st ${pct(blamed1st / Math.max(1, blamedHouses))} (${blamed1st}/${blamedHouses}); Millers blamed ${pct(millersTrip / N)}, then 1st ${pct(millers1st / Math.max(1, millersTrip))}, mean ${(millersPts / Math.max(1, millersTrip)).toFixed(1)} pts. 1st: ${Object.entries(firstPlace).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(v / N)}`).join(', ')}`);
}

console.log('\nNote (a): welcome ready, minutes with "No guests yet" while stocked and nobody walking in, no group before wave C, no group all night:');
for (const name of names) {
  const rows = out[name];
  console.log(`  ${name}: welcome ready median ${med(rows.map((x) => x.teaReadyAt))}; empty table while stocked ${mean(rows.map((x) => x.emptyWhileStocked)).toFixed(1)} min; no group before wave C ${pct(rows.filter((x) => !x.groupIds.some((id) => id <= 7)).length / N)}; none all night ${pct(rows.filter((x) => x.groups === 0).length / N)}; 0 guests at seven after seating some (results then say No guests sat at your table) ${pct(rows.filter((x) => x.groups > 0 && x.guests === 0).length / N)}`);
}

console.log('\nWhy a wave A or B group walked elsewhere while No. 7 had the welcome stocked for it (largest pull term against No. 7); engine top cues that lasted one tick:');
for (const name of names) {
  const rows = out[name];
  const tot = {};
  for (const x of rows) for (const [k, v] of Object.entries(x.passWhy)) tot[k] = (tot[k] ?? 0) + v;
  const sum = Object.values(tot).reduce((a, y) => a + y, 0);
  console.log(`  ${name}: ${(sum / N).toFixed(2)} passes a dinner: ${Object.entries(tot).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(v / Math.max(1, sum))}`).join(', ')}; one-tick cues ${mean(rows.map((x) => x.flicker)).toFixed(1)}`);
}
