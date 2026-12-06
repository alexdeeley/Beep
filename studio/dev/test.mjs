// Protocol tests for the studio Worker. Starts the real Workers runtime
// (wrangler dev / workerd) and talks to it over real WebSockets, as two or
// three artists at once.      node dev/test.mjs      (or: npm test)
import { spawn } from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = path.join(ROOT, 'node_modules', '.bin', 'wrangler');
let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) pass++; else { fail++; console.log('  ✗ ' + label); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const section = (s) => console.log('· ' + s);

// ---- server ---------------------------------------------------------------
async function freePort() {
  return new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}
async function startServer(persist, limits) {
  const port = await freePort();
  const args = ['dev', '--port', String(port), '--ip', '127.0.0.1', '--local', '--persist-to', persist];
  if (limits) args.push('--var', 'LIMITS:' + JSON.stringify(limits));
  const proc = spawn(WRANGLER, args, { cwd: ROOT, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 240; i++) {
    try { if ((await fetch(base + '/healthz')).ok) return { port, base, proc, log: () => log, stop: () => stopServer(proc) }; } catch { /* not yet */ }
    if (proc.exitCode !== null) throw new Error('wrangler exited early:\n' + log);
    await sleep(500);
  }
  throw new Error('wrangler did not start:\n' + log);
}
function stopServer(proc) {
  return new Promise((res) => { if (proc.exitCode !== null) return res(); proc.once('exit', () => res()); proc.kill('SIGTERM'); setTimeout(() => proc.kill('SIGKILL'), 4000); });
}

// ---- a client ---------------------------------------------------------------
class Client {
  constructor(srv, room, name, cid) {
    this.srv = srv; this.room = room; this.name = name; this.cid = cid; this.msgs = []; this.closed = null; this.waiters = [];
  }
  open() {
    return new Promise((res, rej) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${this.srv.port}/ws` + (this.room ? '?room=' + this.room : ''));
      this.ws.onopen = () => res(this);
      this.ws.onerror = () => rej(new Error('socket error'));
      this.ws.onclose = (e) => { this.closed = e.code; this.poke(); };
      this.ws.onmessage = (e) => { const m = JSON.parse(e.data); this.msgs.push(m); this.poke(); };
    });
  }
  poke() { for (const w of this.waiters.slice()) w(); }
  send(o) { this.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); }
  of(type) { return this.msgs.filter((m) => m.type === type); }
  last(type) { return this.of(type).at(-1); }
  /** Wait until a message matching pred arrives (or has arrived); returns it. */
  async until(type, pred = () => true, ms = 6000, from = 0) {
    const find = () => this.msgs.slice(from).find((m) => m.type === type && pred(m));
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const m = find(); if (m) return m;
      await new Promise((r) => { const w = () => { this.waiters = this.waiters.filter((x) => x !== w); r(); }; this.waiters.push(w); setTimeout(w, 100); });
    }
    return null;
  }
  async hello() { this.send({ type: 'hello', name: this.name, cid: this.cid }); return this.until('welcome'); }
  async join() { const from = this.msgs.length; this.send({ type: 'join', room: this.room }); const ready = await this.until('ready', () => true, 8000, from); return ready; }
  close() { try { this.ws.close(); } catch { /* gone */ } }
  async waitClosed(ms = 5000) { const t0 = Date.now(); while (this.closed === null && Date.now() - t0 < ms) await sleep(50); return this.closed; }
}
async function enter(srv, room, name, cid) {
  const c = await new Client(srv, room, name, cid).open();
  await c.hello(); const ready = await c.join();
  if (!ready) throw new Error(`${name} could not join ${room}`);
  return c;
}
const stroke = (id, layer, extra = {}) => ({ t: 'stroke', id, layer, tool: 'pencil', cat: 'basic', size: 8, color: '#112233', pts: [10, 10, 40, 30, 80, 50], bb: [0, 0, 100, 100], ...extra });

// ---- run --------------------------------------------------------------------
const persist = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
let srv = await startServer(persist);
try {
  // ============================================================ HTTP
  section('HTTP: pages, assets, routes and headers');
  {
    const get = (p, init) => fetch(srv.base + p, init);
    let r = await get('/healthz'); ok(r.status === 200 && (await r.text()) === 'ok', 'healthz answers ok');
    r = await get('/'); const html = await r.text();
    ok(r.status === 200 && /studio/i.test(html) && (r.headers.get('content-type') || '').includes('text/html'), 'the home page is the studio app');
    ok(r.headers.get('x-content-type-options') === 'nosniff' && r.headers.get('cache-control') === 'no-cache', 'with nosniff and no-cache');
    r = await get('/room/the-big-canvas'); ok(r.status === 200 && (await r.text()) === html, 'a room link serves the same app');
    r = await get('/app/main.js'); ok(r.status === 200 && (r.headers.get('content-type') || '').includes('javascript') && r.headers.get('cache-control') === 'no-cache', 'scripts are served as javascript and revalidated');
    r = await get('/app/nope.js'); ok(r.status === 404, 'unknown files are 404');
    r = await get('/api/rooms'); const dir = await r.json();
    ok(Array.isArray(dir.rooms) && dir.rooms.length === 10 && dir.rooms.every((x) => x.builtin), 'the directory starts with the ten built-in rooms');
    ok(dir.rooms.some((x) => x.id === 'the-texture-lab' && x.name === 'The Texture Lab') && dir.rooms.some((x) => x.id === 'the-big-canvas'), 'including The Texture Lab and The Big Canvas');
    r = await get('/thumb/the-texture-lab'); ok(r.status === 404, 'no thumbnail yet');
    r = await get('/thumb/..%2F..%2Fsecret'); ok(r.status === 404, 'a thumbnail path cannot be abused');
    r = await get('/ws'); ok(r.status === 426, 'a plain request to the socket address is refused');
    // cross-site socket: refused; same-site: accepted
    const probe = (origin) => new Promise((res) => {
      const req = http.request({ host: '127.0.0.1', port: srv.port, path: '/ws', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...(origin ? { Origin: origin } : {}) } });
      req.on('upgrade', (rs, sock) => { sock.destroy(); res(101); }); req.on('response', (rs) => res(rs.statusCode)); req.on('error', () => res(0)); req.end();
    });
    ok((await probe('https://evil.example')) === 403, 'a page on another site cannot open a socket');
    ok((await probe(srv.base)) === 101, 'a page on this site can');
    ok((await probe(null)) === 101, 'and non-browser clients (no Origin) can');
    let bad = null; try { await new Client(srv, 'Bad_Room!', 'x', 'x').open(); } catch (e) { bad = e; }
    ok(bad !== null, 'a malformed room id is rejected before it reaches a room');
  }

  // ============================================================ directory
  section('Directory: list, rooms, live updates');
  const dirWatcher = await new Client(srv, null, 'Watcher', 'cid-watch').open();
  {
    const w = await dirWatcher.hello();
    ok(w && w.you && /^p/.test(w.you.id) && /^#/.test(w.you.color), 'hello gets a welcome with an id and a colour');
    ok(w.limits && w.limits.maxPts === 12000 && w.limits.maxOpBytes === 400 * 1024, 'and the limits the client needs');
    dirWatcher.send({ type: 'dir' });
    const d = await dirWatcher.until('dir');
    ok(d && d.rooms.length === 10 && typeof d.online === 'number', 'asking for the directory returns the ten rooms and a head-count');
    dirWatcher.send({ type: 'create', name: 'x' });
    const e1 = await dirWatcher.until('error'); ok(e1 && /at least 2 characters/.test(e1.msg), 'a one-letter room name is refused');
    const from = dirWatcher.msgs.length;
    dirWatcher.send({ type: 'create', name: '  Test Room  ' });
    const cr = await dirWatcher.until('created', () => true, 6000, from);
    ok(cr && cr.id === 'test-room' && !cr.existed, 'creating a room returns its id (a slug of the name)');
    const upd = await dirWatcher.until('dir', (m) => m.rooms.some((r) => r.id === 'test-room'), 6000, from);
    ok(upd && upd.rooms.length === 11, 'and everyone watching the directory is pushed the new list');
    dirWatcher.send({ type: 'create', name: 'TEST ROOM' });
    const ex = await dirWatcher.until('created', (m) => m.existed, 4000, from + 1);
    ok(ex && ex.id === 'test-room', 'creating the same name again (any case) returns the existing room');
    const peek = await (await fetch(srv.base + '/api/rooms')).json();
    ok(peek.rooms.find((r) => r.id === 'test-room') && !peek.rooms.find((r) => r.id === 'test-room').builtin, 'it shows in the JSON directory as a user room');
  }

  // ============================================================ room basics
  section('Room: joining, marks, acks and what others see');
  const LAB = 'the-texture-lab';
  const A = await enter(srv, LAB, 'Alex', 'cid-A');
  const st = A.last('state');
  ok(st && st.room.id === LAB && st.room.name === 'The Texture Lab' && st.layers.length === 1 && st.total === 0, 'joining opens the room: its name, one layer, no marks');
  ok(Array.isArray(st.peers) && st.peers.length === 1 && st.peers[0].name === 'Alex', 'and lists who is in it');
  const B = await enter(srv, LAB, 'Bea', 'cid-B');
  ok((await A.until('peers', (m) => m.peers.length === 2)) !== null, 'when Bea joins, Alex is told');
  const L0 = st.layers[0].id;
  A.send({ type: 'op', op: stroke('op-a-0001', L0) });
  const ack = await A.until('ack', (m) => m.id === 'op-a-0001');
  ok(ack && ack.seq === 1, 'a valid mark is acknowledged with its sequence number');
  const bop = await B.until('op', (m) => m.op.id === 'op-a-0001');
  ok(bop && bop.op.by === 'cid-A' && bop.op.who === 'Alex' && bop.op.seq === 1 && bop.op.pts.length === 6, 'others receive it, stamped with who made it');
  ok(A.of('op').length === 0, 'the artist is not sent their own mark back');
  const n1 = A.msgs.length;
  A.send({ type: 'op', op: stroke('op-a-0001', L0) });
  const dup = await A.until('ack', (m) => m.id === 'op-a-0001' && m.seq === undefined, 3000, n1);
  await sleep(300);
  ok(dup && B.of('op').length === 1, 'a mark sent twice (a resend after reconnecting) is acknowledged once and not repeated');
  const feed = await B.until('feed');
  ok(feed && /Alex drew a stroke/.test(feed.item.text), 'the activity feed says what happened');

  section('Room: everything invalid is refused with a reason');
  {
    const tryOp = async (op, expect, label) => { const f = A.msgs.length; A.send({ type: 'op', op }); const n = await A.until('nack', (m) => m.id === op.id, 3000, f); ok(n && n.msg.includes(expect), `${label} (${n ? n.msg : 'no reply'})`); };
    await tryOp(stroke('bad-0001', 'Lnope'), 'layer not found', 'a mark on a layer that does not exist');
    await tryOp({ ...stroke('bad-0002', L0), bb: undefined }, 'missing bbox', 'a mark with no bounding box');
    await tryOp(stroke('bad-0003', L0, { pts: new Array(12002).fill(1) }), 'too many points', 'a stroke with too many points');
    await tryOp(stroke('bad-0004', L0, { blend: 'explode' }), 'bad blend', 'an unknown blend mode');
    await tryOp(stroke('bad-0005', L0, { size: 5000 }), 'bad size', 'an absurd brush size');
    await tryOp(stroke('bad-0006', L0, { alpha: 3 }), 'bad opacity', 'opacity above one');
    await tryOp(stroke('bad-0007', L0, { bb: [0, 0, 90000, 10] }), 'op too large', 'a mark far bigger than the canvas allows');
    await tryOp(stroke('bad-0008', L0, { pts: [1, 'x', 3, 4] }), 'bad point', 'a non-numeric point');
    await tryOp({ t: 'fill', id: 'bad-0009', layer: L0, bb: [0, 0, 10, 10] }, 'missing image', 'a fill with no mask');
    await tryOp({ t: 'fill', id: 'bad-0010', layer: L0, bb: [0, 0, 10, 10], mask: 'javascript:alert(1)' }, 'bad mask', 'a fill whose mask is not an image');
    await tryOp(stroke('bad-0011', L0, { t: 'delete' }), 'unknown op type', 'an unknown kind of mark');
    await tryOp(stroke('x', L0), 'bad id', 'an id that is too short');
    const big = stroke('bad-0012', L0, { junk: 'x'.repeat(420 * 1024) });
    await tryOp(big, 'too large', 'a mark over 400 KB');
    const f = A.msgs.length; const before = B.of('op').length;
    A.send({ type: 'op', op: null }); A.send('{"type":"op"}'); A.send('not json'); A.send({ type: 'op', op: [1] });
    await sleep(400);
    ok(B.of('op').length === before, 'nonsense messages are ignored, not relayed');
    ok(A.closed === null, 'and do not drop the connection');
    void f;
  }

  section('Room: undo and redo belong to their author');
  {
    B.send({ type: 'undo', id: 'op-a-0001' });
    const e = await B.until('error', (m) => /only undo your own/.test(m.msg)); ok(e !== null, "Bea cannot undo Alex's mark");
    A.send({ type: 'undo', id: 'op-a-0001' });
    const k = await B.until('kill', (m) => m.id === 'op-a-0001'); ok(k !== null, 'Alex can undo it, and Bea sees it go');
    A.send({ type: 'redo', id: 'op-a-0001' });
    const rv = await B.until('revive', (m) => m.op.id === 'op-a-0001'); ok(rv && rv.op.pts.length === 6, 'and redo brings it back, whole');
    A.send({ type: 'undo', id: 'no-such-op' }); await sleep(200);
    ok(A.closed === null, 'undoing something that never existed does nothing');
  }

  section('Room: cursors, chat, rename');
  {
    B.send({ type: 'cursor', x: 100.7, y: 50.2, tool: 'pencil', down: true, live: { id: 'lv1', pts: [1, 2, 3, 4] } });
    const cu = await A.until('cursor', (m) => m.id === B.last('welcome').you.id);
    ok(cu && cu.x === 101 && cu.y === 50 && cu.tool === 'pencil' && cu.down === true && cu.live && cu.live.pts.length === 4, "a cursor, with its in-progress stroke, is relayed to the others (position rounded)");
    ok(B.of('cursor').length === 0, 'and not echoed to the sender');
    const n = A.of('cursor').length; B.send({ type: 'cursor', x: 'a', y: 2 }); await sleep(250);
    ok(A.of('cursor').length === n, 'a cursor with junk coordinates is dropped');
    const peers = A.last('peers').peers.find((p) => p.name === 'Bea');
    ok(!peers || peers.tool === '' || peers.tool === 'pencil', 'peer list carries the tool');
    A.send({ type: 'chat', text: '  hello   from Alex  ' });
    const ch = await B.until('chat'); ok(ch && ch.item.text === 'hello   from Alex' && ch.item.name === 'Alex', 'chat reaches everyone, trimmed');
    ok((await A.until('chat')) !== null, 'including the sender (it comes back confirmed)');
    A.send({ type: 'chat', text: '   ' }); A.send({ type: 'chat', text: 'y'.repeat(900) });
    const long = await B.until('chat', (m) => m.item.text.length > 100); ok(long && long.item.text.length === 300, 'chat is capped at 300 characters, and empty chat is dropped');
    B.send({ type: 'rename', name: 'Beatrice' });
    const rn = await A.until('peers', (m) => m.peers.some((p) => p.name === 'Beatrice')); ok(rn !== null, 'renaming is shown to everyone in the room');
  }

  section('Room: layers');
  {
    A.send({ type: 'layer', action: 'add', name: 'Ink' });
    const lc = await A.until('layerCreated'); ok(lc && /^L/.test(lc.id), 'adding a layer tells its creator the new id');
    const ls = await B.until('layers', (m) => m.layers.length === 2); ok(ls && ls.layers[1].name === 'Ink', 'and everyone else gets the new layer list');
    const L1 = lc.id;
    A.send({ type: 'layer', action: 'rename', id: L1, name: 'Ink layer' }); A.send({ type: 'layer', action: 'opacity', id: L1, value: 7 }); A.send({ type: 'layer', action: 'blend', id: L1, value: 'multiply' });
    A.send({ type: 'layer', action: 'blend', id: L1, value: 'destination-out' }); A.send({ type: 'layer', action: 'visible', id: L1, value: false });
    const ls2 = await B.until('layers', (m) => { const l = m.layers.find((x) => x.id === L1); return l && l.name === 'Ink layer' && l.blend === 'multiply' && l.visible === false && l.opacity === 1; });
    ok(ls2 !== null, 'rename, opacity (clamped to 1), blend and visibility apply, and the eraser blend is not allowed as a layer blend');
    A.send({ type: 'layer', action: 'visible', id: L1, value: true });
    A.send({ type: 'op', op: stroke('op-a-0002', L1) }); await A.until('ack', (m) => m.id === 'op-a-0002');
    A.send({ type: 'layer', action: 'lock', id: L1, value: true });
    await B.until('layers', (m) => m.layers.find((x) => x.id === L1 && x.locked));
    const f = A.msgs.length; A.send({ type: 'op', op: stroke('op-a-0003', L1) });
    const nk = await A.until('nack', (m) => m.id === 'op-a-0003', 3000, f); ok(nk && /locked/.test(nk.msg), 'a locked layer refuses marks');
    A.send({ type: 'layer', action: 'delete', id: L1 });
    const del = await A.until('error', (m) => /Unlock the layer/.test(m.msg)); ok(del !== null, 'and refuses to be deleted until unlocked');
    A.send({ type: 'layer', action: 'lock', id: L1, value: false });
    await B.until('layers', (m) => m.layers.find((x) => x.id === L1 && !x.locked));
    A.send({ type: 'layer', action: 'move', id: L1, dir: -1 });
    const mv = await B.until('layers', (m) => m.layers[0].id === L1); ok(mv !== null, 'a layer can be moved down the stack');
    A.send({ type: 'layer', action: 'move', id: L1, dir: -1 }); await sleep(200);
    A.send({ type: 'layer', action: 'move', id: L1, dir: 1 });
    await B.until('layers', (m) => m.layers[1].id === L1);

    // duplicate: copies the marks, sends everyone a resync
    let from = B.msgs.length;
    A.send({ type: 'layer', action: 'duplicate', id: L1 });
    const rs = await B.until('resync', () => true, 5000, from);
    ok(rs && rs.layers.length === 3 && rs.layers[2].name === 'Ink layer copy', 'duplicating a layer adds "… copy" above it');
    const ops1 = await B.until('ops', (m) => m.ops.some((o) => o.by === 'system' && o.layer === rs.layers[2].id), 5000, from);
    ok(ops1 !== null, 'with its marks copied (made by "system", not by anyone to undo)');
    ok((await B.until('ready', () => true, 3000, from)) !== null, 'and a ready when the resync is done');
    const copyId = rs.layers[2].id;
    // merge the copy down into Ink
    from = B.msgs.length;
    A.send({ type: 'layer', action: 'merge', id: copyId });
    const mg = await B.until('resync', (m) => m.layers.length === 2, 5000, from); ok(mg !== null, 'merging a layer down removes it and moves its marks');
    from = B.msgs.length; A.send({ type: 'layer', action: 'merge', id: mg.layers[0].id });
    const e0 = await A.until('error', (m) => /Nothing below/.test(m.msg)); ok(e0 !== null, 'the bottom layer cannot be merged down');
    // delete with marks, then restore
    from = B.msgs.length;
    A.send({ type: 'layer', action: 'delete', id: L1 });
    const dl = await B.until('resync', (m) => m.layers.length === 1 && m.trash.length === 1, 5000, from);
    ok(dl && dl.trash[0].name === 'Ink layer', 'deleting a layer puts it in the trash');
    A.send({ type: 'op', op: stroke('op-a-0004', L1) }); const gone = await A.until('nack', (m) => m.id === 'op-a-0004'); ok(gone && /layer not found/.test(gone.msg), 'marks cannot go on a deleted layer');
    from = B.msgs.length; A.send({ type: 'layer', action: 'restore' });
    const rt = await B.until('resync', (m) => m.layers.length === 2 && m.trash.length === 0, 5000, from);
    ok(rt !== null, 'restoring brings the layer back');
    const rops = await B.until('ops', (m) => m.ops.some((o) => o.id === 'op-a-0002'), 5000, from);
    ok(rops !== null, 'with the marks it had');
    A.send({ type: 'layer', action: 'restore' }); const nr = await A.until('error', (m) => /Nothing to restore/.test(m.msg)); ok(nr !== null, 'there is nothing left to restore after that');
    // the only layer can't be deleted
    const only = A.last('state').layers[0].id;
    A.send({ type: 'layer', action: 'delete', id: rt.layers[1].id }); await B.until('resync', (m) => m.layers.length === 1, 5000);
    A.send({ type: 'layer', action: 'delete', id: only });
    const one = await A.until('error', (m) => /at least one layer/.test(m.msg)); ok(one !== null, 'a room always keeps at least one layer');
    A.send({ type: 'layer', action: 'restore' }); await B.until('resync', (m) => m.layers.length === 2, 5000);
  }

  section('Room: late joiners, history, persistence of what happened');
  {
    A.send({ type: 'op', op: stroke('op-a-0005', A.last('state').layers[0].id) });
    await A.until('ack', (m) => m.id === 'op-a-0005');
    const C = await enter(srv, LAB, 'Cy', 'cid-C');
    const sc = C.last('state');
    const ids = C.of('ops').flatMap((m) => m.ops.map((o) => o.id));
    ok(sc.total === ids.length && ids.includes('op-a-0001') && ids.includes('op-a-0005') && ids.includes('op-a-0002'), `a late joiner is sent every live mark (${ids.length} of ${sc.total})`);
    ok(!ids.includes('bad-0001') && new Set(ids).size === ids.length, 'and nothing that was refused, nothing twice');
    ok(sc.chat.length >= 1 && sc.chat.some((m) => m.text === 'hello   from Alex'), 'and the recent chat');
    ok(sc.feed.length >= 1, 'and the recent activity feed');
    ok(sc.peers.length === 3, 'and the people here now');
    const seqs = C.of('ops').flatMap((m) => m.ops.map((o) => o.seq)); ok(seqs.every((s, i) => i === 0 || s >= seqs[i - 1]), 'marks arrive in drawing order');
    C.close();
    // reconnect with the same persistent id keeps undo rights
    A.close(); await sleep(300);
    const A2 = await enter(srv, LAB, 'Alex', 'cid-A');
    A2.send({ type: 'undo', id: 'op-a-0005' });
    ok((await B.until('kill', (m) => m.id === 'op-a-0005')) !== null, 'after reconnecting, the same browser can still undo its earlier marks');
    A2.send({ type: 'op', op: stroke('op-a-0006', A2.last('state').layers[0].id) });
    const a6 = await A2.until('ack', (m) => m.id === 'op-a-0006'); ok(a6 && a6.seq > 5, 'and sequence numbers carry on');
    A2.close();
  }

  section('Room: thumbnails and the live directory');
  {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    B.send({ type: 'thumb', data: 'data:text/html;base64,PGI+' }); B.send({ type: 'thumb', data: 12 });
    B.send({ type: 'thumb', data: png });
    const dd = await dirWatcher.until('dir', (m) => { const r = m.rooms.find((x) => x.id === LAB); return r && r.thumb && r.ops >= 3 && r.count >= 1; }, 9000);
    ok(dd !== null, 'a thumbnail upload shows up on the directory card, with the live head-count and mark count');
    const r = await fetch(srv.base + '/thumb/' + LAB); const buf = new Uint8Array(await r.arrayBuffer());
    ok(r.status === 200 && r.headers.get('content-type') === 'image/png' && buf[0] === 0x89 && buf.length > 50, 'and /thumb serves the image');
    const card = dd ? dd.rooms.find((x) => x.id === LAB) : { count: 0, ops: 0 };
    ok(card.count >= 1 && card.ops >= 3, `the directory shows who is in a room and how many marks it has (${card.count} here, ${card.ops} marks)`);
    ok(dd.rooms[0].count >= dd.rooms.at(-1).count, 'busy rooms are listed first');
    B.close(); await sleep(300);
    const empty = await dirWatcher.until('dir', (m) => { const x = m.rooms.find((y) => y.id === LAB); return x && x.count === 0; }, 9000);
    ok(empty !== null, 'when everyone has left, the room shows nobody in it');
  }

  section('Room: joining what does not exist, and talking before joining');
  {
    const g = await new Client(srv, 'no-such-room', 'Ghost', 'cid-G').open(); await g.hello();
    g.send({ type: 'join', room: 'no-such-room' });
    const nj = await g.until('nojoin'); ok(nj && /does not exist/.test(nj.msg), 'joining a room that does not exist says so');
    ok((await g.waitClosed()) !== null, 'and closes the connection (nothing is created)');
    const e = await new Client(srv, LAB, 'Early', 'cid-E').open(); await e.hello();
    e.send({ type: 'op', op: stroke('early-001', 'whatever') }); e.send({ type: 'chat', text: 'hi' }); e.send({ type: 'layer', action: 'add' }); await sleep(400);
    ok(e.of('ack').length + e.of('nack').length === 0 && e.of('chat').length === 0, 'marks, chat and layer changes before joining are ignored');
    const huge = new Client(srv, LAB, 'Huge', 'cid-H'); await huge.open(); await huge.hello();
    huge.send('{"type":"chat","text":"' + 'z'.repeat(700 * 1024) + '"}');
    ok((await huge.waitClosed()) === 1009, 'a message over 600 KB closes the connection');
    e.close();
  }

  section('Room: a busy artist is slowed down, not cut off');
  {
    const R = await enter(srv, 'monochrome', 'Rapid', 'cid-R'); const lay = R.last('state').layers[0].id;
    for (let i = 0; i < 220; i++) R.send({ type: 'op', op: stroke('rapid-' + String(i).padStart(4, '0'), lay) });
    await sleep(2500);
    const acks = R.of('ack').length, nacks = R.of('nack').filter((m) => /Slow down/.test(m.msg)).length;
    ok(acks >= 100 && acks < 220 && nacks > 20 && acks + nacks === 220, `220 marks in a burst: ${acks} accepted, ${nacks} told to slow down`);
    for (let i = 0; i < 25; i++) R.send({ type: 'chat', text: 'spam ' + i });
    const lim = await R.until('error', (m) => /chatting very fast/.test(m.msg)); ok(lim !== null, 'chat is limited to 20 a minute');
    ok(R.closed === null, 'and the connection stays open');
    R.close();
  }

  section('Room: big marks are streamed in pieces');
  {
    const R = await enter(srv, 'the-big-canvas', 'Painter', 'cid-P'); const lay = R.last('state').layers[0].id;
    const mask = 'data:image/png;base64,' + 'A'.repeat(300 * 1024);
    for (let i = 0; i < 5; i++) { R.send({ type: 'op', op: { t: 'fill', id: 'fill-000' + i, layer: lay, bb: [0, 0, 100, 100], mask } }); await R.until('ack', (m) => m.id === 'fill-000' + i, 5000); }
    const V = await new Client(srv, 'the-big-canvas', 'Viewer', 'cid-V').open(); await V.hello(); V.send({ type: 'join', room: 'the-big-canvas' });
    await V.until('ready', () => true, 10000);
    const chunks = V.of('ops'); const sizes = chunks.map((m) => JSON.stringify(m).length);
    ok(chunks.length >= 2 && chunks.flatMap((m) => m.ops).length === 5, `five 300 KB marks arrive in ${chunks.length} messages, all of them`);
    ok(sizes.every((s) => s < 900 * 1024), 'each message stays under the 1 MiB socket limit');
    R.close(); V.close();
  }

  // ============================================================ persistence
  section('Persistence: restart the runtime with the same storage');
  {
    const before = await (await fetch(srv.base + '/api/rooms')).json();
    const wantOps = before.rooms.find((r) => r.id === LAB).ops;
    dirWatcher.close();
    await sleep(1500); // let the last departures reach the directory, as they would in real life
    await srv.stop();
    srv = await startServer(persist);
    const after = await (await fetch(srv.base + '/api/rooms')).json();
    ok(after.rooms.length === before.rooms.length && after.rooms.some((r) => r.id === 'test-room'), 'the room list, including a room made by a visitor, survives a restart');
    const lab = after.rooms.find((r) => r.id === LAB);
    ok(lab.ops === wantOps && lab.thumb, `the mark count and the thumbnail survive (${lab.ops} marks)`);
    ok(after.rooms.every((r) => r.count === 0), 'and nobody is shown as being in a room');
    const D = await enter(srv, LAB, 'Dee', 'cid-D');
    const s = D.last('state'); const ids = D.of('ops').flatMap((m) => m.ops.map((o) => o.id));
    ok(ids.includes('op-a-0001') && ids.includes('op-a-0002') && !ids.includes('op-a-0005') && ids.includes('op-a-0006'), 'the artwork is exactly as it was: live marks present, undone marks absent');
    ok(s.layers.length === 2 && s.layers.some((l) => l.name === 'Ink layer') && s.chat.some((m) => m.text === 'hello   from Alex'), 'with its layers and chat');
    D.send({ type: 'op', op: stroke('op-d-0001', s.layers[0].id) });
    const ak = await D.until('ack', (m) => m.id === 'op-d-0001'); ok(ak && ak.seq > 6, 'new marks continue the sequence after a restart');
    D.send({ type: 'redo', id: 'op-a-0005' }); await sleep(300);
    ok(D.of('revive').length === 0, "and nobody else's marks can be redone");
    D.close();
  }

  // ============================================================ creating rooms
  section('Directory: the room-creation limit');
  {
    const W = await new Client(srv, null, 'Maker', 'cid-M').open(); await W.hello();
    const made = [];
    for (let i = 0; i < 7; i++) {
      const from = W.msgs.length; W.send({ type: 'create', name: 'Limit room ' + i });
      const reply = await Promise.race([W.until('created', () => true, 3000, from), W.until('error', () => true, 3000, from)]);
      made.push(reply);
    }
    const okCount = made.filter((m) => m && m.type === 'created').length;
    ok(okCount === 5, `an address can start six rooms an hour (one was made earlier, so five more: ${okCount})`);
    ok(made.at(-1) && made.at(-1).type === 'error' && /lot of rooms/.test(made.at(-1).msg), 'the next is refused, politely');
    W.close();
  }
} finally {
  await srv.stop();
}

// ============================================================ compaction (needs different limits)
section('Compaction: undone marks and buried marks are dropped, and nothing visible is lost');
{
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test2-'));
  const fast = await startServer(dir2, { compactMinRows: 20, compactEveryMs: 0, opsPerSecond: 100000, opsBurst: 100000, roomReportMs: 300 });
  try {
    const Q = await enter(fast, 'the-quiet-studio', 'Quill', 'cid-Q'); const lay = Q.last('state').layers[0].id;
    for (let i = 0; i < 30; i++) { Q.send({ type: 'op', op: stroke('q-' + String(i).padStart(4, '0'), lay) }); }
    await Q.until('ack', (m) => m.id === 'q-0029');
    for (let i = 0; i < 24; i++) Q.send({ type: 'undo', id: 'q-' + String(i).padStart(4, '0') });
    await Q.until('kill', (m) => m.id === 'q-0023');
    await sleep(1800); // the room tidies itself about a second after activity
    const V = await enter(fast, 'the-quiet-studio', 'View', 'cid-W');
    const ids = V.of('ops').flatMap((m) => m.ops.map((o) => o.id));
    ok(V.last('state').total === 6 && ids.length === 6 && ids.every((x, i) => x === 'q-' + String(24 + i).padStart(4, '0')), 'the six marks still showing are all still there');
    Q.send({ type: 'redo', id: 'q-0003' }); await sleep(400);
    ok(Q.of('revive').length === 0, 'an undone mark that was tidied away can no longer be redone');
    Q.send({ type: 'redo', id: 'q-0030' }); // never existed
    // a clear buries everything under it
    Q.send({ type: 'op', op: { t: 'clear', id: 'clear-001', layer: lay } }); await Q.until('ack', (m) => m.id === 'clear-001');
    for (let i = 0; i < 25; i++) Q.send({ type: 'op', op: stroke('r-' + String(i).padStart(4, '0'), lay) });
    await Q.until('ack', (m) => m.id === 'r-0024');
    for (let i = 0; i < 12; i++) Q.send({ type: 'undo', id: 'r-' + String(i).padStart(4, '0') });
    await sleep(2000);
    const W = await enter(fast, 'the-quiet-studio', 'View2', 'cid-X');
    const ids2 = W.of('ops').flatMap((m) => m.ops.map((o) => o.id));
    ok(ids2[0] === 'clear-001' && !ids2.some((x) => x.startsWith('q-')) && ids2.length === 14, `after a clear, everything underneath is gone and the later marks remain (${ids2.length} left)`);
    V.close(); W.close(); Q.close();
  } finally { await fast.stop(); }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
