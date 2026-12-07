// Bots-only street load per game minute, mean and p90 over N seeds.
// Default run: cap off (999 kW) and floor 0, so the curve is raw demand from the six houses.
// Usage: node tools/loadcurve.mjs [seeds=300] [--cap=24] [--floor=4] [--every=1] [--k.lateRush=0 ...]
import { newStreet, startEvening, tick, streetLoad, clock, isDark, floorAt } from '../netlify/server/engine.mjs';

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const N = Number(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 300);
const k = { cap: Number(args.cap ?? 999), floor: Number(args.floor ?? 0) };
for (const [x, y] of Object.entries(args)) if (x.startsWith('k.')) k[x.slice(2)] = Number(y);
const every = Number(args.every ?? 1);

const loads = Array.from({ length: 120 }, () => []);
const darkCount = new Array(120).fill(0);
for (let i = 0; i < N; i++) {
  const s = newStreet({ seed: 1000 + i, k });
  startEvening(s);
  while (s.phase === 'evening') {
    const t = s.t;
    tick(s);
    // Load after this minute's switching, as the gauge shows it during minute t.
    const saved = s.t; s.t = t;
    const dark = isDark(s);
    const l = dark ? 0 : streetLoad(s) - floorAt(s);
    s.t = saved;
    loads[t].push(l);
    if (dark) darkCount[t] += 1;
  }
}
const q = (a, p) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
console.log(`bots-only load (houses only, floor excluded), ${N} seeds, cap ${k.cap}, floor ${k.floor}`);
console.log('clock  mean   p90   max  dark%');
let peakMean = 0, peakAt = 0;
for (let t = 0; t < 120; t += every) {
  const a = loads[t];
  const mean = a.reduce((x, y) => x + y, 0) / a.length;
  if (mean > peakMean) { peakMean = mean; peakAt = t; }
  console.log(`${clock(t)}  ${mean.toFixed(1).padStart(5)} ${q(a, 0.9).toFixed(1).padStart(5)} ${Math.max(...a).toFixed(1).padStart(5)}  ${String(Math.round((100 * darkCount[t]) / N)).padStart(4)}`);
}
console.log(`peak mean ${peakMean.toFixed(1)} kW at ${clock(peakAt)}`);
