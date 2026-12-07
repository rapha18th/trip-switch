// Trip Switch on Netlify Server. One instance holds every street: the clock, the bots, the guests
// and the shared transformer. The client is static, served by the CDN from public/.
// Socket on /ws, JSON on /api/stats and /api/peek. Static files always win over the server, so
// there is no catch-all rewrite anywhere.

import { getWebSockets, onShutdown, onStart, upgradeWebSocket } from '@netlify/server';
import { createLedger } from './ledger.mjs';
import { createStreets } from './streets.mjs';

// The module load is the moment the street woke. coldStartMs runs from there to ready.
// performance.timeOrigin is the host process start, which on Netlify predates this deploy.
const MSG_MAX = 4096; // characters in one socket message
const bootAt = Date.now();
const ledger = createLedger();
const streets = createStreets({ ledger, bootAt });

// The instance takes no traffic until onStart ends, and one that starts too slowly never goes
// live. A slow Blobs read must not hold the street: after 4 s the read finishes in the background.
const LEDGER_WAIT_MS = 4000;

onStart(async () => {
  let timer;
  await Promise.race([
    streets.loadLedger(),
    new Promise((resolve) => { timer = setTimeout(resolve, LEDGER_WAIT_MS); }),
  ]);
  clearTimeout(timer);
  streets.start();
  streets.markReady(Date.now() - bootAt);
});

onShutdown(async () => {
  // Close first so every client reconnects to the new instance at once, then save the day.
  streets.shutdown(1012, 'Server restarting');
  for (const socket of getWebSockets()) {
    try { socket.close(1012, 'Server restarting'); } catch { /* already closed */ }
  }
  await ledger.sleep();
});

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

export default async function handler(request, context) {
  streets.useContext(context);
  const url = new URL(request.url);

  if (url.pathname === '/ws') {
    if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') {
      return new Response('This is the street socket. Open it with a WebSocket.', { status: 426 });
    }
    const { socket, response } = upgradeWebSocket(request, { idleTimeout: 30 });
    const conn = streets.connect(socket);
    socket.onmessage = (event) => {
      const data = typeof event.data === 'string' ? event.data : '';
      // No message in the protocol comes near 4 KB. A bigger one closes the socket unread.
      if (data.length > MSG_MAX) {
        try { socket.close(1009, 'Too big'); } catch { /* already closing */ }
        return;
      }
      conn.message(data);
    };
    socket.onclose = () => conn.close();
    socket.onerror = () => conn.close();
    return response;
  }

  if (url.pathname === '/api/stats') return json(streets.stats());
  // The live title: the busiest street (or the one ?street= names), polled every 2 s. No socket.
  if (url.pathname === '/api/peek') return json(streets.peek(url.searchParams.get('street')));

  if (url.pathname.startsWith('/api/')) return json({ error: 'Not found.' }, 404);
  return new Response('Not found.', { status: 404 });
}

// One instance, always. Every street, every invite link and the cross-street ticker live in this
// one process, so a link opened on another phone lands on the same street.
export const config = {
  path: ['/ws', '/api/*'],
  scale: { max: 1 },
};
