// The day's ledger. One JSON document per day (UTC+2) in the Blobs store 'trip-switch',
// key ledger/YYYY-MM-DD. Read with strong consistency on start, or eventual where strong reads
// are not offered. Written once per dinner with a human, and again on shutdown, guarded by the
// etag with one merge retry. Every Blobs call sits in try/catch. A Blobs environment missing on
// start leaves the ledger pending; it lives in memory only after three request-time misses, or
// in local dev.

const STORE = 'trip-switch';
const BLAME_KEEP = 40; // names kept in the hall of blame

// The day turns at midnight UTC+2, all year, with no daylight saving.
export const dayDate = (ms = Date.now()) => new Date(ms + 2 * 3600e3).toISOString().slice(0, 10);
export const ledgerKey = (date) => `ledger/${date}`;

const emptyDoc = (date) => ({
  v: 1, date, dinners: 0, trips: 0, blame: {}, best: null, firstWake: null, lastSleep: null, wakes: 0,
});
const emptyDelta = () => ({ dinners: 0, trips: 0, blame: {}, best: null, firstWake: null, lastSleep: null, wakes: 0 });
const hasDelta = (d) => d.dinners || d.trips || d.wakes || d.best || d.firstWake || d.lastSleep || Object.keys(d.blame).length;

const minIso = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
const maxIso = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
const better = (a, b) => (!a ? b : !b ? a : b.score > a.score ? b : a);

// Merge a delta into a document (or two deltas). Sums add, the best host is the higher score,
// first wake is the earliest, last sleep the latest.
function merge(doc, d) {
  const out = { ...doc, blame: { ...(doc.blame || {}) } };
  out.dinners = (doc.dinners || 0) + d.dinners;
  out.trips = (doc.trips || 0) + d.trips;
  out.wakes = (doc.wakes || 0) + d.wakes;
  for (const [name, n] of Object.entries(d.blame)) out.blame[name] = (out.blame[name] || 0) + n;
  const names = Object.keys(out.blame);
  if (names.length > BLAME_KEEP) {
    names.sort((a, b) => out.blame[b] - out.blame[a]);
    for (const name of names.slice(BLAME_KEEP)) delete out.blame[name];
  }
  out.best = better(doc.best || null, d.best);
  out.firstWake = minIso(doc.firstWake || null, d.firstWake);
  out.lastSleep = maxIso(doc.lastSleep || null, d.lastSleep);
  return out;
}

// A sane document from whatever the store held.
function clean(raw, date) {
  if (!raw || typeof raw !== 'object') return emptyDoc(date);
  const doc = emptyDoc(date);
  for (const f of ['dinners', 'trips', 'wakes']) doc[f] = Number.isFinite(raw[f]) ? raw[f] : 0;
  if (raw.blame && typeof raw.blame === 'object') {
    for (const [k, n] of Object.entries(raw.blame)) if (Number.isFinite(n)) doc.blame[String(k).slice(0, 24)] = n;
  }
  if (raw.best && Number.isFinite(raw.best.score)) doc.best = { name: String(raw.best.name || '').slice(0, 24), score: raw.best.score, street: String(raw.best.street || '').slice(0, 40) };
  if (typeof raw.firstWake === 'string') doc.firstWake = raw.firstWake;
  if (typeof raw.lastSleep === 'string') doc.lastSleep = raw.lastSleep;
  return doc;
}

export function createLedger({
  blobs = true,
  log = (...a) => console.log('[ledger]', ...a),
  now = Date.now,
  loadBlobs = () => import('@netlify/blobs'), // tests pass a shim
  envTries = 3, // request-time tries before a missing Blobs environment counts as permanent
} = {}) {
  let store = null;
  let mode = blobs ? 'pending' : 'memory'; // 'blobs' | 'pending' | 'memory'
  let consistency = 'strong'; // drops to 'eventual' for good after one BlobsConsistencyError
  let envFails = 0;
  const days = new Map(); // date -> { date, base, etag, pending, loaded }
  let chain = Promise.resolve(); // writes run one at a time

  const errText = (e) => `${e?.name || ''} ${e?.message || e || ''}`;
  // Strong reads need an uncached edge URL. Without one, eventual reads still work.
  const isConsistencyError = (e) => !!e && /BlobsConsistencyError|uncachedEdgeURL/.test(errText(e));
  // The Blobs environment is not there yet. On start that is normal: the runtime may hand it
  // over with the first request. It turns permanent only after a few request-time tries.
  const isEnvError = (e) => !!e && !isConsistencyError(e) && /MissingBlobsEnvironment|configured to use Netlify Blobs/i.test(errText(e));

  async function getStoreSafe(atRequest = true) {
    if (mode === 'memory') return null;
    if (store) return store;
    let mod;
    try { mod = await loadBlobs(); } catch (e) { toMemory(e); return null; }
    try {
      store = mod.getStore({ name: STORE, consistency });
      mode = 'blobs';
      envFails = 0;
      return store;
    } catch (e) {
      envMissing(e, atRequest);
      return null;
    }
  }
  function envMissing(e, atRequest) {
    store = null;
    if (atRequest) envFails += 1;
    if (atRequest && envFails >= envTries) { toMemory(e); return; }
    mode = 'pending';
    log(`Blobs not ready ${atRequest ? `(try ${envFails} of ${envTries})` : 'on start'}. The ledger waits. ${e?.name || ''}`.trim());
  }
  function toMemory(e) {
    if (mode !== 'memory') log(`Blobs unavailable, keeping the ledger in memory. ${e?.name || ''}`.trim());
    mode = 'memory';
    store = null;
  }
  // Run a read. On a BlobsConsistencyError, switch to eventual for the rest of the run and retry once.
  async function withConsistency(st, fn) {
    try {
      return await fn(st, consistency);
    } catch (e) {
      if (!isConsistencyError(e) || consistency === 'eventual') throw e;
      consistency = 'eventual';
      store = null;
      log('Strong reads are not available here. Reading with eventual consistency from now on.');
      const st2 = await getStoreSafe();
      if (!st2) throw e;
      return fn(st2, consistency);
    }
  }

  function dayFor(date) {
    let d = days.get(date);
    if (!d) {
      d = { date, base: emptyDoc(date), etag: null, pending: emptyDelta(), loaded: false };
      days.set(date, d);
      // Keep today and yesterday only.
      const keys = [...days.keys()].sort();
      while (keys.length > 2) days.delete(keys.shift());
    }
    return d;
  }

  async function read(day, atRequest = true) {
    const st = await getStoreSafe(atRequest);
    if (!st) { if (mode === 'memory') day.loaded = true; return; }
    try {
      const r = await withConsistency(st, (x, c) => x.getWithMetadata(ledgerKey(day.date), { type: 'json', consistency: c }));
      day.base = clean(r?.data, day.date);
      day.etag = r?.etag ?? null;
      day.loaded = true;
    } catch (e) {
      if (isEnvError(e)) { envMissing(e, atRequest); if (mode === 'memory') day.loaded = true; } else log(`Read failed: ${e?.message || e}`);
    }
  }

  // Called by flush after one getStore try. Memory mode folds the delta into the base; a pending
  // store keeps it for the next try.
  async function flushDay(day) {
    if (!hasDelta(day.pending)) return true;
    const delta = day.pending;
    day.pending = emptyDelta();
    const st = mode === 'memory' ? null : store;
    if (!st) {
      if (mode === 'memory') { day.base = merge(day.base, delta); return true; }
      day.pending = mergeDelta(delta, day.pending);
      return false;
    }
    try {
      if (!day.loaded) await read(day);
      for (let attempt = 0; attempt < 2; attempt++) {
        const target = store || st;
        const next = merge(day.base, delta);
        const opts = day.etag ? { onlyIfMatch: day.etag } : { onlyIfNew: true };
        const res = await target.setJSON(ledgerKey(day.date), next, opts);
        if (res?.modified) { day.base = next; day.etag = res.etag ?? null; return true; }
        // Another instance wrote first. Read theirs, merge ours on top, try once more.
        await read(day);
      }
      log(`Write for ${day.date} lost twice. Kept for the next write.`);
    } catch (e) {
      if (isEnvError(e)) {
        envMissing(e, true);
        if (mode === 'memory') { day.base = merge(day.base, delta); return true; }
      } else log(`Write failed: ${e?.message || e}`);
    }
    day.pending = mergeDelta(delta, day.pending);
    return false;
  }
  const mergeDelta = (a, b) => {
    const m = merge({ ...a, blame: a.blame }, b);
    return { dinners: m.dinners, trips: m.trips, blame: m.blame, best: m.best, firstWake: m.firstWake, lastSleep: m.lastSleep, wakes: m.wakes };
  };

  function flush() {
    const run = async () => {
      const all = [...days.values()];
      if (!all.some((d) => hasDelta(d.pending))) return true;
      await getStoreSafe(true); // one request-time try per flush
      let ok = true;
      for (const day of all) ok = (await flushDay(day)) && ok;
      return ok;
    };
    chain = chain.then(run, run);
    return chain.catch(() => false);
  }

  const today = () => dayFor(dayDate(now()));

  return {
    // 'blobs' (a live store), 'pending' (waiting for the Blobs environment) or 'memory'.
    get mode() { return mode; },
    get consistency() { return consistency; },

    // onStart: a strong read of today, and the wake on the pending delta.
    async load() {
      const day = today();
      try { await read(day, false); } catch (e) { log(`Load failed: ${e?.message || e}`); }
      day.pending.wakes += 1;
      day.pending.firstWake = minIso(day.pending.firstWake, new Date(now()).toISOString());
      return this.day();
    },

    // Once per dinner with a human. Returns the write promise (for waitUntil). Never rejects.
    recordDinner(result) {
      if (!result) return Promise.resolve(false);
      const day = today();
      const p = day.pending;
      p.dinners += 1;
      const trips = Array.isArray(result.trips) ? result.trips : [];
      p.trips += trips.length;
      for (const t of trips) {
        const name = String(t.name || '').slice(0, 24);
        if (name) p.blame[name] = (p.blame[name] || 0) + 1;
      }
      // Best host of the day: a human who ranked first, with points on the board.
      for (const h of result.houses || []) {
        if (!h.human || h.rank !== 1 || !(h.score > 0)) continue;
        const cand = { name: String(h.name).slice(0, 24), score: h.score, street: String(result.street || '').slice(0, 40) };
        p.best = better(p.best, cand);
      }
      return flush();
    },

    // onShutdown: the last sleep, and a final write.
    sleep() {
      today().pending.lastSleep = new Date(now()).toISOString();
      return flush();
    },

    flush,

    // Today for the stats line: dinners, trips, best host, the top of the hall of blame.
    day() {
      const d = today();
      const doc = merge(d.base, d.pending);
      const blame = Object.entries(doc.blame).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, trips]) => ({ name, trips }));
      return {
        date: d.date, dinners: doc.dinners, trips: doc.trips,
        best: doc.best ? { name: doc.best.name, score: doc.best.score, street: doc.best.street || '' } : null,
        blame, firstWake: doc.firstWake,
      };
    },
  };
}
