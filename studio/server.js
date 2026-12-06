#!/usr/bin/env node
/*
 * studio.deeley.org — collaborative texture & pattern art studio
 * Zero-dependency Node.js server (Node >= 18).
 *
 *  - Serves the single-page client (public/index.html)
 *  - Hand-rolled RFC 6455 WebSocket endpoint at /ws
 *  - Persistent public rooms: append-only event log per room + compaction
 *  - Operation-based sync (strokes/shapes/generators are tiny deterministic ops)
 *  - Per-user undo/redo (an op can only be retracted by its author)
 *  - Shared layers, presence, live cursors, chat, activity feed, thumbnails
 *  - Server-side validation and rate limits
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = parseInt(process.env.PORT || '8080', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PUBLIC_DIR = path.join(__dirname, 'public');
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';

// ---- limits ---------------------------------------------------------------
const LIMITS = {
  maxRooms: 400,
  roomCreatesPerHourPerIp: 6,
  roomNameLen: 40,
  displayNameLen: 24,
  maxMsgBytes: 600 * 1024,        // single websocket message
  maxOpBytes: 400 * 1024,         // one serialised op (fill masks are the big ones)
  maxPts: 12000,                  // numbers in a stroke's point array
  maxLiveOpsPerRoom: 60000,
  maxRoomLogBytes: 120 * 1024 * 1024,
  opsPerSecond: 40, opsBurst: 120, // token bucket per connection
  chatLen: 300, chatPerMinute: 20,
  maxLayers: 24,
  maxPeersPerRoom: 60,
  thumbBytes: 90 * 1024,
  emptyUserRoomTTL: 7 * 24 * 3600e3, // user rooms that were never drawn in
};

const DEFAULT_ROOMS = [
  'The Texture Lab', 'Chromatic Dreams', 'Infinite Geometry', 'The Pattern Room',
  'Organic Matter', 'Monochrome', 'Color Explosion', 'The Quiet Studio',
  'Experimental Surfaces', 'The Big Canvas',
];

const OP_TYPES = new Set(['stroke', 'shape', 'gen', 'fill', 'clear']);
const BLENDS = new Set(['source-over', 'multiply', 'screen', 'overlay', 'difference', 'exclusion',
  'lighter', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'hue',
  'saturation', 'color', 'luminosity', 'destination-out']);

fs.mkdirSync(path.join(DATA_DIR, 'rooms'), { recursive: true });

// ---- helpers --------------------------------------------------------------
const now = () => Date.now();
const rid = (n = 8) => crypto.randomBytes(n).toString('base64url').slice(0, n);
const clampStr = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const slug = (s) => clampStr(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'room';
const log = (...a) => console.log(new Date().toISOString(), ...a);

const PEER_COLORS = ['#ff3d8b', '#38b6ff', '#ffd23f', '#3dffb0', '#b26bff', '#ff7a2f', '#7dff3d', '#ff4f4f',
  '#4fffea', '#ff9de2', '#9db4ff', '#f4ff61'];

// ---- rooms ----------------------------------------------------------------
/** @type {Map<string, Room>} */
const rooms = new Map();

class Room {
  constructor(meta) {
    this.id = meta.id;
    this.name = meta.name;
    this.created = meta.created || now();
    this.updated = meta.updated || this.created;
    this.builtin = !!meta.builtin;
    this.creator = meta.creator || '';
    this.layers = meta.layers || [Room.newLayer('Layer 1')];
    this.ops = [];           // ordered by seq; includes dead ops until compaction
    this.opIndex = new Map();
    this.seq = 0;
    this.trash = [];         // deleted layers {layer, ops} (most recent last)
    this.peers = new Map();  // connId -> conn
    this.chat = [];
    this.feed = [];
    this.thumb = null;       // Buffer (jpeg/png)
    this.thumbType = 'image/jpeg';
    this.logFd = null;
    this.logBytes = 0;
    this.logEvents = 0;
    this.dirtyMeta = false;
  }
  static newLayer(name) {
    return { id: 'L' + rid(6), name, visible: true, opacity: 1, blend: 'source-over', locked: false };
  }
  get file() { return path.join(DATA_DIR, 'rooms', this.id + '.log'); }
  get metaFile() { return path.join(DATA_DIR, 'rooms', this.id + '.json'); }
  get thumbFile() { return path.join(DATA_DIR, 'rooms', this.id + '.thumb'); }
  liveCount() { let n = 0; for (const o of this.ops) if (!o.dead) n++; return n; }
  meta() {
    return { id: this.id, name: this.name, created: this.created, updated: this.updated,
      builtin: this.builtin, creator: this.creator, layers: this.layers, trash: this.trash.map(t => t.layer) };
  }
  summary() {
    return { id: this.id, name: this.name, count: this.peers.size, updated: this.updated,
      builtin: this.builtin, ops: this.liveCount(), thumb: this.thumb ? ('/thumb/' + this.id + '?v=' + this.thumbV) : null };
  }

  // -- persistence --
  load() {
    try {
      const m = JSON.parse(fs.readFileSync(this.metaFile, 'utf8'));
      Object.assign(this, { name: m.name, created: m.created, updated: m.updated, builtin: m.builtin, creator: m.creator || '' });
      if (Array.isArray(m.layers) && m.layers.length) this.layers = m.layers;
    } catch { /* new room */ }
    const trashOps = new Map();
    try {
      const txt = fs.readFileSync(this.file, 'utf8');
      this.logBytes = Buffer.byteLength(txt);
      for (const line of txt.split('\n')) {
        if (!line) continue;
        let e; try { e = JSON.parse(line); } catch { continue; }
        this.logEvents++;
        this.applyEvent(e, trashOps);
      }
    } catch { /* no log */ }
    try {
      const m = JSON.parse(fs.readFileSync(this.metaFile, 'utf8'));
      if (Array.isArray(m.trash)) this.trash = m.trash.map(l => ({ layer: l, ops: trashOps.get(l.id) || [] }));
    } catch { }
    try { this.thumb = fs.readFileSync(this.thumbFile); this.thumbType = this.thumb[0] === 0x89 ? 'image/png' : 'image/jpeg'; this.thumbV = 1; } catch { }
    // compact on load if log is bloated
    if (this.logEvents > 200 && this.logEvents > this.ops.length * 1.6) this.compact();
  }
  applyEvent(e, trashOps) {
    switch (e.e) {
      case 'op': {
        if (this.opIndex.has(e.op.id)) return;
        this.ops.push(e.op); this.opIndex.set(e.op.id, e.op);
        if (e.op.seq > this.seq) this.seq = e.op.seq;
        break;
      }
      case 'kill': { const o = this.opIndex.get(e.id); if (o) o.dead = 1; break; }
      case 'revive': { const o = this.opIndex.get(e.id); if (o) delete o.dead; break; }
      case 'mv': { // move ops to a layer (merge)
        for (const [id, layer, seq] of e.list) { const o = this.opIndex.get(id); if (o) { o.layer = layer; o.seq = seq; if (seq > this.seq) this.seq = seq; } }
        this.ops.sort((a, b) => a.seq - b.seq);
        break;
      }
      case 'trash': { // layer deleted, its ops leave the live set
        const keep = [], gone = [];
        for (const o of this.ops) (o.layer === e.layer ? gone : keep).push(o);
        this.ops = keep; for (const o of gone) this.opIndex.delete(o.id);
        if (trashOps) trashOps.set(e.layer, gone);
        break;
      }
      case 'untrash': {
        const list = e.ops || [];
        for (const o of list) { if (!this.opIndex.has(o.id)) { this.ops.push(o); this.opIndex.set(o.id, o); } }
        this.ops.sort((a, b) => a.seq - b.seq);
        break;
      }
    }
  }
  append(e) {
    const line = JSON.stringify(e) + '\n';
    try {
      if (this.logFd == null) this.logFd = fs.openSync(this.file, 'a');
      fs.writeSync(this.logFd, line);
      this.logBytes += Buffer.byteLength(line); this.logEvents++;
    } catch (err) { log('append failed', this.id, err.message); }
    this.updated = now(); this.dirtyMeta = true;
  }
  saveMeta() {
    const tmp = this.metaFile + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify(this.meta())); fs.renameSync(tmp, this.metaFile); this.dirtyMeta = false; }
    catch (err) { log('meta save failed', this.id, err.message); }
  }
  /** Rewrite the log with only live ops after the last clear per layer. */
  compact() {
    const lastClear = new Map();
    for (const o of this.ops) if (!o.dead && o.t === 'clear') lastClear.set(o.layer, o.seq);
    const layerIds = new Set(this.layers.map(l => l.id));
    const keep = this.ops.filter(o => !o.dead && layerIds.has(o.layer) && o.seq >= (lastClear.get(o.layer) || 0));
    const lines = keep.map(o => JSON.stringify({ e: 'op', op: o }));
    // keep trashed layers' ops restorable (last 5 only)
    this.trash = this.trash.slice(-5);
    let body = lines.join('\n') + (lines.length ? '\n' : '');
    // trashed layers: write their ops then trash them, so replay reconstructs the trash
    for (const t of this.trash) {
      body += t.ops.map(o => JSON.stringify({ e: 'op', op: o })).join('\n') + (t.ops.length ? '\n' : '');
      body += JSON.stringify({ e: 'trash', layer: t.layer.id }) + '\n';
    }
    const tmp = this.file + '.tmp';
    try {
      if (this.logFd != null) { fs.closeSync(this.logFd); this.logFd = null; }
      fs.writeFileSync(tmp, body); fs.renameSync(tmp, this.file);
      this.ops = keep; this.opIndex = new Map(keep.map(o => [o.id, o]));
      this.logBytes = Buffer.byteLength(body); this.logEvents = keep.length;
      this.saveMeta();
    } catch (err) { log('compact failed', this.id, err.message); }
  }

  // -- networking --
  broadcast(msg, except) {
    const data = typeof msg === 'string' ? msg : JSON.stringify(msg);
    for (const c of this.peers.values()) if (c !== except) c.sendRaw(data);
  }
  peerList() {
    return [...this.peers.values()].map(c => ({ id: c.id, name: c.name, color: c.color, tool: c.tool || '' }));
  }
  pushFeed(text) {
    const item = { t: now(), text };
    this.feed.push(item); if (this.feed.length > 60) this.feed.shift();
    this.broadcast({ type: 'feed', item });
  }
}

function roomSummaries() {
  return [...rooms.values()]
    .sort((a, b) => (b.peers.size - a.peers.size) || (b.builtin - a.builtin) || (b.updated - a.updated))
    .map(r => r.summary());
}

function loadRooms() {
  const dir = path.join(DATA_DIR, 'rooms');
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const id = f.slice(0, -5);
    const r = new Room({ id, name: id }); r.load();
    // prune empty, never-used user rooms
    if (!r.builtin && r.ops.length === 0 && now() - r.updated > LIMITS.emptyUserRoomTTL) {
      for (const p of [r.metaFile, r.file, r.thumbFile]) try { fs.unlinkSync(p); } catch { }
      continue;
    }
    rooms.set(id, r);
  }
  for (const name of DEFAULT_ROOMS) {
    const id = slug(name);
    if (!rooms.has(id)) {
      const r = new Room({ id, name, builtin: true }); r.saveMeta(); rooms.set(id, r);
    }
  }
  log(`loaded ${rooms.size} rooms from ${DATA_DIR}`);
}

// periodic maintenance
setInterval(() => {
  for (const r of rooms.values()) {
    if (r.dirtyMeta) r.saveMeta();
    if (r.logEvents > 2000 && r.logEvents > r.liveCount() * 2) r.compact();
    if (r.peers.size === 0 && r.logFd != null) { try { fs.closeSync(r.logFd); } catch { } r.logFd = null; }
  }
}, 5000).unref();

// ---- connections ----------------------------------------------------------
const conns = new Set();
const dirSubs = new Set();
const ipRoomCreates = new Map(); // ip -> [timestamps]
let dirDirty = false;

function onlineCount() { let n = 0; for (const c of conns) if (c.hello) n++; return n; }
function creatingCount() { let n = 0; for (const r of rooms.values()) n += r.peers.size; return n; }

function markDir() { dirDirty = true; }
setInterval(() => {
  if (!dirDirty || dirSubs.size === 0) return;
  dirDirty = false;
  const msg = JSON.stringify({ type: 'dir', rooms: roomSummaries(), online: onlineCount(), creating: creatingCount() });
  for (const c of dirSubs) c.sendRaw(msg);
}, 700).unref();

class Conn {
  constructor(sock, ip) {
    this.sock = sock; this.ip = ip;
    this.id = 'p' + rid(6);
    this.name = 'Guest'; this.cid = ''; this.color = PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)];
    this.room = null; this.hello = false;
    this.tokens = LIMITS.opsBurst; this.lastRefill = now();
    this.chatTimes = [];
    this.buf = Buffer.alloc(0); this.frag = null; this.closed = false;
    this.alive = true;
  }
  sendRaw(str) { if (!this.closed) wsSend(this.sock, str); }
  send(obj) { this.sendRaw(JSON.stringify(obj)); }
  takeToken(n = 1) {
    const t = now(); this.tokens = Math.min(LIMITS.opsBurst, this.tokens + (t - this.lastRefill) / 1000 * LIMITS.opsPerSecond); this.lastRefill = t;
    if (this.tokens < n) return false; this.tokens -= n; return true;
  }
  error(msg) { this.send({ type: 'error', msg }); }
}

// ---- op validation --------------------------------------------------------
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function validOp(op, room) {
  if (!op || typeof op !== 'object') return 'bad op';
  if (!OP_TYPES.has(op.t)) return 'unknown op type';
  if (typeof op.id !== 'string' || op.id.length < 4 || op.id.length > 40) return 'bad id';
  const layer = room.layers.find(l => l.id === op.layer);
  if (!layer) return 'layer not found';
  if (layer.locked) return 'layer is locked';
  if (op.pts !== undefined) {
    if (!Array.isArray(op.pts) || op.pts.length > LIMITS.maxPts) return 'too many points';
    for (let i = 0; i < op.pts.length; i++) if (!isNum(op.pts[i]) || Math.abs(op.pts[i]) > 1e6) return 'bad point';
  }
  if (op.bb !== undefined) {
    if (!Array.isArray(op.bb) || op.bb.length !== 4 || !op.bb.every(isNum)) return 'bad bbox';
    if (op.bb[2] - op.bb[0] > 40000 || op.bb[3] - op.bb[1] > 40000) return 'op too large';
  } else if (op.t !== 'clear') return 'missing bbox';
  if (op.blend !== undefined && !BLENDS.has(op.blend)) return 'bad blend';
  if (op.size !== undefined && (!isNum(op.size) || op.size <= 0 || op.size > 2000)) return 'bad size';
  if (op.alpha !== undefined && (!isNum(op.alpha) || op.alpha < 0 || op.alpha > 1)) return 'bad opacity';
  if ((op.t === 'fill' || op.t === 'image') && typeof op.mask !== 'string' && typeof op.src !== 'string') return 'missing image';
  if (op.mask && (typeof op.mask !== 'string' || !op.mask.startsWith('data:image/'))) return 'bad mask';
  if (op.src && (typeof op.src !== 'string' || !op.src.startsWith('data:image/'))) return 'bad image';
  return null;
}

const FEED_WORDS = {
  stroke: { pattern: 'painted a pattern', texture: 'added a texture brush', organic: 'grew some organic forms',
    pixel: 'placed some pixels', basic: 'drew a stroke', eraser: 'erased something' },
  shape: 'added a geometric shape', gen: 'generated', fill: 'filled an area', clear: 'cleared a layer', image: 'placed an image',
};
function feedText(c, op) {
  if (op.t === 'stroke') return `${c.name} ${FEED_WORDS.stroke[op.cat] || 'drew a stroke'}${op.sym && op.sym.m && op.sym.m !== 'none' ? ' with symmetry' : ''}.`;
  if (op.t === 'gen') return `${c.name} generated ${/^[aeiou]/i.test(op.kind || '') ? 'an' : 'a'} ${op.kind || 'texture'}.`;
  if (op.t === 'shape') return `${c.name} added ${op.kind === 'line' || op.kind === 'curve' ? 'a ' + op.kind : 'a geometric shape'}.`;
  return `${c.name} ${FEED_WORDS[op.t] || 'made a mark'}.`;
}

// ---- message handling -----------------------------------------------------
function handle(c, msg) {
  switch (msg.type) {
    case 'hello': {
      c.name = clampStr(msg.name, LIMITS.displayNameLen) || 'Guest';
      c.cid = clampStr(msg.cid, 40);
      c.hello = true;
      c.send({ type: 'welcome', you: { id: c.id, name: c.name, color: c.color }, limits: { maxPts: LIMITS.maxPts, maxOpBytes: LIMITS.maxOpBytes } });
      markDir();
      return;
    }
    case 'rename': {
      c.name = clampStr(msg.name, LIMITS.displayNameLen) || c.name;
      if (c.room) c.room.broadcast({ type: 'peers', peers: c.room.peerList() });
      return;
    }
    case 'dir': { dirSubs.add(c); c.send({ type: 'dir', rooms: roomSummaries(), online: onlineCount(), creating: creatingCount() }); return; }
    case 'undir': { dirSubs.delete(c); return; }
    case 'create': {
      const name = clampStr(msg.name, LIMITS.roomNameLen);
      if (name.length < 2) return c.error('Room names need at least 2 characters.');
      if (rooms.size >= LIMITS.maxRooms) return c.error('The studio is full right now. Try an existing room.');
      const list = (ipRoomCreates.get(c.ip) || []).filter(t => now() - t < 3600e3);
      if (list.length >= LIMITS.roomCreatesPerHourPerIp) return c.error('You have created a lot of rooms recently. Try again in a little while.');
      const existing = [...rooms.values()].find(r => r.name.toLowerCase() === name.toLowerCase());
      if (existing) return c.send({ type: 'created', id: existing.id, existed: true });
      list.push(now()); ipRoomCreates.set(c.ip, list);
      let id = slug(name); while (rooms.has(id)) id = slug(name).slice(0, 22) + '-' + rid(4).toLowerCase();
      const r = new Room({ id, name, creator: c.name }); r.saveMeta(); rooms.set(id, r);
      log('room created', id, 'by', c.name);
      c.send({ type: 'created', id }); markDir();
      return;
    }
    case 'join': {
      const r = rooms.get(String(msg.room || ''));
      if (!r) return c.send({ type: 'nojoin', msg: 'That room does not exist (yet).' });
      if (r.peers.size >= LIMITS.maxPeersPerRoom) return c.send({ type: 'nojoin', msg: 'This room is very busy right now. Try another.' });
      if (c.room) leave(c);
      dirSubs.delete(c);
      c.room = r; r.peers.set(c.id, c);
      const live = r.ops.filter(o => !o.dead);
      // stream state: header, then ops in chunks to keep messages small
      c.send({ type: 'state', room: { id: r.id, name: r.name, created: r.created, creator: r.creator }, layers: r.layers,
        trash: r.trash.map(t => ({ id: t.layer.id, name: t.layer.name })), peers: r.peerList(), chat: r.chat.slice(-50), feed: r.feed.slice(-30), total: live.length });
      for (let i = 0; i < live.length; i += 400) c.send({ type: 'ops', ops: live.slice(i, i + 400) });
      c.send({ type: 'ready' });
      r.broadcast({ type: 'peers', peers: r.peerList() });
      markDir();
      return;
    }
    case 'leave': { leave(c); return; }
    case 'op': {
      const r = c.room; if (!r) return;
      const op = msg.op;
      if (r.opIndex.has(op && op.id)) return c.send({ type: 'ack', id: op.id }); // duplicate resend after reconnect
      if (!c.takeToken(op && op.t === 'fill' ? 6 : 1)) return c.send({ type: 'nack', id: op && op.id, msg: 'Slow down a little.' });
      const bad = validOp(op, r); if (bad) return c.send({ type: 'nack', id: op && op.id, msg: bad });
      const bytes = Buffer.byteLength(JSON.stringify(op));
      if (bytes > LIMITS.maxOpBytes) return c.send({ type: 'nack', id: op.id, msg: 'That mark is too large.' });
      if (r.liveCount() >= LIMITS.maxLiveOpsPerRoom) return c.send({ type: 'nack', id: op.id, msg: 'This canvas is full. Clear a layer or start a new room.' });
      if (r.logBytes > LIMITS.maxRoomLogBytes) { r.compact(); if (r.logBytes > LIMITS.maxRoomLogBytes) return c.send({ type: 'nack', id: op.id, msg: 'This canvas has reached its storage limit.' }); }
      op.by = c.cid || c.id; op.who = c.name; op.seq = ++r.seq; op.ts = now();
      delete op.dead;
      r.ops.push(op); r.opIndex.set(op.id, op);
      r.append({ e: 'op', op });
      c.send({ type: 'ack', id: op.id, seq: op.seq });
      r.broadcast({ type: 'op', op }, c);
      // activity feed, throttled per person
      if (!c.lastFeed || now() - c.lastFeed > 6000 || op.t === 'gen' || op.t === 'clear') { c.lastFeed = now(); r.pushFeed(feedText(c, op)); }
      markDir();
      return;
    }
    case 'undo': case 'redo': {
      const r = c.room; if (!r) return;
      const o = r.opIndex.get(msg.id);
      if (!o) return;
      if (o.by !== (c.cid || c.id)) return c.error('You can only undo your own marks.');
      const layer = r.layers.find(l => l.id === o.layer);
      if (layer && layer.locked) return c.error('That layer is locked.');
      if (msg.type === 'undo' && !o.dead) { o.dead = 1; r.append({ e: 'kill', id: o.id }); r.broadcast({ type: 'kill', id: o.id }); }
      if (msg.type === 'redo' && o.dead) { delete o.dead; r.append({ e: 'revive', id: o.id }); r.broadcast({ type: 'revive', op: o }); }
      return;
    }
    case 'layer': return layerAction(c, msg);
    case 'cursor': {
      const r = c.room; if (!r) return;
      if (!isNum(msg.x) || !isNum(msg.y)) return;
      const t = now(); if (c.lastCursor && t - c.lastCursor < 20 && !(msg.live && msg.live.end)) return; c.lastCursor = t;
      c.tool = clampStr(msg.tool, 24);
      const out = { type: 'cursor', id: c.id, x: Math.round(msg.x), y: Math.round(msg.y), tool: c.tool, down: !!msg.down };
      // in-progress stroke preview (not stored); kept small and only relayed
      if (msg.live && typeof msg.live === 'object') { const js = JSON.stringify(msg.live); if (js.length < 48 * 1024) out.live = msg.live; }
      r.broadcast(out, c);
      return;
    }
    case 'chat': {
      const r = c.room; if (!r) return;
      const text = clampStr(msg.text, LIMITS.chatLen); if (!text) return;
      c.chatTimes = c.chatTimes.filter(t => now() - t < 60e3);
      if (c.chatTimes.length >= LIMITS.chatPerMinute) return c.error('You are chatting very fast. Take a breath.');
      c.chatTimes.push(now());
      const item = { t: now(), id: c.id, name: c.name, color: c.color, text };
      r.chat.push(item); if (r.chat.length > 200) r.chat.shift();
      r.broadcast({ type: 'chat', item });
      return;
    }
    case 'thumb': {
      const r = c.room; if (!r || typeof msg.data !== 'string') return;
      const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(msg.data); if (!m) return;
      const buf = Buffer.from(m[2], 'base64'); if (buf.length > LIMITS.thumbBytes) return;
      r.thumb = buf; r.thumbType = m[1]; r.thumbV = now();
      fs.writeFile(r.thumbFile, buf, () => { });
      markDir();
      return;
    }
    case 'ping': c.send({ type: 'pong', t: msg.t }); return;
  }
}

function layerAction(c, msg) {
  const r = c.room; if (!r) return;
  if (!c.takeToken(1)) return;
  const L = r.layers;
  const idx = L.findIndex(l => l.id === msg.id);
  const layer = L[idx];
  const say = (t) => r.pushFeed(`${c.name} ${t}.`);
  const resync = () => {
    const live = r.ops.filter(o => !o.dead);
    r.broadcast({ type: 'resync', layers: r.layers, trash: r.trash.map(t => ({ id: t.layer.id, name: t.layer.name })), total: live.length });
    for (let i = 0; i < live.length; i += 400) r.broadcast({ type: 'ops', ops: live.slice(i, i + 400) });
    r.broadcast({ type: 'ready' });
  };
  switch (msg.action) {
    case 'add': {
      if (L.length >= LIMITS.maxLayers) return c.error('This room has the maximum number of layers.');
      const nl = Room.newLayer(clampStr(msg.name, 32) || `Layer ${L.length + 1}`);
      const at = idx >= 0 ? idx + 1 : L.length; L.splice(at, 0, nl);
      say('created a new layer'); c.send({ type: 'layerCreated', id: nl.id });
      break;
    }
    case 'rename': if (!layer) return; layer.name = clampStr(msg.name, 32) || layer.name; break;
    case 'visible': if (!layer) return; layer.visible = !!msg.value; break;
    case 'opacity': if (!layer || !isNum(msg.value)) return; layer.opacity = Math.max(0, Math.min(1, msg.value)); break;
    case 'blend': if (!layer || !BLENDS.has(msg.value) || msg.value === 'destination-out') return; layer.blend = msg.value; break;
    case 'lock': if (!layer) return; layer.locked = !!msg.value; say(`${layer.locked ? 'locked' : 'unlocked'} “${layer.name}”`); break;
    case 'move': {
      if (!layer) return; const to = idx + (msg.dir > 0 ? 1 : -1);
      if (to < 0 || to >= L.length) return; L.splice(idx, 1); L.splice(to, 0, layer); break;
    }
    case 'delete': {
      if (!layer) return; if (layer.locked) return c.error('Unlock the layer before deleting it.');
      if (L.length <= 1) return c.error('A room needs at least one layer.');
      const ops = r.ops.filter(o => o.layer === layer.id && !o.dead);
      r.append({ e: 'trash', layer: layer.id }); r.applyEvent({ e: 'trash', layer: layer.id });
      r.trash.push({ layer, ops }); if (r.trash.length > 5) r.trash.shift();
      L.splice(idx, 1); say(`deleted “${layer.name}” (it can be restored)`);
      r.saveMeta(); resync(); return;
    }
    case 'restore': {
      const t = r.trash.pop(); if (!t) return c.error('Nothing to restore.');
      if (L.length >= LIMITS.maxLayers) { r.trash.push(t); return c.error('Too many layers to restore one.'); }
      L.push(t.layer); r.append({ e: 'untrash', layer: t.layer.id, ops: t.ops }); r.applyEvent({ e: 'untrash', ops: t.ops });
      say(`restored “${t.layer.name}”`); r.saveMeta(); resync(); return;
    }
    case 'duplicate': {
      if (!layer) return; if (L.length >= LIMITS.maxLayers) return c.error('This room has the maximum number of layers.');
      const nl = { ...Room.newLayer(layer.name + ' copy'), opacity: layer.opacity, blend: layer.blend, visible: layer.visible };
      L.splice(idx + 1, 0, nl);
      for (const o of r.ops) {
        if (o.layer !== layer.id || o.dead) continue;
        const cp = { ...o, id: 'd' + rid(10), layer: nl.id, seq: ++r.seq, by: 'system' };
        r.ops.push(cp); r.opIndex.set(cp.id, cp); r.append({ e: 'op', op: cp });
      }
      r.ops.sort((a, b) => a.seq - b.seq);
      say(`duplicated “${layer.name}”`); r.saveMeta(); resync(); return;
    }
    case 'merge': {
      if (!layer || idx === 0) return c.error('Nothing below to merge into.');
      const below = L[idx - 1];
      if (layer.locked || below.locked) return c.error('Unlock both layers to merge them.');
      const list = [];
      for (const o of r.ops) if (o.layer === layer.id && !o.dead) list.push(o);
      const mv = list.map(o => [o.id, below.id, ++r.seq]);
      r.append({ e: 'mv', list: mv }); r.applyEvent({ e: 'mv', list: mv });
      L.splice(idx, 1); say(`merged “${layer.name}” down`); r.saveMeta(); resync(); return;
    }
    default: return;
  }
  r.dirtyMeta = true; r.updated = now();
  r.broadcast({ type: 'layers', layers: r.layers, trash: r.trash.map(t => ({ id: t.layer.id, name: t.layer.name })) });
}

function leave(c) {
  const r = c.room; if (!r) return;
  r.peers.delete(c.id); c.room = null;
  r.broadcast({ type: 'peers', peers: r.peerList() });
  r.broadcast({ type: 'cursor', id: c.id, gone: true });
  markDir();
}

// ---- HTTP -----------------------------------------------------------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
let indexCache = null;
function serveIndex(res) {
  if (!indexCache || process.env.NODE_ENV !== 'production') indexCache = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'));
  res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.end(indexCache);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  if (p === '/' || p.startsWith('/room/')) return serveIndex(res);
  if (p === '/api/rooms') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ rooms: roomSummaries(), online: onlineCount() })); }
  if (p === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (p.startsWith('/thumb/')) {
    const r = rooms.get(p.slice(7));
    if (!r || !r.thumb) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': r.thumbType, 'Cache-Control': 'public, max-age=30' }); return res.end(r.thumb);
  }
  const f = path.join(PUBLIC_DIR, path.normalize(p).replace(/^(\.\.[\/\\])+/, ''));
  if (f.startsWith(PUBLIC_DIR) && fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': path.extname(f) === '.js' ? 'no-cache' : 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    return fs.createReadStream(f).pipe(res);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
});

// ---- minimal RFC 6455 WebSocket implementation ----------------------------
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

server.on('upgrade', (req, sock) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws' || (req.headers.upgrade || '').toLowerCase() !== 'websocket') { sock.destroy(); return; }
  const key = req.headers['sec-websocket-key']; if (!key) { sock.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sock.setNoDelay(true);
  const fwd = TRUST_PROXY && req.headers['x-forwarded-for'];
  const ip = (fwd ? String(fwd).split(',')[0].trim() : req.socket.remoteAddress) || '?';
  const c = new Conn(sock, ip); conns.add(c);
  sock.on('data', (d) => onData(c, d));
  const done = () => { if (c.closed) return; c.closed = true; leave(c); dirSubs.delete(c); conns.delete(c); markDir(); };
  sock.on('close', done); sock.on('end', done); sock.on('error', done);
});

function onData(c, chunk) {
  c.buf = c.buf.length ? Buffer.concat([c.buf, chunk]) : chunk;
  if (c.buf.length > LIMITS.maxMsgBytes * 2) { wsClose(c.sock, 1009); return; }
  while (true) {
    const b = c.buf; if (b.length < 2) return;
    const fin = (b[0] & 0x80) !== 0, opcode = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f, off = 2;
    if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) return; const hi = b.readUInt32BE(2); if (hi) { wsClose(c.sock, 1009); return; } len = b.readUInt32BE(6); off = 10; }
    if (len > LIMITS.maxMsgBytes) { wsClose(c.sock, 1009); return; }
    if (!masked) { wsClose(c.sock, 1002); return; }
    if (b.length < off + 4 + len) return;
    const mask = b.subarray(off, off + 4); off += 4;
    const payload = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) payload[i] = b[off + i] ^ mask[i & 3];
    c.buf = b.subarray(off + len);
    c.alive = true;
    if (opcode === 0x8) { wsClose(c.sock, 1000); return; }
    if (opcode === 0x9) { wsFrame(c.sock, 0xA, payload); continue; }
    if (opcode === 0xA) continue;
    if (opcode === 0x1 || opcode === 0x2) {
      if (fin) dispatch(c, payload); else c.frag = [payload];
    } else if (opcode === 0x0 && c.frag) {
      c.frag.push(payload);
      const total = c.frag.reduce((n, p) => n + p.length, 0);
      if (total > LIMITS.maxMsgBytes) { wsClose(c.sock, 1009); return; }
      if (fin) { dispatch(c, Buffer.concat(c.frag)); c.frag = null; }
    }
  }
}
function dispatch(c, payload) {
  let msg; try { msg = JSON.parse(payload.toString('utf8')); } catch { return; }
  if (!msg || typeof msg.type !== 'string') return;
  try { handle(c, msg); } catch (err) { log('handler error', err.stack); }
}
function wsFrame(sock, opcode, payload) {
  const len = payload.length; let head;
  if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6); }
  head[0] = 0x80 | opcode;
  try { sock.write(Buffer.concat([head, payload])); } catch { }
}
function wsSend(sock, str) { if (!sock.destroyed) wsFrame(sock, 0x1, Buffer.from(str, 'utf8')); }
function wsClose(sock, code) { const p = Buffer.alloc(2); p.writeUInt16BE(code, 0); wsFrame(sock, 0x8, p); setTimeout(() => sock.destroy(), 50); }

// heartbeat: drop dead sockets
setInterval(() => {
  for (const c of conns) {
    if (!c.alive) { c.sock.destroy(); continue; }
    c.alive = false; wsFrame(c.sock, 0x9, Buffer.alloc(0));
  }
}, 30000).unref();

// ---- boot -----------------------------------------------------------------
loadRooms();
server.listen(PORT, HOST, () => log(`studio listening on http://${HOST}:${PORT}`));

function shutdown() {
  log('shutting down, saving rooms');
  for (const r of rooms.values()) { r.saveMeta(); if (r.logFd != null) try { fs.closeSync(r.logFd); } catch { } }
  process.exit(0);
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
