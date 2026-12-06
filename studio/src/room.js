// The Room Durable Object: one instance per room, holding that room's artwork.
//
// Storage is SQLite inside the Durable Object:
//   meta  - the room's identity, layer list and trash (one JSON value), plus a
//           high-water mark for operation sequence numbers
//   ops   - every mark (a stroke, shape, generator, fill or clear), one row each
//   chat / feed - the most recent chat messages and activity-feed lines
//
// The original Node server kept an append-only event log in memory and on disk;
// here the table IS the current state, so a room that has been quiet costs
// nothing (the object hibernates) and wakes with its state a query away.
// Everything a person can do, and every limit, is unchanged from that server.

import { DurableObject } from 'cloudflare:workers';
import {
  limitsFrom, now, rid, clampStr, isNum, utf8Len, ROOM_ID_RE, randomColor, safeSend,
  validOp, feedText, newLayer, BLENDS,
} from './shared.js';

const OPEN = 1; // WebSocket.OPEN

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.L = limitsFrom(env);
    this.sql = ctx.storage.sql;
    this.rt = new Map(); // connection id -> { tokens, last, chatTimes, lastFeed, lastCursor, lastThumb } (lost on hibernation, which is harmless)
    this.dirty = false;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
    ctx.blockConcurrencyWhile(async () => this.load());
  }

  // ---- loading and saving ---------------------------------------------------
  load() {
    const q = (s) => this.sql.exec(s);
    q('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    q(`CREATE TABLE IF NOT EXISTS ops (
      n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, layer TEXT NOT NULL,
      seq INTEGER NOT NULL, dead INTEGER NOT NULL DEFAULT 0, trash TEXT,
      t TEXT NOT NULL, by TEXT NOT NULL DEFAULT '', json TEXT NOT NULL)`);
    q('CREATE INDEX IF NOT EXISTS ops_seq ON ops(seq)');
    q('CREATE INDEX IF NOT EXISTS ops_layer ON ops(layer)');
    q('CREATE TABLE IF NOT EXISTS chat (n INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL)');
    q('CREATE TABLE IF NOT EXISTS feed (n INTEGER PRIMARY KEY AUTOINCREMENT, json TEXT NOT NULL)');
    const row = (k) => (this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0] || {}).v;
    const r = row('room');
    this.room = r ? JSON.parse(r) : null;
    this.seq = Math.max(Number(row('seq') || 0), this.sql.exec('SELECT COALESCE(MAX(seq), 0) AS m FROM ops').one().m);
    const c = this.sql.exec('SELECT COUNT(*) AS n FROM ops WHERE dead = 0 AND trash IS NULL').one().n;
    this.live = c;
    this.bytes = this.sql.exec('SELECT COALESCE(SUM(LENGTH(json)), 0) AS b FROM ops').one().b;
    this.dirtyMeta = false;
  }

  saveRoom() {
    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('room', ?)", JSON.stringify(this.room));
    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('seq', ?)", String(this.seq));
    this.dirtyMeta = false;
  }

  /** Open the room on first use by asking the directory who it is. False when there is no such room. */
  async ensureRoom(id) {
    if (this.room) return this.room.id === id;
    if (!ROOM_ID_RE.test(String(id || ''))) return false;
    const meta = await this.env.DIRECTORY.getByName('main').roomMeta(id);
    if (!meta) return false;
    this.room = {
      id: meta.id, name: meta.name, created: meta.created, updated: meta.created, builtin: meta.builtin,
      creator: meta.creator || '', layers: [newLayer('Layer 1')], trash: [],
    };
    this.saveRoom();
    return true;
  }

  // ---- connections ------------------------------------------------------------
  async fetch(request) {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      id: 'p' + rid(6), name: 'Guest', cid: '', color: randomColor(), hello: false, joined: false, tool: '',
      ip: request.headers.get('cf-connecting-ip') || '?',
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  sockets() { return this.ctx.getWebSockets().filter((w) => w.readyState === OPEN); }
  joinedSockets(except) { return this.sockets().filter((w) => w !== except && (w.deserializeAttachment() || {}).joined); }
  peerCount(except) { return this.joinedSockets(except).length; }
  peerList(except) {
    return this.joinedSockets(except).map((w) => { const a = w.deserializeAttachment(); return { id: a.id, name: a.name, color: a.color, tool: a.tool || '' }; });
  }
  broadcast(msg, except) {
    const data = typeof msg === 'string' ? msg : JSON.stringify(msg);
    for (const w of this.joinedSockets(except)) safeSend(w, data);
  }

  runtime(c) {
    let r = this.rt.get(c.id);
    if (!r) { r = { tokens: this.L.opsBurst, last: now(), chatTimes: [], lastFeed: 0, lastCursor: 0, lastThumb: 0 }; this.rt.set(c.id, r); }
    return r;
  }
  takeToken(c, n = 1) {
    const r = this.runtime(c), t = now();
    r.tokens = Math.min(this.L.opsBurst, r.tokens + (t - r.last) / 1000 * this.L.opsPerSecond); r.last = t;
    if (r.tokens < n) return false;
    r.tokens -= n; return true;
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string') data = new TextDecoder().decode(data);
    if (data.length > this.L.maxMsgBytes) { ws.close(1009, 'message too big'); return; }
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;
    const c = ws.deserializeAttachment() || {};
    try { await this.handle(ws, c, msg); } catch (err) { console.log('room handler error', err && err.stack); }
  }

  async webSocketClose(ws, code) {
    try { ws.close(code && code !== 1005 && code !== 1006 ? code : 1000, 'closing'); } catch { /* already closed */ }
    await this.departed(ws);
  }

  async webSocketError(ws) {
    try { ws.close(1011, 'error'); } catch { /* already closed */ }
    await this.departed(ws);
  }

  /** Someone left (or their connection died): tell the others and the directory. */
  async departed(ws) {
    const c = ws.deserializeAttachment() || {};
    this.rt.delete(c.id);
    if (!c.joined) return;
    this.broadcast({ type: 'peers', peers: this.peerList(ws) }, ws);
    this.broadcast({ type: 'cursor', id: c.id, gone: true }, ws);
    await this.reportNow(ws);
  }

  // ---- messages -----------------------------------------------------------------
  async handle(ws, c, msg) {
    const L = this.L;
    const send = (obj) => safeSend(ws, obj);
    const error = (m) => send({ type: 'error', msg: m });
    switch (msg.type) {
      case 'hello': {
        c.name = clampStr(msg.name, L.displayNameLen) || 'Guest';
        c.cid = clampStr(msg.cid, 40);
        c.hello = true;
        ws.serializeAttachment(c);
        send({ type: 'welcome', you: { id: c.id, name: c.name, color: c.color }, limits: { maxPts: L.maxPts, maxOpBytes: L.maxOpBytes } });
        return;
      }
      case 'rename': {
        c.name = clampStr(msg.name, L.displayNameLen) || c.name;
        ws.serializeAttachment(c);
        if (c.joined) this.broadcast({ type: 'peers', peers: this.peerList() });
        return;
      }
      case 'join': return this.join(ws, c, msg);
      case 'leave': {
        if (!c.joined) return;
        c.joined = false; ws.serializeAttachment(c);
        this.broadcast({ type: 'peers', peers: this.peerList() });
        this.broadcast({ type: 'cursor', id: c.id, gone: true });
        await this.reportNow();
        return;
      }
      case 'ping': send({ type: 'pong', t: msg.t }); return;
    }
    if (!c.joined || !this.room) return; // everything below needs you to be in the room
    switch (msg.type) {
      case 'op': return this.addOp(ws, c, msg.op);
      case 'undo': case 'redo': return this.undoRedo(ws, c, msg);
      case 'layer': return this.layerAction(ws, c, msg);
      case 'cursor': {
        if (!isNum(msg.x) || !isNum(msg.y)) return;
        const r = this.runtime(c), t = now();
        if (r.lastCursor && t - r.lastCursor < 20 && !(msg.live && msg.live.end)) return;
        r.lastCursor = t;
        const tool = clampStr(msg.tool, 24);
        if (tool !== c.tool) { c.tool = tool; ws.serializeAttachment(c); }
        const out = { type: 'cursor', id: c.id, x: Math.round(msg.x), y: Math.round(msg.y), tool, down: !!msg.down };
        // in-progress stroke preview (not stored); kept small and only relayed
        if (msg.live && typeof msg.live === 'object') { const js = JSON.stringify(msg.live); if (js.length < 48 * 1024) out.live = msg.live; }
        this.broadcast(out, ws);
        return;
      }
      case 'chat': {
        const text = clampStr(msg.text, L.chatLen); if (!text) return;
        const r = this.runtime(c), t = now();
        r.chatTimes = r.chatTimes.filter((x) => t - x < 60e3);
        if (r.chatTimes.length >= L.chatPerMinute) return error('You are chatting very fast. Take a breath.');
        r.chatTimes.push(t);
        const item = { t, id: c.id, name: c.name, color: c.color, text };
        this.sql.exec('INSERT INTO chat (json) VALUES (?)', JSON.stringify(item));
        this.sql.exec('DELETE FROM chat WHERE n <= (SELECT MAX(n) FROM chat) - 200');
        this.broadcast({ type: 'chat', item });
        return;
      }
      case 'thumb': return this.thumb(c, msg);
    }
  }

  async join(ws, c, msg) {
    const send = (obj) => safeSend(ws, obj);
    const id = String(msg.room || '');
    if (!(await this.ensureRoom(id))) {
      send({ type: 'nojoin', msg: 'That room does not exist (yet).' });
      try { ws.close(1000, 'no such room'); } catch { /* gone */ }
      return;
    }
    if (c.joined) return;
    if (this.peerCount() >= this.L.maxPeersPerRoom) { send({ type: 'nojoin', msg: 'This room is very busy right now. Try another.' }); return; }
    c.joined = true; ws.serializeAttachment(c);
    const r = this.room;
    send({
      type: 'state', room: { id: r.id, name: r.name, created: r.created, creator: r.creator }, layers: r.layers,
      trash: r.trash.map((l) => ({ id: l.id, name: l.name })), peers: this.peerList(),
      chat: this.recent('chat', 50), feed: this.recent('feed', 30), total: this.live,
    });
    this.streamOps((chunk) => safeSend(ws, chunk));
    send({ type: 'ready' });
    this.broadcast({ type: 'peers', peers: this.peerList() });
    await this.reportNow();
  }

  recent(table, n) {
    return this.sql.exec(`SELECT json FROM (SELECT n, json FROM ${table} ORDER BY n DESC LIMIT ?) ORDER BY n`, n)
      .toArray().map((x) => JSON.parse(x.json));
  }

  /** Live ops in drawing order, handed out in messages of about chunkBytes each. */
  streamOps(emit) {
    let buf = [], size = 0;
    const flush = () => { if (buf.length) { emit('{"type":"ops","ops":[' + buf.join(',') + ']}'); buf = []; size = 0; } };
    for (const row of this.sql.exec('SELECT json FROM ops WHERE dead = 0 AND trash IS NULL ORDER BY seq, n')) {
      if (buf.length && size + row.json.length > this.L.chunkBytes) flush();
      buf.push(row.json); size += row.json.length + 1;
    }
    flush();
  }

  // ---- marks ----------------------------------------------------------------------
  async addOp(ws, c, op) {
    const L = this.L, r = this.room;
    const send = (obj) => safeSend(ws, obj);
    const nack = (m) => send({ type: 'nack', id: op && op.id, msg: m });
    if (op && typeof op.id === 'string' && this.sql.exec('SELECT 1 FROM ops WHERE id = ?', op.id).toArray().length) {
      return send({ type: 'ack', id: op.id }); // duplicate resend after reconnect
    }
    if (!this.takeToken(c, op && op.t === 'fill' ? 6 : 1)) return nack('Slow down a little.');
    const bad = validOp(op, r.layers, L); if (bad) return nack(bad);
    if (utf8Len(JSON.stringify(op)) > L.maxOpBytes) return nack('That mark is too large.');
    if (this.live >= L.maxLiveOpsPerRoom) return nack('This canvas is full. Clear a layer or start a new room.');
    if (this.bytes > L.maxRoomBytes) { this.compact(); if (this.bytes > L.maxRoomBytes) return nack('This canvas has reached its storage limit.'); }
    op.by = c.cid || c.id; op.who = c.name; op.seq = ++this.seq; op.ts = now();
    delete op.dead;
    const js = JSON.stringify(op);
    this.sql.exec('INSERT INTO ops (id, layer, seq, dead, t, by, json) VALUES (?, ?, ?, 0, ?, ?, ?)', op.id, op.layer, op.seq, op.t, op.by, js);
    this.live++; this.bytes += js.length; r.updated = now(); this.dirtyMeta = true;
    send({ type: 'ack', id: op.id, seq: op.seq });
    this.broadcast(`{"type":"op","op":${js}}`, ws);
    // activity feed, throttled per person
    const rt = this.runtime(c);
    if (!rt.lastFeed || now() - rt.lastFeed > 6000 || op.t === 'gen' || op.t === 'clear') { rt.lastFeed = now(); this.pushFeed(feedText(c.name, op)); }
    await this.markDirty();
  }

  async undoRedo(ws, c, msg) {
    const o = this.sql.exec('SELECT id, layer, by, dead, json FROM ops WHERE id = ? AND trash IS NULL', String(msg.id || '')).toArray()[0];
    if (!o) return;
    if (o.by !== (c.cid || c.id)) return safeSend(ws, { type: 'error', msg: 'You can only undo your own marks.' });
    const layer = this.room.layers.find((l) => l.id === o.layer);
    if (layer && layer.locked) return safeSend(ws, { type: 'error', msg: 'That layer is locked.' });
    if (msg.type === 'undo' && !o.dead) {
      this.sql.exec('UPDATE ops SET dead = 1 WHERE id = ?', o.id); this.live--;
      this.broadcast({ type: 'kill', id: o.id });
    } else if (msg.type === 'redo' && o.dead) {
      this.sql.exec('UPDATE ops SET dead = 0 WHERE id = ?', o.id); this.live++;
      this.broadcast(`{"type":"revive","op":${o.json}}`);
    } else return;
    this.room.updated = now(); this.dirtyMeta = true;
    await this.markDirty();
  }

  pushFeed(text) {
    const item = { t: now(), text };
    this.sql.exec('INSERT INTO feed (json) VALUES (?)', JSON.stringify(item));
    this.sql.exec('DELETE FROM feed WHERE n <= (SELECT MAX(n) FROM feed) - 60');
    this.broadcast({ type: 'feed', item });
  }

  // ---- thumbnails (kept by the directory so it can preview every room) -------------
  async thumb(c, msg) {
    if (typeof msg.data !== 'string') return;
    const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(msg.data); if (!m) return;
    const r = this.runtime(c), t = now();
    if (t - r.lastThumb < this.L.thumbEveryMs) return;
    let bytes;
    try { bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0)); } catch { return; }
    if (bytes.length > this.L.thumbBytes) return;
    r.lastThumb = t;
    await this.env.DIRECTORY.getByName('main').setThumb(this.room.id, m[1], bytes);
  }

  // ---- layers -------------------------------------------------------------------------
  async layerAction(ws, c, msg) {
    const room = this.room, L = this.L, layers = room.layers;
    const error = (m) => safeSend(ws, { type: 'error', msg: m });
    if (!this.takeToken(c, 1)) return;
    const idx = layers.findIndex((l) => l.id === msg.id);
    const layer = layers[idx];
    const say = (t) => this.pushFeed(`${c.name} ${t}.`);
    const resync = () => {
      this.broadcast({ type: 'resync', layers: room.layers, trash: room.trash.map((l) => ({ id: l.id, name: l.name })), total: this.live });
      this.streamOps((chunk) => this.broadcast(chunk));
      this.broadcast({ type: 'ready' });
    };
    switch (msg.action) {
      case 'add': {
        if (layers.length >= L.maxLayers) return error('This room has the maximum number of layers.');
        const nl = newLayer(clampStr(msg.name, 32) || `Layer ${layers.length + 1}`);
        const at = idx >= 0 ? idx + 1 : layers.length; layers.splice(at, 0, nl);
        say('created a new layer'); safeSend(ws, { type: 'layerCreated', id: nl.id });
        break;
      }
      case 'rename': if (!layer) return; layer.name = clampStr(msg.name, 32) || layer.name; break;
      case 'visible': if (!layer) return; layer.visible = !!msg.value; break;
      case 'opacity': if (!layer || !isNum(msg.value)) return; layer.opacity = Math.max(0, Math.min(1, msg.value)); break;
      case 'blend': if (!layer || !BLENDS.has(msg.value) || msg.value === 'destination-out') return; layer.blend = msg.value; break;
      case 'lock': if (!layer) return; layer.locked = !!msg.value; say(`${layer.locked ? 'locked' : 'unlocked'} “${layer.name}”`); break;
      case 'move': {
        if (!layer) return;
        const to = idx + (msg.dir > 0 ? 1 : -1);
        if (to < 0 || to >= layers.length) return;
        layers.splice(idx, 1); layers.splice(to, 0, layer); break;
      }
      case 'delete': {
        if (!layer) return;
        if (layer.locked) return error('Unlock the layer before deleting it.');
        if (layers.length <= 1) return error('A room needs at least one layer.');
        this.ctx.storage.transactionSync(() => {
          this.sql.exec('DELETE FROM ops WHERE layer = ? AND dead = 1 AND trash IS NULL', layer.id);
          this.sql.exec('UPDATE ops SET trash = ? WHERE layer = ? AND trash IS NULL', layer.id, layer.id);
          room.trash.push(layer);
          while (room.trash.length > 5) { const old = room.trash.shift(); this.sql.exec('DELETE FROM ops WHERE trash = ?', old.id); }
          layers.splice(idx, 1);
        });
        this.recount();
        say(`deleted “${layer.name}” (it can be restored)`);
        room.updated = now(); this.saveRoom(); resync(); await this.markDirty(); return;
      }
      case 'restore': {
        const t = room.trash.pop(); if (!t) return error('Nothing to restore.');
        if (layers.length >= L.maxLayers) { room.trash.push(t); return error('Too many layers to restore one.'); }
        this.sql.exec('UPDATE ops SET trash = NULL WHERE trash = ?', t.id);
        layers.push(t); this.recount();
        say(`restored “${t.name}”`); room.updated = now(); this.saveRoom(); resync(); await this.markDirty(); return;
      }
      case 'duplicate': {
        if (!layer) return;
        if (layers.length >= L.maxLayers) return error('This room has the maximum number of layers.');
        const src = this.sql.exec('SELECT json FROM ops WHERE layer = ? AND dead = 0 AND trash IS NULL ORDER BY seq, n', layer.id).toArray();
        if (this.live + src.length > L.maxLiveOpsPerRoom) return error('This room is too full to duplicate that layer.');
        const nl = { ...newLayer(layer.name + ' copy'), opacity: layer.opacity, blend: layer.blend, visible: layer.visible };
        layers.splice(idx + 1, 0, nl);
        this.ctx.storage.transactionSync(() => {
          for (const { json } of src) {
            const cp = { ...JSON.parse(json), id: 'd' + rid(10), layer: nl.id, seq: ++this.seq, by: 'system' };
            const js = JSON.stringify(cp);
            this.sql.exec('INSERT INTO ops (id, layer, seq, dead, t, by, json) VALUES (?, ?, ?, 0, ?, ?, ?)', cp.id, cp.layer, cp.seq, cp.t, cp.by, js);
            this.live++; this.bytes += js.length;
          }
        });
        say(`duplicated “${layer.name}”`); room.updated = now(); this.saveRoom(); resync(); await this.markDirty(); return;
      }
      case 'merge': {
        if (!layer || idx === 0) return error('Nothing below to merge into.');
        const below = layers[idx - 1];
        if (layer.locked || below.locked) return error('Unlock both layers to merge them.');
        this.ctx.storage.transactionSync(() => {
          this.sql.exec('DELETE FROM ops WHERE layer = ? AND dead = 1 AND trash IS NULL', layer.id);
          const list = this.sql.exec('SELECT id, json FROM ops WHERE layer = ? AND dead = 0 AND trash IS NULL ORDER BY seq, n', layer.id).toArray();
          for (const { id, json } of list) {
            const o = JSON.parse(json); o.layer = below.id; o.seq = ++this.seq;
            this.sql.exec('UPDATE ops SET layer = ?, seq = ?, json = ? WHERE id = ?', below.id, o.seq, JSON.stringify(o), id);
          }
          layers.splice(idx, 1);
        });
        say(`merged “${layer.name}” down`); room.updated = now(); this.saveRoom(); resync(); await this.markDirty(); return;
      }
      default: return;
    }
    room.updated = now(); this.saveRoom();
    this.broadcast({ type: 'layers', layers: room.layers, trash: room.trash.map((l) => ({ id: l.id, name: l.name })) });
    await this.markDirty();
  }

  recount() {
    this.live = this.sql.exec('SELECT COUNT(*) AS n FROM ops WHERE dead = 0 AND trash IS NULL').one().n;
    this.bytes = this.sql.exec('SELECT COALESCE(SUM(LENGTH(json)), 0) AS b FROM ops').one().b;
  }

  /**
   * Drop what nobody can see or bring back: undone marks, marks buried under a
   * live "clear", and marks on layers that no longer exist. (Same rules as the
   * Node server's log compaction; trashed layers are kept so they can be restored.)
   */
  compact() {
    const layerIds = this.room.layers.map((l) => l.id);
    this.ctx.storage.transactionSync(() => {
      const clears = this.sql.exec("SELECT layer, MAX(seq) AS s FROM ops WHERE dead = 0 AND t = 'clear' AND trash IS NULL GROUP BY layer").toArray();
      for (const { layer, s } of clears) this.sql.exec('DELETE FROM ops WHERE trash IS NULL AND layer = ? AND seq < ?', layer, s);
      this.sql.exec('DELETE FROM ops WHERE trash IS NULL AND dead = 1');
      const marks = layerIds.map(() => '?').join(',');
      this.sql.exec(`DELETE FROM ops WHERE trash IS NULL AND layer NOT IN (${marks})`, ...layerIds);
      this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('seq', ?)", String(this.seq));
    });
    this.recount();
  }

  /** Tidy once the table holds over twice what a tidy would keep (undone marks and marks under a clear count as droppable). */
  compactIfNeeded() {
    const t = now();
    if (t - (this.lastCompactCheck || 0) < this.L.compactEveryMs) return;
    this.lastCompactCheck = t;
    const total = this.sql.exec('SELECT COUNT(*) AS n FROM ops WHERE trash IS NULL').one().n;
    if (total <= this.L.compactMinRows) return;
    const keep = this.sql.exec(`SELECT COUNT(*) AS n FROM ops o WHERE o.trash IS NULL AND o.dead = 0 AND o.seq >= COALESCE(
      (SELECT MAX(c.seq) FROM ops c WHERE c.layer = o.layer AND c.t = 'clear' AND c.dead = 0 AND c.trash IS NULL), 0)`).one().n;
    if (total > keep * 2) this.compact();
  }

  // ---- telling the directory ----------------------------------------------------------
  async markDirty() {
    this.dirty = true;
    await this.armAlarm(this.L.roomReportMs);
  }

  /** Make sure an alarm will fire within ms: sets one if none is pending, or moves a later one earlier (never later). */
  async armAlarm(ms) {
    const cur = await this.ctx.storage.getAlarm(), at = now() + ms;
    if (cur == null || cur > at) await this.ctx.storage.setAlarm(at);
  }

  /** Tell the directory right now (someone arrived or left), without waiting for the next alarm. */
  async reportNow(except) {
    if (!this.room) return;
    try {
      await this.env.DIRECTORY.getByName('main').roomUpdate({ id: this.room.id, count: this.peerCount(except), ops: this.live, updated: this.room.updated });
    } catch (err) { console.log('directory update failed', err && err.message); await this.markDirty(); return; }
    if (this.peerCount(except) > 0) await this.armAlarm(60000); // keep the head-count fresh while anyone is here
  }

  /** Runs about a second after marks change, and every minute while anyone is here. */
  async alarm() {
    if (!this.room) return;
    if (this.dirtyMeta) this.saveRoom();
    if (this.dirty) { this.dirty = false; this.compactIfNeeded(); }
    try {
      await this.env.DIRECTORY.getByName('main').roomUpdate({ id: this.room.id, count: this.peerCount(), ops: this.live, updated: this.room.updated });
    } catch (err) {
      console.log('directory update failed', err && err.message);
      this.dirty = true; await this.armAlarm(5000); return;
    }
    if (this.peerCount() > 0) await this.armAlarm(60000); // keep the head-count fresh
  }

  /** Called by the directory when it forgets an unused room. */
  async wipe() {
    await this.ctx.storage.deleteAll();
    this.room = null; this.live = 0; this.bytes = 0; this.seq = 0;
    this.load();
  }
}
