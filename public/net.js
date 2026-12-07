// Trip Switch v3: the socket. One WebSocket to /ws on the same origin.
// Join with a player id kept in localStorage. A click on a dinner button calls
// join({ table }): `table` rides on the next join message only, so a reconnect never restarts a
// dinner. Reconnect at once on 1012 (the transformer was swapped), otherwise after 1 s with
// backoff to 5 s. Every rejoin asks for the same street and house ({ street, lastNo }). A hidden
// tab sleeps after 20 s, but only on the title or results (canSleep). During the evening the
// socket stays open; the server pings it.
// peek() reads /api/peek for the live title: no socket, no seat.

const HIDDEN_CLOSE_MS = 20000;
const BACKOFF = [1000, 2000, 3500, 5000];

export const store = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(`ts.${key}`);
      return raw === null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`ts.${key}`, JSON.stringify(value)); } catch { /* private mode */ }
  },
};

// No 'Tendai': Mai Tendai is a neighbour on every street.
const HOST_NAMES = ['Rudo', 'Farai', 'Kuda', 'Sam', 'Jo', 'Alex', 'Robin', 'Casey', 'Priya', 'Mateo', 'Lin'];

function randomId() {
  const a = new Uint8Array(6);
  try { crypto.getRandomValues(a); } catch { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); }
  return `p_${Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function identity() {
  let player = store.get('player');
  if (typeof player !== 'string' || !/^p_[0-9a-z]{4,32}$/.test(player)) {
    player = randomId();
    store.set('player', player);
  }
  let name = store.get('name');
  if (typeof name !== 'string' || !name.trim() || !HOST_NAMES.includes(name)) {
    name = HOST_NAMES[Math.floor(Math.random() * HOST_NAMES.length)];
    store.set('name', name);
  }
  return { player, name };
}

// The live title street: { street, code, clock, t, phase, dark, load, cap,
// houses: [{ no, name, kw, human }], kitchens, streets, awake, presets }. null on any failure.
// With an invite in the address, the invited street.
export async function peek(street = urlParams().street) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), 1500) : 0;
  try {
    const q = street ? `?street=${encodeURIComponent(street)}` : '';
    const r = await fetch(`/api/peek${q}`, { headers: { accept: 'application/json' }, cache: 'no-store', signal: ctl?.signal });
    return r.ok ? await r.json() : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

export function urlParams() {
  const q = new URLSearchParams(location.search);
  const street = (q.get('street') || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 16) || null;
  return { street, practice: q.has('practice') };
}

// createNet({ onMessage(msg), onStatus(status, info), canSleep() }) -> { join(extra), send(msg), joined, status }
// status: 'connecting' | 'open' | 'closed' | 'sleeping'
export function createNet({ onMessage, onStatus, canSleep = () => true }) {
  const params = urlParams();
  const me = identity();
  let ws = null;
  let status = 'closed';
  let joined = false;
  let joinExtra = {};
  let attempt = 0;
  let retryTimer = 0;
  let hiddenTimer = 0;
  let sleeping = false;
  let lastCode = 0;
  let requested = null; // the street code the last join asked for
  let joins = 0;
  let table = null; // the dinner the last click chose; sent until a hello answers it

  const url = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

  function setStatus(s, info) {
    status = s;
    try { onStatus?.(s, info); } catch (e) { console.error(e); }
  }

  function joinMessage() {
    const msg = {
      type: 'join', player: me.player, name: me.name,
      dinners: Number(store.get('dinners', 0)) || 0,
    };
    const lastMenu = store.get('lastMenu');
    if (Array.isArray(lastMenu) && lastMenu.length === 4) msg.lastMenu = lastMenu;
    const street = joinExtra.street ?? params.street;
    if (street) msg.street = street;
    if (street && Number.isInteger(joinExtra.lastNo)) msg.lastNo = joinExtra.lastNo;
    if (params.practice) msg.practice = true;
    if (table) msg.table = table;
    requested = street || null;
    joins += 1;
    return msg;
  }

  function connect() {
    clearTimeout(retryTimer);
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    setStatus('connecting');
    let sock;
    try { sock = new WebSocket(url()); } catch (e) { scheduleRetry(); return; }
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      attempt = 0;
      setStatus('open', { code: lastCode });
      if (joined) sock.send(JSON.stringify(joinMessage()));
    };
    sock.onmessage = (e) => {
      if (ws !== sock) return;
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg && msg.type === 'hello') { remember(msg); table = null; }
      try { onMessage?.(msg); } catch (err) { console.error(err); }
    };
    sock.onclose = (e) => {
      if (ws !== sock) return;
      ws = null;
      lastCode = e.code;
      if (sleeping) { setStatus('sleeping'); return; }
      setStatus('closed', { code: e.code });
      if (e.code === 1012) { attempt = 0; connect(); return; }
      scheduleRetry();
    };
    sock.onerror = () => { /* onclose follows */ };
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    const wait = BACKOFF[Math.min(attempt, BACKOFF.length - 1)];
    attempt += 1;
    retryTimer = setTimeout(connect, wait);
  }

  function send(msg) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try { ws.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  // After every hello: the next reconnect asks for this street and this house.
  function remember(h) {
    const code = h.street?.code;
    if (typeof code === 'string' && code) joinExtra.street = code;
    if (Number.isInteger(h.you)) joinExtra.lastNo = h.you;
  }
  // Only when the player deliberately goes somewhere else.
  function forgetStreet() { delete joinExtra.street; delete joinExtra.lastNo; }

  // extra: { table } on a click (a preset id, or four card ids after a first dinner), and
  // { street, lastNo } where the client wants a particular street.
  function join(extra = {}) {
    joined = true;
    const { table: pick, ...rest } = extra;
    if (pick) table = pick;
    joinExtra = { ...joinExtra, ...rest };
    if (!send(joinMessage())) connect();
  }

  function sleepIfAllowed() {
    if (!document.hidden) return;
    let ok = true;
    try { ok = canSleep(); } catch { ok = true; }
    if (!ok) { hiddenTimer = setTimeout(sleepIfAllowed, 5000); return; } // menu or evening: stay
    sleeping = true;
    clearTimeout(retryTimer);
    if (ws) { try { ws.close(1000, 'hidden'); } catch { /* closed */ } }
    else setStatus('sleeping');
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(hiddenTimer);
      hiddenTimer = setTimeout(sleepIfAllowed, HIDDEN_CLOSE_MS);
    } else {
      clearTimeout(hiddenTimer);
      if (sleeping) { sleeping = false; attempt = 0; connect(); }
    }
  });

  // A page put in the back/forward cache may come back: leave only when it is going for good.
  window.addEventListener('pagehide', (e) => {
    if (joined && !e.persisted) send({ type: 'leave' });
  });
  // Back from the cache: the old socket may be dead. Open a fresh one; the join asks for the same house.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    sleeping = false;
    attempt = 0;
    clearTimeout(retryTimer);
    const old = ws;
    ws = null;
    if (old) { try { old.close(1000, 'restore'); } catch { /* closed */ } }
    connect();
  });

  window.addEventListener('online', () => { if (!ws && !sleeping) { attempt = 0; connect(); } });

  connect();

  return {
    join, send, connect, params, me, forgetStreet,
    get joined() { return joined; },
    get status() { return status; },
    get requested() { return requested; },
    get joins() { return joins; },
  };
}
