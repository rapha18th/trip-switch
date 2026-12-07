// Smoke test for the server (v3). Needs no client files.
// Part 0: the ledger on its own: the best host is a first-placed human, and a Blobs shim that
//   throws MissingBlobsEnvironmentError and BlobsConsistencyError once each still ends on Blobs.
// Part 1: starts dev/serve.mjs and plays one dinner with real sockets: the title peek (shape,
//   under 50 ms, a moving clock), one click to 17:00 inside a second, an invite seated live
//   mid-dinner with its house's menu and a joined message, a reconnect inside the grace, a second
//   kitchen from the same browser, practice with its speed controls, the trip and the lost plate
//   on both sockets, and "Cook again" alone and with a neighbour.
// Part 2: loads the Netlify entry (netlify/server/index.mjs) in this process behind a tiny shim
//   that hands requests to it the way Netlify Server does, and checks /ws, /api/stats,
//   /api/peek, 404, the 1009 close on a huge message and the 1012 close on shutdown.
// Part 3: a seated cook drops for 40 s mid-evening and comes back to the same house.
// Part 4: an instance swap (1012). Two kitchens reconnect in either order with their codes and
//   land on one street, under the same name, in the same houses.
// Part 5: deploy readiness and copy, read from the files: netlify.toml publishes public/ only,
//   public/ holds no test or bench files, one server entry, server imports the runtime can
//   resolve, config keys Netlify Server accepts, runtime deps in "dependencies", DEPLOY.md kept
//   out of git, the vendored QR encoder decodes, and the server files carry no banned words.
// Exits non-zero on any failure (2 when the port is reserved or busy). A test that waits on an
// engine change prints PENDING with its reason and does not fail the run.
// Usage: node tools/smoke.mjs  (SMOKE_PORT to move it; default 5207)
//
// Ports: smoke owns 5207. It refuses the owner's preview (5180), 5199, and the client check's
// port (CHECK_PORT, default 5212), and it stops at once if its port is already taken, so it never
// plays against another server by mistake.

import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import WebSocket from 'ws';

const PORT = Number(process.env.SMOKE_PORT) || 5207;
const CHECK_PORT = Number(process.env.CHECK_PORT) || 5212;
const RESERVED = new Map([[5180, 'the owner\'s preview'], [5199, 'reserved'], [CHECK_PORT, 'npm run check']]);
if (RESERVED.has(PORT)) {
  console.error(`Smoke will not use port ${PORT}: it belongs to ${RESERVED.get(PORT)}. Set SMOKE_PORT to a free port.`);
  process.exit(2);
}
{
  const busy = await new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', (e) => resolve(e.code || 'error'));
    probe.listen(PORT, '127.0.0.1', () => probe.close(() => resolve(null)));
  });
  if (busy) {
    console.error(`Port ${PORT} is taken (${busy}). Stop that server or set SMOKE_PORT.`);
    process.exit(2);
  }
}
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(import.meta.dirname, '..');
const T0 = Date.now();
const fails = [];
const passes = [];
const pendings = [];
const E = await import(pathToFileURL(path.join(ROOT, 'netlify', 'server', 'engine.mjs')).href);
const { COOK_NAMES } = await import(pathToFileURL(path.join(ROOT, 'netlify', 'server', 'streets.mjs')).href);
// The v3 engine emits a lost event after a blamed trip.
const LOST_READY = (E.ENGINE_VERSION ?? 0) >= 3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sameSet = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x) => b.includes(x));
const stamp = () => `${((Date.now() - T0) / 1000).toFixed(1)}s`;
function check(ok, label, detail = '') {
  (ok ? passes : fails).push(label);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? `  (${detail})` : ''}`);
  return ok;
}
function pending(label, why) {
  pendings.push(`${label} (${why})`);
  console.log(`PENDING ${label}  (${why})`);
}
// GET /api/peek: { street, code, clock, t, phase, dark, load, cap, houses: [{ no, name, kw, human }],
// kitchens, streets, awake }, plus presets for the title's dinner buttons.
function checkPeek(p, label) {
  const num = (x) => typeof x === 'number' && Number.isFinite(x);
  const ok = p && typeof p.street === 'string' && typeof p.code === 'string' && /^\d\d:\d\d$/.test(p.clock) && num(p.t)
    && ['menu', 'evening', 'results'].includes(p.phase) && (p.dark === null || typeof p.dark === 'string')
    && num(p.load) && num(p.cap) && Array.isArray(p.houses) && p.houses.length === 6
    && p.houses.every((h) => num(h.no) && typeof h.name === 'string' && num(h.kw) && typeof h.human === 'boolean')
    && num(p.kitchens) && num(p.streets) && num(p.awake) && Array.isArray(p.presets);
  return check(!!ok, label, p ? `${p.street} ${p.clock} ${p.phase}, load ${p.load}/${p.cap}, ${p.kitchens} kitchens, ${p.streets} streets, awake ${p.awake} s` : 'no body');
}

// A WebSocket client that records every message and can wait for one.
function client(name) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const c = { name, ws, msgs: [], events: new Map(), ticks: [], loads: new Map(), closeCode: null, waiters: [], onTick: null, acks: new Map(), nextId: 1 };
  ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    m._at = Date.now();
    c.msgs.push(m);
    if (m.type === 'tick') {
      c.ticks.push(m);
      c.loads.set(m.view.t + (m.view.phase === 'evening' ? 0 : 1000 * m.view.dinner), m.view.grid.load);
      for (const e of m.events) {
        if (c.events.has(e.id)) c.dupes = (c.dupes || 0) + 1;
        c.events.set(e.id, e);
      }
      if (c.onTick) c.onTick(m);
    }
    if (m.type === 'ack' && m.id !== undefined && c.acks.has(m.id)) { c.acks.get(m.id)(m); c.acks.delete(m.id); }
    for (const w of [...c.waiters]) if (w.pred(m)) { c.waiters = c.waiters.filter((x) => x !== w); w.resolve(m); }
  });
  ws.on('close', (code) => { c.closeCode = code; });
  ws.on('error', () => {});
  c.open = () => new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  c.send = (o) => ws.send(JSON.stringify(o));
  c.wait = (pred, ms = 10_000, label = 'message') => new Promise((resolve, reject) => {
    const hit = c.msgs.find(pred);
    if (hit) return resolve(hit);
    const w = { pred, resolve };
    c.waiters.push(w);
    setTimeout(() => { c.waiters = c.waiters.filter((x) => x !== w); reject(new Error(`${name}: timed out waiting for ${label}`)); }, ms);
  });
  // Wait for the next message matching pred, ignoring ones already seen.
  c.next = (pred, ms = 10_000, label = 'message') => new Promise((resolve, reject) => {
    const w = { pred, resolve };
    c.waiters.push(w);
    setTimeout(() => { c.waiters = c.waiters.filter((x) => x !== w); reject(new Error(`${name}: timed out waiting for ${label}`)); }, ms);
  });
  c.act = (body) => new Promise((resolve) => {
    const id = c.nextId++;
    c.acks.set(id, resolve);
    c.send({ type: 'act', id, ...body });
    setTimeout(() => { if (c.acks.has(id)) { c.acks.delete(id); resolve({ ok: false, reason: 'timeout' }); } }, 3000);
  });
  c.close = () => new Promise((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) return resolve();
    ws.once('close', resolve);
    ws.close();
  });
  return c;
}

async function getJson(url) {
  const r = await fetch(url);
  return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() };
}

// The kitchen strategy that forces the street over the cap: switch every electric thing on, and
// when the guard says "risk", tap again.
function forceLoad(c, stats) {
  let busy = false;
  c.onTick = async (m) => {
    const v = m.view;
    if (busy || v.phase !== 'evening' || v.grid.dark || !v.me) return;
    const tile = v.me.tiles.find((x) => x.src === null && x.kw > 0 && (
      x.state === 'raw' || x.state === 'empty' || (x.slot === 'welcome' && x.state === 'stocked' && x.stock < x.cap)));
    if (!tile) return;
    busy = true;
    try {
      const verb = tile.slot === 'welcome' ? 'make' : 'toggle';
      const r = await c.act({ verb, card: tile.card, guard: true });
      if (r.ok) stats.on += 1;
      if (r.reason === 'risk') {
        stats.risk += 1;
        const r2 = await c.act({ verb, card: tile.card, guard: false });
        if (r2.ok) stats.forced += 1;
      }
    } finally { busy = false; }
  };
}

// ---------------------------------------------------------------------------------------------
// Part 1: the dev server

async function part1() {
  console.log(`\n== Part 1: dev/serve.mjs on ${PORT} ==`);
  const child = spawn(process.execPath, [path.join(ROOT, 'dev', 'serve.mjs')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), TRIP_SWITCH_DEV_SPEED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  const clients = [];
  try {
    // Up?
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try { up = (await getJson(`${BASE}/api/stats`)).status === 200; } catch { await sleep(150); }
    }
    if (!check(up, 'dev server answers /api/stats', stamp())) throw new Error('server did not start');
    const st0 = await getJson(`${BASE}/api/stats`);
    check(st0.body.type === 'stats' && st0.body.region === 'local' && typeof st0.body.coldStartMs === 'number', 'stats body has region and cold start', JSON.stringify({ region: st0.body.region, coldStartMs: st0.body.coldStartMs, store: st0.body.store }));
    check((await getJson(`${BASE}/api/nope`)).status === 404, '/api/nope is 404');
    check((await getJson(`${BASE}/nope/file.js`)).status === 404, 'a missing static file is 404');
    check((await getJson(`${BASE}/../package.json`)).status === 404, 'no path escapes public/');
    if (existsSync(path.join(ROOT, 'public', 'index.html'))) {
      const r = await fetch(`${BASE}/?practice`);
      check(r.status === 200 && /text\/html/.test(r.headers.get('content-type')), 'public/index.html is served at /', r.headers.get('content-type'));
    } else {
      console.log('SKIP public/index.html is not there yet');
    }
    const qr = await fetch(`${BASE}/vendor/qr.js`);
    check(qr.status === 200 && /javascript/.test(qr.headers.get('content-type')), 'the QR encoder is served from public/vendor', qr.headers.get('content-type'));
    check(!existsSync(path.join(ROOT, 'public', 'scene-test.html')), 'the scene bench is out of public/, so the site never ships it');
    const bench = await fetch(`${BASE}/scene-test.html`);
    const benchHtml = await bench.text();
    check(bench.status === 200 && /from '\/scene\.js'/.test(benchHtml), 'local dev serves the scene bench from dev/', String(bench.status));

    // The title peek: no socket, under 50 ms, a clock that moves.
    const times = [];
    let pk = null;
    for (let i = 0; i < 12; i++) {
      const t0 = performance.now();
      pk = (await getJson(`${BASE}/api/peek`)).body;
      times.push(performance.now() - t0);
    }
    checkPeek(pk, 'GET /api/peek has the contract shape');
    const slow = Math.max(...times);
    check(slow < 50, '/api/peek answers in under 50 ms', `max ${slow.toFixed(1)} ms, first ${times[0].toFixed(1)} ms, median ${[...times].sort((a, b) => a - b)[6].toFixed(1)} ms`);
    check(pk.houses.every((h) => !h.human) && pk.phase === 'evening' && pk.t > 0, 'with nobody on, the title street is a bot street already cooking', `${pk.street} ${pk.clock}`);
    await sleep(1300);
    const pk2 = (await getJson(`${BASE}/api/peek`)).body;
    check(pk2.code === pk.code && (pk2.t !== pk.t || pk2.phase !== pk.phase), 'the title clock moves before any click', `${pk.clock} then ${pk2.clock}`);
    const presetIds = pk.presets.map((p) => p.id);
    const [P1, P2] = pk.presets;
    check(pk.presets.length >= 2 && pk.presets.every((p) => p.id && p.name && p.cards?.length === 4), 'the peek carries the two dinner presets', pk.presets.map((p) => `${p.id}: ${p.name}`).join(', '));

    // One click: kitchen A is at 17:00 inside a second, on the street the title showed.
    const A = client('A'); clients.push(A);
    await A.open();
    const clickA = Date.now();
    A.send({ type: 'join', player: 'p_smoke_a', name: 'Ada', dinners: 0, table: P1.id });
    const hA = await A.wait((m) => m.type === 'hello', 5000, 'hello');
    const msA = hA._at - clickA;
    check(msA < 1000 && hA.view.phase === 'evening' && hA.view.clock === '17:00' && hA.view.t === 0, 'one click to 17:00 inside a second', `${msA} ms, ${hA.view.phase} ${hA.view.clock}`);
    check(hA.you === 7 && hA.street.code === pk2.code && !hA.street.practice, 'the click lands in No. 7 on the street the title showed', `No. ${hA.you} on ${hA.street.name} (${hA.street.code})`);
    check(sameSet(hA.view.me.menu, P1.cards) && hA.view.me.first === true, 'the chosen dinner is the menu, and it is a first dinner', hA.view.me.menu.join(', '));
    check(Array.isArray(hA.cards) && hA.cards.length >= 16 && presetIds.every((id) => hA.presets?.[id]) && hA.houses?.length === 6 && hA.k?.cap > 0, 'hello carries cards, presets, houses and k', `${hA.cards.length} cards, cap ${hA.k.cap}`);
    check(!('shed' in hA.k) && !('holdMin' in hA.k), 'hello.k carries no shed or hold numbers', Object.keys(hA.k).join(', '));
    check(hA.server && 'region' in hA.server && 'awakeSec' in hA.server && 'kitchens' in hA.server && hA.name === 'Ada', 'hello carries server truth and the player name');
    await A.wait((m) => m.type === 'stats', 3000, 'stats');
    const firstTick = await A.wait((m) => m.type === 'tick' && m.view.phase === 'evening' && m.view.t === 1, 2500, 't 1');
    check(firstTick._at - hA._at >= 700, 'the first minute lasts a full second', `${firstTick._at - hA._at} ms`);
    const code = hA.street.code;
    const pk3 = (await getJson(`${BASE}/api/peek`)).body;
    const p7 = pk3.houses.find((h) => h.no === 7);
    check(pk3.code === code && p7?.human && p7?.name === 'Ada' && pk3.kitchens >= 1, 'the peek shows the cook on the busiest street', `${pk3.street}: No. 7 ${p7?.name}, ${pk3.kitchens} kitchen`);

    // Kitchen B opens the invite mid-dinner: a bot house, live, its menu kept. A hears about it.
    await A.wait((m) => m.type === 'tick' && m.view.t >= 3, 6000, 't 3');
    let B = client('B'); clients.push(B);
    await B.open();
    B.send({ type: 'join', player: 'p_smoke_b', name: 'Ben', dinners: 0, street: code, table: P2.id });
    const hB = await B.wait((m) => m.type === 'hello', 5000, 'hello');
    const tA = A.ticks.at(-1).view.t;
    check(hB.street.code === code && hB.you !== null && hB.you !== hA.you && hB.view.phase === 'evening' && hB.view.t >= 3, 'an invite mid-dinner seats the new cook live, no restart', `No. ${hB.you} at ${hB.view.clock}, A at t ${tA}`);
    const nbMenu = E.NEIGHBOURS?.[hB.you]?.menu;
    check(nbMenu ? sameSet(hB.view.me.menu, nbMenu) : !sameSet(hB.view.me.menu, P2.cards), 'the house keeps its own menu', hB.view.me.menu.join(', '));
    const joined = await A.wait((m) => m.type === 'joined', 3000, 'joined');
    check(joined.no === hB.you && joined.name === 'Ben' && joined.text === `Ben joined No. ${hB.you}.`, 'the other kitchen gets a joined message', joined.text);
    check(!B.msgs.some((m) => m.type === 'joined'), 'the newcomer gets no joined message about itself');
    const aAfter = await A.next((m) => m.type === 'tick', 2000, 'tick');
    check(aAfter.view.t >= tA && aAfter.view.houses.find((h) => h.no === hB.you)?.human, 'A keeps its clock and sees the new cook', `t ${tA} -> ${aAfter.view.t}`);

    // B drops and comes back inside the grace: same house, same dinner, no second joined.
    await B.close();
    await sleep(300);
    const B2 = client('B2'); clients.push(B2);
    await B2.open();
    B2.send({ type: 'join', player: 'p_smoke_b', name: 'Ben', dinners: 0, street: code, table: P2.id });
    const hB2 = await B2.wait((m) => m.type === 'hello', 5000, 'hello');
    check(hB2.you === hB.you && hB2.resumed === true && hB2.view.t >= hB.view.t, 'a reconnect inside the grace keeps the house and the dinner', `No. ${hB2.you}, resumed ${hB2.resumed}, ${hB2.view.clock}`);
    B = B2;

    // B's switch-on grows B's wedge on A's screen in the same frame (houses[].kw).
    if (hB2.view.houses.every((h) => typeof h.kw === 'number')) {
      const vB = B.ticks.at(-1)?.view ?? hB2.view;
      const tiles = vB.me.tiles.filter((x) => x.src === null && x.kw > 0 && ['raw', 'empty', 'stocked', 'cold'].includes(x.state));
      let shown = null;
      for (const tile of tiles) {
        const kw0 = (A.ticks.at(-1)?.view.houses.find((h) => h.no === hB.you)?.kw) ?? 0;
        const mark = A.msgs.length;
        const sentAt = Date.now();
        const r = await B.act({ verb: tile.slot === 'welcome' ? 'make' : 'toggle', card: tile.card, guard: true });
        if (!r.ok) continue;
        const f = await A.wait((m) => m.type === 'tick' && A.msgs.indexOf(m) >= mark && (m.view.houses.find((h) => h.no === hB.you)?.kw ?? 0) > kw0, 2000, 'kw').catch(() => null);
        shown = { card: tile.card, ms: f ? f._at - sentAt : null, kw0, kw: f?.view.houses.find((h) => h.no === hB.you)?.kw };
        break;
      }
      check(shown && shown.ms !== null && shown.ms < 1000, "B's switch-on grows B's draw in A's view inside a second", shown ? `${shown.card}: ${shown.kw0} -> ${shown.kw} kW in ${shown.ms} ms` : 'no tile could switch on');
    } else {
      pending("B's switch-on grows B's draw in A's view inside a second", 'the engine view has no houses[].kw yet');
    }

    // A second kitchen from the same browser (same player id) gets its own house and name.
    const D = client('D'); clients.push(D);
    await D.open();
    D.send({ type: 'join', player: 'p_smoke_a', name: 'Ada', dinners: 0, street: code, table: P1.id });
    const hD = await D.wait((m) => m.type === 'hello', 5000, 'hello');
    check(hD.you !== null && hD.you !== hA.you && hD.you !== hB.you && hD.view.phase === 'evening', 'a second kitchen with the same player id gets another house', `No. ${hD.you}`);
    const dName = hD.view.houses.find((h) => h.no === hD.you)?.name;
    check(COOK_NAMES.includes(hD.name) && hD.name !== hA.name && hD.name !== hB.name && dName === hD.name, 'the second kitchen gets a cook name of its own', `${hD.name}, house reads ${dName}`);
    await sleep(200);
    const joins = A.msgs.filter((m) => m.type === 'joined');
    check(joins.length === 2, 'joined arrives once per new cook', joins.map((m) => m.text).join(' | '));
    D.send({ type: 'leave' });
    await D.close();

    // Practice: its own street, 17:00 on the click, and the speed controls.
    const C = client('C'); clients.push(C);
    await C.open();
    const clickC = Date.now();
    C.send({ type: 'join', player: 'p_smoke_c', name: 'Cy', dinners: 0, practice: true, table: P2.id });
    const hC = await C.wait((m) => m.type === 'hello', 5000, 'hello');
    check(hC.street.practice && hC.street.code !== code && hC.view.clock === '17:00' && hC.view.phase === 'evening' && hC._at - clickC < 1000, 'practice is its own street, at 17:00 on the click', `${hC.street.name}, ${hC._at - clickC} ms`);
    let ack = C.next((m) => m.type === 'ack', 3000, 'ack'); C.send({ type: 'practice', cmd: 'fast' });
    check((await ack).speed === 'fast', 'practice keeps its speed controls');

    // Ticks at 1 Hz on the shared street.
    const from = A.ticks.length;
    await sleep(4600);
    const span = A.ticks.slice(from).map((m) => m._at);
    const gaps = span.slice(1).map((x, i) => x - span[i]).sort((a, b) => a - b);
    const median = gaps[Math.floor(gaps.length / 2)] ?? 0;
    check(gaps.length >= 3 && median >= 850 && median <= 1150, 'ticks arrive at about 1 Hz', `${gaps.length} gaps, median ${median} ms`);

    // Bad input.
    const err = A.next((m) => m.type === 'error', 3000, 'error'); A.ws.send('not json');
    check((await err).reason, 'a bad frame gets an error reply');
    const hold = await A.act({ verb: 'hold' });
    check(!hold.ok && hold.reason === 'Unknown verb.', 'the hold verb is gone', hold.reason);
    ack = A.next((m) => m.type === 'ack', 3000, 'ack'); A.send({ type: 'menu', cards: P2.cards });
    check(!(await ack).ok, 'the menu is closed in the evening');

    ack = A.next((m) => m.type === 'ack', 3000, 'ack'); A.send({ type: 'practice', cmd: 'fast' });
    const fast = await ack;
    check(fast.ok && fast.speed === 'fast', 'dev speed: fast', fast.speed);

    // Play: both kitchens push the street until it trips.
    const sA = { on: 0, risk: 0, forced: 0 };
    const sB = { on: 0, risk: 0, forced: 0 };
    forceLoad(A, sA);
    forceLoad(B, sB);
    const [rA, rB] = await Promise.all([
      A.wait((m) => m.type === 'results', 60_000, 'results'),
      B.wait((m) => m.type === 'results', 60_000, 'results'),
    ]);
    A.onTick = null; B.onTick = null;
    console.log(`     A switched on ${sA.on}, risk replies ${sA.risk}, forced ${sA.forced}; B ${sB.on}, ${sB.risk}, ${sB.forced}`);
    if (sA.risk + sB.risk > 0) check(true, 'the guard answers "risk" before a trip');
    else console.log('INFO no "risk" reply this run (a bot tripped first)');

    const tripsA = [...A.events.values()].filter((e) => e.type === 'trip');
    const tripsB = [...B.events.values()].filter((e) => e.type === 'trip');
    const shared = tripsA.filter((e) => tripsB.some((x) => x.id === e.id));
    check(shared.length > 0, 'a trip event reaches both kitchens', shared.map((e) => `${e.t}: No. ${e.no} ${e.card ?? ''}`).join(' | '));
    const lostA = [...A.events.values()].filter((e) => e.type === 'lost');
    const lostB = [...B.events.values()].filter((e) => e.type === 'lost');
    const lostBoth = lostA.filter((e) => lostB.some((x) => x.id === e.id && x.card === e.card && x.no === e.no));
    if (LOST_READY) {
      check(lostBoth.length > 0 && lostBoth.every((e) => e.card && e.name && /^\d\d:\d\d$/.test(e.at)), 'the lost event reaches both sockets of a two-kitchen street', lostBoth.map((e) => `${e.at} ${e.name} lost ${e.card}`).join(' | '));
      const paired = lostBoth.every((e) => tripsA.some((x) => x.no === e.no && x.id < e.id && e.id - x.id <= 2));
      check(paired, 'each lost event follows its trip');
    } else {
      pending('the lost event reaches both sockets of a two-kitchen street', 'the engine emits no lost event yet');
    }
    check(!A.dupes && !B.dupes, 'no event id arrives twice', `A ${A.dupes || 0}, B ${B.dupes || 0}`);

    // Same street load on both screens, tick by tick.
    let compared = 0;
    let differ = 0;
    for (const [t, load] of A.loads) {
      if (!B.loads.has(t)) continue;
      compared += 1;
      if (B.loads.get(t) !== load) differ += 1;
    }
    check(compared >= 90 && differ === 0, 'both kitchens see the same street load', `${compared} ticks compared, ${differ} differ`);
    const r = rA.results;
    check(r && r.houses?.length === 6 && r.houses.some((h) => h.no === hA.you && h.human), 'results arrive with six ranked houses', r?.line);
    check(JSON.stringify(rA.results) === JSON.stringify(rB.results), 'both kitchens get the same results');
    await A.wait((m) => m.type === 'tick' && m.view.phase === 'results', 5000, 'results tick');
    check([...A.events.values()].some((e) => e.type === 'dinner'), 'a dinner event arrives');
    await sleep(300);
    const st1 = (await getJson(`${BASE}/api/stats`)).body;
    check(st1.day.dinners >= 1 && st1.day.trips >= 1, 'the ledger counted the dinner and its trips', JSON.stringify(st1.day));
    check(st1.kitchens >= 3 && st1.streets >= 1, 'stats count kitchens and streets', `kitchens ${st1.kitchens}, streets ${st1.streets}, store ${st1.store}`);

    // Cook again with a neighbour on the street: both click on the results card. The next menu
    // opens with both ready, so dinner two starts at once.
    A.send({ type: 'join', player: 'p_smoke_a', name: 'Ada', dinners: 1, street: code, lastNo: hA.you, table: P2.id });
    B.send({ type: 'join', player: 'p_smoke_b', name: 'Ben', dinners: 1, street: code, lastNo: hB.you, table: P1.id });
    const d2 = await A.wait((m) => m.type === 'tick' && m.view.dinner === 2 && m.view.phase === 'evening', 15_000, 'dinner two');
    const menuTicks = A.ticks.filter((m) => m.view.dinner === 2 && m.view.phase === 'menu').length;
    check(menuTicks <= 1 && d2.view.t <= 1 && sameSet(d2.view.me.menu, P2.cards) && d2.view.me.first === false, 'cook again with a neighbour: dinner two opens at 17:00 with no menu wait', `${menuTicks} menu tick, ${d2.view.clock}, ${d2.view.me.menu.join(', ')}`);

    // Cook again alone, from the practice results: one click, 17:00 inside a second.
    await C.wait((m) => m.type === 'results', 60_000, 'practice results');
    const clickC2 = Date.now();
    C.send({ type: 'join', player: 'p_smoke_c', name: 'Cy', dinners: 1, practice: true, street: hC.street.code, lastNo: hC.you, table: P1.id });
    const hC2 = await C.next((m) => m.type === 'hello', 5000, 'hello');
    check(hC2._at - clickC2 < 1000 && hC2.view.clock === '17:00' && hC2.view.phase === 'evening' && hC2.street.code === hC.street.code && hC2.you === hC.you, 'cook again alone: 17:00 inside a second, same street and house', `${hC2._at - clickC2} ms, ${hC2.view.clock}`);
    check(hC2.view.me.first === false && sameSet(hC2.view.me.menu, P1.cards) && hC2.street.speed === 'play', 'the second dinner is not a first dinner, and runs at play speed', `first ${hC2.view.me.first}, ${hC2.street.speed}`);
  } finally {
    for (const c of clients) { try { c.ws.terminate(); } catch { /* gone */ } }
    child.kill();
    await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)));
  }
  const errLines = stderr.split(/\r?\n/).filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l));
  check(errLines.length === 0, 'no server errors on stderr', errLines.slice(0, 5).join(' / '));
  check(/Trip Switch on http/.test(stdout), 'dev server printed its address');
}

// ---------------------------------------------------------------------------------------------
// Part 2: the Netlify entry behind a shim

async function part2() {
  console.log(`\n== Part 2: netlify/server/index.mjs behind a Netlify Server shim on ${PORT} ==`);
  const errors = [];
  const realError = console.error;
  console.error = (...a) => { errors.push(a.map(String).join(' ')); realError(...a); };
  const waits = [];
  const ctx = { server: { region: 'smk' }, waitUntil: (p) => waits.push(p), geo: {}, deploy: { context: 'dev' } };
  const mod = await import(pathToFileURL(path.join(ROOT, 'netlify', 'server', 'index.mjs')).href);
  check(typeof mod.default === 'function', 'index.mjs exports a default handler');
  check(JSON.stringify(mod.config?.path) === JSON.stringify(['/ws', '/api/*']), 'config.path is /ws and /api/*');
  check(mod.config?.scale?.max === 1, 'config.scale pins one instance', JSON.stringify(mod.config?.scale));

  // The lifecycle, the way the runtime runs it.
  const life = globalThis[Symbol.for('@netlify/server/lifecycle')];
  check(life && life.start.length >= 1 && life.shutdown.length >= 1, 'onStart and onShutdown hooks are registered');
  for (const hook of life.start) await hook();
  life.started = true;

  const PRIM = Symbol.for('$netlify.requestNodePrimitives');
  const toRequest = (req) => {
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    return new Request(`${BASE}${req.url}`, { method: req.method, headers });
  };
  const server = http.createServer(async (req, res) => {
    const resp = await mod.default(toRequest(req), ctx);
    res.writeHead(resp.status, Object.fromEntries(resp.headers));
    res.end(Buffer.from(await resp.arrayBuffer()));
  });
  server.on('upgrade', async (req, socket, head) => {
    const request = toRequest(req);
    Object.defineProperty(request, PRIM, { value: { request: req, socket, head } });
    try { await mod.default(request, ctx); } catch (e) { errors.push(String(e)); socket.destroy(); }
  });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  try {
    const st = await getJson(`${BASE}/api/stats`);
    check(st.status === 200 && st.body.region === 'smk' && typeof st.body.coldStartMs === 'number', '/api/stats through the handler, region from the context', `region ${st.body.region}, store ${st.body.store}, cold start ${st.body.coldStartMs} ms`);
    check((await getJson(`${BASE}/somewhere`)).status === 404, 'other paths are 404');
    check((await getJson(`${BASE}/ws`)).status === 426, '/ws without an upgrade is 426');
    const pk = await getJson(`${BASE}/api/peek`);
    check(pk.status === 200, '/api/peek through the handler', `${pk.status}`);
    checkPeek(pk.body, '/api/peek through the handler has the contract shape');

    const P = client('P');
    await P.open();
    P.send({ type: 'join', player: 'p_smoke_p', name: 'Pat', practice: true, dinners: 0, table: Object.keys(E.PRESETS)[0] });
    const h = await P.wait((m) => m.type === 'hello', 5000, 'hello');
    check(h.you !== null && h.street.practice && h.server.region === 'smk' && h.view.clock === '17:00', 'upgradeWebSocket socket gets hello at 17:00', `No. ${h.you}, ${h.street.name}, ${h.view.clock}`);
    const n0 = P.ticks.length;
    await sleep(2300);
    check(P.ticks.length - n0 >= 2, 'ticks flow through the Netlify socket', `${P.ticks.length - n0} in 2.3 s`);
    let ack = P.next((m) => m.type === 'ack', 3000, 'ack'); P.send({ type: 'practice', cmd: 'pause' });
    check((await ack).speed === 'pause', 'practice pause');
    const n1 = P.ticks.length;
    await sleep(1600);
    check(P.ticks.length === n1, 'a paused practice street sends no ticks');
    ack = P.next((m) => m.type === 'ack', 3000, 'ack'); P.send({ type: 'practice', cmd: 'step' });
    const stepAck = await ack;
    await sleep(100);
    check(stepAck.ok && P.ticks.length === n1 + 1 && P.ticks.at(-1).view.left === P.ticks[n1 - 1].view.left - 5, 'step runs five ticks in one frame', `left ${P.ticks[n1 - 1].view.left} -> ${P.ticks.at(-1).view.left}`);

    // A message over 4 KB closes the socket with 1009, unread.
    const Big = client('Big');
    await Big.open();
    Big.send({ type: 'join', player: 'p_smoke_big', name: 'Big', practice: true, dinners: 0 });
    await Big.wait((m) => m.type === 'hello', 5000, 'hello');
    Big.ws.send(JSON.stringify({ type: 'ping', pad: 'x'.repeat(5000) }));
    for (let i = 0; i < 20 && Big.closeCode === null; i++) await sleep(100);
    check(Big.closeCode === 1009, 'a message over 4 KB closes the socket with 1009', String(Big.closeCode));
    const small = P.next((m) => m.type === 'pong', 3000, 'pong'); P.send({ type: 'ping' });
    check(!!(await small), 'a normal socket still answers after that');

    // Shutdown: every socket closes with 1012.
    for (const hook of life.shutdown) await hook({ drained: Promise.resolve() });
    await sleep(300);
    check(P.closeCode === 1012, 'shutdown closes sockets with 1012', String(P.closeCode));
    await Promise.allSettled(waits);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    console.error = realError;
  }
  check(errors.length === 0, 'no errors logged by the Netlify entry', errors.slice(0, 3).join(' / '));
}

// ---------------------------------------------------------------------------------------------
// Part 0: the ledger

class MissingBlobsEnvironmentError extends Error {
  constructor() { super('The environment has not been configured to use Netlify Blobs. To use it manually, supply the following properties when creating a store: siteID, token'); this.name = 'MissingBlobsEnvironmentError'; }
}
class BlobsConsistencyError extends Error {
  constructor() { super("Netlify Blobs has failed to perform a read using strong consistency because the environment has not been configured with a 'uncachedEdgeURL' property"); this.name = 'BlobsConsistencyError'; }
}
// A Blobs module whose getStore throws MissingBlobsEnvironmentError for the first envFails calls,
// and whose first strong read throws BlobsConsistencyError.
function blobsShim(envFails) {
  const docs = new Map();
  let calls = 0;
  let etagN = 0;
  let strongThrown = false;
  const reads = [];
  const mod = {
    getStore(opts) {
      calls += 1;
      if (calls <= envFails) throw new MissingBlobsEnvironmentError();
      const storeConsistency = opts?.consistency || 'eventual';
      return {
        async getWithMetadata(key, o = {}) {
          const c = o.consistency || storeConsistency;
          if (c === 'strong' && !strongThrown) { strongThrown = true; throw new BlobsConsistencyError(); }
          reads.push(c);
          const d = docs.get(key);
          return d ? { data: JSON.parse(JSON.stringify(d.data)), etag: d.etag } : null;
        },
        async setJSON(key, val, o = {}) {
          const d = docs.get(key);
          if (o.onlyIfNew && d) return { modified: false };
          if (o.onlyIfMatch && (!d || d.etag !== o.onlyIfMatch)) return { modified: false };
          const etag = `e${++etagN}`;
          docs.set(key, { data: JSON.parse(JSON.stringify(val)), etag });
          return { modified: true, etag };
        },
      };
    },
  };
  return { mod, docs, reads, get calls() { return calls; } };
}

async function part0() {
  console.log('\n== Part 0: the ledger ==');
  const { createLedger } = await import(pathToFileURL(path.join(ROOT, 'netlify', 'server', 'ledger.mjs')).href);
  const { createStreets } = await import(pathToFileURL(path.join(ROOT, 'netlify', 'server', 'streets.mjs')).href);
  const quiet = () => {};
  const rows = (ada) => [
    { no: 1, name: 'Gogo Moyo', human: false, rank: ada.rank === 1 ? 2 : 1, score: 90 },
    { no: 3, name: 'The Nguyens', human: false, rank: 3, score: 70 },
    { no: 7, name: 'Ada', human: true, ...ada },
  ];
  const dinner = (ada) => ({ dinner: 1, street: 'Holly Lane', houses: rows(ada), trips: [{ no: 3, name: 'The Nguyens', t: 40 }] });

  // The best host counts only a human in first place with points.
  const L = createLedger({ blobs: false, log: quiet });
  await L.load();
  await L.recordDinner(dinner({ rank: 4, score: 60 }));
  check(L.day().best === null && L.day().dinners === 1, 'a human in 4th leaves the best host empty', JSON.stringify(L.day().best));
  await L.recordDinner(dinner({ rank: 1, score: 0 }));
  check(L.day().best === null, 'a human first with 0 points is no best host');
  await L.recordDinner(dinner({ rank: 1, score: 75 }));
  const best = L.day().best;
  check(best && best.name === 'Ada' && best.score === 75 && best.street === 'Holly Lane', 'a human in 1st is the best host, with the street', JSON.stringify(best));
  const st0 = createStreets({ ledger: L, log: quiet }).stats();
  check(st0.day.best?.street === 'Holly Lane' && st0.store === 'memory', 'stats day.best carries the street', JSON.stringify(st0.day.best));

  // Each Blobs error once: the ledger waits, then lands on Blobs with eventual reads.
  const shimA = blobsShim(1);
  const LA = createLedger({ loadBlobs: async () => shimA.mod, log: quiet });
  await LA.load();
  check(LA.mode === 'pending', 'a missing Blobs environment on start leaves the ledger pending', LA.mode);
  check(createStreets({ ledger: LA, log: quiet }).stats().store === 'pending', '/api/stats reports store pending');
  await LA.recordDinner(dinner({ rank: 1, score: 50 }));
  const docA = [...shimA.docs.values()][0]?.data;
  check(LA.mode === 'blobs' && LA.consistency === 'eventual', 'after one MissingBlobsEnvironmentError and one BlobsConsistencyError the store is blobs', `${LA.mode}, ${LA.consistency}`);
  check(docA && docA.dinners === 1 && docA.wakes === 1 && docA.best?.name === 'Ada', 'the dinner and the wake reach the store', JSON.stringify(docA && { dinners: docA.dinners, wakes: docA.wakes, best: docA.best }));
  await LA.recordDinner(dinner({ rank: 2, score: 40 }));
  check(shimA.reads.every((c) => c === 'eventual') && [...shimA.docs.values()][0].data.dinners === 2, 'reads stay eventual for the rest of the run', shimA.reads.join(','));
  check(createStreets({ ledger: LA, log: quiet }).stats().store === 'blobs', '/api/stats reports store blobs');

  // Missing on start and on the first request-time try: still Blobs on the second.
  const shimB = blobsShim(2);
  const LB = createLedger({ loadBlobs: async () => shimB.mod, log: quiet });
  await LB.load();
  await LB.recordDinner(dinner({ rank: 3, score: 20 }));
  const afterOne = LB.mode;
  await LB.recordDinner(dinner({ rank: 3, score: 20 }));
  check(afterOne === 'pending' && LB.mode === 'blobs' && [...shimB.docs.values()][0]?.data.dinners === 2, 'a request-time miss keeps the delta and writes it on the next try', `${afterOne} then ${LB.mode}`);

  // Never there: memory only after three request-time tries, nothing lost.
  const shimC = blobsShim(Infinity);
  const LC = createLedger({ loadBlobs: async () => shimC.mod, log: quiet });
  await LC.load();
  const modes = [];
  for (let i = 0; i < 3; i++) { await LC.recordDinner(dinner({ rank: 2, score: 10 })); modes.push(LC.mode); }
  check(modes.join(',') === 'pending,pending,memory' && LC.day().dinners === 3, 'memory only after three request-time misses', `${modes.join(',')}, dinners ${LC.day().dinners}`);
}

// ---------------------------------------------------------------------------------------------
// Parts 3 and 4 run their own dev server, with an IPC channel so the smoke can swap it (1012).

async function startServer(label) {
  const child = spawn(process.execPath, [path.join(ROOT, 'dev', 'serve.mjs')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), TRIP_SWITCH_DEV_SPEED: '1' },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const srv = { child, stdout: '', stderr: '' };
  child.stdout.on('data', (d) => { srv.stdout += d; });
  child.stderr.on('data', (d) => { srv.stderr += d; });
  let up = false;
  for (let i = 0; i < 80 && !up; i++) {
    try { up = (await getJson(`${BASE}/api/stats`)).status === 200; } catch { await sleep(150); }
  }
  const who = up ? (await getJson(`${BASE}/api/stats`)).body.region : null;
  if (!up || who !== 'local') { child.kill(); throw new Error(`${label}: the dev server did not start (${who})`); }
  const exited = new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)));
  srv.stop = async () => {
    if (child.exitCode === null) { try { child.send('stop'); } catch { child.kill(); } }
    await Promise.race([exited, sleep(5000)]);
    if (child.exitCode === null) { child.kill(); await exited; }
  };
  srv.errLines = () => srv.stderr.split(/\r?\n/).filter((l) => l.trim() && !/ExperimentalWarning|--trace-warnings/.test(l));
  return srv;
}

async function joinAs(label, body, clients) {
  const c = client(label);
  clients.push(c);
  await c.open();
  c.send({ type: 'join', dinners: 0, ...body });
  const h = await c.wait((m) => m.type === 'hello', 5000, 'hello');
  return { c, h };
}

// Part 3: a 40 s drop mid-evening keeps the house.
async function part3() {
  console.log(`\n== Part 3: a 40 s drop mid-evening, dev/serve.mjs on ${PORT} ==`);
  const srv = await startServer('grace');
  const clients = [];
  try {
    const table = Object.keys(E.PRESETS)[0];
    const { c: G, h: hG } = await joinAs('G', { player: 'p_grace_g', name: 'Gil', table }, clients);
    const code = hG.street.code;
    const no = hG.you;
    const { c: W, h: hW } = await joinAs('W', { player: 'p_grace_w', name: 'Wen', street: code, table }, clients);
    check(hW.street.code === code && hW.you && hW.you !== no && hG.view.phase === 'evening', 'two kitchens on one street for the drop test', `No. ${no} and No. ${hW.you}`);
    await G.wait((m) => m.type === 'tick' && m.view.phase === 'evening', 10_000, 'evening');

    // Gil puts the main on, so there is progress to keep.
    const v0 = G.ticks.at(-1).view;
    const main = v0.me.tiles.find((x) => x.slot === 'main');
    const r = await G.act({ verb: 'toggle', card: main.card, guard: false });
    check(r.ok, 'Gil switches the main on', `${main.card}: ${r.reason || 'ok'}`);
    const before = await G.wait((m) => m.type === 'tick' && m.view.phase === 'evening' && m.view.t >= 8, 20_000, 't 8');
    const mainBefore = before.view.me.tiles.find((x) => x.card === main.card);

    // Wen watches No. Gil's house while Gil is away.
    let lost = false;
    let seen = 0;
    W.onTick = (m) => {
      if (m.view.phase !== 'evening') return;
      seen += 1;
      if (!m.view.houses.find((h) => h.no === no)?.human) lost = true;
    };
    G.ws.terminate();
    const droppedAt = Date.now();

    // Meanwhile a cook whose grace ran out comes back by code and lastNo: that house, while a bot holds it.
    await sleep(6000);
    const vNow = W.ticks.at(-1).view;
    const bots = vNow.houses.filter((h) => !h.human).sort((a, b) => b.guests - a.guests || b.no - a.no);
    const want = bots[0].no;
    const { c: X, h: hX } = await joinAs('X', { player: 'p_grace_x', name: 'Xan', street: code, lastNo: want }, clients);
    check(hX.street.code === code && hX.you === want, 'a rejoin by code takes its lastNo house mid-evening while a bot holds it', `asked No. ${want}, got No. ${hX.you}, left ${hX.view.left}`);
    X.send({ type: 'leave' });

    await sleep(Math.max(0, 40_000 - (Date.now() - droppedAt)));
    const { c: G2, h: hG2 } = await joinAs('G2', { player: 'p_grace_g', name: 'Gil', street: code, lastNo: no }, clients);
    const away = ((Date.now() - droppedAt) / 1000).toFixed(1);
    W.onTick = null;
    check(!lost && seen >= 30, 'the house stays human through the drop', `${seen} evening ticks watched, away ${away} s`);
    check(hG2.street.code === code && hG2.you === no && hG2.view.phase === 'evening' && hG2.resumed === true, 'after 40 s away the same code, the same house, resumed', `No. ${hG2.you} on ${hG2.street.code}, t ${hG2.view.t}`);
    const mainAfter = hG2.view.me?.tiles.find((x) => x.card === main.card);
    check(mainAfter && mainAfter.state !== 'raw' && (mainAfter.p >= mainBefore.p || mainAfter.state !== 'cooking') && JSON.stringify(hG2.view.me.menu) === JSON.stringify(before.view.me.menu),
      'progress is kept: the menu and the main', `${main.card} ${mainBefore.state} p ${mainBefore.p} -> ${mainAfter?.state} p ${mainAfter?.p}`);
  } finally {
    for (const c of clients) { try { c.ws.terminate(); } catch { /* gone */ } }
    await srv.stop();
  }
  check(srv.errLines().length === 0, 'no server errors on stderr in the drop test', srv.errLines().slice(0, 3).join(' / '));
}

// Part 4: the instance swap.
async function part4() {
  console.log(`\n== Part 4: an instance swap (1012) on ${PORT} ==`);
  const clients = [];
  const errs = [];
  let srv = await startServer('swap');
  let A; let B; let hA; let hB;
  try {
    const table = Object.keys(E.PRESETS)[0];
    ({ c: A, h: hA } = await joinAs('SA', { player: 'p_swap_a', name: 'Ama', table }, clients));
    ({ c: B, h: hB } = await joinAs('SB', { player: 'p_swap_b', name: 'Bo', street: hA.street.code, table }, clients));
  } catch (e) { await srv.stop(); throw e; }
  const { code, name } = hA.street;
  check(name === 'Jacaranda Close' && hB.street.code === code, 'the first street is Jacaranda Close', `${name} (${code})`);
  const players = { A: { player: 'p_swap_a', name: 'Ama', lastNo: hA.you, sock: A }, B: { player: 'p_swap_b', name: 'Bo', lastNo: hB.you, sock: B } };
  for (const order of [['A', 'B'], ['B', 'A']]) {
    await srv.stop();
    errs.push(...srv.errLines());
    await sleep(200);
    const codes = order.map((k) => players[k].sock.closeCode);
    check(codes.every((x) => x === 1012), 'the swap closes both sockets with 1012', codes.join(','));
    srv = await startServer(`swap ${order.join('')}`);
    try {
      const got = {};
      for (const k of order) {
        const p = players[k];
        const { c, h } = await joinAs(`S${k}`, { player: p.player, name: p.name, street: code, lastNo: p.lastNo }, clients);
        got[k] = h;
        p.sock = c;
      }
      const ok = ['A', 'B'].every((k) => got[k].street.code === code && got[k].street.name === name && got[k].you === players[k].lastNo && got[k].view.phase === 'evening');
      check(ok, `after the swap, ${order.join(' then ')}: one street, the same name, the same houses`,
        ['A', 'B'].map((k) => `${k} ${got[k].street.name} (${got[k].street.code}) No. ${got[k].you}`).join(', '));
    } catch (e) { await srv.stop(); throw e; }
  }
  for (const c of clients) { try { c.ws.terminate(); } catch { /* gone */ } }
  await srv.stop();
  errs.push(...srv.errLines());
  check(errs.length === 0, 'no server errors on stderr in the swap test', errs.slice(0, 3).join(' / '));
}

// ---------------------------------------------------------------------------------------------
// Part 5: deploy readiness, from the files alone

async function part5() {
  console.log('\n== Part 5: deploy readiness ==');
  const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

  // netlify.toml: the CDN publishes public/ and nothing else. Node 24 for the build and the server.
  const toml = read('netlify.toml');
  const publish = toml.match(/^\s*publish\s*=\s*"([^"]*)"/m)?.[1];
  check(publish === 'public', 'netlify.toml publishes public/ only', `publish = "${publish}"`);
  check(/NODE_VERSION\s*=\s*"24"/.test(toml), 'netlify.toml builds on Node 24');
  check(!/^\s*\[\[redirects\]\]/m.test(toml) && !/^\s*\[\[edge_functions\]\]/m.test(toml), 'no redirect or edge function claims a path');

  // public/ ships the page only: no tests, benches, notes or source maps.
  const walk = (dir) => readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [path.relative(path.join(ROOT, 'public'), p).replaceAll('\\', '/')];
  });
  const shipped = walk(path.join(ROOT, 'public'));
  const stray = shipped.filter((f) => /test|spec|bench|fixture|probe|smoke|\.md$|\.map$|\.mjs$|^\./i.test(f) || !/\.(html|js|css|svg|png|ico|webmanifest|woff2?)$/i.test(f));
  check(shipped.includes('index.html') && stray.length === 0, 'public/ holds the page and nothing else', stray.length ? `stray: ${stray.join(', ')}` : shipped.join(', '));
  check(!shipped.some((f) => f.startsWith('dev/')) && existsSync(path.join(ROOT, 'dev', 'scene-test.html')), 'the scene bench stays in dev/, outside the publish folder');

  // One server entry: Netlify fails the build on two index files in netlify/server/.
  const serverDir = path.join(ROOT, 'netlify', 'server');
  const entries = readdirSync(serverDir).filter((n) => /^index\.(ts|mts|js|mjs)$/.test(n));
  check(entries.length === 1 && entries[0] === 'index.mjs', 'netlify/server holds exactly one entry', entries.join(', '));

  // Server imports: relative files, node: builtins, @netlify/server and @netlify/blobs. Never ws
  // (a dev dependency) and nothing Windows-only or path-bound.
  const allowed = (spec) => spec.startsWith('./') || spec.startsWith('node:') || spec === '@netlify/server' || spec === '@netlify/blobs';
  const bad = [];
  for (const n of readdirSync(serverDir).filter((x) => /\.(mjs|js|mts|ts)$/.test(x))) {
    const src = readFileSync(path.join(serverDir, n), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of code.matchAll(/(?:\bimport\s*(?:[\w*{}\s,]+from\s*)?|\bimport\s*\(\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)) {
      if (!allowed(m[1])) bad.push(`${n}: ${m[1]}`);
      if (m[1].startsWith('./') && !existsSync(path.join(serverDir, m[1]))) bad.push(`${n}: missing ${m[1]}`);
    }
    for (const word of ['win32', 'import.meta.dirname', '__dirname', 'process.cwd', 'readFileSync', 'process.platform']) {
      if (code.includes(word)) bad.push(`${n}: ${word}`);
    }
  }
  check(bad.length === 0, 'server files import only what the runtime bundles', bad.join('; '));

  // Config keys Netlify Server accepts. The build fails on any other key.
  const mod = await import(pathToFileURL(path.join(serverDir, 'index.mjs')).href);
  const cfg = mod.config || {};
  const keys = Object.keys(cfg);
  const okKeys = keys.every((k) => ['path', 'excludedPath', 'region', 'size', 'scale', 'includedFiles'].includes(k));
  const scale = cfg.scale || {};
  const okScale = Object.keys(scale).every((k) => k === 'min' || k === 'max') && (scale.min ?? 0) === 0 && scale.max === 1;
  const paths = [].concat(cfg.path || []);
  check(okKeys && okScale && paths.every((p) => typeof p === 'string' && p.startsWith('/')),
    'config uses only keys Netlify Server accepts; scale min 0, max 1', JSON.stringify(cfg));

  // Runtime deps where a production install finds them. Node 24.
  const pkg = JSON.parse(read('package.json'));
  check(!!pkg.dependencies?.['@netlify/server'] && !!pkg.dependencies?.['@netlify/blobs'] && !pkg.dependencies?.ws,
    'runtime deps in "dependencies", ws only in dev', JSON.stringify(pkg.dependencies));
  check(/24/.test(pkg.engines?.node || '') && read('.nvmrc').trim() === '24', 'package.json and .nvmrc ask for Node 24');

  // A Blobs edge that never answers must not hold the instance start. In a child process, so the
  // entry loads fresh with that environment.
  const probe = `
    import http from 'node:http';
    const hang = http.createServer(() => {});
    await new Promise((r) => hang.listen(0, '127.0.0.1', r));
    const url = 'http://127.0.0.1:' + hang.address().port;
    process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, token: 't', siteID: 's' })).toString('base64');
    const mod = await import(${JSON.stringify(pathToFileURL(path.join(serverDir, 'index.mjs')).href)});
    const life = globalThis[Symbol.for('@netlify/server/lifecycle')];
    const t0 = Date.now();
    for (const h of life.start) await h();
    const ms = Date.now() - t0;
    const st = await (await mod.default(new Request('http://x/api/stats'), { server: { region: 'cmh' } })).json();
    console.log(JSON.stringify({ ms, coldStartMs: st.coldStartMs }));
    process.exit(0);`;
  const out = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', probe], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    child.stdout.on('data', (d) => { text += d; });
    const kill = setTimeout(() => child.kill(), 15_000);
    child.on('exit', () => { clearTimeout(kill); resolve(text); });
  });
  let started = null;
  try { started = JSON.parse(out.trim().split('\n').pop()); } catch { /* no line */ }
  check(!!started && started.ms < 6000 && typeof started.coldStartMs === 'number',
    'a Blobs read that never answers holds the start 4 s at most', started ? `start ${started.ms} ms` : 'no answer in 15 s');

  // The owner's deploy notes never reach git or the CDN.
  const ignore = read('.gitignore').split(/\r?\n/).map((x) => x.trim());
  check(ignore.includes('DEPLOY.md') && !shipped.includes('DEPLOY.md'), 'DEPLOY.md is gitignored and not published');

  // The vendored QR encoder: one ES module, MIT header, and a code a camera reads back.
  const qrSrc = read('public/vendor/qr.js');
  check(/MIT License/.test(qrSrc) && /Copyright \(c\) 2009 Kazuhiko Arase/.test(qrSrc) && /Permission is hereby granted/.test(qrSrc), 'public/vendor/qr.js carries its MIT licence header');
  const { qrSvg } = await import(pathToFileURL(path.join(ROOT, 'public', 'vendor', 'qr.js')).href);
  const jsQR = createRequire(path.join(ROOT, 'package.json'))('jsqr');
  const want = 'http://localhost:5285/?street=ABCD';
  const svg = qrSvg(want, 160);
  const read2 = decodeQr(svg, jsQR);
  check(/^<svg[^>]* width="160" height="160"/.test(svg) && read2 === want, 'qrSvg(text, px) renders a code jsQR reads back', `${read2}`);
  const pkg2 = JSON.parse(read('package.json'));
  check(!!pkg2.devDependencies?.['qrcode-generator'] && !!pkg2.devDependencies?.jsqr && !pkg2.dependencies?.jsqr, 'qrcode-generator and jsqr are dev dependencies only');

  // Copy: the server files, the socket client, the README and this test carry none of the banned
  // words and no long dashes. The words are built here so this file does not match itself.
  const banned = [['Har', 'are'], ['load sh', 'edding'], ['Zimbab', 'wean'], ['Ameri', 'can']].map((x) => x.join(''));
  const files = ['netlify/server/streets.mjs', 'netlify/server/index.mjs', 'netlify/server/ledger.mjs', 'public/net.js', 'dev/serve.mjs', 'README.md', 'tools/smoke.mjs', 'netlify.toml'];
  const hits = [];
  for (const f of files) {
    const text = read(f);
    for (const w of banned) if (text.toLowerCase().includes(w.toLowerCase())) hits.push(`${f}: ${w}`);
    if (/[\u2013\u2014]/.test(text)) hits.push(`${f}: a long dash`);
  }
  check(hits.length === 0, 'server files and README carry no banned words and no long dashes', hits.join('; '));
}

// Rasterise qrSvg's path (one "M x y h n v1 h-n z" run per row segment) and read it with jsQR.
function decodeQr(svg, jsQR) {
  const size = Number(svg.match(/viewBox="0 0 (\d+) /)?.[1]);
  if (!size) return null;
  const S = 6;
  const W = size * S;
  const px = new Uint8ClampedArray(W * W * 4).fill(255);
  for (const m of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const [x, y, run] = [+m[1], +m[2], +m[3]];
    for (let yy = y * S; yy < (y + 1) * S; yy++) {
      for (let xx = x * S; xx < (x + run) * S; xx++) {
        const i = (yy * W + xx) * 4;
        px[i] = 0; px[i + 1] = 0; px[i + 2] = 0;
      }
    }
  }
  return jsQR(px, W, W)?.data ?? null;
}

// ---------------------------------------------------------------------------------------------

try {
  await part0();
} catch (e) {
  check(false, 'part 0 ran to the end', e.message);
}
try {
  await part1();
} catch (e) {
  check(false, 'part 1 ran to the end', e.message);
}
try {
  await part2();
} catch (e) {
  check(false, 'part 2 ran to the end', e.message);
}
try {
  await part3();
} catch (e) {
  check(false, 'part 3 ran to the end', e.message);
}
try {
  await part4();
} catch (e) {
  check(false, 'part 4 ran to the end', e.message);
}
try {
  await part5();
} catch (e) {
  check(false, 'part 5 ran to the end', e.message);
}
console.log(`\n${passes.length} passed, ${fails.length} failed, ${pendings.length} pending, ${stamp()}`);
if (fails.length) console.log(`Failed: ${fails.join('; ')}`);
if (pendings.length) console.log(`Pending: ${pendings.join('; ')}`);
process.exit(fails.length ? 1 : 0);
