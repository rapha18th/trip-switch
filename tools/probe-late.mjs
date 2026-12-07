// Probe: a first-dinner human on the roast chicken dinner who starts late and reacts 3 seconds late.
// "kettle+main": from `delay`, keeps the kettle going and the chicken on, each tap landing 3 s after
// the player saw the need. "cue lag 3": from `delay`, the lag-3 cue follower of tools/sim.mjs.
// Reports mean groups seated, zero-guest dinners and dinners with no guest seated before 18:10.
// Usage: node tools/probe-late.mjs [seeds=300] [--lag=3]
import { newStreet, seatHuman, setMenu, startEvening, tick, act, view } from '../netlify/server/engine.mjs';

const argv = process.argv.slice(2);
const N = Number(argv.find((a) => !a.startsWith('--')) ?? 300);
const LAG = Number((argv.find((a) => a.startsWith('--lag=')) ?? '--lag=3').slice(6));
const ME = 7;
const SEATED = new Set(['seated', 'restless', 'leaving']);
const cueKey = (c) => `${c.k}:${c.card ?? ''}:${c.no ?? ''}:${(c.cards ?? []).join(',')}`;

// Seen at t, done at t + LAG if still needed.
function kettleMain(s, v, mem) {
  const T = Object.fromEntries(v.me.tiles.map((x) => [x.card, x]));
  const want = [];
  if (!T.tea.src && T.tea.state !== 'stocked') want.push('tea');
  if (!T.chicken.src && !['hot', 'risk', 'dried', 'cold'].includes(T.chicken.state)) want.push('chicken');
  mem.seen ??= {};
  for (const id of ['tea', 'chicken']) {
    if (!want.includes(id)) { delete mem.seen[id]; continue; }
    mem.seen[id] ??= v.t;
    if (v.t >= mem.seen[id] + LAG) { act(s, ME, { verb: 'toggle', card: id, guard: false }); delete mem.seen[id]; }
  }
}
function cueLag(s, v, mem) {
  const T = Object.fromEntries(v.me.tiles.map((x) => [x.card, x]));
  const c = v.me.cues[0];
  const key = c ? cueKey(c) : null;
  if (key !== mem.key) { mem.key = key; mem.seenAt = v.t; mem.done = false; }
  if (!c || !c.act || mem.done || v.t < mem.seenAt + LAG) return;
  mem.done = true;
  if (c.act === 'off') { const id = (c.cards ?? [c.card]).find((x) => T[x]?.src); if (id) act(s, ME, { verb: 'toggle', card: id }); }
  else if (T[c.card] && (c.act === 'gas' ? T[c.card].src !== 'gas' : !T[c.card].src)) act(s, ME, { verb: c.act === 'gas' ? 'gas' : 'toggle', card: c.card, guard: true });
}

console.log(`probe-late: ${N} seeds from 5000, roast chicken dinner, first dinner, reaction lag ${LAG} s.`);
console.log('| Player | starts | mean groups | zero guests all night | no guest before 18:10 | any wave B | any wave C |');
console.log('|---|---|---|---|---|---|---|');
for (const [label, step] of [['kettle+main', kettleMain], ['cue lag', cueLag]]) {
  for (const delay of [0, 3, 6, 9, 12]) {
    let groups = 0, zero = 0, late = 0, waveB = 0, waveC = 0;
    for (let i = 0; i < N; i++) {
      const s = newStreet({ seed: 5000 + i });
      seatHuman(s, ME, 'p', { dinners: 0 });
      setMenu(s, ME, 'zw');
      startEvening(s);
      const ever = new Set();
      let first = null;
      const mem = {};
      while (s.phase === 'evening') {
        if (s.t >= delay) step(s, view(s, ME), mem);
        tick(s);
        for (const g of s.groups) if (g.house === ME && SEATED.has(g.state)) { if (!ever.size) first = s.t; ever.add(g.id); }
      }
      groups += ever.size;
      if (ever.size === 0) zero += 1;
      if (first === null || first > 70) late += 1;
      if ([...ever].some((id) => id >= 5 && id <= 7)) waveB += 1;
      if ([...ever].some((id) => id >= 8)) waveC += 1;
    }
    const p = (x) => `${(100 * x / N).toFixed(1)} %`;
    console.log(`| ${label} | 17:${String(delay).padStart(2, '0')} | ${(groups / N).toFixed(2)} | ${p(zero)} | ${p(late)} | ${p(waveB)} | ${p(waveC)} |`);
  }
}
