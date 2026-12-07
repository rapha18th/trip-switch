// Probe: why a lag follower leaves a side raw at seven, and how it meets the dark kettle.
// Plays the lag follower of tools/sim.mjs on No. 7 and, for every dinner that ends with a side
// raw or cooking, records what sat on cues[0] from the side's startSide cue to 19:00.
// Also counts dinners where the kettle is on in the dark, and trips No. 7 was blamed for (v3: no
// restore surge exists, so every trip is a switch-on).
// Diagnostic only, exit 0.
// Usage: node tools/probe-side.mjs [seeds=500] [--seed0=1000] [--k.sideLead=8 ...] [--lag=3] [--menu=zw|us] [--stale] [--kettleIntoDark] [--show=3]
import { newStreet, seatHuman, setMenu, startEvening, tick, act, view, results, clock, isDark } from '../netlify/server/engine.mjs';

const argv = process.argv.slice(2);
const N = Number(argv.find((a) => !a.startsWith('--')) ?? 500);
const flags = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [x, y] = a.slice(2).split('='); return [x, y ?? true]; }));
const SEED0 = Number(flags.seed0 ?? 1000);
const K_OVR = {};
for (const [x, y] of Object.entries(flags)) if (x.startsWith('k.')) K_OVR[x.slice(2)] = Number(y);
const LAG = Number(flags.lag ?? 3);
const MENU = flags.menu ?? 'zw';
const STALE = !!flags.stale; // the tap lands lag seconds after the cue was seen, even if the line changed
const SHOW = Number(flags.show ?? 3);
// --kettleIntoDark: the player boils the kettle at the Millers' staged trip (17:10) whatever the line
// says, so it is on when the street goes dark. From then on the lag follower plays as usual.
const KETTLE_DARK = !!flags.kettleIntoDark;
const ME = 7;
// The sim's key. A stale tapper reacts to the words, so its key also carries src and act.
const cueKey = (c) => `${c.k}:${c.card ?? ''}:${c.no ?? ''}:${(c.cards ?? []).join(',')}${STALE ? `:${c.src ?? ''}:${c.act ?? ''}` : ''}`;

function obey(s, v, c) {
  if (!c || !c.act) return null;
  const T = Object.fromEntries(v.me.tiles.map((x) => [x.card, x]));
  if (c.act === 'off') {
    const id = (c.cards ?? [c.card]).find((x) => T[x]?.src);
    return id ? act(s, ME, { verb: 'toggle', card: id }) : null;
  }
  if (!T[c.card]) return null;
  if (c.act === 'gas') return T[c.card].src === 'gas' ? null : act(s, ME, { verb: 'gas', card: c.card, guard: true });
  if (T[c.card].src) return null;
  return act(s, ME, { verb: c.act === 'gas' ? 'gas' : 'toggle', card: c.card, guard: true });
}

const tally = { dinners: 0, raw: 0, kettleDark: 0, kettleDarkMin: 0, blamedSeeds: [], blamed: 0, tripsAny: 0, top: {}, plate: {} };
const shown = [];
for (let i = 0; i < N; i++) {
  const seed = SEED0 + i;
  const s = newStreet({ seed, k: K_OVR });
  seatHuman(s, ME, 'probe', { name: 'You', firstDinner: true });
  setMenu(s, ME, MENU);
  startEvening(s);
  const mem = {};
  const tl = [];
  let kd = false, sc = 0;
  let kettleAt = null;
  while (s.phase === 'evening') {
    const v = view(s, ME);
    const c = v.me.cues[0];
    const key = c ? cueKey(c) : null;
    if (key !== mem.key) { mem.key = key; mem.seen = v.t; mem.done = false; mem.cue = c; }
    tl.push({ t: v.t, top: c ? `${c.k}${c.card ? `:${c.card}` : ''}${c.act ? '' : '(-)'}` : '-', all: v.me.cues.map((x) => x.k).join(',') });
    const me = s.houses.find((h) => h.no === ME);
    if (isDark(s) && me.dishes[me.menu[0]].src === 'kettle') { kd = true; tally.kettleDarkMin += 1; }
    if (KETTLE_DARK && kettleAt === null && s.houses.find((h) => h.no === 9).tellUntil > v.t) kettleAt = v.t;
    if (KETTLE_DARK && v.t === kettleAt) {
      const wt = v.me.tiles[0];
      if (!wt.src && wt.stock < wt.cap) act(s, ME, { verb: 'make', card: wt.card, guard: false });
    }
    if (STALE) {
      if (mem.cue && mem.cue.act && !mem.done && v.t >= mem.seen + LAG) { mem.done = true; obey(s, v, mem.cue); }
    } else if (c && c.act && !mem.done && v.t >= mem.seen + LAG) { mem.done = true; obey(s, v, c); }
    const ev = tick(s);
    for (const e of ev) if (e.type === 'trip') {
      tally.tripsAny += 1;
      if (e.no === ME) sc += 1;
    }
  }
  const r = results(s);
  const meR = r.houses.find((h) => h.no === ME);
  tally.dinners += 1;
  for (const p of meR.plate) tally.plate[`${p.card}:${p.state}`] = (tally.plate[`${p.card}:${p.state}`] ?? 0) + 1;
  if (kd) tally.kettleDark += 1;
  if (sc) { tally.blamed += 1; tally.blamedSeeds.push(seed); }
  const raw = meR.plate.slice(1).some((p) => p.state === 'raw' || p.state === 'cooking');
  if (raw) {
    tally.raw += 1;
    for (const x of tl) if (x.t >= 85) tally.top[x.top] = (tally.top[x.top] ?? 0) + 1;
    if (shown.length < SHOW) shown.push({ seed, plate: meR.plate.map((p) => `${p.card}:${p.state}`).join(' '), trips: r.trips.map((x) => `${x.clock}${x.why[0]}@${x.no}`).join(' '), tl: tl.filter((x) => x.t >= 84).map((x) => `${clock(x.t).slice(3)} ${x.top} [${x.all}]`) });
  }
}
console.log(`probe-side: ${N} seeds from ${SEED0}, lag ${LAG}, ${MENU}${STALE ? ', stale taps' : ''}${KETTLE_DARK ? ', kettle on at the staged trip' : ''}.`);
console.log(`side not done at 19:00: ${tally.raw} (${(100 * tally.raw / N).toFixed(1)} %)`);
console.log(`kettle on in the dark: ${tally.kettleDark} dinners, ${(tally.kettleDarkMin / N).toFixed(2)} min a dinner; trips on the street: ${tally.tripsAny}; dinners where No. 7 was blamed: ${tally.blamed} (${(100 * tally.blamed / N).toFixed(1)} %)${tally.blamedSeeds.length ? ` seeds ${tally.blamedSeeds.slice(0, 8).join(' ')}` : ''}`);
console.log(`plates at 19:00: ${Object.entries(tally.plate).sort().map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`cues[0] from 18:25 in raw-side dinners (minutes): ${Object.entries(tally.top).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k} ${v}`).join(', ')}`);
for (const x of shown) console.log(`\nseed ${x.seed}: ${x.plate}; trips ${x.trips}\n  ${x.tl.join('\n  ')}`);
