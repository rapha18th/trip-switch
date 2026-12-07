// Local dev server: the owner's preview. Serves public/ statically, /api/stats, /api/peek, and
// the street socket on /ws through the same street manager the Netlify Server uses.
//   npm run dev            -> http://localhost:5180
//   PORT=5199 npm run dev  -> another port
// TRIP_SWITCH_DEV_SPEED=1 lets the practice speed commands work on every street (tests only).
// The ledger stays in memory here unless TRIP_SWITCH_BLOBS=1.
// /scene-test.html is the scene bench. It lives in dev/ and is served here only, never deployed.

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { createLedger } from '../netlify/server/ledger.mjs';
import { createStreets } from '../netlify/server/streets.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', 'public');
const BENCH = path.resolve(import.meta.dirname, 'scene-test.html');
const MSG_MAX = 4096; // the same limit the Netlify entry closes on
const PORT = Number(process.env.PORT) || 5180;
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const bootAt = Math.round(performance.timeOrigin);
const ledger = createLedger({ blobs: process.env.TRIP_SWITCH_BLOBS === '1' });
const streets = createStreets({
  ledger,
  bootAt,
  region: process.env.TRIP_SWITCH_REGION || 'local',
  devSpeed: process.env.TRIP_SWITCH_DEV_SPEED === '1',
});

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(data);
}

async function fileAt(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.includes('\0')) return null;
  let file = path.resolve(ROOT, `.${path.posix.normalize(`/${rel}`)}`);
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) return null;
  try {
    const st = await stat(file);
    if (st.isDirectory()) {
      file = path.join(file, 'index.html');
      await stat(file);
    }
    return file;
  } catch {
    return null;
  }
}

async function serveStatic(req, res, url) {
  const file = await fileAt(url.pathname);
  if (!file) {
    const notFound = await fileAt('/404.html');
    if (notFound) {
      res.writeHead(404, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
      return res.end(req.method === 'HEAD' ? undefined : await readFile(notFound));
    }
    res.writeHead(404, { 'content-type': MIME['.txt'] });
    return res.end('Not found.');
  }
  const body = await readFile(file);
  res.writeHead(200, {
    'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'content-length': body.length,
    'cache-control': 'no-cache',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/api/stats') return sendJson(res, 200, streets.stats());
    if (url.pathname === '/api/peek') return sendJson(res, 200, streets.peek(url.searchParams.get('street')));
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found.' });
    if (url.pathname === '/ws') {
      res.writeHead(426, { 'content-type': MIME['.txt'] });
      return res.end('This is the street socket. Open it with a WebSocket.');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' });
      return res.end();
    }
    if (url.pathname === '/scene-test.html') {
      const body = await readFile(BENCH);
      res.writeHead(200, { 'content-type': MIME['.html'], 'content-length': body.length, 'cache-control': 'no-cache' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    await serveStatic(req, res, url);
  } catch (e) {
    console.error('[dev] request failed', e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { /* bad url */ }
  if (pathname !== '/ws') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const conn = streets.connect(ws);
    ws.on('message', (data, isBinary) => {
      const text = isBinary ? '' : data.toString();
      if (text.length > MSG_MAX) { ws.close(1009, 'Too big'); return; }
      conn.message(text);
    });
    ws.on('close', () => conn.close());
    ws.on('error', () => conn.close());
  });
});

await streets.loadLedger();
streets.start();
server.listen(PORT, HOST, () => {
  streets.markReady(Date.now() - bootAt);
  console.log(`[dev] Trip Switch on http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${PORT} (ledger: ${ledger.mode})`);
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  streets.shutdown(1012, 'Server restarting');
  await ledger.sleep();
  await new Promise((r) => setTimeout(r, 150)); // let the 1012 close frames leave
  server.close();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// Windows has no SIGTERM for a child. The smoke test sends 'stop' over IPC to swap instances.
if (process.send) {
  process.on('message', (m) => { if (m === 'stop') stop(); });
  process.channel?.unref();
}
