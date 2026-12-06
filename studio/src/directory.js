// The Directory Durable Object: one instance ("main") that knows every room.
//
//  - the list of rooms (name, who made it, how many marks, last change)
//  - a live head-count per room, reported by the rooms themselves
//  - each room's thumbnail (so the directory can show a live preview)
//  - room creation, with the per-IP rate limit
//  - a WebSocket for everyone looking at the directory page, which is pushed
//    the room list whenever something changes (at most every ~700 ms)
//
// The rooms themselves (the marks, layers, chat, cursors) live in the Room
// Durable Object, one per room.

import { DurableObject } from 'cloudflare:workers';
import {
  limitsFrom, DEFAULT_ROOMS, now, rid, clampStr, slug, randomColor, safeSend,
} from './shared.js';

export class Directory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.L = limitsFrom(env);
    this.sql = ctx.storage.sql;
    this.dirty = false;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}'));
    const q = (s) => this.sql.exec(s);
    q(`CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, name_lc TEXT NOT NULL,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, builtin INTEGER NOT NULL DEFAULT 0,
      creator TEXT NOT NULL DEFAULT '', ops INTEGER NOT NULL DEFAULT 0,
      count INTEGER NOT NULL DEFAULT 0, count_at INTEGER NOT NULL DEFAULT 0, thumb_v INTEGER NOT NULL DEFAULT 0)`);
    q('CREATE INDEX IF NOT EXISTS rooms_name ON rooms(name_lc)');
    q('CREATE TABLE IF NOT EXISTS thumbs (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL)');
    q('CREATE TABLE IF NOT EXISTS creates (ip TEXT NOT NULL, t INTEGER NOT NULL)');
    q('CREATE INDEX IF NOT EXISTS creates_ip ON creates(ip)');
    q('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    const t = now();
    for (const name of DEFAULT_ROOMS) {
      this.sql.exec('INSERT OR IGNORE INTO rooms (id, name, name_lc, created, updated, builtin) VALUES (?, ?, ?, ?, ?, 1)',
        slug(name), name, name.toLowerCase(), t, t);
    }
  }

  // ---- connections --------------------------------------------------------
  async fetch(request) {
    if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      id: 'p' + rid(6), name: 'Guest', cid: '', color: randomColor(), hello: false, dir: false,
      ip: request.headers.get('cf-connecting-ip') || '?',
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string') data = new TextDecoder().decode(data);
    if (data.length > this.L.maxMsgBytes) { ws.close(1009, 'message too big'); return; }
    let msg; try { msg = JSON.parse(data); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;
    const c = ws.deserializeAttachment() || {};
    try { await this.handle(ws, c, msg); } catch (err) { console.log('directory handler error', err && err.stack); }
  }

  async webSocketClose(ws, code) {
    try { ws.close(code && code !== 1005 && code !== 1006 ? code : 1000, 'closing'); } catch { /* already closed */ }
    await this.markDir();
  }

  async webSocketError(ws) {
    try { ws.close(1011, 'error'); } catch { /* already closed */ }
    await this.markDir();
  }

  async handle(ws, c, msg) {
    switch (msg.type) {
      case 'hello': {
        c.name = clampStr(msg.name, this.L.displayNameLen) || 'Guest';
        c.cid = clampStr(msg.cid, 40);
        c.hello = true;
        ws.serializeAttachment(c);
        safeSend(ws, { type: 'welcome', you: { id: c.id, name: c.name, color: c.color }, limits: { maxPts: this.L.maxPts, maxOpBytes: this.L.maxOpBytes } });
        await this.markDir();
        return;
      }
      case 'rename': {
        c.name = clampStr(msg.name, this.L.displayNameLen) || c.name;
        ws.serializeAttachment(c);
        return;
      }
      case 'dir': {
        c.dir = true; ws.serializeAttachment(c);
        safeSend(ws, this.snapshotMessage());
        return;
      }
      case 'undir': { c.dir = false; ws.serializeAttachment(c); return; }
      case 'create': return this.create(ws, c, msg);
      default: return; // rooms handle everything else
    }
  }

  async create(ws, c, msg) {
    const L = this.L;
    const name = clampStr(msg.name, L.roomNameLen);
    const err = (m) => safeSend(ws, { type: 'error', msg: m });
    if (name.length < 2) return err('Room names need at least 2 characters.');
    const total = this.sql.exec('SELECT COUNT(*) AS n FROM rooms').one().n;
    if (total >= L.maxRooms) return err('The studio is full right now. Try an existing room.');
    const t = now();
    this.sql.exec('DELETE FROM creates WHERE t < ?', t - 3600e3);
    const recent = this.sql.exec('SELECT COUNT(*) AS n FROM creates WHERE ip = ?', c.ip || '?').one().n;
    if (recent >= L.roomCreatesPerHourPerIp) return err('You have created a lot of rooms recently. Try again in a little while.');
    const existing = this.sql.exec('SELECT id FROM rooms WHERE name_lc = ?', name.toLowerCase()).toArray()[0];
    if (existing) { safeSend(ws, { type: 'created', id: existing.id, existed: true }); return; }
    this.sql.exec('INSERT INTO creates (ip, t) VALUES (?, ?)', c.ip || '?', t);
    let id = slug(name);
    while (this.sql.exec('SELECT 1 FROM rooms WHERE id = ?', id).toArray().length) id = slug(name).slice(0, 22) + '-' + rid(4).toLowerCase();
    this.sql.exec('INSERT INTO rooms (id, name, name_lc, created, updated, builtin, creator) VALUES (?, ?, ?, ?, ?, 0, ?)',
      id, name, name.toLowerCase(), t, t, c.name || '');
    console.log('room created', id, 'by', c.name);
    safeSend(ws, { type: 'created', id });
    await this.markDir();
  }

  // ---- called by the rooms and by the Worker (RPC) ------------------------
  /** A room's identity, so it can open itself on first use; null if there is no such room. */
  roomMeta(id) {
    const r = this.sql.exec('SELECT id, name, created, updated, builtin, creator FROM rooms WHERE id = ?', String(id)).toArray()[0];
    return r ? { ...r, builtin: !!r.builtin } : null;
  }

  /** A room reports its head-count, live mark count and last change. */
  async roomUpdate(u) {
    if (!u || typeof u.id !== 'string') return;
    this.sql.exec('UPDATE rooms SET count = ?, count_at = ?, ops = ?, updated = MAX(updated, ?) WHERE id = ?',
      Math.max(0, Math.floor(Number(u.count) || 0)), now(), Math.max(0, Math.floor(Number(u.ops) || 0)), Number(u.updated) || 0, u.id);
    await this.markDir();
  }

  async setThumb(id, type, data) {
    if (!this.sql.exec('SELECT 1 FROM rooms WHERE id = ?', id).toArray().length) return;
    if (!/^image\/(jpeg|png|webp)$/.test(type) || !data || data.byteLength > this.L.thumbBytes) return;
    this.sql.exec('INSERT OR REPLACE INTO thumbs (id, type, data) VALUES (?, ?, ?)', id, type, data);
    this.sql.exec('UPDATE rooms SET thumb_v = ? WHERE id = ?', now(), id);
    await this.markDir();
  }

  thumb(id) {
    const r = this.sql.exec('SELECT type, data FROM thumbs WHERE id = ?', String(id)).toArray()[0];
    return r ? { type: r.type, data: r.data } : null;
  }

  snapshot() {
    const fresh = now() - this.L.staleCountMs;
    const rooms = this.sql.exec(
      `SELECT id, name, updated, builtin, ops, thumb_v,
              CASE WHEN count_at > ? THEN count ELSE 0 END AS cnt
       FROM rooms ORDER BY cnt DESC, builtin DESC, updated DESC`, fresh).toArray()
      .map((r) => ({ id: r.id, name: r.name, count: r.cnt, updated: r.updated, builtin: !!r.builtin, ops: r.ops,
        thumb: r.thumb_v ? `/thumb/${r.id}?v=${r.thumb_v}` : null }));
    const inRooms = rooms.reduce((n, r) => n + r.count, 0);
    const watching = this.ctx.getWebSockets().filter((w) => { const a = w.deserializeAttachment(); return a && a.hello; }).length;
    return { rooms, online: watching + inRooms, creating: inRooms };
  }

  snapshotMessage() { return { type: 'dir', ...this.snapshot() }; }

  // ---- pushing updates ----------------------------------------------------
  async markDir() {
    this.dirty = true;
    const cur = await this.ctx.storage.getAlarm(), at = now() + this.L.dirFlushMs;
    if (cur == null || cur > at) await this.ctx.storage.setAlarm(at);
  }

  async alarm() {
    if (this.dirty) {
      this.dirty = false;
      const subs = this.ctx.getWebSockets().filter((w) => { const a = w.deserializeAttachment(); return a && a.dir; });
      if (subs.length) {
        const msg = JSON.stringify(this.snapshotMessage());
        for (const w of subs) safeSend(w, msg);
      }
    }
    await this.prune();
  }

  /** Drop user rooms that were created and never drawn in (checked at most every 6 hours). */
  async prune() {
    const t = now();
    const last = Number((this.sql.exec("SELECT v FROM meta WHERE k = 'pruned'").toArray()[0] || {}).v || 0);
    if (t - last < 6 * 3600e3) return;
    this.sql.exec("INSERT OR REPLACE INTO meta (k, v) VALUES ('pruned', ?)", String(t));
    const dead = this.sql.exec('SELECT id FROM rooms WHERE builtin = 0 AND ops = 0 AND updated < ?', t - this.L.emptyUserRoomTTL).toArray();
    for (const { id } of dead) {
      this.sql.exec('DELETE FROM rooms WHERE id = ?', id);
      this.sql.exec('DELETE FROM thumbs WHERE id = ?', id);
      try { await this.env.ROOM.getByName(id).wipe(); } catch { /* it holds nothing worth keeping */ }
    }
  }
}
