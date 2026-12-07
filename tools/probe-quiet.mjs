// Probe: what a quiet lit minute is made of. Plays the lag follower of tools/sim.mjs on No. 7 and
// sorts every lit minute with no cue that names an action by the first reason that fits:
//   late      18:50 or later: dinner is plated, the job is to keep it hot
//   boiling   the welcome is on (kettle or gas): the next useful tap waits for it
//   tight     the street is in the amber band or over: a kettle would push it toward the line
//   stocked   the welcome holds the topup target (seated + walking + topupSpare) or its cap
//   cooking   the main is cooking and no side is due: waiting on the oven
//   holding   the main is done and holding hot, no side due
//   other     anything else (a gap a useful cue could fill)
// Diagnostic only, exit 0.
// Usage: node tools/probe-quiet.mjs [seeds=500] [--seed0=1000] [--lag=2] [--menu=zw|us] [--k.topupSpare=4 ...]
import { newStreet, seatHuman, setMenu, startEvening, tick, act, view, clock, CARD } from '../netlify/server/engine.mjs';

const argv = process.argv.slice(2);
const N = Number(argv.find((a) => !a.startsWith('--')) ?? 500);
const flags = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [x, y] = a.slice(2).split('='); return [x, y ?? true]; }));
const SEED0 = Number(flags.seed0 ?? 1000);
const LAG = Number(flags.lag ?? 2);
const MENU = flags.menu ?? 'zw';
const K_OVR = {};
for (const [x, y] of Object.entries(flags)) if (x.startsWith('k.')) K_OVR[x.slice(2)] = Number(y);
const ME = 7;
const cueKey = (c) => `${c.k}:${c.card ?? ''}:${c.no ?? ''}:${(c.cards ?? []).join(',')}`;

function obey(s, v, c) {
  const T = Object.fromEntries(v.me.tiles.map((x) => [x.card, x]));
  if (c.act === 'off') { const id = (c.cards ?? [c.card]).find((x) => T[x]?.src); return id ? act(s, ME, { verb: 'toggle', card: id }) : null; }
  if (!T[c.card]) return null;
  if (c.act === 'gas') return T[c.card].src === 'gas' ? null : act(s, ME, { verb: 'gas', card: c.card, guard: true });
  if (T[c.card].src) return null;
  return act(s, ME, { verb: 'toggle', card: c.card, guard: true });
}

const why = {};
const byTen = new Array(12).fill(0);
const otherAt = {};
let total = 0;
for (let i = 0; i < N; i++) {
  const s = newStreet({ seed: SEED0 + i, k: K_OVR });
  seatHuman(s, ME, 'probe', { name: 'You', firstDinner: true });
  setMenu(s, ME, MENU);
  startEvening(s);
  const mem = {};
  while (s.phase === 'evening') {
    const v = view(s, ME);
    const c = v.me.cues[0];
    if (!v.grid.dark && !v.me.cues.some((x) => x.act)) {
      total += 1;
      byTen[Math.min(11, Math.floor(v.t / 10))] += 1;
      const [w, main, ...sides] = v.me.tiles;
      const seated = v.houses.find((h) => h.no === ME).guests;
      const walking = v.groups.filter((g) => g.state === 'walking' && g.h === ME).reduce((a, g) => a + g.size, 0);
      const target = Math.min(w.cap ?? 0, seated + walking + s.k.topupSpare);
      const sideDue = sides.some((x) => x.state === 'raw' && x.startBy != null && v.t >= x.startBy - s.k.sideLead);
      let r = 'other';
      if (v.t >= 110) r = 'late';
      else if (w.src) r = 'boiling';
      else if (v.grid.band !== 'calm') r = 'tight';
      else if (w.left === null && (w.stock >= target || w.stock >= w.cap)) r = 'stocked';
      else if (main.state === 'cooking' && !sideDue) r = 'cooking';
      else if (['hot', 'risk'].includes(main.state) && !sideDue) r = 'holding';
      why[r] = (why[r] ?? 0) + 1;
      if (r === 'other') { const b = clock(Math.floor(v.t / 5) * 5); otherAt[b] = (otherAt[b] ?? 0) + 1; }
    }
    const key = c ? cueKey(c) : null;
    if (key !== mem.key) { mem.key = key; mem.seen = v.t; mem.done = false; }
    if (c && c.act && !mem.done && v.t >= mem.seen + LAG) { mem.done = true; obey(s, v, c); }
    tick(s);
  }
}
console.log(`probe-quiet: ${N} seeds from ${SEED0}, lag ${LAG}, ${MENU}. Quiet lit minutes a dinner: ${(total / N).toFixed(1)}`);
console.log(`by reason: ${Object.entries(why).sort((a, b) => b[1] - a[1]).map(([k, x]) => `${k} ${(x / N).toFixed(1)}`).join(', ')}`);
console.log(`by 10 min from 17:00: ${byTen.map((x) => (x / N).toFixed(1)).join(' ')}`);
console.log(`'other' by 5 min: ${Object.entries(otherAt).sort().map(([k, x]) => `${k} ${(x / N).toFixed(2)}`).join(' ')}`);
