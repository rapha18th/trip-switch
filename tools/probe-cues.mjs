// Probe: the engine contract (Gate E, revised for v3 in V3_CONTRACT.md). Plays first-dinner humans
// with reaction time through act() and view(), and checks the cue, tile, passed, view, event and
// copy rules on every view. A third player per seed risks a trip on purpose, so the human's own
// lose-a-plate path is checked too. Exits 1 on a failure.
// Usage: node tools/probe-cues.mjs [seeds=300] [--seed0=1000]
import { newStreet, seatHuman, setMenu, startEvening, tick, act, view, results, CARD, house, stakeOf } from '../netlify/server/engine.mjs';

const argv = process.argv.slice(2);
const N = Number(argv.find((a) => !a.startsWith('--')) ?? 300);
const flags = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [x, y] = a.slice(2).split('='); return [x, y ?? true]; }));
const SEED0 = Number(flags.seed0 ?? 1000);
const ME = 7;

const fails = [];
const fail = (msg) => { if (fails.length < 40) fails.push(msg); };
const counts = { views: 0, cues: {}, kettleRisk: 0, passed: 0, passedWaveA: 0, waveAElsewhere: 0, reasons: 0, riskEvents: {}, untilChecked: 0, trips: {},
  lost: {}, humanLost: 0, stakeViews: 0, lostTiles: 0, staged: 0, stagedDinners: 0 };
// Banned in player copy. Spelled with escapes and joins so a repo grep for these words finds only real copy.
const BAD_COPY = [/\u2014/, /\u2013/, /ZESA/i, /Mazoe/i, /The \w+ has\b/, /\bto The /, /\bat The /, /\bnot \w+,? but\b/i,
  ...[['Har', 'are'], ['Zimbab', 'wean'], ['Ameri', 'can'], ['load shed', 'ding'], ['Hold ', 'on']].map((x) => new RegExp(x.join(''), 'i'))];
const GONE_EVENTS = new Set(['hold', 'shedSoon', 'restoreSoon', 'surge', 'shed', 'shedEnd']);
const copyCheck = (where, text) => {
  if (typeof text !== 'string' || !text) return;
  for (const re of BAD_COPY) if (re.test(text)) fail(`copy ${where}: "${text}" matches ${re}`);
};
const FIELDS = {
  risk: ['card', 'to', 'act'], done: ['card', 'act'], leaving: ['g'],
  short: ['card', 'src'], topup: ['card', 'src', 'act'],
  startMain: ['card', 'act'], startSide: ['card', 'act'], rewarm: ['card', 'act'],
};
const cueKey = (c) => `${c.k}:${c.card ?? ''}:${c.no ?? ''}:${(c.cards ?? []).join(',')}`;
const CLOCK = /^\d\d:\d\d$/;

// v3 view rules (V3_CONTRACT.md "The view").
function viewCheck(s, v, seed) {
  const at = `seed ${seed} ${v.clock}`;
  for (const f of ['shed', 'hold', 'inrush']) if (f in v.grid) fail(`${at}: grid.${f} is still in the view`);
  if (v.me && 'hold' in v.me) fail(`${at}: me.hold is still in the view`);
  if (v.grid.dark !== null && v.grid.dark !== 'trip') fail(`${at}: grid.dark ${v.grid.dark}`);
  for (const hv of v.houses) {
    if (typeof hv.kw !== 'number' || Math.round(hv.kw * 10) / 10 !== hv.kw) fail(`${at}: house ${hv.no} kw ${hv.kw}`);
    if (v.grid.dark && hv.kw !== 0) fail(`${at}: house ${hv.no} kw ${hv.kw} in the dark`);
    const h = house(s, hv.no);
    if ('lost' in hv && (!hv.lost.length || hv.lost.join() !== h.lost.join())) fail(`${at}: house ${hv.no} lost ${hv.lost}`);
    if (!('lost' in hv) && h.lost.length && v.phase !== 'menu') fail(`${at}: house ${hv.no} lost missing`);
  }
  const sum = v.houses.reduce((a, hv) => a + hv.kw, 0);
  if (!v.grid.dark && v.phase === 'evening' && Math.abs(v.grid.load - (sum + v.grid.floor + s.k.base * 6)) > 0.35) fail(`${at}: load ${v.grid.load} vs wedges ${sum.toFixed(1)}`);
  if (!v.me) return;
  const h = house(s, v.me.no);
  const stake = stakeOf(h);
  let stakes = 0;
  for (const x of v.me.tiles) {
    const c = CARD[x.card];
    if (!Array.isArray(x.srcs)) { fail(`${at}: ${x.card} srcs missing`); continue; }
    const want = c.slot !== 'welcome' && c.spoil === 'keeps' ? [] : c.sources.map((y) => y.src);
    if (x.srcs.join() !== want.join()) fail(`${at}: ${x.card} srcs ${x.srcs} want ${want}`);
    if (x.state === 'lost') {
      counts.lostTiles += 1;
      if (!CLOCK.test(x.lostAt ?? '')) fail(`${at}: lost ${x.card} lostAt ${x.lostAt}`);
      if (x.src) fail(`${at}: lost ${x.card} still on ${x.src}`);
    } else if ('lostAt' in x) fail(`${at}: ${x.card} has lostAt but is ${x.state}`);
    if ('stake' in x) {
      stakes += 1;
      if (x.stake !== true || x.card !== stake) fail(`${at}: stake on ${x.card}, engine says ${stake}`);
      if (c.slot === 'welcome' || x.srcs.length === 0) fail(`${at}: stake on a ${c.slot} that is never lost`);
    }
  }
  if (stakes) counts.stakeViews += 1;
  if (stakes > 1 || (!stakes && stake)) fail(`${at}: ${stakes} stake tiles, engine says ${stake}`);
}

// v3 event rules (V3_CONTRACT.md "Events").
function eventCheck(s, ev, seed) {
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    const at = `seed ${seed} ${e.t}`;
    if (GONE_EVENTS.has(e.type)) fail(`${at}: event ${e.type} should be gone`);
    if (e.type === 'trip') {
      for (const f of ['no', 'kind', 'card', 'src', 'at', 'lost']) if (!(f in e)) fail(`${at}: trip lacks ${f}`);
      if (e.kind !== 'switch' || !e.card) fail(`${at}: trip kind ${e.kind} card ${e.card}`);
      if (!CLOCK.test(e.at)) fail(`${at}: trip at ${e.at}`);
      copyCheck('headline', e.headline);
      const lostEv = ev.slice(i + 1).find((x) => x.type === 'lost' && x.no === e.no);
      const brEv = ev.slice(i + 1).find((x) => x.type === 'breaker' && x.no === e.no);
      if (e.lost) {
        if (!lostEv || lostEv.card !== e.lost || lostEv.at !== e.at || lostEv.name !== house(s, e.no).name) fail(`${at}: lost event for ${e.lost}`);
        counts.lost[`No.${e.no} ${e.lost}`] = (counts.lost[`No.${e.no} ${e.lost}`] ?? 0) + 1;
        if (e.no === ME) counts.humanLost += 1;
      } else if (lostEv) fail(`${at}: lost event without trip.lost`);
      if (!brEv || !Array.isArray(brEv.cards)) fail(`${at}: breaker event lacks cards`);
      else if (!brEv.cards.includes(e.card)) fail(`${at}: breaker cards ${brEv.cards} miss the switched ${e.card}`);
    }
    if (e.type === 'bubble') copyCheck('bubble event', e.text);
  }
}

function play(seed, lag, menu, saboteur = false) {
  const s = newStreet({ seed });
  seatHuman(s, ME, 'probe', { name: 'Rudo', firstDinner: true });
  setMenu(s, ME, menu);
  startEvening(s);
  if (act(s, ME, { verb: 'hold' }).reason !== 'Unknown verb.') fail('hold verb still answers');
  const mem = {};
  let sawPassedA = false, waveAElsewhere = false, staged = false;
  counts.stagedDinners += 1;
  while (s.phase === 'evening') {
    const v = view(s, ME);
    counts.views += 1;
    viewCheck(s, v, seed);
    const T = Object.fromEntries(v.me.tiles.map((x) => [x.card, x]));
    // The saboteur: from 18:40, switch on anything electric that would trip the street, once.
    if (saboteur && !mem.sab && v.t >= 100 && !v.grid.dark) {
      const x = v.me.tiles.find((y) => !y.src && y.state !== 'lost' && y.srcs.length && y.srcs[0] !== 'none' && v.grid.load + y.kw > v.grid.cap);
      if (x) {
        const r1 = act(s, ME, { verb: x.slot === 'welcome' ? 'make' : 'toggle', card: x.card, guard: true });
        if (r1.ok) fail(`seed ${seed} ${v.clock}: guarded tap on ${x.card} over the cap was taken`);
        if (r1.reason === 'risk') {
        const r2 = act(s, ME, { verb: x.slot === 'welcome' ? 'make' : 'toggle', card: x.card, guard: false });
        eventCheck(s, r2.events, seed);
        if (!r2.events.some((e) => e.type === 'trip' && e.no === ME)) fail(`seed ${seed} ${v.clock}: unguarded tap on ${x.card} over the cap did not trip (${r2.reason})`);
        mem.sab = true;
        continue;
        } // else refused for its own reason ('Full.', 'Hotplate busy.'): try again next minute
      }
    }
    // Cue rules.
    for (const c of v.me.cues) {
      counts.cues[c.k] = (counts.cues[c.k] ?? 0) + 1;
      for (const f of FIELDS[c.k] ?? []) if (!(f in c)) fail(`seed ${seed} ${v.clock}: cue ${c.k} lacks ${f}`);
      if (!FIELDS[c.k]) fail(`seed ${seed}: unknown cue ${c.k}`);
    }
    const c0 = v.me.cues[0];
    if (c0 && (c0.k === 'short' || c0.k === 'topup') && c0.act === 'make' && c0.src === 'kettle'
        && !v.grid.dark && v.grid.load + 2.2 > v.grid.cap + 1e-9) {
      fail(`seed ${seed} ${v.clock}: cues[0] ${c0.k} make with load ${v.grid.load}`);
    }
    for (const c of v.me.cues) {
      if (c.k === 'short' && c.from === 'kettle' && !(v.grid.dark && T[c.card]?.src === 'kettle' && c.act === 'gas')) fail(`seed ${seed} ${v.clock}: short from kettle outside the dark kettle case`);
      if (c.k === 'startSide' && c.urgent && T[c.card]?.src) fail(`seed ${seed} ${v.clock}: urgent startSide for a side that is on`);
    }
    if (v.me.cues.some((c) => c.k === 'restoreSoon') && !v.grid.dark) fail(`seed ${seed} ${v.clock}: restoreSoon on a live grid`);
    // Tile rules.
    for (const x of v.me.tiles) {
      if (x.slot === 'welcome' || !('until' in x)) continue;
      if (x.until === null) continue;
      counts.untilChecked += 1;
      if (x.state === 'risk' && !(x.until - v.t <= 10 && x.until - v.t > 0)) fail(`seed ${seed} ${v.clock}: ${x.card} risk with until ${x.until}`);
      if (x.state === 'hot' && !(x.until - v.t > 10)) fail(`seed ${seed} ${v.clock}: ${x.card} hot with until ${x.until}`);
    }
    for (const x of v.me.tiles) if (['hot', 'risk'].includes(x.state) && x.until === undefined) fail(`seed ${seed} ${v.clock}: ${x.card} ${x.state} without until`);
    // Copy.
    for (const g of v.groups) if (g.why) { counts.reasons += 1; copyCheck(`why ${v.clock}`, g.why); }
    if (v.bubble) copyCheck(`bubble ${v.clock}`, v.bubble.text);
    if (v.me.passed) {
      counts.passed += 1;
      copyCheck(`passed ${v.clock}`, v.me.passed.text);
      for (const f of ['g', 'name', 'to', 'ready', 'text', 't']) if (!(f in v.me.passed)) fail(`passed lacks ${f}`);
      const g = s.groups.find((x) => x.id === v.me.passed.g);
      if (g.wave === 'A') sawPassedA = true;
      if (v.t - v.me.passed.t >= 6) fail(`seed ${seed}: passed kept ${v.t - v.me.passed.t} min`);
    }
    if (v.me.next && (typeof v.me.next.t !== 'number' || !v.me.next.clock || !v.me.next.wave || !v.me.next.size)) fail('me.next fields');

    // The lag follower (tools/sim.mjs lagFollower).
    const key = c0 ? cueKey(c0) : null;
    if (key !== mem.key) { mem.key = key; mem.seen = v.t; mem.done = false; }
    if (c0 && c0.act && !mem.done && v.t >= mem.seen + lag) {
      mem.done = true;
      let r = null;
      if (c0.act === 'off') { const id = (c0.cards ?? [c0.card]).find((x) => T[x]?.src); if (id) r = act(s, ME, { verb: 'toggle', card: id }); }
      else if (T[c0.card] && (c0.act === 'gas' ? T[c0.card].src !== 'gas' : !T[c0.card].src)) r = act(s, ME, { verb: c0.act === 'gas' ? 'gas' : 'toggle', card: c0.card, guard: true });
      if (r && r.reason === 'risk' && (c0.k === 'short' || c0.k === 'topup')) { counts.kettleRisk += 1; fail(`seed ${seed} ${v.clock}: kettle tap from ${c0.k} answered risk`); }
    }
    const ev = tick(s);
    eventCheck(s, ev, seed);
    for (const e of ev) {
      if (e.type === 'trip' && e.no === 9 && e.t >= 10 && e.t <= 13) staged = true;
      if (e.type === 'risk') {
        counts.riskEvents[`${e.card}:${e.to}`] = (counts.riskEvents[`${e.card}:${e.to}`] ?? 0) + 1;
        const c = CARD[e.card];
        if (e.to !== 'cold' && e.to !== (c.spoil === 'burns' ? 'burnt' : 'dried')) fail(`risk event ${e.card} to ${e.to}`);
      }
      if (e.type === 'trip') {
        counts.trips[e.why] = (counts.trips[e.why] ?? 0) + 1;
        if (!('card' in e) || !('src' in e)) fail(`seed ${seed} ${e.t}: trip event lacks card or src`);
        else if (e.card === null) counts.trips.noCard = (counts.trips.noCard ?? 0) + 1;
        else if (!CARD[e.card].sources.some((x) => x.src === e.src)) fail(`seed ${seed} ${e.t}: trip card ${e.card} cannot use ${e.src}`);
      }
      if (e.type === 'seat' && e.no !== ME && s.groups.find((g) => g.id === e.g).wave === 'A') waveAElsewhere = true;
    }
  }
  const r = results(s);
  if (staged) counts.staged += 1;
  for (const h of r.houses) {
    if (h.pen !== 0) fail(`seed ${seed}: pen ${h.pen}`);
    const lostPlates = h.plate.filter((p) => p.state === 'lost');
    if (lostPlates.length !== h.lost.length) fail(`seed ${seed}: No.${h.no} plate shows ${lostPlates.length} lost, house lost ${h.lost}`);
    for (const p of lostPlates) if (p.pts !== 0 || !CLOCK.test(p.lostAt ?? '')) fail(`seed ${seed}: lost plate ${p.card} pts ${p.pts} lostAt ${p.lostAt}`);
    if (h.lost.length > h.trips) fail(`seed ${seed}: No.${h.no} lost ${h.lost.length} plates in ${h.trips} trips`);
  }
  if (waveAElsewhere) counts.waveAElsewhere += 1;
  if (waveAElsewhere && sawPassedA) counts.passedWaveA += 1;
}

for (let i = 0; i < N; i++) {
  play(SEED0 + i, 2, 'zw');
  play(SEED0 + i, 6, i % 2 ? 'us' : 'zw');
  play(SEED0 + i, 3, i % 2 ? 'chicken' : 'ham', true);
}
console.log(`probe-cues: ${N} seeds x (lag 2 zw, lag 6 zw/us, lag 3 saboteur from 18:40), ${counts.views} views.`);
console.log(`cues seen: ${Object.entries(counts.cues).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`risk events: ${Object.entries(counts.riskEvents).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`tiles with until checked: ${counts.untilChecked}; reason lines scanned: ${counts.reasons}; views with me.passed: ${counts.passed}`);
console.log(`dinners where a wave A group sat elsewhere: ${counts.waveAElsewhere}; of those, me.passed named a wave A group: ${counts.passedWaveA}`);
console.log(`kettle taps from short/topup answered risk: ${counts.kettleRisk}`);
console.log(`trip events: ${Object.entries(counts.trips).map(([k, v]) => `${k} ${v}`).join(', ')} (noCard: trips that named no card)`);
console.log(`plates lost: ${Object.entries(counts.lost).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}; by the human (saboteur runs): ${counts.humanLost}`);
console.log(`views with a stake tile: ${counts.stakeViews}; lost tiles seen: ${counts.lostTiles}; Millers staged trip 17:10 to 17:13: ${counts.staged} of ${counts.stagedDinners} dinners`);
if (counts.staged < 0.95 * counts.stagedDinners) fail(`staged trip in ${counts.staged} of ${counts.stagedDinners}`);
if (!counts.humanLost) fail('no human lost a plate in the saboteur runs');
if (fails.length) { console.log(`\nFAIL (${fails.length} shown):\n${fails.join('\n')}`); process.exit(1); }
console.log('All checks pass.');
