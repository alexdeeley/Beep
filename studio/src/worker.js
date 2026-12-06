// studio.deeley.org: the Worker. It serves the page, hands each WebSocket to the
// right Durable Object, and serves room thumbnails.
//
//   /ws              -> the Directory object (the room list), or, with
//   /ws?room=<id>    -> that room's Room object (the artwork, layers, chat)
//   /thumb/<id>      -> a room's preview image, kept by the Directory
//   /api/rooms       -> the room list as JSON
//   /healthz         -> "ok"
//   /, /room/<id>    -> the single-page app
//   everything else  -> static files from ./public

import { Room } from './room.js';
import { Directory } from './directory.js';
import { ROOM_ID_RE } from './shared.js';

export { Room, Directory };

const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin' };

function withHeaders(res, extra) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...BASE_HEADERS, ...extra })) out.headers.set(k, v);
  return out;
}

const directory = (env) => env.DIRECTORY.getByName('main');

async function handleSocket(request, env, url) {
  if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
  // Only pages served from this site may open a socket (there are no accounts, but this stops other sites using ours).
  const origin = request.headers.get('Origin');
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* fall through */ }
    if (host !== url.host) return new Response('Forbidden', { status: 403 });
  }
  const room = url.searchParams.get('room');
  if (room === null) return directory(env).fetch(request);
  if (!ROOM_ID_RE.test(room)) return new Response('Bad room', { status: 400 });
  return env.ROOM.getByName(room).fetch(request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const p = url.pathname;

    if (p === '/ws') return handleSocket(request, env, url);
    if (p === '/healthz') return withHeaders(new Response('ok'), { 'Cache-Control': 'no-store' });

    if (p === '/api/rooms') {
      const snap = await directory(env).snapshot();
      return withHeaders(Response.json({ rooms: snap.rooms, online: snap.online }), { 'Cache-Control': 'no-store' });
    }

    if (p.startsWith('/thumb/')) {
      const id = decodeURIComponent(p.slice(7));
      if (!ROOM_ID_RE.test(id)) return new Response(null, { status: 404 });
      const t = await directory(env).thumb(id);
      if (!t) return new Response(null, { status: 404 });
      return withHeaders(new Response(t.data, { headers: { 'Content-Type': t.type } }), { 'Cache-Control': 'public, max-age=30' });
    }

    if (p === '/' || p.startsWith('/room/')) {
      const res = await env.ASSETS.fetch(new Request(new URL('/', url), { headers: request.headers }));
      return withHeaders(res, { 'Cache-Control': 'no-cache' });
    }

    const res = await env.ASSETS.fetch(request);
    return withHeaders(res, res.ok ? { 'Cache-Control': p.endsWith('.js') ? 'no-cache' : 'public, max-age=3600' } : {});
  },
};
